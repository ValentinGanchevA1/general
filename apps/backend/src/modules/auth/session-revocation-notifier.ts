import { Injectable, Logger } from '@nestjs/common';

type SessionChangedHandler = (subject: string) => void;

/** Post-commit, best-effort hints. PostgreSQL remains authoritative. */
@Injectable()
export class SessionRevocationNotifier {
  private readonly logger = new Logger(SessionRevocationNotifier.name);
  private readonly handlers = new Set<SessionChangedHandler>();

  subscribe(handler: SessionChangedHandler): () => void {
    this.handlers.add(handler);
    return () => { this.handlers.delete(handler); };
  }

  notify(subject: string): void {
    for (const handler of this.handlers) {
      try {
        handler(subject);
      } catch {
        this.logger.warn('Session revocation hint failed; periodic verification remains authoritative');
      }
    }
  }
}
