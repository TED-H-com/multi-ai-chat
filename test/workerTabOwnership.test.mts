import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorkflowCheckpoint } from '../src/shared/workflowCheckpoint.ts';
import { worker, waitUntil, completeRemaining } from './helpers/workerHarness.mts';

const freshClaude = { action: 'OPEN_LOGIN', provider: 'claude', payload: { fresh: true } };
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

test('a refresh keeps the fresh Claude tab while its provider URL is pending', async (t) => {
  const app = worker({}, true, {}, [], {
    beforeCreate(tab) {
      tab.pendingUrl = tab.url;
      tab.url = '';
    },
  });
  t.after(app.close);
  await app.ready;
  assert.equal((await app.command(freshClaude)).ok, true);
  await app.command({ action: 'GET_CONNECTIONS' });
  await flush();
  app.updateTab(101, { url: 'https://claude.ai/new', status: 'complete' });
  await app.send('free', ['claude']);
  assert.deepEqual(app.sent.map(message => message.tabId), [101]);
});

test('a foreign pending destination cannot retain Claude ownership', async (t) => {
  const app = worker({}, true, {}, [], {
    beforeCreate(tab) {
      tab.pendingUrl = 'https://claude.ai.example.com/new';
      tab.url = '';
    },
  });
  t.after(app.close);
  await app.ready;
  await app.command(freshClaude);
  await app.command({ action: 'GET_CONNECTIONS' });
  await flush();
  assert.equal((await app.command({ action: 'GET_CONNECTIONS' })).claude.tabId, 2);
});

test('Debate restore waits for fresh tab creation and releases the gate before the reply', async (t) => {
  const creation = Promise.withResolvers<void>();
  const checkpoint = createWorkflowCheckpoint({
    workflowId: crypto.randomUUID(), sessionId: 'session', clientId: 'previous',
    mode: 'debate', text: 'Should we go?',
    roles: { pro: 'claude', con: 'chatgpt', judge: 'grok', summary: 'gemini' },
    recovery: { enabled: true, policy: 'safe' },
  });
  const app = worker({ multiAiWorkflowCheckpoint: checkpoint }, false, {}, [], {
    async beforeCreate(tab) {
      await creation.promise;
      tab.status = 'complete';
    },
  });
  t.after(() => { creation.resolve(); app.close(); });
  await app.ready;
  const opening = app.command(freshClaude);
  await waitUntil(() => app.created.length === 1, 'held tab creation');
  await app.command({ action: 'GET_CONNECTIONS', payload: { sessionId: 'session', clientId: 'new' } });
  await flush();
  assert.deepEqual(app.sent.map(message => message.tabId), []);
  creation.resolve();
  assert.equal((await opening).ok, true);
  await waitUntil(() => app.sent.length === 1, 'resumed opening argument');
  assert.equal(app.sent[0].tabId, 101);
  assert.equal((await app.command(freshClaude)).ok, false);
  await completeRemaining(app, waitUntil(() => app.broadcasts.some(message => message.payload?.done), 'Debate completion'));
  assert.equal(app.sent.length, 4);
});

const savedChat = 'https://chatgpt.com/c/saved';
const restoreChat = { action: 'RESTORE_PROVIDER_SESSIONS', payload: { urls: { chatgpt: savedChat } } };
const readyChat = { action: 'STATUS_REPORT', provider: 'chatgpt', payload: { loggedIn: true } };

test('restore ignores Ready from the outgoing chat after Chrome accepts the navigation', async (t) => {
  const app = worker();
  t.after(app.close);
  await app.ready;
  const outgoing = 'https://chatgpt.com/c/outgoing';
  app.updateTab(1, { url: outgoing, status: 'complete' });
  assert.equal((await app.command(restoreChat)).ok, true);
  app.receive(readyChat, { tab: { id: 1, url: outgoing, status: 'complete' } });
  await app.command({ action: 'GET_CONNECTIONS' });
  await flush();
  await app.send('free', ['chatgpt']);
  assert.equal(app.sent.length, 0);

  app.setDocumentId(1, 'saved-document');
  app.updateTab(1, { url: savedChat, status: 'complete' });
  await flush();
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.documentId), ['saved-document']);
});

test('restore requires Ready from the current document at the committed destination', async (t) => {
  const app = worker();
  t.after(app.close);
  await app.ready;
  const previous = app.documentId(1);
  await app.command(restoreChat);
  app.failStatusProbe('chatgpt', 'no report');
  app.setDocumentId(1, 'saved-document');
  app.updateTab(1, { url: savedChat, status: 'complete' });
  await flush();
  const tab = { id: 1, url: savedChat, status: 'complete' };
  app.receive(readyChat, { tab, frameId: 0, documentId: previous });
  await flush();
  await app.send('free', ['chatgpt']);
  assert.equal(app.sent.length, 0);
  app.receive(readyChat, { tab, frameId: 0, documentId: 'saved-document' });
  await flush();
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.documentId), ['saved-document']);
});

test('a replacement document cannot reuse the restored chat’s readiness', async (t) => {
  const app = worker();
  t.after(app.close);
  await app.ready;
  await app.command(restoreChat);
  app.setDocumentId(1, 'saved-document');
  app.updateTab(1, { url: savedChat, status: 'complete' });
  await flush();
  app.setDocumentId(1, 'unreported-document');
  await app.send('free', ['chatgpt']);
  assert.equal(app.sent.length, 0);
});

for (const command of [restoreChat, { action: 'RESET_PROVIDER_SESSIONS' }]) {
  test(`${command.action} waits for cold worker tab discovery`, async (t) => {
    const discovery = Promise.withResolvers<void>();
    const app = worker({}, true, {}, ['claude', 'gemini', 'grok'], { beforeQuery: () => discovery.promise });
    t.after(() => { discovery.resolve(); app.close(); });
    let settled = false;
    const switching = app.command(command).finally(() => { settled = true; });
    await app.ready;
    assert.equal(settled, false);
    discovery.resolve();
    assert.equal((await switching).ok, true);
    assert.deepEqual(app.navigations, [{ tabId: 1, url: command === restoreChat ? savedChat : 'https://chatgpt.com' }]);
  });
}

test('a failed startup query fails restore and allows discovery on retry', async (t) => {
  let offline = true;
  const app = worker({}, true, {}, [], {
    async beforeQuery() {
      if (offline) throw new Error('tab query failed');
    },
  });
  t.after(app.close);
  await app.ready;
  const result = await app.command(restoreChat);
  assert.equal(result.ok, false);
  assert.match(result.error, /tab query failed/);
  assert.deepEqual(app.navigations, []);
  offline = false;
  assert.equal((await app.command(restoreChat)).ok, true);
  assert.deepEqual(app.navigations[0], { tabId: 1, url: savedChat });
});

test('successful discovery with no linked tabs needs no navigation', async (t) => {
  const app = worker({}, true, {}, ['chatgpt', 'claude', 'gemini', 'grok']);
  t.after(app.close);
  assert.equal((await app.command(restoreChat)).ok, true);
  assert.deepEqual(app.navigated, []);
  assert.deepEqual(app.created, []);
});
