import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { decodeError, encodeError } from '../src/shared/errors.ts';
import type { WorkflowCheckpoint } from '../src/shared/workflowCheckpoint.ts';
import { worker } from './helpers/workerHarness.mts';

type App = ReturnType<typeof worker>;
const tab = { id: 1, url: 'https://chatgpt.com/c/current' };

function checkpoint(app: App) {
  return app.local.multiAiWorkflowCheckpoint as WorkflowCheckpoint;
}

function recovery(app: App) {
  return app.broadcasts.find(message => message.action === 'STEP_RECOVERY_REQUIRED')?.payload;
}

function diagnostics(app: App) {
  return app.broadcasts.filter(message => message.action === 'WORKFLOW_DIAGNOSTIC').map(message => message.payload);
}

async function start(t: TestContext, mode: 'free' | 'debate' = 'debate') {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const app = worker({}, false);
  t.after(app.close);
  await app.ready;
  const running = app.send(mode, ['chatgpt']);
  await setImmediate();
  assert.equal(app.sent.length, 1);
  return { app, running, request: app.sent[0] };
}

test('provider failure diagnostics preserve bounded counts, false and a safe code without page content', async t => {
  const { app, running, request } = await start(t, 'free');
  const observations = {
    responseCandidateCount: 0, semanticResponseCandidateCount: 4,
    currentResponseLength: 10_000, generationObserved: false, failureCode: 'error.no_response_text',
  };
  app.receive({ ...request, action: 'PROVIDER_REQUEST_STATE', payload: {
    state: 'recoverable_failure', submission: 'not_submitted',
    diagnostics: { ...observations, response: 'private answer', prompt: 'private prompt', cookies: 'private cookie' },
  } }, { tab });
  app.fail(request, `[Error: ${encodeError('error.no_response_text')}]`);
  await running;
  const event = diagnostics(app).find(item => item.stage === 'provider_recoverable_failure');
  assert.ok(event);
  assert.equal(event.turnId, 'free:chatgpt');
  assert.equal(event.requestId, request.requestId);
  for (const [key, value] of Object.entries(observations)) assert.equal(event[key], value, key);
  assert.doesNotMatch(JSON.stringify(diagnostics(app)), /private/);
});

test('malformed provider diagnostics cannot smuggle text or invalid counts into the trace', async t => {
  const { app, running, request } = await start(t, 'free');
  // A well-formed code that the extension never reports is page text too.
  for (const failureCode of ['prompt: private text', 'x'.repeat(97), 'private.client.name']) {
    app.receive({ ...request, action: 'PROVIDER_REQUEST_STATE', payload: {
      state: 'recoverable_failure', submission: 'not_submitted',
      diagnostics: {
        failureCode, currentResponseLength: 10_001, responseCandidateCount: -1,
        semanticResponseCandidateCount: 1.5, generationObserved: 'true', responseLength: 'private text',
      },
    } }, { tab });
  }
  app.fail(request);
  await running;
  const events = diagnostics(app).filter(item => item.stage === 'provider_recoverable_failure');
  assert.ok(events.length > 0);
  for (const event of events) {
    for (const key of ['failureCode', 'currentResponseLength', 'responseCandidateCount',
      'semanticResponseCandidateCount', 'generationObserved', 'responseLength']) {
      assert.equal(event[key], undefined, key);
    }
  }
});

// The worker derives the code of a failed reply and of the recovery it opens
// itself. A well-formed key the extension never reports is page text too.
for (const [key, expected] of [
  ['private.client.name', 'unstructured_provider_error'],
  ['error.send_rejected', 'error.send_rejected'],
] as const) {
  test(`a reply envelope with ${key} gives the response and recovery diagnostics ${expected}`, async t => {
    const { app, running, request } = await start(t);
    app.fail(request, `[Error: ${encodeError(key)}]`);
    await setImmediate();
    const decision = recovery(app);
    assert.ok(decision);
    const codes = Object.fromEntries(diagnostics(app)
      .filter(event => event.stage === 'response_error' || event.stage === 'recovery_required')
      .map(event => [event.stage, event.failureCode]));
    assert.deepEqual(codes, { response_error: expected, recovery_required: expected });
    assert.equal((await app.command({ action: 'RESOLVE_STEP_RECOVERY', payload: { ...decision, action: 'cancel' } })).ok, true);
    await running;
  });
}

