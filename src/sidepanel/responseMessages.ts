import type { AIProvider, ChatMessage, WorkflowStatusPayload } from '../shared/types';

// The first event owns attribution, even when the final arrives after a remount.
export function updateResponse(
  messages: ChatMessage[], provider: AIProvider, requestId: string | undefined,
  content: string, done: boolean, modeRole?: string,
): ChatMessage[] {
  if (requestId) {
    for (let i = messages.length - 1; i >= 0; i--) {
      const previous = messages[i];
      if (previous.requestId !== requestId) continue;
      // Restored checkpoints can deliver a final after a worker disconnect.
      const recovered = done && previous.id === `${requestId}-interrupted`;
      if (previous.provider !== provider || (!previous.id.endsWith('-streaming') && !recovered)) return messages;
      if (!done && previous.content === content) return messages;
      const copy = messages.slice();
      copy[i] = { ...previous, id: done ? requestId : previous.id, content };
      return copy;
    }
  }
  const id = (requestId ?? crypto.randomUUID()) + (done ? '' : '-streaming');
  return [...messages, { id, role: 'ai', provider, modeRole, content, timestamp: Date.now(), requestId }];
}

// Use the existing error marker so unfinished output stays out of replay.
export function interruptResponses(messages: ChatMessage[], warning: string): ChatMessage[] {
  if (!messages.some(message => message.id.endsWith('-streaming'))) return messages;
  return messages.map(message => message.id.endsWith('-streaming')
    ? { ...message, id: message.id.replace(/-streaming$/, '-interrupted'), content: `${warning}\n\n${message.content}` }
    : message);
}

// A reopened panel marks a saved streaming reply as interrupted before it can
// know whether the workflow is still running. Let its next chunk reopen it.
export function resumeResponse(messages: ChatMessage[], provider: AIProvider, requestId: string): ChatMessage[] {
  const index = messages.findIndex(message => message.id === `${requestId}-interrupted` && message.provider === provider);
  if (index < 0) return messages;
  const copy = messages.slice();
  copy[index] = { ...messages[index], id: `${requestId}-streaming` };
  return copy;
}

export function shouldInterruptResponses(status: Pick<WorkflowStatusPayload, 'done' | 'cancelled'>): boolean {
  // A tab can close after a chunk and leave only a separate system error.
  return Boolean(status.done);
}
