import { BadRequestException, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { PasswordResetDeliveryError, PasswordResetMailer } from './password-reset-mailer';
import { PasswordResetService } from './password-reset.service';
import type { SessionRevocationNotifier } from './session-revocation-notifier';
import { ResetPasswordDto } from './dto';
import { validate } from 'class-validator';

const email = 'person@example.com';
const code = '12345678';
const id = 'a-reset-request';
const savedEnv = { ...process.env };
let mailer: PasswordResetMailer;
let service: PasswordResetService;
let db: { query: jest.Mock; transaction: jest.Mock };
let tx: { query: jest.Mock };
let notify: jest.Mock;
let commit: jest.Mock;

beforeEach(() => {
  process.env.PASSWORD_RESET_SECRET = 'test-recovery-secret-at-least-32-characters';
  process.env.SENDGRID_API_KEY = 'test-only';
  process.env.SENDGRID_FROM_EMAIL = 'nexa@example.com';
  mailer = new PasswordResetMailer();
  tx = { query: jest.fn() };
  notify = jest.fn();
  commit = jest.fn();
  db = {
    query: jest.fn().mockImplementation((sql: string) => {
      if (sql.includes('password_reset_rate_limits')) return Promise.resolve([{ allowed: true }]);
      return Promise.resolve([]);
    }),
    transaction: jest.fn(async (work: (manager: typeof tx) => Promise<unknown>) => {
      const result = await work(tx);
      commit();
      return result;
    }),
  };
  service = new PasswordResetService(db as unknown as DataSource, mailer, { notify } as unknown as SessionRevocationNotifier);
});
afterEach(() => { process.env = { ...savedEnv }; jest.restoreAllMocks(); });

async function challenge(attempts = 0): Promise<{ id: string; user_id: string; code_hash: string; attempts: number }> {
  return { id, user_id: 'u1', code_hash: await mailer.challengeDigest(`code:${id}`, code), attempts };
}

it('returns the same public response for eligible and unknown accounts, without raw codes in storage', async () => {
  const known = await service.request(email);
  const unknown = await service.request('unknown@example.com');
  expect(known).toEqual(unknown);
  expect(known).not.toHaveProperty('resetCode');
  const insertCall = db.query.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO password_reset_requests')) as [string, string[]] | undefined;
  expect(insertCall).toBeDefined();
  const params = insertCall?.[1] ?? [];
  expect(params[2]).toMatch(/^[a-f0-9]{64}$/);
  const recovered = mailer.decrypt(params[3]!, params[1]!);
  expect(recovered).toMatch(/^\d{8}$/);
  expect(params).not.toContain(recovered);
  expect(params[2]).toBe(await mailer.challengeDigest(`code:${params[1]}`, recovered));

  const limiterCalls = db.query.mock.calls.filter(([sql]) => String(sql).includes('password_reset_rate_limits'));
  expect(limiterCalls).toHaveLength(2);
  expect(limiterCalls[0]?.[1]).toEqual([mailer.rateDigest(email)]);
  expect(limiterCalls[0]?.[1]).not.toContain(email);
});

it('does not enqueue another email during the durable cooldown or hourly limit', async () => {
  db.query.mockResolvedValueOnce([{ allowed: false }]);
  expect(await service.request(email)).toHaveProperty('retryAfterSeconds', 60);
  expect(db.query).toHaveBeenCalledTimes(1);
  expect(db.query.mock.calls[0]?.[0]).toContain('password_reset_rate_limits');
});

it('keeps the request limiter in shared Postgres state instead of restart-sensitive Redis state', async () => {
  await service.request(email);
  const limiterSql = String(db.query.mock.calls[0]?.[0]);
  expect(limiterSql).toContain('ON CONFLICT (subject_hash) DO UPDATE');
  expect(limiterSql).toContain("INTERVAL '1 hour'");
  expect(limiterSql).toContain('request_count < 5');
  expect(limiterSql).toContain("INTERVAL '60 seconds'");
  expect(limiterSql).toContain("updated_at < NOW() - INTERVAL '2 hours'");
});

it('fails closed for every account when recovery delivery is not configured', async () => {
  delete process.env.SENDGRID_API_KEY;
  await expect(service.request(email)).rejects.toMatchObject({ status: 503 });
  expect(db.query).not.toHaveBeenCalled();
});

it('commits wrong-code attempts and never changes the password or revokes sessions', async () => {
  tx.query.mockResolvedValueOnce([{ id: 'u1' }]).mockResolvedValueOnce([await challenge()]).mockResolvedValueOnce([]);
  await expect(service.reset({ email, resetCode: '00000000', newPassword: 'new-password' })).rejects.toBeInstanceOf(BadRequestException);
  expect(tx.query).toHaveBeenLastCalledWith(expect.stringContaining('attempts = attempts + 1'), [id]);
  expect(tx.query).toHaveBeenCalledTimes(3);
  // Transaction callback resolves false; the exception is outside the transaction.
  await expect(db.transaction.mock.results[0]?.value).resolves.toBe(false);
  expect(notify).not.toHaveBeenCalled();
});

it('rejects when no usable challenge exists without mutating credentials', async () => {
  tx.query.mockResolvedValueOnce([{ id: 'u1' }]).mockResolvedValueOnce([]);
  await expect(service.reset({ email, resetCode: code, newPassword: 'new-password' })).rejects.toMatchObject({ status: 400 });
  expect(tx.query.mock.calls[1]?.[0]).toContain('expires_at > NOW() AND attempts < 5');
  expect(tx.query).toHaveBeenCalledTimes(2);
});

it('atomically hashes the new password, rotates auth version, revokes refresh tokens and consumes the code', async () => {
  tx.query.mockResolvedValueOnce([{ id: 'u1' }]).mockResolvedValueOnce([await challenge()]).mockResolvedValue([]);
  await expect(service.reset({ email, resetCode: code, newPassword: 'new-password' })).resolves.toHaveProperty('message');
  const update = tx.query.mock.calls[2] as [string, string[]];
  expect(update[0]).toContain('auth_version = auth_version + 1');
  expect(await bcrypt.compare('new-password', update[1][1]!)).toBe(true);
  expect(tx.query.mock.calls[3]?.[0]).toContain('UPDATE refresh_tokens');
  expect(tx.query.mock.calls[4]).toEqual(['DELETE FROM password_reset_requests WHERE id = $1', [id]]);
  expect(notify).toHaveBeenCalledWith('u1');
  expect(commit.mock.invocationCallOrder[0]).toBeLessThan(notify.mock.invocationCallOrder[0]!);
}, 15_000);

it('does not send a session revocation hint when the reset transaction fails to commit', async () => {
  tx.query.mockResolvedValueOnce([{ id: 'u1' }]).mockResolvedValueOnce([await challenge()]).mockResolvedValue([]);
  db.transaction.mockImplementationOnce(async (work: (manager: typeof tx) => Promise<unknown>) => {
    await work(tx);
    throw new Error('commit failed');
  });
  await expect(service.reset({ email, resetCode: code, newPassword: 'new-password' })).rejects.toThrow('commit failed');
  expect(notify).not.toHaveBeenCalled();
}, 15_000);

it('binds encrypted outbox payloads to their challenge, rejecting tampering', () => {
  const encrypted = mailer.encrypt(code, id);
  expect(mailer.decrypt(encrypted, id)).toBe(code);
  expect(() => mailer.decrypt(encrypted, 'different-request')).toThrow();
});

it('claims queued mail, sends the code and clears encrypted content after delivery', async () => {
  const send = jest.spyOn(mailer, 'send').mockResolvedValue(undefined);
  db.query.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id, email, delivery_claim: 'claim', delivery_attempts: 1, delivery_ciphertext: mailer.encrypt(code, id) }]).mockResolvedValue([]);
  await service.deliverPending();
  expect(send).toHaveBeenCalledWith(email, code);
  expect(db.query.mock.calls[1]?.[0]).toContain('FOR UPDATE OF r SKIP LOCKED');
  expect(db.query.mock.calls[2]).toEqual([expect.stringContaining('delivery_ciphertext = NULL'), [id, 'claim']]);
});