test('out-of-scope submission reports cannot save a thread link or disable a legitimate Retry', async t => {
  const { app, request, running } = await start(t);
  const report = { ...request, action: 'PROVIDER_REQUEST_STATE',
    payload: { state: 'submission_accepted', submission: 'submitted' } };
  app.receive({ ...report, workflowId: crypto.randomUUID() }, { tab });
  app.receive({ ...report, provider: 'claude' }, { tab });
  app.receive(report, { tab: { ...tab, id: 12 }, documentId: request.documentId, frameId: 0 });
  app.receive(report, { tab, frameId: 1 });
  app.receive(report, { tab: { ...tab, url: 'https://example.org/' } });
  app.receive(report, { tab, documentId: 'stale', frameId: 0 });
  app.fail(request, `[Error: ${encodeError('error.input_not_found')}]`);
  await setImmediate();
  assert.deepEqual(structuredClone(await app.command({ action: 'GET_PROVIDER_URLS' })), {});
  assert.equal(diagnostics(app).some(event => event.stage === 'provider_submission_accepted'), false);
  const decision = recovery(app);
  assert.equal(decision.retryAllowed, true);
  assert.equal((await app.command({ action: 'RESOLVE_STEP_RECOVERY', payload: { ...decision, action: 'cancel' } })).ok, true);
  await running;
});

test('a delayed insertion report cannot move a generating request back to another thread', async t => {
  const { app, request } = await start(t);
  const report = { ...request, action: 'PROVIDER_REQUEST_STATE' };
  app.receive({ ...report, payload: { state: 'generating', submission: 'submitted' } }, { tab });
  app.receive({ ...report, payload: { state: 'prompt_inserted', submission: 'not_submitted' } },
    { tab: { ...tab, url: 'https://chatgpt.com/c/old' } });
  await setImmediate();
  assert.equal(checkpoint(app).current?.state, 'generating');
  assert.equal(checkpoint(app).providerUrls?.chatgpt?.url, tab.url);
  assert.equal((await app.command({ action: 'GET_PROVIDER_URLS' })).chatgpt, tab.url);
});

test('a non-string completion cannot close the request before the actual answer arrives', async t => {
  const { app, running, request } = await start(t, 'free');
  app.receive({ ...request, action: 'RESPONSE_DONE', payload: { text: 'invalid' } }, { tab });
  app.complete(request, 'actual answer');
  await running;
  const done = app.broadcasts.filter(message => message.action === 'RESPONSE_DONE');
  assert.deepEqual(done.map(message => message.payload), ['actual answer']);
});

test('a silent page leaves submission uncertain after the reply timeout and cannot answer late', async t => {
  const { app, request } = await start(t);
  t.mock.timers.runAll();
  await setImmediate();
  const decision = recovery(app);
  assert.ok(decision);
  assert.equal(decodeError(decision.reason)?.key, 'error.timeout');
  assert.equal(decision.retryAllowed, false);
  assert.equal(checkpoint(app).failures.at(-1)?.submission, 'uncertain');
  app.complete(request, 'late answer');
  await setImmediate();
  assert.equal(app.broadcasts.some(message => message.payload === 'late answer'), false);
  assert.equal((await app.command({ action: 'GET_PROVIDER_URLS' })).chatgpt, undefined);
});

test('a resumed multiline page error keeps dispatch uncertainty and Skip excludes it from Debate', async t => {
  const { app: first, request } = await start(t);
  first.close();
  const app = worker(first.local, false, {}, [], {
    session: first.session, resumeSnapshot: { state: 'prompt_inserted', submission: 'not_submitted' },
  });
  t.after(app.close);
  await app.ready;
  await app.command({ action: 'GET_CONNECTIONS', payload: { sessionId: 'session', clientId: 'reopened' } });
  await setImmediate();
  const reason = 'Quota exceeded\nTry again later';
  app.fail(request, `[Error: ${reason}]`);
  await setImmediate();
  const decision = recovery(app);
  assert.ok(decision);
  assert.equal(decision.failedRequestId, request.requestId);
  assert.equal(decision.reason, reason);
  assert.equal(decision.failureKind, 'quota_or_rate_limit');
  assert.equal(decision.retryAllowed, false);
  assert.equal(checkpoint(app).failures.at(-1)?.submission, 'uncertain');
  assert.equal((await app.command({ action: 'RESOLVE_STEP_RECOVERY', payload: { ...decision, action: 'retry' } })).ok, false);
  assert.equal((await app.command({ action: 'RESOLVE_STEP_RECOVERY', payload: { ...decision, action: 'skip' } })).ok, true);
  await setImmediate();
  assert.deepEqual(app.sent.map(message => message.provider), ['claude']);
  assert.doesNotMatch(app.sent[0].payload.text, /Quota exceeded|Try again later/);
  const skipped = checkpoint(app).contributions[0];
  assert.equal(skipped.status, 'unavailable');
  assert.equal(skipped.requestId, request.requestId);
});

