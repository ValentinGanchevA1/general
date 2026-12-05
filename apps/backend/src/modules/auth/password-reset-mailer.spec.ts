import { scrubSentryPayload } from '@g88/shared';
import { Logger } from '@nestjs/common';
import { PasswordResetDeliveryError, PasswordResetMailer } from './password-reset-mailer';

const savedEnv = { ...process.env };
beforeEach(() => {
  process.env.PASSWORD_RESET_SECRET = 'test-only-recovery-secret-more-than-32-chars';
  process.env.SENDGRID_API_KEY = 'test-only';
  process.env.SENDGRID_FROM_EMAIL = 'nexa@example.com';
});
afterEach(() => { process.env = { ...savedEnv }; jest.restoreAllMocks(); });

it('sends the configured provider payload without tracking or exposing provider errors', async () => {
  const transport = jest.spyOn(global, 'fetch').mockResolvedValue(new Response(null, { status: 202 }));
  const mailer = new PasswordResetMailer();
  await mailer.send('person@example.com', '12345678');
  const [url, options] = transport.mock.calls[0]!;
  expect(url).toBe('https://api.sendgrid.com/v3/mail/send');
  const payload = JSON.parse(options?.body as string) as {
    from: { email: string }; personalizations: Array<{ to: Array<{ email: string }> }>;
    tracking_settings: { click_tracking: { enable: boolean } };
  };
  expect(payload.from.email).toBe('nexa@example.com');
  expect(payload.personalizations[0]?.to[0]?.email).toBe('person@example.com');
  expect(payload.tracking_settings.click_tracking.enable).toBe(false);
  transport.mockResolvedValueOnce(new Response('private provider response', { status: 400 }));
  await expect(mailer.send('person@example.com', '12345678')).rejects.toThrow('Password reset mail delivery failed');
});

it('scrubs reset codes and passwords from diagnostics', () => {
  expect(scrubSentryPayload({ resetCode: '12345678', newPassword: 'private-password' })).toEqual({
    resetCode: '[redacted]', newPassword: '[redacted]',
  });
});

it.each([
  ['SENDGRID_API_KEY', ''],
  ['SENDGRID_API_KEY', '   '],
  ['SENDGRID_FROM_EMAIL', ''],
  ['SENDGRID_FROM_EMAIL', '   '],
  ['PASSWORD_RESET_SECRET', 'too-short'],
  ['PASSWORD_RESET_SECRET', ' '.repeat(32)],
] as const)('fails closed and reports only the configuration label for %s', (key, value) => {
  process.env[key] = value;
  const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  const mailer = new PasswordResetMailer();
  mailer.onModuleInit();
  expect(warn).toHaveBeenCalledTimes(1);
  expect(warn).toHaveBeenCalledWith(`Password recovery disabled: missing or invalid configuration (${key})`);
  try {
    mailer.assertConfigured();
    throw new Error('Expected recovery to be unavailable');
  } catch (error: unknown) {
    expect(error).toMatchObject({
      status: 503,
      response: {
        code: 'auth.recovery_unavailable',
        message: 'Password recovery is temporarily unavailable. Please try again later.',
      },
    });
  }
  expect(warn).toHaveBeenCalledTimes(1);
});

it('reports all absent keys once without logging configured values or enabling recovery', () => {
  delete process.env.SENDGRID_API_KEY;
  delete process.env.SENDGRID_FROM_EMAIL;
  delete process.env.PASSWORD_RESET_SECRET;
  const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  const mailer = new PasswordResetMailer();
  mailer.onModuleInit();
  expect(warn).toHaveBeenCalledTimes(1);
  expect(warn).toHaveBeenCalledWith(
    'Password recovery disabled: missing or invalid configuration (SENDGRID_API_KEY, SENDGRID_FROM_EMAIL, PASSWORD_RESET_SECRET)',
  );
  expect(() => mailer.assertConfigured()).toThrow();
});

it('does not warn when all required recovery configuration is present', () => {
  const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  const mailer = new PasswordResetMailer();
  mailer.onModuleInit();
  expect(warn).not.toHaveBeenCalled();
  expect(() => mailer.assertConfigured()).not.toThrow();
});

it.each([
  [400, 'provider_bad_request', false],
  [401, 'provider_authentication', false],
  [403, 'provider_forbidden', false],
  [408, 'provider_unavailable', true],
  [429, 'provider_rate_limit', true],
  [500, 'provider_unavailable', true],
  [503, 'provider_unavailable', true],
  [422, 'provider_rejected', false],
  [200, 'provider_rejected', false],
] as const)('classifies HTTP %i without consuming provider response details', async (status, reason, retryable) => {
  const response = new Response('private provider details', { status });
  jest.spyOn(global, 'fetch').mockResolvedValue(response);
  const error = await new PasswordResetMailer().send('person@example.com', '12345678').catch((e: unknown) => e);
  expect(error).toBeInstanceOf(PasswordResetDeliveryError);
  expect(error).toMatchObject({ reason, retryable, status, message: 'Password reset mail delivery failed' });
  expect(JSON.stringify(error)).not.toContain('private provider details');
  expect(response.bodyUsed).toBe(false);
});

