import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import vm from 'node:vm';
import ts from 'typescript-legacy';
import type { Conversation } from '../src/shared/types.ts';
import { encodeError, ERROR_MARKER } from '../src/shared/errors.ts';
import { t } from '../src/shared/i18n.ts';
import { ALL_PROVIDERS } from '../src/shared/providerSelection.ts';
import { mergeProviderUrls } from '../src/sidepanel/providerUrls.ts';

test('a delayed URL snapshot skips just the provider replaced since the request', () => {
  const requested = { chatgpt: 1 };
  const latest = { chatgpt: 2 };
  const saved = { grok: 'https://grok.com/chat/keep' };
  const delayed = { chatgpt: 'https://chatgpt.com/c/discarded', claude: 'https://claude.ai/chat/current' };
  const merged = mergeProviderUrls(saved, delayed, requested, latest);
  assert.deepEqual(merged, { ...saved, claude: delayed.claude });
  const fresh = { chatgpt: 'https://chatgpt.com/c/replacement' };
  const updated = mergeProviderUrls(merged, fresh, latest, latest);
  assert.deepEqual(updated, { ...merged, ...fresh });
  assert.deepEqual(mergeProviderUrls(updated, delayed, requested, latest), updated);
});

test('Use new tab keeps the saved thread for Reopen until a replacement is captured', () => {
  const saved = { chatgpt: 'https://chatgpt.com/c/old', claude: 'https://claude.ai/chat/keep' };
  const versions = { chatgpt: 1 };
  const opened = mergeProviderUrls(saved, { chatgpt: undefined }, versions, versions);
  assert.equal(opened.chatgpt, saved.chatgpt);
  const late = mergeProviderUrls(opened, { chatgpt: 'https://chatgpt.com/c/late' }, {}, versions);
  assert.deepEqual(late, saved);
  const entry = mergeProviderUrls(late, { chatgpt: 'https://chatgpt.com/', claude: 'https://claude.ai/new' }, versions, versions);
  assert.deepEqual(entry, saved);
  const replacement = { chatgpt: 'https://chatgpt.com/c/new' };
  const updated = mergeProviderUrls(entry, replacement, versions, versions);
  assert.deepEqual(updated, { ...saved, ...replacement });
});

test('a login or empty provider page cannot replace a saved thread', () => {
  const saved = {
    chatgpt: 'https://chatgpt.com/c/old', claude: 'https://claude.ai/chat/old',
    gemini: 'https://gemini.google.com/app/old', grok: 'https://grok.com/c/old', meta: 'https://www.meta.ai/prompt/old',
  };
  const pages = {
    chatgpt: 'https://chatgpt.com/auth/login', claude: 'https://claude.ai/login',
    gemini: 'https://gemini.google.com/app/?hl=en', grok: 'https://grok.com', meta: 'https://www.meta.ai/',
  };
  assert.deepEqual(mergeProviderUrls(saved, pages, {}, {}), saved);
});

test('captured provider threads replace the old URLs even with account or project prefixes', () => {
  const next = {
    chatgpt: 'https://chatgpt.com/g/project/c/next', claude: 'https://claude.ai/chat/next',
    gemini: 'https://gemini.google.com/u/1/app/next', grok: 'https://grok.com/c/next', meta: 'https://www.meta.ai/prompt/next',
  };
  const saved = Object.fromEntries(Object.entries(next).map(([key, value]) => [key, value.replace('next', 'old')]));
  assert.deepEqual(mergeProviderUrls(saved, next, {}, {}), next);
});

test('a Gem chat or a Grok project chat replaces the saved thread, but their start pages do not', () => {
  const saved = { gemini: 'https://gemini.google.com/app/old', grok: 'https://grok.com/c/old' };
  const starts = { gemini: 'https://gemini.google.com/gem/coding-partner', grok: 'https://grok.com/project/p1' };
  assert.deepEqual(mergeProviderUrls(saved, starts, {}, {}), saved);
  assert.deepEqual(mergeProviderUrls(saved, { gemini: 'https://gemini.google.com/gem/coding-partner/' }, {}, {}), saved);
  assert.deepEqual(mergeProviderUrls(saved, { gemini: 'https://gemini.google.com/app?chat=x', grok: 'https://grok.com/project/p1?chat=' }, {}, {}), saved);
  const threads = { gemini: 'https://gemini.google.com/u/1/gem/coding-partner/3f2a', grok: 'https://grok.com/project/p1?chat=7c1e' };
  assert.deepEqual(mergeProviderUrls(saved, threads, {}, {}), threads);
});

