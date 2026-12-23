import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import test, { type TestContext } from 'node:test';
import ts from 'typescript-legacy';

type Provider = 'chatgpt' | 'gemini' | 'grok' | 'meta';
type Attributes = Record<string, string>;
const compiled = new Map<string, string>();

// Node's mock timers before 22.20 and 24.8, including 22.18.0, the version CI
// uses, re-arm an interval that clears itself inside its own callback, which
// browsers never do. Pages clear their response polling and done-check
// intervals that way, so the clock they get drops the callbacks of cleared
// intervals. On those versions such an interval stays queued and fires as a
// no-op, which is harmless for the positive delays pages use.
function pageClock() {
  // Capture the mocked timers, as a page does when it loads.
  const timers = { setTimeout, clearTimeout, setInterval, clearInterval };
  const cleared = new WeakSet<object>();
  const forget = (timer: unknown) => {
    if (timer && typeof timer === 'object') cleared.add(timer);
  };
  return {
    Date,
    setTimeout: timers.setTimeout,
    clearTimeout(timer?: Parameters<typeof clearTimeout>[0]) {
      forget(timer);
      timers.clearTimeout(timer);
    },
    setInterval(callback: (...args: any[]) => void, delay?: number, ...args: any[]) {
      const timer = timers.setInterval(() => {
        if (!cleared.has(timer)) callback(...args);
      }, delay);
      return timer;
    },
    clearInterval(timer?: Parameters<typeof clearInterval>[0]) {
      forget(timer);
      timers.clearInterval(timer);
    },
  };
}

test('a page interval that clears itself in its own callback stops, as in a browser', t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const clock = pageClock();
  let runs = 0;
  const timer = clock.setInterval(() => {
    runs += 1;
    clock.clearInterval(timer);
  }, 1000);
  t.mock.timers.tick(5000);
  assert.equal(runs, 1);
});

