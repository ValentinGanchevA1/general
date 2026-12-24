import { DataSource } from 'typeorm';
import { capabilityOwnerRelationAclSql } from './capability-owner-acl';

// Dedicated fresh CI service only. Never use DATABASE_URL or managed targets.
const enabled = process.env.GITHUB_ACTIONS === 'true' && process.env.NEXUS_DISPOSABLE_OWNER_ACL === '1';
const suite = enabled ? describe : describe.skip;
const deletion = 'nexus_qa_acl_deletion';
const cleanup = 'nexus_qa_acl_cleanup';

suite('disposable PostgreSQL capability owner relation ACL', () => {
  let db: DataSource;
  beforeAll(async () => {
    const raw = process.env.NEXUS_OWNER_ACL_FIXTURE_URL;
    if (!raw) throw new Error('Missing isolated owner ACL fixture');
    const url = new URL(raw);
    if (url.protocol !== 'postgresql:' || url.hostname !== '127.0.0.1' ||
        url.port !== '5432' || url.pathname !== '/nexus_owner_acl_fixture' ||
        url.username !== 'nexus_acl_admin' || !url.password || url.search || url.hash) {
      throw new Error('Invalid isolated owner ACL fixture target');
    }
    db = new DataSource({ type: 'postgres', url: raw, entities: [], synchronize: false,
      extra: { max: 1, connectionTimeoutMillis: 5000 } });
    await db.initialize();
    expect(await db.query("SELECT current_database() AS db, session_user::text AS login"))
      .toEqual([{ db: 'nexus_owner_acl_fixture', login: 'nexus_acl_admin' }]);
    // Refuse existing application data or owner fixtures before any DDL.
    expect(await db.query("SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'")).toEqual([{ n: 0 }]);
    await db.query(`
      CREATE ROLE nexus_qa_acl_deletion NOLOGIN NOINHERIT;
      CREATE ROLE nexus_qa_acl_cleanup NOLOGIN NOINHERIT;
      CREATE TABLE public.users(id uuid,password_hash text,auth_version integer,deleted_at timestamptz,updated_at timestamptz);
      CREATE TABLE public.conversations(id uuid,participant_ids uuid[],kind text,last_message_at timestamptz);
      CREATE TABLE public.waves(conversation_id uuid);
      CREATE TABLE public.user_id_verifications(reviewed_by uuid);
      CREATE TABLE public.analytics_external_deletion_requests(provider text,kind text,subject_hash text);
      CREATE TABLE public.conversation_members(conversation_id uuid,user_id uuid,role text,joined_at timestamptz,left_at timestamptz);
      CREATE TABLE public.account_cleanup_outbox(user_id uuid,status text,attempts integer,next_attempt_at timestamptz,lease_token uuid,lease_until timestamptz,completed_at timestamptz);
      CREATE TABLE public.acl_extra(marker text);
      CREATE SEQUENCE public.acl_extra_seq;
      GRANT SELECT(id,password_hash,auth_version,deleted_at), UPDATE(updated_at), DELETE ON public.users TO nexus_qa_acl_deletion;
      GRANT SELECT(id,participant_ids,kind), UPDATE(last_message_at), DELETE ON public.conversations TO nexus_qa_acl_deletion;
      GRANT SELECT(conversation_id), UPDATE(conversation_id) ON public.waves TO nexus_qa_acl_deletion;
      GRANT SELECT(reviewed_by), UPDATE(reviewed_by) ON public.user_id_verifications TO nexus_qa_acl_deletion;
      GRANT INSERT(provider,kind,subject_hash) ON public.analytics_external_deletion_requests TO nexus_qa_acl_deletion;
      GRANT SELECT(conversation_id,user_id,role,joined_at,left_at), UPDATE(role) ON public.conversation_members TO nexus_qa_acl_deletion;
      GRANT INSERT(user_id) ON public.account_cleanup_outbox TO nexus_qa_acl_deletion;
      GRANT SELECT(id) ON public.users TO nexus_qa_acl_cleanup;
      GRANT SELECT(user_id,status,attempts,next_attempt_at,lease_token,lease_until),
        UPDATE(status,attempts,next_attempt_at,lease_token,lease_until,completed_at)
        ON public.account_cleanup_outbox TO nexus_qa_acl_cleanup;
    `);
  }, 20000);

  afterAll(async () => { if (db?.isInitialized) await db.destroy(); });

  async function check(kind: 'deletion' | 'cleanup'): Promise<boolean> {
    const owner = kind === 'deletion' ? deletion : cleanup;
    const rows: Array<{ ok: boolean }> = await db.query(
      'SELECT EXISTS (SELECT 1 FROM pg_roles o WHERE o.rolname=$1 ' +
      capabilityOwnerRelationAclSql(kind) + ') AS ok', [owner]);
    return rows[0]?.ok === true;
  }

  it.each(['deletion', 'cleanup'] as const)('accepts exact %s contract', async kind => {
    expect(await check(kind)).toBe(true);
  });

  it.each([
    ['missing SELECT', 'REVOKE SELECT(id) ON public.users FROM nexus_qa_acl_cleanup', 'GRANT SELECT(id) ON public.users TO nexus_qa_acl_cleanup'],
    ['missing UPDATE', 'REVOKE UPDATE(status) ON public.account_cleanup_outbox FROM nexus_qa_acl_cleanup', 'GRANT UPDATE(status) ON public.account_cleanup_outbox TO nexus_qa_acl_cleanup'],
    ['excess table SELECT', 'GRANT SELECT ON public.acl_extra TO nexus_qa_acl_cleanup', 'REVOKE SELECT ON public.acl_extra FROM nexus_qa_acl_cleanup'],
    ['excess column SELECT', 'GRANT SELECT(marker) ON public.acl_extra TO nexus_qa_acl_cleanup', 'REVOKE SELECT(marker) ON public.acl_extra FROM nexus_qa_acl_cleanup'],
    ['grant option', 'GRANT SELECT(id) ON public.users TO nexus_qa_acl_cleanup WITH GRANT OPTION', 'REVOKE GRANT OPTION FOR SELECT(id) ON public.users FROM nexus_qa_acl_cleanup'],
    ['sequence privilege', 'GRANT USAGE ON SEQUENCE public.acl_extra_seq TO nexus_qa_acl_cleanup', 'REVOKE USAGE ON SEQUENCE public.acl_extra_seq FROM nexus_qa_acl_cleanup'],
    ['relation ownership', 'ALTER TABLE public.acl_extra OWNER TO nexus_qa_acl_cleanup', 'ALTER TABLE public.acl_extra OWNER TO nexus_acl_admin'],
  ])('rejects %s and accepts restored contract', async (_label, apply, restore) => {
    expect(await check('cleanup')).toBe(true);
    await db.query(apply);
    try { expect(await check('cleanup')).toBe(false); }
    finally { await db.query(restore); }
    expect(await check('cleanup')).toBe(true);
    expect(await check('deletion')).toBe(true);
  });

  it.each([
    ['missing SELECT', 'REVOKE SELECT(password_hash) ON public.users FROM nexus_qa_acl_deletion', 'GRANT SELECT(password_hash) ON public.users TO nexus_qa_acl_deletion'],
    ['missing UPDATE', 'REVOKE UPDATE(role) ON public.conversation_members FROM nexus_qa_acl_deletion', 'GRANT UPDATE(role) ON public.conversation_members TO nexus_qa_acl_deletion'],
    ['missing INSERT', 'REVOKE INSERT(user_id) ON public.account_cleanup_outbox FROM nexus_qa_acl_deletion', 'GRANT INSERT(user_id) ON public.account_cleanup_outbox TO nexus_qa_acl_deletion'],
    ['missing DELETE', 'REVOKE DELETE ON public.users FROM nexus_qa_acl_deletion', 'GRANT DELETE ON public.users TO nexus_qa_acl_deletion'],
    ['excess table SELECT', 'GRANT SELECT ON public.acl_extra TO nexus_qa_acl_deletion', 'REVOKE SELECT ON public.acl_extra FROM nexus_qa_acl_deletion'],
    ['excess column SELECT', 'GRANT SELECT(marker) ON public.acl_extra TO nexus_qa_acl_deletion', 'REVOKE SELECT(marker) ON public.acl_extra FROM nexus_qa_acl_deletion'],
    ['grant option', 'GRANT SELECT(id) ON public.users TO nexus_qa_acl_deletion WITH GRANT OPTION', 'REVOKE GRANT OPTION FOR SELECT(id) ON public.users FROM nexus_qa_acl_deletion'],
    ['sequence privilege', 'GRANT USAGE ON SEQUENCE public.acl_extra_seq TO nexus_qa_acl_deletion', 'REVOKE USAGE ON SEQUENCE public.acl_extra_seq FROM nexus_qa_acl_deletion'],
    ['relation ownership', 'ALTER TABLE public.acl_extra OWNER TO nexus_qa_acl_deletion', 'ALTER TABLE public.acl_extra OWNER TO nexus_acl_admin'],
  ])('deletion owner rejects %s and accepts restored contract', async (_label, apply, restore) => {
    expect(await check('deletion')).toBe(true);
    expect(await check('cleanup')).toBe(true);
    await db.query(apply);
    try {
      expect(await check('deletion')).toBe(false);
      expect(await check('cleanup')).toBe(true);
    } finally { await db.query(restore); }
    expect(await check('deletion')).toBe(true);
    expect(await check('cleanup')).toBe(true);
  });

});
