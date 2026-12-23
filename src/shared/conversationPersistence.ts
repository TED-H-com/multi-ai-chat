import type { AIProvider, ChatMessage, ChatMode, Conversation, ModeRoles } from './types';

export const MAX_CONVERSATIONS = 30;
const MAX_CONVERSATION_STORAGE_BYTES = 7_500_000;

export interface ConversationPersistPayload {
  conversations: Conversation[];
  activeConversationId: string;
  pendingConversationSwitch?: string | null;
}

export interface ConversationPersistInputs {
  conversations: Conversation[];
  activeConversationId: string;
  messages: ChatMessage[];
  mode: ChatMode;
  roles: ModeRoles;
  providerUrls: Partial<Record<AIProvider, string>>;
}

export interface ConversationPersister {
  track(payload: ConversationPersistPayload | null): void;
  enable(storedRevision?: unknown): void;
  debounce(): void;
  flush(): Promise<boolean>;
  peek(): ConversationPersistPayload | null;
}

export function prepareNewConversation(
  conversations: Conversation[],
  mode: ChatMode,
  roles: ModeRoles,
  untitled: string,
  createId: () => string = () => crypto.randomUUID(),
  now = Date.now(),
): { conversation: Conversation; conversations: Conversation[] } {
  const reusable = conversations.find(candidate => !candidate.messages?.length);
  const conversation: Conversation = {
    id: reusable?.id ?? createId(),
    title: untitled,
    mode,
    roles: mode === 'free' ? undefined : { ...roles },
    messages: [],
    providerUrls: {},
    createdAt: reusable?.createdAt ?? now,
    updatedAt: now,
  };
  return {
    conversation,
    conversations: reusable
      ? conversations.map(candidate => candidate.id === conversation.id ? conversation : candidate)
      : [conversation, ...conversations].slice(0, MAX_CONVERSATIONS),
  };
}

export function storageReadFailed(lastError: { message?: string } | undefined | null): boolean {
  return Boolean(lastError?.message);
}

export function conversationTitle(messages: readonly ChatMessage[], untitled: string): string {
  const firstQuestion = messages.find((message) => message.role === 'user')?.content.trim();
  if (!firstQuestion) return untitled;
  return firstQuestion.length > 46 ? `${firstQuestion.slice(0, 46)}…` : firstQuestion;
}

export function usableConversations(raw: unknown): Conversation[] {
  if (!Array.isArray(raw)) return [];
  const usable: Conversation[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    let conversation = entry as Conversation;
    if (typeof conversation.id !== 'string' || !conversation.id) continue;
    if (typeof conversation.title !== 'string') conversation = { ...conversation, title: '' };
    if (!['free', 'debate', 'consult', 'coding', 'roundtable'].includes(conversation.mode)) {
      conversation = { ...conversation, mode: 'free', roles: undefined };
    }
    if (conversation.messages == null) conversation = { ...conversation, messages: [] };
    if (!Array.isArray(conversation.messages)) continue;
    const messages = conversation.messages.filter((message): message is ChatMessage => (
      Boolean(message)
      && typeof message === 'object'
      && typeof message.id === 'string'
      && typeof message.content === 'string'
      && (message.role === 'user' || message.role === 'ai')
    ));
    if (messages.length === conversation.messages.length) usable.push(conversation);
    else usable.push({ ...conversation, messages });
  }
  return usable;
}

