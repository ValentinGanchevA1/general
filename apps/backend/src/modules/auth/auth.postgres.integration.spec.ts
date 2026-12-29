import { createHash, randomBytes } from 'crypto';
import { JwtService } from '@nestjs/jwt';
import { DataSource } from 'typeorm';
import { AuthService } from './auth.service';
import { AdultEligibilityService } from './adult-eligibility.service';

jest.mock('google-auth-library', () => ({
  OAuth2Client: jest.fn().mockImplementation(() => ({
    verifyIdToken: async () => ({
      getPayload: () => ({ sub: 'local-google', email: 'local@example.test', email_verified: true }),
    }),
  })),
}));

const suite = process.env.NEXUS_AUTH_TEST_PORT ? describe : describe.skip;
suite('AuthService with disposable PostgreSQL', () => {
  const port = Number(process.env.NEXUS_AUTH_TEST_PORT);
  const db = new DataSource({
    type: 'postgres',
    host: '127.0.0.1',
    port,
    username: 'nexa_qa',
    database: 'nexa_qa_bootstrap',
    ssl: false,
    extra: { max: 1, options: '-c search_path=pg_temp' },
  });
  const jwt = new JwtService({ secret: randomBytes(32), signOptions: { expiresIn: 120 } });
  const age = new AdultEligibilityService(db);
  const originalEnv = process.env;
  const auth = new AuthService(db, jwt);

  beforeAll(async () => {
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid local PostgreSQL port');
    process.env = { ...originalEnv, GOOGLE_CLIENT_ID: 'fixture' };
    await db.initialize();
    await db.query(`CREATE TEMP TABLE users (
    id uuid DEFAULT gen_random_uuid(), password_hash text, email text, display_name text, avatar_url text,
    google_id text, verification_level text, auth_version int DEFAULT 1,
    email_verified_at timestamptz, visibility text, date_of_birth date,
    updated_at timestamptz, deleted_at timestamptz);
    CREATE TEMP TABLE refresh_tokens (id uuid DEFAULT gen_random_uuid(), user_id uuid,
    token_hash text, family uuid, revoked_at timestamptz, expires_at timestamptz, auth_version int)`);
  });
  afterAll(async () => {
    process.env = originalEnv;
    if (db.isInitialized) await db.destroy();
  });
  beforeEach(async () => {
    process.env.NEXUS_REQUIRE_ADULT_AGE = 'true';
    await db.query('TRUNCATE pg_temp.users, pg_temp.refresh_tokens');
  });
  async function login() {
    const response = await auth.googleOAuth('local');
    const id = jwt.verify(response.tokens.accessToken).sub;
    expect(id).toBe(response.user.id);
    return id;
  }
  it('blocks social access until exact UTC 18th birthday and keeps profile private', async () => {
    const id = await login();
    await expect(age.assertEligible(id)).rejects.toMatchObject({ status: 403 });
    const [dates] =
      await db.query(`SELECT to_char(cutoff,'YYYY-MM-DD') AS adult, to_char(cutoff+1,'YYYY-MM-DD') AS minor
    FROM (SELECT (timezone('UTC', now())::date - interval '18 years')::date AS cutoff) x`);
    await expect(auth.completeAge(id, dates.minor)).rejects.toMatchObject({
      status: 400,
      response: { code: 'auth.underage' },
    });
    await auth.completeAge(id, dates.adult);
    await expect(age.assertEligible(id)).resolves.toBeUndefined();
    expect(await db.query('SELECT visibility FROM users')).toEqual([{ visibility: 'private' }]);
  });
  it('blocks returning minor and prevents DOB replacement', async () => {
    const id = await login();
    await db.query("UPDATE pg_temp.users SET date_of_birth = current_date - interval '16 years'");
    expect(await login()).toBe(id);
    await expect(age.assertEligible(id)).rejects.toMatchObject({ status: 403 });
    await expect(auth.completeAge(id, '1990-01-01')).rejects.toMatchObject({ status: 409 });
    expect((await age.eligibleUserIds([id])).size).toBe(0);
  });
  it('shows missing flag permits missing DOB at the eligibility layer', async () => {
    delete process.env.NEXUS_REQUIRE_ADULT_AGE;
    const id = await login();
    await expect(age.assertEligible(id)).resolves.toBeUndefined();
  });

  // Seed the initial session independently so rotation is tested against an existing DB record.
  async function seedSession(userId: string): Promise<string> {
    const token = randomBytes(32).toString('hex');
    const digest = createHash('sha256').update(token).digest('hex');
    await db.query(
      `INSERT INTO pg_temp.refresh_tokens (user_id, token_hash, family, expires_at, auth_version)
       SELECT id, $2, gen_random_uuid(), NOW() + interval '1 day', auth_version
       FROM pg_temp.users WHERE id = $1`,
      [userId, digest],
    );
    return token;
  }

  it('rotates a session once, then revokes the family on reuse', async () => {
    const id = await login();
    const token = await seedSession(id);
    const next = await auth.refresh(token);
    expect(jwt.verify(next.accessToken).sub).toBe(id);
    expect(next.refreshToken).not.toEqual(token);
    await expect(auth.refresh(token)).rejects.toMatchObject({ status: 401 });
    await expect(auth.refresh(next.refreshToken)).rejects.toMatchObject({ status: 401 });
  });
  it('accepts a repeated identical date and rejects a deleted account', async () => {
    const id = await login();
    await auth.completeAge(id, '1990-01-01');
    await auth.completeAge(id, '1990-01-01');
    await db.query('UPDATE pg_temp.users SET deleted_at = NOW()');
    await expect(auth.completeAge(id, '1990-01-01')).rejects.toMatchObject({ status: 409 });
  });
  it('rejects a logged-out session and leaves an independent session usable', async () => {
    const id = await login();
    const first = await seedSession(id);
    const second = await seedSession(id);
    await auth.logout(first);
    await expect(auth.refresh(first)).rejects.toMatchObject({ status: 401 });
    const renewed = await auth.refresh(second);
    expect(jwt.verify(renewed.accessToken).sub).toBe(id);
  });

  it('rejects an expired session', async () => {
    const token = await seedSession(await login());
    await db.query("UPDATE pg_temp.refresh_tokens SET expires_at = NOW() - interval '1 minute'");
    await expect(auth.refresh(token)).rejects.toMatchObject({ status: 401 });
  });

  it('rejects a refresh after a credential version change', async () => {
    const token = await seedSession(await login());
    await db.query('UPDATE pg_temp.users SET auth_version = auth_version + 1');
    await expect(auth.refresh(token)).rejects.toMatchObject({ status: 401 });
  });
});