it('retries provider failures without consuming the reset challenge', async () => {
  jest.spyOn(mailer, 'send').mockRejectedValue(new PasswordResetDeliveryError('provider_unavailable', true, 503));
  db.query.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id, email, delivery_claim: 'claim', delivery_attempts: 1, delivery_ciphertext: mailer.encrypt(code, id) }]).mockResolvedValue([]);
  await service.deliverPending();
  expect(db.query.mock.calls[2]?.[0]).toContain('delivery_attempts >= 3');
  expect(db.query.mock.calls[2]?.[0]).not.toContain('DELETE');
});

it('rejects malformed codes and bcrypt-truncated Unicode passwords through DTO validation', async () => {
  const dto = Object.assign(new ResetPasswordDto(), { email, resetCode: '123', newPassword: '😀'.repeat(20) });
  const errors = await validate(dto);
  expect(errors.map((e) => e.property)).toEqual(expect.arrayContaining(['resetCode', 'newPassword']));
});

function queued(attempt = 1, ciphertext = mailer.encrypt(code, id)): void {
  db.query.mockResolvedValueOnce([]).mockResolvedValueOnce([{
    id, email, delivery_claim: 'claim', delivery_attempts: attempt, delivery_ciphertext: ciphertext,
  }]);
}

it.each([
  ['provider_bad_request', 400],
  ['provider_authentication', 401],
  ['provider_forbidden', 403],
] as const)('stops permanent provider rejection %s without deleting the challenge', async (reason, status) => {
  queued();
  jest.spyOn(mailer, 'send').mockRejectedValue(new PasswordResetDeliveryError(reason, false, status));
  await service.deliverPending();
  expect(db.query.mock.calls[2]?.[0]).toContain('WHEN NOT $4::boolean OR delivery_attempts >= 3');
  expect(db.query.mock.calls[2]?.[1]).toEqual([id, 'claim', 30, false]);
});

