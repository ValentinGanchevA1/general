import type { DataSource } from 'typeorm';

import type { ChatService } from './chat.service';
import { LocationShareService } from './location-share.service';

interface SweepRowFixture {
  id: string;
  conversation_id: string;
  ended_at: string;
  end_reason: 'expired' | 'timeout';
}

describe('LocationShareService mutation result handling', () => {
  it('unwraps PostgreSQL mutation tuples for INSERT ... RETURNING', async () => {
    const now = '2026-10-27T16:00:00.000Z';
    const sessionRow = {
      id: 'session-new',
      conversation_id: 'conversation-a',
      sharer_id: 'user-a',
      status: 'active',
      duration: '15m',
      started_at: now,
      ends_at: '2026-10-27T16:15:00.000Z',
      last_lat: 43.2,
      last_lng: 27.9,
      last_updated_at: now,
      ended_at: null,
      end_reason: null,
    };
    const query = jest
      .fn()
      .mockResolvedValueOnce([{ id: 'conversation-a' }])
      .mockResolvedValueOnce([[], 0])
      .mockResolvedValueOnce([[sessionRow], 1]);
    const persistLocationSession = jest.fn().mockResolvedValue({ id: 'message-a' });
    const chat = {
      isDmParticipant: jest.fn().mockResolvedValue(true),
      getParticipantIds: jest.fn().mockResolvedValue(['user-a']),
      persistLocationSession,
    } as unknown as ChatService;
    const tx = { query };
    const transaction = jest.fn(async (run: (manager: typeof tx) => Promise<unknown>) => run(tx));
    const service = new LocationShareService({ query, transaction } as unknown as DataSource, chat);

    const result = await service.start('user-a', 'conversation-a', '15m', {
      lat: 43.2,
      lng: 27.9,
    });

    expect(result.session.id).toBe('session-new');
    expect(result.session.conversationId).toBe('conversation-a');
    expect(result.session.sharerId).toBe('user-a');
    expect(persistLocationSession).toHaveBeenCalledWith(
      'conversation-a',
      'user-a',
      'session-new',
      'Started sharing live location for 15 minutes',
      { lat: 43.2, lng: 27.9 },
      tx,
    );
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0]?.[0]).toContain('FOR UPDATE');
  });

  it('fails before persistence when the conversation is not an eligible DM', async () => {
    const query = jest.fn();
    const persistLocationSession = jest.fn();
    const chat = {
      isDmParticipant: jest.fn().mockResolvedValue(false),
      getParticipantIds: jest.fn(),
      persistLocationSession,
    } as unknown as ChatService;
    const service = new LocationShareService({ query } as unknown as DataSource, chat);

    await expect(
      service.start('user-a', 'group-a', '15m', { lat: 43.2, lng: 27.9 }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'location.not_participant' }),
    });

    expect(query).not.toHaveBeenCalled();
    expect(chat.getParticipantIds).not.toHaveBeenCalled();
    expect(persistLocationSession).not.toHaveBeenCalled();
  });
});

describe('LocationShareService sweepExpired', () => {
  const makeService = (rows: SweepRowFixture[]) => {
    const query = jest.fn(async (_sql: string, _params?: unknown[]): Promise<unknown> => [rows, rows.length]);
    const db = { query } as unknown as DataSource;
    const chat = {} as ChatService;
    return { service: new LocationShareService(db, chat), query };
  };

  it('claims and closes stale sessions in one bounded atomic query', async () => {
    const endedAt = '2026-10-27T16:00:00.000Z';
    const { service, query } = makeService([
      {
        id: 'session-expired',
        conversation_id: 'conversation-a',
        ended_at: endedAt,
        end_reason: 'expired',
      },
      {
        id: 'session-timeout',
        conversation_id: 'conversation-b',
        ended_at: endedAt,
        end_reason: 'timeout',
      },
    ]);

    const closed = await service.sweepExpired();

    expect(query).toHaveBeenCalledTimes(1);
    const [sql, params] = query.mock.calls[0]!;
    expect(sql).toContain('WITH candidates AS');
    expect(sql).toContain("WHERE status = 'active'");
    expect(sql).toContain('LIMIT $2');
    expect(sql).toContain('FOR UPDATE SKIP LOCKED');
    expect(sql).toContain("SET status = 'ended'");
    expect(sql).toContain("THEN 'expired'");
    expect(sql).toContain("ELSE 'timeout'");
    expect(sql).toContain("AND s.status = 'active'");
    expect(params?.[1]).toBe(LocationShareService.SWEEP_BATCH_SIZE);

    expect(closed).toEqual([
      {
        id: 'session-expired',
        conversationId: 'conversation-a',
        endedAt,
        reason: 'expired',
      },
      {
        id: 'session-timeout',
        conversationId: 'conversation-b',
        endedAt,
        reason: 'timeout',
      },
    ]);
  });

  it('returns no closures when the mutation tuple reports no rows', async () => {
    const { service, query } = makeService([]);

    await expect(service.sweepExpired()).resolves.toEqual([]);
    expect(query).toHaveBeenCalledTimes(1);
  });
});

