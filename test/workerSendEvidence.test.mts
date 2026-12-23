import assert from 'node:assert/strict';
import test from 'node:test';
import { AI_PROVIDERS } from '../src/shared/constants.ts';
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

function reportState(app: App, request: App['sent'][number], state: string, submission: string) {
  const { provider, tabId, documentId } = request;
  app.receive({ ...request, action: 'PROVIDER_REQUEST_STATE', payload: { state, submission } }, {
    tab: { id: tabId, url: AI_PROVIDERS[provider as keyof typeof AI_PROVIDERS].url }, documentId, frameId: 0,
  });
}

for (const key of [
  'error.no_response_text', 'error.timeout', 'error.send_unconfirmed', 'error.send_failed',
  'error.input_disappeared', 'error.send_rejected', 'error.not_ready', 'error.unknown', 'quota', 'empty reply',
]) {
  test(`${key} cannot authorize a duplicate send after lost submission reports`, async t => {
    const app = worker({}, false);
    t.after(app.close);
    await app.ready;
    void app.send('coding');
    await waitUntil(() => app.sent.length === 1, 'first dispatch');
    const first = app.sent[0];
    reportState(app, first, 'prompt_inserted', 'not_submitted');
    await waitUntil(() => checkpoint(app).current?.state === 'prompt_inserted', 'saved insertion');
    const reason = key === 'quota' ? key : encodeError(key, { provider: first.provider });
    app.complete(first, key === 'empty reply' ? '' : `[Error: ${reason}]`);
    await waitUntil(() => !!recovery(app), 'terminal error');
    const decision = recovery(app);
    const retry = await app.command({ action: 'RESOLVE_STEP_RECOVERY', payload: { ...decision, action: 'retry' } });
    if (retry.ok) await waitUntil(() => app.sent.length === 2, 'replayed prompt');
    assert.equal(app.sent.filter(message => message.payload.text === first.payload.text).length, 1);
    assert.equal(retry.ok, false);
    assert.equal(decision.retryAllowed, false);
    assert.equal(checkpoint(app).current?.submission, 'uncertain');
    assert.equal(checkpoint(app).failures.at(-1)?.submission, 'uncertain');
  });
}

for (const key of [
  'error.input_not_found', 'error.input_injection_failed', 'error.existing_draft',
  'error.response_in_progress', 'error.send_action_unavailable', 'error.send_action_disabled',
]) {
  test(`a scoped ${key} confirms the provider never activated Send`, async t => {
    const app = worker({}, false);
    t.after(app.close);
    await app.ready;
    void app.send('debate');
    await waitUntil(() => app.sent.length === 1, 'first dispatch');
    const request = app.sent[0];
    app.fail(request, `[Error: ${encodeError(key, { provider: request.provider })}]`);
    await waitUntil(() => !!recovery(app), 'failure before Send');
    assert.equal(recovery(app).retryAllowed, true);
    assert.equal(checkpoint(app).current?.submission, 'not_submitted');
  });
}