const appFile = new URL('../src/sidepanel/App.tsx', import.meta.url);
const appCode = ts.transpileModule(readFileSync(appFile, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true },
}).outputText;

function chat(id: string): Conversation {
  return {
    id, title: id, mode: 'free', createdAt: 1, updatedAt: 1,
    messages: [{ id: 'q', role: 'user', content: id, timestamp: 1 }],
  };
}

// Drive App's real event handlers and effects without mounting the child components.
function mountPanel(selected = chat('local')) {
  const window = new EventTarget();
  const document = Object.assign(new EventTarget(), { documentElement: {}, visibilityState: 'visible' });
  const stored = {
    conversations: [selected, chat('deleted')], activeConversationId: selected.id,
    conversationRevision: 4, pendingConversationSwitch: null as string | null,
  };
  const reads: string[] = [];
  const writes: (typeof stored)[] = [];
  const local = {
    get(keys: string | string[], callback: (value: typeof stored) => void) {
      reads.push(Array.isArray(keys) ? 'history' : keys);
      if (Array.isArray(keys)) return callback(structuredClone(stored));
      return Promise.resolve({ conversationRevision: stored.conversationRevision });
    },
    async set(payload: typeof stored) {
      writes.push(payload);
      Object.assign(stored, payload);
    },
  };
  let receive!: (message: object) => void;
  const sent: any[] = [];
  const clients: { clientId: string; sessionId: string }[] = [];
  const runtime = {
    onMessage: { addListener(fn: typeof receive) { receive = fn; }, removeListener() {} },
    async sendMessage(message: any) {
      if (message.action === 'SEND_MESSAGE') sent.push(message.payload);
      if (message.action === 'GET_CONNECTIONS') clients.push(message.payload);
      if (message.action === 'RESET_PROVIDER_SESSIONS') return new Promise(() => {});
      return { ok: true };
    },
  };

  const slots: any[] = [];
  let cursor = 0;
  const effects: (() => void)[] = [];
  function effect(run: () => unknown, deps: unknown[]) {
    const i = cursor++;
    if (slots[i] && deps.every((dep, index) => Object.is(dep, slots[i].deps[index]))) return;
    effects.push(() => {
      slots[i]?.cleanup?.();
      slots[i] = { deps, cleanup: run() };
    });
  }
  const ui: Record<string, any> = {};
  const react = {
    useRef(initial: unknown) { return slots[cursor++] ??= { current: initial }; },
    useState(initial: unknown) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
      return [slots[i], (value: unknown) => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }];
    },
    useEffect: effect, useLayoutEffect: effect,
    // Keep a callback until its dependencies change, as React does. An effect
    // that depends on it must not run again on every render.
    useCallback(fn: unknown, deps: unknown[]) {
      const i = cursor++;
      if (slots[i] && deps.every((dep, index) => Object.is(dep, slots[i].deps[index]))) return slots[i].fn;
      slots[i] = { fn, deps };
      return fn;
    },
    createElement(type: string, props: { title?: string } | null, label: unknown) {
      if (type === 'span') return label;
      if (type === 'button' && typeof label === 'string') ui[label] = props;
      if (type === 'button' && props?.title) ui[props.title] = props;
      if (type === 'InputBar' || type === 'ModeSelector' || type === 'ChatArea') ui[type] = props;
    },
  };
  const require = createRequire(appFile);
  const load = (id: string) => {
    if (id === 'react') return react;
    if (id.startsWith('./components/')) return id.split('/').at(-1);
    if (id === '../shared/theme') return { applyTheme() {}, watchSystemTheme() {} };
    if (id === '../shared/hackmd') return {};
    if (id === './workerConnection') return { startWorkerConnection() {} };
    if (id === '../shared/conversationContinuity') return { buildConversationReplayContext: (_: unknown, options: unknown) => options };
    return require(id + '.ts');
  };
  const exports: any = {};
  vm.runInNewContext(`(function(require, exports) {${appCode}\n})`, {
    window, document, crypto, chrome: { storage: { local }, runtime },
  })(load, exports);
  const render = () => {
    cursor = 0;
    exports.default();
    for (const run of effects.splice(0)) run();
  };
  render();
  window.dispatchEvent(new Event('focus')); // storage loaded, waiting for the hydrated render
  render();
  receive({ action: 'CONNECTIONS_UPDATE', payload: Object.fromEntries(ALL_PROVIDERS.map(provider => [provider, { provider, status: 'connected' }])) });
  render();
  assert.deepEqual(reads, ['history']);
  reads.length = 0;
  return {
    stored, reads, writes, ui, sent, receive, render,
    // The scope this panel last announced to the worker.
    client: () => clients.at(-1)!,
    focus: () => window.dispatchEvent(new Event('focus')),
    visibility(state: string) {
      document.visibilityState = state;
      document.dispatchEvent(new Event('visibilitychange'));
    },
    close: () => window.dispatchEvent(new Event('pagehide')),
  };
}

