import assert from 'node:assert/strict';
import test from 'node:test';
import { encodeError } from '../src/shared/errors.ts';
import type { WorkflowCheckpoint } from '../src/shared/workflowCheckpoint.ts';
import { completeRemaining, waitUntil, worker } from './helpers/workerHarness.mts';

type App = ReturnType<typeof worker>;

function checkpoint(app: App) {
  return app.local.multiAiWorkflowCheckpoint as WorkflowCheckpoint;
}

function recovery(app: App) {
  return app.broadcasts.find(message => message.action === 'STEP_RECOVERY_REQUIRED')?.payload;
}

for (const key of ['error.response_in_progress', 'error.not_ready']) {
  test(`Retry stays available when the content script refuses the command with ${key}`, async t => {
    const app = worker({}, false);
    t.after(app.close);
    await app.ready;
    app.holdSendAcknowledgements(({ provider }) => ({ ok: false, error: encodeError(key, { provider }) }));
    const running = app.send('debate');
    await waitUntil(() => !!recovery(app), 'command refusal');
    const decision = recovery(app);
    const first = app.sent[0];
    assert.equal(decision.reason, encodeError(key, { provider: first.provider }));
    assert.equal(decision.retryAllowed, true);
    assert.equal(checkpoint(app).current?.submission, 'not_submitted');
    assert.equal(checkpoint(app).failures.at(-1)?.submission, 'not_submitted');

    app.holdSendAcknowledgements();
    assert.equal((await app.command({ action: 'RESOLVE_STEP_RECOVERY', payload: { ...decision, action: 'retry' } })).ok, true);
    await completeRemaining(app, running);
    assert.equal(app.sent[1].payload.text, first.payload.text);
    assert.notEqual(app.sent[1].requestId, first.requestId);
    assert.equal(app.sent.length, 5);
  });
}

test('a command rejection with a reported failure keeps the scoped error authoritative', async t => {
  const app = worker({}, false);
  t.after(app.close);
  await app.ready;
  app.holdSendAcknowledgements(message => {
    const error = encodeError('error.input_injection_failed', { provider: message.provider });
    app.fail(message, `[Error: ${error}]`);
    return { ok: false, error: 'editor readback failed', failureAlreadyReported: true };
  });
  void app.send('debate');
  await waitUntil(() => !!recovery(app), 'scoped insertion failure');
  assert.equal(recovery(app).reason, encodeError('error.input_injection_failed', { provider: app.sent[0].provider }));
  assert.equal(recovery(app).retryAllowed, true);
});

test('a missing delivery acknowledgement still blocks Retry', async t => {
  const app = worker({}, false);
  t.after(app.close);
  await app.ready;
  app.holdSendAcknowledgements(() => undefined);
  void app.send('debate');
  await waitUntil(() => !!recovery(app), 'unconfirmed delivery');
  assert.equal(recovery(app).retryAllowed, false);
  assert.equal(checkpoint(app).current?.submission, 'uncertain');
});
