import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import type { BlocksService } from '../blocks/blocks.service';
import type { PresenceService } from '../presence/presence.service';
import type { FriendsNotifyService } from './friends-notify.service';
import { FriendsService } from './friends.service';
import { ChatService } from '../chat/chat.service';
import { LocationShareService } from '../chat/location-share.service';
import { ChatRealtimeAccessService } from '../chat/chat-realtime-access.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ForbiddenException } from '@nestjs/common';
import { UsersService } from '../users/users.service';
import { PresencePrivacyNotifier } from '../auth/presence-privacy-notifier';
import type { MessagingService } from '../messaging/messaging.service';
import type { S3Service } from '../../common/s3.service';

const enabled = process.env.NEXUS_DISPOSABLE_FRIENDS_PRESENCE === '1';
const suite = enabled ? describe : describe.skip;

function disposableUrl(): string {
  const value = process.env.NEXUS_DISPOSABLE_DATABASE_URL;
  if (process.env.GITHUB_ACTIONS !== 'true'
      || process.env.NEXUS_DISPOSABLE_ROLE_REHEARSAL !== '1' || !value) {
    throw new Error('Friends presence tests require the disposable CI service');
  }
  const url = new URL(value);
  if (url.protocol !== 'postgresql:' || url.hostname !== '127.0.0.1'
      || url.port !== '5432' || url.username !== 'nexa_qa'
      || url.pathname !== '/nexa_qa_bootstrap' || !url.password
      || url.search || url.hash) {
    throw new Error('Unexpected disposable CI database target');
  }
  return value;
}

