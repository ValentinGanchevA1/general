import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto';
import { Injectable, Logger, ServiceUnavailableException, type OnModuleInit } from '@nestjs/common';

/** Recovery-specific secrets and mail transport. No dev code or logging fallback. */
@Injectable()
export class PasswordResetMailer implements OnModuleInit {
  private readonly logger = new Logger(PasswordResetMailer.name);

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
    return createHash('sha256').update(`nexa-reset-outbox:${process.env.PASSWORD_RESET_SECRET!}`).digest();
  }

  encrypt(code: string, requestId: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.encryptionKey(), iv);
    cipher.setAAD(Buffer.from(requestId));
    const encrypted = Buffer.concat([cipher.update(code, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
  }

  decrypt(encrypted: string, requestId: string): string {
    const value = Buffer.from(encrypted, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', this.encryptionKey(), value.subarray(0, 12));
    decipher.setAAD(Buffer.from(requestId));
    decipher.setAuthTag(value.subarray(12, 28));
    return Buffer.concat([decipher.update(value.subarray(28)), decipher.final()]).toString('utf8');
  }

  async send(email: string, resetCode: string): Promise<void> {
    this.assertConfigured();
    const response = await fetch('https://api.sendgrid.com/v3/mail/send', {
      method: 'POST',
      signal: AbortSignal.timeout(10_000),
      headers: { Authorization: `Bearer ${process.env.SENDGRID_API_KEY!}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        personalizations: [{ to: [{ email }] }],
        from: { email: process.env.SENDGRID_FROM_EMAIL!, name: 'NEXUS' },
        subject: 'Reset your NEXUS password',
        content: [{ type: 'text/plain', value: `Your NEXUS password reset code is ${resetCode}.\n\nReturn to NEXUS and enter this code with your new password. It expires 15 minutes after your request. Only the latest code works. Never share it.\n\nIf you did not request this, ignore this email. Your password has not changed.` }],
        tracking_settings: { click_tracking: { enable: false }, open_tracking: { enable: false } },
      }),
    });
    if (!response.ok) throw new Error('Password reset mail delivery failed');
  }
}
