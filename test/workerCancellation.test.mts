import assert from 'node:assert/strict';
import test from 'node:test';
import { AI_PROVIDERS } from '../src/shared/constants.ts';
import { decodeError } from '../src/shared/errors.ts';
import type { WorkflowCheckpoint } from '../src/shared/workflowCheckpoint.ts';
import { waitUntil, worker } from './helpers/workerHarness.mts';

type App = ReturnType<typeof worker>;
const flush = () => new Promise<void>(resolve => setImmediate(resolve));
const freshTab = { action: 'OPEN_LOGIN', provider: 'claude', payload: { fresh: true } };
const standby = { action: 'SET_STANDBY_PROVIDER', payload: { standbyProvider: 'grok' } };

function stop(app: App) {
  const payload = { workflowId: app.sent[0].workflowId, sessionId: 'session', clientId: 'client' };
  return app.command({ action: 'CANCEL_WORKFLOW', payload });
}

function terminalStatuses(app: App) {
  return app.broadcasts.filter(message => message.action === 'WORKFLOW_STATUS' && message.payload.done);
}

async function assertNoRestart(app: App) {
  const restarted = worker(app.local, false, {}, [], {
    session: app.session,
    resumeSnapshot: { state: 'response_complete', submission: 'submitted', response: 'late answer' },
  });
  try {
    await restarted.ready;
    await restarted.command({ action: 'GET_CONNECTIONS', payload: { sessionId: 'session', clientId: 'reopened' } });
    await flush();
    assert.equal(restarted.sent.length, 0);
    assert.equal(restarted.broadcasts.some(message => message.action === 'WORKFLOW_STATUS'), false);
  } finally {
    restarted.close();
  }
}

test('Stop invalidates saved Debate progress before replying while delivery is pending', async t => {
  const app = worker({}, false);
  const delivery = Promise.withResolvers<{ ok: true }>();
  t.after(async () => { delivery.resolve({ ok: true }); await flush(); app.close(); });
  await app.ready;
  app.holdSendAcknowledgements(() => delivery.promise);
  void app.send('debate');
  await waitUntil(() => app.sent.length === 1, 'delivery');
  assert.equal((await stop(app)).ok, true);
  await assertNoRestart(app);
  assert.equal(app.session.multiAiActiveWorkflow, undefined);
  assert.equal(app.local.multiAiWorkflowCheckpoint, undefined);
  assert.equal(app.pendingResponseCount(), 0);
  assert.equal(app.pendingTimerCount(), 0);
});

test('Stop unlocks provider changes and a new send even when the old acknowledgement never arrives', async t => {
  const app = worker({}, false, {}, [], { metaHostPermitted: true });
  const delivery = Promise.withResolvers<{ ok: true }>();
  t.after(async () => { delivery.resolve({ ok: true }); await flush(); app.close(); });
  await app.ready;
  app.holdSendAcknowledgements(() => delivery.promise);
  let finished = false;
  void app.send('debate').then(() => { finished = true; });
  await waitUntil(() => app.sent.length === 1, 'delivery');
  const first = app.sent[0];
  assert.equal((await stop(app)).ok, true);
  assert.equal((await app.command(freshTab)).ok, true);
  assert.equal((await app.command(standby)).ok, true);
  await flush();
  assert.equal(finished, true);
  assert.deepEqual(app.stops.map(message => message.requestId), [first.requestId]);

  app.holdSendAcknowledgements();
  const next = app.send('free', ['chatgpt']);
  await waitUntil(() => app.sent.length === 2, 'new send');
  app.complete(first, 'cancelled answer');
  delivery.reject(new Error('Could not establish connection. Receiving end does not exist.'));
  await flush();
  assert.equal(app.broadcasts.some(message => message.payload === 'cancelled answer'), false);
  assert.equal((app.local.multiAiWorkflowCheckpoint as WorkflowCheckpoint).workflowId, app.sent[1].workflowId);
  app.complete(app.sent[1]);
  assert.equal((await next).ok, true);
  assert.equal(app.sent.length, 2);
});

test('a single Stop sends one terminal status even after normal delivery', async t => {
  const app = worker({}, false);
  t.after(app.close);
  await app.ready;
  const running = app.send('debate');
  await waitUntil(() => app.sent.length === 1, 'delivery');
  assert.equal((await stop(app)).ok, true);
  await running;
  assert.equal((await stop(app)).ok, false);
  assert.deepEqual(terminalStatuses(app).map(message => message.payload.cancelled), [true]);
});

