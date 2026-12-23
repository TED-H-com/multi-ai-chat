import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeProviderUrls } from '../src/sidepanel/providerUrls.ts';

test('a delayed URL snapshot skips just the provider replaced since the request', () => {
  const requested = { chatgpt: 1 };
  const latest = { chatgpt: 2 };
  const saved = { grok: 'https://grok.com/chat/keep' };
  const delayed = { chatgpt: 'https://chatgpt.com/c/discarded', claude: 'https://claude.ai/chat/current' };
  const merged = mergeProviderUrls(saved, delayed, requested, latest);
  assert.deepEqual(merged, { ...saved, claude: delayed.claude });
  const fresh = { chatgpt: 'https://chatgpt.com/c/replacement' };
  const updated = mergeProviderUrls(merged, fresh, latest, latest);
  assert.deepEqual(updated, { ...merged, ...fresh });
  assert.deepEqual(mergeProviderUrls(updated, delayed, requested, latest), updated);
});