test('pagehide sends the streaming turn to storage synchronously without reading history', () => {
  const panel = mountPanel();
  panel.ui.InputBar.onSend('next question');
  panel.render();
  panel.receive({ action: 'RESPONSE_CHUNK', workflowId: panel.sent[0].workflowId, provider: 'claude', requestId: 'r', payload: 'partial' });
  panel.render();
  panel.close();
  assert.equal(panel.writes.length, 1);
  assert.equal(panel.writes[0].conversationRevision, 5);
  assert.equal(panel.writes[0].conversations[0].messages.at(-1)?.content, 'partial');
  assert.deepEqual(panel.reads, []);
});

test('pagehide leaves an untouched panel clean even when hydration repaired roles and title', async () => {
  const panel = mountPanel({ ...chat('old'), mode: 'debate', title: 'Old title' });
  panel.stored.conversations = [chat('new'), chat('old')];
  panel.stored.activeConversationId = 'new';
  panel.stored.conversationRevision++;
  panel.close();
  await setImmediate();
  assert.deepEqual(panel.reads, []);
  assert.deepEqual(panel.writes, []);
  assert.equal(panel.stored.activeConversationId, 'new');
});

test('focus and visible refresh only changed history and require provider replay', async () => {
  const panel = mountPanel({ ...chat('empty'), messages: [], title: t('session.untitled') });
  panel.ui.ModeSelector.onModeChange('free');
  panel.render();
  panel.visibility('hidden');
  panel.focus();
  await setImmediate();
  panel.render();
  assert.deepEqual(panel.reads, ['conversationRevision']);
  panel.stored.conversations = [chat('foreign')];
  panel.stored.activeConversationId = 'foreign';
  panel.stored.pendingConversationSwitch = 'foreign';
  panel.stored.conversationRevision++;
  panel.visibility('visible');
  await setImmediate();
  panel.render();
  panel.render();
  assert.deepEqual(panel.reads, ['conversationRevision', 'conversationRevision', 'history']);
  assert.equal(panel.ui.ChatArea.messages[0].content, 'foreign');
  assert.equal(panel.ui.InputBar.disabled, true);
  panel.ui[t('app.menu')].onClick();
  panel.render();
  panel.ui.foreign.onClick();
  panel.render();
  assert.equal(panel.ui[t('session.delete')].disabled, false);
  panel.stored.pendingConversationSwitch = null;
  panel.stored.conversationRevision++;
  panel.focus();
  await setImmediate();
  panel.render();
  // The old drawer and failed-switch retry are still visible during reload.
  assert.equal(panel.ui.foreign.disabled, true);
  assert.equal(panel.ui[t('session.delete')].disabled, true);
  assert.equal(panel.ui[t('recovery.retry')].disabled, true);
  panel.render();
  assert.deepEqual(panel.reads.slice(3), ['conversationRevision', 'history']);
  assert.equal(panel.ui.InputBar.disabled, false);
  assert.equal(panel.ui.foreign.disabled, false);
  assert.equal(panel.writes.length, 0);
  panel.ui.InputBar.onSend('follow up');
  assert.equal(panel.sent[0].sessionId, 'foreign');
  assert.equal(panel.sent[0].context.includeAssistant, true);
});

