import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { createWorkflowCheckpoint, type WorkflowCheckpoint } from '../src/shared/workflowCheckpoint.ts';
import { acceptWorkflowResponse, activeWorkflowAfterStatus } from '../src/sidepanel/stepRecoveryMessages.ts';
import { worker, waitUntil } from './helpers/workerHarness.mts';

const reconnect = { action: 'GET_CONNECTIONS', payload: { sessionId: 'session', clientId: 'reopened' } };
const debateProviders = ['chatgpt', 'claude', 'grok', 'gemini'];

function debate() {
  return createWorkflowCheckpoint({
    workflowId: crypto.randomUUID(), sessionId: 'session', clientId: 'previous',
    mode: 'debate', text: 'Question', recovery: { enabled: true, policy: 'safe' },
  });
}

function reportChatGPT(app: ReturnType<typeof worker>, loggedIn: boolean | null) {
  app.receive({ action: 'STATUS_REPORT', provider: 'chatgpt', payload: { loggedIn } },
    { tab: { id: 1, url: 'https://chatgpt.com/' } });
}

test('Free waits for cold tab discovery before choosing its targets', async t => {
  const discovery = Promise.withResolvers<void>();
  const app = worker({}, true, {}, [], { beforeQuery: () => discovery.promise });
  t.after(() => { discovery.resolve(); app.close(); });
  const send = app.send();
  await app.ready;
  discovery.resolve();
  await send;
  assert.deepEqual(app.sent.map(message => message.provider as string).sort(), [...debateProviders].sort());
  assert.equal(app.broadcasts.some(message => message.provider === 'system'), false);
});

test('automatic Debate restore waits for discovery instead of skipping every turn', async t => {
  const discovery = Promise.withResolvers<void>();
  const app = worker({ multiAiWorkflowCheckpoint: debate() }, true, {}, [], { beforeQuery: () => discovery.promise });
  t.after(() => { discovery.resolve(); app.close(); });
  await app.command(reconnect);
  await app.ready;
  discovery.resolve();
  await waitUntil(() => app.broadcasts.some(message => message.payload?.done), 'Debate completion');
  assert.deepEqual(app.sent.map(message => message.provider), debateProviders);
});

test('cold restore queries a submitted request before offering manual recovery', async t => {
  const first = worker({}, false);
  t.after(first.close);
  void first.send('debate');
  await waitUntil(() => first.sent.length === 1, 'opening argument');
  const request = first.sent[0];
  first.receive({ ...request, action: 'PROVIDER_REQUEST_STATE', payload: {
    state: 'submission_accepted', submission: 'submitted',
  } }, { tab: { id: request.tabId, url: 'https://chatgpt.com/' } });
  await waitUntil(() => (first.local.multiAiWorkflowCheckpoint as WorkflowCheckpoint).current?.submission === 'submitted', 'saved acceptance');

  const discovery = Promise.withResolvers<void>();
  const app = worker(first.local, true, {}, [], {
    session: first.session, beforeQuery: () => discovery.promise,
    resumeSnapshot: { state: 'response_complete', submission: 'submitted', response: 'recovered argument' },
  });
  t.after(() => { discovery.resolve(); app.close(); });
  await app.command(reconnect);
  await app.ready;
  discovery.resolve();
  await waitUntil(() => app.broadcasts.some(message => message.payload?.done || message.action === 'STEP_RECOVERY_REQUIRED'), 'restore outcome');
  assert.equal(app.broadcasts.some(message => message.action === 'STEP_RECOVERY_REQUIRED'), false);
  assert.ok(app.broadcasts.some(message => message.requestId === request.requestId && message.payload === 'recovered argument'));
  assert.deepEqual(app.sent.map(message => message.provider), debateProviders.slice(1));
});

