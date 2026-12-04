import { createCipheriv, createDecipheriv, createHmac, randomBytes, scryptSync } from 'node:crypto';
import { Injectable, Logger, ServiceUnavailableException, type OnModuleInit } from '@nestjs/common';

export type PasswordResetDeliveryFailure =
  | 'provider_bad_request' | 'provider_authentication' | 'provider_forbidden'
  | 'provider_rate_limit' | 'provider_unavailable' | 'provider_rejected'
  | 'network_error' | 'timeout' | 'unexpected_error';

/** Only fixed classifications and bounded numeric metadata; no raw causes. */
export class PasswordResetDeliveryError extends Error {
  constructor(
    readonly reason: PasswordResetDeliveryFailure,
    readonly retryable: boolean,
    readonly status?: number,
    readonly retryAfterSeconds?: number,
  ) {
    super('Password reset mail delivery failed');
    this.name = 'PasswordResetDeliveryError';
  }
}

function retryAfterSeconds(header: string | null): number | undefined {
  if (!header || header.length > 128) return undefined;
  const value = header.trim();
  const seconds = /^\d+$/.test(value)
    ? Number(value)
    : Math.ceil((Date.parse(value) - Date.now()) / 1000);
  if (Number.isNaN(seconds)) return undefined;
  // A delay at the challenge lifetime prevents further delivery.
  return Math.min(900, Math.max(0, seconds));
}

function classifyResponse(response: Response): PasswordResetDeliveryError {
  const status = response.status;
  if (status === 400) return new PasswordResetDeliveryError('provider_bad_request', false, status);
  if (status === 401) return new PasswordResetDeliveryError('provider_authentication', false, status);
  if (status === 403) return new PasswordResetDeliveryError('provider_forbidden', false, status);
  if (status === 429) {
    return new PasswordResetDeliveryError('provider_rate_limit', true, status, retryAfterSeconds(response.headers.get('retry-after')));
  }
  if (status === 408 || (status >= 500 && status <= 599)) {
    return new PasswordResetDeliveryError('provider_unavailable', true, status, retryAfterSeconds(response.headers.get('retry-after')));
  }
  return new PasswordResetDeliveryError('provider_rejected', false, status);
}

/** Recovery-specific secrets and mail transport. No dev code or logging fallback. */
@Injectable()
export class PasswordResetMailer implements OnModuleInit {
  private readonly logger = new Logger(PasswordResetMailer.name);
  private keyCache: { secret: string; key: Buffer } | undefined;

  /** Report only fixed configuration labels, never values or recipient data. */
  private configurationProblems(): string[] {
    const problems: string[] = [];
    if (!process.env.SENDGRID_API_KEY?.trim()) problems.push('SENDGRID_API_KEY');
    if (!process.env.SENDGRID_FROM_EMAIL?.trim()) problems.push('SENDGRID_FROM_EMAIL');
    if ((process.env.PASSWORD_RESET_SECRET?.trim().length ?? 0) < 32) {
      problems.push('PASSWORD_RESET_SECRET');
    }
    return problems;
  }

  onModuleInit(): void {
    const problems = this.configurationProblems();
    if (problems.length > 0) {
      // One warning per startup, not one per request or outbox poll.
      this.logger.warn(`Password recovery disabled: missing or invalid configuration (${problems.join(', ')})`);
    }
  }

  assertConfigured(): void {
    if (this.configurationProblems().length > 0) {
      throw new ServiceUnavailableException({ code: 'auth.recovery_unavailable', message: 'Password recovery is temporarily unavailable. Please try again later.' });
    }
  }

  digest(value: string): string {
    this.assertConfigured();
    return createHmac('sha256', process.env.PASSWORD_RESET_SECRET!).update(value).digest('hex');
  }

  private encryptionKey(): Buffer {
    this.assertConfigured();
    const secret = process.env.PASSWORD_RESET_SECRET!;
    if (this.keyCache?.secret === secret) return this.keyCache.key;
    // Domain-separated, memory-hard derivation from the deployment secret.
    // Cache per configuration to avoid blocking every request/outbox poll.
    const key = scryptSync(secret, 'nexus-recovery-outbox:v2', 32, {
      N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024,
    });
    this.keyCache?.key.fill(0);
    this.keyCache = { secret, key };
    return key;
  }

  encrypt(code: string, requestId: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.encryptionKey(), iv);
    cipher.setAAD(Buffer.from(requestId));
    const encrypted = Buffer.concat([cipher.update(code, 'utf8'), cipher.final()]);
    return `v2:${Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64')}`;
  }

  decrypt(encrypted: string, requestId: string): string {
    // Do not silently downgrade to the old SHA-256-derived key.
    // Pending v1 delivery must expire or drain before a coordinated rollout.
    if (!encrypted.startsWith('v2:')) throw new Error('Unsupported recovery ciphertext version');
    const value = Buffer.from(encrypted.slice(3), 'base64');
    if (value.length <= 28) throw new Error('Invalid recovery ciphertext');
    const decipher = createDecipheriv('aes-256-gcm', this.encryptionKey(), value.subarray(0, 12));
    decipher.setAAD(Buffer.from(requestId));
    decipher.setAuthTag(value.subarray(12, 28));
    return Buffer.concat([decipher.update(value.subarray(28)), decipher.final()]).toString('utf8');
  }

  async send(email: string, resetCode: string, purpose: 'password-reset' | 'account-deletion' = 'password-reset'): Promise<void> {
    this.assertConfigured();
    const signal = AbortSignal.timeout(10_000);
    let response: Response;
    try {
      response = await fetch('https://api.sendgrid.com/v3/mail/send', {
        method: 'POST',
        signal,
        redirect: 'error',
        headers: { Authorization: `Bearer ${process.env.SENDGRID_API_KEY!}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          personalizations: [{ to: [{ email }] }],
          from: { email: process.env.SENDGRID_FROM_EMAIL!, name: 'NEXUS' },
          subject: purpose === 'account-deletion' ? 'Confirm NEXUS account deletion' : 'Reset your NEXUS password',
          content: [{ type: 'text/plain', value: purpose === 'account-deletion' ? `Your NEXUS account deletion code is ${resetCode}. It expires in 5 minutes. Enter it only if you intend to permanently delete your account. Never share it. If you did not request deletion, ignore this email.` : `Your NEXUS password reset code is ${resetCode}.\n\nReturn to NEXUS and enter this code with your new password. It expires 15 minutes after your request. Only the latest code works. Never share it.\n\nIf you did not request this, ignore this email. Your password has not changed.` }],
          tracking_settings: { click_tracking: { enable: false }, open_tracking: { enable: false } },
        }),
      });
    } catch {
      throw new PasswordResetDeliveryError(signal.aborted ? 'timeout' : 'network_error', true);
    }
    if (response.status !== 202) throw classifyResponse(response);
  }
}
