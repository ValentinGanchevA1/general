import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { getDataSourceToken } from '@nestjs/typeorm';
import { ForbiddenException, NotFoundException } from '@nestjs/common';

import { PresenceService } from '../presence/presence.service';
import { ChatService } from './chat.service';

describe('ChatService', () => {
  let service: ChatService;
  let query: jest.Mock; // db.query (non-transactional reads)
  let txQuery: jest.Mock; // tx.query (inside persist's transaction)

  beforeEach(async () => {
    query = jest.fn().mockResolvedValue([]);
    txQuery = jest.fn().mockResolvedValue([]);
    const transaction = jest.fn(async (cb: (tx: { query: jest.Mock }) => unknown) =>
      cb({ query: txQuery }),
    );

    const mod = await Test.createTestingModule({
      providers: [
        ChatService,
        {
          provide: getDataSourceToken(),
          useValue: { query, transaction } as unknown as DataSource,
        },
        {
          provide: PresenceService,
          useValue: { whichAreOnline: jest.fn().mockResolvedValue(new Set()) },
        },
      ],
    }).compile();
    service = mod.get(ChatService);
  });

  const MSG = [
    {
      id: 'm1',
      conversationId: 'c1',
      senderId: 'me',
      body: 'hi',
      type: 'text',
      location: null,
      locationSessionId: null,
      createdAt: new Date('2026-06-10T00:00:00Z'),
    },
  ];

  describe('persist — gate + transaction', () => {
    it('throws NotFound when the conversation does not exist', async () => {
      txQuery.mockResolvedValueOnce([]); // SELECT ... FOR UPDATE
      await expect(service.persist('c1', 'me', 'hi')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('forbids a non-participant', async () => {
      txQuery.mockResolvedValueOnce([
        { kind: 'dm', participant_ids: ['a', 'b'], status: 'accepted', initiated_by: null },
      ]);
      await expect(service.persist('c1', 'me', 'hi')).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('caps the initiator at one message while the request is pending', async () => {
      txQuery
        .mockResolvedValueOnce([
          { kind: 'dm', participant_ids: ['me', 'other'], status: 'pending', initiated_by: 'me' },
        ])
        .mockResolvedValueOnce([{ count: 1 }]); // already sent a message

      await expect(service.persist('c1', 'me', 'again')).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'chat.request_pending' }),
      });
    });

    it('allows the initiator the first request message', async () => {
      txQuery
        .mockResolvedValueOnce([
          { kind: 'dm', participant_ids: ['me', 'other'], status: 'pending', initiated_by: 'me' },
        ])
        .mockResolvedValueOnce([{ count: 0 }]) // no prior message
        .mockResolvedValueOnce(MSG) // INSERT
        .mockResolvedValueOnce([]) // UPDATE last_message_at
        .mockResolvedValueOnce([]); // conversation_reads upsert

      const res = await service.persist('c1', 'me', 'hi');
      expect(res.id).toBe('m1');
      expect(res.createdAt).toBe('2026-06-10T00:00:00.000Z'); // Date -> ISO
    });

    it('promotes the conversation to accepted when the recipient replies', async () => {
      txQuery
        .mockResolvedValueOnce([
          { kind: 'dm', participant_ids: ['me', 'other'], status: 'pending', initiated_by: 'other' },
        ])
        .mockResolvedValueOnce([]) // UPDATE status → accepted (before insert)
        .mockResolvedValueOnce(MSG) // INSERT
        .mockResolvedValueOnce([]) // UPDATE last_message_at
        .mockResolvedValueOnce([]); // conversation_reads upsert

      await service.persist('c1', 'me', 'reply');
      const statusCall = txQuery.mock.calls.find((c) =>
        String(c[0]).includes("status = 'accepted'"),
      );
      expect(statusCall).toBeTruthy();
    });

    it('allows free messaging once the conversation is accepted', async () => {
      txQuery
        .mockResolvedValueOnce([
          { kind: 'dm', participant_ids: ['me', 'other'], status: 'accepted', initiated_by: null },
        ])
        .mockResolvedValueOnce(MSG)
        .mockResolvedValueOnce([]) // UPDATE last_message_at
        .mockResolvedValueOnce([]); // conversation_reads upsert

      const res = await service.persist('c1', 'me', 'hi');
      expect(res.body).toBe('hi');
    });

    it('allows an active normalized group member without applying DM request semantics', async () => {
      txQuery
        .mockResolvedValueOnce([
          {
            kind: 'group',
            participant_ids: [],
            status: 'pending',
            initiated_by: 'other',
            active_group_member: true,
          },
        ])
        .mockResolvedValueOnce(MSG)
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);

      await expect(service.persist('c1', 'me', 'hi')).resolves.toMatchObject({ id: 'm1' });
      expect(txQuery.mock.calls.some(([sql]) => String(sql).includes('COUNT(*)::int'))).toBe(false);
      expect(txQuery.mock.calls.some(([sql]) => String(sql).includes("status = 'accepted'"))).toBe(false);
      expect(String(txQuery.mock.calls[0]?.[0])).toContain('conversation_members');
      expect(String(txQuery.mock.calls[0]?.[0])).toContain('cm.left_at IS NULL');
    });

    it('forbids a group member whose normalized membership is no longer active', async () => {
      txQuery.mockResolvedValueOnce([
        {
          kind: 'group',
          participant_ids: ['me'],
          status: 'accepted',
          initiated_by: null,
          active_group_member: false,
        },
      ]);

      await expect(service.persist('c1', 'me', 'hi')).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'chat.forbidden' }),
      });
      expect(txQuery).toHaveBeenCalledTimes(1);
    });

    it('fails closed if a location-session message is attempted for a group', async () => {
      txQuery.mockResolvedValueOnce([
        {
          kind: 'group',
          participant_ids: [],
          status: 'accepted',
          initiated_by: null,
          active_group_member: true,
        },
      ]);

      await expect(
        service.persistLocationSession(
          'c1',
          'me',
          'session-1',
          'Started sharing live location',
          { lat: 43.2, lng: 27.9 },
        ),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'chat.forbidden' }),
      });
      expect(txQuery).toHaveBeenCalledTimes(1);
    });
  });

  it('rejects a send when final insert authorization returns no row', async () => {
    txQuery.mockResolvedValueOnce([{ kind: 'dm', participant_ids: ['me', 'other'], status: 'accepted', initiated_by: null }]).mockResolvedValueOnce([]);
    await expect(service.persist('c1', 'me', 'hi')).rejects.toBeInstanceOf(ForbiddenException);
    expect(txQuery).toHaveBeenCalledTimes(2);
    expect(String(txQuery.mock.calls[1]?.[0])).toContain('user_blocks');
  });

  it('redacts historical coordinates even if a driver returns legacy location', async () => {
    query.mockResolvedValueOnce([{ ...MSG[0], type: 'location_session', location: { lat: 43.2, lng: 27.9 }, locationSessionId: 'session' }]);
    const page = await service.findMessages('c1', 'me');
    expect(page.messages[0]?.location).toBeNull();
    expect(page.messages[0]?.locationSessionId).toBe('session');
    expect(String(query.mock.calls[0]?.[0])).toContain('NULL::jsonb AS location');
  });

  describe('findMessages', () => {
    it('forbids non-participants', async () => {
      // No authorized row: not a participant, not an authorized empty page.
      query.mockResolvedValueOnce([]);
      await expect(service.findMessages('c1', 'me')).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('pages newest-first and exposes nextCursor when more rows exist', async () => {
      query.mockResolvedValueOnce([
          {
            id: 'm2',
            conversationId: 'c1',
            senderId: 'other',
            body: 'b',
            type: 'text',
            location: null,
            locationSessionId: null,
            createdAt: new Date('2026-06-11T00:00:00Z'),
          },
          {
            id: 'm1',
            conversationId: 'c1',
            senderId: 'me',
            body: 'a',
            type: 'text',
            location: null,
            locationSessionId: null,
            createdAt: new Date('2026-06-10T00:00:00Z'),
          },
          {
            id: 'm0',
            conversationId: 'c1',
            senderId: 'other',
            body: 'z',
            type: 'text',
            location: null,
            locationSessionId: null,
            createdAt: new Date('2026-06-09T00:00:00Z'),
          },
        ]);

      const page = await service.findMessages('c1', 'me', undefined, 2);
      expect(page.messages).toHaveLength(2);
      expect(page.nextCursor).toBe('2026-06-10T00:00:00.000Z');
      expect(query).toHaveBeenCalledTimes(1);
      expect(query.mock.calls[0]![0]).toContain('INSERT INTO conversation_reads');
    });

    it('returns nextCursor=null on the last page', async () => {
      query.mockResolvedValueOnce([
          {
            id: 'm1',
            conversationId: 'c1',
            senderId: 'me',
            body: 'a',
            type: 'text',
            location: null,
            locationSessionId: null,
            createdAt: new Date('2026-06-10T00:00:00Z'),
          },
        ]);

      const page = await service.findMessages('c1', 'me', undefined, 30);
      expect(page.nextCursor).toBeNull();
    });

    it('applies the cursor predicate and binds it', async () => {
      query.mockResolvedValueOnce([{ id: null }]);
      await expect(service.findMessages('c1', 'me', '2026-06-01T00:00:00.000Z')).resolves.toEqual({ messages: [], nextCursor: null });
      expect(query).toHaveBeenCalledTimes(1);
      const [sql, params] = query.mock.calls[0]!;
      expect(sql).not.toContain('INSERT INTO conversation_reads');
      expect(params).toEqual(['c1', 'me', 51, '2026-06-01T00:00:00.000Z']);
    });
  });

  describe('atomic read authorization', () => {
    it('distinguishes an authorized empty first page from forbidden and marks read in the same statement', async () => {
      query.mockResolvedValueOnce([{ id: null }]);
      await expect(service.findMessages('c1', 'me')).resolves.toEqual({ messages: [], nextCursor: null });
      expect(query).toHaveBeenCalledTimes(1);
      const sql = String(query.mock.calls[0]![0]);
      for (const fragment of ['WITH authorized AS MATERIALIZED', 'conversation_members', 'user_blocks', 'deleted_at IS NULL', 'LEFT JOIN LATERAL', 'INSERT INTO conversation_reads']) expect(sql).toContain(fragment);
    });

    it('authorizes explicit read receipt in one statement, rejecting an unauthorized write', async () => {
      query.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 'c1' }]);
      await expect(service.markConversationRead('c1', 'me')).rejects.toBeInstanceOf(ForbiddenException);
      expect(query).toHaveBeenCalledTimes(1);
      await expect(service.markConversationRead('c1', 'me')).resolves.toBeUndefined();
      expect(query).toHaveBeenCalledTimes(2);
      expect(query.mock.calls[0]![0]).toContain('SELECT id FROM marked');
    });
  });

  describe('findConversations', () => {
    it('maps rows and nulls lastMessage when there are no messages', async () => {
      query.mockResolvedValueOnce([
        {
          id: 'c1',
          participant_ids: ['me', 'other'],
          status: 'accepted',
          initiated_by: null,
          last_message_at: null,
          last_body: null,
          last_sender_id: null,
          is_friend: false,
          peer_id: 'other',
          peer_allows_online: true,
          unread_count: 0,
          participants: [
            { id: 'me', displayName: 'Me', avatarUrl: null },
            { id: 'other', displayName: 'Other', avatarUrl: null },
          ],
        },
      ]);

      const list = await service.findConversations('me');
      expect(list[0]!.lastMessage).toBeNull();
      expect(list[0]!.participants.find((p) => p.id === 'other')?.displayName).toBe('Other');
      expect(list[0]!.unreadCount).toBe(0);
      expect(query).toHaveBeenCalledTimes(1);
      expect(query.mock.calls[0]![1]).toEqual(['me', false]);
      expect(String(query.mock.calls[0]?.[0])).toContain("c.kind = 'dm'");
    });

    it('builds lastMessage from the latest body/sender', async () => {
      query.mockResolvedValueOnce([
        {
          id: 'c1',
          participant_ids: ['me', 'other'],
          status: 'accepted',
          initiated_by: null,
          last_message_at: '2026-06-10T00:00:00.000Z',
          last_body: 'yo',
          last_sender_id: 'other',
          is_friend: true,
          peer_id: 'other',
          peer_allows_online: true,
          unread_count: 3,
          participants: [
            { id: 'me', displayName: 'Me', avatarUrl: null },
            { id: 'other', displayName: 'Other', avatarUrl: null },
          ],
        },
      ]);

      query.mockImplementationOnce(async () => await query.mock.results[0]!.value);
      const list = await service.findConversations('me');
      expect(list[0]!.lastMessage?.body).toBe('yo');
      expect(list[0]!.isFriend).toBe(true);
      expect(list[0]!.unreadCount).toBe(3);
      expect(query).toHaveBeenCalledTimes(2);
      expect(query.mock.calls.map(call => call[1])).toEqual([['me', false], ['me', true]]);
    });
  });

  describe('membership helpers', () => {
    it('isParticipant reflects active DM or normalized group membership', async () => {
      query.mockResolvedValueOnce([{ exists: true }]);
      await expect(service.isParticipant('c1', 'me')).resolves.toBe(true);
      const sql = String(query.mock.calls[0]?.[0]);
      expect(sql).toContain("c.kind = 'dm'");
      expect(sql).toContain("c.kind = 'group'");
      expect(sql).toContain('conversation_members');
      expect(sql).toContain('cm.left_at IS NULL');

      query.mockResolvedValueOnce([]);
      await expect(service.isParticipant('c1', 'me')).resolves.toBe(false);
    });

    it('getParticipantIds returns active normalized members for groups or the DM array', async () => {
      query.mockResolvedValueOnce([{ participant_ids: ['a', 'b'] }]);
      await expect(service.getParticipantIds('c1')).resolves.toEqual(['a', 'b']);
      const sql = String(query.mock.calls[0]?.[0]);
      expect(sql).toContain("c.kind = 'group'");
      expect(sql).toContain('conversation_members');
      expect(sql).toContain('cm.left_at IS NULL');

      query.mockResolvedValueOnce([]);
      await expect(service.getParticipantIds('c1')).resolves.toEqual([]);
    });

    it('isDmParticipant rejects groups by requiring kind=dm', async () => {
      query.mockResolvedValueOnce([{ exists: true }]);
      await expect(service.isDmParticipant('c1', 'me')).resolves.toBe(true);
      expect(String(query.mock.calls[0]?.[0])).toContain("c.kind = 'dm'");

      query.mockResolvedValueOnce([]);
      await expect(service.isDmParticipant('group-1', 'me')).resolves.toBe(false);
    });
  });
});
