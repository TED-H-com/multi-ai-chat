import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { createWorkflowCheckpoint, type WorkflowCheckpoint } from '../src/shared/workflowCheckpoint.ts';
import { waitUntil, worker } from './helpers/workerHarness.mts';

const reconnect = { action: 'GET_CONNECTIONS', payload: { sessionId: 'session', clientId: 'reopened' } };

async function interruptedDebate(t: TestContext) {
  const first = worker({}, false);
  t.after(first.close);
  void first.send('debate');
  await waitUntil(() => first.sent.length === 1, 'opening argument');
  const request = first.sent[0];
  first.receive({ ...request, action: 'PROVIDER_REQUEST_STATE', payload: {
    state: 'generating', submission: 'submitted',
  } }, { tab: { id: request.tabId, url: 'https://chatgpt.com/' } });
  await waitUntil(() => (first.local.multiAiWorkflowCheckpoint as WorkflowCheckpoint).current?.state === 'generating', 'saved request');
  first.close();
  return { local: first.local, session: first.session, request };
}

async function restoredDecision(t: TestContext) {
  const { local, session } = await interruptedDebate(t);
  const app = worker(local, true, {}, [], { session });
  t.after(app.close);
  await app.command(reconnect);
  await waitUntil(() => app.broadcasts.some(message => message.action === 'STEP_RECOVERY_REQUIRED'), 'restored decision');
  return app;
}

test('a timed-out restored Debate leaves the next Free reply with its own turn and no role', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const app = await restoredDecision(t);
  t.mock.timers.tick(240_000);
  await setImmediate();
  assert.equal(app.local.multiAiWorkflowCheckpoint, undefined);
  const next = await app.send('free', ['gemini']);
  const diagnostic = app.broadcasts.find(message => message.workflowId === next.workflowId
    && message.payload?.stage === 'response_extracted');
  assert.equal(diagnostic.payload.turnId, 'free:gemini');
  assert.equal(diagnostic.payload.role, undefined);
});

test('late restore cleanup preserves a new Debate turn with the same role', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const app = await restoredDecision(t);
  const done = Promise.withResolvers<void>();
  const turn = Promise.withResolvers<void>();
  t.after(() => { done.resolve(); turn.resolve(); });
  let finishing = false;
  let starting = false;
  app.holdBroadcasts(message => {
    if (message.payload?.done) {
      finishing = true;
      return done.promise;
    }
    if (message.payload?.stage === 'turn_started') {
      starting = true;
      return turn.promise;
    }
  });
  t.mock.timers.tick(240_000);
  await waitUntil(() => finishing, 'old terminal status');
  const next = app.send('debate');
  await waitUntil(() => starting, 'replacement opening turn');
  done.resolve();
  await setImmediate();
  turn.resolve();
  await next;
  assert.deepEqual(app.sent.map(message => message.provider), ['chatgpt', 'claude', 'grok', 'gemini']);
});

for (const waiting of [true, false]) {
  test(`Stop resets the saved request once ${waiting ? 'during initial readiness' : 'after its waiter is bound'}`, async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { local, session, request } = await interruptedDebate(t);
    const app = worker(local, false, {}, [], {
      session,
      deferStatusReport: provider => waiting && provider === 'claude',
      resumeSnapshot: { state: 'generating', submission: 'submitted' },
    });
    t.after(app.close);
    await app.command(reconnect);
    await app.ready;
    assert.ok(app.broadcasts.some(message => message.payload?.key === 'workflow.resuming'));
    assert.equal(app.pendingResponseCount(), waiting ? 0 : 1);
    const payload = { ...reconnect.payload, workflowId: request.workflowId };
    assert.equal((await app.command({ action: 'CANCEL_WORKFLOW', payload })).ok, true);
    t.mock.timers.tick(3000);
    await setImmediate();
    assert.deepEqual(app.stops.map(stop => [stop.tabId, stop.provider, stop.requestId, stop.workflowId]),
      [[request.tabId, request.provider, request.requestId, request.workflowId]]);
    assert.equal(app.local.multiAiWorkflowCheckpoint, undefined);
    assert.equal(app.pendingResponseCount(), 0);
    assert.equal(app.pendingTimerCount(), 0);
    assert.equal(app.sent.length, 0);
  });
}

