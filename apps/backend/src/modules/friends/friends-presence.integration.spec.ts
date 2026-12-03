import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import type { BlocksService } from '../blocks/blocks.service';
import type { PresenceService } from '../presence/presence.service';
import type { FriendsNotifyService } from './friends-notify.service';
import { FriendsService } from './friends.service';
import { ChatService } from '../chat/chat.service';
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
      CREATE TABLE messages (conversation_id uuid NOT NULL, sender_id uuid NOT NULL, body text NOT NULL, created_at timestamptz NOT NULL DEFAULT NOW());
      CREATE TABLE conversation_reads (conversation_id uuid NOT NULL, user_id uuid NOT NULL, last_read_at timestamptz);
    `);
    const presence = { whichAreOnline } as unknown as PresenceService;
    service = new FriendsService(db, {} as BlocksService, presence, {} as FriendsNotifyService);
    chat = new ChatService(db, presence);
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
    await db.query('TRUNCATE conversation_reads, messages, conversations, user_blocks, friendships, users');
    await db.query('INSERT INTO users(id,friends_see_online_status) VALUES ($1,true),($2,true),($3,true)', [subject, low, high]);
    await db.query('INSERT INTO friendships(user_low_id,user_high_id) VALUES ($1,$2),($2,$3)', [low, subject, high]);
    await db.query("INSERT INTO conversations(id,kind,participant_ids,status) VALUES ($1,'dm',ARRAY[$2,$3]::uuid[],'accepted'),($4,'dm',ARRAY[$3,$5]::uuid[],'accepted')", [randomUUID(), low, subject, randomUUID(), high]);
  });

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
});
