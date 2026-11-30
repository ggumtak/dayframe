import { uuid } from '@/lib/ids';
import { createLocalStore } from '@/lib/localStore';
import { askChatKey } from '@/features/sync/records';

export interface ChatMessage {
  id: string;
  at: number;
  role: 'user' | 'assistant';
  text: string;
}

function orderedMessages(messages: ChatMessage[]) {
  return messages.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
}

export const askChat = createLocalStore<ChatMessage[]>({
  key: askChatKey,
  initial: [],
  accountScoped: true,
  parse(raw) {
    const data: unknown = JSON.parse(raw);
    if (!Array.isArray(data)) return [];
    return orderedMessages(data.filter((m): m is ChatMessage => !!m && typeof m.id === 'string'
      && Number.isFinite(m.at) && (m.role === 'user' || m.role === 'assistant') && typeof m.text === 'string'));
  },
  mergeOnHydrate(saved, current) {
    return orderedMessages([...new Map([...saved, ...current].map(m => [m.id, m])).values()]);
  },
});

export function appendChat(...messages: Pick<ChatMessage, 'role' | 'text'>[]) {
  askChat.set(previous => {
    const at = Math.max(Date.now(), (previous.at(-1)?.at ?? 0) + 1);
    return [...previous, ...messages.map((message, index) => ({ ...message, id: uuid(), at: at + index }))];
  });
}
