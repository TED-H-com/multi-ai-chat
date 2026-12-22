import test from 'node:test';
import assert from 'node:assert/strict';
import { updateResponse } from '../../src/sidepanel/responseMessages.ts';
import type { ChatMessage } from '../../src/shared/types.ts';

test('streaming message updates perform within latency limits', () => {
  const messages: ChatMessage[] = Array.from({ length: 50 }, (_, i) => ({
    id: `req-${i}-streaming`,
    role: 'ai',
    provider: 'chatgpt',
    content: 'A'.repeat(i * 10),
    timestamp: 1000,
    requestId: `req-${i}`
  }));

  const start = performance.now();
  for (let i = 0; i < 10000; i++) { // increased iteration count
    updateResponse(messages, 'chatgpt', 'req-45', 'New content chunk', false);
  }
  const end = performance.now();

  assert.ok((end - start) < 500, `Streaming updates took too long: ${end - start}ms`);
});