it('honors Retry-After and bounds retries by attempt count and remaining code lifetime', async () => {
  queued(2);
  jest.spyOn(mailer, 'send').mockRejectedValue(new PasswordResetDeliveryError('provider_rate_limit', true, 429, 120));
  await service.deliverPending();
  expect(db.query.mock.calls[1]?.[0]).toContain('r.delivery_attempts < 3');
  expect(db.query.mock.calls[1]?.[0]).toContain("r.expires_at > NOW() + INTERVAL '10 seconds'");
  expect(db.query.mock.calls[2]?.[0]).toContain('expires_at <= NOW()');
  expect(db.query.mock.calls[2]?.[1]).toEqual([id, 'claim', 120, true]);
});

it('uses 60 second backoff on the second transient failure', async () => {
  queued(2);
  jest.spyOn(mailer, 'send').mockRejectedValue(new PasswordResetDeliveryError('timeout', true));
  await service.deliverPending();
  expect(db.query.mock.calls[2]?.[1]).toEqual([id, 'claim', 60, true]);
});

it('classifies decryption failure as terminal without contacting the provider or leaking data', async () => {
  queued(1, 'invalid-encrypted-data');
  const send = jest.spyOn(mailer, 'send');
  const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  await service.deliverPending();
  expect(send).not.toHaveBeenCalled();
  expect(db.query.mock.calls[2]?.[1]).toEqual([id, 'claim', 30, false]);
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('"stage":"decryption"'));
  expect(JSON.stringify(warn.mock.calls)).not.toContain('invalid-encrypted-data');
});

it('logs only fixed metadata for unknown provider failures', async () => {
  queued();
  jest.spyOn(mailer, 'send').mockRejectedValue(new Error('private provider details'));
  const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  await service.deliverPending();
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('"reason":"unexpected_error"'));
  expect(JSON.stringify(warn.mock.calls)).not.toContain('private provider details');
  expect(JSON.stringify(warn.mock.calls)).not.toContain(email);
  expect(JSON.stringify(warn.mock.calls)).not.toContain(code);
  expect(db.query.mock.calls[2]?.[1]).toEqual([id, 'claim', 30, false]);
});

