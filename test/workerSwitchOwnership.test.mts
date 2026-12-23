import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { decodeError } from '../src/shared/errors.ts';
import { waitUntil, worker } from './helpers/workerHarness.mts';

const savedChat = 'https://chatgpt.com/c/saved';
const restore = { action: 'RESTORE_PROVIDER_SESSIONS', payload: { urls: { chatgpt: savedChat } } };

test('the first restore uses the successful startup discovery retry', async t => {
  let queries = 0;
  const app = worker({}, true, {}, [], {
    async beforeQuery() {
      if (++queries === 1) throw new Error('transient query failure');
    },
  });
  t.after(app.close);
  await app.ready;
  assert.equal(queries, 2);
  assert.equal((await app.command(restore)).ok, true);
  assert.deepEqual(app.navigations[0], { tabId: 1, url: savedChat });
});

test('a restore during startup reports a failed retry and the next restore discovers tabs again', async t => {
  let queries = 0;
  const app = worker({}, true, {}, [], {
    async beforeQuery() {
      if (++queries <= 2) throw new Error(`query failed on attempt ${queries}`);
    },
  });
  t.after(app.close);
  const result = await app.command(restore);
  assert.equal(result.ok, false);
  assert.match(result.error, /query failed on attempt 2/);
  assert.deepEqual(app.navigations, []);
  assert.equal((await app.command(restore)).ok, true);
  assert.deepEqual(app.navigations[0], { tabId: 1, url: savedChat });
});

type App = ReturnType<typeof worker>;
const flush = () => new Promise<void>(resolve => setImmediate(resolve));
const thread = 'https://chatgpt.com/c/thread';
const ready = { action: 'STATUS_REPORT', provider: 'chatgpt', payload: { loggedIn: true } };

function reportReady(app: App, id = 1, url = thread) {
  app.receive(ready, { tab: { id, url, status: 'complete' } });
}

async function changeUrlDuringSend(t: TestContext, replacement = false, delayReady = true) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let deferStatus = false;
  const app = worker({}, true, {}, [], { deferStatusReport: provider => deferStatus && provider === 'chatgpt' });
  const held = Promise.withResolvers<void>();
  t.after(() => { held.resolve(); app.close(); });
  await app.ready;
  const original = app.documentId(1);
  const workflowId = crypto.randomUUID();
  let probing = false;
  app.holdDocumentProbes(() => {
    probing = true;
    return held.promise;
  });
  const sending = app.send('free', ['chatgpt'], { workflowId });
  await waitUntil(() => probing, 'pre-dispatch probe');
  deferStatus = delayReady;
  if (replacement) app.setDocumentId(1, 'replacement');
  app.updateTab(1, { url: thread, status: 'loading' });
  app.updateTab(1, { status: 'complete' });
  app.holdDocumentProbes();
  held.resolve();
  await flush();
  return { app, sending, workflowId, original };
}

function assertRefused(app: App, key: string) {
  assert.equal(app.sent.length, 0);
  assert.ok(app.broadcasts.some(message => decodeError(String(message.payload))?.key === key));
  assert.equal(app.pendingResponseCount(), 0);
  assert.equal(app.pendingTimerCount(), 0);
}

test('a thread URL change during the send probe waits for Ready and sends once to the same document', async t => {
  const { app, sending, original } = await changeUrlDuringSend(t);
  assert.equal(app.sent.length, 0);
  reportReady(app);
  await sending;
  assert.deepEqual(app.sent.map(message => message.documentId), [original]);
  assert.equal(app.pendingTimerCount(), 0);
});

for (const delayReady of [true, false]) {
  test(`a reload during the send probe refuses a replacement reporting Ready ${delayReady ? 'after' : 'before'} the probe returns`, async t => {
    const { app, sending } = await changeUrlDuringSend(t, true, delayReady);
    if (delayReady) reportReady(app);
    await sending;
    assertRefused(app, 'error.reloaded');
  });
}

test('a replacement between the two send probes refuses dispatch', async t => {
  const { app, sending } = await changeUrlDuringSend(t);
  app.setDocumentId(1, 'replacement');
  app.updateTab(1, { url: thread, status: 'loading' });
  app.updateTab(1, { status: 'complete' });
  reportReady(app);
  await sending;
  assertRefused(app, 'error.reloaded');
});

test('a send stops waiting for a silent page after three seconds', async t => {
  const { app, sending } = await changeUrlDuringSend(t);
  assert.equal(app.pendingResponseCount(), 1);
  t.mock.timers.tick(3000);
  await sending;
  assertRefused(app, 'error.reloaded');
  reportReady(app);
  await flush();
  assert.equal(app.sent.length, 0);
});