for (const operation of ['send', 'restore']) {
  test(`${operation} waits beyond the probe acknowledgement and an inconclusive report`, async t => {
    const restoring = operation === 'restore';
    const app = worker(restoring ? { multiAiWorkflowCheckpoint: debate() } : {}, true, {}, [], {
      deferStatusReport: provider => provider === 'chatgpt',
    });
    t.after(app.close);
    const running = restoring ? app.command(reconnect) : app.send('free', ['chatgpt']);
    await app.ready;
    reportChatGPT(app, null);
    await setImmediate();
    assert.equal(app.broadcasts.some(message => message.payload?.done), false);
    assert.equal(app.sent.length, 0);
    reportChatGPT(app, true);
    await running;
    await waitUntil(() => app.broadcasts.some(message => message.payload?.done), 'workflow completion');
    assert.deepEqual(app.sent.map(message => message.provider), restoring ? debateProviders : ['chatgpt']);
    assert.equal(app.pendingTimerCount(), 0);
  });
}

test('a failed startup query gets a fresh discovery attempt for Free', async t => {
  let queries = 0;
  const app = worker({}, true, {}, [], {
    async beforeQuery() {
      if (++queries === 1) throw new Error('worker restarting');
    },
  });
  t.after(app.close);
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.provider), ['chatgpt']);
  assert.equal(queries, 2);
});

test('missing, signed-out and failed tabs do not hold up ready providers', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const app = worker({}, true, { grok: false }, ['gemini']);
  t.after(app.close);
  app.failStatusProbe('claude', 'port closed');
  const running = app.send();
  await app.ready;
  assert.deepEqual(app.sent.map(message => message.provider), ['chatgpt']);
  await running;
  assert.equal(app.pendingTimerCount(), 0);
});

test('a silent tab bounds the first wait and a late Ready still enables the next send', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const app = worker({}, true, {}, [], { deferStatusReport: provider => provider === 'chatgpt' });
  t.after(app.close);
  const running = app.send();
  await app.ready;
  assert.equal(app.sent.length, 0);
  t.mock.timers.tick(3000);
  await setImmediate();
  assert.deepEqual(app.sent.map(message => message.provider as string).sort(), ['claude', 'gemini', 'grok']);
  await running;
  reportChatGPT(app, true);
  await app.send('free', ['chatgpt']);
  assert.equal(app.sent.at(-1).provider, 'chatgpt');
  assert.equal(app.pendingTimerCount(), 0);
});

test('session navigation does not wait for outgoing status reports', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const app = worker({}, true, {}, [], { deferStatusReport: () => true });
  t.after(app.close);
  const reset = app.command({ action: 'RESET_PROVIDER_SESSIONS', payload: { providers: ['chatgpt'] } });
  await app.ready;
  assert.deepEqual(app.navigated, [1]);
  assert.equal((await reset).ok, true);
});

test('a stalled tab query shares the readiness deadline and can still populate a warm worker', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const discovery = Promise.withResolvers<void>();
  const app = worker({}, true, {}, [], { beforeQuery: () => discovery.promise });
  t.after(() => { discovery.resolve(); app.close(); });
  const running = app.send();
  await app.ready;
  assert.equal(app.broadcasts.some(message => message.payload?.done), false);
  t.mock.timers.tick(3000);
  await running;
  assert.equal(app.sent.length, 0);
  discovery.resolve();
  await setImmediate();
  reportChatGPT(app, null);
  await app.send('free', ['claude']);
  assert.deepEqual(app.sent.map(message => message.provider), ['claude']);
});

test('a pending switch keeps Debate saved and silent until a later reconnect after navigation', async t => {
  const checkpoint = debate();
  const marker = { ...reconnect.payload, workflowId: checkpoint.workflowId, startedAt: checkpoint.createdAt };
  const app = worker({ multiAiWorkflowCheckpoint: checkpoint, pendingConversationSwitch: 'session' }, true, {}, [], {
    session: { multiAiActiveWorkflow: marker },
  });
  t.after(app.close);
  await app.ready;
  await app.command(reconnect);
  await setImmediate();
  assert.equal(app.sent.length, 0);
  assert.equal(app.broadcasts.some(message => message.action === 'WORKFLOW_STATUS' || message.provider === 'system'), false);
  assert.deepEqual(app.local.multiAiWorkflowCheckpoint, checkpoint);
  assert.deepEqual(app.session.multiAiActiveWorkflow, marker);

  const switched = await app.command({ action: 'RESET_PROVIDER_SESSIONS' });
  assert.equal(switched.ok, true);
  app.local.pendingConversationSwitch = null;
  for (const tabId of app.navigated) {
    app.setDocumentId(tabId, `new-${tabId}`);
    app.updateTab(tabId, { status: 'complete' });
  }
  await app.command(reconnect);
  await waitUntil(() => !app.local.multiAiWorkflowCheckpoint, 'resumed Debate completion');
  assert.deepEqual(app.sent.map(message => message.provider), debateProviders);
  assert.ok(app.sent.every(message => message.documentId === `new-${message.tabId}`));
});