// Use the whole-script loader from chatgptStatusReporting, caching only the
// compiled JS across tests. Each page gets its own modules, DOM and listeners.
function loadAdapter(file: string, context: vm.Context) {
  const cache = new Map<string, unknown>();
  function load(file: string): unknown {
    if (cache.has(file)) return cache.get(file);
    const module = { exports: {} };
    cache.set(file, module.exports);
    const code = compiled.get(file) ?? ts.transpileModule(readFileSync(file, 'utf8'), {
      fileName: file,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    compiled.set(file, code);
    vm.runInContext(`(function(require, module, exports) {${code}\n})`, context, { filename: file })(
      (relative: string) => load(path.resolve(path.dirname(file), `${relative}.ts`)), module, module.exports,
    );
    return module.exports;
  }
  load(file);
}

function page(t: TestContext, provider: Provider, script = fileURLToPath(new URL(`../src/content/${provider}.ts`, import.meta.url))) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 10_000 });
  const clock = pageClock();
  const messages: any[] = [];
  let listener: Function;
  let mutate: () => void;
  let selected: Element | null = null;

  class Element {
    nodeType = 1;
    tagName: string;
    attrs: Attributes;
    textContent = '';
    visible = true;
    opacity = '1';
    disabled = false;
    clicks = 0;
    events: Event[] = [];
    edits: string[] = [];
    parentElement: Element | null = null;
    children: Element[] = [];
    constructor(tag = 'div', attrs: Attributes = {}, text = '') {
      this.tagName = tag.toUpperCase();
      this.attrs = attrs;
      this.textContent = text;
    }
    get id() { return this.attrs.id ?? ''; }
    get isContentEditable() { return this.attrs.contenteditable === 'true'; }
    get isConnected() { return body.contains(this); }
    getAttribute(name: string) { return this.attrs[name] ?? null; }
    hasAttribute(name: string) { return name in this.attrs; }
    getClientRects() { return this.visible ? [{}] : []; }
    focus() { document.activeElement = this; }
    click() { this.clicks++; }
    dispatchEvent(event: Event) { this.events.push(event); return true; }
    insertText(text: string) { this.textContent = text; }
    append<T extends Element>(child: T): T {
      child.parentElement = this;
      this.children.push(child);
      return child;
    }
    add(tag = 'div', attrs: Attributes = {}, text = '') { return this.append(new Element(tag, attrs, text)); }
    contains(other: Element): boolean { return this === other || this.children.some(child => child.contains(other)); }
    compareDocumentPosition(other: Element) {
      const nodes = body.querySelectorAll('*');
      return this.contains(other) ? 4 | 16 : nodes.indexOf(other) > nodes.indexOf(this) ? 4 : 2;
    }
    // Only the selectors used by the fixtures. Query lists preserve DOM order
    // and return each node once, including when both a turn and its body match.
    matches(selectors: string): boolean {
      return selectors.split(', ').some(selector => {
        if (selector === '*') return true;
        if (selector === '#prompt-textarea') return this.id === 'prompt-textarea';
        if (selector === 'rich-textarea .ql-editor[contenteditable="true"]') {
          return this.isContentEditable && this.attrs.class === 'ql-editor' && this.closest('rich-textarea');
        }
        if (selector === '.ProseMirror[contenteditable="true"]') {
          return this.isContentEditable && this.attrs.class === 'ProseMirror';
        }
        if (selector === '[data-testid^="conversation-turn-"]') return this.attrs['data-testid']?.startsWith('conversation-turn-');
        if (selector === '[data-testid="assistant-message"][data-streaming-state]') {
          return this.attrs['data-testid'] === 'assistant-message' && this.hasAttribute('data-streaming-state');
        }
        const tag = this.tagName.toLowerCase();
        if (selector === tag) return true;
        const suffix = selector.startsWith(tag) ? selector.slice(tag.length) : selector;
        if (suffix.startsWith('.')) return suffix.slice(1) === this.attrs.class;
        const attr = suffix.match(/^\[([\w-]+)(?:="([^"]*)")?\]$/);
        return attr && this.hasAttribute(attr[1]) && (attr[2] === undefined || this.attrs[attr[1]] === attr[2]);
      });
    }
    closest(selector: string): Element | null {
      return this.matches(selector) ? this : this.parentElement?.closest(selector) ?? null;
    }
    querySelectorAll(selector: string): Element[] {
      return this.children.flatMap(child => [
        ...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector),
      ]);
    }
    querySelector(selector: string) { return this.querySelectorAll(selector)[0] ?? null; }
  }
  class Textarea extends Element {
    private nativeValue = '';
    constructor(attrs: Attributes) { super('textarea', attrs); }
    get value() { return this.nativeValue; }
    set value(text: string) { this.nativeValue = text; }
  }
  const body = new Element('body');
  const selection = {
    removeAllRanges() { selected = null; },
    addRange(range: { commonAncestorContainer: Element }) { selected = range.commonAncestorContainer; },
    get rangeCount() { return selected ? 1 : 0; },
    getRangeAt() { return { commonAncestorContainer: selected }; },
  };
  const window = {
    ...clock, HTMLTextAreaElement: Textarea, HTMLInputElement: class extends Element {},
    getComputedStyle: (node: Element) => ({ display: node.visible ? 'block' : 'none', visibility: 'visible', opacity: node.opacity }),
    getSelection: () => selection,
  };
  const document = {
    body,
    activeElement: null as Element | null,
    querySelectorAll: (selector: string) => body.querySelectorAll(selector),
    createRange: () => ({
      commonAncestorContainer: null as Element | null,
      selectNodeContents(node: Element) { this.commonAncestorContainer = node; },
    }),
    execCommand(command: string, _showUi: boolean, text: string) {
      if (command !== 'insertText' || !selected) return false;
      selected.edits.push(text);
      selected.insertText(text);
      return true;
    },
  };
  loadAdapter(script, vm.createContext({
    ...window, window, document, HTMLElement: Element,
    InputEvent: class extends Event {
      constructor(type: string, options: InputEventInit) { super(type, options); Object.assign(this, { data: options.data }); }
    },
    KeyboardEvent: Event,
    MutationObserver: class {
      constructor(callback: () => void) { mutate = callback; }
      observe() {}
      disconnect() {}
    },
    chrome: { runtime: {
      id: 'test', sendMessage: async (message: any) => { messages.push(message); },
      onMessage: { addListener(callback: Function) { listener = callback; }, removeListener() {} },
    } },
  }));
  const scope = { provider, requestId: 'request', workflowId: 'workflow' };
  const command = (action: string, payload?: unknown) => new Promise<any>(resolve =>
    listener({ action, ...scope, payload }, {}, resolve));
  const reports = (action: string) => messages.filter(message => message.action === action && message.provider === provider);
  // Drain promise continuations between browser tasks, including the separate
  // focus and readback tasks of a controlled editor.
  const flush = () => new Promise<void>(resolve => setImmediate(resolve));
  async function advance(ms: number) {
    await flush();
    t.mock.timers.tick(ms);
    await flush();
  }
  return {
    body, Textarea, advance,
    change: () => mutate(),
    status: () => reports('STATUS_REPORT').at(-1)?.payload.loggedIn,
    states: () => reports('PROVIDER_REQUEST_STATE'),
    state: () => command('QUERY_PROVIDER_REQUEST_STATE'),
    done: () => reports('RESPONSE_DONE').map(message => message.payload),
    chunks: () => reports('RESPONSE_CHUNK').map(message => message.payload),
    stop: () => command('STOP_GENERATION'),
    send: (text = 'prompt') => command('SEND_MESSAGE', { text }),
    async start(text = 'prompt') {
      const ack = command('SEND_MESSAGE', { text });
      await advance(0);
      await advance(0);
      await advance(1000);
      assert.equal((await ack).ok, true);
    },
  };
}