suite('Friends presence recipient snapshot on disposable PostgreSQL', () => {
  const schema = 'qa_friend_presence_' + randomUUID().replaceAll('-', '');
  const subject = '22222222-2222-4222-8222-222222222222';
  const low = '11111111-1111-4111-8111-111111111111';
  const high = '33333333-3333-4333-8333-333333333333';
  let db: DataSource;
  let created = false;
  let service: FriendsService;
  let chat: ChatService;
  let realtimeAccess: ChatRealtimeAccessService;
  const dm = randomUUID();
  const group = randomUUID();
  const whichAreOnline = jest.fn<Promise<Set<string>>, [string[]]>();

  beforeAll(async () => {
    db = await new DataSource({
      type: 'postgres', url: disposableUrl(), entities: [],
      extra: { options: '-c search_path=' + schema + ' -c statement_timeout=5000' },
    }).initialize();
    await db.query('CREATE SCHEMA ' + schema);
    created = true;
    await db.query(`
      CREATE TABLE users (
        id uuid PRIMARY KEY,
        display_name text NOT NULL DEFAULT 'QA',
        avatar_url text,
        deleted_at timestamptz,
        auth_version integer NOT NULL DEFAULT 0,
        friends_see_online_status boolean,
        updated_at timestamptz NOT NULL DEFAULT NOW()
      );
      CREATE TABLE friendships (
        user_low_id uuid NOT NULL REFERENCES users(id),
        user_high_id uuid NOT NULL REFERENCES users(id),
        created_at timestamptz NOT NULL DEFAULT NOW(),
        PRIMARY KEY (user_low_id, user_high_id),
        CHECK (user_low_id < user_high_id)
      );
      CREATE TABLE user_blocks (
        blocker_id uuid NOT NULL,
        blocked_id uuid NOT NULL,
        PRIMARY KEY (blocker_id, blocked_id)
      );
      CREATE TABLE conversations (id uuid PRIMARY KEY, kind text NOT NULL, participant_ids uuid[] NOT NULL, status text NOT NULL, initiated_by uuid, last_message_at timestamptz);
      CREATE TABLE messages (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), conversation_id uuid NOT NULL, sender_id uuid NOT NULL, body text NOT NULL, type text NOT NULL DEFAULT 'text', location jsonb, location_session_id uuid, created_at timestamptz NOT NULL DEFAULT NOW());
      CREATE INDEX messages_convo_created_idx ON messages(conversation_id, created_at DESC);
      CREATE TABLE chat_location_sessions (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), conversation_id uuid NOT NULL, sharer_id uuid NOT NULL,
        status text NOT NULL DEFAULT 'active', duration text NOT NULL, started_at timestamptz NOT NULL DEFAULT NOW(),
        ends_at timestamptz, last_lat double precision NOT NULL, last_lng double precision NOT NULL,
        last_updated_at timestamptz NOT NULL DEFAULT NOW(), ended_at timestamptz, end_reason text
      );
      CREATE TABLE device_tokens (user_id uuid NOT NULL, token text NOT NULL, last_seen_at timestamptz NOT NULL DEFAULT NOW());
      CREATE TABLE notification_preferences (user_id uuid NOT NULL, channel text NOT NULL, enabled boolean NOT NULL, PRIMARY KEY(user_id,channel));
      CREATE TABLE conversation_reads (conversation_id uuid NOT NULL, user_id uuid NOT NULL, last_read_at timestamptz NOT NULL, PRIMARY KEY(conversation_id,user_id));
      CREATE TABLE conversation_members (conversation_id uuid NOT NULL, user_id uuid NOT NULL, joined_at timestamptz NOT NULL DEFAULT NOW(), left_at timestamptz, PRIMARY KEY(conversation_id,user_id));
    `);
    const presence = { whichAreOnline } as unknown as PresenceService;
    service = new FriendsService(db, {} as BlocksService, presence, {} as FriendsNotifyService);
    chat = new ChatService(db, presence);
    realtimeAccess = new ChatRealtimeAccessService(db);
  }, 30_000);

  afterAll(async () => {
    if (!db?.isInitialized) return;
    try {
      if (created) await db.query('DROP SCHEMA ' + schema + ' CASCADE');
    } finally {
      await db.destroy();
    }
  });

  beforeEach(async () => {
    whichAreOnline.mockReset().mockImplementation(async ids => new Set(ids));
    await db.query('TRUNCATE device_tokens, notification_preferences, conversation_members, conversation_reads, messages, chat_location_sessions, conversations, user_blocks, friendships, users');
    await db.query('INSERT INTO users(id,friends_see_online_status) VALUES ($1,true),($2,true),($3,true)', [subject, low, high]);
    await db.query('INSERT INTO friendships(user_low_id,user_high_id) VALUES ($1,$2),($2,$3)', [low, subject, high]);
    await db.query("INSERT INTO conversations(id,kind,participant_ids,status) VALUES ($1,'dm',ARRAY[$2,$3]::uuid[],'accepted'),($4,'dm',ARRAY[$3,$5]::uuid[],'accepted')", [dm, low, subject, randomUUID(), high]);
  });

  // Include messages inserted with PostgreSQL NOW() on every run, even after a year boundary.
  const historyCursor = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

  const recipients = () => service.listAuthorizedPresenceRecipients(subject);

  it('allows both orientations of a live friendship and preserves the existing NULL preference default', async () => {
    expect(await recipients()).toEqual([low, high]);
    await db.query('UPDATE users SET friends_see_online_status=NULL WHERE id=$1', [subject]);
    expect(await service.friendsSeeOnlineStatus(subject)).toBe(true);
    expect(await recipients()).toEqual([low, high]);
  });

  it('denies a missing subject and a soft-deleted subject', async () => {
    expect(await service.friendsSeeOnlineStatus(randomUUID())).toBe(false);
    expect(await service.listAuthorizedPresenceRecipients(randomUUID())).toEqual([]);
    await db.query('UPDATE users SET deleted_at=NOW() WHERE id=$1', [subject]);
    expect(await service.friendsSeeOnlineStatus(subject)).toBe(false);
    expect(await recipients()).toEqual([]);
  });

  it('publishes the committed profile update only for an existing live row', async () => {
    const notifier = new PresencePrivacyNotifier();
    const users = new UsersService(db, {} as PresenceService, {} as MessagingService, {} as S3Service,
      {} as BlocksService, undefined, undefined, undefined, notifier);
    jest.spyOn(users, 'getProfile').mockResolvedValue({} as Awaited<ReturnType<UsersService['getProfile']>>);
    const observations: Array<Promise<string[]>> = [];
    const notify = jest.fn((id: string) => { observations.push(service.listAuthorizedPresenceRecipients(id)); });
    const unsubscribe = notifier.subscribe(notify);
    try {
      await users.updateProfile(subject, { friendsSeeOnlineStatus: false });
      expect(notify.mock.calls).toEqual([[subject]]);
      expect(await Promise.all(observations)).toEqual([[]]);
      await users.updateProfile(randomUUID(), { friendsSeeOnlineStatus: false });
      await db.query('UPDATE users SET deleted_at=NOW() WHERE id=$1', [subject]);
      await users.updateProfile(subject, { friendsSeeOnlineStatus: true });
      expect(notify).toHaveBeenCalledTimes(1);
    } finally { unsubscribe(); }
  });

  it('keeps neutral invalidation eligible after opt-out without granting presence', async () => {
    await db.query('UPDATE users SET friends_see_online_status=false WHERE id=$1', [subject]);
    expect(await recipients()).toEqual([]);
    expect(await service.listPresenceInvalidationRecipients(subject)).toEqual([low, high]);
    await db.query('INSERT INTO user_blocks VALUES ($1,$2)', [low, subject]);
    expect(await service.listPresenceInvalidationRecipients(subject)).toEqual([high]);
    await db.query('UPDATE users SET deleted_at=NOW() WHERE id=$1', [high]);
    expect(await service.listPresenceInvalidationRecipients(subject)).toEqual([]);
    expect(await service.listPresenceInvalidationRecipients(randomUUID())).toEqual([]);
  });

  it.each(['subject-blocks-peer', 'peer-blocks-subject'] as const)('REST lists omit blocked peers even while friendship remains: %s', async direction => {
    const pair = direction === 'subject-blocks-peer' ? [subject, low] : [low, subject];
    await db.query('INSERT INTO user_blocks VALUES ($1,$2)', pair);
    expect((await service.listFriends(subject)).items.map(row => row.userId)).toEqual([high]);
    expect((await chat.findConversations(subject)).map(row => row.participantIds.find(id => id !== subject))).toEqual([high]);
    expect(await service.listFriends(randomUUID())).toEqual({ items: [], nextCursor: null });
    await db.query('UPDATE users SET deleted_at=NOW() WHERE id=$1', [subject]);
    expect((await service.listFriends(subject)).items).toEqual([]);
    expect(await chat.findConversations(subject)).toEqual([]);
  });

  it.each([
    { label: 'opt-out', sql: 'UPDATE users SET friends_see_online_status=false WHERE id=$1', args: [low], absent: false, unfriended: false },
    { label: 'block', sql: 'INSERT INTO user_blocks VALUES ($1,$2)', args: [low, subject], absent: true, unfriended: false },
    { label: 'unfriend', sql: 'DELETE FROM friendships WHERE user_low_id=$1 AND user_high_id=$2', args: [low, subject], absent: false, unfriended: true },
    { label: 'deleted peer', sql: 'UPDATE users SET deleted_at=NOW() WHERE id=$1', args: [low], absent: true, unfriended: false },
  ])('REST reauthorizes after committed $label during pending presence lookup', async ({ sql, args, absent, unfriended }) => {
    let entered = 0;
    let both!: () => void;
    let release!: () => void;
    const started = new Promise<void>(resolve => { both = resolve; });
    const resume = new Promise<void>(resolve => { release = resolve; });
    whichAreOnline.mockImplementation(async ids => {
      if (++entered === 2) both();
      await resume;
      return new Set(ids);
    });
    const lists = Promise.all([service.listFriends(subject), chat.findConversations(subject)]);
    try {
      await Promise.race([started, lists.then(() => { throw new Error('REST completed before presence barrier'); })]);
      const writer = db.createQueryRunner();
      await writer.connect();
      try {
        await writer.startTransaction();
        await writer.query(sql, args);
        await writer.commitTransaction();
      } finally {
        if (writer.isTransactionActive) await writer.rollbackTransaction();
        await writer.release();
      }
    } finally { release(); }
    const [friendsPage, conversations] = await lists;
    const friend = friendsPage.items.find(row => row.userId === low);
    const dm = conversations.find(row => row.participantIds.includes(low));
    if (absent || unfriended) expect(friend).toBeUndefined();
    else expect(friend?.online).toBeNull();
    if (absent) expect(dm).toBeUndefined();
    else expect(dm?.peerOnline).toBeNull();
    expect(friendsPage.items.find(row => row.userId === high)?.online).toBe(true);
    expect(conversations.find(row => row.participantIds.includes(high))?.peerOnline).toBe(true);
  });

  it('reads and marks an empty authorized page, denies outsiders and skips receipt on cursor pages', async () => {
    await expect(chat.findMessages(dm, subject, historyCursor)).resolves.toEqual({ messages: [], nextCursor: null });
    expect(await db.query('SELECT * FROM conversation_reads')).toEqual([]);
    await expect(chat.findMessages(dm, high)).rejects.toBeInstanceOf(ForbiddenException);
    expect(await db.query('SELECT * FROM conversation_reads')).toEqual([]);
    await expect(chat.findMessages(dm, subject)).resolves.toEqual({ messages: [], nextCursor: null });
    expect(await db.query('SELECT user_id FROM conversation_reads')).toEqual([{ user_id: subject }]);
  });

  it.each([
    { label: 'block', sql: 'INSERT INTO user_blocks VALUES ($1,$2)', params: [low, subject] },
    { label: 'reverse block', sql: 'INSERT INTO user_blocks VALUES ($1,$2)', params: [subject, low] },
    { label: 'deleted peer', sql: 'UPDATE users SET deleted_at=NOW() WHERE id=$1', params: [low] },
    { label: 'deleted viewer', sql: 'UPDATE users SET deleted_at=NOW() WHERE id=$1', params: [subject] },
  ])('denies history, receipt and realtime after committed $label', async ({ sql, params }) => {
    await db.query("INSERT INTO messages(conversation_id,sender_id,body) VALUES ($1,$2,'synthetic')", [dm, low]);
    const writer = db.createQueryRunner();
    await writer.connect();
    try {
      await writer.startTransaction();
      await writer.query(sql, params);
      // The uncommitted revocation is invisible to a separate statement snapshot.
      expect((await chat.findMessages(dm, subject, historyCursor)).messages).toHaveLength(1);
      await writer.commitTransaction();
      await expect(chat.findMessages(dm, subject)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(chat.findMessages(dm, subject, historyCursor)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(chat.markConversationRead(dm, subject)).rejects.toBeInstanceOf(ForbiddenException);
      expect(await chat.isDmParticipant(dm, subject)).toBe(false);
      expect(await realtimeAccess.getRecipientIds(dm)).toEqual([]);
      expect(await db.query('SELECT * FROM conversation_reads')).toEqual([]);
      expect(await db.query('SELECT body FROM messages WHERE conversation_id=$1', [dm])).toEqual([{ body: 'synthetic' }]);
    } finally {
      if (writer.isTransactionActive) await writer.rollbackTransaction();
      await writer.release();
    }
  });

  it('denies a send after a committed block without writing a message or receipt', async () => {
    await db.query('INSERT INTO user_blocks VALUES ($1,$2)', [low, subject]);
    await expect(chat.persist(dm, subject, 'denied')).rejects.toBeInstanceOf(ForbiddenException);
    expect(await db.query('SELECT id FROM messages WHERE conversation_id=$1', [dm])).toEqual([]);
    expect(await db.query('SELECT * FROM conversation_reads')).toEqual([]);
  });

  it('persists authorized location-session messages and hides coordinates in history', async () => {
    const sessionId = randomUUID();
    const location = { lat: 1.23, lng: 4.56 };
    const written = await chat.persistLocationSession(dm, subject, sessionId, 'synthetic location session', location);
    expect(written.locationSessionId).toBe(sessionId);
    expect(await db.query('SELECT location FROM messages WHERE id=$1', [written.id])).toEqual([{ location }]);
    const page = await chat.findMessages(dm, low);
    expect(page.messages).toHaveLength(1);
    expect(page.messages[0]?.location).toBeNull();
    expect(page.messages[0]?.locationSessionId).toBe(sessionId);
    await db.query('INSERT INTO user_blocks VALUES ($1,$2)', [low, subject]);
    await expect(chat.persistLocationSession(dm, subject, sessionId, 'denied', location)).rejects.toBeInstanceOf(ForbiddenException);
    expect(await db.query('SELECT id FROM messages WHERE conversation_id=$1', [dm])).toEqual([{ id: written.id }]);
  });

  it('redacts historical location on first and cursor pages after unfriend', async () => {
    await db.query("INSERT INTO messages(conversation_id,sender_id,body,type,location,location_session_id) VALUES ($1,$2,'synthetic','location_session',$3::jsonb,$4)", [dm, low, JSON.stringify({ lat: 43.2, lng: 27.9 }), randomUUID()]);
    await db.query('DELETE FROM friendships WHERE user_low_id=$1 AND user_high_id=$2', [low, subject]);
    for (const cursor of [undefined, historyCursor]) {
      const page = await chat.findMessages(dm, subject, cursor);
      expect(page.messages).toHaveLength(1);
      expect(page.messages[0]?.location).toBeNull();
    }
  });

  it('rejects malformed DM pairs in history and realtime even if the viewer is present', async () => {
    for (const ids of [[subject], [subject, subject], [subject, low, high], [subject, randomUUID()]]) {
      await db.query('UPDATE conversations SET participant_ids=$2::uuid[] WHERE id=$1', [dm, ids]);
      await expect(chat.findMessages(dm, subject)).rejects.toBeInstanceOf(ForbiddenException);
      expect(await realtimeAccess.getRecipientIds(dm)).toEqual([]);
    }
    expect(await db.query('SELECT * FROM conversation_reads')).toEqual([]);
  });

  it('uses active normalized group membership and rejects a committed leave', async () => {
    await db.query("INSERT INTO conversations(id,kind,participant_ids,status) VALUES ($1,'group',ARRAY[]::uuid[],'accepted')", [group]);
    await db.query('INSERT INTO conversation_members(conversation_id,user_id) VALUES ($1,$2),($1,$3)', [group, subject, low]);
    await db.query("INSERT INTO messages(conversation_id,sender_id,body) VALUES ($1,$2,'group fixture')", [group, low]);
    expect((await chat.findMessages(group, subject, historyCursor)).messages).toHaveLength(1);
    const writer = db.createQueryRunner();
    await writer.connect();
    try {
      await writer.startTransaction();
      await writer.query('UPDATE conversation_members SET left_at=NOW() WHERE conversation_id=$1 AND user_id=$2', [group, subject]);
      expect((await chat.findMessages(group, subject, historyCursor)).messages).toHaveLength(1);
      await writer.commitTransaction();
      await expect(chat.findMessages(group, subject)).rejects.toBeInstanceOf(ForbiddenException);
      expect(await db.query('SELECT * FROM conversation_reads')).toEqual([]);
    } finally {
      if (writer.isTransactionActive) await writer.rollbackTransaction();
      await writer.release();
    }
  });

  it('bounds round trips for list reauthorization and atomic history regardless of peer count', async () => {
    const spy = jest.spyOn(db, 'query');
    try {
      await service.listFriends(subject);
      expect(spy).toHaveBeenCalledTimes(2);
      expect(whichAreOnline).toHaveBeenCalledTimes(1);
      spy.mockClear(); whichAreOnline.mockClear();
      await chat.findConversations(subject);
      expect(spy).toHaveBeenCalledTimes(2);
      expect(whichAreOnline).toHaveBeenCalledTimes(1);
      spy.mockClear();
      await chat.findMessages(dm, subject);
      expect(spy).toHaveBeenCalledTimes(1);
      spy.mockClear();
      await chat.findMessages(dm, subject, historyCursor);
      expect(spy).toHaveBeenCalledTimes(1);
    } finally { spy.mockRestore(); }
  });

  it('uses the post-presence summary snapshot and does not reuse an old message or unread count', async () => {
    await db.query("INSERT INTO messages(conversation_id,sender_id,body,created_at) VALUES ($1,$2,'old synthetic',NOW()-INTERVAL '1 hour')", [dm, low]);
    let entered!: () => void;
    let release!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    const resume = new Promise<void>(resolve => { release = resolve; });
    whichAreOnline.mockImplementationOnce(async ids => {
      entered();
      await resume;
      return new Set(ids);
    });
    const pending = chat.findConversations(subject);
    try {
      await Promise.race([started, pending.then(() => { throw new Error('Expected presence barrier'); })]);
      await db.query('DELETE FROM messages WHERE conversation_id=$1', [dm]);
      await db.query("INSERT INTO messages(conversation_id,sender_id,body) VALUES ($1,$2,'current synthetic')", [dm, low]);
    } finally { release(); }
    const current = (await pending).find(row => row.id === dm);
    expect(current?.lastMessage?.body).toBe('current synthetic');
    expect(current?.unreadCount).toBe(1);
    expect(current?.peerOnline).toBe(true);
  });

  it('profiles indexed history and batched authorization with 32 peers and 32000 synthetic messages', async () => {
    await db.query(`
      WITH peers AS (
        INSERT INTO users(id,friends_see_online_status)
        SELECT gen_random_uuid(), true FROM generate_series(1,30)
        RETURNING id
      ), edges AS (
        INSERT INTO friendships(user_low_id,user_high_id)
        SELECT LEAST(id,$1::uuid), GREATEST(id,$1::uuid) FROM peers
      )
      INSERT INTO conversations(id,kind,participant_ids,status)
      SELECT gen_random_uuid(),'dm',ARRAY[$1::uuid,id],'accepted' FROM peers
    `, [subject]);
    await db.query(`
      INSERT INTO messages(conversation_id,sender_id,body,created_at)
      SELECT c.id, $1, 'synthetic message', NOW() - n * INTERVAL '1 second'
        FROM conversations c CROSS JOIN generate_series(1,1000) n
    `, [subject]);
    await db.query('ANALYZE users, friendships, user_blocks, conversations, messages, conversation_reads, conversation_members');

    interface PlanNode {
      'Node Type': string;
      'Relation Name'?: string;
      'Index Name'?: string;
      'Actual Loops'?: number;
      Plans?: PlanNode[];
    }
    interface Explain {
      Plan: PlanNode;
      'Execution Time': number;
      'Planning Time': number;
    }
    const flatten = (root: PlanNode): PlanNode[] => [root, ...(root.Plans ?? []).flatMap(flatten)];
    const spy = jest.spyOn(db, 'query');
    const captured: Array<{ label: string; sql: string; params: unknown[] }> = [];
    function capture(label: string, call = 0): void {
      const first = spy.mock.calls[call];
      if (!first) throw new Error('Expected service query');
      captured.push({ label, sql: first[0], params: first[1] ?? [] });
    }
    try {
      expect((await service.listFriends(subject, undefined, 100)).items).toHaveLength(32);
      expect(spy).toHaveBeenCalledTimes(2);
      expect(whichAreOnline).toHaveBeenCalledTimes(1);
      capture('friends');
      spy.mockClear(); whichAreOnline.mockClear();

      expect(await chat.findConversations(subject)).toHaveLength(32);
      expect(spy).toHaveBeenCalledTimes(2);
      expect(whichAreOnline).toHaveBeenCalledTimes(1);
      capture('connections_authorize');
      capture('connections_summary', 1);
      spy.mockClear();

      const first = await chat.findMessages(dm, subject, undefined, 50);
      expect(first.messages).toHaveLength(50);
      expect(first.nextCursor).not.toBeNull();
      expect(spy).toHaveBeenCalledTimes(1);
      spy.mockClear();

      const next = await chat.findMessages(dm, subject, first.nextCursor ?? undefined, 50);
      expect(next.messages).toHaveLength(50);
      expect(next.messages.every(row => !first.messages.some(previous => previous.id === row.id))).toBe(true);
      expect(spy).toHaveBeenCalledTimes(1);
      capture('history_cursor');
    } finally { spy.mockRestore(); }

    // Only read-only statements were captured. Never EXPLAIN ANALYZE a receipt write.
    for (const { label, sql, params } of captured) {
      expect(sql).not.toMatch(/\b(?:INSERT|UPDATE|DELETE)\b/i);
      const rows = await db.query<Array<{ 'QUERY PLAN': Explain[] }>>(
        'EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ' + sql, params,
      );
      const plan = rows[0]?.['QUERY PLAN'][0];
      if (!plan) throw new Error('Missing PostgreSQL JSON plan: ' + label);
      const nodes = flatten(plan.Plan);
      const indexes = [...new Set(nodes.flatMap(node => node['Index Name'] ? [node['Index Name']] : []))];
      expect(Number.isFinite(plan['Execution Time'])).toBe(true);
      if (label === 'connections_authorize') {
        expect(nodes.filter(node => node['Relation Name'] === 'messages').every(node => (node['Actual Loops'] ?? 0) === 0)).toBe(true);
      }
      if (label === 'connections_summary') {
        expect(nodes.some(node => node['Relation Name'] === 'messages' && (node['Actual Loops'] ?? 0) > 0)).toBe(true);
      }
      if (label === 'history_cursor') {
        expect(indexes).toContain('messages_convo_created_idx');
        expect(nodes.some(node => node['Node Type'] === 'Seq Scan' && node['Relation Name'] === 'messages')).toBe(false);
      }
      console.log('QA_CHAT_QUERY_PLAN ' + JSON.stringify({
        label, peers: 32, messages: 32000, indexes,
        executionMs: plan['Execution Time'], planningMs: plan['Planning Time'],
      }));
    }

    await db.query('UPDATE users SET friends_see_online_status=false WHERE id<>$1', [subject]);
    const hiddenSpy = jest.spyOn(db, 'query');
    whichAreOnline.mockClear();
    try {
      expect((await service.listFriends(subject, undefined, 100)).items.every(row => row.online === null)).toBe(true);
      expect(hiddenSpy).toHaveBeenCalledTimes(1);
      hiddenSpy.mockClear();
      expect((await chat.findConversations(subject)).every(row => row.peerOnline === null)).toBe(true);
      expect(hiddenSpy).toHaveBeenCalledTimes(1);
      expect(whichAreOnline).not.toHaveBeenCalled();
    } finally { hiddenSpy.mockRestore(); }
  }, 30_000);

  it('excludes deleted peers', async () => {
    await db.query('UPDATE users SET deleted_at=NOW() WHERE id=$1', [low]);
    expect(await recipients()).toEqual([high]);
  });

  it.each(['subject-blocks-peer', 'peer-blocks-subject'] as const)('enforces bilateral blocks: %s', async direction => {
    const pair = direction === 'subject-blocks-peer' ? [subject, low] : [low, subject];
    await db.query('INSERT INTO user_blocks VALUES ($1,$2)', pair);
    expect(await recipients()).toEqual([high]);
  });

  it.each([
    { label: 'privacy opt-out', sql: 'UPDATE users SET friends_see_online_status=false WHERE id=$1', args: [subject], expected: [] },
    { label: 'friendship removal', sql: 'DELETE FROM friendships WHERE user_low_id=$1 AND user_high_id=$2', args: [low, subject], expected: [high] },
    { label: 'bilateral block', sql: 'INSERT INTO user_blocks VALUES ($1,$2)', args: [low, subject], expected: [high] },
  ])('observes committed $label on the next statement snapshot', async ({ sql, args, expected }) => {
    const writer = db.createQueryRunner();
    await writer.connect();
    try {
      await writer.startTransaction('READ COMMITTED');
      await writer.query(sql, args);
      // A separate pool connection observes the previously committed state.
      expect(await recipients()).toEqual([low, high]);
      await writer.commitTransaction();
      // A new statement sees the committed revocation, with no cached grant.
      expect(await recipients()).toEqual(expected);
      if (expected.length === 0) expect(await service.friendsSeeOnlineStatus(subject)).toBe(false);
    } finally {
      if (writer.isTransactionActive) await writer.rollbackTransaction();
      await writer.release();
    }
  });
  describe('Atomic location session operations', () => {
    const initial = { lat: 43.2, lng: 27.9 };
    const changed = { lat: 43.21, lng: 27.91 };
    const location = () => new LocationShareService(db, chat);
    const start = () => location().start(subject, dm, '15m', initial);
    async function readySession(): Promise<string> {
      const { session } = await start();
      await db.query("UPDATE chat_location_sessions SET last_updated_at=NOW()-interval '10 seconds' WHERE id=$1", [session.id]);
      return session.id;
    }

    it('serializes parallel starts with one active row and no orphan messages', async () => {
      const [a,b] = await Promise.all([start(), start()]);
      expect(a.session.id).not.toBe(b.session.id);
      expect(await db.query("SELECT count(*)::int AS count FROM chat_location_sessions WHERE status='active'")).toEqual([{count:1}]);
      expect(await db.query("SELECT count(*)::int AS count FROM messages m JOIN chat_location_sessions s ON s.id=m.location_session_id")).toEqual([{count:2}]);
    });

    it('rolls back replacement when the message request gate denies the second start', async () => {
      const { session } = await start();
      await db.query("UPDATE conversations SET status='pending', initiated_by=$2 WHERE id=$1", [dm,subject]);
      await expect(start()).rejects.toMatchObject({response:{code:'chat.request_pending'}});
      expect(await db.query("SELECT id,status FROM chat_location_sessions")).toEqual([{id:session.id,status:'active'}]);
      expect(await db.query('SELECT count(*)::int AS count FROM messages')).toEqual([{count:1}]);
    });

    it('permits at most one concurrent precise update inside the rate-limit interval', async () => {
      const id = await readySession();
      const results = await Promise.allSettled([
        location().update(subject,id,changed),
        location().update(subject,id,{lat:43.22,lng:27.92}),
      ]);
      expect(results.filter(result => result.status==='fulfilled')).toHaveLength(1);
      expect(results.filter(result => result.status==='rejected')).toHaveLength(1);
      const [row] = await db.query<Array<{last_lat:number}>>('SELECT last_lat FROM chat_location_sessions WHERE id=$1',[id]);
      expect([43.21,43.22]).toContain(row?.last_lat);
    });

    it('resolves only the current location version and viewer epoch at delivery time', async () => {
      const id = await readySession();
      const { updatedAt } = await location().update(subject,id,changed);
      await db.query('UPDATE users SET auth_version=2 WHERE id=$1',[low]);
      const event = {conversationId:dm,sessionId:id,location:changed,updatedAt};
      await expect(location().findUpdateForDelivery(dm,id,low,updatedAt)).resolves.toEqual({event,credentialVersion:2});
      await expect(location().findUpdateForDelivery(dm,id,high,updatedAt)).resolves.toBeNull();
      await expect(location().findUpdateForDelivery(dm,id,low,new Date(Date.parse(updatedAt)-1).toISOString())).resolves.toBeNull();
      const writer = db.createQueryRunner();
      await writer.connect();
      try {
        await writer.startTransaction();
        await writer.query('INSERT INTO user_blocks VALUES ($1,$2)', [low,subject]);
        await writer.commitTransaction();
        await expect(location().findUpdateForDelivery(dm,id,low,updatedAt)).resolves.toBeNull();
      } finally {
        if (writer.isTransactionActive) await writer.rollbackTransaction();
        await writer.release();
      }
    });

    it('binds a start to the persisted message and active session, redacts the historical point, and denies after replacement', async () => {
      const first = await start();
      await db.query('UPDATE users SET auth_version=3 WHERE id=$1', [low]);
      await expect(location().findStartForDelivery(dm, first.session.id, low, first.message.id)).resolves.toEqual({
        credentialVersion: 3, event: { session: first.session, message: { ...first.message, location: null } },
      });
      await expect(location().findStartForDelivery(dm, first.session.id, high, first.message.id)).resolves.toBeNull();
      await expect(location().findStartForDelivery(dm, first.session.id, low, randomUUID())).resolves.toBeNull();
      const second = await start();
      await expect(location().findStartForDelivery(dm, first.session.id, low, first.message.id)).resolves.toBeNull();
      await expect(location().findStartForDelivery(dm, second.session.id, low, first.message.id)).resolves.toBeNull();
      await db.query('INSERT INTO user_blocks VALUES ($1,$2)', [low,subject]);
      await expect(location().findStartForDelivery(dm, second.session.id, low, second.message.id)).resolves.toBeNull();
    });

    it('resolves only the committed terminal version and reason, with current viewer epoch and no coordinates', async () => {
      const { session, message } = await start();
      const service = location();
      const wrongTime = new Date(Date.now() - 60_000).toISOString();
      await expect(service.findEndedForDelivery(dm, session.id, low, wrongTime)).resolves.toBeNull();
      const { endedAt } = await service.stop(subject,session.id);
      await db.query('UPDATE users SET auth_version=4 WHERE id=$1', [low]);
      await expect(service.findEndedForDelivery(dm, session.id, low, endedAt)).resolves.toEqual({
        credentialVersion: 4, event: { conversationId:dm, sessionId:session.id, reason:'stopped', endedAt },
      });
      await expect(service.findEndedForDelivery(dm, session.id, low, wrongTime)).resolves.toBeNull();
      await expect(service.findEndedForDelivery(dm, session.id, high, endedAt)).resolves.toBeNull();
      await expect(service.findStartForDelivery(dm, session.id, low, message.id)).resolves.toBeNull();
      await db.query('INSERT INTO user_blocks VALUES ($1,$2)', [subject,low]);
      await expect(service.findEndedForDelivery(dm, session.id, low, endedAt)).resolves.toBeNull();
    });

    it('returns a successful stop for only one of two concurrent requests', async () => {
      const id = await readySession();
      const results = await Promise.allSettled([location().stop(subject,id),location().stop(subject,id)]);
      expect(results.filter(result => result.status==='fulfilled')).toHaveLength(1);
      expect(results.filter(result => result.status==='rejected')).toHaveLength(1);
      expect(await db.query('SELECT status,end_reason FROM chat_location_sessions WHERE id=$1',[id])).toEqual([{status:'ended',end_reason:'stopped'}]);
    });

    it.each(['update','read'] as const)('rejects precise %s when a separate writer commits a block after prechecks', async operation => {
      const id = await readySession();
      const writer = db.createQueryRunner();
      await writer.connect();
      const actualQuery = db.query.bind(db);
      const spy = jest.spyOn(db,'query');
      let committed = false;
      try {
        spy.mockImplementation(async (sql:string, params?:unknown[]) => {
          if (!committed && (operation==='update' ? sql.includes('UPDATE chat_location_sessions AS s') : sql.includes('SELECT s.* FROM chat_location_sessions'))) {
            await writer.startTransaction();
            await writer.query('INSERT INTO user_blocks VALUES ($1,$2)', [low,subject]);
            await writer.commitTransaction();
            committed = true;
          }
          return actualQuery(sql,params);
        });
        if (operation==='update') {
          await expect(location().update(subject,id,changed)).rejects.toMatchObject({response:{code:'location.ended'}});
        } else {
          await expect(location().findActiveForConversation(dm,low)).resolves.toBeNull();
        }
        expect(committed).toBe(true);
      } finally {
        spy.mockRestore();
        if (writer.isTransactionActive) await writer.rollbackTransaction();
        await writer.release();
      }
      expect(await db.query('SELECT last_lat,last_lng FROM chat_location_sessions WHERE id=$1',[id])).toEqual([{last_lat:initial.lat,last_lng:initial.lng}]);
    });

    it.each(['expired','stale'] as const)('denies %s sessions before the sweeper runs', async reason => {
      const id = await readySession();
      await db.query(reason==='expired'
        ? "UPDATE chat_location_sessions SET ends_at=NOW()-interval '1 second' WHERE id=$1"
        : "UPDATE chat_location_sessions SET last_updated_at=NOW()-interval '2 minutes' WHERE id=$1", [id]);
      await expect(location().findActiveForConversation(dm,low)).resolves.toBeNull();
      await expect(location().update(subject,id,changed)).rejects.toMatchObject({response:{code:'location.ended'}});
      expect(await db.query('SELECT last_lat,last_lng FROM chat_location_sessions WHERE id=$1',[id])).toEqual([{last_lat:initial.lat,last_lng:initial.lng}]);
    });
  });

  it.each([
    { label: 'block', sql: 'INSERT INTO user_blocks VALUES ($1,$2)', params: [low, subject] },
    { label: 'recipient deletion', sql: 'UPDATE users SET deleted_at=NOW() WHERE id=$1', params: [low] },
    { label: 'sender deletion', sql: 'UPDATE users SET deleted_at=NOW() WHERE id=$1', params: [subject] },
    { label: 'message opt-out', sql: "INSERT INTO notification_preferences VALUES ($1,'messages',false)", params: [low] },
    { label: 'token removal', sql: 'DELETE FROM device_tokens WHERE user_id=$1', params: [low] },
  ])('final push SQL denies $label committed after initial recipient snapshot', async ({sql,params}) => {
    await db.query("INSERT INTO device_tokens(user_id,token) VALUES ($1,'qa-recipient-token'),($2,'qa-unrelated-token')", [low, high]);
    const notifications = new NotificationsService(db);
    const tokens = (notifications as unknown as {
      getAuthorizedMessageTokens(conversationId: string, senderId: string, recipientId: string): Promise<string[]>;
    }).getAuthorizedMessageTokens.bind(notifications);
    expect(await realtimeAccess.getRecipientIds(dm)).toEqual([low, subject]);
    expect(await tokens(dm, subject, low)).toEqual(['qa-recipient-token']);
    const writer = db.createQueryRunner();
    await writer.connect();
    try {
      await writer.startTransaction();
      await writer.query(sql, params);
      await writer.commitTransaction();
      expect(await tokens(dm, subject, low)).toEqual([]);
      expect(await tokens(dm, subject, high)).toEqual([]);
    } finally {
      if (writer.isTransactionActive) await writer.rollbackTransaction();
      await writer.release();
    }
  });

  it('suppresses a token registered to multiple accounts in both chat and generic push lookups', async () => {
    await db.query("INSERT INTO device_tokens(user_id,token) VALUES ($1,'qa-shared-token'),($2,'qa-shared-token'),($1,'qa-exclusive-token')", [low, high]);
    const notifications = new NotificationsService(db);
    const access = notifications as unknown as {
      getAuthorizedMessageTokens(conversationId: string, senderId: string, recipientId: string): Promise<string[]>;
      getTokens(userId: string): Promise<string[]>;
    };
    expect(await access.getAuthorizedMessageTokens(dm, subject, low)).toEqual(['qa-exclusive-token']);
    expect(await access.getTokens(low)).toEqual(['qa-exclusive-token']);
    expect(await access.getTokens(high)).toEqual([]);
    await db.query('UPDATE users SET deleted_at=NOW() WHERE id=$1', [high]);
    expect(await access.getTokens(low)).toEqual(['qa-exclusive-token']);
    await db.query('DELETE FROM device_tokens WHERE user_id=$1', [high]);
    expect(await access.getTokens(low)).toEqual(expect.arrayContaining(['qa-shared-token','qa-exclusive-token']));
  });

});