test('focus skips dirty history and a session switch in flight', async () => {
  const dirty = mountPanel();
  dirty.stored.conversationRevision++;
  dirty.focus();
  dirty.ui.ModeSelector.onModeChange('debate');
  await setImmediate();
  dirty.render();
  dirty.focus();
  assert.deepEqual(dirty.reads, ['conversationRevision']);
  dirty.close();
  assert.equal(dirty.writes.length, 1);
  assert.equal(dirty.writes[0].conversations[0].mode, 'debate');

  const switching = mountPanel();
  switching.ui[t('app.new')].onClick();
  switching.render();
  await setImmediate();
  switching.focus();
  assert.deepEqual(switching.reads, []);
});

test('a send accepted before the refresh render cancels the reload', async () => {
  const panel = mountPanel();
  panel.stored.conversationRevision++;
  panel.focus();
  await setImmediate();
  assert.equal(panel.ui.InputBar.disabled, false);
  panel.ui.InputBar.onSend('last moment');
  panel.render();
  panel.render();
  panel.close();
  assert.deepEqual(panel.reads, ['conversationRevision']);
  assert.equal(panel.stored.conversations[0].messages.at(-1)?.content, 'last moment');
});

test('a turn started during a focus read survives a foreign revision and saves on close', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const panel = mountPanel();
  panel.stored.conversationRevision = 9;
  panel.focus();
  panel.ui.InputBar.onSend('keep this turn');
  panel.render();
  await setImmediate();
  panel.render();
  context.mock.timers.tick(350);
  await setImmediate();
  assert.deepEqual(panel.reads, ['conversationRevision']);
  assert.equal(panel.writes.length, 1);
  assert.equal(panel.stored.conversations[0].messages.at(-1)?.content, 'keep this turn');
  assert.equal(panel.stored.conversationRevision, 5);

  // Clean after autosave but still processing. A second foreign write must
  // not replace the local turn before the provider's final response arrives.
  panel.stored.conversationRevision++;
  panel.focus();
  await setImmediate();
  panel.render();
  assert.deepEqual(panel.reads, ['conversationRevision']);
  panel.receive({ action: 'RESPONSE_DONE', workflowId: panel.sent[0].workflowId, provider: 'claude', requestId: 'r', payload: 'answer' });
  panel.receive({ action: 'WORKFLOW_STATUS', payload: { ...panel.sent[0], done: true } });
  panel.render();
  panel.close();
  assert.equal(panel.writes.length, 2);
  assert.equal(panel.stored.conversations[0].messages.at(-1)?.content, 'answer');
  assert.equal(panel.stored.conversationRevision, 6);
});

function savedMidStream(): Conversation {
  const saved = chat('local');
  saved.messages.push({ id: 'r-streaming', role: 'ai', provider: 'claude', requestId: 'r', content: 'half', timestamp: 2 });
  return saved;
}
const PARTIAL = `${ERROR_MARKER} ${t('chat.partial')}\n\nhalf`;
const lastMessage = (panel: ReturnType<typeof mountPanel>) => {
  const { id, content } = panel.ui.ChatArea.messages.at(-1);
  return { id, content };
};