test('Grok reports Ready from a generation control alone but a visible sign-up wall blocks sending', async t => {
  const app = page(t, 'grok');
  app.body.add('button', { 'aria-label': 'Stop' }); // unrelated media player
  const stop = app.body.add('button', { 'data-testid': 'chat-stop-button' });
  stop.visible = false;
  app.change();
  assert.equal(app.status(), null);
  stop.visible = true;
  app.change();
  assert.equal(app.status(), true);
  const wall = app.body.add('div', { 'data-testid': 'anon-paywall-sign-up-card' });
  const editor = app.body.append(new app.Textarea({ 'aria-label': 'Ask Grok anything' }));
  app.change();
  assert.equal(app.status(), false);
  assert.match((await app.send()).error, /error.not_ready/);
  assert.equal(editor.value, '');
  stop.visible = false;
  wall.opacity = '0';
  app.change();
  assert.equal(app.status(), true);
});

test('Grok does not confirm a cleared textarea, a different user turn or an orphan answer', async t => {
  const app = page(t, 'grok');
  const unrelated = app.body.add('button', { 'aria-label': 'Submit' });
  const composer = app.body.add('div', { 'data-testid': 'chat-input' });
  const editor = composer.append(new app.Textarea({ 'aria-label': 'Ask Grok anything' }));
  const send = composer.add('button', { 'aria-label': 'Submit' });
  const prompt = 'Print "a  b"';
  await app.start(prompt);
  assert.equal(editor.value, prompt);
  assert.deepEqual(editor.events.map(event => [event.type, event.bubbles]), [['input', true]]);
  assert.equal(unrelated.clicks, 0);
  editor.value = '';
  app.body.add('div', { 'data-testid': 'user-message' }, 'Print "a b"');
  app.body.add('div', { 'data-testid': 'assistant-message' }, 'stale answer');
  app.change();
  await app.advance(15_000);
  assert.equal(send.clicks, 1);
  assert.equal((await app.state()).submission, 'uncertain');
  assert.match(app.done()[0], /error.send_unconfirmed/);
  assert.deepEqual(app.chunks(), []);
});

test('Grok waits through nested streaming and thinking on the answer after the matching user message', async t => {
  const app = page(t, 'grok');
  const editor = app.body.add('div', { class: 'ProseMirror', contenteditable: 'true' });
  const send = app.body.add('button', { 'data-testid': 'chat-submit' });
  await app.start();
  assert.deepEqual(editor.edits, ['prompt']);
  app.body.add('div', { 'data-testid': 'assistant-message' }, 'late reply to the previous request');
  app.body.add('div', { 'data-testid': 'user-message' }, 'prompt');
  app.change();
  assert.equal((await app.state()).submission, 'submitted');
  assert.deepEqual(app.chunks(), []);

  const turn = app.body.add('div', { 'data-testid': 'assistant-message' });
  const answer = turn.add('div', { class: 'response-content-markdown', 'data-is-streaming': 'true' }, 'partial');
  app.change();
  await app.advance(15_000);
  assert.deepEqual(app.done(), []);
  answer.attrs['data-is-streaming'] = 'false';
  const thinking = turn.add('div', { class: 'thinking-container' }, 'Thinking…');
  app.change();
  await app.advance(15_000);
  assert.deepEqual(app.done(), []);
  thinking.textContent = 'Thought for 9s';
  answer.textContent = 'full reply';
  app.change();
  await app.advance(15_000);
  assert.deepEqual(app.done(), ['full reply']);
  assert.equal(send.clicks, 1);
});

test('Grok keeps a partial ProseMirror edit as a draft and never submits or repeats it', async t => {
  const app = page(t, 'grok');
  const editor = app.body.add('div', { class: 'ProseMirror', contenteditable: 'true' });
  const send = app.body.add('button', { 'data-testid': 'chat-submit' });
  editor.insertText = () => { editor.textContent = 'first'; };
  const pending = app.send('first and second');
  await app.advance(10_000);
  assert.equal((await pending).ok, false);
  assert.match(app.done()[0], /error.existing_draft/);
  assert.equal((await app.state()).submission, 'not_submitted');
  assert.equal(editor.textContent, 'first');
  assert.deepEqual(editor.edits, ['first and second']);
  assert.equal(send.clicks, 0);
});

