import { Injectable, Logger } from '@nestjs/common';

@Injectable()
export class PresencePrivacyNotifier {
  private readonly logger = new Logger(PresencePrivacyNotifier.name);
  private readonly handlers = new Set<(subject: string) => void>();
  subscribe(handler: (subject: string) => void): () => void {
    this.handlers.add(handler);
    return () => { this.handlers.delete(handler); };
  }
  notify(subject: string): void {
    for (const handler of this.handlers) {
      try { handler(subject); } catch { this.logger.warn('Presence invalidation hint failed'); }
    }
  }
}
