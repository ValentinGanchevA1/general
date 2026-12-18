import { randomBytes } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';

import type { S3Service } from '../../common/s3.service';
import { StoriesCleanupService } from '../stories/stories-cleanup.service';
import type { ChatService } from './chat.service';
import { LocationShareService } from './location-share.service';

const enabled = process.env.NEXUS_DISPOSABLE_CLEANUP_ROLES === '1';

function fixtureUrl(): URL {
  const local = process.env.NEXUS_DISPOSABLE_CLEANUP_LOCAL === '1';
  const value = process.env.NEXUS_DISPOSABLE_DATABASE_URL;
  if (!value) throw new Error('Missing disposable cleanup database');
  const url = new URL(value);
  const github = process.env.GITHUB_ACTIONS === 'true';
  const ciPassword = `${process.env.GITHUB_RUN_ID}-${process.env.GITHUB_RUN_ATTEMPT}`;
  if (
    process.env.NEXUS_DISPOSABLE_ROLE_REHEARSAL !== '1'
    || url.protocol !== 'postgresql:' || url.hostname !== '127.0.0.1'
    || url.username !== 'nexa_qa' || url.pathname !== '/nexa_qa_bootstrap'
    || url.search || url.hash
    || (github
      ? local || url.port !== '5432' || !/^\d+-\d+$/.test(ciPassword) || url.password !== ciPassword
      : !local || url.port !== '55432' || !/^[0-9a-f]{48}$/.test(url.password))
  ) {
    throw new Error('Refusing to run cleanup tests outside the disposable fixture');
  }
  return url;
}

