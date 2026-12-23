// Runtime checks for the promises in store/PRIVACY.md, the README
// "Permissions and privacy" section and docs/api-specification.md: what the
// worker sends off the device, where the HackMD token lives, what diagnostics
// contain and what the scripting permission injects.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AI_PROVIDERS } from '../src/shared/constants.ts';
import { ALL_PROVIDERS } from '../src/shared/providerSelection.ts';
import { repoRoot, sourceLoader } from './helpers/sourceModule.mts';
import { waitUntil, worker } from './helpers/workerHarness.mts';

async function flush(turns = 8): Promise<void> {
  for (let turn = 0; turn < turns; turn++) await setImmediate();
}

/** A chrome object that records every call and answers with empty results. */
function recordingChrome(calls: { path: string; args: unknown[] }[]): unknown {
  const results: Record<string, unknown> = {
    'storage.local.get': {}, 'storage.session.get': {}, 'tabs.query': [],
    'permissions.contains': false, 'scripting.getRegisteredContentScripts': [],
  };
  const values: Record<string, unknown> = { 'runtime.id': 'extension-id', 'runtime.lastError': undefined };
  const node = (at: string): unknown => new Proxy(function chromeApi() {}, {
    get(_target, key) {
      if (typeof key === 'symbol' || key === 'then') return undefined;
      const next = at ? `${at}.${key}` : key;
      return next in values ? values[next] : node(next);
    },
    apply(_target, _receiver, args: unknown[]) {
      calls.push({ path: at, args: JSON.parse(JSON.stringify(args)) as unknown[] });
      return at.endsWith('Listener') ? undefined : Promise.resolve(results[at]);
    },
  });
  return node('');
}

