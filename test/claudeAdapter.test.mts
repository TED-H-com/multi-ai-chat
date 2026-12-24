import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import test, { type TestContext } from 'node:test';
import ts from 'typescript-legacy';

import { connectionForStatusReport } from '../src/background/providerTabOwnership.ts';
import type { AIConnection, ExtensionMessage } from '../src/shared/types.ts';

const transpiledCache = new Map<string, string>();
function transpileSource(file: string): string {
  const cached = transpiledCache.get(file);
  if (cached !== undefined) return cached;
  const output = ts.transpileModule(readFileSync(file, 'utf8'), {
    fileName: file,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  transpiledCache.set(file, output);
  return output;
}

class FakeNode {
  nodeType = 1;
  parentElement: FakeElement | null = null;
  childNodes: FakeNode[] = [];
  private rawText = '';

  get isConnected(): boolean {
    if ((this as unknown as FakeElement).isDocumentBody) return true;
    return this.parentElement?.isConnected ?? false;
  }

  get textContent(): string {
    if (this.nodeType === 3) return this.rawText;
    if (this.childNodes.length === 0) return this.rawText;
    return this.childNodes.map((child) => child.textContent).join('');
  }

  set textContent(value: string) {
    for (const existing of this.childNodes) existing.parentElement = null;
    this.childNodes = [];
    if (this.nodeType === 3) {
      this.rawText = value;
      return;
    }
    this.rawText = '';
    if (value) {
      const textNode = new FakeNode();
      textNode.nodeType = 3;
      textNode.rawText = value;
      textNode.parentElement = this as unknown as FakeElement;
      this.childNodes.push(textNode);
    }
  }

  appendChild<T extends FakeNode>(child: T): T {
    if (child.parentElement) {
      const siblings = child.parentElement.childNodes;
      const index = siblings.indexOf(child);
      if (index !== -1) siblings.splice(index, 1);
    }
    if (this.nodeType === 1 && this.rawText) {
      const textNode = new FakeNode();
      textNode.nodeType = 3;
      textNode.textContent = this.rawText;
      textNode.parentElement = this as unknown as FakeElement;
      this.childNodes.push(textNode);
      this.rawText = '';
    }
    child.parentElement = this as unknown as FakeElement;
    this.childNodes.push(child);
    return child;
  }

  insertBefore<T extends FakeNode>(child: T, reference: FakeNode | null): T {
    if (!reference) return this.appendChild(child);
    if (child.parentElement) child.remove();
    const index = this.childNodes.indexOf(reference);
    child.parentElement = this as unknown as FakeElement;
    if (index === -1) this.childNodes.push(child);
    else this.childNodes.splice(index, 0, child);
    return child;
  }

  replaceChildren(...nodes: FakeNode[]): void {
    for (const existing of this.childNodes) existing.parentElement = null;
    this.childNodes = [];
    this.rawText = '';
    for (const node of nodes) this.appendChild(node);
  }

  remove(): void {
    if (!this.parentElement) return;
    const siblings = this.parentElement.childNodes;
    const index = siblings.indexOf(this);
    if (index !== -1) siblings.splice(index, 1);
    this.parentElement = null;
  }

  contains(other: FakeNode | null): boolean {
    for (let cursor = other; cursor; cursor = cursor.parentElement) {
      if (cursor === this) return true;
    }
    return false;
  }

  compareDocumentPosition(other: FakeNode): number {
    if (other === this) return 0;
    const rootOf = (node: FakeNode): FakeNode => {
      let current = node;
      while (current.parentElement) current = current.parentElement;
      return current;
    };
    const root = rootOf(this);
    if (root !== rootOf(other)) return 1 | 4;
    const order: FakeNode[] = [];
    const visit = (node: FakeNode) => {
      order.push(node);
      for (const child of node.childNodes) visit(child);
    };
    visit(root);
    let mask = order.indexOf(this) < order.indexOf(other) ? 4 : 2;
    if (this.contains(other)) mask |= 16;
    if (other.contains(this)) mask |= 8;
    return mask;
  }
}

interface FakeStyle {
  display: string;
  visibility: string;
  opacity: string;
}

class FakeElement extends FakeNode {
  tagName: string;
  isDocumentBody = false;
  disabled = false;
  readOnly = false;
  form: FakeElement | null = null;
  rects = 1;
  style: FakeStyle = { display: 'block', visibility: 'visible', opacity: '1' };
  clicks = 0;
  events: Array<{ type: string; event: Record<string, unknown> }> = [];
  private explicitEditable?: boolean;
  private attributes = new Map<string, string>();
  private listeners = new Map<string, Array<(event: any) => void>>();
  ownerDocument?: FakeDocument;

  constructor(tagName = 'DIV') {
    super();
    this.tagName = tagName.toUpperCase();
  }

  get isContentEditable(): boolean {
    if (this.explicitEditable !== undefined) return this.explicitEditable;
    const attr = this.attributes.get('contenteditable');
    return attr === 'true' || attr === '' || attr === 'plaintext-only';
  }

  set isContentEditable(value: boolean) {
    this.explicitEditable = value;
  }

  get innerText(): string {
    if (this.childNodes.length === 0) return this.textContent;
    const blockTags = new Set(['P', 'DIV', 'LI', 'H1', 'H2', 'H3']);
    const hasBlocks = this.childNodes.some(
      (child) => child.nodeType === 1 && blockTags.has((child as FakeElement).tagName),
    );
    if (!hasBlocks) return this.textContent;
    return this.childNodes
      .map((child) => (child.nodeType === 1 ? (child as FakeElement).innerText : child.textContent))
      .join('\n\n');
  }

  set innerText(value: string) {
    this.textContent = value;
  }

  set className(value: string) {
    if (value) this.attributes.set('class', value);
    else this.attributes.delete('class');
  }

  get className(): string {
    return this.attributes.get('class') ?? '';
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }

  getClientRects(): unknown[] {
    return Array.from({ length: this.rects }, () => ({}));
  }

  focus(): void {
    if (this.ownerDocument) this.ownerDocument.activeElement = this;
  }

  click(): void {
    this.clicks += 1;
    this.dispatchEvent({ type: 'click' });
  }

  addEventListener(type: string, handler: (event: any) => void): void {
    const existing = this.listeners.get(type) ?? [];
    existing.push(handler);
    this.listeners.set(type, existing);
  }

  dispatchEvent(event: { type: string; [key: string]: unknown }): boolean {
    this.events.push({ type: event.type, event });
    for (const handler of this.listeners.get(event.type) ?? []) handler(event);
    return true;
  }

  matches(selectorList: string): boolean {
    return splitSelectors(selectorList).some((selector) => matchesComplexSelector(this, selector));
  }

  closest(selectorList: string): FakeElement | null {
    if (!this.isDocumentBody && this.matches(selectorList)) return this;
    for (let cursor = this.parentElement; cursor; cursor = cursor.parentElement) {
      if (cursor.isDocumentBody) continue;
      if (cursor.matches(selectorList)) return cursor;
    }
    return null;
  }

  querySelectorAll(selectorList: string): FakeElement[] {
    const results: FakeElement[] = [];
    const visit = (node: FakeNode) => {
      for (const child of node.childNodes) {
        if (child.nodeType === 1) {
          const element = child as FakeElement;
          if (element.matches(selectorList) && this.contains(element)) {
            results.push(element);
          }
          visit(element);
        }
      }
    };
    visit(this);
    return results;
  }

  querySelector(selectorList: string): FakeElement | null {
    return this.querySelectorAll(selectorList)[0] ?? null;
  }
}

function splitSelectors(selectorList: string): string[] {
  const parts: string[] = [];
  let current = '';
  let inBrackets = false;
  let quote = '';
  for (const ch of selectorList) {
    if (quote) {
      if (ch === quote) quote = '';
      current += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
    } else if (ch === '[') {
      inBrackets = true;
      current += ch;
    } else if (ch === ']') {
      inBrackets = false;
      current += ch;
    } else if (ch === ',' && !inBrackets) {
      if (current.trim()) parts.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function splitDescendantParts(selector: string): string[] {
  const parts: string[] = [];
  let current = '';
  let inBrackets = false;
  let quote = '';
  for (const ch of selector) {
    if (quote) {
      if (ch === quote) quote = '';
      current += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
    } else if (ch === '[') {
      inBrackets = true;
      current += ch;
    } else if (ch === ']') {
      inBrackets = false;
      current += ch;
    } else if (/\s/.test(ch) && !inBrackets) {
      if (current) {
        parts.push(current);
        current = '';
      }
    } else {
      current += ch;
    }
  }
  if (current) parts.push(current);
  return parts;
}

function matchesComplexSelector(element: FakeElement, selector: string): boolean {
  const chain = splitDescendantParts(selector);
  if (chain.length === 0) return false;
  if (!matchesCompoundSelector(element, chain[chain.length - 1])) return false;
  let cursor = element.parentElement;
  for (let index = chain.length - 2; index >= 0; index -= 1) {
    while (cursor && (cursor.isDocumentBody || !matchesCompoundSelector(cursor, chain[index]))) {
      cursor = cursor.parentElement;
    }
    if (!cursor) return false;
    cursor = cursor.parentElement;
  }
  return true;
}

function matchesCompoundSelector(element: FakeElement, compound: string): boolean {
  let index = 0;
  if (index < compound.length && /[a-zA-Z0-9-]/.test(compound[index])) {
    let tag = '';
    while (index < compound.length && /[a-zA-Z0-9-]/.test(compound[index])) {
      tag += compound[index];
      index += 1;
    }
    if (element.tagName !== tag.toUpperCase()) return false;
  }
  const classes = new Set(element.className.split(/\s+/).filter(Boolean));
  while (index < compound.length) {
    const ch = compound[index];
    if (ch === '.') {
      index += 1;
      let cls = '';
      while (index < compound.length && /[a-zA-Z0-9_-]/.test(compound[index])) {
        cls += compound[index];
        index += 1;
      }
      if (!classes.has(cls)) return false;
    } else if (ch === '[') {
      const end = findClosingBracket(compound, index);
      const expr = compound.slice(index + 1, end).trim();
      index = end + 1;
      const match = expr.match(/^([a-zA-Z0-9_-]+)(?:(\*=|\^=|=)"([^"]*)"|(\*=|\^=|=)'([^']*)')?$/);
      if (!match) return false;
      const attrName = match[1];
      const op = match[2] ?? match[4];
      const expected = match[3] ?? match[5] ?? '';
      if (!op) {
        if (!element.hasAttribute(attrName)) return false;
      } else {
        const actual = element.getAttribute(attrName);
        if (actual === null) return false;
        if (op === '=' && actual !== expected) return false;
        if (op === '*=' && !actual.includes(expected)) return false;
        if (op === '^=' && !actual.startsWith(expected)) return false;
      }
    } else {
      return false;
    }
  }
  return true;
}

function findClosingBracket(source: string, start: number): number {
  let quote = '';
  for (let i = start + 1; i < source.length; i += 1) {
    const ch = source[i];
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ']') {
      return i;
    }
  }
  return source.length;
}

interface FakeDocument {
  body: FakeElement;
  activeElement: FakeElement | null;
  selectedTarget: FakeElement | null;
  execCommands: Array<{ command: string; value: string }>;
  execCommandBehavior: 'insert' | 'ignore' | ((target: FakeElement | null, text: string) => boolean);
  createElement(tag: string): FakeElement;
  createRange(): { selectNodeContents(el: FakeElement): void };
  querySelectorAll(selector: string): FakeElement[];
  querySelector(selector: string): FakeElement | null;
  execCommand(command: string, _ui: boolean, value: string): boolean;
}

function mountClaude(t: TestContext, options: {
  execCommandBehavior?: FakeDocument['execCommandBehavior'];
} = {}) {
  let now = 10_000;
  let nextTimerId = 0;
  const timers = new Map<number, { callback: () => void; at: number; interval?: number }>();
  const schedule = (callback: () => void, delay: number, repeat = false) => {
    const id = ++nextTimerId;
    timers.set(id, { callback, at: now + delay, interval: repeat ? delay : undefined });
    return id;
  };
  const clock = {
    setTimeout: (callback: () => void, delay = 0) => schedule(callback, delay),
    setInterval: (callback: () => void, delay = 0) => schedule(callback, delay, true),
    clearTimeout: (id: number) => { timers.delete(id); },
    clearInterval: (id: number) => { timers.delete(id); },
  };
  const flush = async () => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
  };
  async function advance(ms: number) {
    const until = now + ms;
    while (true) {
      await flush();
      const next = [...timers]
        .filter(([, entry]) => entry.at <= until)
        .sort(([idA, a], [idB, b]) => a.at - b.at || idA - idB)[0];
      if (!next) break;
      const [id, entry] = next;
      now = entry.at;
      if (entry.interval !== undefined) entry.at += entry.interval;
      else timers.delete(id);
      entry.callback();
    }
    now = until;
    await flush();
  }

  const body = new FakeElement('BODY');
  body.isDocumentBody = true;
  let selectedTarget: FakeElement | null = null;
  const document: FakeDocument = {
    body,
    activeElement: null,
    get selectedTarget() { return selectedTarget; },
    set selectedTarget(val) { selectedTarget = val; },
    execCommands: [],
    execCommandBehavior: options.execCommandBehavior ?? 'insert',
    createElement(tag: string) {
      const created = new FakeElement(tag);
      created.ownerDocument = document;
      return created;
    },
    createRange() {
      return {
        selectNodeContents(target: FakeElement) {
          selectedTarget = target;
        },
      };
    },
    querySelectorAll: (selector: string) => body.querySelectorAll(selector),
    querySelector: (selector: string) => body.querySelector(selector),
    execCommand(command: string, _ui: boolean, value: string) {
      this.execCommands.push({ command, value });
      if (typeof this.execCommandBehavior === 'function') {
        return this.execCommandBehavior(selectedTarget, value);
      }
      if (this.execCommandBehavior === 'ignore' || !selectedTarget) return false;
      selectedTarget.replaceChildren();
      for (const line of value.split('\n')) {
        const p = this.createElement('p');
        p.textContent = line;
        selectedTarget.appendChild(p);
      }
      return true;
    },
  };
  body.ownerDocument = document;

  const sentMessages: ExtensionMessage[] = [];
  const listeners = new Set<Function>();
  let observerCallback: (() => void) | undefined;
  let connection: AIConnection = { provider: 'claude', status: 'checking', tabId: 7 };

  class FakeDataTransfer {
    private store = new Map<string, string>();
    setData(format: string, data: string) { this.store.set(format, data); }
    getData(format: string) { return this.store.get(format) ?? ''; }
  }

  class FakeClipboardEvent {
    type: string;
    clipboardData: FakeDataTransfer | null;
    bubbles: boolean;
    cancelable: boolean;
    constructor(type: string, init: { clipboardData?: FakeDataTransfer; bubbles?: boolean; cancelable?: boolean } = {}) {
      this.type = type;
      this.clipboardData = init.clipboardData ?? null;
      this.bubbles = Boolean(init.bubbles);
      this.cancelable = Boolean(init.cancelable);
    }
  }

  class FakeInputEvent {
    type: string;
    bubbles: boolean;
    inputType: string;
    data: string | null;
    constructor(type: string, init: { bubbles?: boolean; inputType?: string; data?: string } = {}) {
      this.type = type;
      this.bubbles = Boolean(init.bubbles);
      this.inputType = init.inputType ?? '';
      this.data = init.data ?? null;
    }
  }

  class FakeKeyboardEvent {
    type: string;
    key: string;
    code: string;
    constructor(type: string, init: { key?: string; code?: string } = {}) {
      this.type = type;
      this.key = init.key ?? '';
      this.code = init.code ?? '';
    }
  }

  const selection = {
    ranges: [] as unknown[],
    removeAllRanges() { this.ranges = []; },
    addRange(range: unknown) { this.ranges.push(range); },
  };

  const windowObj = {
    ...clock,
    location: { href: 'https://claude.ai/new' },
    getComputedStyle: (element: FakeElement) => element.style,
    getSelection: () => selection,
  } as Record<string, unknown>;

  const context = vm.createContext({
    window: windowObj,
    document,
    ...clock,
    Date: class extends Date { static now() { return now; } },
    HTMLElement: FakeElement,
    HTMLInputElement: class extends FakeElement {},
    HTMLTextAreaElement: class extends FakeElement {},
    HTMLButtonElement: class extends FakeElement {},
    DataTransfer: FakeDataTransfer,
    ClipboardEvent: FakeClipboardEvent,
    InputEvent: FakeInputEvent,
    KeyboardEvent: FakeKeyboardEvent,
    MutationObserver: class {
      constructor(callback: () => void) { observerCallback = callback; }
      observe() {}
      disconnect() {}
    },
    chrome: {
      runtime: {
        id: 'test-extension',
        sendMessage: async (message: ExtensionMessage) => {
          sentMessages.push(message);
          if (message.action === 'STATUS_REPORT') {
            const payload = message.payload as { loggedIn: boolean | null };
            connection = connectionForStatusReport(connection, message.provider!, 7, payload.loggedIn);
          }
        },
        onMessage: {
          addListener: (fn: Function) => { listeners.add(fn); },
          removeListener: (fn: Function) => { listeners.delete(fn); },
        },
      },
    },
  });

  const rootDir = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
  const cache = new Map<string, Record<string, unknown>>();
  const load = (file: string): Record<string, unknown> => {
    const cached = cache.get(file);
    if (cached) return cached;
    const mod = { exports: {} as Record<string, unknown> };
    cache.set(file, mod.exports);
    const compiled = transpileSource(file);
    const fn = vm.runInContext(
      `(function(require, module, exports) {${compiled}\n})`,
      context,
      { filename: file },
    );
    fn((specifier: string) => load(path.resolve(path.dirname(file), `${specifier}.ts`)), mod, mod.exports);
    return mod.exports;
  };

  function start() {
    cache.clear();
    load(path.join(rootDir, 'src/content/claude.ts'));
  }

  t.after(() => {
    (windowObj.__multiAiChat_claude as { dispose?: () => void } | undefined)?.dispose?.();
  });

  function el(
    tag: string,
    attrs: Record<string, string> = {},
    children: FakeNode[] = [],
  ): FakeElement {
    const element = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
    for (const child of children) element.appendChild(child);
    return element;
  }

  function command(message: ExtensionMessage): Promise<any> {
    return new Promise((resolve) => {
      for (const listener of listeners) listener(message, {}, resolve);
    });
  }

  return {
    document,
    body,
    el,
    start,
    advance,
    flush,
    mutate: () => observerCallback?.(),
    status: () => connection.status,
    statusReports: () => sentMessages.filter((m) => m.action === 'STATUS_REPORT'),
    chunks: () => sentMessages.filter((m) => m.action === 'RESPONSE_CHUNK'),
    done: () => sentMessages.filter((m) => m.action === 'RESPONSE_DONE'),
    send: (text = 'Hello Claude', requestId = 'req-1', workflowId = 'wf-1') => command({
      action: 'SEND_MESSAGE',
      provider: 'claude',
      requestId,
      workflowId,
      payload: { text },
    }),
    stop: (requestId = 'req-1', workflowId = 'wf-1') => command({
      action: 'STOP_GENERATION',
      provider: 'claude',
      requestId,
      workflowId,
    }),
    checkStatus: () => command({ action: 'CHECK_STATUS', provider: 'claude' }),
    queryState: (requestId = 'req-1', workflowId = 'wf-1') => command({
      action: 'QUERY_PROVIDER_REQUEST_STATE',
      provider: 'claude',
      requestId,
      workflowId,
    }),
    appendUserMessage(text: string) {
      const msg = el('div', { 'data-testid': 'user-message' });
      msg.textContent = text;
      body.appendChild(msg);
      observerCallback?.();
      return msg;
    },
  };
}

test('Claude finds a standalone ProseMirror composer and a fieldset fallback editor while rejecting unrelated page editables', async (t) => {
  // 1. Standalone .ProseMirror[contenteditable="true"] without fieldset
  const standalone = mountClaude(t);
  const prose = standalone.el('div', { class: 'ProseMirror', contenteditable: 'true' });
  const sendBtn = standalone.el('button', { 'data-testid': 'send-button' });
  standalone.body.appendChild(prose);
  standalone.body.appendChild(sendBtn);
  standalone.start();

  assert.equal(standalone.status(), 'connected');
  assert.equal((await standalone.send('Prompt A')).ok, true);
  await standalone.advance(800);
  assert.equal(sendBtn.clicks, 1);

  // 2. Fieldset fallback div[contenteditable="true"] without ProseMirror class,
  //    plus div.ProseMirror with contenteditable="plaintext-only" inside fieldset
  for (const attrs of [
    { contenteditable: 'true' },
    { class: 'ProseMirror', contenteditable: 'plaintext-only' },
  ] as const) {
    const fallback = mountClaude(t);
    const unrelated = fallback.el('div', { contenteditable: 'true' });
    const nonTrueProseOutside = fallback.el('div', { class: 'ProseMirror', contenteditable: 'plaintext-only' });
    const editor = fallback.el('div', attrs);
    const submit = fallback.el('button', { type: 'submit' });
    const fieldset = fallback.el('fieldset', {}, [editor, submit]);
    fallback.body.replaceChildren(unrelated, nonTrueProseOutside, fieldset);
    fallback.start();

    assert.equal(fallback.status(), 'connected');
    assert.equal((await fallback.send('Fallback prompt')).ok, true);
    await fallback.advance(800);
    assert.equal(unrelated.textContent, '');
    assert.equal(nonTrueProseOutside.textContent, '');
    assert.equal(editor.textContent, 'Fallback prompt');
    assert.equal(submit.clicks, 1);
  }

  // 3. Only unrelated editable outside fieldset -> input_not_found
  const rejected = mountClaude(t);
  rejected.body.appendChild(rejected.el('div', { contenteditable: 'true' }));
  rejected.body.appendChild(rejected.el('div', { class: 'ProseMirror', contenteditable: 'false' }));
  rejected.start();
  assert.equal(rejected.status(), 'checking');
  const sendPromise = rejected.send('Should fail');
  await rejected.advance(3000);
  const ack = await sendPromise;
  assert.equal(ack.ok, false);
  assert.match(rejected.done()[0]?.payload as string, /error\.input_not_found/);
});

test('Claude skips hidden, disabled, read-only, non-editable, inert, and aria-hidden editors to reach a usable composer', async (t) => {
  const app = mountClaude(t);

  const nonEditable = app.el('div', { class: 'ProseMirror', contenteditable: 'false' });
  nonEditable.isContentEditable = false;

  const displayNone = app.el('div', { class: 'ProseMirror', contenteditable: 'true' });
  displayNone.style.display = 'none';

  const visibilityHidden = app.el('div', { class: 'ProseMirror', contenteditable: 'true' });
  visibilityHidden.style.visibility = 'hidden';

  const zeroOpacity = app.el('div', { class: 'ProseMirror', contenteditable: 'true' });
  zeroOpacity.style.opacity = '0';

  const zeroRects = app.el('div', { class: 'ProseMirror', contenteditable: 'true' });
  zeroRects.rects = 0;

  const propReadOnly = app.el('div', { class: 'ProseMirror', contenteditable: 'true' });
  propReadOnly.readOnly = true;

  const ariaReadOnly = app.el('div', { class: 'ProseMirror', contenteditable: 'true', 'aria-readonly': 'true' });

  const propDisabled = app.el('div', { class: 'ProseMirror', contenteditable: 'true' });
  propDisabled.disabled = true;

  const ariaDisabled = app.el('div', { class: 'ProseMirror', contenteditable: 'true', 'aria-disabled': 'true' });

  const inertChild = app.el('div', { class: 'ProseMirror', contenteditable: 'true' });
  const inertWrap = app.el('div', { inert: '' }, [inertChild]);

  const ariaHiddenChild = app.el('div', { class: 'ProseMirror', contenteditable: 'true' });
  const ariaHiddenWrap = app.el('div', { 'aria-hidden': 'true' }, [ariaHiddenChild]);

  // Empty-string opacity is the CSS default when inline/computed opacity is unset and must remain visible.
  const usable = app.el('div', { class: 'ProseMirror', contenteditable: 'true' });
  usable.style.opacity = '';
  const sendBtn = app.el('button', { 'aria-label': 'Send message' });
  const fieldset = app.el('fieldset', {}, [usable, sendBtn]);

  const unusable = [
    nonEditable, displayNone, visibilityHidden, zeroOpacity, zeroRects,
    propReadOnly, ariaReadOnly, propDisabled, ariaDisabled,
  ];
  app.body.replaceChildren(...unusable, inertWrap, ariaHiddenWrap, fieldset);
  app.start();

  assert.equal(app.status(), 'connected');
  assert.equal((await app.send('Reach usable editor')).ok, true);
  await app.advance(800);
  for (const skipped of [...unusable, inertChild, ariaHiddenChild]) {
    assert.equal(skipped.textContent, '');
  }
  assert.equal(usable.textContent, 'Reach usable editor');
  assert.equal(sendBtn.clicks, 1);
});

test('Claude sends a prompt whose quoted text spans lines after the editor pastes each line as a paragraph', async (t) => {
  for (const prompt of ['say "a\nb"', 'Run "echo a \\\nb" now', 'x = """doc\n\nmore"""']) {
    const app = mountClaude(t);
    const editor = app.el('div', { class: 'ProseMirror', contenteditable: 'true' });
    editor.addEventListener('paste', (event) => {
      // ProseMirror pastes plain text as one paragraph per line and drops blank lines.
      const pasted = event.clipboardData?.getData('text/plain') ?? '';
      editor.replaceChildren();
      for (const line of pasted.split(/\n+/)) {
        const p = app.el('p');
        p.textContent = line;
        editor.appendChild(p);
      }
    });
    const sendBtn = app.el('button', { 'data-testid': 'send-button' });
    app.body.replaceChildren(app.el('fieldset', {}, [editor, sendBtn]));
    app.start();

    assert.equal((await app.send(prompt)).ok, true);
    await app.advance(800);
    assert.equal(sendBtn.clicks, 1, `${JSON.stringify(prompt)} was not sent`);
    assert.deepEqual(app.done(), []);
  }
});

test('Claude ProseMirror injection uses paste when handled, falls back to execCommand, and finally replaces paragraph DOM', async (t) => {
  // Tier 1: ProseMirror handles ClipboardEvent('paste') -> no execCommand or <p> fallback overwrite
  {
    const app = mountClaude(t);
    const editor = app.el('div', { class: 'ProseMirror', contenteditable: 'true' });
    editor.addEventListener('paste', (event) => {
      const pasted = event.clipboardData?.getData('text/plain') ?? '';
      editor.replaceChildren();
      for (const line of pasted.split('\n')) {
        const p = app.el('p');
        p.textContent = line;
        editor.appendChild(p);
      }
    });
    const sendBtn = app.el('button', { 'data-testid': 'send-button' });
    app.body.replaceChildren(app.el('fieldset', {}, [editor, sendBtn]));
    app.start();

    assert.equal((await app.send('Line one\nLine two')).ok, true);
    assert.equal(app.document.execCommands.length, 0);
    assert.equal(editor.innerText, 'Line one\n\nLine two');
    await app.advance(800);
    assert.equal(sendBtn.clicks, 1);
  }

  // Tier 2: paste is ignored by synthetic DOM -> execCommand('insertText') lands -> no single-<p> overwrite
  {
    const app = mountClaude(t, { execCommandBehavior: 'insert' });
    const editor = app.el('div', { class: 'ProseMirror', contenteditable: 'true' });
    const sendBtn = app.el('button', { 'data-testid': 'send-button' });
    app.body.replaceChildren(app.el('fieldset', {}, [editor, sendBtn]));
    app.start();

    assert.equal((await app.send('First\nSecond')).ok, true);
    assert.deepEqual(app.document.execCommands, [{ command: 'insertText', value: 'First\nSecond' }]);
    assert.equal(editor.childNodes.length, 2);
    const inputEvents = editor.events.filter((e) => e.type === 'input');
    assert.equal(inputEvents.length, 1);
    await app.advance(800);
    assert.equal(sendBtn.clicks, 1);
  }

  // Tier 3: both paste and execCommand leave stale/empty content -> replaces children with <p>
  {
    const app = mountClaude(t, { execCommandBehavior: 'ignore' });
    const editor = app.el('div', { class: 'ProseMirror', contenteditable: 'true' });
    const sendBtn = app.el('button', { 'data-testid': 'send-button' });
    app.body.replaceChildren(app.el('fieldset', {}, [editor, sendBtn]));
    app.start();

    assert.equal((await app.send('DOM paragraph fallback')).ok, true);
    assert.equal(app.document.execCommands.length, 1);
    assert.equal(editor.childNodes.length, 1);
    assert.equal((editor.childNodes[0] as FakeElement).tagName, 'P');
    assert.equal(editor.textContent, 'DOM paragraph fallback');
    const inputEvents = editor.events.filter((e) => e.type === 'input');
    assert.equal(inputEvents.length, 2);
    await app.advance(800);
    assert.equal(sendBtn.clicks, 1);
  }
});

test('Claude loginDetector never reports false, keeping signed-out, gated, or unmounted pages at Checking until a usable composer mounts', async (t) => {
  const app = mountClaude(t);
  // Signed-out Claude page with login form and disabled/hidden editors
  const loginForm = app.el('form', {}, [
    app.el('input', { type: 'email' }),
    app.el('button', { type: 'submit' }),
  ]);
  const hiddenEditor = app.el('div', { class: 'ProseMirror', contenteditable: 'true' });
  hiddenEditor.style.opacity = '0';
  const disabledEditor = app.el('div', { class: 'ProseMirror', contenteditable: 'true', 'aria-disabled': 'true' });
  const readOnlyEditor = app.el('div', { class: 'ProseMirror', contenteditable: 'true', 'aria-readonly': 'true' });
  const ariaHiddenWrap = app.el('div', { 'aria-hidden': 'true' }, [
    app.el('div', { class: 'ProseMirror', contenteditable: 'true' }),
  ]);
  app.body.replaceChildren(loginForm, hiddenEditor, disabledEditor, readOnlyEditor, ariaHiddenWrap);
  app.start();

  // Initial status and periodic 10s heartbeats must stay 'checking', never 'login-required'
  assert.equal(app.status(), 'checking');
  await app.advance(30_000);
  assert.equal(app.status(), 'checking');
  assert.equal(app.statusReports().every((m) => (m.payload as { loggedIn: boolean | null }).loggedIn === null), true);

  // Mounting a usable composer immediately flips to 'connected'
  const liveComposer = app.el('div', { class: 'ProseMirror', contenteditable: 'true' });
  const fieldset = app.el('fieldset', {}, [liveComposer]);
  app.body.appendChild(fieldset);
  app.mutate();
  assert.equal(app.status(), 'connected');

  // Unmounting the composer (e.g. SPA navigation or usage gate) drops back to 'checking', never 'login-required'
  fieldset.remove();
  app.mutate();
  await app.advance(20_000);
  assert.equal(app.status(), 'checking');
  assert.equal((await app.checkStatus()).ok, true);
  assert.equal(app.status(), 'checking');
});

test('Claude extracts answers from all configured response roots while excluding outer assistant-message chrome and waiting the 5s doneDelay', async (t) => {
  const cases: Array<{
    name: string;
    buildTurn: (app: ReturnType<typeof mountClaude>, answerText: string) => FakeElement;
  }> = [
    {
      name: '[data-testid="assistant-message"] [data-transcript-engine-root] isolates body from outer chrome',
      buildTurn: (app, text) => {
        const heading = app.el('h2');
        heading.textContent = 'Claude said';
        const root = app.el('div', { 'data-transcript-engine-root': '' });
        root.textContent = text;
        const footer = app.el('div');
        footer.textContent = 'Version 1 of 1 · 10:05 AM';
        return app.el('div', { 'data-testid': 'assistant-message' }, [heading, root, footer]);
      },
    },
    {
      name: '[data-testid="assistant-message"] [data-perf-reply-text] isolates body from outer chrome',
      buildTurn: (app, text) => {
        const heading = app.el('span');
        heading.textContent = 'Claude';
        const root = app.el('div', { 'data-perf-reply-text': '' });
        root.textContent = text;
        return app.el('div', { 'data-testid': 'assistant-message' }, [heading, root]);
      },
    },
    {
      name: '.font-claude-response container',
      buildTurn: (app, text) => {
        const root = app.el('div', { class: 'font-claude-response' });
        root.textContent = text;
        return root;
      },
    },
    {
      name: '[data-is-streaming] .font-claude-response container once streaming finishes',
      buildTurn: (app, text) => {
        const root = app.el('div', { class: 'font-claude-response' });
        root.textContent = text;
        return app.el('div', { 'data-is-streaming': 'false' }, [root]);
      },
    },
    {
      name: '.font-claude-message fallback container',
      buildTurn: (app, text) => {
        const root = app.el('div', { class: 'font-claude-message' });
        root.textContent = text;
        return root;
      },
    },
  ];

  for (const { name, buildTurn } of cases) {
    const app = mountClaude(t);
    const editor = app.el('div', { class: 'ProseMirror', contenteditable: 'true' });
    const sendBtn = app.el('button', { 'data-testid': 'send-button' });
    // Unscoped [data-transcript-engine-root] outside assistant-message must NOT be treated as an assistant reply
    const userSideRoot = app.el('div', { 'data-transcript-engine-root': '' });
    userSideRoot.textContent = 'Not an assistant reply';
    app.body.replaceChildren(userSideRoot, app.el('fieldset', {}, [editor, sendBtn]));
    app.start();

    const prompt = `Ask for ${name}`;
    assert.equal((await app.send(prompt)).ok, true);
    await app.advance(800);
    assert.equal(sendBtn.clicks, 1);

    app.appendUserMessage(prompt);
    const expectedAnswer = `Clean reply for ${name}`;
    app.body.appendChild(buildTurn(app, expectedAnswer));
    app.mutate();

    // Claude doneDelay is 5000ms: must not finalize at 4900ms, must finalize at 5000ms
    await app.advance(4900);
    assert.equal(app.done().length, 0, `${name} should wait full 5000ms doneDelay`);
    await app.advance(100);
    assert.equal(app.done().length, 1, name);
    assert.equal(app.done()[0]?.payload, expectedAnswer, name);
  }
});

test('Claude debounces rapid response chunks by 500ms and tracks repeated user messages semantically across turns', async (t) => {
  const app = mountClaude(t);
  const editor = app.el('div', { class: 'ProseMirror', contenteditable: 'true' });
  const sendBtn = app.el('button', { 'data-testid': 'send-button' });
  app.body.replaceChildren(app.el('fieldset', {}, [editor, sendBtn]));
  app.start();

  // Turn 1
  assert.equal((await app.send('Repeat me', 'req-1', 'wf-1')).ok, true);
  await app.advance(800);
  const user1 = app.appendUserMessage('Repeat me');
  const reply1 = app.el('div', { class: 'font-claude-response' });
  reply1.textContent = 'Chunk 1';
  app.body.appendChild(reply1);
  app.mutate();
  assert.equal(app.chunks().length, 1);

  // Within 500ms chunkDebounce, intermediate mutations are coalesced
  await app.advance(200);
  reply1.textContent = 'Chunk 1 + 2';
  app.mutate();
  assert.equal(app.chunks().length, 1);

  await app.advance(300);
  reply1.textContent = 'Chunk 1 + 2 + 3';
  app.mutate();
  assert.equal(app.chunks().length, 2);

  await app.advance(5000);
  assert.equal(app.done()[0]?.payload, 'Chunk 1 + 2 + 3');

  // Turn 2 with identical prompt text: remounting user1 alone does not confirm turn 2,
  // appending a second matching [data-testid="user-message"] confirms turn 2 even if reply1 is recycled
  editor.replaceChildren();
  assert.equal((await app.send('Repeat me', 'req-2', 'wf-1')).ok, true);
  await app.advance(800);
  const remountedUser1 = app.el('div', { 'data-testid': 'user-message' });
  remountedUser1.textContent = 'Repeat me';
  user1.remove();
  app.body.insertBefore(remountedUser1, reply1);
  reply1.textContent = 'Stale mutation before new user message';
  app.mutate();
  await app.advance(6000);
  assert.equal(app.chunks().filter((c) => c.requestId === 'req-2').length, 0);
  assert.equal(app.done().length, 1);

  // Appending second user-message + updated answer following it confirms and completes Turn 2
  app.appendUserMessage('Repeat me');
  const reply2 = app.el('div', { class: 'font-claude-response' });
  reply2.textContent = 'Turn 2 answer';
  reply1.remove();
  app.body.appendChild(reply2);
  app.mutate();
  await app.advance(5000);
  assert.equal(app.done().length, 2);
  assert.equal(app.done()[1]?.payload, 'Turn 2 answer');
});

function enterCount(element: FakeElement): number {
  return element.events.filter((e) => e.type === 'keydown' && e.event.key === 'Enter').length;
}

test('Claude clicks Send across top-level localized labels and data-testid="send-button" even outside a fieldset', async (t) => {
  const topLevelLabels = [
    'Send Message', 'Send message', 'Send',
    '傳送訊息', '送出', '送信', 'Senden', '전송',
  ];
  for (const label of topLevelLabels) {
    const app = mountClaude(t);
    const editor = app.el('div', { class: 'ProseMirror', contenteditable: 'true' });
    const sendBtn = app.el('button', { 'aria-label': label });
    app.body.replaceChildren(editor, sendBtn);
    app.start();

    assert.equal((await app.send(`Prompt (${label})`)).ok, true);
    await app.advance(800);
    assert.equal(sendBtn.clicks, 1, `Expected click for top-level label ${label}`);
    assert.equal(enterCount(editor), 0);
  }

  const app = mountClaude(t);
  const editor = app.el('div', { class: 'ProseMirror', contenteditable: 'true' });
  const sendBtn = app.el('button', { 'data-testid': 'send-button', 'aria-label': 'Wyślij' });
  app.body.replaceChildren(editor, sendBtn);
  app.start();
  assert.equal((await app.send('Testid wins')).ok, true);
  await app.advance(800);
  assert.equal(sendBtn.clicks, 1);
  assert.equal(enterCount(editor), 0);
});

test('Claude clicks Send across all additional SEND_LABEL interface languages inside a fieldset and rejects non-Send labels', async (t) => {
  const fieldsetLabels = [
    '发送消息', 'メッセージを送信', 'Nachricht senden', '메시지 보내기',
    'Envoyer', 'Envoyer le message',
    'Enviar', 'Enviar mensaje', 'Enviar mensagem',
    'Invia', 'Invia messaggio',
    'Kirim', 'Kirim pesan',
    'संदेश भेजें',
    'send message', 'SEND',
  ];
  for (const label of fieldsetLabels) {
    const app = mountClaude(t);
    const editor = app.el('div', { class: 'ProseMirror', contenteditable: 'true' });
    const attachBtn = app.el('button', { 'aria-label': 'Attach files' });
    const sendBtn = app.el('button', { 'aria-label': label });
    app.body.replaceChildren(app.el('fieldset', {}, [editor, attachBtn, sendBtn]));
    app.start();

    assert.equal((await app.send(`Prompt (${label})`)).ok, true);
    await app.advance(800);
    assert.equal(attachBtn.clicks, 0);
    assert.equal(sendBtn.clicks, 1, `Expected click for fieldset label ${label}`);
    assert.equal(enterCount(editor), 0);
  }

  for (const nonSendLabel of ['Send feedback', 'Resend message', 'Enviar archivo', 'Attach files']) {
    const app = mountClaude(t);
    const editor = app.el('div', { class: 'ProseMirror', contenteditable: 'true' });
    const decoy = app.el('button', { 'aria-label': nonSendLabel, type: 'submit' });
    app.body.replaceChildren(app.el('fieldset', {}, [editor, decoy]));
    app.start();

    assert.equal((await app.send('Do not click decoy')).ok, true);
    await app.advance(2000);
    assert.equal(decoy.clicks, 0, `Must not click ${nonSendLabel}`);
    assert.equal(enterCount(editor), 1);
  }
});

test('Claude clicks an unlabelled submit button in its fieldset', async (t) => {
  const app = mountClaude(t);
  const editor = app.el('div', { class: 'ProseMirror', contenteditable: 'true' });
  const submitBtn = app.el('button', { type: 'submit' });
  app.body.replaceChildren(app.el('fieldset', {}, [editor, submitBtn]));
  app.start();

  assert.equal((await app.send('Unlabelled submit')).ok, true);
  await app.advance(800);
  assert.equal(submitBtn.clicks, 1);
  assert.equal(enterCount(editor), 0);
});

test('Claude clicks an empty-labelled fieldset button only when type="submit"', async (t) => {
  const accepted = mountClaude(t);
  const acceptedEditor = accepted.el('div', { class: 'ProseMirror', contenteditable: 'true' });
  const emptySubmit = accepted.el('button', { 'aria-label': '', type: 'submit' });
  accepted.body.replaceChildren(accepted.el('fieldset', {}, [acceptedEditor, emptySubmit]));
  accepted.start();
  assert.equal((await accepted.send('Empty label submit')).ok, true);
  await accepted.advance(800);
  assert.equal(emptySubmit.clicks, 1);
  assert.equal(enterCount(acceptedEditor), 0);

  for (const [attrs, inFieldset] of [
    [{ 'aria-label': '', type: 'button' }, true],
    [{ 'aria-label': '' }, true],
    [{ 'aria-label': '', type: 'submit' }, false],
  ] as const) {
    const app = mountClaude(t);
    const editor = app.el('div', { class: 'ProseMirror', contenteditable: 'true' });
    const btn = app.el('button', attrs);
    if (inFieldset) app.body.replaceChildren(app.el('fieldset', {}, [editor, btn]));
    else app.body.replaceChildren(editor, btn);
    app.start();
    assert.equal((await app.send('Reject empty non-submit')).ok, true);
    await app.advance(2000);
    assert.equal(btn.clicks, 0);
    assert.equal(enterCount(editor), 1);
  }
});

test('Claude refuses hidden Send controls across all CSS and geometry visibility states', async (t) => {
  for (const hide of [
    'display-none',
    'visibility-hidden',
    'opacity-zero',
    'zero-rects',
  ] as const) {
    const app = mountClaude(t);
    const editor = app.el('div', { class: 'ProseMirror', contenteditable: 'true' });
    const control = app.el('button', { 'data-testid': 'send-button' });
    if (hide === 'display-none') control.style.display = 'none';
    if (hide === 'visibility-hidden') control.style.visibility = 'hidden';
    if (hide === 'opacity-zero') control.style.opacity = '0';
    if (hide === 'zero-rects') control.rects = 0;
    app.body.replaceChildren(app.el('fieldset', {}, [editor, control]));
    app.start();

    assert.equal((await app.send(`Case ${hide}`)).ok, true);
    await app.advance(2000);
    assert.equal(control.clicks, 0, `Must not click ${hide}`);
    assert.equal(enterCount(editor), 1);
  }
});

test('Claude refuses Send controls owned by another fieldset, another form, or an explicit foreign form attribute', async (t) => {
  for (const kind of ['foreign-fieldset', 'foreign-form', 'explicit-foreign-form-attr'] as const) {
    const app = mountClaude(t);
    const editor = app.el('div', { class: 'ProseMirror', contenteditable: 'true' });
    const ownDisabledSend = app.el('button', { 'aria-label': 'Send message' });
    ownDisabledSend.disabled = true;
    const ownFieldset = app.el('fieldset', {}, [editor, ownDisabledSend]);
    const ownForm = app.el('form', {}, [ownFieldset]);

    const foreignSend = app.el('button', { 'aria-label': 'Send message' });
    if (kind === 'foreign-fieldset') {
      const otherFieldset = app.el('fieldset', {}, [foreignSend]);
      app.body.replaceChildren(ownForm, otherFieldset);
    } else if (kind === 'foreign-form') {
      const otherForm = app.el('form', {}, [foreignSend]);
      app.body.replaceChildren(ownForm, otherForm);
    } else {
      const otherForm = app.el('form');
      foreignSend.form = otherForm;
      ownFieldset.appendChild(foreignSend);
      app.body.replaceChildren(ownForm, otherForm);
    }
    app.start();

    assert.equal((await app.send(`Refuse ${kind}`)).ok, true);
    await app.advance(2000);
    assert.equal(ownDisabledSend.clicks, 0);
    assert.equal(foreignSend.clicks, 0, `Must refuse ${kind}`);
    assert.equal(enterCount(editor), 0);
    assert.match(app.done()[0]?.payload as string, /error\.send_action_unavailable/);
  }
});

test('Claude refuses Send controls inside another editor container while accepting matching form attributes and helper editables', async (t) => {
  for (const nested of [false, true]) {
    const app = mountClaude(t);
    const mainEditor = app.el('div', { class: 'ProseMirror', contenteditable: 'true' });
    const mainDisabledSend = app.el('button', { 'data-testid': 'send-button' });
    mainDisabledSend.disabled = true;
    const mainBox = app.el('div', { 'data-testid': 'main-composer' }, [mainEditor, mainDisabledSend]);

    const otherEditor = app.el('div', { class: 'ProseMirror', contenteditable: 'true' });
    const otherSend = app.el('button', { 'data-testid': 'send-button' });
    const otherBox = app.el('div', {}, [otherEditor, otherSend]);

    if (nested) {
      mainBox.appendChild(otherBox);
      app.body.replaceChildren(mainBox);
    } else {
      app.body.replaceChildren(mainBox, otherBox);
    }
    app.start();

    assert.equal((await app.send('Do not click other editor Send')).ok, true);
    await app.advance(2000);
    assert.equal(otherSend.clicks, 0);
    assert.equal(enterCount(mainEditor), 0);
    assert.match(app.done()[0]?.payload as string, /error\.send_action_unavailable/);
  }

  const app = mountClaude(t);
  const editor = app.el('div', { class: 'ProseMirror', contenteditable: 'true' });
  const helperEditable = app.el('div', { class: 'ProseMirror', contenteditable: 'true' });
  const ownForm = app.el('form', {}, [editor, helperEditable]);
  const externalBoundSend = app.el('button', { 'aria-label': 'Send message' });
  externalBoundSend.form = ownForm;
  app.body.replaceChildren(ownForm, externalBoundSend);
  app.start();

  assert.equal((await app.send('External form-bound Send')).ok, true);
  await app.advance(800);
  assert.equal(externalBoundSend.clicks, 1);
  assert.equal(enterCount(editor), 0);
});

test('Claude blocks the Enter fallback when an identified Send button is disabled via aria-disabled across locales', async (t) => {
  for (const attrs of [
    { 'data-testid': 'send-button', 'aria-disabled': 'true' },
    { 'aria-label': 'Envoyer', 'aria-disabled': 'true' },
    { 'aria-label': 'संदेश भेजें', 'aria-disabled': 'true' },
  ] as const) {
    const app = mountClaude(t);
    const editor = app.el('div', { class: 'ProseMirror', contenteditable: 'true' });
    const sendBtn = app.el('button', attrs);
    app.body.replaceChildren(editor, sendBtn);
    app.start();

    assert.equal((await app.send('Blocked by aria-disabled Send')).ok, true);
    await app.advance(2000);
    assert.equal(sendBtn.clicks, 0);
    assert.equal(enterCount(editor), 0);
    assert.match(app.done()[0]?.payload as string, /error\.send_action_unavailable/);
    assert.equal((await app.queryState()).submission, 'not_submitted');
  }
});

test('Claude blocks the Enter fallback when an unrecognized visible fieldset button is disabled or has aria-haspopup="false"', async (t) => {
  for (const attrs of [
    { 'aria-label': 'Wyślij wiadomość', 'aria-disabled': 'true' },
    { 'aria-label': 'Wyślij wiadomość', 'aria-haspopup': 'false', 'aria-disabled': 'true' },
  ] as const) {
    const app = mountClaude(t);
    const editor = app.el('div', { class: 'ProseMirror', contenteditable: 'true' });
    const unknownBtn = app.el('button', attrs);
    app.body.replaceChildren(app.el('fieldset', {}, [editor, unknownBtn]));
    app.start();

    assert.equal((await app.send('Blocked by composer control')).ok, true);
    await app.advance(2000);
    assert.equal(unknownBtn.clicks, 0);
    assert.equal(enterCount(editor), 0);
    assert.match(app.done()[0]?.payload as string, /error\.send_action_unavailable/);
    assert.equal((await app.queryState()).submission, 'not_submitted');
  }
});

test('Claude presses Enter at most once when disabled controls are menus, hidden, or outside the fieldset', async (t) => {
  for (const popup of ['menu', 'true', 'listbox', 'dialog'] as const) {
    const app = mountClaude(t);
    const editor = app.el('div', { class: 'ProseMirror', contenteditable: 'true' });
    const disabledMenu = app.el('button', { 'aria-label': 'Model selector', 'aria-haspopup': popup });
    disabledMenu.disabled = true;
    const hiddenDisabled = app.el('button', { 'aria-label': 'Hidden action' });
    hiddenDisabled.disabled = true;
    hiddenDisabled.style.display = 'none';
    const enabledUnknownSend = app.el('button', { 'aria-label': 'Wyślij wiadomość' });
    const outsideDisabledSidebar = app.el('button', { 'aria-label': 'Sidebar upgrade' });
    outsideDisabledSidebar.disabled = true;

    app.body.replaceChildren(
      outsideDisabledSidebar,
      app.el('fieldset', {}, [editor, disabledMenu, hiddenDisabled, enabledUnknownSend]),
    );
    app.start();

    assert.equal((await app.send(`Enter allowed with popup=${popup}`)).ok, true);
    await app.advance(2000);
    assert.equal(enabledUnknownSend.clicks, 0);
    assert.equal(enterCount(editor), 1);

    await app.advance(15_000);
    assert.equal(enterCount(editor), 1);
    assert.match(app.done()[0]?.payload as string, /error\.send_unconfirmed/);
    assert.equal((await app.queryState()).submission, 'uncertain');
  }
});

test('Claude recognizes localized Stop button labels for busy detection, completion holdback, and scoped STOP_GENERATION', async (t) => {
  const stopLabels = ['Stop Response', 'Stop response', 'Stop', '停止回應', '停止', '回答を停止', '응답 중지', 'Antwort stoppen', '停止回覆', 'Arrêter la réponse'];
  for (const stopLabel of stopLabels) {
    const app = mountClaude(t);
    const editor = app.el('div', { class: 'ProseMirror', contenteditable: 'true' });
    const sendBtn = app.el('button', { 'data-testid': 'send-button' });
    const fieldset = app.el('fieldset', {}, [editor, sendBtn]);
    app.body.replaceChildren(fieldset);
    app.start();

    const unrelated = app.el('button', { 'aria-label': '回答を停止' });
    app.body.replaceChildren(app.el('form', {}, [unrelated]), fieldset);
    const preExistingStop = app.el('button', { 'aria-label': stopLabel });
    fieldset.appendChild(preExistingStop);
    const blocked = await app.send('While busy');
    assert.equal(blocked.ok, false);
    assert.match(blocked.error as string, /error\.response_in_progress/);
    preExistingStop.remove();

    assert.equal((await app.send(`Prompt (${stopLabel})`)).ok, true);
    await app.advance(800);
    assert.equal(sendBtn.clicks, 1);

    const activeStop = app.el('button', { 'aria-label': stopLabel });
    activeStop.addEventListener('click', () => activeStop.remove());
    fieldset.appendChild(activeStop);
    const reply = app.el('div', { class: 'font-claude-response' });
    reply.textContent = 'Partial streamed text';
    app.body.appendChild(reply);
    app.mutate();

    await app.advance(12_000);
    assert.equal(app.done().length, 0, `${stopLabel} must hold back completion while active`);

    assert.equal((await app.stop()).ok, true);
    assert.equal(unrelated.clicks, 0);
    assert.equal(activeStop.clicks, 1, `STOP_GENERATION must click ${stopLabel}`);
  }
});

test('Claude holds back completion while data-is-streaming="true" and finalizes once data-is-streaming="false"', async (t) => {
  const app = mountClaude(t);
  const editor = app.el('div', { class: 'ProseMirror', contenteditable: 'true' });
  const sendBtn = app.el('button', { 'data-testid': 'send-button' });
  const historicalDone = app.el('div', { 'data-is-streaming': 'false' }, [
    Object.assign(app.el('div', { class: 'font-claude-response' }), { textContent: 'Old answer' }),
  ]);
  app.body.replaceChildren(historicalDone, app.el('fieldset', {}, [editor, sendBtn]));
  app.start();

  assert.equal((await app.send('Stream check')).ok, true);
  await app.advance(800);

  const replyBody = app.el('div', { class: 'font-claude-response' });
  replyBody.textContent = 'Streaming answer';
  const streamContainer = app.el('div', { 'data-is-streaming': 'true' }, [replyBody]);
  app.body.appendChild(streamContainer);
  app.mutate();

  await app.advance(12_000);
  assert.equal(app.done().length, 0, 'data-is-streaming="true" must hold back completion');

  streamContainer.setAttribute('data-is-streaming', 'false');
  replyBody.textContent = 'Completed answer';
  app.mutate();
  await app.advance(5000);
  assert.equal(app.done().length, 1);
  assert.equal(app.done()[0]?.payload, 'Completed answer');
});

test('Claude ignores hidden Stop buttons when checking generation status, completing replies, or clicking Stop', async (t) => {
  for (const hiddenKind of ['display-none', 'visibility-hidden', 'opacity-zero', 'zero-rects'] as const) {
    const app = mountClaude(t);
    const editor = app.el('div', { class: 'ProseMirror', contenteditable: 'true' });
    const sendBtn = app.el('button', { 'data-testid': 'send-button' });
    const hiddenStop = app.el('button', { 'aria-label': 'Stop' });
    if (hiddenKind === 'display-none') hiddenStop.style.display = 'none';
    if (hiddenKind === 'visibility-hidden') hiddenStop.style.visibility = 'hidden';
    if (hiddenKind === 'opacity-zero') hiddenStop.style.opacity = '0';
    if (hiddenKind === 'zero-rects') hiddenStop.rects = 0;

    const fieldset = app.el('fieldset', {}, [editor, sendBtn, hiddenStop]);
    app.body.replaceChildren(fieldset);
    app.start();

    // A CSS-hidden Stop button must not block sending with error.response_in_progress
    const ack = await app.send(`Prompt with ${hiddenKind} Stop`);
    assert.equal(ack.ok, true, `Hidden Stop (${hiddenKind}) falsely blocked SEND_MESSAGE`);
    await app.advance(800);
    assert.equal(sendBtn.clicks, 1);

    // While a visible Stop button appears, completion is held back; hiding it via CSS lets RESPONSE_DONE fire
    const liveStop = app.el('button', { 'aria-label': 'Stop response' });
    fieldset.appendChild(liveStop);
    const reply = app.el('div', { class: 'font-claude-response' });
    reply.textContent = 'Answer text';
    app.body.appendChild(reply);
    app.mutate();

    await app.advance(6000);
    assert.equal(app.done().length, 0);

    if (hiddenKind === 'display-none') liveStop.style.display = 'none';
    if (hiddenKind === 'visibility-hidden') liveStop.style.visibility = 'hidden';
    if (hiddenKind === 'opacity-zero') liveStop.style.opacity = '0';
    if (hiddenKind === 'zero-rects') liveStop.rects = 0;
    app.mutate();

    await app.advance(6000);
    assert.equal(app.done().length, 1, `Hiding Stop (${hiddenKind}) must allow RESPONSE_DONE`);
    assert.equal(app.done()[0]?.payload, 'Answer text');
  }

  // Scoped STOP_GENERATION must skip an opacity: 0 Stop button and click the visible Stop button
  const app = mountClaude(t);
  const editor = app.el('div', { class: 'ProseMirror', contenteditable: 'true' });
  const sendBtn = app.el('button', { 'data-testid': 'send-button' });
  const transparentStop = app.el('button', { 'aria-label': 'Stop' });
  transparentStop.style.opacity = '0';
  app.body.replaceChildren(transparentStop, app.el('fieldset', {}, [editor, sendBtn]));
  app.start();

  assert.equal((await app.send('Stop target check')).ok, true);
  await app.advance(800);
  const visibleStop = app.el('button', { 'aria-label': 'Stop' });
  visibleStop.addEventListener('click', () => visibleStop.remove());
  app.body.appendChild(visibleStop);

  assert.equal((await app.stop()).ok, true);
  assert.equal(transparentStop.clicks, 0);
  assert.equal(visibleStop.clicks, 1);
});

test('Claude Enter fallback ignores disabled Send controls that are hidden or belong to another form, fieldset, or editor', async (t) => {
  const cases = [
    'hidden-display-none',
    'hidden-opacity-zero',
    'foreign-form',
    'foreign-fieldset',
    'explicit-foreign-form-attr',
    'other-editor-container',
  ] as const;

  for (const kind of cases) {
    const app = mountClaude(t);
    const editor = app.el('div', { class: 'ProseMirror', contenteditable: 'true' });
    const ownSend = app.el('button', { 'aria-label': 'Wyślij wiadomość' });

    if (kind === 'other-editor-container') {
      const ownBox = app.el('div', {}, [editor, ownSend]);
      const otherEditor = app.el('div', { class: 'ProseMirror', contenteditable: 'true' });
      const otherDisabledSend = app.el('button', { 'data-testid': 'send-button' });
      otherDisabledSend.disabled = true;
      const otherBox = app.el('div', {}, [otherEditor, otherDisabledSend]);
      app.body.replaceChildren(ownBox, otherBox);
    } else {
      const ownFieldset = app.el('fieldset', {}, [editor, ownSend]);
      const ownForm = app.el('form', {}, [ownFieldset]);
      const unrelatedDisabled = app.el('button', {
        'aria-label': kind === 'explicit-foreign-form-attr' ? 'Other action' : 'Send',
      });
      unrelatedDisabled.disabled = true;

      if (kind === 'hidden-display-none') {
        unrelatedDisabled.style.display = 'none';
        ownFieldset.appendChild(unrelatedDisabled);
        app.body.replaceChildren(ownForm);
      } else if (kind === 'hidden-opacity-zero') {
        unrelatedDisabled.style.opacity = '0';
        app.body.replaceChildren(ownForm, unrelatedDisabled);
      } else if (kind === 'foreign-form') {
        app.body.replaceChildren(ownForm, app.el('form', {}, [unrelatedDisabled]));
      } else if (kind === 'foreign-fieldset') {
        app.body.replaceChildren(ownForm, app.el('fieldset', {}, [unrelatedDisabled]));
      } else {
        const otherForm = app.el('form');
        unrelatedDisabled.form = otherForm;
        ownFieldset.appendChild(unrelatedDisabled);
        app.body.replaceChildren(ownForm, otherForm);
      }
    }

    app.start();
    assert.equal((await app.send(`Prompt (${kind})`)).ok, true);
    await app.advance(2000);
    assert.equal(ownSend.clicks, 0);
    assert.equal(enterCount(editor), 1, `Disabled control (${kind}) falsely blocked Enter fallback`);
  }
});

test('Claude keeps the Enter fallback blocked by its disabled Send in an actions-only fieldset of the same form', async (t) => {
  for (const other of ['none', 'opaque', 'transparent', 'aria-hidden', 'inert', 'read-only', 'not editable'] as const) {
    const actionsHoldAnotherEditor = other !== 'none';
    const app = mountClaude(t);
    const editor = app.el('div', { class: 'ProseMirror', contenteditable: 'true' });
    const disabledSend = app.el('button', { 'aria-label': 'Send message' });
    disabledSend.disabled = true;
    const otherEditor = app.el('div', { class: 'ProseMirror', contenteditable: 'true' });
    // A composer fading out, hidden from assistive technology or not taking
    // text is still laid out, so it still owns its controls.
    if (other === 'transparent') otherEditor.style.opacity = '0';
    if (other === 'aria-hidden') otherEditor.setAttribute('aria-hidden', 'true');
    if (other === 'inert') otherEditor.setAttribute('inert', '');
    if (other === 'read-only') otherEditor.setAttribute('aria-readonly', 'true');
    // ProseMirror marks an editor that stops taking text contenteditable="false".
    if (other === 'not editable') otherEditor.setAttribute('contenteditable', 'false');
    const actions = actionsHoldAnotherEditor ? [otherEditor, disabledSend] : [disabledSend];
    app.body.replaceChildren(app.el('form', {}, [editor, app.el('fieldset', {}, actions)]));
    app.start();

    assert.equal((await app.send('Wait for Send')).ok, true);
    await app.advance(2000);
    assert.equal(disabledSend.clicks, 0);
    if (actionsHoldAnotherEditor) {
      // That fieldset is another editor's composer, so its Send says nothing about this one.
      assert.equal(enterCount(editor), 1, `Send beside a ${other} editor blocked the Enter fallback`);
    } else {
      assert.equal(enterCount(editor), 0);
      assert.match(app.done()[0]?.payload as string, /error\.send_action_unavailable/);
      assert.equal((await app.queryState()).submission, 'not_submitted');
    }
  }
});