(enabled ? describe : describe.skip)('Location and Stories cleanup with a restricted PostgreSQL login', () => {
  const suffix = randomBytes(8).toString('hex');
  const schema = 'qa_cleanup_' + suffix;
  const login = 'qa_cleanup_login_' + suffix;
  const password = randomBytes(24).toString('hex');
  let owner: DataSource;
  let runtime: DataSource;
  let url: URL;
  let schemaCreated = false;
  let roleCreated = false;
  const newDb = (target: URL) => new DataSource({
    type: 'postgres',
    url: target.toString(),
    synchronize: false,
    entities: [],
    extra: { options: '-c search_path=' + schema + ' -c statement_timeout=5000 -c lock_timeout=3000' },
  });
  const newRuntime = () => {
    const target = new URL(url);
    target.username = login;
    target.password = password;
    return newDb(target);
  };
  const locationService = (db: DataSource) => new LocationShareService(db, {} as ChatService);

  beforeAll(async () => {
    url = fixtureUrl();
    owner = await newDb(url).initialize();
    expect(await owner.query('SELECT current_user AS login, current_database() AS database')).toEqual([
      { login: 'nexa_qa', database: 'nexa_qa_bootstrap' },
    ]);
    await owner.query(`CREATE ROLE ${login} LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '${password}'`);
    roleCreated = true;
    await owner.query('CREATE SCHEMA ' + schema);
    schemaCreated = true;
    await owner.query(`
      REVOKE ALL ON SCHEMA ${schema} FROM PUBLIC;
      GRANT USAGE ON SCHEMA ${schema} TO ${login};
      CREATE TABLE chat_location_sessions (
        id text PRIMARY KEY, conversation_id text NOT NULL,
        status text NOT NULL DEFAULT 'active', ends_at timestamptz,
        last_updated_at timestamptz NOT NULL DEFAULT NOW(),
        ended_at timestamptz, end_reason text
      );
      CREATE TABLE stories (
        id text PRIMARY KEY, media_url text NOT NULL, expires_at timestamptz NOT NULL,
        deleted_at timestamptz
      );
      GRANT SELECT (id, conversation_id, status, ends_at, last_updated_at, ended_at, end_reason),
        UPDATE (status, ended_at, end_reason) ON chat_location_sessions TO ${login};
      GRANT SELECT (id, media_url, expires_at, deleted_at), UPDATE (deleted_at)
        ON stories TO ${login};
    `);
    runtime = await newRuntime().initialize();
  });

  beforeEach(async () => {
    await owner.query('TRUNCATE chat_location_sessions, stories');
  });

  afterAll(async () => {
    try {
      if (runtime?.isInitialized) await runtime.destroy();
    } finally {
      if (owner?.isInitialized) {
        try {
          if (schemaCreated) await owner.query('DROP SCHEMA ' + schema + ' CASCADE');
          if (roleCreated) await owner.query('DROP ROLE ' + login);
        } finally {
          await owner.destroy();
        }
      }
    }
  });

  it('uses a distinct non-owner login with only column-scoped cleanup writes', async () => {
    const [identity] = await runtime.query(`
      SELECT session_user AS login, current_user AS effective,
             rolsuper, rolcreatedb, rolcreaterole, rolbypassrls,
             pg_has_role(current_user, 'nexa_qa', 'MEMBER') AS owner_member
        FROM pg_roles WHERE rolname = current_user
    `);
    expect(identity).toEqual({
      login, effective: login, rolsuper: false, rolcreatedb: false,
      rolcreaterole: false, rolbypassrls: false, owner_member: false,
    });
    const privilegeRows = await runtime.query(`
      SELECT c.relname AS relation, pg_get_userbyid(c.relowner) AS owner,
             has_table_privilege(c.oid, 'INSERT') AS can_insert,
             has_table_privilege(c.oid, 'UPDATE') AS update_table,
             has_table_privilege(c.oid, 'DELETE') AS can_delete,
             array_agg(a.attname::text ORDER BY a.attname)
               FILTER (WHERE has_column_privilege(c.oid, a.attnum, 'UPDATE')) AS update_columns
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
       WHERE n.nspname = $1 AND c.relname IN ('chat_location_sessions', 'stories')
       GROUP BY c.oid ORDER BY c.relname
    `, [schema]);
    expect(privilegeRows).toEqual([
      { relation: 'chat_location_sessions', owner: 'nexa_qa', can_insert: false,
        update_table: false, can_delete: false, update_columns: ['end_reason', 'ended_at', 'status'] },
      { relation: 'stories', owner: 'nexa_qa', can_insert: false,
        update_table: false, can_delete: false, update_columns: ['deleted_at'] },
    ]);
  });

  it('closes only eligible location sessions, with expiry taking precedence', async () => {
    await owner.query(`
      INSERT INTO chat_location_sessions (id, conversation_id, status, ends_at, last_updated_at)
      VALUES ('expired', 'test-1', 'active', NOW() - interval '1 minute', NOW()),
             ('stale', 'test-2', 'active', NULL, NOW() - interval '10 minutes'),
             ('both', 'test-3', 'active', NOW() - interval '1 minute', NOW() - interval '10 minutes'),
             ('active', 'test-4', 'active', NOW() + interval '1 hour', NOW()),
             ('closed', 'test-5', 'ended', NOW() - interval '1 hour', NOW());
    `);
    const service = locationService(runtime);
    const result = await service.sweepExpired();
    expect(result.map(({ id, reason }) => [id, reason]).sort()).toEqual([
      ['both', 'expired'], ['expired', 'expired'], ['stale', 'timeout'],
    ]);
    await expect(service.sweepExpired()).resolves.toEqual([]);
    expect(await owner.query(`SELECT id, status, end_reason AS reason,
      ended_at IS NOT NULL AS stamped FROM chat_location_sessions ORDER BY id`)).toEqual([
      { id: 'active', status: 'active', reason: null, stamped: false },
      { id: 'both', status: 'ended', reason: 'expired', stamped: true },
      { id: 'closed', status: 'ended', reason: null, stamped: false },
      { id: 'expired', status: 'ended', reason: 'expired', stamped: true },
      { id: 'stale', status: 'ended', reason: 'timeout', stamped: true },
    ]);
  });

  it('does not duplicate location work across two independent runtime pools', async () => {
    const batch = LocationShareService.SWEEP_BATCH_SIZE;
    const total = batch + 50;
    await owner.query(`
      INSERT INTO chat_location_sessions (id, conversation_id, last_updated_at)
      SELECT 'stale-' || n, 'test-' || n, NOW() - interval '10 minutes'
      FROM generate_series(1, $1::integer) AS n
    `, [total]);
    const second = await newRuntime().initialize();
    try {
      const firstService = locationService(runtime);
      const results = await Promise.all([firstService.sweepExpired(), locationService(second).sweepExpired()]);
      const ids = results.flat().map(({ id }) => id);
      for (const result of results) expect(result.length).toBeLessThanOrEqual(batch);
      expect(ids).toHaveLength(total);
      expect(new Set(ids).size).toBe(total);
      await expect(firstService.sweepExpired()).resolves.toEqual([]);
    } finally {
      await second.destroy();
    }
  });

  function storyService() {
    // No real storage client is instantiated.
    const deleteObjectsByKeys = jest.fn().mockResolvedValue(undefined);
    const storage = { deleteObjectsByKeys } as unknown as S3Service;
    return { service: new StoriesCleanupService(runtime, storage), deleteObjectsByKeys };
  }

  it('marks only expired active stories; a swallowed database error cannot pass', async () => {
    await owner.query(`
      INSERT INTO stories VALUES
        ('expired', 'https://storage.invalid/stories/expired.mp4', NOW() - interval '1 hour', NULL),
        ('fresh', 'https://storage.invalid/stories/fresh.mp4', NOW() + interval '1 hour', NULL),
        ('closed', 'https://storage.invalid/stories/closed.mp4', NOW() - interval '1 hour',
          TIMESTAMPTZ '2000-01-01 00:00:00Z')
    `);
    const warn = jest.spyOn(Logger.prototype, 'warn');
    try {
      const { service } = storyService();
      await service.sweep();
      expect(warn).not.toHaveBeenCalled();
      expect(await owner.query(`
        SELECT id, deleted_at IS NOT NULL AS marked,
               deleted_at IS NOT DISTINCT FROM TIMESTAMPTZ '2000-01-01 00:00:00Z' AS original_marker
          FROM stories ORDER BY id
      `)).toEqual([
        { id: 'closed', marked: true, original_marker: true },
        { id: 'expired', marked: true, original_marker: false },
        { id: 'fresh', marked: false, original_marker: false },
      ]);
    } finally {
      warn.mockRestore();
    }
  });

  it('passes the PostgreSQL RETURNING keys to fake storage once and skips a repeat sweep', async () => {
    await owner.query(`
      INSERT INTO stories VALUES
        ('expired', 'https://storage.invalid/stories/expired.mp4', NOW() - interval '1 hour', NULL),
        ('non-story-key', 'https://storage.invalid/avatars/untouched.png', NOW() - interval '1 hour', NULL),
        ('fresh', 'https://storage.invalid/stories/fresh.mp4', NOW() + interval '1 hour', NULL)
    `);
    const { service, deleteObjectsByKeys } = storyService();
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    try {
      await service.sweep();
      expect(deleteObjectsByKeys.mock.calls).toEqual([[['stories/expired.mp4']]]);
      expect(log.mock.calls).toEqual([['Swept 2 expired stories (1 S3 keys).']]);
      log.mockClear();

      await service.sweep();

      expect(deleteObjectsByKeys.mock.calls).toEqual([[['stories/expired.mp4']]]);
      expect(log).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });
});
