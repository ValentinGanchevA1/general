import type { ConversationSummary } from '../../packages/shared/src/api';

export class PresenceRequestGate {
  private generation = 0;
  begin(): number { return ++this.generation; }
  invalidate(): void { this.generation += 1; }
  isCurrent(request: number): boolean { return request === this.generation; }
}

export function invalidateConversationPresence(
  conversations: ConversationSummary[],
  matches: (conversation: ConversationSummary) => boolean,
): ConversationSummary[] {
  return conversations.map(conversation =>
    matches(conversation) ? { ...conversation, peerOnline: null } : conversation,
  );
}