test('a reply saved mid-stream reopens as partial and resumes while its workflow is still running', () => {
  const panel = mountPanel(savedMidStream());
  assert.deepEqual(lastMessage(panel), { id: 'r-interrupted', content: PARTIAL });
  // Loading the saved partial is not an edit.
  panel.close();
  assert.deepEqual(panel.writes, []);

  const scope = { ...panel.client(), workflowId: 'running' };
  panel.receive({ action: 'WORKFLOW_STATUS', payload: { ...scope, key: 'workflow.starting' } });
  panel.receive({ action: 'RESPONSE_CHUNK', workflowId: 'running', provider: 'claude', requestId: 'r', payload: 'half and more' });
  panel.render();
  assert.deepEqual(lastMessage(panel), { id: 'r-streaming', content: 'half and more' });
  panel.receive({ action: 'RESPONSE_DONE', workflowId: 'running', provider: 'claude', requestId: 'r', payload: 'whole' });
  panel.receive({ action: 'WORKFLOW_STATUS', payload: { ...scope, key: '', done: true } });
  panel.render();
  assert.deepEqual(lastMessage(panel), { id: 'r', content: 'whole' });
  assert.equal(panel.ui.ChatArea.messages.length, 2);
});

test('an answer that quotes the error format stays an answer, while error envelopes are translated', () => {
  const panel = mountPanel();
  const scope = { ...panel.client(), workflowId: 'running' };
  panel.receive({ action: 'WORKFLOW_STATUS', payload: { ...scope, key: 'workflow.starting' } });
  const timeout = encodeError('error.timeout', { provider: 'grok', seconds: 5 });
  const translated = `${ERROR_MARKER} ${t('error.timeout', { provider: 'Grok', seconds: 5 })}`;
  const replies = [
    ['claude', `Failures are stored as ${timeout} and shown translated.`, `Failures are stored as ${timeout} and shown translated.`],
    ['grok', `[Error: ${timeout}]`, translated], // from the provider page
    ['gemini', `Error: ${timeout}`, translated], // from the worker
  ] as const;
  for (const [provider, payload] of replies) {
    panel.receive({ action: 'RESPONSE_DONE', workflowId: 'running', provider, requestId: provider, payload });
  }
  panel.render();
  const contents = Object.fromEntries(panel.ui.ChatArea.messages
    .filter((message: { role: string }) => message.role === 'ai')
    .map((message: { provider: string; content: string }) => [message.provider, message.content]));
  assert.deepEqual(contents, Object.fromEntries(replies.map(([provider, , shown]) => [provider, shown])));
});

test('a reply that starts like an error envelope but quotes an encoded error stays an answer', () => {
  const panel = mountPanel();
  const scope = { ...panel.client(), workflowId: 'running' };
  panel.receive({ action: 'WORKFLOW_STATUS', payload: { ...scope, key: 'workflow.starting' } });
  const timeout = encodeError('error.timeout', { provider: 'grok', seconds: 5 });
  const translated = `${ERROR_MARKER} ${t('error.timeout', { provider: 'Grok', seconds: 5 })}`;
  const replies = [
    ['chatgpt', `Error: example ${timeout} explained below`, `Error: example ${timeout} explained below`],
    ['claude', `[Error: see ${timeout} for the format]`, `[Error: see ${timeout} for the format]`],
    ['grok', `Error: Error: ${timeout}`, translated], // an error rethrown with its name
  ] as const;
  for (const [provider, payload] of replies) {
    panel.receive({ action: 'RESPONSE_DONE', workflowId: 'running', provider, requestId: provider, payload });
  }
  panel.render();
  const contents = Object.fromEntries(panel.ui.ChatArea.messages
    .filter((message: { role: string }) => message.role === 'ai')
    .map((message: { provider: string; content: string }) => [message.provider, message.content]));
  assert.deepEqual(contents, Object.fromEntries(replies.map(([provider, , shown]) => [provider, shown])));
});