test('cancelling Grok during editor lookup leaves an unrelated generation running', async t => {
  const app = page(t, 'grok');
  const stop = app.body.add('button', { 'data-testid': 'chat-stop' });
  app.change();
  assert.equal(app.status(), true); // Ready even while the composer is unmounted.
  const pending = app.send();
  assert.equal((await app.state()).submission, 'not_submitted');
  assert.equal((await app.stop()).ok, true);
  await app.advance(15_000);
  assert.equal((await pending).ok, false);
  assert.equal(stop.clicks, 0);
  assert.deepEqual(app.done(), []);
});

type Page = ReturnType<typeof page>;

function composer(app: Page, provider: Provider) {
  if (provider === 'chatgpt') app.body.add('button', { 'data-testid': 'accounts-profile-button' });
  const form = app.body.add('form');
  switch (provider) {
    case 'chatgpt':
      form.append(new app.Textarea({ id: 'prompt-textarea' }));
      form.add('button', { 'data-testid': 'send-button' });
      break;
    case 'gemini':
      form.add('rich-textarea').add('div', { class: 'ql-editor', contenteditable: 'true' });
      form.add('button', { class: 'send-button' });
      break;
    case 'grok':
      form.append(new app.Textarea({ 'aria-label': 'Ask Grok anything' }));
      form.add('button', { 'data-testid': 'chat-submit' });
      break;
    case 'meta':
      form.append(new app.Textarea({ 'data-testid': 'composer-input' }));
      form.add('button', { 'data-testid': 'composer-send-button' });
      break;
  }
  app.change();
  return form;
}

for (const provider of ['chatgpt', 'gemini', 'grok', 'meta'] as const) {
  test(`${provider} Stop reaches the composer and skips an unrelated Stop button`, async t => {
    const app = page(t, provider);
    const player = app.body.add('div');
    const form = composer(app, provider);
    await app.start();
    assert.equal(form.querySelector('button')?.clicks, 1);
    const unrelated = player.add('button', { 'aria-label': 'Stop' });
    const stop = form.add('button', { 'aria-label': 'Stop' });
    app.change();
    assert.equal((await app.stop()).ok, true);
    await app.advance(40_000);
    assert.equal(stop.clicks, 1);
    assert.equal(unrelated.clicks, 0);
    assert.deepEqual(app.done(), []);
  });
}

test('Grok cannot bypass a visible draft by filling a transparent textarea in the same composer', async t => {
  const app = page(t, 'grok');
  const container = app.body.add('div', { 'data-testid': 'chat-input' });
  const hidden = container.append(new app.Textarea({ 'aria-label': 'Ask Grok anything' }));
  hidden.opacity = '0'; // Still laid out during the switch to ProseMirror.
  const editor = container.add('div', { class: 'ProseMirror', contenteditable: 'true' }, 'private draft');
  const send = container.add('button', { 'data-testid': 'chat-submit' });
  app.change();
  assert.equal(app.status(), true);
  await app.send();
  await app.advance(15_000);
  assert.equal(send.clicks, 0);
  assert.equal(hidden.value, '');
  assert.equal(editor.textContent, 'private draft');
  assert.match(app.done()[0], /error.existing_draft/);
});

test('ChatGPT Stop skips a transparent copy of the generation control', async t => {
  const app = page(t, 'chatgpt');
  const form = composer(app, 'chatgpt');
  await app.start();
  const old = form.add('button', { 'data-testid': 'stop-button' });
  old.opacity = '0';
  const live = form.add('button', { 'data-testid': 'composer-stop-button' });
  app.change();
  assert.equal((await app.state()).submission, 'submitted');
  assert.equal((await app.stop()).ok, true);
  assert.equal(live.clicks, 1);
  assert.equal(old.clicks, 0);
});

test('ChatGPT inserts the full prompt only in its composer and never returns the user turn as an answer', async t => {
  const app = page(t, 'chatgpt');
  app.body.add('button', { 'aria-label': 'Open profile menu' });
  const attrs = { class: 'ProseMirror', contenteditable: 'true' };
  const other = app.body.add('div', attrs);
  const form = app.body.add('form', { 'data-chatgpt-composer': '' });
  const editor = form.add('div', attrs);
  const send = form.add('button', { 'aria-label': 'Send' });
  const prompt = 'First line\n\nKeep "two  spaces"';
  app.change();
  assert.equal(app.status(), true);
  await app.start(prompt);
  assert.deepEqual(other.edits, []);
  assert.deepEqual(editor.edits, [prompt]);
  assert.equal(editor.textContent, prompt);
  assert.equal(send.clicks, 1);
  const user = app.body.add('article', { 'data-testid': 'conversation-turn-1' }, prompt);
  user.add('div', { 'data-message-author-role': 'user' }, prompt);
  app.change();
  await app.advance(40_000);
  assert.equal((await app.state()).submission, 'submitted');
  assert.deepEqual(app.chunks(), []);
  assert.deepEqual(app.done(), []);
});

