import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_CONSULT_ROLES, DEFAULT_DEBATE_ROLES, DEFAULT_CODING_ROLES, DEFAULT_ROUNDTABLE_ROLES } from '../src/shared/constants.ts';
import {
  commitActiveConversation,
  createConversationPersister,
  payloadFromInputs,
  storageReadFailed,
  toPersistPayload,
  usableConversations,
  prepareNewConversation,
} from '../src/shared/conversationPersistence.ts';
import type { ChatMessage, Conversation } from '../src/shared/types.ts';
import { repairRoles } from '../src/shared/providerSelection.ts';

function conv(id: string, extra: Partial<Conversation> = {}): Conversation {
  return {
    id,
    title: extra.title ?? id,
    mode: extra.mode ?? 'free',
    roles: extra.roles,
    messages: extra.messages ?? [],
    providerUrls: extra.providerUrls,
    createdAt: extra.createdAt ?? 1,
    updatedAt: extra.updatedAt ?? 1,
  };
}

function msg(id: string, role: ChatMessage['role'], content: string, rest: Partial<ChatMessage> = {}): ChatMessage {
  return { id, role, content, timestamp: 1, ...rest };
}

for (const [mode, roles] of [['coding', DEFAULT_CODING_ROLES], ['roundtable', DEFAULT_ROUNDTABLE_ROLES]] as const) {
  test(`New chat preserves selected ${mode} mode and role assignments without old provider context`, () => {
    const history = conv('previous', { messages: [msg('question', 'user', 'Keep my old conversation')], providerUrls: { grok: 'https://grok.com/chat/previous' } });
    const selectedRoles = { ...roles };
    const result = prepareNewConversation([history], mode, selectedRoles, 'Untitled', () => 'next', 200);
    assert.equal(result.conversation.mode, mode);
    assert.deepEqual(result.conversation.roles, selectedRoles);
    assert.notEqual(result.conversation.roles, selectedRoles);
    assert.deepEqual(result.conversation.messages, []);
    assert.deepEqual(result.conversation.providerUrls, {});
    assert.equal(result.conversations[1], history);
    const payload = payloadFromInputs({ conversations: result.conversations, activeConversationId: 'next', messages: [], mode, roles: selectedRoles, providerUrls: {} }, 'Untitled', 201);
    assert.equal(payload?.conversations[0].mode, mode);
    assert.deepEqual(payload?.conversations[0].roles, selectedRoles);
  });
}

test('reusing an empty Free chat cannot reset the selected Coding mode', () => {
  const empty = conv('reuse', { mode: 'free', providerUrls: { chatgpt: 'https://chatgpt.com/old' } });
  const result = prepareNewConversation([empty], 'coding', DEFAULT_CODING_ROLES, 'New', () => { throw new Error('must reuse'); }, 300);
  assert.equal(result.conversation.id, 'reuse');
  assert.equal(result.conversation.mode, 'coding');
  assert.equal(result.conversations.length, 1);
  assert.deepEqual(result.conversations[0].providerUrls, {});
  assert.equal(empty.mode, 'free');
});

test('reusing an empty chat leaves every existing saved conversation intact', () => {
  const history = Array.from({ length: 35 }, (_, index) => conv(`saved-${index}`, { messages: [msg(`m-${index}`, 'user', `Saved question ${index}`)] }));
  const result = prepareNewConversation([...history, conv('empty')], 'roundtable', DEFAULT_ROUNDTABLE_ROLES, 'New');
  assert.equal(result.conversations.length, 36);
  for (const original of history) assert.equal(result.conversations.find(item => item.id === original.id), original);
});

test('pending autosave writes the latest snapshot so a deleted conversation stays deleted', () => {
  const writes: string[][] = [];
  let pending: (() => void) | undefined;
  const persister = createConversationPersister({
    delayMs: 20,
    write: (payload) => { writes.push(payload.conversations.map((conversation) => conversation.id)); },
    schedule: (fn) => { pending = fn; return 1; },
    cancel: () => { pending = undefined; },
  });
  persister.enable();
  persister.track(toPersistPayload([conv('A'), conv('B')], 'A'));
  persister.debounce();
  persister.track(toPersistPayload([conv('A')], 'A'));
  assert.equal(writes.length, 0);
  pending?.();
  assert.deepEqual(writes, [['A']]);
});

