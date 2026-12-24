import {
  ForbiddenException,
  GoneException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

import type {
  ChatLocation,
  ChatMessage,
  LocationShareDuration,
  LocationShareEndReason,
  LocationShareSession,
  LocationShareUpdateEvent,
  LocationShareStartedEvent,
  LocationShareEndedEvent,
} from '@g88/shared';

import { ChatService } from './chat.service';
import { LIVE_DM_PAIR_SQL, UNBLOCKED_DM_PAIR_SQL } from './chat-authorization.sql';

interface SessionRow {
  id: string;
  conversation_id: string;
  sharer_id: string;
  status: 'active' | 'ended';
  duration: LocationShareDuration;
  started_at: Date | string;
  ends_at: Date | string | null;
  last_lat: number;
  last_lng: number;
  last_updated_at: Date | string;
  ended_at: Date | string | null;
  end_reason: LocationShareEndReason | null;
}

type SweepEndReason = Extract<LocationShareEndReason, 'expired' | 'timeout'>;

interface SweepRow {
  id: string;
  conversation_id: string;
  ended_at: Date | string;
  end_reason: SweepEndReason;
}

/**
 * TypeORM's raw PostgreSQL mutation path can return `[rows, rowCount]` for
 * INSERT/UPDATE ... RETURNING. Normalize that driver shape without changing
 * SELECT handling elsewhere in the service.
 */
function mutationRows<T>(result: unknown): T[] {
  if (!Array.isArray(result)) return [];
  if (result.length === 2 && Array.isArray(result[0]) && typeof result[1] === 'number') {
    return result[0] as T[];
  }
  return result as T[];
}

/** One session closed by the sweep job. */
export interface SweptLocationSession {
  id: string;
  conversationId: string;
  reason: SweepEndReason;
  endedAt: string;
}

@Injectable()
export class LocationShareService {
  private readonly logger = new Logger(LocationShareService.name);

  /** No update for this long → session ends with reason `timeout`. */
  static readonly STALE_MS = 90_000;
  /** Minimum gap between accepted updates from the same session. */
  static readonly MIN_UPDATE_INTERVAL_MS = 5_000;
  /** Bound DB work and socket fan-out per sweep tick under abuse/data anomalies. */
  static readonly SWEEP_BATCH_SIZE = 200;

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly chat: ChatService,
  ) {}

  async start(
    userId: string,
    conversationId: string,
    duration: LocationShareDuration,
    location: ChatLocation,
  ): Promise<{ session: LocationShareSession; message: ChatMessage }> {
    this.assertValidCoords(location);
    await this.assertParticipant(userId, conversationId);
    await this.assertNotBlockedInConversation(userId, conversationId);

    return this.db.transaction(async tx => {
      // Serialize starts for this conversation before replacing an active row.
      await tx.query('SELECT id FROM conversations WHERE id = $1 FOR UPDATE', [conversationId]);
      await this.endActiveForSharer(tx, userId, conversationId, 'stopped');

      const rawInsert: unknown = await tx.query(
        `INSERT INTO chat_location_sessions
           (conversation_id, sharer_id, duration, ends_at, last_lat, last_lng)
         SELECT c.id, $2, $3, $4, $5, $6 FROM conversations c
          WHERE c.id = $1 AND c.kind = 'dm' AND $2 = ANY(c.participant_ids)
            AND (${LIVE_DM_PAIR_SQL}) AND (${UNBLOCKED_DM_PAIR_SQL})
         RETURNING *`,
        [conversationId, userId, duration, this.computeEndsAt(duration), location.lat, location.lng],
      );
      const [row] = mutationRows<SessionRow>(rawInsert);
      if (!row) {
        throw new ForbiddenException({
          code: 'location.not_participant',
          message: 'Not an eligible direct-conversation participant',
        });
      }

      // A denied message rolls back both the new session and its predecessor's closure.
      const message = await this.chat.persistLocationSession(
        conversationId, userId, row.id, this.bodyForStart(duration), location, tx,
      );
      return { session: this.toSession(row), message };
    });
  }

  async update(
    userId: string,
    sessionId: string,
    location: ChatLocation,
  ): Promise<{ updatedAt: string; conversationId: string }> {
    this.assertValidCoords(location);

    const session = await this.getSession(sessionId);
    if (session.sharer_id !== userId) {
      throw new ForbiddenException({
        code: 'location.not_sharer',
        message: 'Only the sharer can update this session',
      });
    }
    if (session.status !== 'active') {
      throw new GoneException({
        code: 'location.ended',
        message: 'Location share session has ended',
      });
    }

    // Authorization is dynamic: participant membership or block state can change
    // after the share starts. Re-check both before accepting another precise point.
    await this.assertParticipant(userId, session.conversation_id);
    await this.assertNotBlockedInConversation(userId, session.conversation_id);
    await this.assertUpdateAllowed(session, location);

    const updatedAt = new Date().toISOString();
    const raw: unknown = await this.db.query(
      `UPDATE chat_location_sessions AS s
          SET last_lat = $2, last_lng = $3, last_updated_at = $4::timestamptz
         FROM conversations c
        WHERE s.id = $1 AND s.status = 'active' AND s.sharer_id = $5
          AND c.id = s.conversation_id AND c.kind = 'dm'
          AND $5 = ANY(c.participant_ids)
          AND (${LIVE_DM_PAIR_SQL}) AND (${UNBLOCKED_DM_PAIR_SQL})
          AND (s.ends_at IS NULL OR s.ends_at > NOW())
          AND s.last_updated_at >= NOW() - INTERVAL '90 seconds'
          AND s.last_updated_at <= NOW() - INTERVAL '5 seconds'
        RETURNING s.id`,
      [sessionId, location.lat, location.lng, updatedAt, userId],
    );
    if (mutationRows<{ id: string }>(raw).length === 0) {
      throw new GoneException({
        code: 'location.ended',
        message: 'Location share session unavailable',
      });
    }

    return { updatedAt, conversationId: session.conversation_id };
  }

  async stop(userId: string, sessionId: string): Promise<{ conversationId: string; endedAt: string }> {
    const session = await this.getSession(sessionId);
    if (session.sharer_id !== userId) {
      throw new ForbiddenException({
        code: 'location.not_sharer',
        message: 'Only the sharer can stop this session',
      });
    }
    if (session.status !== 'active') {
      throw new GoneException({
        code: 'location.ended',
        message: 'Location share session has ended',
      });
    }

    const raw: unknown = await this.db.query(
      `UPDATE chat_location_sessions
          SET status = 'ended', ended_at = statement_timestamp(), end_reason = 'stopped'
        WHERE id = $1 AND sharer_id = $2 AND status = 'active'
        RETURNING conversation_id, ended_at`,
      [sessionId, userId],
    );
    const [ended] = mutationRows<{ conversation_id: string; ended_at: Date | string }>(raw);
    if (!ended) {
      throw new GoneException({ code: 'location.ended', message: 'Location share session has ended' });
    }
    return { conversationId: ended.conversation_id, endedAt: this.toIso(ended.ended_at) };
  }

  /**
   * Resolve a location update at its destination node. Redis carries only the
   * reference/version; precise coordinates and the viewer epoch come from this
   * current PostgreSQL snapshot. Old versions, ended or revoked shares fail closed.
   */
  async findUpdateForDelivery(
    conversationId: string, sessionId: string, viewerId: string, updatedAt: string,
  ): Promise<{ event: LocationShareUpdateEvent; credentialVersion: number } | null> {
    const [row] = await this.db.query<Array<{
      last_lat: number; last_lng: number; last_updated_at: Date | string; auth_version: number;
    }>>(
      `SELECT s.last_lat, s.last_lng, s.last_updated_at, viewer.auth_version
         FROM chat_location_sessions s
         JOIN conversations c ON c.id = s.conversation_id
         JOIN users viewer ON viewer.id = $3 AND viewer.deleted_at IS NULL
        WHERE c.id = $1 AND s.id = $2 AND s.status = 'active'
          AND c.kind = 'dm' AND viewer.id = ANY(c.participant_ids)
          AND s.sharer_id = ANY(c.participant_ids)
          AND (${LIVE_DM_PAIR_SQL}) AND (${UNBLOCKED_DM_PAIR_SQL})
          AND (s.ends_at IS NULL OR s.ends_at > statement_timestamp())
          AND s.last_updated_at >= statement_timestamp() - INTERVAL '90 seconds'
          AND s.last_updated_at = $4::timestamptz`,
      [conversationId, sessionId, viewerId, updatedAt],
    );
    if (!row) return null;
    return {
      credentialVersion: row.auth_version,
      event: { conversationId, sessionId, location: { lat: row.last_lat, lng: row.last_lng },
        updatedAt: this.toIso(row.last_updated_at) },
    };
  }

  /** Resolve the start message and current active coordinates in one authorized snapshot. */
  async findStartForDelivery(
    conversationId: string, sessionId: string, viewerId: string, messageId: string,
  ): Promise<{ event: LocationShareStartedEvent; credentialVersion: number } | null> {
    const [row] = await this.db.query<Array<SessionRow & {
      auth_version: number; message_id: string; message_body: string; message_created_at: Date | string;
    }>>(
      `SELECT s.*, viewer.auth_version, m.id AS message_id, m.body AS message_body,
              m.created_at AS message_created_at
         FROM chat_location_sessions s
         JOIN conversations c ON c.id = s.conversation_id
         JOIN users viewer ON viewer.id = $3 AND viewer.deleted_at IS NULL
         JOIN messages m ON m.id = $4 AND m.conversation_id = c.id
           AND m.location_session_id = s.id AND m.sender_id = s.sharer_id
           AND m.type = 'location_session'
        WHERE c.id = $1 AND s.id = $2 AND s.status = 'active'
          AND c.kind = 'dm' AND viewer.id = ANY(c.participant_ids)
          AND s.sharer_id = ANY(c.participant_ids)
          AND (${LIVE_DM_PAIR_SQL}) AND (${UNBLOCKED_DM_PAIR_SQL})
          AND (s.ends_at IS NULL OR s.ends_at > statement_timestamp())
          AND s.last_updated_at >= statement_timestamp() - INTERVAL '90 seconds'`,
      [conversationId, sessionId, viewerId, messageId],
    );
    if (!row) return null;
    return {
      credentialVersion: row.auth_version,
      event: {
        session: this.toSession(row),
        // The authorized live session is the only source of precise coordinates.
        // Do not reintroduce the historical coordinates via chat:message.
        message: { id: row.message_id, conversationId, senderId: row.sharer_id,
          body: row.message_body, type: 'location_session', location: null,
          locationSessionId: row.id, createdAt: this.toIso(row.message_created_at) },
      },
    };
  }

  /** Resolve a committed terminal event; never select precise coordinates. */
  async findEndedForDelivery(
    conversationId: string, sessionId: string, viewerId: string, endedAt: string,
  ): Promise<{ event: LocationShareEndedEvent; credentialVersion: number } | null> {
    const [row] = await this.db.query<Array<{
      auth_version: number; ended_at: Date | string; end_reason: LocationShareEndReason;
    }>>(
      `SELECT viewer.auth_version, s.ended_at, s.end_reason
         FROM chat_location_sessions s
         JOIN conversations c ON c.id = s.conversation_id
         JOIN users viewer ON viewer.id = $3 AND viewer.deleted_at IS NULL
        WHERE c.id = $1 AND s.id = $2 AND s.status = 'ended'
          AND c.kind = 'dm' AND viewer.id = ANY(c.participant_ids)
          AND s.sharer_id = ANY(c.participant_ids)
          AND (${LIVE_DM_PAIR_SQL}) AND (${UNBLOCKED_DM_PAIR_SQL})
          AND s.end_reason IS NOT NULL
          AND date_trunc('milliseconds', s.ended_at) = $4::timestamptz`,
      [conversationId, sessionId, viewerId, endedAt],
    );
    if (!row) return null;
    return { credentialVersion: row.auth_version,
      event: { conversationId, sessionId, reason: row.end_reason, endedAt: this.toIso(row.ended_at) } };
  }

  /** Active session in a conversation visible to an authorized participant (any sharer). */
  async findActiveForConversation(
    conversationId: string,
    userId: string,
  ): Promise<LocationShareSession | null> {
    await this.assertParticipant(userId, conversationId);
    await this.assertNotBlockedInConversation(userId, conversationId);

    const [row] = await this.db.query<SessionRow[]>(
      `SELECT s.* FROM chat_location_sessions s
         JOIN conversations c ON c.id = s.conversation_id
        WHERE s.conversation_id = $1 AND s.status = 'active'
          AND c.kind = 'dm' AND $2 = ANY(c.participant_ids)
          AND s.sharer_id = ANY(c.participant_ids)
          AND (${LIVE_DM_PAIR_SQL}) AND (${UNBLOCKED_DM_PAIR_SQL})
          AND (s.ends_at IS NULL OR s.ends_at > NOW())
          AND s.last_updated_at >= NOW() - INTERVAL '90 seconds'
        ORDER BY s.started_at DESC
        LIMIT 1`,
      [conversationId, userId],
    );
    return row ? this.toSession(row) : null;
  }

  /**
   * Atomically claim and end a bounded batch of expired/stale sessions.
   * Row locks plus the final active-state guard prevent duplicate closure across
   * concurrent backend instances. Expiry wins when a row is both expired and stale,
   * preserving the previous two-step sweep semantics.
   */
  async sweepExpired(): Promise<SweptLocationSession[]> {
    const staleCutoff = new Date(Date.now() - LocationShareService.STALE_MS).toISOString();
    const rawRows: unknown = await this.db.query(
      `WITH candidates AS (
         SELECT id
           FROM chat_location_sessions
          WHERE status = 'active'
            AND (
              (ends_at IS NOT NULL AND ends_at <= NOW())
              OR last_updated_at < $1::timestamptz
            )
          ORDER BY
            CASE
              WHEN ends_at IS NOT NULL AND ends_at <= NOW() THEN ends_at
              ELSE last_updated_at
            END ASC,
            id ASC
          LIMIT $2
          FOR UPDATE SKIP LOCKED
       )
       UPDATE chat_location_sessions AS s
          SET status = 'ended',
              ended_at = NOW(),
              end_reason = CASE
                WHEN s.ends_at IS NOT NULL AND s.ends_at <= NOW() THEN 'expired'
                ELSE 'timeout'
              END
         FROM candidates AS c
        WHERE s.id = c.id
          AND s.status = 'active'
       RETURNING s.id, s.conversation_id, s.ended_at, s.end_reason`,
      [staleCutoff, LocationShareService.SWEEP_BATCH_SIZE],
    );
    const rows = mutationRows<SweepRow>(rawRows);

    const closed = rows.map((row): SweptLocationSession => ({
      id: row.id,
      conversationId: row.conversation_id,
      reason: row.end_reason,
      endedAt: this.toIso(row.ended_at),
    }));

    if (closed.length > 0) {
      const expiredCount = closed.reduce(
        (count, session) => count + (session.reason === 'expired' ? 1 : 0),
        0,
      );
      const timeoutCount = closed.length - expiredCount;
      this.logger.log(
        `sweepExpired closed ${closed.length} sessions (${expiredCount} expired, ${timeoutCount} timeout)`,
      );
      if (closed.length === LocationShareService.SWEEP_BATCH_SIZE) {
        this.logger.warn(
          `sweepExpired reached the ${LocationShareService.SWEEP_BATCH_SIZE}-session batch limit; remaining stale sessions will be retried on the next tick`,
        );
      }
    }

    return closed;
  }

  // ─── Internals ─────────────────────────────────────────────────────────────

  private async getSession(sessionId: string): Promise<SessionRow> {
    const [row] = await this.db.query<SessionRow[]>(
      `SELECT * FROM chat_location_sessions WHERE id = $1 LIMIT 1`,
      [sessionId],
    );
    if (!row) {
      throw new NotFoundException({
        code: 'location.not_found',
        message: 'Location share session not found',
      });
    }
    return row;
  }

  private async endActiveForSharer(
    tx: DataSource['manager'],
    sharerId: string,
    conversationId: string,
    reason: LocationShareEndReason,
  ): Promise<void> {
    await tx.query(
      `UPDATE chat_location_sessions
          SET status = 'ended', ended_at = NOW(), end_reason = $3
        WHERE sharer_id = $1
          AND conversation_id = $2
          AND status = 'active'`,
      [sharerId, conversationId, reason],
    );
  }

  private async assertParticipant(userId: string, conversationId: string): Promise<void> {
    // Precise live location remains intentionally limited to 1:1 DMs while
    // group-chat membership is introduced. Group location requires a separate
    // consent/recipient policy and must fail closed until then.
    if (!(await this.chat.isDmParticipant(conversationId, userId))) {
      throw new ForbiddenException({
        code: 'location.not_participant',
        message: 'Not an eligible direct-conversation participant',
      });
    }
  }

  private async assertNotBlockedInConversation(
    userId: string,
    conversationId: string,
  ): Promise<void> {
    const peers = await this.chat.getParticipantIds(conversationId);
    const otherId = peers.find((id) => id !== userId);
    if (!otherId) return;

    const [row] = await this.db.query<Array<{ exists: boolean }>>(
      `SELECT EXISTS (
         SELECT 1 FROM user_blocks ub
          WHERE (ub.blocker_id = $1 AND ub.blocked_id = $2)
             OR (ub.blocker_id = $2 AND ub.blocked_id = $1)
       ) AS exists`,
      [userId, otherId],
    );
    if (row?.exists) {
      throw new ForbiddenException({
        code: 'location.blocked',
        message: 'Cannot share location with this user',
      });
    }
  }

  private assertValidCoords(location: ChatLocation): void {
    const { lat, lng } = location;
    if (
      typeof lat !== 'number' ||
      typeof lng !== 'number' ||
      Number.isNaN(lat) ||
      Number.isNaN(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      throw new ForbiddenException({
        code: 'location.invalid_coords',
        message: 'Invalid coordinates',
      });
    }
  }

  private async assertUpdateAllowed(session: SessionRow, _location: ChatLocation): Promise<void> {
    const last = this.toMs(session.last_updated_at);
    const elapsed = Date.now() - last;
    if (elapsed < LocationShareService.MIN_UPDATE_INTERVAL_MS) {
      throw new ForbiddenException({
        code: 'location.rate_limited',
        message: 'Location updates too frequent',
      });
    }
  }

  private computeEndsAt(duration: LocationShareDuration): string | null {
    if (duration === 'until_off') return null;
    const ms = duration === '15m' ? 15 * 60_000 : 60 * 60_000;
    return new Date(Date.now() + ms).toISOString();
  }

  private bodyForStart(duration: LocationShareDuration): string {
    if (duration === '15m') return 'Started sharing live location for 15 minutes';
    if (duration === '60m') return 'Started sharing live location for 1 hour';
    return 'Started sharing live location';
  }

  private toSession(row: SessionRow): LocationShareSession {
    return {
      id: row.id,
      conversationId: row.conversation_id,
      sharerId: row.sharer_id,
      status: row.status,
      duration: row.duration,
      startedAt: this.toIso(row.started_at),
      endsAt: row.ends_at ? this.toIso(row.ends_at) : null,
      lastLocation: { lat: row.last_lat, lng: row.last_lng },
      lastUpdatedAt: this.toIso(row.last_updated_at),
      endedAt: row.ended_at ? this.toIso(row.ended_at) : null,
      endReason: row.end_reason,
    };
  }

  private toIso(v: Date | string): string {
    return v instanceof Date ? v.toISOString() : v;
  }

  private toMs(v: Date | string): number {
    return v instanceof Date ? v.getTime() : new Date(v).getTime();
  }
}
