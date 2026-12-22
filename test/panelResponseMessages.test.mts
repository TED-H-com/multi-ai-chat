import assert from 'node:assert/strict';
import test from 'node:test';
import { interruptResponses, updateResponse } from '../src/sidepanel/responseMessages.ts';

test('duplicate final responses are idempotent and retain their original attribution', () => {
  const first = updateResponse([], 'grok', 'request', 'complete', true, 'role.judge');
  const duplicate = updateResponse(first, 'grok', 'request', 'duplicate', true);
  assert.equal(duplicate.length, 1);
  assert.equal(duplicate[0].content, 'complete');
  assert.equal(duplicate[0].provider, 'grok');
  assert.equal(duplicate[0].modeRole, 'role.judge');
});

test('late chunks cannot resurrect a completed response as streaming', () => {
  const done = updateResponse(updateResponse([], 'grok', 'request', 'partial', false, 'role.judge'), 'grok', 'request', 'complete', true);
  const late = updateResponse(done, 'grok', 'request', 'late partial', false);
  assert.equal(late.length, 1);
  assert.equal(late[0].content, 'complete');
  assert.equal(late[0].id.endsWith('-streaming'), false);
});

test('one provider may complete several distinct requests without merging contributions', () => {
  const first = updateResponse([], 'grok', 'request', 'complete', true, 'role.judge');
  const second = updateResponse(updateResponse(first, 'grok', 'request-2', 'partial', false), 'grok', 'request-2', 'second answer', true);
  assert.equal(second.length, 2);
  assert.equal(second[0].content, 'complete');
  assert.equal(second[1].content, 'second answer');
});

test('unchanged chunks skip rendering and finalization retains the original role', () => {
  const stream = updateResponse([], 'claude', 'r', 'partial', false, 'role.judge');
  assert.equal(updateResponse(stream, 'claude', 'r', 'partial', false), stream);
  const final = updateResponse(stream, 'claude', 'r', 'partial', true);
  assert.equal(final[0].modeRole, 'role.judge');
  assert.equal(final[0].id, 'r');
  assert.equal(stream[0].id, 'r-streaming');
});

test('cancel preserves partial content once and late chunks cannot reopen it', () => {
  const done = updateResponse([], 'grok', 'a', 'answer', true);
  const stream = updateResponse(done, 'claude', 'b', 'partial', false);
  const stopped = interruptResponses(stream, '⚠️ Interrupted');
  assert.equal(stopped[0], done[0]);
  assert.equal(stopped[1].id, 'b-interrupted');
  assert.equal(stopped[1].content, '⚠️ Interrupted\n\npartial');
  assert.equal(updateResponse(stopped, 'claude', 'b', 'late', false), stopped);
  assert.equal(interruptResponses(stopped, '⚠️ Interrupted'), stopped);
});

test('a checkpoint final replaces only its own persisted interruption exactly once', () => {
  const stream = updateResponse([], 'claude', 'r', 'starting', false, 'role.pro');
  const restored = JSON.parse(JSON.stringify(interruptResponses(stream, '⚠️ Interrupted')));
  assert.equal(updateResponse(restored, 'grok', 'r', 'wrong', true), restored);
  const resumed = updateResponse(restored, 'claude', 'r', 'complete', true);
  assert.equal(resumed.length, 1);
  assert.equal(resumed[0].content, 'complete');
  assert.equal(resumed[0].modeRole, 'role.pro');
  assert.equal(updateResponse(resumed, 'claude', 'r', 'duplicate', true), resumed);
});
