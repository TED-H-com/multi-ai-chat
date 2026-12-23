import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { createWorkflowCheckpoint, type WorkflowCheckpoint } from '../src/shared/workflowCheckpoint.ts';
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
