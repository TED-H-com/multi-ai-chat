import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import test, { type TestContext } from 'node:test';
import ts from 'typescript-legacy';
import { appendResponseLanguagePolicy } from '../src/shared/promptLanguage.ts';

function content(t: TestContext, options: {
  strict?: boolean;
  single?: boolean;
  preserveExistingDraft?: boolean;
  readInputText?: (editor: any) => string;
  inputMatchesPrompt?: (editor: any, text: string) => boolean;
  initialThinking?: boolean;
  draft?: string;
  defaultValue?: string;
  inputAvailable?: boolean;
  sendAvailable?: boolean;
  disabled?: boolean;
  clearOnClick?: boolean;
  deferFirstInjection?: boolean;
  injectMismatch?: boolean;
  useGrokAdapter?: boolean;
  useChatGptAdapter?: boolean;
  trackUserMessages?: boolean;
  loggedOut?: boolean;
  useGeminiAdapter?: boolean;
  useClaudeAdapter?: boolean;
  otherClaudeForm?: boolean;
  // Label the Claude send control instead of giving it the known test id.
  claudeSendLabel?: string;
  // Put the Claude editor and its buttons in one fieldset.
  claudeFieldset?: boolean;
  // Add a disabled menu button to that fieldset.
  claudeDisabledMenu?: boolean;
  sendLayout?: 'other' | 'shared' | 'nested' | 'own' | 'single' | 'inactive' | 'helper';
  formatInjectedText?: (text: string) => string;
  grokPromptMarkdown?: boolean;
  prepareResponse?: (response: any) => boolean;
} = {}) {
  let now = 10000;
  let timerId = 0;
  const pending = new Map<number, { callback: () => void; at: number; interval?: number }>();
  const schedule = (callback: () => void, delay: number, repeat = false) => {
    const id = ++timerId;
    pending.set(id, { callback, at: now + delay, interval: repeat ? delay : undefined });
    return id;
  };
  const timers = {
    setTimeout: (callback: () => void, delay: number) => schedule(callback, delay),
    setInterval: (callback: () => void, delay: number) => schedule(callback, delay, true),
    clearTimeout: (id: number) => { pending.delete(id); },
    clearInterval: (id: number) => { pending.delete(id); },
  };
  const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
  async function advance(ms: number) {
    const until = now + ms;
    while (true) {
      await flush();
      const next = [...pending].filter(([, timer]) => timer.at <= until)
        .sort(([idA, a], [idB, b]) => a.at - b.at || idA - idB)[0];
      if (!next) break;
      const [id, timer] = next;
      now = timer.at;
      if (timer.interval !== undefined) timer.at += timer.interval;
      else pending.delete(id);
      timer.callback();
    }
    now = until;
    await flush();
  }
  let listener: Function;
  let mutation: Function;
  let clicks = 0;
  let enters = 0;
  let injections = 0;
  let stopAvailable = false;
  let stopClicks = 0;
  let inputAvailable = options.inputAvailable ?? true;
  let loggedOut = options.loggedOut ?? false;
  let thinking = options.initialThinking ?? false;
  let sendAvailable = options.sendAvailable ?? true;
  let releaseInjection: (() => void) | undefined;
  const injectionGuards: (() => boolean)[] = [];
  const messages: any[] = [];
  class Element {
    textContent = '';
    nodeType = 1;
    tagName = 'DIV';
    disabled = false;
    isConnected = true;
    parentElement: Element | null = null;
    contains(node: Element): boolean {
      return node === this || Boolean(node.parentElement && this.contains(node.parentElement));
    }
    focus() { document.activeElement = this; }
    closest(this: void, _selector: string): unknown { return null; }
    matches(_selector: string) { return false; }
    getAttribute() { return null; }
    hasAttribute() { return false; }
    getClientRects() { return [{}]; }
    dispatchEvent(event: { type: string }) { if (event.type === 'keydown') enters++; return true; }
    compareDocumentPosition() { return 4; }
  }
  class Textarea extends Element { value = ''; get innerText() { return this.value; } }
  let input = Object.assign(new Textarea(), { value: options.draft ?? '' });
  if (options.useGrokAdapter) {
    input.tagName = 'TEXTAREA';
    input.textContent = options.defaultValue ?? '';
  }
  const send = Object.assign(new Element(), {
    disabled: options.disabled ?? false,
    click() { clicks++; if (options.clearOnClick) input.value = ''; },
  });
  const claudeSendSelector = 'button[data-testid="send-button"]';
  const claudeLabelled = options.claudeSendLabel !== undefined;
  const claudeButtons = [send];
  if (options.useClaudeAdapter) {
    const form = {
      contains: (candidate: Element) => candidate === input || candidate === send,
      querySelectorAll: (selector: string) => selector === claudeSendSelector ? [send]
        : selector.includes('ProseMirror') ? [input] : [],
    };
    const owns = (owner: object) => (selector: string) =>
      selector.includes('form') || (options.claudeFieldset && selector === 'fieldset') ? owner : null;
    input.closest = owns(form);
    const button = (owner: object) => ({
      form: owner,
      closest: owns(owner),
      matches: (selector: string) => selector === 'button',
      getAttribute: (name: string) => claudeLabelled
        ? (name === 'aria-label' ? options.claudeSendLabel : null)
        : (name === 'data-testid' ? 'send-button' : null),
    });
    Object.assign(send, button(form));
    if (options.otherClaudeForm) {
      claudeButtons.push(Object.assign(new Element(), button({ contains: () => false }), { click() { clicks++; } }));
    }
    if (options.claudeDisabledMenu) {
      const menu = Object.assign(new Element(), button(form), {
        disabled: true,
        getAttribute: (name: string) => name === 'aria-haspopup' ? 'menu' : name === 'aria-label' ? 'Modèle' : null,
      });
      form.contains = (candidate: Element) => candidate === input || candidate === send || candidate === menu;
      claudeButtons.push(menu);
    }
  }
  const stop = Object.assign(new Element(), { click() { stopClicks++; stopAvailable = false; } });
  const users: Element[] = [];
  const responses: Element[] = [];
  const editors = [input];
  const editorSelector = options.useChatGptAdapter ? '.ProseMirror[contenteditable="true"]' : '.input-area [contenteditable="true"]';
  const sendSelector = options.useChatGptAdapter ? '[data-testid="send-button"]' : 'button.send-button';
  const document = {
    body: {}, activeElement: input as Element,
    querySelectorAll(selector: string) {
      if (options.sendLayout && selector.split(', ').includes(editorSelector)) return editors;
      if (options.sendLayout && selector === sendSelector) return [send];
      if (selector === '#input') return inputAvailable ? [input] : [];
      if (selector === '#send') return sendAvailable ? [send] : [];
      if (selector === claudeSendSelector) return claudeLabelled ? [] : claudeButtons;
      if (claudeLabelled && selector === `button[aria-label="${options.claudeSendLabel}"]`) return claudeButtons;
      if (claudeLabelled && options.claudeFieldset && selector === 'fieldset button[aria-label]') return claudeButtons;
      if (selector === 'button') return options.useClaudeAdapter ? claudeButtons : [];
      if (selector === '#stop') return stopAvailable ? [stop] : [];
      if (selector === '#user') return users;
      if (selector === '#answer') return responses;
      // Observed Claude layout has no font-claude-response/message classes.
      // Only its assistant-scoped transcript body contains the answer.
      if (options.useClaudeAdapter && selector.split(', ').includes(
        '[data-testid="assistant-message"] [data-transcript-engine-root]',
      )) return responses;
      return [];
    },
  };
  if (options.sendLayout) {
    const wrap = (...children: Element[]) => {
      const parent = new Element();
      for (const child of children) child.parentElement = parent;
      return Object.assign(parent, {
        querySelectorAll: (selector: string) => document.querySelectorAll(selector).filter(node => parent.contains(node)),
      });
    };
    const local = (editor: Textarea) => {
      const container = wrap(editor);
      Object.assign(editor, {
        isContentEditable: true,
        closest: (selector: string) => selector.includes('[data-testid*="composer"]') || selector.includes('.input-area')
          ? container : null,
      });
      return container;
    };
    Object.assign(send, {
      tagName: 'BUTTON',
      getAttribute: (name: string) => options.useChatGptAdapter && name === 'data-testid' ? 'send-button' : null,
      matches: (selector: string) => selector.split(', ').includes(sendSelector),
    });
    const own = local(input);
    const actions = wrap(send);
    if (options.sendLayout === 'single') {
      wrap(own, actions);
    } else if (options.sendLayout === 'helper') {
      // Rich-text editors keep a second editable, used for paste handling,
      // inside the same composer as the editor people type in.
      const helper = Object.assign(new Textarea(), { isContentEditable: true, closest: input.closest, parentElement: own });
      editors.push(helper);
      wrap(own, actions);
    } else {
      const other = new Textarea();
      editors.push(other);
      const unrelated = local(other);
      if (options.sendLayout === 'other') wrap(own, wrap(unrelated, actions));
      if (options.sendLayout === 'nested') {
        const outer = wrap(own, wrap(unrelated, actions));
        input.closest = selector => selector.includes('[inert]') ? null : outer;
      }
      if (options.sendLayout === 'own') wrap(wrap(own, actions), unrelated);
      if (options.sendLayout === 'shared') wrap(own, unrelated, actions);
      if (options.sendLayout === 'inactive') {
        other.disabled = true;
        const hidden = Object.assign(new Textarea(), { getClientRects: () => [] });
        editors.push(hidden);
        wrap(own, unrelated, local(hidden), actions);
      }
    }
  }
  const window = { ...timers, getComputedStyle: () => ({ display: 'block', visibility: 'visible' }) } as any;
  const context = vm.createContext({
    window, document, ...timers, Date: class extends Date { static now() { return now; } },
    HTMLElement: Element, HTMLTextAreaElement: Textarea, HTMLInputElement: class extends Element {},
    KeyboardEvent: class { type: string; constructor(type: string) { this.type = type; } },
    MutationObserver: class {
      constructor(callback: Function) { mutation = callback; }
      observe() {} disconnect() {}
    },
    chrome: { runtime: {
      id: 'test', sendMessage: async (message: any) => { messages.push(message); },
      onMessage: { addListener(callback: Function) { listener = callback; }, removeListener() {} },
    } },
  });
  const cache = new Map<string, any>();
  let captureAdapter = false;
  let adapterConfig: any;
  function load(file: string): any {
    if (cache.has(file)) return cache.get(file);
    const module = { exports: {} };
    cache.set(file, module.exports);
    const code = ts.transpileModule(readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    vm.runInContext(`(function(require, module, exports) {${code}\n})`, context)(
      (relative: string) => captureAdapter && relative === './base'
        ? { createContentScript: (config: any) => { adapterConfig = config; } }
        : load(path.resolve(path.dirname(file), `${relative}.ts`)), module, module.exports,
    );
    return module.exports;
  }
  if (options.useGrokAdapter) {
    captureAdapter = true;
    load(fileURLToPath(new URL('../src/content/grok.ts', import.meta.url)));
    captureAdapter = false;
  }
  if (options.useChatGptAdapter) {
    captureAdapter = true;
    load(fileURLToPath(new URL('../src/content/chatgpt.ts', import.meta.url)));
    captureAdapter = false;
  }
  if (options.useGeminiAdapter) {
    captureAdapter = true;
    load(fileURLToPath(new URL('../src/content/gemini.ts', import.meta.url)));
    captureAdapter = false;
  }
  if (options.useClaudeAdapter) {
    captureAdapter = true;
    load(fileURLToPath(new URL('../src/content/claude.ts', import.meta.url)));
    captureAdapter = false;
  }
  const singleMode = Boolean(options.single || options.useGeminiAdapter || options.useClaudeAdapter || options.useChatGptAdapter);
  load(fileURLToPath(new URL('../src/content/base.ts', import.meta.url))).createContentScript({
    ...adapterConfig,
    provider: 'grok', inputSelectors: options.sendLayout ? adapterConfig.inputSelectors : ['#input'],
    sendButtonSelectors: options.useClaudeAdapter || options.sendLayout ? adapterConfig.sendButtonSelectors : ['#send'],
    userMessageSelectors: options.trackUserMessages === false ? undefined : ['#user'],
    userMessageTracking: options.useChatGptAdapter ? adapterConfig.userMessageTracking : 'semantic-count',
    sendConfirmation: options.useGrokAdapter || options.useClaudeAdapter ? adapterConfig.sendConfirmation
      : singleMode ? 'single-activation' : options.strict === false ? 'heuristic' : 'matching-user-message',
    userMessageText: options.useGrokAdapter ? adapterConfig.userMessageText : undefined,
    preserveExistingDraft: options.preserveExistingDraft ?? (options.useClaudeAdapter ? adapterConfig.preserveExistingDraft : undefined),
    readInputText: options.readInputText ?? (options.useClaudeAdapter || options.useGrokAdapter ? adapterConfig.readInputText : undefined),
    inputMatchesPrompt: options.inputMatchesPrompt ?? (options.useClaudeAdapter || options.useGrokAdapter ? adapterConfig.inputMatchesPrompt : undefined),
    requireSameComposerForClearConfirmation: true,
    responseSelectors: options.useClaudeAdapter ? adapterConfig.responseSelectors : ['#answer'], responseTracking: 'semantic-latest',
    prepareResponse: options.prepareResponse,
    stopButtonSelectors: ['#stop'], stopButtonFilter: () => true,
    requireMatchingUserMessageForGenerationSignals: !singleMode,
    anchorSemanticResponsesAfterMatchingUserMessage: !singleMode,
    inputFilter: options.sendLayout ? adapterConfig.inputFilter : () => true,
    sendButtonFilter: options.useClaudeAdapter || options.sendLayout ? adapterConfig.sendButtonFilter : () => true, isThinking: () => thinking,
    loginDetector: () => true,
    loggedOutDetector: () => loggedOut,
    injectInput: (editor: Textarea, text: string, isActive?: () => boolean) => {
      if (isActive) injectionGuards.push(isActive);
      injections++; editor.value = options.injectMismatch ? 'partial insertion' : options.formatInjectedText?.(text) ?? text;
      if (options.injectMismatch) throw new Error('editor content changed after native insertion');
      if (options.deferFirstInjection && injections === 1) {
        return new Promise<void>(resolve => { releaseInjection = resolve; });
      }
    },
    doneDelay: options.useChatGptAdapter ? adapterConfig.doneDelay : 1000, chunkDebounce: 0,
  });
  t.after(() => window.__multiAiChat_grok.dispose());
  const command = (message: any): Promise<any> => new Promise(resolve => listener(message, {}, resolve));
  return {
    advance, flush,
    send: (requestId = 'request', text = 'prompt') => command({
      action: 'SEND_MESSAGE', provider: 'grok', requestId, workflowId: 'workflow', payload: { text },
    }),
    stop: (requestId = 'request') => command({
      action: 'STOP_GENERATION', provider: 'grok', requestId, workflowId: 'workflow',
    }),
    queryRequest: (requestId = 'request') => command({
      action: 'QUERY_PROVIDER_REQUEST_STATE', provider: 'grok', requestId, workflowId: 'workflow',
    }),
    inputReady() { inputAvailable = true; },
    showLoginGate() { loggedOut = true; mutation(); },
    thinking(value: boolean) { thinking = value; },
    replaceComposer(draft = '') { input.isConnected = false; input = Object.assign(new Textarea(), { value: draft }); },
    clearComposer() { input.value = ''; },
    remountUser(element: any) {
      users[users.length - 1].isConnected = false;
      users[users.length - 1] = element;
      mutation();
    },
    releaseInjection() { releaseInjection?.(); },
    injectionIsActive: (index: number) => injectionGuards[index]?.(),
    showStop() { stopAvailable = true; },
    stopClicks: () => stopClicks,
    accepted(text = 'prompt') {
      const user = Object.assign(new Element(), { textContent: text });
      const earlier = new Set(responses);
      user.compareDocumentPosition = (candidate?: Element) => candidate && earlier.has(candidate) ? 2 : 4;
      if (options.grokPromptMarkdown) {
        const promptMarkdown = Object.assign(new Element(), {
          textContent: text,
          closest: (selector: string) => selector.includes('[data-testid="user-message"]') ? user : null,
        });
        user.compareDocumentPosition = (candidate?: unknown) => candidate === promptMarkdown ? 4 | 16 : 4;
        responses.push(promptMarkdown);
      }
      users.push(user); mutation();
    },
    answer(text: string, notify = true) { responses.push(Object.assign(new Element(), { textContent: text })); if (notify) mutation(); },
    unmountLastAnswer() { responses.pop(); mutation(); },
    remountAnswers() {
      const texts = responses.map((response) => response.textContent);
      responses.splice(0, responses.length, ...texts.map((textContent) => Object.assign(new Element(), { textContent })));
      mutation();
    },
    counts: () => ({ clicks, enters, injections }),
    draft: () => input.value,
    done: () => messages.filter(message => message.action === 'RESPONSE_DONE'),
    chunks: () => messages.filter(message => message.action === 'RESPONSE_CHUNK'),
  };
}

test('response preparation holds back a folded preview until complete code is readable without resending', async t => {
  let ready = false;
  const app = content(t, { prepareResponse: () => ready });
  await app.send(); await app.advance(800); app.accepted();
  app.answer('Introduction only');
  await app.advance(15000);
  assert.equal(app.done().length, 0);
  assert.equal(app.chunks().length, 0);
  ready = true;
  app.answer('Introduction\nfunction add(a, b) { return a + b; }');
  await app.advance(3000);
  assert.equal(app.done()[0]?.payload, 'Introduction function add(a, b) { return a + b; }');
  assert.deepEqual(app.counts(), { clicks: 1, enters: 0, injections: 1 });
});

test('a late folded preview cannot finalize an earlier cached introduction', async t => {
  let ready = true;
  const app = content(t, { prepareResponse: () => ready });
  await app.send(); await app.advance(800); app.accepted();
  app.answer('Intro');
  ready = false;
  await app.advance(10000);
  assert.equal(app.done().length, 0);
  ready = true;
  app.answer('Intro\ncomplete implementation');
  await app.advance(3000);
  assert.equal(app.done()[0]?.payload, 'Intro complete implementation');
});

test('a prepared fresh answer replaces a longer cached rendering with transient UI text', async t => {
  const app = content(t, { prepareResponse: () => true });
  await app.send(); await app.advance(800); app.accepted();
  app.answer('Implementing add function Show thinking JavaScript javascript flattened code and transient labels');
  // Final hydration lands before the done timer; no observer callback is needed
  // for the final re-read to take precedence over the longer stale cache.
  app.answer('function add(a, b) { return a + b; }', false);
  await app.advance(1000);
  assert.equal(app.done()[0]?.payload, 'function add(a, b) { return a + b; }');
  assert.deepEqual(app.counts(), { clicks: 1, enters: 0, injections: 1 });
});

for (const provider of ['ChatGPT', 'Gemini']) {
  const adapter = { useChatGptAdapter: provider === 'ChatGPT', useGeminiAdapter: provider === 'Gemini' };
  for (const [sendLayout, location] of [
    ['other', 'in another composer'],
    ['nested', 'in a nested second composer'],
  ] as const) {
    test(`${provider} rejects Send ${location}`, async t => {
      const app = content(t, { ...adapter, sendLayout });
      await app.send(); await app.advance(2000);
      assert.deepEqual(app.counts(), { clicks: 0, enters: 0, injections: 1 });
      assert.match(app.done()[0]?.payload, /error.send_action_unavailable/);
    });
  }
  for (const [sendLayout, condition] of [
    ['single', 'for a single composer'],
    ['own', 'for the selected composer of two'],
    ['inactive', 'despite hidden and disabled editors'],
    ['helper', 'when the composer holds a second helper editable'],
    ['shared', 'when it shares its nearest wrapper with another editor'],
  ] as const) {
    test(`${provider} clicks Send outside the local container ${condition}`, async t => {
      const app = content(t, { ...adapter, sendLayout });
      await app.send(); await app.advance(2000);
      assert.deepEqual(app.counts(), { clicks: 1, enters: 0, injections: 1 });
      assert.equal((await app.queryRequest()).state, 'submission_pending');
    });
  }
}

test('Claude never clicks another form when only its Send button is enabled', async t => {
  const app = content(t, { useClaudeAdapter: true, otherClaudeForm: true, disabled: true, draft: 'prompt' });
  await app.send();
  await app.advance(15000);
  assert.deepEqual(app.counts(), { clicks: 0, enters: 0, injections: 0 });
  assert.match(app.done()[0]?.payload, /error.send_action_unavailable/);
});

test('Claude presses Enter once in its own editor when its send control has an unknown label', async t => {
  const app = content(t, { useClaudeAdapter: true, claudeSendLabel: 'Envoyer un message à Claude' });
  assert.equal((await app.send()).ok, true);
  await app.advance(5000);
  assert.deepEqual(app.counts(), { clicks: 0, enters: 1, injections: 1 });
  app.accepted(); app.answer('reply');
  await app.advance(15000);
  assert.deepEqual(app.counts(), { clicks: 0, enters: 1, injections: 1 });
  assert.equal(app.done()[0]?.payload, 'reply');
});

test('an Enter that Claude does not confirm is reported as uncertain and never repeated', async t => {
  const app = content(t, { useClaudeAdapter: true, claudeSendLabel: 'Envoyer un message à Claude' });
  assert.equal((await app.send()).ok, true);
  await app.advance(60000);
  assert.deepEqual(app.counts(), { clicks: 0, enters: 1, injections: 1 });
  assert.match(app.done()[0]?.payload, /error.send_unconfirmed/);
  assert.equal((await app.queryRequest()).submission, 'uncertain');
});

test('Claude still clicks a send control labelled in a known language', async t => {
  const app = content(t, { useClaudeAdapter: true, claudeSendLabel: 'Send message' });
  assert.equal((await app.send()).ok, true);
  await app.advance(800);
  app.accepted(); app.answer('reply');
  await app.advance(15000);
  assert.deepEqual(app.counts(), { clicks: 1, enters: 0, injections: 1 });
});

test('Claude refuses without pressing Enter while its recognized send control is disabled', async t => {
  for (const claudeSendLabel of [undefined, 'Send message']) {
    const app = content(t, { useClaudeAdapter: true, disabled: true, claudeSendLabel });
    await app.send();
    await app.advance(15000);
    assert.deepEqual(app.counts(), { clicks: 0, enters: 0, injections: 1 });
    assert.match(app.done()[0]?.payload, /error.send_action_unavailable/);
    assert.equal((await app.queryRequest()).submission, 'not_submitted');
  }
});

test('Claude refuses without pressing Enter while a control it cannot name is disabled in its composer', async t => {
  const app = content(t, {
    useClaudeAdapter: true, claudeFieldset: true, disabled: true, claudeSendLabel: 'Envoyer un message à Claude',
  });
  await app.send();
  await app.advance(15000);
  assert.deepEqual(app.counts(), { clicks: 0, enters: 0, injections: 1 });
  assert.match(app.done()[0]?.payload, /error.send_action_unavailable/);
  assert.equal((await app.queryRequest()).submission, 'not_submitted');
});

test('a disabled menu in the composer does not stop Claude from pressing Enter once', async t => {
  const app = content(t, {
    useClaudeAdapter: true, claudeFieldset: true, claudeDisabledMenu: true, claudeSendLabel: 'Envoyer un message à Claude',
  });
  assert.equal((await app.send()).ok, true);
  await app.advance(5000);
  assert.deepEqual(app.counts(), { clicks: 0, enters: 1, injections: 1 });
});

test('Claude does not click a composer button with an empty label', async t => {
  const app = content(t, { useClaudeAdapter: true, claudeFieldset: true, claudeSendLabel: '' });
  assert.equal((await app.send()).ok, true);
  await app.advance(5000);
  assert.deepEqual(app.counts(), { clicks: 0, enters: 1, injections: 1 });
});

test('Claude does not press Enter for a prompt while it is still answering', async t => {
  const app = content(t, { useClaudeAdapter: true, claudeSendLabel: 'Envoyer un message à Claude' });
  assert.equal((await app.send()).ok, true);
  app.thinking(true);
  await app.advance(15000);
  assert.deepEqual(app.counts(), { clicks: 0, enters: 0, injections: 1 });
  assert.match(app.done()[0]?.payload, /error.response_in_progress/);
});

test('a provider without the Enter option still refuses when its send control is missing', async t => {
  const app = content(t, { single: true, sendAvailable: false });
  await app.send();
  await app.advance(15000);
  assert.deepEqual(app.counts(), { clicks: 0, enters: 0, injections: 1 });
  assert.match(app.done()[0]?.payload, /error.send_action_unavailable/);
});

test('Claude submits its own paragraph-formatted workflow prompt once after insertion', async t => {
  const prompt = appendResponseLanguagePolicy('--- Current user task ---\nRepair check: reply exactly OK\n--- End current user task ---');
  const app = content(t, { useClaudeAdapter: true, formatInjectedText: text => text.replace(/\n/g, '\n\n') });
  assert.equal((await app.send('claude', prompt)).ok, true);
  await app.advance(800);
  app.accepted(prompt); app.answer('OK');
  await app.advance(15000);
  assert.deepEqual(app.counts(), { clicks: 1, enters: 0, injections: 1 });
  assert.equal(app.done()[0]?.payload, 'OK');
});

test('Claude extracts its current transcript body after a real submission signal without a legacy response class', async t => {
  const app = content(t, { useClaudeAdapter: true });
  assert.equal((await app.send('claude', 'Reply exactly MULTIAI_OK_1413')).ok, true);
  await app.advance(800);
  app.thinking(true);
  await app.advance(15000);
  assert.equal(app.done().length, 0);
  app.answer('MULTIAI_OK_1413');
  app.thinking(false);
  await app.advance(15000);
  assert.deepEqual(app.counts(), { clicks: 1, enters: 0, injections: 1 });
  assert.equal(app.done()[0]?.payload, 'MULTIAI_OK_1413');
});

test('Claude reuses an identical retained workflow draft without editing or replaying send', async t => {
  const prompt = appendResponseLanguagePolicy('Reply exactly OK');
  const draft = prompt.replace(/\n/g, '\n\n');
  const app = content(t, { useClaudeAdapter: true, draft });
  assert.equal((await app.send('claude', prompt)).ok, true);
  await app.advance(15000);
  assert.equal(app.draft(), draft);
  assert.deepEqual(app.counts(), { clicks: 1, enters: 0, injections: 0 });
  assert.match(app.done()[0]?.payload, /error.send_unconfirmed/);
});

for (const [draft, prompt] of [['my unfinished draft', 'Reply exactly OK'], ['Keep "a b"', 'Keep "a  b"']]) {
  test(`Claude preserves a genuinely different draft: ${draft}`, async t => {
    const app = content(t, { useClaudeAdapter: true, draft });
    assert.equal((await app.send('claude', prompt)).ok, false);
    await app.advance(15000);
    assert.equal(app.draft(), draft);
    assert.deepEqual(app.counts(), { clicks: 0, enters: 0, injections: 0 });
    assert.match(app.done()[0]?.payload, /error.existing_draft/);
  });
}

test('single activation preserves an unrelated existing draft and significant quoted whitespace', async t => {
  const app = content(t, { single: true, preserveExistingDraft: true, draft: 'Use "a b"' });
  assert.equal((await app.send('request', 'Use "ab"')).ok, false);
  await app.advance(15000);
  assert.equal(app.draft(), 'Use "a b"');
  assert.deepEqual(app.counts(), { clicks: 0, enters: 0, injections: 0 });
  assert.match(app.done()[0]?.payload, /error.existing_draft/);
});

test('configured composer reader is used for initial, prepared and verified prompt text', async t => {
  const app = content(t, {
    single: true, preserveExistingDraft: true, draft: 'first\u2028second',
    readInputText: (editor) => editor.value.replace(/\u2028/g, '\n'),
  });
  assert.equal((await app.send('request', 'first\nsecond')).ok, true);
  await app.advance(800);
  app.accepted('first\nsecond'); app.answer('answer');
  await app.advance(15000);
  assert.deepEqual(app.counts(), { clicks: 1, enters: 0, injections: 0 });
  assert.equal(app.done()[0]?.payload, 'answer');
});

test('configured composer matcher permits only its exact editor representation throughout submission', async t => {
  const app = content(t, {
    single: true, preserveExistingDraft: true, draft: 'prompt\n',
    inputMatchesPrompt: (editor, text) => editor.value.replace(/\n$/, '') === text,
  });
  assert.equal((await app.send()).ok, true);
  await app.advance(800);
  app.accepted(); app.answer('answer');
  await app.advance(15000);
  assert.deepEqual(app.counts(), { clicks: 1, enters: 0, injections: 0 });
  assert.equal(app.done()[0]?.payload, 'answer');
});

test('single activation reports uncertainty after one click without Enter or automatic refill', async t => {
  const app = content(t, { single: true, preserveExistingDraft: true });
  assert.equal((await app.send()).ok, true);
  await app.advance(800);
  app.replaceComposer();
  await app.advance(15000);
  assert.deepEqual(app.counts(), { clicks: 1, enters: 0, injections: 1 });
  assert.equal(app.draft(), '');
  assert.match(app.done()[0]?.payload, /error.send_unconfirmed/);
});

test('a settled dispatched failure retains uncertain ownership for a restarted worker', async t => {
  const app = content(t, { single: true, preserveExistingDraft: true });
  await app.send();
  await app.advance(15000);
  const snapshot = await app.queryRequest();
  assert.equal(snapshot.state, 'uncertain_submission');
  assert.equal(snapshot.submission, 'uncertain');
});

for (const remount of [false, true]) {
  test(`single mode rejects a verified composer that ${remount ? 'remounts empty' : 'rolls back empty'} before Send without another insertion`, async t => {
    const app = content(t, { single: true, preserveExistingDraft: true });
    assert.equal((await app.send()).ok, true);
    if (remount) app.replaceComposer();
    else app.clearComposer();
    await app.advance(15000);
    assert.deepEqual(app.counts(), { clicks: 0, enters: 0, injections: 1 });
    assert.equal(app.draft(), '');
    assert.match(app.done()[0]?.payload, /error.input_injection_failed|error.send_unconfirmed/);
  });
}

test('cleared single-activation composer alone cannot confirm provider acceptance', async t => {
  const app = content(t, { single: true, clearOnClick: true });
  await app.send(); await app.advance(15000);
  assert.deepEqual(app.counts(), { clicks: 1, enters: 0, injections: 1 });
  assert.match(app.done()[0]?.payload, /error.send_unconfirmed/);
});

test('single activation accepts a new response without repeating the send', async t => {
  const app = content(t, { single: true });
  await app.send(); await app.advance(5000);
  app.answer('current response');
  await app.advance(15000);
  assert.deepEqual(app.counts(), { clicks: 1, enters: 0, injections: 1 });
  assert.equal(app.done()[0]?.payload, 'current response');
});

test('Gemini acknowledges reservation before a background editor settles and still sends only once', async t => {
  const app = content(t, { useGeminiAdapter: true, deferFirstInjection: true });
  t.after(() => app.releaseInjection());
  let acknowledgement: any;
  const delivery = app.send().then(value => { acknowledgement = value; });
  await app.flush();
  assert.equal(acknowledgement?.ok, true);
  assert.deepEqual(app.counts(), { clicks: 0, enters: 0, injections: 1 });
  app.releaseInjection();
  await app.flush();
  app.accepted(); app.answer('Gemini background answer');
  await app.advance(35000);
  await delivery;
  assert.deepEqual(app.counts(), { clicks: 1, enters: 0, injections: 1 });
  assert.equal(app.done()[0]?.payload, 'Gemini background answer');
});

test('a transient positive generation signal stays accepted through a quiet confirmation deadline', async t => {
  const app = content(t, { single: true });
  await app.send(); await app.advance(800);
  app.thinking(true);
  await app.advance(3000);
  app.thinking(false);
  await app.advance(10000);
  assert.equal(app.done().length, 0);
  app.accepted(); app.answer('late final answer');
  await app.advance(3000);
  assert.equal(app.done()[0]?.payload, 'late final answer');
  assert.deepEqual(app.counts(), { clicks: 1, enters: 0, injections: 1 });
});

test('early Gemini admission does not acknowledge a duplicate busy request or send after cancellation', async t => {
  const app = content(t, { useGeminiAdapter: true, deferFirstInjection: true });
  t.after(() => app.releaseInjection());
  assert.equal((await app.send()).ok, true);
  assert.equal((await app.send()).ok, false);
  await app.stop();
  app.releaseInjection();
  await app.advance(35000);
  assert.deepEqual(app.counts(), { clicks: 0, enters: 0, injections: 1 });
  assert.equal(app.done().length, 0);
});

test('an editor failure after early Gemini admission is still delivered as a scoped failure', async t => {
  const app = content(t, { useGeminiAdapter: true, injectMismatch: true });
  assert.equal((await app.send()).ok, true);
  await app.advance(35000);
  assert.deepEqual(app.counts(), { clicks: 0, enters: 0, injections: 1 });
  assert.equal(app.done().length, 1);
  assert.equal(app.done()[0]?.requestId, 'request');
  assert.match(app.done()[0]?.payload, /error.input_injection_failed/);
});

test('a configured composer reader rejects changed provider text before any Send activation', async t => {
  const app = content(t, {
    single: true,
    readInputText: (editor) => editor.value ? 'provider changed the prompt' : '',
  });
  const acknowledgement = await app.send();
  assert.equal(acknowledgement.ok, false);
  await app.advance(15000);
  assert.deepEqual(app.counts(), { clicks: 0, enters: 0, injections: 1 });
  assert.match(app.done()[0]?.payload, /error.input_injection_failed/);
  assert.equal(acknowledgement.failureAlreadyReported, true);
});

test('single activation refuses an already-generating provider before touching its composer', async t => {
  const app = content(t, { single: true, initialThinking: true });
  const acknowledgement = await app.send();
  assert.equal(acknowledgement.ok, false);
  assert.match(acknowledgement.error, /error.response_in_progress/);
  await app.advance(15000);
  assert.deepEqual(app.counts(), { clicks: 0, enters: 0, injections: 0 });
  assert.equal(app.done().length, 0);
});

test('single activation refuses a provider that starts generating before the scheduled Send', async t => {
  const app = content(t, { single: true });
  await app.send();
  app.thinking(true);
  await app.advance(15000);
  assert.deepEqual(app.counts(), { clicks: 0, enters: 0, injections: 1 });
  assert.match(app.done()[0]?.payload, /error.response_in_progress/);
});

test('cancelling a single-mode request that never dispatched cannot stop the old provider stream', async t => {
  const app = content(t, { single: true });
  await app.send();
  app.thinking(true); app.showStop();
  await app.advance(800);
  assert.equal(app.counts().clicks, 0);
  assert.match(app.done()[0]?.payload, /error.response_in_progress/);
  assert.equal((await app.stop()).ok, true);
  assert.equal(app.stopClicks(), 0);
});

test('a cancelled dispatched single-mode request stops its own stream when Stop appears late', async t => {
  const app = content(t, { single: true });
  await app.send(); await app.advance(800);
  assert.equal((await app.stop()).ok, true);
  app.showStop(); await app.advance(500);
  assert.equal(app.stopClicks(), 1);
  app.answer('late cancelled response'); await app.advance(15000);
  assert.equal(app.done().length, 0);
  assert.equal(app.chunks().length, 0);
});

for (const nextId of ['new-request', 'request']) {
  test(`cancelled single-mode cleanup cannot stop a newer generation with request id ${nextId}`, async t => {
    const app = content(t, { single: true });
    await app.send(); await app.advance(800); await app.stop();
    await app.send(nextId, 'new prompt');
    app.showStop(); await app.advance(500);
    assert.equal(app.stopClicks(), 0);
    assert.equal(app.draft(), 'new prompt');
  });
}

test('single-mode late Stop cleanup is bounded while an exact later scoped Stop remains available', async t => {
  const app = content(t, { single: true });
  await app.send(); await app.advance(800); await app.stop();
  await app.advance(11000);
  app.showStop(); await app.advance(500);
  assert.equal(app.stopClicks(), 0);
  assert.equal((await app.stop()).ok, true);
  assert.equal(app.stopClicks(), 1);
});

test('single activation excludes orphan user and response evidence that arrives before its Send', async t => {
  const app = content(t, { single: true });
  await app.send();
  app.accepted(); app.answer('orphan before Send');
  await app.advance(700);
  assert.equal(app.done().length, 0);
  assert.equal(app.chunks().length, 0);
  assert.equal(app.counts().clicks, 0);
  await app.advance(15000);
  assert.deepEqual(app.counts(), { clicks: 1, enters: 0, injections: 1 });
  assert.equal(app.done().length, 1);
  assert.match(app.done()[0]?.payload, /error.send_unconfirmed/);
  assert.equal(app.chunks().length, 0);
});

test('an orphan response during awaited single-mode insertion cannot finish or replace the dispatched response', async t => {
  const app = content(t, { single: true, deferFirstInjection: true });
  const sending = app.send(); await app.flush();
  app.answer('orphan during injection');
  await app.advance(5000);
  assert.equal(app.done().length, 0);
  assert.equal(app.chunks().length, 0);
  app.releaseInjection();
  assert.equal((await sending).ok, true);
  await app.advance(0);
  assert.equal(app.counts().clicks, 1);
  app.answer('response after actual Send');
  await app.advance(15000);
  assert.equal(app.done().length, 1);
  assert.equal(app.done()[0]?.payload, 'response after actual Send');
  assert.equal(app.chunks().some((message) => message.payload === 'orphan during injection'), false);
});

test('ChatGPT delivers only C when history shrinks from A and B to A after Send', async t => {
  const app = content(t, { useChatGptAdapter: true });
  app.answer('A'); app.answer('B');
  await app.send(); await app.advance(800);
  app.unmountLastAnswer();
  await app.advance(3500);
  assert.deepEqual(app.chunks(), []);
  assert.deepEqual(app.done(), []);
  app.answer('B'); app.answer('C');
  await app.advance(3500);
  assert.deepEqual(app.chunks().map(message => message.payload), ['C']);
  assert.deepEqual(app.done().map(message => message.payload), ['C']);
});

test('ChatGPT delivers C after the new prompt when both earlier answers unmount', async t => {
  const app = content(t, { useChatGptAdapter: true });
  app.accepted('first'); app.answer('A');
  app.accepted('second'); app.answer('B');
  await app.send(); await app.advance(800);
  app.accepted();
  app.unmountLastAnswer(); app.unmountLastAnswer();
  app.answer('C');
  await app.advance(3500);
  assert.deepEqual(app.chunks().map(message => message.payload), ['C']);
  assert.deepEqual(app.done().map(message => message.payload), ['C']);
});

test('ChatGPT ignores a shorter history ending before the new prompt', async t => {
  const app = content(t, { useChatGptAdapter: true });
  app.answer('A'); app.answer('B');
  await app.send(); await app.advance(800);
  app.unmountLastAnswer(); app.accepted();
  await app.advance(3500);
  assert.deepEqual(app.chunks(), []);
  assert.deepEqual(app.done(), []);
});

test('a shorter history cannot supply an answer without user message tracking', async t => {
  const app = content(t, { single: true, trackUserMessages: false });
  app.answer('A'); app.answer('B');
  await app.send(); await app.advance(800);
  app.accepted();
  app.unmountLastAnswer(); app.unmountLastAnswer();
  app.answer('C');
  await app.advance(3500);
  assert.deepEqual(app.chunks(), []);
  assert.deepEqual(app.done(), []);
});

test('a same-count replacement must follow the new matching user turn', async t => {
  const app = content(t, { useChatGptAdapter: true });
  app.answer('old answer');
  await app.send(); await app.advance(800);
  app.unmountLastAnswer(); app.answer('old answer with restored formatting');
  assert.deepEqual(app.chunks(), []);
  app.accepted();
  await app.advance(3500);
  assert.deepEqual(app.chunks(), []);
  assert.deepEqual(app.done(), []);
  app.unmountLastAnswer(); app.answer('current answer');
  await app.advance(3500);
  assert.deepEqual(app.done().map(message => message.payload), ['current answer']);
});

test('remounting a previous copy of the ChatGPT prompt cannot confirm a changed historical answer', async t => {
  const app = content(t, { useChatGptAdapter: true });
  app.accepted(); app.answer('old answer');
  await app.send(); await app.advance(800);
  app.remountUser({ textContent: 'prompt', isConnected: true, compareDocumentPosition: () => 4 });
  app.unmountLastAnswer(); app.answer('old answer with restored formatting');
  await app.advance(3500);
  assert.deepEqual(app.chunks(), []);
  assert.deepEqual(app.done(), []);
});

test('semantic single-mode tracking ignores a remount of the same old response after Send', async t => {
  const app = content(t, { single: true });
  app.answer('old response');
  await app.send(); await app.advance(800);
  app.remountAnswers();
  await app.advance(15000);
  assert.deepEqual(app.counts(), { clicks: 1, enters: 0, injections: 1 });
  assert.equal(app.chunks().length, 0);
  assert.match(app.done()[0]?.payload, /error.send_unconfirmed/);
});

test('a new generation signal after single activation confirms acceptance without replay', async t => {
  const app = content(t, { single: true });
  await app.send(); await app.advance(800);
  app.thinking(true);
  await app.advance(15000);
  assert.deepEqual(app.counts(), { clicks: 1, enters: 0, injections: 1 });
  assert.equal(app.done().length, 0);
});

for (const options of [{ disabled: true }, { sendAvailable: false }]) {
  test(`single activation does not fall back to Enter for ${options.disabled ? 'disabled' : 'missing'} Send`, async t => {
    const app = content(t, { single: true, ...options });
    await app.send(); await app.advance(15000);
    assert.deepEqual(app.counts(), { clicks: 0, enters: 0, injections: 1 });
    assert.match(app.done()[0]?.payload, options.disabled ? /error.send_action_disabled/ : /error.send_action_unavailable/);
  });
}

test('injection guard captures the request generation across an awaited cancellation and reused id', async t => {
  const app = content(t, { single: true, deferFirstInjection: true });
  const old = app.send('same-id', 'old prompt'); await app.flush();
  assert.equal(app.injectionIsActive(0), true);
  await app.stop('same-id');
  await app.send('same-id', 'new prompt');
  assert.equal(app.injectionIsActive(0), false);
  assert.equal(app.injectionIsActive(1), true);
  app.releaseInjection(); await app.flush();
  assert.equal((await old).ok, false);
  assert.equal(app.done().length, 0);
  assert.equal(app.draft(), 'new prompt');
});

test('a cancelled injection cannot read or reclassify a newer pending submission with the same id', async t => {
  let reads = 0;
  const app = content(t, {
    single: true, preserveExistingDraft: true, deferFirstInjection: true,
    readInputText: editor => { reads++; return editor.value; },
  });
  const old = app.send('same-id', 'old prompt'); await app.flush();
  assert.equal((await app.stop('same-id')).ok, true);
  app.clearComposer();
  assert.equal((await app.send('same-id', 'new prompt')).ok, true);
  await app.advance(800);
  assert.equal((await app.queryRequest('same-id')).state, 'submission_pending');
  const readsBeforeRelease = reads;
  app.releaseInjection();
  assert.equal((await old).ok, false);
  const current = await app.queryRequest('same-id');
  assert.equal(current.state, 'submission_pending');
  assert.equal(current.submission, 'uncertain');
  assert.equal(reads, readsBeforeRelease);
  assert.equal(app.draft(), 'new prompt');
  assert.deepEqual(app.counts(), { clicks: 1, enters: 0, injections: 2 });
  assert.deepEqual(app.done(), []);
});

test('the Grok adapter waits for a genuine reply instead of emitting its submitted prompt Markdown', async t => {
  const app = content(t, { useGrokAdapter: true, grokPromptMarkdown: true });
  await app.send('grok', 'A long prompt with workflow instructions and response language policy');
  await app.advance(800);
  app.accepted('A long prompt with workflow instructions and response language policy');
  await app.advance(3000);
  assert.equal(app.done().length, 0);
  assert.equal(app.chunks().length, 0);
  app.answer('A short genuine Grok answer');
  await app.advance(15000);
  assert.equal(app.done()[0]?.payload, 'A short genuine Grok answer');
  assert.deepEqual(app.counts(), { clicks: 1, enters: 0, injections: 1 });
});

test('Grok reacquires a remounted accepted user turn after its ordered list becomes rendered Markdown', async t => {
  const app = content(t, { useGrokAdapter: true });
  const prompt = 'Tasks:\n1. Check input\n2. Check overflow';
  await app.send('grok', prompt); await app.advance(800);
  app.accepted(prompt);
  const textNode = (textContent: string) => ({ nodeType: 3, textContent });
  const node = (tagName: string, childNodes: any[]) => ({ nodeType: 1, tagName, childNodes, getAttribute: () => null });
  const rendered = Object.assign(node('DIV', [
    node('P', [textNode('Tasks:')]), node('OL', [
      node('LI', [textNode('Check input')]), node('LI', [textNode('Check overflow')]),
    ]),
  ]), { isConnected: true, innerText: 'Tasks:\nCheck input\nCheck overflow', compareDocumentPosition: () => 4 });
  app.remountUser(rendered);
  app.answer('Genuine test report');
  await app.advance(15000);
  assert.equal(app.done()[0]?.payload, 'Genuine test report');
  assert.deepEqual(app.counts(), { clicks: 1, enters: 0, injections: 1 });
});

test('Grok leaves a private live draft untouched when the textarea default matches the prompt', async t => {
  const app = content(t, { useGrokAdapter: true, draft: 'private draft', defaultValue: 'prompt' });
  await app.send();
  await app.advance(15000);
  assert.deepEqual(app.counts(), { clicks: 0, enters: 0, injections: 0 });
  assert.equal(app.draft(), 'private draft');
  assert.match(app.done()[0]?.payload, /error.existing_draft/);
});

test('Grok preserves a different existing draft without activating submission', async t => {
  const app = content(t, { draft: 'my unfinished draft' });
  assert.equal((await app.send()).ok, false);
  await app.advance(15000);
  assert.equal(app.draft(), 'my unfinished draft');
  assert.deepEqual(app.counts(), { clicks: 0, enters: 0, injections: 0 });
  assert.match(app.done()[0]?.payload, /error.existing_draft/);
});

test('Grok preserves significant whitespace in a different existing draft', async t => {
  const app = content(t, { draft: 'Use "a b"' });
  assert.equal((await app.send('request', 'Use "ab"')).ok, false);
  await app.advance(15000);
  assert.equal(app.draft(), 'Use "a b"');
  assert.deepEqual(app.counts(), { clicks: 0, enters: 0, injections: 0 });
  assert.match(app.done()[0]?.payload, /error.existing_draft/);
});

test('Grok attempts one activation and reports uncertainty while preserving its draft', async t => {
  const app = content(t);
  assert.equal((await app.send()).ok, true);
  await app.advance(15000);
  assert.deepEqual(app.counts(), { clicks: 1, enters: 0, injections: 1 });
  assert.equal(app.draft(), 'prompt');
  assert.equal(app.done().length, 1);
  assert.match(app.done()[0].payload, /error.send_unconfirmed/);
});

test('the actual Grok adapter opts into confirmed single-activation submission', async t => {
  const app = content(t, { useGrokAdapter: true });
  await app.send(); await app.advance(15000);
  assert.deepEqual(app.counts(), { clicks: 1, enters: 0, injections: 1 });
  assert.match(app.done()[0]?.payload, /error.send_unconfirmed/);
});

test('clearing the same Grok composer cannot confirm acceptance', async t => {
  const app = content(t, { clearOnClick: true });
  await app.send();
  await app.advance(15000);
  assert.deepEqual(app.counts(), { clicks: 1, enters: 0, injections: 1 });
  assert.match(app.done()[0]?.payload, /error.send_unconfirmed/);
});

test('an empty replacement after Grok activation is not reinjected or replayed', async t => {
  const app = content(t);
  await app.send(); await app.advance(800);
  app.replaceComposer();
  await app.advance(15000);
  assert.deepEqual(app.counts(), { clicks: 1, enters: 0, injections: 1 });
  assert.equal(app.draft(), '');
  assert.match(app.done()[0]?.payload, /error.send_unconfirmed/);
});

test('Grok accepts a late matching user turn without replaying submission', async t => {
  const app = content(t);
  await app.send(); await app.advance(5000);
  app.accepted(); app.answer('complete answer');
  await app.advance(15000);
  assert.deepEqual(app.counts(), { clicks: 1, enters: 0, injections: 1 });
  assert.equal(app.done().length, 1);
  assert.equal(app.done()[0].payload, 'complete answer');
});

for (const state of ['disabled', 'unavailable'] as const) {
  test(`Grok ${state} send control does not fall through to Enter`, async t => {
    const app = content(t, { disabled: state === 'disabled', sendAvailable: state !== 'unavailable' });
    await app.send(); await app.advance(15000);
    assert.deepEqual(app.counts(), { clicks: 0, enters: 0, injections: 1 });
    assert.equal(app.draft(), 'prompt');
    assert.match(app.done()[0]?.payload, new RegExp(`error.send_action_${state}`));
  });
}

test('scoped cancellation during initial lookup prevents later injection and completion', async t => {
  const app = content(t, { inputAvailable: false });
  const pending = app.send(); await app.flush();
  assert.equal((await app.stop()).ok, true);
  app.inputReady(); await app.advance(15000);
  assert.equal((await pending).ok, false);
  assert.deepEqual(app.counts(), { clicks: 0, enters: 0, injections: 0 });
  assert.equal(app.done().length, 0);
});

for (const newId of ['new', 'old']) {
  test(`an obsolete injection cannot settle a newer generation with request ID ${newId}`, async t => {
    const app = content(t, { strict: false, deferFirstInjection: true });
    const old = app.send('old', 'old prompt'); await app.flush();
    assert.equal((await app.stop('old')).ok, true);
    assert.equal((await app.send(newId, 'new prompt')).ok, true);
    app.releaseInjection(); await app.flush();
    assert.equal((await old).ok, false);
    assert.equal(app.done().length, 0);
    assert.equal((await app.stop(newId)).ok, true);
  });
}

test('concurrent SEND rejects the second request before injection', async t => {
  const app = content(t, { strict: false });
  const [first, second] = await Promise.all([app.send('first'), app.send('second', 'other prompt')]);
  assert.equal(first.ok, true);
  assert.equal(second.ok, false);
  assert.match(second.error, /error.response_in_progress/);
  assert.equal(app.counts().injections, 1);
  assert.equal(app.done().length, 0);
});

test('cancelled Grok submission can stop a stream that starts after cancellation', async t => {
  const app = content(t);
  await app.send(); await app.advance(800);
  assert.equal((await app.stop()).ok, true);
  app.showStop();
  assert.equal((await app.stop()).ok, true);
  assert.equal(app.stopClicks(), 1);
  app.accepted(); app.answer('late cancelled response');
  await app.advance(15000);
  assert.equal(app.done().length, 0);
});

test('cancelled Grok submission performs bounded cleanup when its Stop control appears late', async t => {
  const app = content(t);
  await app.send(); await app.advance(800); await app.stop();
  app.showStop(); await app.advance(500);
  assert.equal(app.stopClicks(), 1);
  assert.equal(app.done().length, 0);
});

for (const newId of ['new', 'request']) {
  test(`cancelled Grok cleanup cannot stop a newer generation with request ID ${newId}`, async t => {
    const app = content(t);
    await app.send(); await app.advance(800); await app.stop();
    await app.send(newId); await app.advance(800);
    app.showStop(); await app.advance(500);
    assert.equal(app.stopClicks(), 0);
    assert.equal((await app.stop(newId)).ok, true);
    assert.equal(app.stopClicks(), 1);
  });
}

test('cancelled Grok cleanup stops polling at its bound while retaining exact scoped Stop', async t => {
  const app = content(t);
  await app.send(); await app.advance(800); await app.stop();
  await app.advance(15000);
  app.showStop(); await app.advance(1000);
  assert.equal(app.stopClicks(), 0);
  assert.equal((await app.stop()).ok, true);
  assert.equal(app.stopClicks(), 1);
});

test('unconfirmed Grok failure retains an exact scoped Stop for an orphan stream', async t => {
  const app = content(t);
  await app.send(); await app.advance(15000);
  assert.match(app.done()[0]?.payload, /error.send_unconfirmed/);
  app.showStop();
  assert.equal((await app.stop()).ok, true);
  assert.equal(app.stopClicks(), 1);
});

test('settled input failure retains its structured reason for worker restart', async t => {
  const app = content(t, { single: true, preserveExistingDraft: true, draft: 'user draft' });
  await app.send();
  const snapshot = await app.queryRequest();
  assert.equal(snapshot.state, 'recoverable_failure');
  assert.equal(snapshot.submission, 'not_submitted');
  assert.equal(snapshot.response, app.done()[0].payload);
  assert.match(snapshot.response, /error.existing_draft/);
});

test('an explicit login gate rejects Send before touching the editor', async t => {
  const app = content(t, { loggedOut: true });
  const ack = await app.send();
  assert.equal(ack.ok, false);
  assert.match(ack.error, /error.not_ready/);
  await app.advance(30000);
  assert.deepEqual(app.counts(), { clicks: 0, enters: 0, injections: 0 });
});

test('login gate after activation ends the request as authentication without resending', async t => {
  const app = content(t);
  await app.send();
  await app.advance(800);
  app.showLoginGate();
  await app.advance(30000);
  assert.equal(app.done().length, 1);
  assert.match(app.done()[0].payload, /error.not_ready/);
  assert.deepEqual(app.counts(), { clicks: 1, enters: 0, injections: 1 });
  assert.equal((await app.queryRequest()).submission, 'uncertain');
});

test('a partially applied native edit becomes an existing draft without a second send', async t => {
  const app = content(t, { strict: true, injectMismatch: true });
  const delivery = await app.send('request', 'full requested text');
  assert.equal(delivery.ok, false);
  assert.deepEqual(app.counts(), { clicks: 0, enters: 0, injections: 1 });
  assert.equal(app.draft(), 'partial insertion');
  assert.match(app.done()[0]?.payload, /error.existing_draft/);
  await app.advance(20000);
  assert.deepEqual(app.counts(), { clicks: 0, enters: 0, injections: 1 });
});

function contentAt(t: TestContext, href: string) {
  const contexts = t.mock.method(vm, 'createContext');
  const app = content(t, { single: true });
  const page = contexts.mock.calls[0].result!;
  contexts.mock.restore();
  const location = { href };
  page.location = page.window.location = location;
  return { app, location };
}

test('the completed request keeps its own URL after switching chats in the same page', async t => {
  const { app, location } = contentAt(t, 'https://grok.com/');
  await app.send();
  await app.advance(800);
  app.accepted();
  const thread = 'https://grok.com/c/original';
  location.href = thread;
  app.answer('original answer');
  await app.advance(15000);
  assert.equal(app.done()[0]?.payload, 'original answer');

  location.href = 'https://grok.com/c/unrelated';
  const snapshot = await app.queryRequest();
  assert.equal(snapshot.state, 'response_complete');
  assert.equal(snapshot.response, 'original answer');
  assert.equal(snapshot.url, thread);
  assert.equal((await app.queryRequest('other')).url, undefined);
});

test('a live request reports its current URL and a failed request supplies no link', async t => {
  const { app, location } = contentAt(t, 'https://grok.com/c/active');
  await app.send();
  await app.advance(800);
  const live = await app.queryRequest();
  assert.equal(live.state, 'submission_pending');
  assert.equal(live.url, location.href);
  await app.advance(15000);
  const failed = await app.queryRequest();
  assert.equal(failed.state, 'uncertain_submission');
  assert.equal(failed.url, undefined);
});
