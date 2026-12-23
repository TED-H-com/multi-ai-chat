import assert from 'node:assert/strict';
import test from 'node:test';
import { AI_PROVIDERS } from '../src/shared/constants.ts';
import { decodeError, encodeError } from '../src/shared/errors.ts';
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

const flush = () => new Promise<void>(resolve => setImmediate(resolve));

for (const failure of ['transient', 'persistent']) {
  test(`a ${failure} probe failure during loading keeps a genuine document-scoped reply`, async t => {
    const app = worker({}, false);
    t.after(app.close);
    await app.ready;
    const running = app.send('free', ['gemini']);
    await waitUntil(() => app.sent.length === 1, 'bound request');
    const first = app.sent[0];
    let probes = 0;
    app.holdDocumentProbes(async () => {
      probes++;
      if (probes === 1 || failure === 'persistent') throw new Error('document probe unavailable');
    });
    app.updateTab(first.tabId, { status: 'loading', url: 'https://gemini.google.com/app/conversation' });
    await flush();
    assert.equal(app.pendingResponseCount(), 1);
    await waitUntil(() => probes >= 2 && app.pendingTimerCount() === 1, 'bounded document retries');
    assert.ok(probes <= 3);
    app.complete(first, 'foreign answer', 'different-document');
    await flush();
    assert.equal(app.pendingResponseCount(), 1);
    app.complete(first, 'genuine answer', first.documentId);
    await running;
    assert.equal(app.broadcasts.some(message => message.payload === 'foreign answer'), false);
    assert.ok(app.broadcasts.some(message => message.payload === 'genuine answer'));
    app.holdDocumentProbes();
    app.updateTab(first.tabId, { status: 'complete' });
    await flush();
    assert.equal((await app.command({ action: 'GET_CONNECTIONS' })).gemini.status, 'connected');
  });
}

test('a retry that identifies a replacement document ends the old request', async t => {
  const app = worker({}, false);
  t.after(app.close);
  await app.ready;
  const running = app.send('free', ['gemini']);
  await waitUntil(() => app.sent.length === 1, 'bound request');
  const first = app.sent[0];
  let probes = 0;
  app.holdDocumentProbes(async () => {
    if (++probes === 1) throw new Error('document probe unavailable');
  });
  app.setDocumentId(first.tabId, 'replacement');
  app.updateTab(first.tabId, { status: 'complete' });
  await waitUntil(() => app.pendingResponseCount() === 0, 'confirmed replacement');
  await running;
  assert.equal(probes, 2);
  assert.ok(app.broadcasts.some(message => decodeError(String(message.payload))?.key === 'error.reloaded'));
  assert.equal(app.sent.length, 1);
});

for (const settled of [true, false]) {
  test(`Gemini activation ${settled ? 'can send after same-document loading settles' : 'cannot send to a still-loading page'}`, async t => {
    const app = worker();
    const activation = Promise.withResolvers<void>();
    t.after(() => { activation.resolve(); app.close(); });
    await app.ready;
    app.holdNavigations(() => activation.promise);
    const running = app.send('free', ['gemini']);
    await waitUntil(() => app.activations.length === 1, 'Gemini activation');
    const tabId = app.activations[0];
    const original = app.documentId(tabId);
    app.updateTab(tabId, { status: 'loading', url: 'https://gemini.google.com/app/conversation' });
    if (settled) app.updateTab(tabId, { status: 'complete' });
    await flush();
    activation.resolve();
    await running;
    assert.deepEqual(app.sent.map(message => message.documentId), settled ? [original] : []);
    assert.equal(app.pendingResponseCount(), 0);
  });
}

for (const event of ['tab closed', 'discarded', 'left provider']) {
  test(`a conclusive tab event ends the wait after an inconclusive probe (${event})`, async t => {
    const app = worker({}, false);
    t.after(app.close);
    await app.ready;
    const running = app.send('free', ['chatgpt']);
    await waitUntil(() => app.sent.length === 1, 'bound request');
    const { tabId } = app.sent[0];
    app.holdDocumentProbes(async () => { throw new Error('document unavailable'); });
    app.updateTab(tabId, { status: 'loading' });
    await flush();
    assert.equal(app.pendingResponseCount(), 1);
    if (event === 'tab closed') app.removeTab(tabId);
    else if (event === 'discarded') app.updateTab(tabId, { discarded: true });
    else app.updateTab(tabId, { url: 'https://example.org/' });
    assert.equal(app.pendingResponseCount(), 0);
    await running;
    const key = event === 'tab closed' ? 'error.tab_closed' : event === 'discarded' ? 'error.reloaded' : 'error.navigated_away';
    assert.ok(app.broadcasts.some(message => decodeError(String(message.payload))?.key === key));
  });
}

function holdDiagnostic(app: App, stage: string) {
  const release = Promise.withResolvers<void>();
  let held = false;
  app.holdBroadcasts(message => {
    if (!held && message.action === 'WORKFLOW_DIAGNOSTIC' && message.payload.stage === stage) {
      held = true;
      return release.promise;
    }
  });
  return { held: () => held, release: release.resolve };
}