it.each([['120', 120], ['999999999', 900], ['invalid', undefined]] as const)(
  'interprets Retry-After %s without retaining the header',
  async (header, expected) => {
    jest.spyOn(global, 'fetch').mockResolvedValue(new Response(null, { status: 429, headers: { 'Retry-After': header } }));
    await expect(new PasswordResetMailer().send('person@example.com', '12345678'))
      .rejects.toMatchObject({ reason: 'provider_rate_limit', retryable: true, retryAfterSeconds: expected });
  },
);

it('supports HTTP-date Retry-After', async () => {
  const now = Date.UTC(2026, 0, 1);
  jest.spyOn(Date, 'now').mockReturnValue(now);
  jest.spyOn(global, 'fetch').mockResolvedValue(new Response(null, { status: 503, headers: {
    'Retry-After': new Date(now + 120_000).toUTCString(),
  } }));
  await expect(new PasswordResetMailer().send('person@example.com', '12345678'))
    .rejects.toMatchObject({ reason: 'provider_unavailable', retryAfterSeconds: 120 });
});

it('sanitizes transport rejection and keeps it retryable', async () => {
  jest.spyOn(global, 'fetch').mockRejectedValue(new Error('private transport details'));
  await expect(new PasswordResetMailer().send('person@example.com', '12345678'))
    .rejects.toMatchObject({ reason: 'network_error', retryable: true, message: 'Password reset mail delivery failed' });
});

it('distinguishes a timed-out transport without exposing the exception', async () => {
  const controller = new AbortController();
  controller.abort();
  jest.spyOn(AbortSignal, 'timeout').mockReturnValue(controller.signal);
  jest.spyOn(global, 'fetch').mockRejectedValue(new Error('private timeout details'));
  await expect(new PasswordResetMailer().send('person@example.com', '12345678'))
    .rejects.toMatchObject({ reason: 'timeout', retryable: true, message: 'Password reset mail delivery failed' });
});


it('uses versioned authenticated encryption with independent nonces and no legacy downgrade', () => {
  const mailer = new PasswordResetMailer();
  const first = mailer.encrypt('12345678', 'request-a');
  const second = mailer.encrypt('12345678', 'request-a');
  expect(first).toMatch(/^v2:/);
  expect(first).not.toBe(second);
  expect(new PasswordResetMailer().decrypt(first, 'request-a')).toBe('12345678');
  expect(() => mailer.decrypt(first, 'request-b')).toThrow();
  expect(() => mailer.decrypt(first.slice(3), 'request-a')).toThrow('Unsupported recovery ciphertext version');
  const bytes = Buffer.from(first.slice(3), 'base64');
  bytes[bytes.length - 1] = (bytes[bytes.length - 1] ?? 0) ^ 1;
  expect(() => mailer.decrypt('v2:' + bytes.toString('base64'), 'request-a')).toThrow();
});

it('invalidates the cached encryption key after a configuration change', () => {
  const mailer = new PasswordResetMailer();
  const first = mailer.encrypt('12345678', 'request-a');
  process.env.PASSWORD_RESET_SECRET = 'replacement-test-only-secret-more-than-32-characters';
  expect(() => mailer.decrypt(first, 'request-a')).toThrow();
  const second = mailer.encrypt('12345678', 'request-a');
  expect(new PasswordResetMailer().decrypt(second, 'request-a')).toBe('12345678');
});


it('separates slow challenge verification from fast rate identifiers and binds the challenge context', async () => {
  const mailer = new PasswordResetMailer();
  const first = await mailer.challengeDigest('code:request-a', '12345678');
  expect(first).toMatch(/^[a-f0-9]{64}$/);
  expect(await new PasswordResetMailer().challengeDigest('code:request-a', '12345678')).toBe(first);
  expect(await mailer.challengeDigest('code:request-a', '12345679')).not.toBe(first);
  expect(await mailer.challengeDigest('code:request-b', '12345678')).not.toBe(first);
  expect(await mailer.challengeDigest('account-delete:user:1:request-a', '12345678')).not.toBe(first);
  const rate = mailer.rateDigest('person@example.com');
  expect(rate).toMatch(/^[a-f0-9]{64}$/);
  expect(new PasswordResetMailer().rateDigest('person@example.com')).toBe(rate);
  expect(mailer.rateDigest('other@example.com')).not.toBe(rate);
  expect(rate).not.toBe(first);
}, 15000);

it('bounds concurrent recovery derivations and releases capacity after completion', async () => {
  const mailer = new PasswordResetMailer();
  const first = mailer.challengeDigest('code:request-a', '12345678');
  const second = mailer.challengeDigest('code:request-b', '12345678');
  try {
    await expect(mailer.challengeDigest('code:request-c', '12345678')).rejects.toMatchObject({ status: 503 });
  } finally {
    await Promise.all([first, second]);
  }
  await expect(mailer.challengeDigest('code:request-c', '12345678')).resolves.toMatch(/^[a-f0-9]{64}$/);
}, 15000);
