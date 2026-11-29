import { scrubSentryPayload } from '@g88/shared';
import { Logger } from '@nestjs/common';
import { PasswordResetMailer } from './password-reset-mailer';

const savedEnv = { ...process.env };
beforeEach(() => {
  process.env.PASSWORD_RESET_SECRET = 'test-only-recovery-secret-more-than-32-chars';
  process.env.SENDGRID_API_KEY = 'test-only';
  process.env.SENDGRID_FROM_EMAIL = 'nexa@example.com';
});
afterEach(() => { process.env = { ...savedEnv }; jest.restoreAllMocks(); });

it('sends the configured provider payload without tracking or exposing provider errors', async () => {
  const transport = jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true } as Response);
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
  transport.mockResolvedValueOnce({ ok: false } as Response);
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