test('a reply saved mid-stream stays partial when its workflow ended while the panel was closed', () => {
  const panel = mountPanel(savedMidStream());
  // Nothing is running, so a stray chunk has no workflow to belong to.
  panel.receive({ action: 'RESPONSE_CHUNK', workflowId: 'gone', provider: 'claude', requestId: 'r', payload: 'stray' });
  panel.render();
  assert.deepEqual(lastMessage(panel), { id: 'r-interrupted', content: PARTIAL });

  panel.ui.InputBar.onSend('next question');
  panel.render();
  const scope = panel.sent[0];
  panel.receive({ action: 'RESPONSE_DONE', workflowId: scope.workflowId, provider: 'grok', requestId: 'n', payload: 'new answer' });
  panel.receive({ action: 'WORKFLOW_STATUS', payload: { ...scope, key: '', done: true } });
  panel.render();
  // The old partial keeps a single warning and is not rewritten by the new turn.
  assert.deepEqual(panel.ui.ChatArea.messages.map((message: { id: string }) => message.id).slice(1, 2), ['r-interrupted']);
  assert.equal(panel.ui.ChatArea.messages[1].content, PARTIAL);
  assert.equal(lastMessage(panel).content, 'new answer');
});

test('a saved partial cannot be reopened after its workflow reports the end', () => {
  const panel = mountPanel(savedMidStream());
  const scope = { ...panel.client(), workflowId: 'running' };
  panel.receive({ action: 'WORKFLOW_STATUS', payload: { ...scope, key: 'workflow.starting' } });
  panel.receive({ action: 'WORKFLOW_STATUS', payload: { ...scope, key: '', done: true } });
  panel.receive({ action: 'RESPONSE_CHUNK', workflowId: 'running', provider: 'claude', requestId: 'r', payload: 'late' });
  panel.render();
  assert.deepEqual(lastMessage(panel), { id: 'r-interrupted', content: PARTIAL });
  // A recovered final answer may still replace it once.
  panel.receive({ action: 'RESPONSE_DONE', workflowId: 'running', provider: 'claude', requestId: 'r', payload: 'whole' });
  panel.render();
  assert.deepEqual(lastMessage(panel), { id: 'r', content: 'whole' });
});

test('switching to a chat saved mid-stream shows its reply as partial', () => {
  const panel = mountPanel();
  panel.stored.conversations = [chat('local'), savedMidStream()];
  panel.stored.conversations[1].id = 'other';
  panel.stored.conversations[1].title = 'other';
  panel.stored.conversationRevision++;
  panel.focus();
  return setImmediate().then(() => {
    panel.render();
    panel.render();
    panel.ui[t('app.menu')].onClick();
    panel.render();
    panel.ui.other.onClick();
    panel.render();
    assert.deepEqual(lastMessage(panel), { id: 'r-interrupted', content: PARTIAL });
  });
});

function connect(panel: ReturnType<typeof mountPanel>, missing: string[] = []) {
  panel.receive({
    action: 'CONNECTIONS_UPDATE',
    payload: Object.fromEntries(ALL_PROVIDERS.map(provider => [provider, { provider, status: missing.includes(provider) ? 'disconnected' : 'connected' }])),
  });
  panel.render();
}

const sorted = (values: string[]) => [...values].sort((a, b) => a.localeCompare(b));

function finishTurn(panel: ReturnType<typeof mountPanel>, submitted: string[]) {
  const scope = panel.sent.at(-1);
  for (const provider of submitted) {
    panel.receive({
      action: 'WORKFLOW_DIAGNOSTIC', provider,
      payload: { clientId: scope.clientId, sessionId: scope.sessionId, workflowId: scope.workflowId, provider, stage: 'prompt_sent', submission: 'submitted' },
    });
    panel.receive({ action: 'RESPONSE_DONE', workflowId: scope.workflowId, provider, requestId: `${scope.workflowId}-${provider}`, payload: `${provider} answer` });
  }
  panel.receive({ action: 'WORKFLOW_STATUS', payload: { ...scope, key: '', done: true } });
  panel.render();
}

