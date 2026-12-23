import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { AI_PROVIDERS } from '../src/shared/constants.ts';
import { decodeError } from '../src/shared/errors.ts';
import { worker } from './helpers/workerHarness.mts';

const focus = { action: 'OPEN_LOGIN', provider: 'chatgpt' };
const refresh = { action: 'GET_CONNECTIONS' };
const ready = { action: 'STATUS_REPORT', provider: 'chatgpt', payload: { loggedIn: true } };
const owner = { id: 1, url: AI_PROVIDERS.chatgpt.url };
const thread = 'https://chatgpt.com/c/new-thread';
const noReceiver = 'Could not establish connection. Receiving end does not exist.';

test('OPEN_LOGIN focuses the linked window and discovers a sign-in without a load event', async t => {
  const signedIn = { chatgpt: false };
  const app = worker({}, true, signedIn);
  t.after(app.close);
  await app.ready;
  app.setTabState(1, { windowId: 42 });
  signedIn.chatgpt = true;
  assert.equal((await app.command(focus)).ok, true);
  assert.deepEqual(app.activations, [1]);
  assert.deepEqual(app.focusedWindows, [42]);
  assert.deepEqual(app.created, []);
  assert.deepEqual(app.navigated, []);
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.tabId), [1]);
});

test('failed focus releases the unusable tab and opens the provider login page', async t => {
  const app = worker();
  t.after(app.close);
  await app.ready;
  app.holdNavigations(async () => { throw new Error('No tab with this id'); });
  assert.equal((await app.command(focus)).ok, true);
  assert.deepEqual(app.created.map(tab => tab.url), [AI_PROVIDERS.chatgpt.loginUrl]);
  await app.send('free', ['chatgpt']);
  assert.equal(app.sent.length, 0);
  app.updateTab(101, { status: 'complete' });
  await setImmediate();
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.tabId), [101]);
});

test('a late focus failure cannot undo a newer sign-in or open a redundant login', async t => {
  const app = worker({}, true, { chatgpt: false });
  t.after(app.close);
  await app.ready;
  const activation = Promise.withResolvers<void>();
  app.holdNavigations(async () => {
    await activation.promise;
    throw new Error('Tab cannot be edited right now');
  });
  const opening = app.command(focus);
  await setImmediate();
  assert.deepEqual(app.activations, [1]);
  app.receive(ready, { tab: owner });
  activation.resolve();
  assert.equal((await opening).ok, true);
  assert.deepEqual(app.created, []);
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.tabId), [1]);
});

test('only the linked top frame on the provider origin can enable sending', async t => {
  const app = worker({}, true, { chatgpt: false });
  t.after(app.close);
  await app.ready;
  app.addTab({ id: 12, url: thread, status: 'complete' });
  app.receive(ready, { tab: owner, frameId: 1 });
  app.receive(ready, { tab: { id: 1, url: 'https://chatgpt.com.example.org/' } });
  app.receive(ready, { tab: { id: 12, url: thread } });
  await app.send('free', ['chatgpt']);
  assert.equal(app.sent.length, 0);
  app.receive(ready, { tab: owner });
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.tabId), [1]);
});

test('refresh probes live pages but leaves a frozen tab and an uncommitted URL alone', async t => {
  const probes = new Set<string>();
  const app = worker({}, true, {}, [], {
    deferStatusReport(provider) { probes.add(provider); return false; },
  });
  t.after(app.close);
  await app.ready;
  probes.clear();
  app.setTabState(1, { frozen: true });
  app.setTabState(2, { status: 'loading', url: '', pendingUrl: 'https://claude.ai/new' });
  await app.command(refresh);
  await setImmediate();
  assert.ok(probes.has('gemini'));
  assert.equal(probes.has('chatgpt'), false);
  assert.equal(probes.has('claude'), false);
  await app.send('free', ['chatgpt', 'gemini']);
  assert.deepEqual(app.sent.map(message => message.provider), ['gemini']);
});

test('a transient status failure on a thread URL change preserves Ready until the retry reports logout', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const signedIn = { chatgpt: true };
  const app = worker({}, true, signedIn);
  t.after(app.close);
  await app.ready;
  app.failStatusProbe('chatgpt', 'Message port closed');
  app.updateTab(1, { url: thread });
  await setImmediate();
  await app.send('free', ['chatgpt']);
  assert.equal(app.sent.length, 1);

  signedIn.chatgpt = false;
  app.failStatusProbe('chatgpt');
  t.mock.timers.runAll();
  await setImmediate();
  await app.send('free', ['chatgpt']);
  assert.equal(app.sent.length, 1);
  assert.equal((await app.command(refresh)).chatgpt.status, 'login-required');
});

test('a fresh Ready report cancels a stale thread status retry', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const app = worker();
  t.after(app.close);
  await app.ready;
  app.failStatusProbe('chatgpt', 'Message port closed');
  app.updateTab(1, { url: thread });
  await setImmediate();
  app.receive(ready, { tab: { id: 1, url: thread } });
  t.mock.timers.runAll();
  await setImmediate();
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.tabId), [1]);
});

test('a missing receiver on a loading page cannot trigger script injection', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const app = worker();
  t.after(app.close);
  await app.ready;
  app.failStatusProbe('chatgpt', noReceiver);
  app.setTabState(1, { status: 'loading' });
  await app.command(refresh);
  await setImmediate();
  assert.equal(app.scriptExecutions.some(injection => injection.files), false);
  await app.send('free', ['chatgpt']);
  assert.equal(app.sent.length, 0);
  app.failStatusProbe('chatgpt');
  app.updateTab(1, { status: 'complete' });
  await setImmediate();
  await app.send('free', ['chatgpt']);
  assert.equal(app.sent.length, 1);
});