test('flush after delete cancels the pending autosave that still listed the deleted conversation', () => {
  const writes: string[][] = [];
  let pending: (() => void) | undefined;
  const persister = createConversationPersister({
    write: (payload) => { writes.push(payload.conversations.map((conversation) => conversation.id)); },
    schedule: (fn) => { pending = fn; return 1; },
    cancel: () => { pending = undefined; },
  });
  persister.enable();
  persister.track(toPersistPayload([conv('A'), conv('B')], 'A'));
  persister.debounce();
  persister.track(toPersistPayload([conv('A')], 'A'));
  persister.flush();
  assert.equal(pending, undefined);
  pending?.();
  assert.deepEqual(writes, [['A']]);
});

test('switch then immediate flush stores the new active id and the leaving conversation snapshot', () => {
  const writes: ReturnType<typeof toPersistPayload>[] = [];
  const persister = createConversationPersister({
    write: (payload) => { writes.push(payload); },
  });
  persister.enable();
  const leaving = conv('A', { mode: 'consult', messages: [msg('u1', 'user', 'hello')] });
  persister.track(toPersistPayload([leaving, conv('B')], 'A'));
  persister.debounce();
  const committed = commitActiveConversation([leaving, conv('B')], {
    id: 'A',
    messages: [msg('u1', 'user', 'hello'), msg('a1', 'ai', 'answer', { provider: 'chatgpt' })],
    mode: 'consult',
    roles: DEFAULT_CONSULT_ROLES,
    providerUrls: { chatgpt: 'https://chatgpt.com/c/1' },
  }, 'New chat', 50);
  persister.track(toPersistPayload(committed, 'B'));
  persister.flush();
  assert.equal(writes.length, 1);
  assert.equal(writes[0].activeConversationId, 'B');
  assert.equal(writes[0].conversations.find((conversation) => conversation.id === 'A')?.messages.at(-1)?.content, 'answer');
});

test('pagehide flush issues the latest write even if an older write is still pending', async () => {
  const writes: [string, number][] = [];
  const old = Promise.withResolvers<void>();
  const persister = createConversationPersister({
    write: (payload, revision) => {
      writes.push([payload.activeConversationId, revision]);
      return writes.length === 1 ? old.promise : Promise.resolve();
    },
  });
  persister.enable(5);
  persister.track(toPersistPayload([conv('A')], 'A'));
  const first = persister.flush();
  assert.deepEqual(writes, [['A', 6]]);
  persister.track(toPersistPayload([conv('A'), conv('B')], 'B'));
  const last = persister.flush();
  assert.deepEqual(writes, [['A', 6], ['B', 7]]);
  assert.equal(await last, true);
  old.resolve();
  assert.equal(await first, true);
  assert.equal(await persister.flush(), true);
  assert.equal(writes.length, 2);
});

test('a failed initial get does not write, so empty hydrate cannot overwrite storage', () => {
  const writes: unknown[] = [];
  const persister = createConversationPersister({
    write: (payload) => { writes.push(payload); },
  });
  persister.track(toPersistPayload([conv('fresh')], 'fresh'));
  persister.flush();
  persister.debounce();
  assert.equal(writes.length, 0);
  assert.equal(storageReadFailed({ message: 'The browser is shutting down.' }), true);
  assert.equal(storageReadFailed(undefined), false);
});

test('malformed stored entries are skipped without rewriting valid transcripts', () => {
  const streaming = msg('r1-streaming', 'ai', 'partial', { provider: 'claude' });
  const long = msg('u1', 'user', 'x'.repeat(5_000));
  const valid = conv('keep', {
    mode: 'debate',
    roles: DEFAULT_DEBATE_ROLES,
    messages: [long, streaming],
    providerUrls: { chatgpt: 'https://chatgpt.com/c/old' },
  });
  const usable = usableConversations([
    null,
    'nope',
    { title: 'missing-id' },
    valid,
    { id: '' },
    3,
    { id: 'bad-messages', messages: 5 },
    { id: 'holes', mode: 'free', messages: [null, streaming, { id: 1, content: 'x' }, long], providerUrls: { grok: 'https://grok.com/c/1' } },
  ]);
  assert.deepEqual(usable.map((conversation) => conversation.id), ['keep', 'holes']);
  assert.equal(usable[0], valid);
  assert.equal(usable[0].messages[0]?.content.length, 5_000);
  assert.equal(usable[0].messages[1]?.id, 'r1-streaming');
  assert.equal(usable[0].providerUrls?.chatgpt, 'https://chatgpt.com/c/old');
  assert.equal(usable[0].mode, 'debate');
  assert.deepEqual(usable[0].roles, DEFAULT_DEBATE_ROLES);
  assert.deepEqual(usable[1].messages.map((message) => message.id), ['r1-streaming', 'u1']);
  assert.equal(usable[1].providerUrls?.grok, 'https://grok.com/c/1');
});

