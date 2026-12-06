import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { CHAT_REALTIME_RECIPIENTS_SQL } from './chat-authorization.sql';

type ConversationKind = 'dm' | 'group';

interface RealtimeRecipientRow {
  kind: ConversationKind;
  participant_ids: string[];
  blocked_pair: boolean;
}

/**
 * Authoritative recipient resolver for chat realtime delivery.
 *
 * DMs keep using the legacy two-person participant_ids key. Groups resolve only
 * active normalized conversation_members rows. Any bilateral block among the
 * resolved recipients fails the whole fanout closed rather than delivering a
 * partial group view.
 */
@Injectable()
export class ChatRealtimeAccessService {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  async getRecipientIds(conversationId: string, dmOnly = false): Promise<string[]> {
    const [row] = await this.db.query<RealtimeRecipientRow[]>(
      CHAT_REALTIME_RECIPIENTS_SQL,
      [conversationId],
    );

    if (row == null || row.blocked_pair) return [];
    if (dmOnly && row.kind !== 'dm') return [];
    if (row.kind === 'dm' && (row.participant_ids.length !== 2 || new Set(row.participant_ids).size !== 2 || row.participant_ids.some(id => !id))) return [];
    return row.participant_ids;
  }
}