test('restore rechecks a switch saved while waiting for the workflow start gate', async t => {
  const creation = Promise.withResolvers<void>();
  const checkpoint = debate();
  const app = worker({ multiAiWorkflowCheckpoint: checkpoint }, true, {}, [], {
    async beforeCreate(tab) {
      await creation.promise;
      tab.status = 'complete';
    },
  });
  t.after(() => { creation.resolve(); app.close(); });
  await app.ready;
  const opening = app.command({ action: 'OPEN_LOGIN', provider: 'claude', payload: { fresh: true } });
  await waitUntil(() => app.created.length === 1, 'tab creation inside the gate');
  await app.command(reconnect);
  await setImmediate();
  app.local.pendingConversationSwitch = checkpoint.sessionId;
  creation.resolve();
  assert.equal((await opening).ok, true);
  await setImmediate();
  assert.equal(app.sent.length, 0);
  assert.equal(app.broadcasts.some(message => message.action === 'WORKFLOW_STATUS'), false);
  assert.deepEqual(app.local.multiAiWorkflowCheckpoint, checkpoint);

  app.local.pendingConversationSwitch = null;
  await app.command(reconnect);
  await waitUntil(() => !app.local.multiAiWorkflowCheckpoint, 'completion after clearing the switch');
  assert.deepEqual(app.sent.map(message => message.provider), debateProviders);
});

test('a switch in another session does not block this Debate', async t => {
  const app = worker({ multiAiWorkflowCheckpoint: debate(), pendingConversationSwitch: 'other' });
  t.after(app.close);
  await app.command(reconnect);
  await waitUntil(() => !app.local.multiAiWorkflowCheckpoint, 'unrelated session completion');
  assert.deepEqual(app.sent.map(message => message.provider), debateProviders);
  assert.equal(app.local.pendingConversationSwitch, 'other');
});

// Apply the same workflow scope and response checks as the reopened panel.
function reopenedPanel(app: ReturnType<typeof worker>) {
  let active: string | undefined;
  let busy = false;
  const errors: string[] = [];
  const statuses: string[] = [];
  for (const message of app.broadcasts) {
    const status = message.payload;
    if (message.action === 'WORKFLOW_STATUS' && status.clientId === reconnect.payload.clientId
      && status.sessionId === reconnect.payload.sessionId && status.workflowId && (!active || active === status.workflowId)) {
      active = status.done ? activeWorkflowAfterStatus(active, status) : status.workflowId;
      busy = !status.done;
      statuses.push(status.done ? 'done' : status.key);
    }
    if (message.action === 'RESPONSE_DONE' && message.provider === 'system'
      && acceptWorkflowResponse(message.workflowId, active, new Set())) errors.push(message.payload);
  }
  return { busy, errors, statuses };
}