test('Stop releases a send waiting for Ready without dispatching', async t => {
  const { app, sending, workflowId } = await changeUrlDuringSend(t);
  const payload = { workflowId, sessionId: 'session', clientId: 'client' };
  assert.equal((await app.command({ action: 'CANCEL_WORKFLOW', payload })).ok, true);
  await sending;
  assert.equal(app.pendingTimerCount(), 0);
  reportReady(app);
  await flush();
  assert.equal(app.sent.length, 0);
});

test('closing the tab releases a send waiting for Ready immediately', async t => {
  const { app, sending } = await changeUrlDuringSend(t);
  app.removeTab(1);
  await sending;
  assertRefused(app, 'error.tab_closed');
});

test('a failed status check ends the readiness wait immediately', async t => {
  const { app, sending } = await changeUrlDuringSend(t);
  app.failStatusProbe('chatgpt', 'port closed');
  await app.command({ action: 'GET_CONNECTIONS' });
  await sending;
  assertRefused(app, 'error.reloaded');
});

for (const end of ['timeout', 'Stop']) {
  test(`a stalled second document probe is released on ${end}`, async t => {
    const { app, sending, workflowId } = await changeUrlDuringSend(t);
    const held = Promise.withResolvers<void>();
    t.after(held.resolve);
    t.mock.timers.tick(2000);
    // The first probe here validates the status report. Hold the send recheck.
    let probes = 0;
    app.holdDocumentProbes(async () => {
      if (++probes === 2) await held.promise;
    });
    reportReady(app);
    await waitUntil(() => probes === 2, 'second send probe');
    if (end === 'Stop') {
      const payload = { workflowId, sessionId: 'session', clientId: 'client' };
      assert.equal((await app.command({ action: 'CANCEL_WORKFLOW', payload })).ok, true);
    } else {
      t.mock.timers.tick(1000);
    }
    await sending;
    if (end === 'timeout') assertRefused(app, 'error.send_unconfirmed');
    assert.equal(app.pendingTimerCount(), 0);
    held.resolve();
    await flush();
    assert.equal(app.sent.length, 0);
  });
}

const entry = 'https://chatgpt.com/';
const fresh = { action: 'OPEN_LOGIN', provider: 'chatgpt', payload: { fresh: true } };

async function commitTab(app: App, id: number, url: string, documentId: string) {
  app.setPendingUrl(id);
  app.setDocumentId(id, documentId);
  app.updateTab(id, { url, status: 'loading' });
  app.updateTab(id, { status: 'complete' });
  await flush();
}

async function switchWithOlderChat(t: TestContext, extras?: Parameters<typeof worker>[4]) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const readiness = { chatgpt: true };
  const app = worker({}, true, readiness, ['claude', 'gemini', 'grok'], extras);
  t.after(app.close);
  await app.ready;
  await commitTab(app, 1, thread, 'old');
  assert.equal((await app.command(fresh)).ok, true);
  await commitTab(app, 101, entry, 'outgoing');
  // Chrome accepts the update without emitting a load event until commit.
  app.holdNavigations(async (id, options) => {
    if (options?.url) app.setTabState(id, { status: 'loading', pendingUrl: options.url });
  });
  assert.equal((await app.command(restore)).ok, true);
  assert.deepEqual(app.navigations, [{ tabId: 101, url: savedChat }]);
  return { app, readiness };
}

for (const loss of ['closed', 'frozen', 'discarded']) {
  test(`the next prompt stays out of an older chat when the selected tab is ${loss} after acceptance`, async t => {
    const { app } = await switchWithOlderChat(t);
    if (loss === 'closed') app.removeTab(101);
    else {
      app.setTabState(101, { [loss]: true });
      app.updateTab(101, { [loss]: true });
    }
    await flush();
    await app.send('free', ['chatgpt']);
    assert.deepEqual(app.sent.map(message => message.documentId), []);
    assert.equal((await app.command({ action: 'GET_CONNECTIONS' })).chatgpt.status, 'disconnected');
    assert.equal(app.pendingTimerCount(), 0);

    app.addTab({ id: 102, url: '', status: 'loading' });
    await commitTab(app, 102, entry, 'new');
    await app.send('free', ['chatgpt']);
    assert.deepEqual(app.sent.map(message => message.documentId), ['new']);
  });
}

test('a completed login page followed by external sign-in keeps the prompt for the restored chat', async t => {
  const { app, readiness } = await switchWithOlderChat(t);
  readiness.chatgpt = false;
  await commitTab(app, 101, 'https://chatgpt.com/auth/login', 'signin');
  assert.equal((await app.command({ action: 'GET_CONNECTIONS' })).chatgpt.status, 'login-required');
  await flush();
  readiness.chatgpt = true;
  await commitTab(app, 101, 'https://auth.openai.com/', 'external');
  await commitTab(app, 101, savedChat, 'target');
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.documentId), ['target']);
});

