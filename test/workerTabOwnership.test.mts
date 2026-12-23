import assert from 'node:assert/strict';
import test from 'node:test';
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