test('Stop during a restored decision resets the saved request only once', async t => {
  const app = await restoredDecision(t);
  const { workflowId, failedRequestId } = app.broadcasts.find(message => message.action === 'STEP_RECOVERY_REQUIRED').payload;
  const payload = { ...reconnect.payload, workflowId };
  assert.equal((await app.command({ action: 'CANCEL_WORKFLOW', payload })).ok, true);
  assert.deepEqual(app.stops.map(stop => stop.requestId), [failedRequestId]);
});

type App = ReturnType<typeof worker>;
const debateOrder = ['chatgpt', 'claude', 'grok', 'gemini'];
const urls = {
  chatgpt: 'https://chatgpt.com/c/opening',
  claude: 'https://claude.ai/chat/opposition',
  gemini: 'https://gemini.google.com/app/summary',
  grok: 'https://grok.com/c/judge',
};

function savedDebate() {
  return createWorkflowCheckpoint({
    workflowId: crypto.randomUUID(), sessionId: 'session', clientId: 'previous',
    mode: 'debate', text: 'Question', recovery: { enabled: true, policy: 'safe' },
  });
}

function assertWaiting(app: App) {
  assert.ok(app.broadcasts.some(message => message.payload?.key === 'workflow.resuming'));
  assert.ok(app.local.multiAiWorkflowCheckpoint);
  assert.equal(app.sent.length, 0);
  assert.equal(app.broadcasts.some(message => message.payload?.key === 'workflow.provider_unavailable'), false);
}

function commitPage(app: App, tabId: number, url: string) {
  app.setPendingUrl(tabId);
  app.setDocumentId(tabId, `new-${tabId}`);
  app.updateTab(tabId, { status: 'loading', url });
}

async function finishPages(app: App, t: TestContext) {
  for (const id of [1, 2, 3, 4]) app.updateTab(id, { status: 'complete' });
  await setImmediate();
  t.mock.timers.tick(500);
  await setImmediate();
  assert.deepEqual(app.sent.map(message => message.provider), debateOrder);
  assert.ok(app.sent.every(message => message.documentId === `new-${message.tabId}`));
  assert.equal(app.broadcasts.some(message => message.payload?.key === 'workflow.provider_unavailable'), false);
  assert.equal(app.local.multiAiWorkflowCheckpoint, undefined);
  assert.equal(app.pendingTimerCount(), 0);
}

test('a deferred Debate reconnecting after Retry waits for all destination pages', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const checkpoint = savedDebate();
  const app = worker({ multiAiWorkflowCheckpoint: checkpoint, pendingConversationSwitch: 'session' });
  t.after(app.close);
  await app.ready;
  await app.command(reconnect);
  await setImmediate();
  assert.equal(app.broadcasts.some(message => message.action === 'WORKFLOW_STATUS'), false);
  assert.deepEqual(app.local.multiAiWorkflowCheckpoint, checkpoint);

  app.holdNavigations(async (id, options) => { if (options?.url) app.beginNavigation(id, options.url); });
  assert.equal((await app.command({ action: 'RESTORE_PROVIDER_SESSIONS', payload: { urls } })).ok, true);
  assert.equal(app.navigations.length, 4);
  app.local.pendingConversationSwitch = null;
  await app.command(reconnect);
  await setImmediate();
  assertWaiting(app);
  for (const { tabId, url } of app.navigations) commitPage(app, tabId, url!);
  await finishPages(app, t);
});

test('a cold Debate waits past initial readiness after an early Ready from the loading document', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const app = worker({ multiAiWorkflowCheckpoint: savedDebate() });
  t.after(app.close);
  Object.values(urls).forEach((url, index) => commitPage(app, index + 1, url));
  await app.command(reconnect);
  await app.ready;
  app.receive({ action: 'STATUS_REPORT', provider: 'chatgpt', payload: { loggedIn: true } },
    { tab: { id: 1, url: urls.chatgpt, status: 'loading' } });
  t.mock.timers.tick(3000);
  await setImmediate();
  t.mock.timers.tick(2000);
  await setImmediate();
  assertWaiting(app);
  await finishPages(app, t);
});

test('a signed-out provider does not delay the other restored turns', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const app = worker({ multiAiWorkflowCheckpoint: savedDebate() }, true, { claude: false });
  t.after(app.close);
  await app.command(reconnect);
  await app.ready;
  assert.deepEqual(app.sent.map(message => message.provider), ['chatgpt', 'grok', 'gemini']);
  assert.equal(app.pendingTimerCount(), 0);
});