test('a failed probe cannot revoke a newer sign-in report from the same tab', async t => {
  const read = Promise.withResolvers<void>();
  const app = worker({}, true, { chatgpt: false }, [], {
    async beforeTabGet(tab) {
      if (tab.id !== 1) return;
      await read.promise;
      throw new Error('Tab unavailable');
    },
  });
  t.after(app.close);
  await app.ready;
  app.failStatusProbe('chatgpt', noReceiver);
  await app.command(refresh);
  await setImmediate();
  app.failStatusProbe('chatgpt');
  app.receive(ready, { tab: owner });
  read.resolve();
  await setImmediate();
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.tabId), [1]);
});

test('closing the owner discovers a live replacement even when another chat is discarded', async t => {
  const app = worker();
  t.after(app.close);
  await app.ready;
  app.addTab({ id: 11, url: 'https://chatgpt.com/c/older', status: 'complete' });
  app.setTabState(11, { discarded: true });
  app.addTab({ id: 12, url: thread, status: 'complete' });
  app.setDocumentId(12, 'replacement');
  app.removeTab(1);
  await setImmediate();
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.documentId), ['replacement']);
});

const restore = { action: 'RESTORE_PROVIDER_SESSIONS', payload: { urls: { chatgpt: thread } } };

test('a failed switch query blocks sends even after the old pages report Ready, until Retry', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let unavailable = false;
  const app = worker({}, true, {}, ['gemini', 'grok'], {
    async beforeQuery() { if (unavailable) throw new Error('Tab list unavailable'); },
  });
  t.after(app.close);
  await app.ready;
  unavailable = true;
  const result = await app.command(restore);
  assert.equal(result.ok, false);
  assert.match(result.error, /Tab list unavailable/);
  assert.deepEqual(app.navigated, []);
  const connections = await app.command(refresh);
  assert.equal(connections.chatgpt.status, 'disconnected');
  assert.equal(connections.claude.status, 'disconnected');

  unavailable = false;
  await app.command(refresh);
  await setImmediate();
  assert.equal((await app.command(refresh)).chatgpt.status, 'connected');
  await app.send('free', ['chatgpt']);
  assert.equal(app.sent.length, 0);
  assert.equal((await app.command(restore)).ok, true);
  assert.ok(app.navigations.some(entry => entry.tabId === 1 && entry.url === thread));
  app.setDocumentId(1, 'switched');
  app.updateTab(1, { url: thread, status: 'complete' });
  await setImmediate();
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.documentId), ['switched']);
});

test('a switch refuses to navigate a linked tab that already left the provider before onUpdated', async t => {
  const app = worker();
  t.after(app.close);
  await app.ready;
  app.setTabState(1, { url: 'https://example.org/' });
  const result = await app.command({ action: 'RESET_PROVIDER_SESSIONS', payload: { providers: ['chatgpt'] } });
  assert.equal(result.ok, false);
  assert.equal(decodeError(result.error)?.key, 'error.navigated_away');
  assert.deepEqual(app.navigations, []);
});

test('a new document reporting at the unchanged URL must match the current top frame to finish a switch', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const app = worker();
  t.after(app.close);
  await app.ready;
  app.updateTab(1, { url: thread });
  assert.equal((await app.command(restore)).ok, true);
  const tab = { id: 1, url: thread, status: 'complete' };
  app.receive(ready, { tab, documentId: 'other-document', frameId: 0 });
  await setImmediate();
  await app.send('free', ['chatgpt']);
  assert.equal(app.sent.length, 0);
  app.setDocumentId(1, 'reopened');
  app.receive(ready, { tab, documentId: 'reopened', frameId: 0 });
  await setImmediate();
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.documentId), ['reopened']);
});

test('an unrelated provider changing status cannot interrupt a send waiting for its own Ready', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const app = worker();
  t.after(app.close);
  await app.ready;
  const probe = Promise.withResolvers<void>();
  app.holdDocumentProbes(() => probe.promise);
  const sending = app.send('free', ['chatgpt']);
  await setImmediate();
  app.updateTab(1, { url: thread, status: 'loading' });
  probe.resolve();
  await setImmediate();
  app.updateTab(2, { status: 'loading' });
  app.updateTab(1, { status: 'complete' });
  await sending;
  assert.deepEqual(app.sent.map(message => message.tabId), [1]);
});

test('a failed switch query cannot reclaim a tab Chrome replaced while the query was pending', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pending = Promise.withResolvers<void>();
  let offline = false;
  const app = worker({}, true, {}, [], {
    async beforeQuery() {
      if (!offline) return;
      await pending.promise;
      throw new Error('Tab list unavailable');
    },
  });
  t.after(app.close);
  await app.ready;
  const reset = { action: 'RESET_PROVIDER_SESSIONS', payload: { providers: ['chatgpt'] } };
  offline = true;
  const switching = app.command(reset);
  await setImmediate();
  // Let the replacement's discovery succeed while the switch still has no tab list.
  offline = false;
  app.replaceTab(1, 31);
  await setImmediate();
  offline = true;
  pending.resolve();
  assert.equal((await switching).ok, false);
  assert.deepEqual(app.navigated, []);

  offline = false;
  assert.equal((await app.command(reset)).ok, true);
  assert.deepEqual(app.navigated, [31]);
  app.setDocumentId(31, 'new-chat');
  app.updateTab(31, { status: 'complete' });
  await setImmediate();
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.documentId), ['new-chat']);
});
