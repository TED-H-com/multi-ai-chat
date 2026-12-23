import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import type { WorkflowCheckpoint } from '../src/shared/workflowCheckpoint.ts';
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