test('a silent provider goes through normal Safe recovery after 30 seconds', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const app = worker({ multiAiWorkflowCheckpoint: savedDebate() }, true, {}, [], {
    deferStatusReport: provider => provider === 'claude',
  });
  t.after(app.close);
  await app.command(reconnect);
  await app.ready;
  t.mock.timers.tick(3000);
  await setImmediate();
  t.mock.timers.tick(26_000);
  await setImmediate();
  assertWaiting(app);
  t.mock.timers.tick(1000);
  await setImmediate();
  assert.deepEqual(app.sent.map(message => message.provider), ['chatgpt', 'grok', 'gemini']);
  assert.equal(app.broadcasts.filter(message => message.payload?.key === 'workflow.provider_unavailable').length, 1);
  assert.equal(app.pendingTimerCount(), 0);
});

test('a page that cannot tell its sign-in state holds the restore for five more seconds, not thirty', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const app = worker({ multiAiWorkflowCheckpoint: savedDebate() }, true, { claude: null });
  t.after(app.close);
  await app.command(reconnect);
  await app.ready;
  t.mock.timers.tick(3000);
  await setImmediate();
  t.mock.timers.tick(4900);
  await setImmediate();
  assertWaiting(app);
  t.mock.timers.tick(200);
  await setImmediate();
  assert.deepEqual(app.sent.map(message => message.provider), ['chatgpt', 'grok', 'gemini']);
  assert.equal(app.broadcasts.filter(message => message.payload?.key === 'workflow.provider_unavailable').length, 1);
  assert.equal(app.pendingTimerCount(), 0);
});

test('a page that becomes Ready while its editor is still mounting takes part in the restore', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const app = worker({ multiAiWorkflowCheckpoint: savedDebate() }, true, { claude: null });
  t.after(app.close);
  await app.command(reconnect);
  await app.ready;
  t.mock.timers.tick(3000);
  await setImmediate();
  t.mock.timers.tick(2000);
  await setImmediate();
  assertWaiting(app);
  app.receive({ action: 'STATUS_REPORT', provider: 'claude', payload: { loggedIn: true } },
    { tab: { id: 2, url: 'https://claude.ai/new', status: 'complete' } });
  await setImmediate();
  t.mock.timers.tick(100);
  await setImmediate();
  assert.deepEqual(app.sent.map(message => message.provider), debateOrder);
  assert.equal(app.broadcasts.some(message => message.payload?.key === 'workflow.provider_unavailable'), false);
  assert.equal(app.pendingTimerCount(), 0);
});

test('a page that starts loading again after an unknown report is waited for like any loading page', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const app = worker({ multiAiWorkflowCheckpoint: savedDebate() }, true, { claude: null });
  t.after(app.close);
  await app.command(reconnect);
  await app.ready;
  t.mock.timers.tick(3000);
  await setImmediate();
  // The sign-in page redirects to the chat, which has not reported yet.
  app.failStatusProbe('claude', 'The message port closed before a response was received.');
  commitPage(app, 2, urls.claude);
  await setImmediate();
  t.mock.timers.tick(9000);
  await setImmediate();
  assertWaiting(app);
  app.failStatusProbe('claude');
  app.updateTab(2, { status: 'complete' });
  await setImmediate();
  app.receive({ action: 'STATUS_REPORT', provider: 'claude', payload: { loggedIn: true } },
    { tab: { id: 2, url: urls.claude, status: 'complete' } });
  await setImmediate();
  t.mock.timers.tick(100);
  await setImmediate();
  assert.deepEqual(app.sent.map(message => message.provider), debateOrder);
  assert.equal(app.pendingTimerCount(), 0);
});

test('an unknown report checked across a reload does not shorten the wait for the reloading page', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const app = worker({ multiAiWorkflowCheckpoint: savedDebate() }, true, { claude: null });
  t.after(app.close);
  await app.command(reconnect);
  await app.ready;
  t.mock.timers.tick(3000);
  await setImmediate();
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  app.holdDocumentProbes(async tabId => { if (tabId === 2) await held; });
  // The same page reports again, and the tab starts loading while that report is checked.
  app.receive({ action: 'STATUS_REPORT', provider: 'claude', payload: { loggedIn: null } },
    { tab: { id: 2, url: 'https://claude.ai/new', status: 'complete' } });
  app.failStatusProbe('claude', 'The message port closed before a response was received.');
  app.updateTab(2, { status: 'loading', url: urls.claude });
  release();
  await setImmediate();
  app.holdDocumentProbes();
  app.setDocumentId(2, 'new-2');
  t.mock.timers.tick(9000);
  await setImmediate();
  assertWaiting(app);
});