it('retries acknowledgement only after provider acceptance, not email delivery', async () => {
  queued();
  db.query.mockRejectedValueOnce(new Error('private database details')).mockResolvedValueOnce([]);
  const send = jest.spyOn(mailer, 'send').mockResolvedValue(undefined);
  const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  await service.deliverPending();
  expect(send).toHaveBeenCalledTimes(1);
  expect(db.query.mock.calls[2]).toEqual(db.query.mock.calls[3]);
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('"stage":"outbox_ack"'));
  expect(log).toHaveBeenCalledWith(expect.stringContaining('"event":"password_reset_provider_accepted"'));
  expect(JSON.stringify(warn.mock.calls)).not.toContain('private database details');
});

it('leaves the lease after two acknowledgement failures and stops the current poll', async () => {
  queued();
  db.query.mockRejectedValueOnce(new Error('ack failed')).mockRejectedValueOnce(new Error('ack failed'));
  const send = jest.spyOn(mailer, 'send').mockResolvedValue(undefined);
  await service.deliverPending();
  expect(send).toHaveBeenCalledTimes(1);
  expect(db.query).toHaveBeenCalledTimes(4);
  expect(db.query.mock.calls[2]).toEqual(db.query.mock.calls[3]);
});

it('classifies retry-state persistence failure and stops the current poll without an immediate resend', async () => {
  queued();
  db.query.mockRejectedValueOnce(new Error('private persistence details'));
  const send = jest.spyOn(mailer, 'send').mockRejectedValue(new PasswordResetDeliveryError('network_error', true));
  const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  await service.deliverPending();
  expect(send).toHaveBeenCalledTimes(1);
  expect(db.query).toHaveBeenCalledTimes(3);
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('"stage":"outbox_retry_update"'));
  expect(JSON.stringify(warn.mock.calls)).not.toContain('private persistence details');
});

it('starts the outbox poll and cancels future polls on shutdown', async () => {
  jest.useFakeTimers();
  const poll = jest.spyOn(service, 'deliverPending').mockResolvedValue(undefined);
  try {
    service.onModuleInit();
    jest.advanceTimersByTime(4999);
    expect(poll).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(poll).toHaveBeenCalledTimes(1);
    service.onModuleDestroy();
    jest.advanceTimersByTime(15000);
    expect(poll).toHaveBeenCalledTimes(1);
  } finally { service.onModuleDestroy(); jest.useRealTimers(); }
});

it('does not overlap pending polls on the same instance', async () => {
  let release!: (rows: unknown[]) => void;
  db.query.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  const pending = service.deliverPending();
  try {
    await service.deliverPending();
    expect(db.query).toHaveBeenCalledTimes(1);
  } finally { release([]); await pending; }
  await service.deliverPending();
  expect(db.query).toHaveBeenCalledTimes(4);
});

it('recovers on the next poll after a database failure without leaking error details', async () => {
  const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  const send = jest.spyOn(mailer, 'send').mockResolvedValue(undefined);
  db.query.mockRejectedValueOnce(new Error('private database connection detail'));
  await expect(service.deliverPending()).resolves.toBeUndefined();
  expect(send).not.toHaveBeenCalled();
  expect(warn).toHaveBeenCalledWith('Password reset outbox processing failed; retrying on next poll');
  expect(JSON.stringify(warn.mock.calls)).not.toContain('private database connection detail');
  queued();
  await service.deliverPending();
  expect(send).toHaveBeenCalledTimes(1);
});

it('does not claim or send outbox mail when delivery configuration is absent', async () => {
  delete process.env.SENDGRID_API_KEY;
  const send = jest.spyOn(mailer, 'send');
  await service.deliverPending();
  expect(db.query).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});