for (const stage of ['turn_completed', 'prompt_constructed']) {
  test(`a late ${stage} cannot leave the next workflow's accepted prompt open to replay`, async t => {
    const app = worker({}, false);
    t.after(app.close);
    await app.ready;
    const previous = holdDiagnostic(app, stage);
    t.after(previous.release);
    const old = app.send('debate');
    if (stage === 'turn_completed') {
      await waitUntil(() => app.sent.length === 1, 'first Debate turn');
      app.complete(app.sent[0]);
    }
    await waitUntil(previous.held, 'held Debate diagnostic');

    const starting = holdDiagnostic(app, 'turn_started');
    t.after(starting.release);
    const workflowId = crypto.randomUUID();
    void app.send('coding', undefined, { workflowId });
    await waitUntil(starting.held, 'new Coding turn');
    previous.release();
    await old;
    starting.release();
    await waitUntil(() => app.sent.some(message => message.workflowId === workflowId), 'Coding dispatch');
    const request = app.sent.at(-1);
    reportState(app, request, 'submission_accepted', 'submitted');
    await flush();

    const restarted = worker(app.local, false, {}, [], {
      session: app.session,
      resumeSnapshot: { state: 'generating', submission: 'submitted' },
    });
    t.after(restarted.close);
    await restarted.ready;
    await restarted.command({ action: 'GET_CONNECTIONS', payload: { clientId: 'reopened', sessionId: 'session' } });
    await waitUntil(() => restarted.pendingResponseCount() === 1, 'resumed Coding turn');
    assert.equal(restarted.sent.filter(message => message.payload.text === request.payload.text).length, 0);
    assert.equal(checkpoint(app).current?.requestId, request.requestId);
    assert.equal(checkpoint(app).current?.submission, 'submitted');
    restarted.complete(request, 'recovered specification');
    await waitUntil(() => restarted.sent.length === 1, 'second Coding turn');
    assert.match(restarted.sent[0].payload.text, /recovered specification/);
  });
}

for (const mode of ['coding', 'roundtable']) {
  test(`a late completion from Debate cannot reset the ${mode} retry budget`, async t => {
    const app = worker({}, false);
    t.after(app.close);
    await app.ready;
    const previous = holdDiagnostic(app, 'turn_completed');
    t.after(previous.release);
    const old = app.send('debate');
    await waitUntil(() => app.sent.length === 1, 'first Debate turn');
    app.complete(app.sent[0]);
    await waitUntil(previous.held, 'held completion diagnostic');

    void app.send(mode, undefined, { recovery: { enabled: true, policy: 'safe' } });
    await waitUntil(() => app.sent.length === 2, 'replacement workflow');
    const first = app.sent[1];
    previous.release();
    await old;
    const error = encodeError('error.input_not_found', { provider: first.provider });
    for (let index = 1; index <= 3 && app.sent[index].payload.text === first.payload.text; index++) {
      app.fail(app.sent[index], `[Error: ${error}]`);
      await waitUntil(() => app.sent.length > index + 1, 'retry or next turn');
    }
    const attempts = app.sent.filter(message => message.payload.text === first.payload.text);
    assert.equal(attempts.length, 2);
    assert.notEqual(attempts[0].requestId, attempts[1].requestId);
    assert.deepEqual(Array.from(checkpoint(app).failures, failure => failure.attempt), [1, 2]);
    assert.equal(checkpoint(app).current?.requestId, app.sent.at(-1).requestId);
    assert.equal(checkpoint(app).current?.attempt, 1);
  });
}

test('a superseded attempt cannot assign its role or send under the replacement workflow', async t => {
  const app = worker({}, false);
  t.after(app.close);
  await app.ready;
  const previous = holdDiagnostic(app, 'delivery_requested');
  t.after(previous.release);
  const old = app.send('debate');
  await waitUntil(previous.held, 'held attempt diagnostic');
  const oldRequestId = checkpoint(app).current?.requestId;
  const running = app.send('coding');
  await waitUntil(() => app.sent.length === 1, 'first Coding turn');
  previous.release();
  await old;
  assert.equal(app.broadcasts.some(message => message.action === 'ROLE_ASSIGNMENT' && message.requestId === oldRequestId), false);
  assert.equal(app.sent.length, 1);
  assert.equal(checkpoint(app).current?.requestId, app.sent[0].requestId);
  await completeRemaining(app, running);
  assert.equal(app.sent.length, 8);
});

for (const reason of ['Stop', 'failed checkpoint']) {
  test(`a Debate ending with ${reason} leaves the next Free reply with its own turn identity`, async t => {
    const app = worker({}, false, {}, [], {
      beforeLocalSet(updates) {
        if (reason === 'failed checkpoint' && (updates.multiAiWorkflowCheckpoint as WorkflowCheckpoint)?.current) {
          throw new Error('QUOTA_BYTES exceeded');
        }
      },
    });
    t.after(app.close);
    await app.ready;
    const old = app.send('debate');
    if (reason === 'Stop') {
      await waitUntil(() => app.sent.length === 1, 'Debate dispatch');
      const payload = { workflowId: app.sent[0].workflowId, sessionId: 'session', clientId: 'client' };
      assert.equal((await app.command({ action: 'CANCEL_WORKFLOW', payload })).ok, true);
    }
    await old;
    assert.equal(app.sent.length, reason === 'Stop' ? 1 : 0);
    const running = app.send('free', ['claude']);
    await waitUntil(() => app.sent.at(-1)?.provider === 'claude', 'Free dispatch');
    const request = app.sent.at(-1);
    app.complete(request);
    await running;
    const diagnostic = app.broadcasts.find(message => message.requestId === request.requestId
      && message.payload?.stage === 'response_extracted');
    assert.equal(diagnostic.payload.turnId, 'free:claude');
    assert.equal(diagnostic.payload.role, undefined);
  });
}