test('ChatGPT waits for the assistant copy action across a pause without Stop', async t => {
  const app = page(t, 'chatgpt');
  const form = composer(app, 'chatgpt');
  await app.start();
  const stop = form.add('button', { 'data-testid': 'stop-button' });
  const turn = app.body.add('article', { 'data-testid': 'conversation-turn-2' }, 'Thinking…');
  const reply = turn.add('div', { 'data-turn': 'assistant' }, 'first step');
  app.change();
  stop.visible = false;
  app.change();
  await app.advance(15_000);
  assert.deepEqual(app.done(), []);
  reply.textContent = 'complete reply';
  turn.add('button', { 'data-testid': 'copy-turn-action-button' });
  app.change();
  await app.advance(10_000);
  assert.deepEqual(app.done(), ['complete reply']);
});

test('ChatGPT refuses Send when generation begins while waiting for the editor', async t => {
  const app = page(t, 'chatgpt');
  const pending = app.send();
  const form = composer(app, 'chatgpt');
  form.add('button', { 'data-testid': 'stop-button' });
  await app.advance(1000);
  assert.match((await pending).error, /error.response_in_progress/);
  assert.match(app.done()[0], /error.response_in_progress/);
  assert.equal((await app.state()).submission, 'not_submitted');
  assert.equal(form.querySelector('textarea')?.events.length, 0);
  assert.equal(form.querySelector('button')?.clicks, 0);
});

test('Gemini verifies Quill paragraphs and confirms from the submitted lines despite a screen-reader heading', async t => {
  const app = page(t, 'gemini');
  const hidden = app.body.add('rich-textarea').add('div', { class: 'ql-editor', contenteditable: 'true' });
  hidden.opacity = '0';
  app.change();
  assert.equal(app.status(), null);
  const form = composer(app, 'gemini');
  assert.equal(app.status(), true);
  const editor = form.querySelector('.ql-editor')!;
  editor.insertText = text => {
    const lines = text.split('\n');
    editor.textContent = lines.join('');
    Object.assign(editor, {
      childNodes: lines.map(line => ({
        nodeType: 1, tagName: 'P',
        childNodes: [line ? { nodeType: 3, textContent: line } : { nodeType: 1, tagName: 'BR' }],
      })),
    });
  };
  const prompt = 'Keep this layout\n\nprint("a  b")';
  await app.start(prompt);
  assert.deepEqual(hidden.edits, []);
  assert.deepEqual(editor.edits, [prompt]);
  assert.equal(form.querySelector('button')?.clicks, 1);
  const turn = app.body.add('user-query', {}, 'You said: Keep this layout… ' + prompt);
  for (const line of prompt.split('\n')) turn.add('span', { class: 'query-text-line' }, line);
  app.change();
  await app.advance(40_000);
  assert.equal((await app.state()).submission, 'submitted');
  assert.deepEqual(app.done(), []);
});

test('Gemini does not send a flattened prompt when the button appears after editor rollback', async t => {
  const app = page(t, 'gemini');
  const editor = app.body.add('rich-textarea').add('div', { class: 'ql-editor', contenteditable: 'true' });
  assert.equal((await app.send('first\nsecond')).ok, true);
  await app.advance(0);
  await app.advance(0);
  assert.equal((await app.state()).state, 'prompt_inserted');
  assert.deepEqual(editor.edits, ['first\nsecond']);
  editor.textContent = 'first second';
  const send = app.body.add('button', { class: 'send-button' });
  await app.advance(2000);
  assert.equal(send.clicks, 0);
  assert.equal(editor.textContent, 'first second');
  assert.equal((await app.state()).submission, 'not_submitted');
  assert.match(app.done()[0], /error.send_unconfirmed/);
});

test('Gemini rejects a busy page before admission and waits through streaming dots and a visible Stop', async t => {
  const app = page(t, 'gemini');
  const form = composer(app, 'gemini');
  const progress = app.body.add('mat-progress-bar');
  const ack = await app.send();
  assert.equal(ack.ok, false);
  assert.match(ack.error, /error.response_in_progress/);
  assert.deepEqual(form.querySelector('.ql-editor')?.edits, []);
  progress.visible = false;
  await app.start();
  const dots = app.body.add('div', { 'data-test-id': 'response-loading' });
  const answer = app.body.add('div', { class: 'model-response-text' }, 'partial');
  app.change();
  await app.advance(12_000);
  assert.deepEqual(app.done(), []);
  dots.visible = false;
  const stop = form.add('button', { 'aria-label': '停止回應' });
  app.change();
  await app.advance(12_000);
  assert.deepEqual(app.done(), []);
  stop.visible = false;
  answer.textContent = 'complete Gemini reply';
  app.change();
  await app.advance(12_000);
  assert.deepEqual(app.done(), ['complete Gemini reply']);
});

