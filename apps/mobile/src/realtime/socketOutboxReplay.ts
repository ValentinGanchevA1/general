import type { ChatMessageEvent } from '@g88/shared';
import type { OutboxEntry } from '@/features/chat/chatSlice';

export async function joinOutboxConversations(
  outbox: readonly OutboxEntry[],
  join: (conversationId: string) => Promise<boolean>,
): Promise<Set<string>> {
  const ids = [...new Set(outbox.map(entry => entry.conversationId))];
  const results = await Promise.all(ids.map(conversationId => join(conversationId)));
  return new Set(ids.filter((_, index) => results[index] === true));
}

type ReplayDependencies = Readonly<{
  isCurrent: () => boolean;
  send: (conversationId: string, body: string, optimisticId: string) => Promise<ChatMessageEvent | null>;
  confirm: (optimisticId: string, result: ChatMessageEvent) => void;
  retry: (optimisticId: string) => void;
}>;

/** Sequential replay; every asynchronous acknowledgement is fenced by session identity. */
export async function replayJoinedOutbox(
  outbox: readonly OutboxEntry[],
  joinedConversations: ReadonlySet<string>,
  dependencies: ReplayDependencies,
): Promise<void> {
  for (const entry of outbox) {
    if (!dependencies.isCurrent()) return;
    if (!joinedConversations.has(entry.conversationId)) {
      dependencies.retry(entry.optimisticId);
      continue;
    }
    const result = await dependencies.send(entry.conversationId, entry.body, entry.optimisticId);
    if (!dependencies.isCurrent()) return;
    if (result) {
      dependencies.confirm(entry.optimisticId, result);
    } else {
      dependencies.retry(entry.optimisticId);
    }
  }
}