for (const area of ['session', 'local']) {
  test(`a reopened panel sees a ${area} quota failure during restore`, async t => {
    const checkpoint = debate();
    const app = worker({ multiAiWorkflowCheckpoint: checkpoint }, true, {}, [], {
      beforeStorageSet(storage, updates) {
        if (area === storage && (updates.multiAiActiveWorkflow || updates.multiAiWorkflowCheckpoint)) {
          throw new Error('QUOTA_BYTES exceeded');
        }
      },
    });
    t.after(app.close);
    await app.ready;
    await app.command(reconnect);
    await waitUntil(() => !app.local.multiAiWorkflowCheckpoint, 'restore rollback');
    const panel = reopenedPanel(app);
    assert.equal(panel.busy, false);
    assert.equal(panel.errors.length, 1);
    assert.match(panel.errors[0], /QUOTA_BYTES/);
    assert.deepEqual(panel.statuses, ['workflow.resuming', 'done']);
    assert.equal(app.sent.length, 0);
  });

  test(`the adopting panel leaves the busy state when the initial ${area} write fails`, async t => {
    const write = Promise.withResolvers<void>();
    let writing = false;
    const app = worker({}, true, {}, [], {
      async beforeStorageSet(storage, updates) {
        if (area === storage && (updates.multiAiActiveWorkflow || updates.multiAiWorkflowCheckpoint)) {
          writing = true;
          await write.promise;
          throw new Error('QUOTA_BYTES exceeded');
        }
      },
    });
    t.after(() => { write.resolve(); app.close(); });
    await app.ready;
    const running = app.send('debate');
    await waitUntil(() => writing, 'pending initial write');
    await app.command(reconnect);
    await waitUntil(() => reopenedPanel(app).busy, 'adopted workflow');
    write.resolve();
    const result = await running;
    assert.equal(result.ok, false);
    assert.match(result.error, /QUOTA_BYTES/);
    const panel = reopenedPanel(app);
    assert.equal(panel.busy, false);
    assert.deepEqual(panel.statuses, ['workflow.starting', 'done']);
    assert.equal(panel.errors.length, 1);
    assert.match(panel.errors[0], /QUOTA_BYTES/);
    assert.equal(app.sent.length, 0);
    assert.equal(app.session.multiAiActiveWorkflow, undefined);
    assert.equal(app.local.multiAiWorkflowCheckpoint, undefined);
  });
}

for (const outcome of ['completed', 'cancelled']) {
  test(`a ${outcome} start has only one terminal status for the adopting panel`, async t => {
    const write = Promise.withResolvers<void>();
    let writing = false;
    const app = worker({}, true, {}, [], {
      async beforeLocalSet(updates) {
        if (updates.multiAiWorkflowCheckpoint) {
          writing = true;
          await write.promise;
          if (outcome === 'cancelled') throw new Error('late write failure');
        }
      },
    });
    t.after(() => { write.resolve(); app.close(); });
    await app.ready;
    const workflowId = crypto.randomUUID();
    const running = app.send('free', ['chatgpt'], { workflowId });
    await waitUntil(() => writing, 'pending initial write');
    await app.command(reconnect);
    await waitUntil(() => reopenedPanel(app).busy, 'adopted workflow');
    // Stop clears saved progress behind the pending write before it answers.
    const cancel = outcome === 'cancelled'
      ? app.command({ action: 'CANCEL_WORKFLOW', payload: { ...reconnect.payload, workflowId } })
      : undefined;
    if (cancel) await setImmediate();
    write.resolve();
    if (cancel) assert.equal((await cancel).ok, true);
    await running;
    const panel = reopenedPanel(app);
    assert.equal(panel.busy, false);
    assert.equal(panel.statuses.filter(status => status === 'done').length, 1);
    assert.deepEqual(panel.errors, []);
    assert.equal(app.sent.length, outcome === 'cancelled' ? 0 : 1);
  });
}

test('rollback during a panel handoff reports the error before closing the new owner', async t => {
  const write = Promise.withResolvers<void>();
  const handoff = Promise.withResolvers<void>();
  let writing = false;
  let transferring = false;
  const app = worker({}, true, {}, [], {
    async beforeLocalSet(updates) {
      if (!updates.multiAiWorkflowCheckpoint) return;
      writing = true;
      await write.promise;
      throw new Error('QUOTA_BYTES exceeded');
    },
  });
  t.after(() => { write.resolve(); handoff.resolve(); app.close(); });
  await app.ready;
  app.holdBroadcasts(message => {
    if (message.action === 'WORKFLOW_STATUS' && message.payload.cancelled && message.payload.clientId === 'client') {
      transferring = true;
      return handoff.promise;
    }
  });
  const running = app.send('debate');
  await waitUntil(() => writing, 'pending initial write');
  await app.command(reconnect);
  await waitUntil(() => transferring, 'handoff');
  write.resolve();
  assert.equal((await running).ok, false);
  handoff.resolve();
  await setImmediate();
  const panel = reopenedPanel(app);
  assert.deepEqual(panel.statuses, ['workflow.starting', 'done']);
  assert.equal(panel.errors.length, 1);
  assert.match(panel.errors[0], /QUOTA_BYTES/);
  assert.equal(panel.busy, false);
});