test('Meta distinguishes a hidden sign-in link, a localized login wall and a usable guest composer', async t => {
  const app = page(t, 'meta');
  const dialog = app.body.add('div', { role: 'dialog' });
  const login = dialog.add('a', { 'aria-label': '登入' });
  login.visible = false;
  const guest = app.body.append(new app.Textarea({ 'aria-label': 'Ask Meta AI' }));
  guest.disabled = true;
  app.change();
  assert.equal(app.status(), null);
  login.visible = true;
  app.change();
  assert.equal(app.status(), false);
  assert.match((await app.send()).error, /error.not_ready/);

  guest.disabled = false;
  const send = app.body.add('button', { 'data-testid': 'composer-send-button' });
  app.change();
  assert.equal(app.status(), true);
  await app.start();
  assert.equal(guest.value, 'prompt');
  assert.equal(send.clicks, 1);

  guest.disabled = true;
  app.change();
  assert.equal(app.status(), false);
  assert.match(app.done()[0], /error.not_ready/);
  assert.equal((await app.state()).submission, 'uncertain');
});

test('Meta protects the guest draft next to a login button and an inert prehydration field', async t => {
  const app = page(t, 'meta');
  app.body.add('button', { 'data-testid': 'login-button' });
  app.change();
  assert.equal(app.status(), false);
  const inert = app.body.add('div', { inert: '' });
  const placeholder = inert.append(new app.Textarea({ 'data-testid': 'composer-input' }));
  const guest = app.body.append(new app.Textarea({ 'aria-label': 'Ask Meta AI' }));
  guest.value = 'my draft';
  const send = app.body.add('button', { 'data-testid': 'composer-send-button' });
  app.change();
  assert.equal(app.status(), true);
  const pending = app.send();
  await app.advance(0);
  await app.advance(2000);
  assert.equal((await pending).ok, false);
  assert.match(app.done()[0], /error.existing_draft/);
  assert.equal(guest.value, 'my draft');
  assert.equal(placeholder.value, '');
  assert.equal(send.clicks, 0);
});

test('Meta streaming state confirms a send without Stop and withholds the unfinished answer', async t => {
  const app = page(t, 'meta');
  composer(app, 'meta');
  await app.start();
  const turn = app.body.add('div', { 'data-testid': 'assistant-message', 'data-streaming-state': 'STREAMING' });
  const reply = turn.add('div', { class: 'ur-markdown' }, 'preview');
  app.change();
  await app.advance(40_000);
  assert.equal((await app.state()).submission, 'submitted');
  assert.deepEqual(app.done(), []);
  assert.deepEqual(app.chunks(), []);
  reply.textContent = 'complete answer';
  turn.attrs['data-streaming-state'] = 'DONE';
  app.change();
  await app.advance(12_000);
  assert.deepEqual(app.done(), ['complete answer']);
});

test('Meta streams readable text while its Stop button still prevents completion', async t => {
  const app = page(t, 'meta');
  const form = composer(app, 'meta');
  await app.start();
  const stop = form.add('button', { 'data-testid': 'composer-stop-button' });
  const turn = app.body.add('div', { 'data-testid': 'assistant-message' });
  const reply = turn.add('div', { class: 'ur-markdown' }, 'first part');
  app.change();
  await app.advance(15_000);
  assert.deepEqual(app.chunks(), ['first part']);
  assert.deepEqual(app.done(), []);
  stop.visible = false;
  reply.textContent = 'first part and final part';
  app.change();
  await app.advance(2000); // Let polling observe the end of generation before the quiet period.
  await app.advance(12_000);
  assert.deepEqual(app.done(), ['first part and final part']);
});

test('Grok reports a lost native edit as safe to retry without a click or a second edit', async t => {
  const app = page(t, 'grok');
  const editor = app.body.add('div', { class: 'ProseMirror', contenteditable: 'true' });
  const send = app.body.add('button', { 'data-testid': 'chat-submit' });
  editor.insertText = () => {}; // The browser accepted the command but the page discarded the edit.
  const pending = app.send();
  await app.advance(10_000);
  assert.equal((await pending).ok, false);
  assert.match(app.done()[0], /error.input_injection_failed/);
  assert.equal((await app.state()).submission, 'not_submitted');
  assert.deepEqual(editor.edits, ['prompt']);
  assert.equal(send.clicks, 0);
});

