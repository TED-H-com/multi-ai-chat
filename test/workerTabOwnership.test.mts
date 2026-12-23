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
