import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, scrypt, scryptSync } from 'node:crypto';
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
  private keyCache: { secret: string; key: Buffer; rateKey: Buffer; challengePepper: Buffer } | undefined;
  private activeChallengeDerivations = 0;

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

  /** Fast pseudonym for the durable request limiter, never a recovery-code verifier. */
  rateDigest(normalizedEmail: string): string {
    return createHmac('sha256', this.recoveryKeys().rateKey).update(normalizedEmail).digest('hex');
  }

  /**
   * Low-entropy, eight-digit challenges need a slow keyed derivation, unlike
   * the rate-limit pseudonym. The context includes the unique challenge ID
   * and, for deletion, the account and credential epoch.
   */
  async challengeDigest(context: string, code: string): Promise<string> {
    this.assertConfigured();
    // Bound expensive work per process, with no unbounded waiting queue.
    if (this.activeChallengeDerivations >= 2) {
      throw new ServiceUnavailableException('Recovery verification is busy. Please try again later.');
    }
    const salt = Buffer.concat([this.recoveryKeys().challengePepper, Buffer.from(context, 'utf8')]);
    this.activeChallengeDerivations += 1;
    try {
      const digest = await new Promise<Buffer>((resolve, reject) => {
        scrypt(code, salt, 32, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }, (error, key) => {
          if (error) reject(error);
          else resolve(key);
        });
      });
      try {
        return digest.toString('hex');
      } finally {
        digest.fill(0);
      }
    } finally {
      salt.fill(0);
      this.activeChallengeDerivations -= 1;
    }
  }

  private recoveryKeys(): { key: Buffer; rateKey: Buffer; challengePepper: Buffer } {
    this.assertConfigured();
    const secret = process.env.PASSWORD_RESET_SECRET!;
    if (this.keyCache?.secret === secret) return this.keyCache;
    // Preserve the v2 AEAD key and derive independent keys for the other
    // purposes. The expensive root derivation is cached per configuration.
    const key = scryptSync(secret, 'nexus-recovery-outbox:v2', 32, {
      N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024,
    });
    const rateKey = Buffer.from(hkdfSync('sha256', key, 'nexus-recovery:v2', 'rate-limit', 32));
    const challengePepper = Buffer.from(hkdfSync('sha256', key, 'nexus-recovery:v2', 'challenge-verifier', 32));
    this.keyCache?.key.fill(0);
    this.keyCache?.rateKey.fill(0);
    this.keyCache?.challengePepper.fill(0);
    this.keyCache = { secret, key, rateKey, challengePepper };
    return this.keyCache;
  }

  private encryptionKey(): Buffer {
    return this.recoveryKeys().key;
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