test('a provider that missed a turn gets the earlier answers when it joins, and nobody gets them twice', () => {
  const panel = mountPanel({ ...chat('empty'), messages: [], title: t('session.untitled') });
  connect(panel, ['gemini']);
  panel.ui.InputBar.onSend('first');
  panel.render();
  assert.equal(panel.sent[0].context.includeAssistant, false);
  finishTurn(panel, ['chatgpt', 'claude', 'grok']);

  // Still away: the ready providers continue without a replay.
  panel.ui.InputBar.onSend('second');
  panel.render();
  assert.equal(panel.sent[1].context.includeAssistant, false);
  assert.deepEqual(sorted(panel.sent[1].targets), ['chatgpt', 'claude', 'grok']);
  finishTurn(panel, ['chatgpt', 'claude', 'grok']);

  connect(panel);
  panel.ui.InputBar.onSend('third');
  panel.render();
  assert.equal(panel.sent[2].context.includeAssistant, true);
  assert.deepEqual(sorted(panel.sent[2].targets), ['chatgpt', 'claude', 'gemini', 'grok']);
  finishTurn(panel, ['chatgpt', 'claude', 'gemini', 'grok']);

  panel.ui.InputBar.onSend('fourth');
  panel.render();
  assert.equal(panel.sent[3].context.includeAssistant, false);
});

test('a provider that answered earlier but failed one turn is caught up on the next', () => {
  const panel = mountPanel({ ...chat('empty'), messages: [], title: t('session.untitled') });
  panel.ui.InputBar.onSend('first');
  panel.render();
  finishTurn(panel, ['chatgpt', 'claude', 'gemini', 'grok']);
  panel.ui.InputBar.onSend('second');
  panel.render();
  assert.equal(panel.sent[1].context.includeAssistant, false);
  finishTurn(panel, ['chatgpt', 'claude', 'grok']);
  panel.ui.InputBar.onSend('third');
  panel.render();
  assert.equal(panel.sent[2].context.includeAssistant, true);
});

test('a provider that moved to another tab is caught up on the next turn, once', () => {
  const panel = mountPanel({ ...chat('empty'), messages: [], title: t('session.untitled') });
  const everyone = ['chatgpt', 'claude', 'gemini', 'grok'];
  const tabs = (gemini?: number) => {
    panel.receive({
      action: 'CONNECTIONS_UPDATE',
      payload: Object.fromEntries(ALL_PROVIDERS.map((provider, index) => [provider, provider === 'gemini'
        ? { provider, status: gemini ? 'connected' : 'disconnected', tabId: gemini }
        : { provider, status: 'connected', tabId: index + 1 }])),
    });
    panel.render();
  };
  const sendIncludesEarlierAnswers = (text: string, recipients = everyone) => {
    panel.ui.InputBar.onSend(text);
    panel.render();
    const { includeAssistant } = panel.sent.at(-1).context;
    finishTurn(panel, recipients);
    return includeAssistant;
  };
  tabs(50);
  assert.equal(sendIncludesEarlierAnswers('first'), false);
  // The same tabs reported again change nothing.
  tabs(50);
  assert.equal(sendIncludesEarlierAnswers('second'), false);

  // Gemini's tab was closed and the extension picked up another one.
  tabs(51);
  assert.equal(sendIncludesEarlierAnswers('third'), true);
  assert.equal(sendIncludesEarlierAnswers('fourth'), false);

  // Losing the tab and getting the same one back is not a move.
  tabs();
  tabs(51);
  assert.equal(sendIncludesEarlierAnswers('fifth'), false);
  tabs();
  tabs(52);
  assert.equal(sendIncludesEarlierAnswers('sixth'), true);
});

// Observe the panel's Chrome double without changing the other mountPanel tests.
function mountSwitchPanel(context: import('node:test').TestContext) {
  const run = context.mock.method(vm, 'runInNewContext');
  const panel = mountPanel({ ...chat('local'), providerUrls: { chatgpt: 'https://chatgpt.com/c/local' } });
  const { runtime, storage } = run.mock.calls[0].arguments[1]!.chrome;
  run.mock.restore();
  const send = context.mock.method(runtime, 'sendMessage');
  const reconnects = () => send.mock.calls.filter(call => call.arguments[0].action === 'GET_CONNECTIONS');
  return { panel, send, reconnects, local: storage.local };
}