test('Free keeps each answer, page error and undelivered failure on its own request', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const app = worker({}, false, {}, [], { rejectSend: ['claude'] });
  t.after(app.close);
  await app.ready;
  const running = app.send('free');
  await setImmediate();
  const requests = Object.fromEntries(app.sent.map(message => [message.provider, message]));
  app.fail(requests.grok, '[Error: quota]');
  app.removeTab(requests.gemini.tabId);
  app.complete(requests.chatgpt, 'Useful answer');
  await running;
  const done = app.broadcasts.filter(message => message.action === 'RESPONSE_DONE');
  assert.equal(done.length, 4);
  for (const request of app.sent) {
    const result = done.find(message => message.provider === request.provider);
    assert.ok(result);
    assert.equal(result.requestId, request.requestId);
    assert.equal(result.workflowId, request.workflowId);
  }
  const replies = Object.fromEntries(done.map(message => [message.provider, message.payload]));
  assert.equal(replies.chatgpt, 'Useful answer');
  assert.equal(replies.grok, '[Error: quota]');
  assert.match(replies.claude, /already responding/);
  assert.equal(decodeError(replies.gemini)?.key, 'error.tab_closed');
});

test('Free emits one system error for multiple undelivered failures when no target answers', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const app = worker({}, false, {}, [], { rejectSend: ['chatgpt', 'claude'] });
  t.after(app.close);
  await app.ready;
  const running = app.send('free', ['chatgpt', 'claude', 'gemini']);
  await setImmediate();
  const gemini = app.sent.find(message => message.provider === 'gemini');
  app.fail(gemini, '[Error: quota]');
  const { workflowId } = await running;
  const done = app.broadcasts.filter(message => message.action === 'RESPONSE_DONE');
  assert.equal(done.length, 2);
  const system = done.find(message => message.provider === 'system');
  assert.ok(system);
  assert.equal(system.workflowId, workflowId);
  assert.match(system.payload, /already responding/);
  assert.equal(done.find(message => message.requestId === gemini.requestId).payload, '[Error: quota]');
});

test('Free reports a plain page error as failed and prose quoting an i18n example as extracted', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const app = worker({}, false);
  t.after(app.close);
  await app.ready;
  const running = app.send('free', ['chatgpt', 'grok', 'claude']);
  await setImmediate();
  const answer = 'For this translation, use i18n:{"key":"Example from the answer"}.';
  app.fail(app.sent.find(message => message.provider === 'chatgpt'), '[Error: quota]');
  app.complete(app.sent.find(message => message.provider === 'grok'), answer);
  // An answer that is nothing but an envelope must not lend its words to the code.
  app.complete(app.sent.find(message => message.provider === 'claude'), '[Error: i18n:{"key":"private answer text"}]');
  await running;

  // The panel clears a provider's replay flag on response_extracted.
  const events = diagnostics(app);
  const stages = Object.fromEntries(events.map(event => [event.provider, event.stage]));
  assert.deepEqual(stages, { chatgpt: 'response_error', grok: 'response_extracted', claude: 'response_error' });
  assert.equal(events.find(event => event.provider === 'chatgpt').failureKind, 'quota_or_rate_limit');
  assert.equal(events.find(event => event.provider === 'chatgpt').failureCode, 'unstructured_provider_error');
  assert.equal(events.find(event => event.provider === 'claude').failureCode, 'unstructured_provider_error');
  assert.equal(events.find(event => event.provider === 'grok').responseLength, answer.length);
  assert.doesNotMatch(JSON.stringify(events), /Example from the answer|private answer text/);
});