describe('LocationShareService final statement authorization', () => {
  function fixture() {
    const row = {
      id: 'session-a', conversation_id: 'conversation-a', sharer_id: 'user-a',
      status: 'active', duration: '15m', started_at: new Date().toISOString(),
      ends_at: new Date(Date.now() + 600000).toISOString(),
      last_lat: 43.2, last_lng: 27.9,
      last_updated_at: new Date(Date.now() - 10000).toISOString(),
      ended_at: null, end_reason: null,
    };
    const query = jest.fn();
    const chat = { isDmParticipant: jest.fn().mockResolvedValue(true),
      getParticipantIds: jest.fn().mockResolvedValue(['user-a', 'user-b']) };
    const service = new LocationShareService({ query } as unknown as DataSource, chat as unknown as ChatService);
    return { row, query, service };
  }

  it('checks current live DM, bilateral blocks and expiry in the coordinate read itself', async () => {
    const { query, service } = fixture();
    query.mockResolvedValueOnce([{ exists: false }]).mockResolvedValueOnce([]);
    await expect(service.findActiveForConversation('conversation-a', 'user-b')).resolves.toBeNull();
    expect(query).toHaveBeenCalledTimes(2);
    const [sql, params] = query.mock.calls[1]!;
    expect(params).toEqual(['conversation-a', 'user-b']);
    expect(sql).toContain("c.kind = 'dm'");
    expect(sql).toContain('$2 = ANY(c.participant_ids)');
    expect(sql).toContain('live.deleted_at IS NULL');
    expect(sql).toContain('FROM user_blocks b');
    expect(sql).toContain('s.ends_at > NOW()');
    expect(sql).toContain("INTERVAL '90 seconds'");
  });

  it('returns an eligible active session from the guarded snapshot', async () => {
    const { row, query, service } = fixture();
    query.mockResolvedValueOnce([{ exists: false }]).mockResolvedValueOnce([row]);
    await expect(service.findActiveForConversation('conversation-a', 'user-b')).resolves.toMatchObject({
      id: row.id, lastLocation: { lat: 43.2, lng: 27.9 },
    });
  });

  it.each([{ raw: [] }, { raw: [[], 0] }])('rejects a zero-row guarded update rather than reporting false success: %j', async ({ raw }) => {
    const { row, query, service } = fixture();
    query.mockResolvedValueOnce([row]).mockResolvedValueOnce([{ exists: false }]).mockResolvedValueOnce(raw);
    await expect(service.update('user-a', row.id, { lat: 43.3, lng: 27.8 })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'location.ended' }),
    });
    const [sql, params] = query.mock.calls[2]!;
    expect(sql).toContain('s.sharer_id = $5');
    expect(sql).toContain('FROM user_blocks b');
    expect(sql).toContain("INTERVAL '5 seconds'");
    expect(sql).toContain('RETURNING s.id');
    expect(params[4]).toBe('user-a');
  });

  it('accepts a guarded update returning a PostgreSQL mutation tuple', async () => {
    const { row, query, service } = fixture();
    query.mockResolvedValueOnce([row]).mockResolvedValueOnce([{ exists: false }]).mockResolvedValueOnce([[{ id: row.id }], 1]);
    await expect(service.update('user-a', row.id, { lat: 43.3, lng: 27.8 })).resolves.toMatchObject({
      conversationId: row.conversation_id, updatedAt: expect.any(String),
    });
  });
});