test('Stop during the five seconds for an unknown page ends the wait and leaves no timer', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const checkpoint = savedDebate();
  const app = worker({ multiAiWorkflowCheckpoint: checkpoint }, true, { claude: null });
  t.after(app.close);
  await app.command(reconnect);
  await app.ready;
  t.mock.timers.tick(3000);
  await setImmediate();
  t.mock.timers.tick(1000);
  await setImmediate();
  assertWaiting(app);
  const payload = { ...reconnect.payload, workflowId: checkpoint.workflowId };
  assert.equal((await app.command({ action: 'CANCEL_WORKFLOW', payload })).ok, true);
  assert.equal(app.pendingTimerCount(), 0);
  t.mock.timers.tick(10_000);
  await setImmediate();
  assert.equal(app.sent.length, 0);
  assert.equal(app.pendingTimerCount(), 0);
});

test('Stop releases the extended readiness wait immediately and stops the saved request', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { local, session, request } = await interruptedDebate(t);
  const app = worker(local, true, {}, [], { session, deferStatusReport: provider => provider === 'claude' });
  t.after(app.close);
  await app.command(reconnect);
  await app.ready;
  t.mock.timers.tick(3000);
  await setImmediate();
  assertWaiting(app);
  assert.equal(app.broadcasts.some(message => message.action === 'STEP_RECOVERY_REQUIRED'), false);
  const payload = { ...reconnect.payload, workflowId: request.workflowId };
  assert.equal((await app.command({ action: 'CANCEL_WORKFLOW', payload })).ok, true);
  assert.equal(app.pendingTimerCount(), 0);
  assert.deepEqual(app.stops.map(stop => stop.requestId), [request.requestId]);
  assert.equal(app.local.multiAiWorkflowCheckpoint, undefined);
});

test('a failed status probe cannot end the wait for a pending navigation', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const app = worker({ multiAiWorkflowCheckpoint: savedDebate() });
  t.after(app.close);
  await app.ready;
  app.holdNavigations(async (id, options) => { if (options?.url) app.beginNavigation(id, options.url); });
  await app.command({ action: 'RESTORE_PROVIDER_SESSIONS', payload: { urls } });
  for (const { tabId, url } of app.navigations) {
    if (tabId === 2) continue;
    commitPage(app, tabId, url!);
    app.updateTab(tabId, { status: 'complete' });
  }
  await setImmediate();
  app.failStatusProbe('claude', 'The message port closed before a response was received.');
  await app.command(reconnect);
  await setImmediate();
  t.mock.timers.tick(500);
  await setImmediate();
  assertWaiting(app);
  app.failStatusProbe('claude');
  commitPage(app, 2, urls.claude);
  app.updateTab(2, { status: 'complete' });
  await setImmediate();
  t.mock.timers.tick(500);
  await setImmediate();
  assert.deepEqual(app.sent.map(message => message.provider), debateOrder);
  assert.equal(app.pendingTimerCount(), 0);
});

test('closing the last checking tab releases the restore wait', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const app = worker({ multiAiWorkflowCheckpoint: savedDebate() }, true, {}, [], {
    deferStatusReport: provider => provider === 'claude',
  });
  t.after(app.close);
  await app.command(reconnect);
  await app.ready;
  t.mock.timers.tick(3000);
  await setImmediate();
  assertWaiting(app);
  app.removeTab(2);
  await setImmediate();
  t.mock.timers.tick(100);
  await setImmediate();
  assert.deepEqual(app.sent.map(message => message.provider), ['chatgpt', 'grok', 'gemini']);
  assert.equal(app.pendingTimerCount(), 0);
});

const completed = { state: 'response_complete', submission: 'submitted', response: 'late answer' } as const;

test('failed checkpoint removal and invalidation cannot restart a stopped Debate at Claude', async t => {
  const first = worker({}, false, {}, [], {
    beforeLocalRemove() { throw new Error('cannot remove checkpoint'); },
    beforeLocalSet(updates) {
      if (updates.multiAiWorkflowCheckpoint === null) throw new Error('cannot invalidate checkpoint');
    },
  });
  t.after(first.close);
  const running = first.send('debate');
  await waitUntil(() => first.sent.length === 1, 'opening argument');
  const payload = { workflowId: first.sent[0].workflowId, sessionId: 'session', clientId: 'client' };
  const result = await first.command({ action: 'CANCEL_WORKFLOW', payload });
  await running;
  assert.equal(result.ok, false);
  assert.match(result.error, /cannot invalidate checkpoint/);
  assert.ok(first.local.multiAiWorkflowCheckpoint);
  assert.equal(first.session.multiAiActiveWorkflow, undefined);
  assert.equal(first.session.multiAiCancelledWorkflow, payload.workflowId);

  const app = worker(first.local, false, {}, [], { session: first.session, resumeSnapshot: completed });
  t.after(app.close);
  await app.command(reconnect);
  await app.ready;
  assert.deepEqual(app.sent.map(message => message.provider), []);
  assert.equal(app.broadcasts.some(message => message.action === 'WORKFLOW_STATUS'), false);
  assert.equal(app.local.multiAiWorkflowCheckpoint, undefined);
});