test('a failed checkpoint removal cannot resume a cancelled Debate at the next provider', async t => {
  let failed = false;
  const app = worker({}, false, {}, [], {
    beforeLocalRemove(key) {
      if (key === 'multiAiWorkflowCheckpoint') {
        failed = true;
        throw new Error('local removal unavailable');
      }
    },
  });
  t.after(app.close);
  await app.ready;
  const running = app.send('debate');
  await waitUntil(() => app.sent.length === 1, 'first argument');
  app.complete(app.sent[0]);
  await waitUntil(() => app.sent.length === 2, 'next argument');
  assert.equal((await stop(app)).ok, true);
  await running;
  assert.equal(failed, true);
  await assertNoRestart(app);
});

test('closing a tab ends the response wait while the acknowledgement is outstanding', async t => {
  const app = worker({}, false);
  const delivery = Promise.withResolvers<{ ok: true }>();
  t.after(async () => { delivery.resolve({ ok: true }); await flush(); app.close(); });
  await app.ready;
  app.holdSendAcknowledgements(() => delivery.promise);
  void app.send('debate');
  await waitUntil(() => app.sent.length === 1, 'delivery');
  app.removeTab(app.sent[0].tabId);
  await flush();
  const recovery = app.broadcasts.find(message => message.action === 'STEP_RECOVERY_REQUIRED')?.payload;
  assert.ok(recovery);
  assert.equal(decodeError(recovery.reason)?.key, 'error.tab_closed');
  assert.equal(recovery.retryAllowed, false);
  delivery.reject(new Error('The message port closed before a response was received.'));
  await flush();
  assert.equal(app.sent.length, 1);
});

test('a stalled provider Stop acknowledgement does not hold up local cancellation', async t => {
  const stopped = Promise.withResolvers<void>();
  const app = worker({}, false, {}, [], { beforeStopAcknowledgement: () => stopped.promise });
  t.after(() => { stopped.resolve(); app.close(); });
  await app.ready;
  void app.send('debate');
  await waitUntil(() => app.sent.length === 1, 'delivery');
  let acknowledged = false;
  void stop(app).then(result => { acknowledged = result.ok; });
  await waitUntil(() => app.stops.length === 1, 'provider Stop');
  await flush();
  assert.equal(acknowledged, true);
  assert.equal(app.local.multiAiWorkflowCheckpoint, undefined);
  assert.equal((await app.command(freshTab)).ok, true);
});

test('Stop waits for an in-flight progress write and prevents queued progress from restoring it', async t => {
  const writing = Promise.withResolvers<void>();
  let held = false;
  const app = worker({}, false, {}, [], {
    beforeLocalSet(updates) {
      const state = (updates.multiAiWorkflowCheckpoint as WorkflowCheckpoint)?.current?.state;
      if (state === 'submission_pending') {
        held = true;
        return writing.promise;
      }
    },
  });
  t.after(() => { writing.resolve(); app.close(); });
  await app.ready;
  const running = app.send('debate');
  await waitUntil(() => app.sent.length === 1, 'delivery');
  const first = app.sent[0];
  const sender = { tab: { id: first.tabId, url: AI_PROVIDERS[first.provider as keyof typeof AI_PROVIDERS].url } };
  app.receive({ ...first, action: 'PROVIDER_REQUEST_STATE', payload: {
    state: 'submission_pending', submission: 'uncertain',
  } }, sender);
  await waitUntil(() => held, 'progress write');
  app.receive({ ...first, action: 'PROVIDER_REQUEST_STATE', payload: {
    state: 'submission_accepted', submission: 'submitted',
  } }, sender);
  let acknowledged = false;
  const stopping = stop(app).then(result => { acknowledged = result.ok; });
  await flush();
  assert.equal(acknowledged, false);
  writing.resolve();
  await stopping;
  assert.equal(acknowledged, true);
  await running;
  assert.equal(app.local.multiAiWorkflowCheckpoint, undefined);
  assert.equal(app.session.multiAiActiveWorkflow, undefined);
  await assertNoRestart(app);
});

test('Stop reports failed cleanup if storage cannot remove or invalidate the checkpoint', async t => {
  const app = worker({}, false, {}, [], {
    beforeLocalRemove() { throw new Error('cannot remove checkpoint'); },
    beforeLocalSet(updates) {
      if (updates.multiAiWorkflowCheckpoint === null) throw new Error('cannot invalidate checkpoint');
    },
  });
  t.after(app.close);
  await app.ready;
  const running = app.send('debate');
  await waitUntil(() => app.sent.length === 1, 'delivery');
  const result = await stop(app);
  assert.equal(result.ok, false);
  assert.match(result.error, /cannot invalidate checkpoint/);
  await running;
  assert.equal(app.session.multiAiActiveWorkflow, undefined);
  assert.equal((await app.command(freshTab)).ok, true);
  assert.equal(terminalStatuses(app).length, 1);
});
