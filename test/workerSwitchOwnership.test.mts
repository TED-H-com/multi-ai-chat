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