test('an ordinary new tab can take over after sign-in is abandoned and the older chat closes', async t => {
  const { app } = await switchWithOlderChat(t);
  await commitTab(app, 101, 'https://example.org/', 'outside');
  t.mock.timers.tick(1100);
  await flush();
  app.removeTab(1);
  app.addTab({ id: 102, url: '', status: 'loading' });
  await commitTab(app, 102, entry, 'new');
  for (let i = 0; i < 2; i++) {
    t.mock.timers.tick(10000);
    reportReady(app, 102, entry);
    await flush();
  }
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.documentId), ['new']);
});

test('a refresh, a periodic report and a thread URL change cannot reclaim the older chat', async t => {
  const { app } = await switchWithOlderChat(t);
  await commitTab(app, 101, 'https://example.org/', 'outside');
  await app.command({ action: 'GET_CONNECTIONS' });
  await flush();
  reportReady(app);
  await flush();
  app.updateTab(1, { url: `${thread}#latest`, status: 'loading' });
  app.updateTab(1, { status: 'complete' });
  await flush();
  await app.send('free', ['chatgpt']);
  assert.equal(app.sent.length, 0);

  assert.equal((await app.command(fresh)).ok, true);
  await commitTab(app, 102, entry, 'new');
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.documentId), ['new']);
});

for (const via of ['refresh', 'periodic report']) {
  test(`a tab opened during the switch can claim the released provider through a ${via}`, async t => {
    let failQuery = false;
    const { app } = await switchWithOlderChat(t, {
      async beforeQuery() {
        if (failQuery) throw new Error('query unavailable');
      },
    });
    app.addTab({ id: 102, url: '', status: 'loading' });
    await commitTab(app, 102, entry, 'new');
    failQuery = via === 'periodic report';
    app.removeTab(101);
    await flush();
    if (failQuery) {
      reportReady(app);
      await flush();
      reportReady(app, 102, entry);
      await flush();
    }
    await app.send('free', ['chatgpt']);
    assert.deepEqual(app.sent.map(message => message.documentId), ['new']);
  });
}

test('closing the last older chat leaves a frozen owner free to be replaced after a refresh', async t => {
  const { app } = await switchWithOlderChat(t);
  app.setTabState(101, { frozen: true });
  app.updateTab(101, { frozen: true });
  await flush();
  app.removeTab(1);
  await app.command({ action: 'GET_CONNECTIONS' });
  await flush();
  app.addTab({ id: 102, url: '', status: 'loading' });
  await commitTab(app, 102, entry, 'new');
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.documentId), ['new']);
});

test('the next restore navigates a replacement before the older tab can be used', async t => {
  const { app } = await switchWithOlderChat(t);
  app.removeTab(101);
  await flush();
  assert.equal((await app.command(restore)).ok, true);
  assert.deepEqual(app.navigations[1], { tabId: 1, url: savedChat });
  await app.send('free', ['chatgpt']);
  assert.equal(app.sent.length, 0);
  await commitTab(app, 1, savedChat, 'target');
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.documentId), ['target']);
});

test('a transient tab query failure during restore cannot hide an older chat', async t => {
  let queries = 0;
  const { app } = await switchWithOlderChat(t, {
    async beforeQuery() {
      if (++queries === 2) throw new Error('tab list unavailable');
    },
  });
  app.removeTab(101);
  await flush();
  await app.send('free', ['chatgpt']);
  assert.equal(app.sent.length, 0);
});

test('a switch that cannot list the other tabs fails before navigation and can be retried', async t => {
  let fail = false;
  const { app } = await switchWithOlderChat(t, {
    async beforeQuery() {
      if (fail) throw new Error('tab list unavailable');
    },
  });
  await commitTab(app, 101, savedChat, 'target');
  fail = true;
  const reset = { action: 'RESET_PROVIDER_SESSIONS', payload: { providers: ['chatgpt'] } };
  const result = await app.command(reset);
  assert.equal(result.ok, false);
  assert.match(result.error, /tab list unavailable/);
  assert.deepEqual(app.navigated, [101]);
  fail = false;
  assert.equal((await app.command(reset)).ok, true);
  await commitTab(app, 101, entry, 'reset');
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.documentId), ['reset']);
});

test('closing the restored tab after Ready adopts the older chat as usual', async t => {
  const { app } = await switchWithOlderChat(t);
  await commitTab(app, 101, savedChat, 'target');
  await app.send('free', ['chatgpt']);
  app.removeTab(101);
  await flush();
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.documentId), ['target', 'old']);
});