test('the worker confines chrome.storage.local to trusted extension pages when it starts', async t => {
  // PRIVACY.md: "The HackMD token is confined to trusted extension pages so provider content scripts cannot read it."
  const calls: { path: string; args: unknown[] }[] = [];
  const timers = new Set<ReturnType<typeof setTimeout>>();
  t.after(() => { for (const timer of timers) clearTimeout(timer); });
  let requests = 0;
  sourceLoader({
    chrome: recordingChrome(calls), URL, crypto, TextEncoder, AbortSignal, DOMException,
    fetch: () => { requests++; return new Promise(() => {}); },
    setTimeout: (callback: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => {
      const timer = setTimeout(() => { timers.delete(timer); callback(...args); }, ms);
      timers.add(timer);
      return timer;
    },
    clearTimeout: (timer: ReturnType<typeof setTimeout>) => { timers.delete(timer); clearTimeout(timer); },
  }).load('src/background/service-worker.ts');
  await flush();

  const levels = calls.filter(call => call.path.endsWith('.setAccessLevel'));
  assert.ok(levels.some(call => call.path === 'storage.local.setAccessLevel'
    && (call.args[0] as { accessLevel?: string }).accessLevel === 'TRUSTED_CONTEXTS'), JSON.stringify(levels));
  // No storage area is ever opened to content scripts.
  assert.deepEqual(levels.filter(call => (call.args[0] as { accessLevel?: string }).accessLevel !== 'TRUSTED_CONTEXTS'), []);
  assert.equal(requests, 0, 'starting the worker makes no network request');
});

const TOKEN = 'hmd-token-4be1';
const publish = { action: 'PUBLISH_HACKMD', payload: { token: TOKEN, title: 'Chat title', content: '# Chat title\n\nQuestion and answers' } };

test('workflows and tab commands make no request; only a panel Publish sends the token, to api.hackmd.io', async t => {
  // PRIVACY.md: "If you never publish, nothing is sent to HackMD." "Nothing is ever sent to the developer."
  const requests: { url: string; init: RequestInit }[] = [];
  const app = worker({}, true, {}, [], {
    fetch: (async (url: string, init?: RequestInit) => {
      requests.push({ url, init: init ?? {} });
      return Response.json({ id: 'aBcDeFgHiJkLmNoPqRsT_1', publishLink: 'https://hackmd.io/@me/chat-title' });
    }) as typeof fetch,
  });
  t.after(app.close);
  await app.ready;
  await app.command({ action: 'GET_CONNECTIONS' });
  assert.equal((await app.send('free', ['chatgpt', 'claude', 'gemini', 'grok'])).ok, true);
  assert.equal((await app.send('debate')).ok, true);
  await app.command({ action: 'GET_PROVIDER_URLS' });
  assert.equal((await app.command({ action: 'RESET_PROVIDER_SESSIONS' })).ok, true);
  for (const sender of [{ tab: { id: 1, url: AI_PROVIDERS.chatgpt.url }, frameId: 0 }, { id: 'other-extension' }]) {
    assert.equal((await app.command(publish, sender)).ok, false);
  }
  assert.deepEqual(requests, []);

  const reply = await app.command(publish);
  assert.equal(reply.ok, true);
  assert.equal(requests.length, 1);
  const [{ url, init }] = requests;
  assert.equal(url, 'https://api.hackmd.io/v1/notes');
  assert.equal(init.method, 'POST');
  // "using your own token to create a note" that is "guest-readable"
  assert.equal((init.headers as Record<string, string>).Authorization, `Bearer ${TOKEN}`);
  const body = JSON.parse(String(init.body)) as Record<string, unknown>;
  assert.equal(body.title, publish.payload.title);
  assert.equal(body.content, publish.payload.content);
  assert.equal(body.readPermission, 'guest');
  // The token travels only in that header; the worker keeps no copy.
  assert.equal(String(init.body).includes(TOKEN), false);
  assert.equal(JSON.stringify([app.sent, app.broadcasts, app.local, app.session]).includes(TOKEN), false);
});

test('HackMD gives the panel only an HTTPS note link on hackmd.io', async t => {
  // docs/provider-architecture.md: publishing "only accepts HTTPS note links on hackmd.io".
  let publishLink = '';
  const app = worker({}, true, {}, [], {
    fetch: (async () => Response.json({ id: 'local_note', publishLink })) as typeof fetch,
  });
  t.after(app.close);
  await app.ready;
  publishLink = 'https://hackmd.io/@user/note';
  assert.equal((await app.command(publish)).result.publishLink, 'https://hackmd.io/@user/note');
  publishLink = 'http://hackmd.io/@user/note';
  assert.equal((await app.command(publish)).result.publishLink, 'https://hackmd.io/local_note');
});

interface FakeElement { type: unknown; props: Record<string, any>; children: unknown[] }

/** Just enough of React's hooks to run a component's effects and handlers without a DOM. */
function hookRuntime() {
  const state: unknown[] = [];
  const refs: { current: unknown }[] = [];
  const deps: (readonly unknown[] | undefined)[] = [];
  const cleanups: (void | (() => void))[] = [];
  let effects: (() => void)[] = [];
  let cursor = { state: 0, ref: 0, effect: 0 };
  let dirty = false;
  let tree: FakeElement[] = [];
  const effect = (run: () => void | (() => void), next?: readonly unknown[]) => {
    const index = cursor.effect++;
    const previous = deps[index];
    if (previous && next && next.every((value, at) => Object.is(value, previous[at]))) return;
    deps[index] = next;
    effects.push(() => { cleanups[index]?.(); cleanups[index] = run(); });
  };
  const fakeReact = {
    useState(initial: unknown) {
      const index = cursor.state++;
      if (!(index in state)) state[index] = initial;
      return [state[index], (next: unknown) => {
        state[index] = typeof next === 'function' ? (next as (value: unknown) => unknown)(state[index]) : next;
        dirty = true;
      }];
    },
    useRef(initial: unknown) {
      const index = cursor.ref++;
      refs[index] ??= { current: initial };
      return refs[index];
    },
    useEffect: effect,
    useLayoutEffect: effect,
    createElement(type: unknown, props: Record<string, unknown> | null, ...children: unknown[]) {
      const element = { type, props: props ?? {}, children: children.flat(Infinity) };
      tree.push(element);
      return element;
    },
    Fragment: 'fragment',
  };
  return {
    React: fakeReact,
    render(component: (props: object) => unknown, props: object): FakeElement[] {
      cursor = { state: 0, ref: 0, effect: 0 };
      tree = [];
      dirty = false;
      component(props);
      const pending = effects;
      effects = [];
      for (const run of pending) run();
      return tree;
    },
    get dirty() { return dirty; },
  };
}

test('Settings keeps the HackMD token only in chrome.storage.local, and Clear removes it', async () => {
  // PRIVACY.md: the token is "stored with chrome.storage.local on your device"; "You can clear the optional HackMD token in Settings."
  const local: Record<string, unknown> = { hackmd_token: 'saved-token', language: 'en' };
  const listeners = { addListener() {}, removeListener() {} };
  const runtime = hookRuntime();
  const loader = sourceLoader({
    // Only the local area exists: a write to any other area fails the save.
    chrome: {
      storage: {
        local: {
          get: async (key: string) => ({ [key]: local[key] }),
          set: async (values: Record<string, unknown>) => { Object.assign(local, values); },
          remove: async (key: string) => { delete local[key]; },
        },
      },
      permissions: { contains: async () => false, request: async () => false, onAdded: listeners, onRemoved: listeners },
    },
    window: { setTimeout: () => 0, clearTimeout() {} },
    document: { activeElement: null },
    navigator: { language: 'en' },
    HTMLElement: class {},
  }, { react: runtime.React, 'src/shared/theme': { THEME_MODES: ['system', 'light', 'dark'] } });
  const SettingsModal = loader.load('src/sidepanel/components/SettingsModal.tsx').default as (props: object) => unknown;
  const { t } = loader.load('src/shared/i18n.ts') as { t: (key: string) => string };
  const props = {
    isOpen: true, locale: 'en', onLocaleChange() {}, theme: 'system', onThemeChange() {},
    standbyProvider: 'meta', onStandbyChange: async () => {}, providerSelectionDisabled: false, onClose() {},
  };
  let tree = runtime.render(SettingsModal, props);
  const settle = async () => {
    for (let turn = 0; turn < 20; turn++) {
      await setImmediate();
      if (runtime.dirty) tree = runtime.render(SettingsModal, props);
    }
  };
  const input = () => tree.find(element => element.type === 'input' && element.props.id === 'hackmd-token')!;
  const button = (label: string) => tree.find(element => element.type === 'button' && element.children.includes(t(label)))!;

  await settle();
  assert.equal(input().props.value, 'saved-token');
  button('settings.clear').props.onClick();
  await settle();
  assert.equal(local.hackmd_token ?? '', '');
  assert.equal(input().props.value, '');

  input().props.onChange({ target: { value: 'new-token' } });
  await settle();
  button('settings.save').props.onClick();
  await settle();
  assert.equal(local.hackmd_token, 'new-token');
  assert.deepEqual(Object.keys(local).filter(key => JSON.stringify(local[key]).includes('new-token')), ['hackmd_token']);
});

test('workflow diagnostics carry no prompt, answer or error text', async t => {
  // docs/api-specification.md, WorkflowDiagnosticPayload: "Must never contain prompts, provider response text, cookies, or credentials."
  const app = worker({}, false);
  t.after(app.close);
  await app.ready;
  const running = app.send('debate', undefined, { text: 'PROMPT-7f3a private question' });
  await waitUntil(() => app.sent.length === 1, 'opening argument');
  app.complete(app.sent[0], 'ANSWER-91c2 private reply');
  await waitUntil(() => app.sent.length === 2, 'second argument');
  app.fail(app.sent[1], '[Error: ERROR-55d0 quoted PROMPT-7f3a back]');
  await waitUntil(() => app.broadcasts.some(message => message.action === 'STEP_RECOVERY_REQUIRED'), 'manual recovery');
  const recovery = app.broadcasts.find(message => message.action === 'STEP_RECOVERY_REQUIRED')!.payload;
  await app.command({ action: 'RESOLVE_STEP_RECOVERY', payload: { ...recovery, action: 'cancel' } });
  await running;

  const diagnostics = app.broadcasts.filter(message => message.action === 'WORKFLOW_DIAGNOSTIC');
  const stages = new Set(diagnostics.map(message => message.payload.stage));
  for (const stage of ['prompt_constructed', 'response_extracted', 'turn_completed', 'recovery_required']) assert.ok(stages.has(stage), stage);
  const recorded = JSON.stringify(diagnostics);
  for (const text of ['PROMPT-7f3a', 'ANSWER-91c2', 'ERROR-55d0']) assert.equal(recorded.includes(text), false, text);
});

interface ManifestScript { matches: string[]; js: string[] }
const manifest = JSON.parse(readFileSync(path.join(repoRoot, 'public/manifest.json'), 'utf8')) as { content_scripts: ManifestScript[] };
const matches = (pattern: string, url: string) => new URL(url).href.startsWith(pattern.replace(/\*$/, ''));

test('re-injection uses only the packaged content script for that page, and the document probe reads nothing', async t => {
  // README: "Re-injects only the extension's packaged content scripts ...; no remote code is executed".
  const app = worker({ standbyProvider: 'grok' }); // Meta active with site access, Grok on standby
  t.after(app.close);
  await app.ready;
  for (const provider of ALL_PROVIDERS) app.failStatusProbe(provider, 'Could not establish connection. Receiving end does not exist.');
  await app.command({ action: 'GET_CONNECTIONS' });
  await flush();
  const tabUrls = new Map(ALL_PROVIDERS.map((provider, index) => [index + 1, AI_PROVIDERS[provider].url]));
  const declared: ManifestScript[] = [
    ...manifest.content_scripts,
    ...app.dynamicScripts.map(script => ({ matches: [...script.matches ?? []], js: [...script.js ?? []] })),
  ];
  const injections = app.scriptExecutions.filter(item => item.files);
  const injectedTabs = new Set<number>();
  for (const injection of injections) {
    const url = tabUrls.get(injection.target.tabId)!;
    injectedTabs.add(injection.target.tabId);
    const expected = declared.filter(script => script.matches.some(pattern => matches(pattern, url))).flatMap(script => script.js);
    assert.deepEqual([...injection.files], expected, url);
    for (const file of injection.files) assert.ok(existsSync(path.join(repoRoot, 'dist', file)), file);
  }
  // Every active provider page lost its receiver, including the optional Meta page.
  for (const provider of ['chatgpt', 'claude', 'gemini', 'meta'] as const) {
    assert.ok(injectedTabs.has(ALL_PROVIDERS.indexOf(provider) + 1), provider);
  }

  // A normal check and send identify each page's document with a no-op script.
  for (const provider of ALL_PROVIDERS) app.failStatusProbe(provider);
  await app.command({ action: 'GET_CONNECTIONS' });
  assert.equal((await app.send('free', ['chatgpt', 'claude', 'gemini', 'meta'])).ok, true);
  const probes = app.scriptExecutions.filter(item => item.func);
  assert.ok(probes.length > 0);
  for (const probe of probes) {
    assert.equal(probe.args, undefined);
    assert.deepEqual([...probe.target.frameIds], [0]);
    // Running it outside a page proves it touches no page state.
    assert.equal(probe.func(), undefined);
  }
});

test('reply Markdown never loads images, runs scripts or opens non-web links', () => {
  // README: "safe Markdown rendering".
  const MarkdownText = sourceLoader({ URL }, { react: React }).load('src/sidepanel/components/MarkdownText.tsx').default as React.ComponentType<{ text: string }>;
  const markup = renderToStaticMarkup(React.createElement(MarkdownText, { text: [
    '![pixel](https://tracker.example/p.png)',
    '<img src=x onerror=alert(1)><script>alert(2)</script>',
    '[run](javascript:alert(3)) [page](data:text/html,hello) [file](file:///etc/passwd)',
    '[docs](https://example.com/docs)',
  ].join('\n\n') }));
  assert.doesNotMatch(markup, /<img|<script/i);
  assert.match(markup, /&lt;img src=x onerror=alert\(1\)&gt;&lt;script&gt;/);
  const hrefs = [...markup.matchAll(/href="([^"]*)"/g)].map(match => match[1]);
  assert.deepEqual(hrefs, ['https://tracker.example/p.png', 'https://example.com/docs']);
  for (const anchor of markup.match(/<a [^>]*>/g) ?? []) assert.match(anchor, /rel="noopener noreferrer"/);
});