test('Gemini reports a missing editor after early admission as a scoped failure with no submission', async t => {
  const app = page(t, 'gemini');
  assert.equal((await app.send()).ok, true);
  await app.advance(5000);
  const failure = await app.state();
  assert.equal(failure.submission, 'not_submitted');
  assert.match(failure.response, /error.input_not_found/);
  assert.deepEqual(app.done(), [failure.response]);
});

test('a confirmed ChatGPT turn with no answer ends with a provider error and content-free diagnostics', async t => {
  const app = page(t, 'chatgpt');
  const form = composer(app, 'chatgpt');
  app.body.add('div', { 'data-message-author-role': 'assistant' }, 'sensitive previous answer');
  const prompt = 'sensitive current prompt';
  await app.start(prompt);
  app.body.add('div', { 'data-message-author-role': 'user' }, prompt);
  app.change();
  assert.equal((await app.state()).submission, 'submitted');
  await app.advance(60_000);
  assert.deepEqual(app.done(), []);
  await app.advance(90_000);
  await app.advance(10_000);
  assert.equal(form.querySelector('button')?.clicks, 1);
  assert.deepEqual(app.chunks(), []);
  assert.equal(app.done().length, 1);
  assert.match(app.done()[0], /error.no_response_text/);
  const states = app.states();
  const diagnostics = states.at(-1)?.payload.diagnostics;
  assert.equal(diagnostics.failureCode, 'error.no_response_text');
  assert.equal(diagnostics.currentResponseLength, 0);
  assert.doesNotMatch(JSON.stringify(states), /sensitive/);
});

test('Grok preserves a textarea draft restored synchronously on focus', async t => {
  const app = page(t, 'grok');
  const editor = app.body.append(new app.Textarea({ 'aria-label': 'Ask Grok anything' }));
  const send = app.body.add('button', { 'data-testid': 'chat-submit' });
  const focus = editor.focus.bind(editor);
  editor.focus = () => { focus(); editor.value = 'restored draft'; };
  await app.send();
  await app.advance(2000);
  assert.equal(editor.value, 'restored draft');
  assert.equal(send.clicks, 0);
  assert.match(app.done()[0], /error.existing_draft/);
});

test('ChatGPT preserves a rich editor draft restored synchronously on focus', async t => {
  const app = page(t, 'chatgpt');
  app.body.add('button', { 'aria-label': 'Open profile menu' });
  const editor = app.body.add('div', { id: 'prompt-textarea', contenteditable: 'true' });
  const send = app.body.add('button', { 'data-testid': 'send-button' });
  const focus = editor.focus.bind(editor);
  editor.focus = () => { focus(); editor.textContent = 'restored draft'; };
  await app.send();
  await app.advance(2000);
  assert.equal(editor.textContent, 'restored draft');
  assert.equal(send.clicks, 0);
  assert.match(app.done()[0], /error.existing_draft/);
});

for (const provider of ['grok', 'chatgpt'] as const) {
  test(`${provider} can send an identical prompt restored on focus without rewriting it`, async t => {
    const app = page(t, provider);
    const form = composer(app, provider);
    const editor = form.querySelector('textarea') as InstanceType<typeof app.Textarea>;
    const focus = editor.focus.bind(editor);
    editor.focus = () => { focus(); editor.value = 'prompt'; };
    await app.start();
    assert.equal(editor.events.length, 0);
    assert.equal(form.querySelector('button')?.clicks, 1);
  });
}

test('Grok waits for its own Send instead of clicking one next to a transparent editor in another form', async t => {
  const app = page(t, 'grok');
  const other = app.body.add('form');
  const otherEditor = other.append(new app.Textarea({ 'aria-label': 'Ask Grok anything' }));
  otherEditor.opacity = '0'; // Laid out while its composer fades away.
  otherEditor.value = 'other draft';
  const otherSend = other.add('button', { 'data-testid': 'chat-submit' });
  const form = app.body.add('form');
  const editor = form.append(new app.Textarea({ 'aria-label': 'Ask Grok anything' }));
  app.change();
  const ack = app.send();
  await app.advance(0);
  await app.advance(0);
  await app.advance(900);
  assert.equal(otherSend.clicks, 0);
  const send = form.add('button', { 'data-testid': 'chat-submit' });
  app.change();
  await app.advance(300);
  assert.equal((await ack).ok, true);
  assert.equal(send.clicks, 1);
  assert.equal(otherSend.clicks, 0);
  assert.equal(editor.value, 'prompt');
  assert.equal(otherEditor.value, 'other draft');
});