test('an unrelated cancellation leaves an interrupted Debate free to continue at Claude', async t => {
  const { local } = await interruptedDebate(t);
  const app = worker(local, true, {}, [], {
    session: { multiAiCancelledWorkflow: crypto.randomUUID() }, resumeSnapshot: completed,
  });
  t.after(app.close);
  await app.command(reconnect);
  await app.ready;
  assert.deepEqual(app.sent.map(message => message.provider), debateOrder.slice(1));
  assert.equal(app.local.multiAiWorkflowCheckpoint, undefined);
});

test('a new workflow replaces the cancelled checkpoint before forgetting its cancellation', async t => {
  const previous = savedDebate();
  let failWrite = true;
  const app = worker({ multiAiWorkflowCheckpoint: previous }, false, {}, [], {
    session: { multiAiCancelledWorkflow: previous.workflowId },
    beforeLocalSet() { if (failWrite) throw new Error('local storage unavailable'); },
  });
  t.after(app.close);
  assert.equal((await app.send('free', ['gemini'])).ok, false);
  assert.equal(app.local.multiAiWorkflowCheckpoint, previous);
  assert.equal(app.session.multiAiCancelledWorkflow, previous.workflowId);
  failWrite = false;
  const running = app.send('free', ['gemini']);
  await waitUntil(() => app.sent.length === 1, 'new workflow');
  assert.equal(app.session.multiAiCancelledWorkflow, undefined);
  app.complete(app.sent[0]);
  await running;
});

test('a failed cancellation record does not prevent Stop or the local invalidation fallback', async t => {
  let attempted = false;
  const app = worker({}, false, {}, [], {
    beforeStorageSet(area, updates) {
      if (area === 'session' && updates.multiAiCancelledWorkflow) {
        attempted = true;
        throw new Error('session write unavailable');
      }
    },
    beforeLocalRemove() { throw new Error('cannot remove checkpoint'); },
  });
  t.after(app.close);
  const running = app.send('debate');
  await waitUntil(() => app.sent.length === 1, 'opening argument');
  const payload = { workflowId: app.sent[0].workflowId, sessionId: 'session', clientId: 'client' };
  assert.equal((await app.command({ action: 'CANCEL_WORKFLOW', payload })).ok, true);
  await running;
  assert.equal(attempted, true);
  assert.equal(app.session.multiAiActiveWorkflow, undefined);
  assert.equal(app.local.multiAiWorkflowCheckpoint, null);
});

test('a delayed rollback after the cancellation lookup preserves the replacement workflow', async t => {
  const checkpoint = savedDebate();
  const read = Promise.withResolvers<void>();
  let rollingBack = false;
  const app = worker({ multiAiWorkflowCheckpoint: checkpoint }, false, {}, [], {
    beforeStorageSet(area, updates) {
      if (area !== 'session' || (updates.multiAiActiveWorkflow as { workflowId: string })?.workflowId !== checkpoint.workflowId) return;
      // Delay only the cleanup read after the cancellation lookup.
      app.holdSessionGets(() => { rollingBack = true; return read.promise; });
      throw new Error('quota exceeded');
    },
  });
  t.after(() => { read.resolve(); app.close(); });
  await app.command(reconnect);
  await waitUntil(() => rollingBack, 'failed restore cleanup');
  const next = app.send('free', ['gemini']);
  await setImmediate();
  app.holdSessionGets();
  read.resolve();
  await waitUntil(() => app.sent.length === 1, 'replacement send');
  const { workflowId } = app.sent[0];
  assert.notEqual(workflowId, checkpoint.workflowId);
  assert.equal((app.session.multiAiActiveWorkflow as { workflowId: string }).workflowId, workflowId);
  assert.equal((app.local.multiAiWorkflowCheckpoint as WorkflowCheckpoint).workflowId, workflowId);
  app.complete(app.sent[0]);
  await next;
});
