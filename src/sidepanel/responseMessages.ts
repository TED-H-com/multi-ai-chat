import type { AIProvider, ChatMessage } from '../shared/types';

// The first event owns attribution, even when the final arrives after a remount.
export function updateResponse(
  messages: ChatMessage[], provider: AIProvider, requestId: string | undefined,
  content: string, done: boolean, modeRole?: string,
): ChatMessage[] {
  if (requestId) {
    for (let i = messages.length - 1; i >= 0; i--) {
      const previous = messages[i];
      if (previous.requestId !== requestId) continue;
      if (!previous.id.endsWith('-streaming') || (!done && previous.content === content)) return messages;
      const copy = messages.slice();
      copy[i] = { ...previous, id: done ? requestId : previous.id, content };
      return copy;
    }
  }
  const id = (requestId ?? crypto.randomUUID()) + (done ? '' : '-streaming');
  return [...messages, { id, role: 'ai', provider, modeRole, content, timestamp: Date.now(), requestId }];
}