export function commitActiveConversation(
  conversations: Conversation[],
  active: {
    id: string;
    messages: readonly ChatMessage[];
    mode: ChatMode;
    roles: ModeRoles;
    providerUrls: Partial<Record<AIProvider, string>>;
  },
  untitled: string,
  now = Date.now(),
): Conversation[] {
  if (!active.id) return conversations;
  const existing = conversations.find((conversation) => conversation.id === active.id);
  const next: Conversation = {
    id: active.id,
    title: conversationTitle(active.messages, untitled),
    mode: active.mode,
    roles: active.mode === 'free' ? undefined : active.roles,
    messages: Array.isArray(active.messages) ? [...active.messages] : [],
    providerUrls: active.providerUrls,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  if (existing && sameConversationContent(existing, next)) {
    if (existing.title === next.title && JSON.stringify(existing.roles) === JSON.stringify(next.roles)) return conversations;
    // Selecting a chat can repair standby roles or regenerate the title.
    // Keep such metadata updates in place so they cannot bypass the history budget.
    return conversations.map(item => item === existing ? { ...next, updatedAt: existing.updatedAt } : item);
  }
  return [next, ...conversations.filter((conversation) => conversation.id !== active.id)]
    .sort((first, second) => second.updatedAt - first.updatedAt)
    .slice(0, MAX_CONVERSATIONS);
}

export function toPersistPayload(
  conversations: Conversation[],
  activeConversationId: string,
  pendingConversationSwitch: string | null = null,
): ConversationPersistPayload {
  const fitted = fitConversationsForStorage(conversations);
  // Browsing an older chat must never displace more recent durable history.
  // Refuse the write so the panel can offer export and retry.
  if (fitted.length < conversations.length && !fitted.some(item => item.id === activeConversationId)) {
    throw new RangeError('Selected conversation exceeds the history budget');
  }
  return { conversations: fitted, activeConversationId, pendingConversationSwitch };
}

export function payloadFromInputs(
  inputs: ConversationPersistInputs,
  untitled: string,
  now = Date.now(),
): ConversationPersistPayload | null {
  if (!inputs.activeConversationId) return null;
  const conversations = commitActiveConversation(inputs.conversations, {
    id: inputs.activeConversationId,
    messages: inputs.messages,
    mode: inputs.mode,
    roles: inputs.roles,
    providerUrls: inputs.providerUrls,
  }, untitled, now);
  return { conversations, activeConversationId: inputs.activeConversationId };
}

export function fitConversationsForStorage(conversations: Conversation[]): Conversation[] {
  const encoder = new TextEncoder();
  const bytes = (value: unknown) => encoder.encode(JSON.stringify(value)).byteLength;
  let size = 2; // Array brackets
  for (let index = 0; index < conversations.length; index++) {
    const conversation = conversations[index];
    size += bytes(conversation) + (index ? 1 : 0);
    if (size <= MAX_CONVERSATION_STORAGE_BYTES) continue;
    if (index) return conversations.slice(0, index);

    const messages = conversation.messages ?? [];
    let start = 0;
    while (messages.length - start > 2 && size > MAX_CONVERSATION_STORAGE_BYTES) {
      size -= bytes(messages[start++]) + 1;
    }
    return [{ ...conversation, messages: messages.slice(start) }];
  }
  return conversations.slice();
}

export function createConversationPersister(options: {
  write: (payload: ConversationPersistPayload, nextRevision?: number) => void | Promise<void>;
  history?: {
    lock: (commit: () => Promise<void>) => Promise<void>;
    readRevision: () => Promise<unknown>;
    onStale: () => void;
  };
  onFailureChange?: (failed: boolean) => void;
  delayMs?: number;
  schedule?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  cancel?: (id: ReturnType<typeof setTimeout>) => void;
}): ConversationPersister {
  const delayMs = options.delayMs ?? 350;
  const schedule = options.schedule ?? ((fn, ms) => setTimeout(fn, ms));
  const cancelTimer = options.cancel ?? ((id) => clearTimeout(id));
  let revision = 0;
  let base: { revision: number; saved: ConversationPersistPayload | null } | undefined;
  let latest: ConversationPersistPayload | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function track(payload: ConversationPersistPayload | null): void {
    // Transcript updates (including pagehide) don't resolve navigation.
    latest = payload && payload.pendingConversationSwitch === undefined
      && latest?.pendingConversationSwitch === payload.activeConversationId
      ? { ...payload, pendingConversationSwitch: payload.activeConversationId }
      : payload;
  }

  function enable(storedRevision: unknown = 0): void {
    base = { revision: typeof storedRevision === 'number' ? storedRevision : 0, saved: latest };
  }

  function debounce(): void {
    if (!base || !latest) return;
    if (timer !== undefined) cancelTimer(timer);
    timer = schedule(() => {
      timer = undefined;
      flush();
    }, delayMs);
  }

  async function flush(): Promise<boolean> {
    if (timer !== undefined) {
      cancelTimer(timer);
      timer = undefined;
    }
    if (!base || !latest) return false;
    const current = ++revision;
    const report = (failed: boolean) => {
      if (current === revision) options.onFailureChange?.(failed);
    };
    try {
      const { history } = options;
      const snapshot = latest;
      const hydrated = base;
      const result = history ? history.lock(async () => {
        // Queued writes belong to the hydration that scheduled them. Never
        // apply them on top of a newer snapshot loaded after a conflict.
        if (base !== hydrated) return;
        const stored = await history.readRevision();
        if ((stored ?? 0) !== hydrated.revision) {
          base = undefined;
          latest = null;
          if (timer !== undefined) cancelTimer(timer);
          timer = undefined;
          history.onStale();
          return;
        }
        if (snapshot.conversations === hydrated.saved?.conversations
          && snapshot.activeConversationId === hydrated.saved.activeConversationId
          && (snapshot.pendingConversationSwitch ?? null) === (hydrated.saved.pendingConversationSwitch ?? null)) return;
        await options.write(snapshot, hydrated.revision + 1);
        hydrated.revision++;
        hydrated.saved = snapshot;
      }) : options.write(snapshot);
      if (result) await result;
      report(false);
      return base === hydrated;
    } catch {
      report(true);
      return false;
    }
  }

  return { track, enable, debounce, flush, peek: () => latest };
}

function sameConversationContent(existing: Conversation, next: Conversation): boolean {
  return existing.mode === next.mode
    && existing.messages?.length === next.messages.length
    && existing.messages.every((message, index) => message === next.messages[index]
      || JSON.stringify(message) === JSON.stringify(next.messages[index]))
    && JSON.stringify(existing.providerUrls ?? {}) === JSON.stringify(next.providerUrls ?? {});
}