for (const provider of ['grok', 'chatgpt'] as const) {
  for (const [name, filler] of [['a zero-width space', '​'], ['a byte order mark', '﻿'], ['a line break', '\n']] as const) {
    test(`${provider} fills an empty editor that adds ${name} on focus`, async t => {
      const app = page(t, provider);
      const form = composer(app, provider);
      const editor = form.querySelector('textarea') as InstanceType<typeof app.Textarea>;
      const focus = editor.focus.bind(editor);
      editor.focus = () => { focus(); if (!editor.value) editor.value = filler; };
      await app.start();
      assert.equal(editor.value, 'prompt');
      assert.equal(form.querySelector('button')?.clicks, 1);
    });
  }
}

function grokRichComposer(app: Page, restored: string) {
  const form = app.body.add('form');
  const editor = form.add('div', { class: 'ProseMirror', contenteditable: 'true' });
  const send = form.add('button', { 'data-testid': 'chat-submit' });
  app.change();
  const focus = editor.focus.bind(editor);
  editor.focus = () => { focus(); if (!editor.textContent) editor.textContent = restored; };
  return { editor, send };
}

test('Grok refuses a rich editor draft restored on focus that differs from the prompt in indentation', async t => {
  const app = page(t, 'grok');
  const { editor, send } = grokRichComposer(app, 'def f():\n  return 1');
  await app.send('def f():\n    return 1');
  await app.advance(2000);
  assert.equal(editor.textContent, 'def f():\n  return 1');
  assert.deepEqual(editor.edits, []);
  assert.equal(send.clicks, 0);
  assert.match(app.done()[0], /error.existing_draft/);
});

test('Grok sends its own prompt restored on focus in a rich editor without typing it again', async t => {
  const app = page(t, 'grok');
  // Rich-text paragraphs can read back with an extra line break between them.
  const { editor, send } = grokRichComposer(app, 'def f():\n\n    return 1');
  await app.start('def f():\n    return 1');
  assert.deepEqual(editor.edits, []);
  assert.equal(send.clicks, 1);
});

function richComposer(app: Page, provider: 'grok' | 'chatgpt', restored: string) {
  if (provider === 'grok') return grokRichComposer(app, restored);
  app.body.add('button', { 'aria-label': 'Open profile menu' });
  const editor = app.body.add('div', { id: 'prompt-textarea', contenteditable: 'true' });
  const send = app.body.add('button', { 'data-testid': 'send-button' });
  app.change();
  const focus = editor.focus.bind(editor);
  editor.focus = () => { focus(); if (!editor.textContent) editor.textContent = restored; };
  return { editor, send };
}

for (const provider of ['grok', 'chatgpt'] as const) {
  for (const [name, restored] of [['first-line indentation', '    return 1'], ['trailing spaces', 'return 1  ']] as const) {
    test(`${provider} refuses a rich editor draft restored on focus that differs from the prompt only in ${name}`, async t => {
      const app = page(t, provider);
      const { editor, send } = richComposer(app, provider, restored);
      await app.send('return 1');
      await app.advance(2000);
      assert.equal(editor.textContent, restored);
      assert.deepEqual(editor.edits, []);
      assert.equal(send.clicks, 0);
      assert.match(app.done()[0], /error.existing_draft/);
    });
  }
}

for (const restoredOnFocus of [false, true]) {
  test(`the engine defaults replace editor text ${restoredOnFocus ? 'restored on focus' : 'that is already there'}`, async t => {
    const app = page(t, 'grok', fileURLToPath(new URL('./fixtures/engineDefaults.ts', import.meta.url)));
    const editor = app.body.append(new app.Textarea());
    const send = app.body.add('button');
    app.change();
    if (restoredOnFocus) {
      const focus = editor.focus.bind(editor);
      editor.focus = () => { focus(); if (!editor.value) editor.value = 'old draft'; };
    } else {
      editor.value = 'old draft';
    }
    await app.start();
    assert.equal(editor.value, 'prompt');
    assert.equal(send.clicks, 1);
  });
}

test('the engine default injector reports a draft it keeps as an existing draft, not a failed insertion', async t => {
  // Single activation keeps drafts even when preserveExistingDraft is left out.
  // A failed insertion would be retried; an existing draft waits for the user.
  const app = page(t, 'grok', fileURLToPath(new URL('./fixtures/engineSingleActivation.ts', import.meta.url)));
  const editor = app.body.append(new app.Textarea());
  const send = app.body.add('button');
  app.change();
  const focus = editor.focus.bind(editor);
  editor.focus = () => { focus(); if (!editor.value) editor.value = 'old draft'; };
  await app.send('prompt');
  await app.advance(2000);
  assert.equal(editor.value, 'old draft');
  assert.equal(send.clicks, 0);
  assert.match(app.done()[0], /error\.existing_draft/);
  assert.equal(app.states().at(-1)?.payload.state, 'existing_draft');
});