test('Retry reconnects the same panel once, only after the cleared switch marker is saved', async context => {
  const { panel, send, reconnects, local } = mountSwitchPanel(context);
  const original = panel.client();
  send.mock.mockImplementationOnce(async () => ({ ok: false }));
  panel.ui[t('connection.restore')].onClick();
  await setImmediate();
  panel.render();
  assert.equal(panel.stored.pendingConversationSwitch, original.sessionId);
  assert.equal(reconnects().length, 0);
  assert.equal(panel.ui.InputBar.disabled, true);

  const write = Promise.withResolvers<void>();
  context.after(write.resolve);
  const save = local.set;
  local.set = async (snapshot: typeof panel.stored) => {
    if (snapshot.pendingConversationSwitch === null) await write.promise;
    await save(snapshot);
  };
  panel.ui[t('recovery.retry')].onClick();
  await setImmediate();
  assert.equal(panel.stored.pendingConversationSwitch, original.sessionId);
  assert.equal(reconnects().length, 0);
  write.resolve();
  await setImmediate();
  panel.render();
  assert.equal(panel.stored.pendingConversationSwitch, null);
  assert.equal(reconnects().length, 1);
  assert.deepEqual(panel.client(), original);
  assert.equal(panel.ui.InputBar.disabled, false);
  const receiveConnections = reconnects()[0].arguments[1];
  receiveConnections(Object.fromEntries(ALL_PROVIDERS.map(provider => [provider, { provider, status: 'checking' }])));
  panel.render();
  assert.equal(panel.ui.InputBar.disabled, true);
});

test('a failed marker clear keeps Retry available without asking the worker to resume', async context => {
  const { panel, reconnects, local } = mountSwitchPanel(context);
  const save = local.set;
  local.set = async (snapshot: typeof panel.stored) => {
    if (snapshot.pendingConversationSwitch === null) throw new Error('quota exceeded');
    await save(snapshot);
  };
  panel.ui[t('connection.restore')].onClick();
  await setImmediate();
  panel.render();
  assert.equal(panel.stored.pendingConversationSwitch, 'local');
  assert.equal(reconnects().length, 0);
  assert.equal(panel.ui.InputBar.disabled, true);
  assert.ok(panel.ui[t('recovery.retry')]);
});

test('a late marker write cannot reconnect a conversation the panel has left', async context => {
  const { panel, reconnects, local } = mountSwitchPanel(context);
  const write = Promise.withResolvers<void>();
  context.after(write.resolve);
  const save = local.set;
  local.set = async (snapshot: typeof panel.stored) => {
    await save(snapshot);
    if (snapshot.pendingConversationSwitch === null) await write.promise;
  };
  panel.ui[t('connection.restore')].onClick();
  await setImmediate();
  assert.equal(panel.stored.pendingConversationSwitch, null);
  panel.ui[t('app.new')].onClick();
  panel.render();
  const next = panel.client().sessionId;
  assert.notEqual(next, 'local');
  write.resolve();
  await setImmediate();
  assert.deepEqual(reconnects().map(call => call.arguments[0].payload.sessionId), [next]);
});

test('Stop shows failed checkpoint cleanup in the conversation', async context => {
  const { panel, send } = mountSwitchPanel(context);
  panel.ui.InputBar.onSend('question');
  panel.render();
  send.mock.mockImplementationOnce(async () => ({ ok: false, error: 'cannot invalidate checkpoint' }));
  panel.ui.InputBar.onCancel();
  await setImmediate();
  panel.render();
  assert.equal(lastMessage(panel).content, `${ERROR_MARKER} cannot invalidate checkpoint`);
  assert.equal(panel.ui.InputBar.isProcessing, false);
});

test('a late Stop error cannot appear in a different conversation', async context => {
  const { panel, send } = mountSwitchPanel(context);
  panel.ui.InputBar.onSend('question');
  panel.render();
  send.mock.mockImplementationOnce(async () => ({ ok: false, error: 'cannot invalidate checkpoint' }));
  panel.ui.InputBar.onCancel();
  panel.render();
  panel.ui[t('app.new')].onClick();
  await setImmediate();
  panel.render();
  assert.equal(panel.ui.ChatArea.messages.length, 0);
});
