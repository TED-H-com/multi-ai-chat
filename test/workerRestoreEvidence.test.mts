import assert from 'node:assert/strict';
import test from 'node:test';
import { worker, waitUntil, completeRemaining } from './helpers/workerHarness.mts';

const reconnect = { action: 'GET_CONNECTIONS', payload: { clientId: 'panel-2', sessionId: 'session' } };

test('a cancelled restore cannot put its completed answer in a newer workflow', async t => {
  const first = worker({}, false);
  t.after(first.close);
  await first.ready;
  void first.send('coding');
  await waitUntil(() => first.sent.length === 1, 'first workflow checkpoint');

  const app = worker(first.local, false, {}, [], {
    session: first.session,
    resumeSnapshot: { state: 'response_complete', submission: 'submitted', response: 'answer from A' },
  });
  t.after(app.close);
  await app.ready;
  const probe = Promise.withResolvers<void>();
  let probing = false;
  app.holdDocumentProbes(() => {
    probing = true;
    return probe.promise;
  });
  await app.command(reconnect);
  await waitUntil(() => probing, 'restore document probe');
  app.holdDocumentProbes();
  const cancelled = await app.command({ action: 'CANCEL_WORKFLOW', payload: { ...reconnect.payload, workflowId: first.sent[0].workflowId } });
  assert.equal(cancelled.ok, true);
  const running = app.send('coding');
  await waitUntil(() => app.sent.length === 1, 'replacement workflow');
  const before = structuredClone(app.local.multiAiWorkflowCheckpoint);
  probe.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(structuredClone(app.local.multiAiWorkflowCheckpoint), before);
  assert.equal(app.broadcasts.some(message => message.payload === 'answer from A'), false);
  await completeRemaining(app, running);
});
