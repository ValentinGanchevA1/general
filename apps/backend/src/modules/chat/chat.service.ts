import { ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

import type {
  ChatLocation,
  ChatMessage,
  ConversationStatus,
  ConversationSummary,
  MessagePage,
} from '@g88/shared';

import { PresenceService } from '../presence/presence.service';
import { AnalyticsService } from '../analytics/analytics.service';
import { CHAT_HISTORY_AUTHORIZATION_SQL, LIVE_DM_PAIR_SQL, UNBLOCKED_DM_PAIR_SQL } from './chat-authorization.sql';

type ConversationKind = 'dm' | 'group';

@Injectable()
export class ChatService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly presence: PresenceService,
    // Optional keeps isolated ChatService unit tests and degraded local setups
    // independent from analytics; ChatModule wires this in production.
    @Optional() private readonly analytics?: AnalyticsService,
  ) {}

  async persist(
    conversationId: string,
    senderId: string,
    body: string,
  ): Promise<ChatMessage> {
    const message = await this.db.transaction(async (tx) => {
      await this.enforceParticipantAndRequestGate(tx, conversationId, senderId);

      const [msg] = await tx.query<ChatMessage[]>(
        `INSERT INTO messages (conversation_id, sender_id, body, type)
              SELECT id, $2, $3, 'text' FROM (${CHAT_HISTORY_AUTHORIZATION_SQL}) AS authorized
           RETURNING id,
                     conversation_id AS "conversationId",
                     sender_id AS "senderId",
                     body,
                     type,
                     location,
                     location_session_id AS "locationSessionId",
                     created_at AS "createdAt"`,
        [conversationId, senderId, body],
      );

      if (!msg) throw new ForbiddenException({ code: 'chat.forbidden', message: 'Not a participant' });

      await tx.query(
        `UPDATE conversations SET last_message_at = NOW() WHERE id = $1`,
        [conversationId],
      );

      await tx.query(
        `INSERT INTO conversation_reads (conversation_id, user_id, last_read_at)
         VALUES ($1, $2, NOW())
         ON CONFLICT (conversation_id, user_id)
         DO UPDATE SET last_read_at = EXCLUDED.last_read_at`,
        [conversationId, senderId],
      );

      return this.normalizeMessage(msg);
    });

    // Durable chat success is authoritative. Analytics is best-effort and must
    // never delay/fail message delivery; no body or conversation identifier is sent.
    if (this.analytics) {
      void this.analytics.record(senderId, 'chat.message_sent').catch(() => undefined);
    }

    return message;
  }

  async persistLocationSession(
    conversationId: string,
    senderId: string,
    sessionId: string,
    body: string,
    location: ChatLocation,
    transaction?: DataSource['manager'],
  ): Promise<ChatMessage> {
    const persist = async (tx: DataSource['manager']): Promise<ChatMessage> => {
      await this.enforceParticipantAndRequestGate(tx, conversationId, senderId, true);

      const [msg] = await tx.query<ChatMessage[]>(
        `INSERT INTO messages
           (conversation_id, sender_id, body, type, location, location_session_id)
         SELECT c.id, $2, $3, 'location_session', $4::jsonb, $5 FROM conversations c
          WHERE c.id = $1 AND c.kind = 'dm' AND $2 = ANY(c.participant_ids)
            AND (${LIVE_DM_PAIR_SQL}) AND (${UNBLOCKED_DM_PAIR_SQL})
         RETURNING id,
                   conversation_id AS "conversationId",
                   sender_id AS "senderId",
                   body,
                   type,
                   location,
                   location_session_id AS "locationSessionId",
                   created_at AS "createdAt"`,
        [conversationId, senderId, body, JSON.stringify(location), sessionId],
      );

      if (!msg) throw new ForbiddenException({ code: 'chat.forbidden', message: 'Not a participant' });

      await tx.query(
        `UPDATE conversations SET last_message_at = NOW() WHERE id = $1`,
        [conversationId],
      );

      await tx.query(
        `INSERT INTO conversation_reads (conversation_id, user_id, last_read_at)
         VALUES ($1, $2, NOW())
         ON CONFLICT (conversation_id, user_id)
         DO UPDATE SET last_read_at = EXCLUDED.last_read_at`,
        [conversationId, senderId],
      );

      return this.normalizeMessage(msg);
    };
    return transaction ? persist(transaction) : this.db.transaction(persist);
  }

  private async enforceParticipantAndRequestGate(
    tx: DataSource['manager'],
    conversationId: string,
    senderId: string,
    dmOnly = false,
  ): Promise<void> {
    const [convo] = await tx.query<
      Array<{
        kind: ConversationKind;
        participant_ids: string[];
        status: string;
        initiated_by: string | null;
        active_group_member: boolean;
      }>
    >(
      `SELECT c.kind, c.participant_ids, c.status, c.initiated_by,
              CASE WHEN c.kind = 'group' THEN EXISTS (
                SELECT 1
                  FROM conversation_members cm
                 WHERE cm.conversation_id = c.id
                   AND cm.user_id = $2
                   AND cm.left_at IS NULL
              ) ELSE false END AS active_group_member
         FROM conversations c
        WHERE c.id = $1
        LIMIT 1
        FOR UPDATE OF c`,
      [conversationId, senderId],
    );
    if (!convo) {
      throw new NotFoundException({ code: 'chat.not_found', message: 'Conversation not found' });
    }

    if (dmOnly && convo.kind !== 'dm') {
      throw new ForbiddenException({
        code: 'chat.forbidden',
        message: 'Live location is available only in direct conversations',
      });
    }

    const isParticipant = convo.kind === 'group'
      ? convo.active_group_member === true
      : convo.participant_ids.includes(senderId);
    if (!isParticipant) {
      throw new ForbiddenException({ code: 'chat.forbidden', message: 'Not a participant' });
    }

    // Message-request semantics belong only to 1:1 DMs. Group membership is
    // explicit in conversation_members and does not auto-accept/request-gate.
    if (convo.kind !== 'dm') return;

    if (convo.status === 'pending') {
      if (convo.initiated_by === senderId) {
        const [counted] = await tx.query<Array<{ count: number }>>(
          `SELECT COUNT(*)::int AS count FROM messages WHERE conversation_id = $1`,
          [conversationId],
        );
        if ((counted?.count ?? 0) > 0) {
          throw new ForbiddenException({
            code: 'chat.request_pending',
            message: 'Wait for them to reply before sending another message',
          });
        }
      } else {
        await tx.query(`UPDATE conversations SET status = 'accepted' WHERE id = $1`, [
          conversationId,
        ]);
      }
    }
  }

  private normalizeMessage(msg: ChatMessage): ChatMessage {
    const created = msg.createdAt as Date | string;
    return {
      ...msg,
      type: msg.type ?? 'text',
      location: msg.location ?? null,
      locationSessionId: msg.locationSessionId ?? null,
      createdAt: created instanceof Date ? created.toISOString() : created,
    };
  }

  async getParticipantIds(conversationId: string): Promise<string[]> {
    const [row] = await this.db.query<Array<{ participant_ids: string[] }>>(
      `SELECT CASE
                WHEN c.kind = 'group' THEN COALESCE(
                  ARRAY(
                    SELECT cm.user_id
                      FROM conversation_members cm
                     WHERE cm.conversation_id = c.id
                       AND cm.left_at IS NULL
                     ORDER BY cm.joined_at ASC, cm.user_id ASC
                  ),
                  ARRAY[]::uuid[]
                )
                ELSE c.participant_ids
              END AS participant_ids
         FROM conversations c
        WHERE c.id = $1
        LIMIT 1`,
      [conversationId],
    );
    return row?.participant_ids ?? [];
  }

  async isParticipant(conversationId: string, userId: string): Promise<boolean> {
    const rows = await this.db.query(CHAT_HISTORY_AUTHORIZATION_SQL, [conversationId, userId]);
    return rows.length > 0;
  }

  /** Precise live location remains intentionally limited to live, unblocked direct conversations. */
  async isDmParticipant(conversationId: string, userId: string): Promise<boolean> {
    const rows = await this.db.query(
      `SELECT 1 FROM conversations c
        WHERE c.id = $1 AND c.kind = 'dm' AND $2 = ANY(c.participant_ids)
          AND (${LIVE_DM_PAIR_SQL}) AND (${UNBLOCKED_DM_PAIR_SQL})`,
      [conversationId, userId],
    );
    return rows.length > 0;
  }

  async markConversationRead(conversationId: string, userId: string): Promise<void> {
    const rows = await this.db.query<Array<{ id: string }>>(
      `WITH authorized AS MATERIALIZED (${CHAT_HISTORY_AUTHORIZATION_SQL}),
       marked AS (
         INSERT INTO conversation_reads (conversation_id, user_id, last_read_at)
         SELECT id, $2, NOW() FROM authorized
         ON CONFLICT (conversation_id, user_id)
         DO UPDATE SET last_read_at = GREATEST(conversation_reads.last_read_at, EXCLUDED.last_read_at)
         RETURNING conversation_id AS id
       )
       SELECT id FROM marked`,
      [conversationId, userId],
    );
    if (!rows.length) {
      throw new ForbiddenException({ code: 'chat.forbidden', message: 'Not a participant' });
    }
  }

  /**
   * Order: close friends first, then online friends, then last activity.
   * unreadCount = peer messages after conversation_reads.last_read_at.
   *
   * Group rows are intentionally not activated in the conversation list yet;
   * this first P4.G slice only establishes normalized membership authorization.
   */
  async findConversations(userId: string): Promise<ConversationSummary[]> {
    const readRows = (forceSummary: boolean) => this.db.query<
      Array<{
        id: string;
        participant_ids: string[];
        status: ConversationStatus;
        initiated_by: string | null;
        last_message_at: string | null;
        last_body: string | null;
        last_sender_id: string | null;
        is_friend: boolean;
        peer_id: string | null;
        peer_allows_online: boolean;
        unread_count: number;
        participants: Array<{ id: string; displayName: string; avatarUrl: string | null }>;
      }>
    >(
      `WITH authorized AS MATERIALIZED (
         SELECT c.id, c.participant_ids, c.status, c.initiated_by, c.last_message_at,
                peer.id AS peer_id,
                COALESCE(peer.friends_see_online_status, true) AS peer_allows_online,
                EXISTS (
                  SELECT 1 FROM friendships f
                   WHERE f.user_low_id = LEAST($1::uuid, peer.id)
                     AND f.user_high_id = GREATEST($1::uuid, peer.id)
                ) AS is_friend
           FROM conversations c
           JOIN users peer ON peer.id = CASE
             WHEN c.participant_ids[1] = $1 THEN c.participant_ids[2]
             ELSE c.participant_ids[1]
           END AND peer.deleted_at IS NULL
          WHERE c.kind = 'dm' AND $1 = ANY(c.participant_ids)
            AND (${LIVE_DM_PAIR_SQL})
            AND (${UNBLOCKED_DM_PAIR_SQL})
       ), mode AS MATERIALIZED (
         SELECT NOT $2::boolean AND EXISTS (
           SELECT 1 FROM authorized WHERE is_friend AND peer_allows_online
         ) AS sample_only
       )
       SELECT a.*,
              m.body AS last_body,
              m.sender_id AS last_sender_id,
              CASE WHEN mode.sample_only THEN 0 ELSE (
                SELECT COUNT(*)::int
                  FROM messages um
                 WHERE um.conversation_id = a.id
                   AND um.sender_id <> $1
                   AND um.created_at > COALESCE(
                     (SELECT cr.last_read_at FROM conversation_reads cr
                       WHERE cr.conversation_id = a.id AND cr.user_id = $1),
                     TIMESTAMPTZ 'epoch'
                   )
              ) END AS unread_count,
              CASE WHEN mode.sample_only THEN '[]'::json ELSE COALESCE(
                (SELECT json_agg(json_build_object(
                  'id', u.id, 'displayName', u.display_name, 'avatarUrl', u.avatar_url
                )) FROM users u WHERE u.id = ANY(a.participant_ids) AND u.deleted_at IS NULL),
                '[]'::json
              ) END AS participants
         FROM authorized a
         CROSS JOIN mode
         LEFT JOIN LATERAL (
           SELECT body, sender_id
             FROM messages
            WHERE NOT mode.sample_only AND conversation_id = a.id
            ORDER BY created_at DESC
            LIMIT 1
         ) m ON true
        ORDER BY a.last_message_at DESC NULLS LAST`,
      [userId, forceSummary],
    );

    // When presence is eligible, the first statement omits message summaries.
    // The full response is constructed only from the post-lookup authorization snapshot.
    let rows = await readRows(false);
    const peerIds = [
      ...new Set(
        rows
          .filter((r) => r.is_friend && r.peer_id && r.peer_allows_online)
          .map((r) => r.peer_id as string),
      ),
    ];
    const onlineSet = peerIds.length
      ? await this.presence.whichAreOnline(peerIds)
      : new Set<string>();

    const sampled = new Set(peerIds);
    if (peerIds.length) rows = await readRows(true);

    const mapped: ConversationSummary[] = rows.map((r) => {
      const isFriend = r.is_friend === true;
      let peerOnline: boolean | null = null;
      if (isFriend && r.peer_id && r.peer_allows_online === true && sampled.has(r.peer_id)) {
        peerOnline = onlineSet.has(r.peer_id);
      }
      return {
        id: r.id,
        participantIds: r.participant_ids,
        participants: r.participants,
        lastMessageAt: r.last_message_at ?? null,
        lastMessage:
          r.last_body != null && r.last_sender_id != null
            ? { senderId: r.last_sender_id, body: r.last_body }
            : null,
        status: r.status,
        initiatedBy: r.initiated_by,
        isFriend,
        peerOnline,
        unreadCount: Number(r.unread_count) || 0,
      };
    });

    mapped.sort((a, b) => {
      const af = a.isFriend ? 1 : 0;
      const bf = b.isFriend ? 1 : 0;
      if (af !== bf) return bf - af;
      if (af === 1) {
        const ao = a.peerOnline === true ? 1 : 0;
        const bo = b.peerOnline === true ? 1 : 0;
        if (ao !== bo) return bo - ao;
      }
      const at = a.lastMessageAt ? Date.parse(a.lastMessageAt) : 0;
      const bt = b.lastMessageAt ? Date.parse(b.lastMessageAt) : 0;
      return bt - at;
    });

    return mapped;
  }

  async findMessages(
    conversationId: string,
    userId: string,
    cursor?: string,
    limit = 50,
  ): Promise<MessagePage> {
    const cap = Math.min(Math.max(limit, 1), 100);
    // Authorization, optional receipt and message page share one statement
    // snapshot. An authorized empty page returns a null-id sentinel.
    const mark = cursor ? '' : `, marked AS (
      INSERT INTO conversation_reads (conversation_id, user_id, last_read_at)
      SELECT id, $2, NOW() FROM authorized
      ON CONFLICT (conversation_id, user_id)
      DO UPDATE SET last_read_at = GREATEST(conversation_reads.last_read_at, EXCLUDED.last_read_at)
      RETURNING conversation_id
    )`;
    const rows = await this.db.query<Array<ChatMessage | { id: null }>>(
      `WITH authorized AS MATERIALIZED (${CHAT_HISTORY_AUTHORIZATION_SQL})${mark}
       SELECT page.*
         FROM authorized a
         LEFT JOIN LATERAL (
           SELECT id,
                  conversation_id AS "conversationId",
                  sender_id AS "senderId",
                  body, type, NULL::jsonb AS location,
                  location_session_id AS "locationSessionId",
                  created_at AS "createdAt"
             FROM messages
            WHERE conversation_id = a.id
              ${cursor ? 'AND created_at < $4::timestamptz' : ''}
            ORDER BY created_at DESC
            LIMIT $3
         ) page ON true
        ORDER BY page."createdAt" DESC NULLS LAST`,
      cursor ? [conversationId, userId, cap + 1, cursor] : [conversationId, userId, cap + 1],
    );
    if (!rows.length) {
      throw new ForbiddenException({ code: 'chat.forbidden', message: 'Not a participant' });
    }
    const messages = rows.filter((row): row is ChatMessage => row.id !== null);
    const hasMore = messages.length > cap;
    const page = messages.slice(0, cap).map(r => this.normalizeMessage({ ...r, location: null }));

    return {
      messages: page,
      nextCursor: hasMore ? page[page.length - 1]!.createdAt : null,
    };
  }
}
