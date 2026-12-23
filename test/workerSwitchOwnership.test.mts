import assert from 'node:assert/strict';
import test from 'node:test';
import { worker } from './helpers/workerHarness.mts';

const savedChat = 'https://chatgpt.com/c/saved';
const restore = { action: 'RESTORE_PROVIDER_SESSIONS', payload: { urls: { chatgpt: savedChat } } };

test('the first restore uses the successful startup discovery retry', async t => {
  let queries = 0;
  const app = worker({}, true, {}, [], {
    async beforeQuery() {
      if (++queries === 1) throw new Error('transient query failure');
    },
  });
  t.after(app.close);
  await app.ready;
  assert.equal(queries, 2);
  assert.equal((await app.command(restore)).ok, true);
  assert.deepEqual(app.navigations[0], { tabId: 1, url: savedChat });
});

test('a restore during startup reports a failed retry and the next restore discovers tabs again', async t => {
  let queries = 0;
  const app = worker({}, true, {}, [], {
    async beforeQuery() {
      if (++queries <= 2) throw new Error(`query failed on attempt ${queries}`);
    },
  });
  t.after(app.close);
  const result = await app.command(restore);
  assert.equal(result.ok, false);
  assert.match(result.error, /query failed on attempt 2/);
  assert.deepEqual(app.navigations, []);
  assert.equal((await app.command(restore)).ok, true);
  assert.deepEqual(app.navigations[0], { tabId: 1, url: savedChat });
});