test('storage write rejections are handled so a failed set does not surface unhandled', async () => {
  const failures: unknown[] = [];
  const onUnhandled = (reason: unknown) => { failures.push(reason); };
  process.on('unhandledRejection', onUnhandled);
  try {
    const persister = createConversationPersister({
      write: () => Promise.reject(new Error('quota')),
    });
    persister.enable();
    persister.track(toPersistPayload([conv('A')], 'A'));
    persister.flush();
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(failures, []);
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});

test('current snapshot on close persists the live mode without a versioned rewrite', () => {
  const payload = payloadFromInputs({
    conversations: [conv('A', { mode: 'consult', roles: DEFAULT_CONSULT_ROLES })],
    activeConversationId: 'A',
    messages: [msg('u1', 'user', 'hello')],
    mode: 'free',
    roles: DEFAULT_DEBATE_ROLES,
    providerUrls: {},
  }, 'New chat');
  assert.equal(payload?.activeConversationId, 'A');
  assert.equal(payload?.conversations[0].mode, 'free');
  assert.equal(payload?.conversations[0].roles, undefined);
  assert.equal('conversationStateVersion' in (payload ?? {}), false);
});

test('storage keeps the longest newest prefix that fits including UTF-8 and comma bytes', () => {
  const first = conv('first', { messages: [msg('a', 'user', '中'.repeat(2_000_000))] });
  const second = conv('second', { messages: [msg('b', 'ai', '')] });
  const history = [first, second];
  second.messages[0].content = 'a'.repeat(7_500_000 - Buffer.byteLength(JSON.stringify(history)));
  assert.equal(toPersistPayload(history, 'first').conversations.length, 2);
  second.messages[0].content += 'x';
  assert.deepEqual(toPersistPayload(history, 'first').conversations, [first]);
  assert.equal(history.length, 2);
});

test('a write failure is visible until retry succeeds and stale failures cannot overwrite success', async () => {
  let rejectOld!: (error: Error) => void;
  const old = new Promise<void>((_, reject) => { rejectOld = reject; });
  const states: boolean[] = [];
  let attempts = 0;
  const saver = createConversationPersister({
    write: () => {
      if (++attempts === 1) return old;
      if (attempts === 2) throw new Error('full');
    },
    onFailureChange: failed => states.push(failed),
  });
  saver.enable();
  saver.track(toPersistPayload([conv('a')], 'a'));
  saver.flush();
  saver.track(toPersistPayload([conv('b')], 'b'));
  saver.flush();
  assert.deepEqual(states, [true]);
  saver.flush();
  rejectOld(new Error('old'));
  await Promise.resolve();
  assert.deepEqual(states, [true, false]);
});

test('a damaged mode and a non-text message do not prevent loading other messages', () => {
  const question = msg('q', 'user', 'keep');
  const [restored] = usableConversations([{ id: 'x', mode: 'removed', messages: [question, { id: 'bad', role: 'ai', content: {} }] }]);
  assert.equal(restored.mode, 'free');
  assert.deepEqual(restored.messages, [question]);
});

test('a malformed title cannot break the conversation drawer', () => {
  const [item] = usableConversations([{ ...conv('a'), title: { bad: 1 } }]);
  assert.equal(item.title, '');
});

test('byte trimming never orphans the selected conversation behind a large history', () => {
  const recent = conv('recent', { messages: [msg('r', 'ai', 'x'.repeat(7_499_900))] });
  const selected = conv('active', { messages: [msg('q', 'user', 'keep me')] });
  assert.throws(() => toPersistPayload([recent, selected], 'active'), RangeError);
});

test('selecting an older chat beyond the byte budget never overwrites newer saved history', () => {
  const recent = conv('recent', { title: 'recent', messages: [msg('r', 'ai', 'x'.repeat(7_410_000))] });
  const middle = conv('middle', { messages: [msg('m', 'ai', 'x'.repeat(50_000))] });
  const old = conv('old', { messages: [msg('o', 'user', 'old'), msg('p', 'ai', 'x'.repeat(100_000))] });
  const history = [recent, middle, old];
  let saved = toPersistPayload(history, 'recent');
  const original = saved;
  const failures: boolean[] = [];
  const saver = createConversationPersister({
    write: payload => { saved = toPersistPayload(payload.conversations, payload.activeConversationId); },
    onFailureChange: value => failures.push(value),
  });
  saver.enable();
  saver.track(payloadFromInputs({
    conversations: history, activeConversationId: 'old', mode: 'free', messages: old.messages,
    roles: DEFAULT_DEBATE_ROLES, providerUrls: {},
  }, 'untitled'));
  saver.flush();
  assert.equal(saved === original, true);
  assert.deepEqual(saved.conversations.map(item => item.id), ['recent', 'middle']);
  assert.deepEqual(failures, [true]);
});

test('standby role repair on selection cannot evict newer chats on autosave', () => {
  const recent = conv('recent', { updatedAt: 3, messages: [msg('r', 'ai', 'x'.repeat(7_410_000))] });
  const middle = conv('middle', { updatedAt: 2, messages: [msg('m', 'ai', 'x'.repeat(50_000))] });
  const old = conv('old', {
    mode: 'debate', roles: DEFAULT_DEBATE_ROLES,
    messages: [msg('o', 'user', 'old'), msg('p', 'ai', 'x'.repeat(100_000))],
  });
  const history = [recent, middle, old];
  const original = toPersistPayload(history, 'recent');
  let saved = original;
  let pending!: () => void;
  const failures: boolean[] = [];
  const saver = createConversationPersister({
    write: payload => { saved = toPersistPayload(payload.conversations, payload.activeConversationId); },
    onFailureChange: value => failures.push(value),
    schedule: fn => { pending = fn; return 1; },
  });
  saver.enable();
  saver.track({ conversations: history, activeConversationId: old.id });
  saver.flush();
  const inputs = {
    conversations: history, activeConversationId: old.id, messages: old.messages,
    mode: old.mode, roles: repairRoles(DEFAULT_DEBATE_ROLES, 'grok'), providerUrls: {},
  };
  const repaired = payloadFromInputs(inputs, 'untitled', 4)!;
  saver.track(repaired);
  saver.debounce();
  pending();
  assert.deepEqual(failures, [true, true]);
  assert.equal(saved === original, true);
  assert.deepEqual(repaired.conversations.map(item => [item.id, item.updatedAt]), [['recent', 3], ['middle', 2], ['old', 1]]);
  assert.deepEqual(repaired.conversations[2].roles, inputs.roles);
  const edited = payloadFromInputs({ ...inputs, messages: [...old.messages, msg('q', 'user', 'next')] }, 'untitled', 5)!;
  assert.equal(edited.conversations[0].id, 'old');
  assert.equal(edited.conversations[0].updatedAt, 5);
});

test('a stale panel closing cannot overwrite a chat creation and deletion', async () => {
  const keep = conv('keep', { messages: [msg('q', 'user', 'keep')] });
  const initial = { conversations: [keep, conv('deleted')], activeConversationId: 'keep' };
  let stored = initial;
  let storedRevision: number | undefined;
  const writes: string[] = [];
  const panel = (name: string) => {
    const saver = createConversationPersister({
      write: async (payload, revision) => {
        stored = payload;
        storedRevision = revision;
        writes.push(name);
      },
    });
    saver.track(initial);
    saver.enable(storedRevision);
    return saver;
  };
  const a = panel('A');
  const b = panel('B');
  a.track({ conversations: [conv('new'), ...initial.conversations], activeConversationId: 'new' });
  await a.flush();
  a.track({ conversations: [conv('new'), keep], activeConversationId: 'new' });
  await a.flush();
  const closing = payloadFromInputs({
    ...initial, messages: keep.messages, mode: keep.mode, roles: DEFAULT_DEBATE_ROLES, providerUrls: {},
  }, 'untitled')!;
  assert.equal(closing.conversations, initial.conversations);
  b.track(closing);
  assert.equal(await b.flush(), true);
  assert.equal(await b.flush(), true);
  assert.deepEqual(stored.conversations.map(item => item.id), ['new', 'keep']);
  assert.equal(stored.activeConversationId, 'new');
  assert.deepEqual(writes, ['A', 'A']);
  assert.equal(storedRevision, 2);
  assert.equal(b.peek(), closing);

  b.track(stored);
  b.enable(storedRevision);
  assert.equal(b.peek(), stored);

  b.track({ conversations: [conv('next'), ...stored.conversations], activeConversationId: 'next' });
  await b.flush();
  assert.equal(storedRevision, 3);
  assert.equal(stored.activeConversationId, 'next');
});

test('a failed save keeps its revision for retry and an unchanged close does not advance it', async () => {
  let revision = 7;
  const attempts: number[] = [];
  const saver = createConversationPersister({
    write: async (_, nextRevision) => {
      attempts.push(nextRevision);
      if (attempts.length === 1) throw new Error('quota');
      revision = nextRevision;
    },
  });
  saver.track({ conversations: [conv('A')], activeConversationId: 'A' });
  saver.enable(revision);
  assert.equal(await saver.flush(), true);
  assert.deepEqual(attempts, []);
  saver.track({ conversations: [conv('B')], activeConversationId: 'B' });
  assert.equal(await saver.flush(), false);
  assert.equal(await saver.flush(), true);
  assert.equal(await saver.flush(), true);
  assert.deepEqual(attempts, [8, 8]);
  assert.equal(revision, 8);
});

test('an active ID or pending switch change saves once, even with another flush before completion', async () => {
  const conversations = [conv('A'), conv('B')];
  const writes: [string, string | null, number][] = [];
  const panel = createConversationPersister({
    write: async (payload, revision) => {
      writes.push([payload.activeConversationId, payload.pendingConversationSwitch ?? null, revision]);
    },
  });
  panel.track({ conversations, activeConversationId: 'A', pendingConversationSwitch: null });
  panel.enable();
  panel.track({ conversations, activeConversationId: 'B' });
  const saving = panel.flush();
  assert.deepEqual(writes, [['B', null, 1]]);
  await Promise.all([saving, panel.flush()]);
  panel.track({ conversations, activeConversationId: 'B', pendingConversationSwitch: 'B' });
  await panel.flush();
  panel.track({ conversations, activeConversationId: 'B' });
  await panel.flush();
  panel.track({ conversations, activeConversationId: 'B', pendingConversationSwitch: null });
  await panel.flush();
  assert.deepEqual(writes, [['B', null, 1], ['B', 'B', 2], ['B', null, 3]]);
});

test('a failed switch stays locked through autosave and reopen until navigation succeeds', async () => {
  const conversations = [conv('A'), conv('B')];
  let stored = toPersistPayload(conversations, 'A');
  let revision = 0;
  const reopen = () => {
    const saver = createConversationPersister({
      write: (payload, nextRevision) => {
        stored = toPersistPayload(payload.conversations, payload.activeConversationId, payload.pendingConversationSwitch);
        revision = nextRevision;
      },
    });
    saver.track(stored);
    saver.enable(revision);
    return saver;
  };
  const panel = reopen();
  const selected = { conversations, activeConversationId: 'B' };
  panel.track({ ...selected, pendingConversationSwitch: 'B' });
  await panel.flush();
  assert.equal(stored.activeConversationId, 'B');
  assert.equal(stored.pendingConversationSwitch, 'B');

  // A rejected navigation has no successful completion. A later close
  // recomputes a plain transcript payload, even when the mode has changed.
  panel.track(payloadFromInputs({
    ...selected, mode: 'debate', roles: DEFAULT_DEBATE_ROLES, messages: [], providerUrls: {},
  }, 'untitled'));
  await panel.flush();
  const restarted = reopen();
  assert.equal(restarted.peek()?.pendingConversationSwitch, 'B');
  restarted.track({ ...restarted.peek()!, pendingConversationSwitch: null });
  await restarted.flush();
  assert.equal(reopen().peek()?.pendingConversationSwitch, null);
  assert.equal(revision, 3);
});
