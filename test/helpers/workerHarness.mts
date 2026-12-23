// Shared Chrome transport double for tests that run the real service worker.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import ts from 'typescript-legacy';
import { ALL_PROVIDERS } from '../../src/shared/providerSelection.ts';
import { AI_PROVIDERS } from '../../src/shared/constants.ts';
import type { AIProvider, DebateRoles, ConsultRoles, RoundtableRoles } from '../../src/shared/types.ts';
import { getProviderFromUrl } from '../../src/shared/providerUrl.ts';

export async function waitUntil(predicate: () => boolean, label: string, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${label}`);
    await new Promise((resolve) => setImmediate(resolve));
  }
}

export async function completeRemaining(app: ReturnType<typeof worker>, running: Promise<unknown>): Promise<unknown> {
  const completed = new Set<string>();
  const start = Date.now();
  let settled = false;
  const finished = Promise.resolve(running).then((value) => {
    settled = true;
    return value;
  });
  while (!settled) {
    if (Date.now() - start > 5000) {
      throw new Error(`did not finish workflow: sent=${app.sent.length} completed=${completed.size}`);
    }
    for (const message of app.sent) {
      if (!message.requestId || completed.has(message.requestId)) continue;
      completed.add(message.requestId);
      app.complete(message);
    }
    await Promise.race([finished, new Promise((resolve) => setImmediate(resolve))]);
  }
  return finished;
}

const compiledWorkerFiles = new Map<string, string>();

// Run the actual service worker against a Chrome transport double. Transpile its
// extensionless browser imports without changing production module resolution.
export function worker(
  stored: Record<string, unknown> = {},
  autoRespond = true,
  readiness: Partial<Record<AIProvider, boolean | null>> = {},
  missingTabs: AIProvider[] = [],
  extras: {
    session?: Record<string, unknown>;
    beforeStorageSet?: (area: 'local' | 'session', updates: Record<string, unknown>) => Promise<void> | void;
    beforeLocalRemove?: (key: string) => Promise<void> | void;
    beforeStopAcknowledgement?: () => Promise<void>;
    rejectSend?: AIProvider[];
    metaHostPermitted?: boolean;
    panelBehaviorError?: boolean;
    beforeCreate?: (tab: { id: number; url: string; pendingUrl?: string; status: string }) => void | Promise<void>;
    beforeQuery?: () => Promise<void>;
    deferStatusReport?: (provider: AIProvider) => boolean;
    beforeTabGet?: (tab: { id: number; url: string; pendingUrl?: string; status?: string }) => void | Promise<void>;
    fetch?: typeof fetch;
    resumeSnapshot?: { state: string; submission: 'not_submitted' | 'uncertain' | 'submitted'; response?: string };
    beforeLocalSet?: (updates: Record<string, unknown>) => void | Promise<void>;
  } = {},
) {
  const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
  const sent: any[] = [];
  const stops: any[] = [];
  const broadcasts: any[] = [];
  const navigated: number[] = [];
  const activations: number[] = [];
  const focusedWindows: number[] = [];
  const navigations: { tabId: number; url?: string }[] = [];
  const created: { url: string }[] = [];
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const local = { ...stored };
  const session: Record<string, unknown> = { ...extras.session };
  const rejectSend = extras.rejectSend ?? [];
  const broadcastHold: { current?: (message: any) => Promise<void> | void } = {};
  const sessionGetHold: { current?: () => Promise<void> } = {};
  const navigationHold: { current?: (tabId: number, options?: { url?: string }) => Promise<void> } = {};
  const sendAcknowledgement: { current?: (message: any) => unknown } = {};
  const documentProbeHold: { current?: (tabId: number) => Promise<void> } = {};
  const scriptExecutions: any[] = [];
  const statusProbeErrors = new Map<AIProvider, string>();
  const deniedInjectionHosts = new Set<AIProvider>();
  let injectionFailure: string | undefined;
  const tabs: Array<{ id: number; url: string; pendingUrl?: string; status?: string }> = ALL_PROVIDERS.flatMap((provider, index) => (
    missingTabs.includes(provider) ? [] : [{ id: index + 1, url: AI_PROVIDERS[provider].url }]
  ));
  const documentIds = new Map(tabs.map((tab) => [tab.id, `document-${tab.id}-initial`]));
  interface DynamicScript {
    id: string;
    matches?: readonly string[];
    js?: readonly string[];
    runAt?: string;
    persistAcrossSessions?: boolean;
  }
  const dynamicScripts: DynamicScript[] = [];
  const contentScriptErrors: string[] = [];
  // A stored non-meta standby is only legal while meta.ai access is granted.
  // Tests of the stuck state pass metaHostPermitted: false.
  let metaHostPermitted = extras.metaHostPermitted ?? (
    typeof stored.standbyProvider === 'string' && stored.standbyProvider !== 'meta'
  );
  function event() {
    return { listeners: [] as Function[], addListener(listener: Function) { this.listeners.push(listener); } };
  }
  function storage(values: Record<string, unknown>, beforeGet?: { current?: () => Promise<void> }) {
    return {
      get: async (keys: string | string[]) => {
        const snapshot = Object.fromEntries((Array.isArray(keys) ? keys : [keys]).map((key) => [key, values[key]]));
        if (beforeGet?.current) await beforeGet.current();
        return snapshot;
      },
      set: async (updates: Record<string, unknown>) => {
        if (extras.beforeStorageSet) await extras.beforeStorageSet(values === local ? 'local' : 'session', updates);
        if (values === local && extras.beforeLocalSet) await extras.beforeLocalSet(updates);
        Object.assign(values, updates);
      },
      remove: async (key: string) => {
        if (values === local && extras.beforeLocalRemove) await extras.beforeLocalRemove(key);
        delete values[key];
      },
      setAccessLevel: async () => {},
    };
  }
  const chrome = {
    sidePanel: { setPanelBehavior: async () => { if (extras.panelBehaviorError) throw new Error('No SW'); } },
    storage: { local: storage(local), session: storage(session, sessionGetHold) },
    runtime: {
      onMessage: event(), onConnect: event(), onInstalled: event(), onStartup: event(),
      sendMessage: async (message: any) => {
        if (broadcastHold.current) await broadcastHold.current(message);
        broadcasts.push(message);
      },
    },
    tabs: {
      onUpdated: event(), onRemoved: event(), onReplaced: event(),
      query: async () => {
        if (extras.beforeQuery) await extras.beforeQuery();
        return tabs;
      },
      get: async (id: number) => {
        const tab = tabs.find((tab) => tab.id === id);
        if (!tab) return undefined;
        // The initial provider pages are already loaded unless a test starts a load.
        const snapshot = { status: 'complete', ...tab };
        if (extras.beforeTabGet) await extras.beforeTabGet(snapshot);
        return snapshot;
      },
      create: async (options: { url: string }) => {
        created.push(options);
        const tab = { id: 100 + created.length, ...options, status: 'loading' };
        if (extras.beforeCreate) await extras.beforeCreate(tab);
        tabs.push(tab);
        documentIds.set(tab.id, `document-${tab.id}`);
        return tab;
      },
      update: async (id: number, options?: { url?: string; active?: boolean }) => {
        if (options?.active === true && options.url === undefined) activations.push(id);
        else {
          navigated.push(id);
          navigations.push({ tabId: id, url: options?.url });
        }
        if (navigationHold.current) await navigationHold.current(id, options);
        return tabs.find((tab) => tab.id === id);
      },
      sendMessage: async (id: number, message: any, options?: { documentId?: string }) => {
        if (options?.documentId && options.documentId !== documentIds.get(id)) {
          throw new Error('No matching document for this message');
        }
        if (message.action === 'CHECK_STATUS') {
          const provider = message.provider as AIProvider;
          if (statusProbeErrors.has(provider)) throw new Error(statusProbeErrors.get(provider));
          if (extras.deferStatusReport?.(provider)) return { ok: true };
          receive({ action: 'STATUS_REPORT', provider, payload: { loggedIn: provider in readiness ? readiness[provider] : true } }, { tab: tabs.find((tab) => tab.id === id) });
        }
        if (message.action === 'SEND_MESSAGE') {
          sent.push({ ...message, tabId: id, documentId: options?.documentId });
          if (rejectSend.includes(message.provider)) return { ok: false, error: 'already responding' };
          if (autoRespond) complete(sent.at(-1));
          if (sendAcknowledgement.current) return await sendAcknowledgement.current(sent.at(-1));
        }
        if (message.action === 'QUERY_PROVIDER_REQUEST_STATE') return extras.resumeSnapshot ?? { state: 'idle', submission: 'not_submitted' };
        if (message.action === 'STOP_GENERATION') stops.push({ ...message, tabId: id });
        if (message.action === 'STOP_GENERATION' && extras.beforeStopAcknowledgement) await extras.beforeStopAcknowledgement();
        return { ok: true };
      },
    },
    windows: {
      update: async (id: number, options: { focused?: boolean }) => {
        if (options.focused) focusedWindows.push(id);
      },
    },
    permissions: {
      contains: async (request: { origins?: string[] }) => (request.origins ?? []).every(origin => {
        const provider = getProviderFromUrl(origin.replace(/\*$/, ''));
        return !deniedInjectionHosts.has(provider as AIProvider) && (provider !== 'meta' || metaHostPermitted);
      }),
      onAdded: event(),
      onRemoved: event(),
    },
    scripting: {
      executeScript: async (injection: any) => {
        scriptExecutions.push(injection);
        const tabId = injection.target?.tabId as number | undefined;
        if (!tabId) return [];
        if (!injection.func && injectionFailure) throw new Error(injectionFailure);
        if (injection.target?.documentIds?.some((documentId: string) => documentId !== documentIds.get(tabId))) {
          throw new Error('No matching document for this injection');
        }
        if (!injection.func) return [];
        if (documentProbeHold.current) await documentProbeHold.current(tabId);
        const documentId = documentIds.get(tabId);
        return documentId ? [{ frameId: 0, documentId }] : [];
      },
      getRegisteredContentScripts: async () => dynamicScripts.map((script) => ({ ...script })),
      registerContentScripts: async (scripts: DynamicScript[]) => {
        for (const script of scripts) {
          if (dynamicScripts.some((existing) => existing.id === script.id)) {
            const error = new Error(`Duplicate script ID '${script.id}'`);
            contentScriptErrors.push(error.message);
            throw error;
          }
          dynamicScripts.push({
            ...script,
            matches: script.matches ? [...script.matches] : undefined,
            js: script.js ? [...script.js] : undefined,
          });
        }
      },
      unregisterContentScripts: async (filter?: { ids?: readonly string[] }) => {
        const ids = filter?.ids;
        if (!ids || ids.length === 0) {
          const error = new Error('refusing to unregister every dynamic content script');
          contentScriptErrors.push(error.message);
          throw error;
        }
        for (const id of ids) {
          const index = dynamicScripts.findIndex((script) => script.id === id);
          if (index >= 0) dynamicScripts.splice(index, 1);
        }
      },
    },
  };
  function senderForTab(tabId: number, documentId = documentIds.get(tabId)) {
    return { tab: tabs.find((tab) => tab.id === tabId), documentId, frameId: 0 };
  }
  function receive(message: any, sender: any = {}, reply: Function = () => {}) {
    const normalizedSender = sender.tab?.id !== undefined && sender.documentId === undefined
      ? { ...sender, documentId: documentIds.get(sender.tab.id), frameId: sender.frameId ?? 0 }
      : sender;
    return chrome.runtime.onMessage.listeners[0](message, normalizedSender, reply);
  }
  function command(message: any, sender: any = {}): Promise<any> {
    return new Promise((resolve) => receive(message, sender, resolve));
  }
  function complete(message: any, payload = 'answer', documentId = documentIds.get(message.tabId)) {
    receive({ ...message, action: 'RESPONSE_DONE', payload }, senderForTab(message.tabId, documentId));
  }
  function fail(message: any, payload = '[Error: quota]') {
    complete(message, payload);
  }
  function removeTab(tabId: number) {
    const index = tabs.findIndex((tab) => tab.id === tabId);
    if (index >= 0) tabs.splice(index, 1);
    documentIds.delete(tabId);
    for (const listener of chrome.tabs.onRemoved.listeners) listener(tabId);
  }
  function updateTab(tabId: number, changeInfo: Record<string, unknown>) {
    const tab = tabs.find((candidate) => candidate.id === tabId);
    if (!tab) throw new Error(`missing tab ${tabId}`);
    if (typeof changeInfo.url === 'string') tab.url = changeInfo.url;
    if (typeof changeInfo.status === 'string') tab.status = changeInfo.status;
    for (const listener of chrome.tabs.onUpdated.listeners) listener(tabId, changeInfo, { ...tab });
  }
  function replaceTab(removedTabId: number, addedTabId: number) {
    const index = tabs.findIndex((tab) => tab.id === removedTabId);
    if (index < 0) throw new Error(`missing tab ${removedTabId}`);
    const previous = tabs[index];
    tabs[index] = { ...previous, id: addedTabId };
    documentIds.delete(removedTabId);
    documentIds.set(addedTabId, `document-${addedTabId}-replacement`);
    for (const listener of chrome.tabs.onReplaced.listeners) listener(addedTabId, removedTabId);
  }
  const context = vm.createContext({
    chrome, console, URL, DOMException, crypto, TextEncoder, AbortSignal, fetch: extras.fetch,
    setTimeout: (...args: Parameters<typeof setTimeout>) => {
      const timer = setTimeout(() => {
        timers.delete(timer);
        args[0](...args.slice(2));
      }, args[1]);
      timers.add(timer);
      return timer;
    },
    clearTimeout: (timer: ReturnType<typeof setTimeout>) => {
      timers.delete(timer);
      clearTimeout(timer);
    },
  });
  const cache = new Map<string, { exports: unknown }>();
  function load(file: string): unknown {
    if (cache.has(file)) return cache.get(file)!.exports;
    const module = { exports: {} };
    cache.set(file, module);
    const code = compiledWorkerFiles.get(file) ?? ts.transpileModule(readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    compiledWorkerFiles.set(file, code);
    const inspectWaiters = file === path.join(root, 'src/background/service-worker.ts')
      ? '\nmodule.exports.pendingResponseCount = () => responseWaiters.size;'
      : '';
    const run = vm.runInContext(`(function(require, module, exports) {${code}${inspectWaiters}\n})`, context, { filename: file });
    run((relative: string) => load(path.resolve(path.dirname(file), `${relative}.ts`)), module, module.exports);
    return module.exports;
  }
  const workerState = load(path.join(root, 'src/background/service-worker.ts')) as { pendingResponseCount: () => number };
  const ready = new Promise<void>((resolve) => setImmediate(resolve));
  return {
    command, receive, sent, stops, broadcasts, local, session, navigated, navigations, activations, created, ready, complete, fail, removeTab,
    updateTab, replaceTab, scriptExecutions, focusedWindows,
    beginNavigation(tabId: number, url: string) {
      const tab = tabs.find(candidate => candidate.id === tabId);
      if (!tab) throw new Error(`missing tab ${tabId}`);
      // Chrome exposes the pending URL before the first onUpdated event.
      tab.status = 'loading';
      tab.pendingUrl = url;
    },
    addTab(tab: { id: number; url: string; status: string }) {
      tabs.push(tab);
    },
    setTabState(tabId: number, changes: { status?: string; url?: string; pendingUrl?: string; frozen?: boolean; discarded?: boolean; windowId?: number }) {
      const tab = tabs.find(candidate => candidate.id === tabId);
      if (!tab) throw new Error(`missing tab ${tabId}`);
      Object.assign(tab, changes);
    },
    setPendingUrl(tabId: number, url?: string) {
      const tab = tabs.find(candidate => candidate.id === tabId);
      if (!tab) throw new Error(`missing tab ${tabId}`);
      tab.pendingUrl = url;
    },
    failStatusProbe(provider: AIProvider, error?: string) { if (error) statusProbeErrors.set(provider, error); else statusProbeErrors.delete(provider); },
    denyInjectionHost(provider: AIProvider, denied: boolean) { if (denied) deniedInjectionHosts.add(provider); else deniedInjectionHosts.delete(provider); },
    failInjection(error?: string) { injectionFailure = error; },
    dynamicScripts, contentScriptErrors, permissions: chrome.permissions, runtime: chrome.runtime,
    holdBroadcasts(handler?: (message: any) => Promise<void> | void) { broadcastHold.current = handler; },
    holdSessionGets(handler?: () => Promise<void>) { sessionGetHold.current = handler; },
    holdNavigations(handler?: (tabId: number, options?: { url?: string }) => Promise<void>) { navigationHold.current = handler; },
    holdDocumentProbes(handler?: (tabId: number) => Promise<void>) { documentProbeHold.current = handler; },
    holdSendAcknowledgements(handler?: (message: any) => unknown) { sendAcknowledgement.current = handler; },
    documentId(tabId: number) { return documentIds.get(tabId); },
    setDocumentId(tabId: number, documentId?: string) {
      if (documentId) documentIds.set(tabId, documentId);
      else documentIds.delete(tabId);
    },
    pendingResponseCount: workerState.pendingResponseCount,
    pendingTimerCount: () => timers.size,
    grantMetaHostAccess: (granted: boolean) => { metaHostPermitted = granted; },
    close: () => { for (const timer of timers) clearTimeout(timer); },
    send: (mode = 'free', targets?: string[], options: {
      roles?: DebateRoles | ConsultRoles | RoundtableRoles;
      sessionId?: string;
      clientId?: string;
      workflowId?: string;
      text?: string;
      recovery?: { enabled: boolean; policy: 'safe' | 'strict' | 'best-effort' };
    } = {}) => {
      const payload = {
        workflowId: options.workflowId ?? crypto.randomUUID(),
        sessionId: options.sessionId ?? 'session',
        clientId: options.clientId ?? 'client',
        text: options.text ?? 'Hello',
        mode,
        targets,
        recovery: options.recovery,
        roles: options.roles,
      };
      return command({ action: 'SEND_MESSAGE', payload }).then((result) => ({ ...result, ...payload }));
    },
  };
}
