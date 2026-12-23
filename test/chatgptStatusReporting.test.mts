import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import test, { type TestContext } from 'node:test';
import ts from 'typescript-legacy';

import { connectionForStatusReport } from '../src/background/providerTabOwnership.ts';
import {
  CHATGPT_ACCOUNT_SELECTOR,
  CHATGPT_FOLLOW_UP_LABELS,
  CHATGPT_PROFILE_MENU_LABELS,
  CHATGPT_STOP_LABELS,
} from '../src/content/chatgptDom.ts';
import type { AIConnection, AIProvider } from '../src/shared/types.ts';
import { CHATGPT_IDLE_ACTION_LABELS, CHATGPT_SETTINGS_BUTTON_LABELS } from './fixtures/chatgptCatalogLabels.ts';
import { matchesSelector } from './helpers/cssSelectors.mts';

// Exercise the actual ChatGPT entry point and content engine without reading a
// browser session. Only synthetic account controls and composer nodes are used.
function content(t: TestContext) {
  let now = 0;
  let timerId = 0;
  const timers = new Map<number, { callback: () => void; at: number; interval?: number }>();
  function schedule(callback: () => void, delay: number, repeat = false) {
    const id = ++timerId;
    timers.set(id, { callback, at: now + delay, interval: repeat ? delay : undefined });
    return id;
  }
  const clock = {
    setTimeout: (callback: () => void, delay: number) => schedule(callback, delay),
    setInterval: (callback: () => void, delay: number) => schedule(callback, delay, true),
    clearTimeout: (id: number) => { timers.delete(id); },
    clearInterval: (id: number) => { timers.delete(id); },
  };
  function tick(ms: number) {
    const until = now + ms;
    while (true) {
      const next = [...timers].filter(([, timer]) => timer.at <= until)
        .sort(([idA, a], [idB, b]) => a.at - b.at || idA - idB)[0];
      if (!next) break;
      const [id, timer] = next;
      now = timer.at;
      if (timer.interval !== undefined) timer.at += timer.interval;
      else timers.delete(id);
      timer.callback();
    }
    now = until;
  }
  class Control {
    id = '';
    tagName = 'DIV';
    isContentEditable = true;
    disabled = false;
    readOnly = false;
    visible = true;
    opacity = '1';
    proseMirror = false;
    explicitComposer = false;
    currentComposerForm = false;
    gated = false;
    // The selector of the dictation or recording bar that holds the control, if any.
    bar: string | null = null;
    form: Control | null = null;
    children: Control[] = [];
    attributes: Record<string, string> = {};
    // Selectors also read the id, class and contenteditable attributes behind these properties.
    getAttribute(name: string): string | null {
      if (name in this.attributes) return this.attributes[name];
      if (name === 'id') return this.id || null;
      if (name === 'class') return this.proseMirror ? 'ProseMirror' : null;
      if (name === 'contenteditable') return this.isContentEditable && this.tagName === 'DIV' ? 'true' : null;
      return null;
    }
    hasAttribute(name: string) { return this.getAttribute(name) !== null; }
    get isConnected() { return nodes.includes(this); }
    getClientRects() { return this.visible ? [{}] : []; }
    closest(selector: string): unknown {
      if (this.bar && selector.split(',').some(part => part.trim() === this.bar)) return this;
      if (selector === 'form') return this.form;
      if (selector.includes('[inert]')) return this.gated || this.form?.gated ? this : null;
      if (selector.includes('form[data-chatgpt-composer]') && this.currentComposerForm) return this;
      if (selector.includes('[data-testid*="composer"]')) return this.explicitComposer ? this : null;
      return null;
    }
    querySelector(selector: string) {
      return this.children.find(child => matchesSelector(child, selector)) ?? null;
    }
  }
  const nodes: Control[] = [];
  const queries: string[] = [];
  const listeners = new Set<Function>();
  let mutate: Function = () => {};
  let reports = 0;
  let rejectNextReport = false;
  let connection: AIConnection = { provider: 'chatgpt', status: 'checking', tabId: 1 };
  const window = {
    ...clock,
    getComputedStyle: (element: Control) => ({ display: element.visible ? 'block' : 'none', visibility: 'visible', opacity: element.opacity }),
  } as any;
  const context = vm.createContext({
    window, ...clock, Date: class extends Date { static now() { return now; } },
    HTMLElement: Control,
    document: { body: {}, querySelectorAll: (selector: string) => {
      queries.push(selector);
      return nodes.filter(node => matchesSelector(node, selector));
    } },
    MutationObserver: class {
      constructor(callback: Function) { mutate = callback; }
      observe() {}
      disconnect() {}
    },
    chrome: { runtime: {
      id: 'test',
      sendMessage: async (message: any) => {
        if (message.action !== 'STATUS_REPORT') return;
        reports++;
        if (rejectNextReport) { rejectNextReport = false; throw new Error('worker unavailable'); }
        connection = connectionForStatusReport(connection, message.provider, 1, message.payload.loggedIn);
      },
      onMessage: { addListener: (listener: Function) => listeners.add(listener), removeListener: (listener: Function) => listeners.delete(listener) },
    } },
  });
  const cache = new Map<string, any>();
  function load(file: string): any {
    if (cache.has(file)) return cache.get(file);
    const module = { exports: {} };
    cache.set(file, module.exports);
    const code = ts.transpileModule(readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    vm.runInContext(`(function(require, module, exports) {${code}\n})`, context)(
      (relative: string) => load(path.resolve(path.dirname(file), `${relative}.ts`)), module, module.exports,
    );
    return module.exports;
  }
  function inject() {
    cache.clear();
    load(fileURLToPath(new URL('../src/content/chatgpt.ts', import.meta.url)));
  }
  function control(options: Partial<Control>) { return Object.assign(new Control(), options); }
  t.after(() => window.__multiAiChat_chatgpt?.dispose());
  return {
    control, nodes, tick, inject,
    mutate: () => mutate(),
    account: (visible = true) => nodes.push(control({ tagName: 'BUTTON', visible, attributes: { 'data-testid': 'accounts-profile-button' } })),
    profileMenu: (visible = true, label = 'Open profile menu') => {
      const button = control({ tagName: 'BUTTON', visible, attributes: { 'aria-label': label, 'aria-haspopup': 'menu' } });
      nodes.push(button);
      return button;
    },
    remove: (node: Control) => { nodes.splice(nodes.indexOf(node), 1); },
    accountScans: () => queries.filter(selector => selector === CHATGPT_ACCOUNT_SELECTOR).length,
    prompt: (options: Partial<Control> = {}) => {
      const input = control({ id: 'prompt-textarea', ...options });
      nodes.push(input);
      return input;
    },
    markdownComposer: (options: Partial<Control> = {}) => {
      const input = control({
        proseMirror: true,
        currentComposerForm: true,
        attributes: { 'data-composer-markdown': '', role: 'textbox' },
        ...options,
      });
      nodes.push(input);
      return input;
    },
    login: (visible = true) => nodes.push(control({ tagName: 'BUTTON', visible, attributes: { 'data-testid': 'login-button' } })),
    // The composer's primary action, which ChatGPT relabels and retypes in place.
    primaryAction: () => {
      const button = control({ tagName: 'BUTTON', currentComposerForm: true, attributes: { 'data-composer-primary-action': '' } });
      nodes.push(button);
      return (type: 'submit' | 'button', label: string, bar: string | null = null) => {
        button.attributes = { 'data-composer-primary-action': '', type, 'aria-label': label };
        button.bar = bar;
      };
    },
    send: async (text: string) => {
      let reply: any;
      for (const listener of listeners) {
        listener({ action: 'SEND_MESSAGE', provider: 'chatgpt', requestId: 'request', workflowId: 'workflow', payload: { text } },
          {}, (value: any) => { reply = value; });
      }
      for (let i = 0; i < 20 && reply === undefined; i++) await Promise.resolve();
      return reply;
    },
    // The panel cancelling the request above, which ends it however far it got.
    cancel: () => {
      for (const listener of listeners) {
        listener({ action: 'STOP_GENERATION', provider: 'chatgpt', requestId: 'request', workflowId: 'workflow' }, {}, () => {});
      }
    },
    status: () => connection.status,
    reports: () => reports,
    listeners: () => listeners.size,
    rejectReport: () => { rejectNextReport = true; },
    resetWorker: () => { connection = { provider: 'chatgpt', status: 'checking', tabId: 1 }; },
    probe: (provider: AIProvider = 'chatgpt') => {
      let reply: any;
      for (const listener of listeners) listener({ action: 'CHECK_STATUS', provider }, {}, (value: any) => { reply = value; });
      return reply;
    },
  };
}

test('an authenticated ChatGPT account with a usable composer reports Ready', t => {
  const app = content(t);
  app.account();
  app.prompt();
  app.inject();
  assert.equal(app.status(), 'connected');
});

test('the current Open profile menu control with a usable composer reports Ready', t => {
  const app = content(t);
  app.profileMenu();
  app.prompt();
  app.inject();
  assert.equal(app.status(), 'connected');
});

// Issue #124: ChatGPT translates the profile menu label and the button has no test ID.
test('a profile menu in a non-English ChatGPT interface with a usable composer reports Ready', t => {
  for (const label of ['プロフィールメニューを開く', '프로필 메뉴 열기', 'Profilmenü öffnen', '開啟個人檔案選單', '打开个人资料菜单', 'فتح قائمة الملف الشخصي']) {
    const app = content(t);
    app.profileMenu(true, label);
    app.prompt();
    app.inject();
    assert.equal(app.status(), 'connected', label);
  }
});

test('the button a signed-out page labels Open settings is not account evidence in any language', t => {
  const app = content(t);
  const button = app.profileMenu(true, 'Open settings');
  app.prompt();
  app.inject();
  app.tick(30000);
  assert.equal(app.status(), 'checking');
  // The same button relabeled in place, as when the account state changes without a reload.
  for (const label of CHATGPT_SETTINGS_BUTTON_LABELS) {
    button.attributes['aria-label'] = 'プロフィールメニューを開く';
    app.mutate();
    assert.equal(app.status(), 'connected', label);
    button.attributes['aria-label'] = label;
    app.mutate();
    assert.equal(app.status(), 'checking', label);
  }
});

test('every profile menu label identifies the account on the same mounted button', t => {
  const app = content(t);
  const button = app.profileMenu(true, '');
  app.prompt();
  app.inject();
  assert.equal(app.status(), 'checking');
  for (const label of CHATGPT_PROFILE_MENU_LABELS) {
    button.attributes['aria-label'] = label;
    app.mutate();
    assert.equal(app.status(), 'connected', label);
    button.attributes['aria-label'] = '';
    app.mutate();
    assert.equal(app.status(), 'checking', label);
  }
});

test('the account control found last is reused until it leaves the page', t => {
  const app = content(t);
  const button = app.profileMenu(true, 'プロフィールメニューを開く');
  app.prompt();
  app.inject();
  assert.equal(app.status(), 'connected');
  const scans = app.accountScans();
  for (let i = 0; i < 5; i++) app.mutate();
  app.tick(30000);
  assert.equal(app.accountScans(), scans, 'no page scan while the found control stays');
  assert.equal(app.status(), 'connected');
  app.remove(button);
  app.mutate();
  assert.equal(app.status(), 'checking');
  assert.ok(app.accountScans() > scans);
  app.profileMenu(true, 'プロフィールメニューを開く');
  app.mutate();
  assert.equal(app.status(), 'connected');
});

test('a status report scans the page for the account control at most once', t => {
  const app = content(t);
  app.prompt();
  app.inject();
  for (let i = 0; i < 3; i++) {
    const before = app.accountScans();
    app.mutate();
    assert.equal(app.accountScans() - before, 1);
  }
  assert.equal(app.status(), 'checking');
});

test('the current profile menu and ProseMirror inside the current composer form report Ready', t => {
  const app = content(t);
  app.profileMenu();
  app.markdownComposer();
  app.inject();
  assert.equal(app.status(), 'connected');
});

test('a current profile menu rejects marker-only, unrelated, disabled, read-only or hidden editors', t => {
  const cases: Array<[string, Partial<ReturnType<ReturnType<typeof content>['control']>>]> = [
    ['marker-only editor outside the current composer form', { currentComposerForm: false }],
    ['unrelated ProseMirror editor', { currentComposerForm: false, attributes: { role: 'textbox' } }],
    ['disabled marked editor', { disabled: true }],
    ['read-only marked editor', { readOnly: true }],
    ['hidden marked editor', { visible: false }],
  ];
  for (const [name, options] of cases) {
    const app = content(t);
    app.profileMenu();
    app.markdownComposer(options);
    app.inject();
    app.tick(30000);
    assert.equal(app.status(), 'checking', name);
  }
});

test('the current Open profile menu control without a usable composer remains Checking', t => {
  const app = content(t);
  app.profileMenu();
  app.inject();
  app.tick(30000);
  assert.equal(app.status(), 'checking');
});

test('a guest composer alone is not authentication evidence', t => {
  const app = content(t);
  app.prompt();
  app.inject();
  assert.equal(app.status(), 'checking');
});

test('a signed-out ChatGPT page with a guest composer reports Sign in', t => {
  const app = content(t);
  app.prompt();
  app.login();
  app.inject();
  assert.equal(app.status(), 'login-required');
});

test('a visible link to the login or signup page reports Sign in', t => {
  const statusWithLink = (href: string, visible = true) => {
    const app = content(t);
    app.profileMenu(true, 'プロフィールメニューを開く');
    app.prompt();
    app.nodes.push(app.control({ tagName: 'A', visible, attributes: { href } }));
    app.inject();
    return app.status();
  };
  for (const href of ['/auth/login', '/auth/login?next=%2F', '/auth/signup']) {
    assert.equal(statusWithLink(href), 'login-required', href);
  }
  // A signed-in page can link to the logout page, and a hidden link is no evidence.
  assert.equal(statusWithLink('/auth/logout'), 'connected');
  assert.equal(statusWithLink('/auth/login', false), 'connected');
});

// While a reply streams, ChatGPT's primary action is Stop, or Queue or Steer once the
// composer holds text. Clicking Queue or Steer would send that text, so a prompt that
// arrives then must be refused before it is typed, in every language.
test('a ChatGPT prompt is refused while the composer offers Stop, Queue or Steer in any language', async t => {
  const app = content(t);
  app.profileMenu();
  app.markdownComposer();
  const relabel = app.primaryAction();
  relabel('button', 'Stop');
  app.inject();
  assert.equal(app.status(), 'connected');
  const inProgress = /"key":"error\.response_in_progress"/;
  for (const [type, labels] of [['button', CHATGPT_STOP_LABELS], ['submit', CHATGPT_FOLLOW_UP_LABELS]] as const) {
    for (const label of labels) {
      relabel(type, label);
      const reply = await app.send('COMPOSER_FIXTURE_OK');
      assert.equal(reply?.ok, false, label);
      assert.match(reply.error, inProgress, label);
    }
  }
  // The send buttons of the dictation and recording bars read Stop during a reply too.
  for (const bar of ['[data-dictation-recording-controls]', '[data-testid="audio-attachment-recording"]']) {
    relabel('button', '停止', bar);
    const reply = await app.send('COMPOSER_FIXTURE_OK');
    assert.equal(reply?.ok, false, bar);
    assert.match(reply.error, inProgress, bar);
  }
  // No state of the button while no reply streams holds the prompt back, even as a
  // submit button.
  for (const label of CHATGPT_IDLE_ACTION_LABELS) {
    relabel('submit', label);
    const reply = await app.send('COMPOSER_FIXTURE_OK');
    assert.doesNotMatch(String(reply?.error ?? ''), inProgress, label);
    app.cancel();
  }
});

test('an unknown DOM never expires into Sign in without logout evidence', t => {
  const app = content(t);
  app.inject();
  app.tick(30000);
  assert.equal(app.status(), 'checking');
});

test('delayed hydration and SPA composer remount recover without stale Sign in', t => {
  const app = content(t);
  app.inject();
  app.tick(3000);
  assert.equal(app.status(), 'checking');
  app.account();
  const input = app.prompt();
  app.mutate();
  assert.equal(app.status(), 'connected');
  app.nodes.splice(app.nodes.indexOf(input), 1);
  app.mutate();
  app.tick(3000);
  assert.equal(app.status(), 'checking');
  app.prompt();
  app.mutate();
  assert.equal(app.status(), 'connected');
});

test('an authenticated fallback editor in a form with composer-submit-button is recognized', t => {
  const app = content(t);
  app.account();
  app.prompt({ visible: false });
  const form = app.control({ children: [app.control({ id: 'composer-submit-button', tagName: 'BUTTON', disabled: true })] });
  app.nodes.push(app.control({ proseMirror: true, form }));
  app.inject();
  assert.equal(app.status(), 'connected');
});

test('an account control does not make a disabled, read-only, inert, hidden or noneditable composer Ready', t => {
  for (const options of [
    { disabled: true }, { readOnly: true }, { gated: true }, { visible: false }, { opacity: '0' }, { isContentEditable: false },
  ]) {
    const app = content(t);
    app.account();
    app.prompt(options);
    app.inject();
    app.tick(3000);
    assert.equal(app.status(), 'checking');
  }
});

test('hidden login controls do not override an authenticated composer', t => {
  const app = content(t);
  app.account();
  app.prompt();
  app.login(false);
  app.inject();
  assert.equal(app.status(), 'connected');
});

test('an account menu inside a collapsed sidebar still identifies an authenticated composer', t => {
  const app = content(t);
  app.account(false);
  app.prompt();
  app.inject();
  assert.equal(app.status(), 'connected');
});

test('a translated profile menu inside a collapsed sidebar still identifies an authenticated composer', t => {
  const app = content(t);
  app.profileMenu(false, 'プロフィールメニューを開く');
  app.prompt();
  app.inject();
  assert.equal(app.status(), 'connected');
});

test('visible login evidence overrides a stale mounted account control', t => {
  const app = content(t);
  app.account();
  app.prompt();
  app.login();
  app.inject();
  assert.equal(app.status(), 'login-required');
});

test('visible login evidence overrides a stale current profile-menu control', t => {
  const app = content(t);
  app.profileMenu();
  app.prompt();
  app.login();
  app.inject();
  assert.equal(app.status(), 'login-required');
});

test('visible login evidence overrides a translated profile menu', t => {
  const app = content(t);
  app.profileMenu(true, 'プロフィールメニューを開く');
  app.prompt();
  app.login();
  app.inject();
  assert.equal(app.status(), 'login-required');
});

test('page refresh and script reinjection replace listeners and report Ready again', t => {
  const app = content(t);
  app.account();
  app.prompt();
  app.inject();
  app.resetWorker();
  app.inject();
  assert.equal(app.status(), 'connected');
  assert.equal(app.listeners(), 1);
});

test('an explicit handshake reconnects a restarted worker even when the DOM is unchanged', t => {
  const app = content(t);
  app.account();
  app.prompt();
  app.inject();
  app.resetWorker();
  assert.equal(app.probe().ok, true);
  assert.equal(app.status(), 'connected');
});

test('a failed status report recovers on the existing periodic heartbeat', t => {
  const app = content(t);
  app.account();
  app.prompt();
  app.rejectReport();
  app.inject();
  assert.equal(app.status(), 'checking');
  app.tick(10000);
  assert.equal(app.status(), 'connected');
  assert.equal(app.reports(), 2);
});

test('confirmed login-required recovers when the signed-in page finishes rendering', t => {
  const app = content(t);
  app.login();
  app.inject();
  assert.equal(app.status(), 'login-required');
  app.nodes.length = 0;
  app.account();
  app.prompt();
  app.mutate();
  assert.equal(app.status(), 'connected');
});
