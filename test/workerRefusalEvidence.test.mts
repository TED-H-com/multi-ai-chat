import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { AI_PROVIDERS } from '../src/shared/constants.ts';
import { encodeError } from '../src/shared/errors.ts';
import type { WorkflowCheckpoint } from '../src/shared/workflowCheckpoint.ts';
import { worker, waitUntil } from './helpers/workerHarness.mts';

type App = ReturnType<typeof worker>;

function checkpoint(app: App) {
  return app.local.multiAiWorkflowCheckpoint as WorkflowCheckpoint;
}

function recovery(app: App) {
  return app.broadcasts.find(message => message.action === 'STEP_RECOVERY_REQUIRED')?.payload;
}

async function startDebate(t: TestContext) {
  const app = worker({}, false);
  t.after(app.close);
  await app.ready;
  void app.send('debate');
  await waitUntil(() => app.sent.length === 1, 'first debate turn');
  return app;
}

function reportState(app: App, request: App['sent'][number], state: string, submission: string) {
  const { provider, tabId, documentId } = request;
  app.receive({ ...request, action: 'PROVIDER_REQUEST_STATE', payload: { state, submission } }, {
    tab: { id: tabId, url: AI_PROVIDERS[provider as keyof typeof AI_PROVIDERS].url }, documentId, frameId: 0,
  });
}

for (const key of ['error.send_unconfirmed', 'error.send_failed', 'error.not_ready']) {
  for (const reported of [true, false]) {
    test(`${key} ${reported ? 'allows Retry with scoped proof of no Send' : 'alone cannot authorize Retry'}`, async t => {
      const app = await startDebate(t);
      const request = app.sent[0];
      if (reported) reportState(app, request, 'recoverable_failure', 'not_submitted');
      app.fail(request, `[Error: ${encodeError(key)}]`);
      await waitUntil(() => recovery(app), 'recovery decision');
      assert.equal(recovery(app).retryAllowed, reported);
      assert.equal(checkpoint(app).current?.submission, reported ? 'not_submitted' : 'uncertain');
    });
  }
}

for (const state of ['submission_pending', 'submission_accepted', 'generating', 'response_complete']) {
  test(`a late failure cannot undo ${state} and allow Retry`, async t => {
    const app = await startDebate(t);
    const request = app.sent[0];
    const evidence = state === 'submission_pending' ? 'uncertain' : 'submitted';
    reportState(app, request, state, evidence);
    reportState(app, request, 'recoverable_failure', 'not_submitted');
    app.fail(request, `[Error: ${encodeError('error.send_unconfirmed')}]`);
    await waitUntil(() => recovery(app), 'recovery decision');
    assert.equal(recovery(app).retryAllowed, false);
    assert.equal(checkpoint(app).current?.submission, evidence);
  });
}

for (const field of ['documentId', 'workflowId']) {
  test(`a failure report with another ${field} cannot authorize Retry`, async t => {
    const app = await startDebate(t);
    const request = app.sent[0];
    reportState(app, { ...request, [field]: 'other' }, 'recoverable_failure', 'not_submitted');
    app.fail(request, `[Error: ${encodeError('error.send_failed')}]`);
    await waitUntil(() => recovery(app), 'recovery decision');
    assert.equal(recovery(app).retryAllowed, false);
  });
}
