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

test('Use new tab keeps the saved thread for Reopen until a replacement is captured', () => {
  const saved = { chatgpt: 'https://chatgpt.com/c/old', claude: 'https://claude.ai/chat/keep' };
  const versions = { chatgpt: 1 };
  const opened = mergeProviderUrls(saved, { chatgpt: undefined }, versions, versions);
  assert.equal(opened.chatgpt, saved.chatgpt);
  const late = mergeProviderUrls(opened, { chatgpt: 'https://chatgpt.com/c/late' }, {}, versions);
  assert.deepEqual(late, saved);
  const entry = mergeProviderUrls(late, { chatgpt: 'https://chatgpt.com/', claude: 'https://claude.ai/new' }, versions, versions);
  assert.deepEqual(entry, saved);
  const replacement = { chatgpt: 'https://chatgpt.com/c/new' };
  const updated = mergeProviderUrls(entry, replacement, versions, versions);
  assert.deepEqual(updated, { ...saved, ...replacement });
});

test('a login or empty provider page cannot replace a saved thread', () => {
  const saved = {
    chatgpt: 'https://chatgpt.com/c/old', claude: 'https://claude.ai/chat/old',
    gemini: 'https://gemini.google.com/app/old', grok: 'https://grok.com/c/old', meta: 'https://www.meta.ai/prompt/old',
  };
  const pages = {
    chatgpt: 'https://chatgpt.com/auth/login', claude: 'https://claude.ai/login',
    gemini: 'https://gemini.google.com/app/?hl=en', grok: 'https://grok.com', meta: 'https://www.meta.ai/',
  };
  assert.deepEqual(mergeProviderUrls(saved, pages, {}, {}), saved);
});

test('captured provider threads replace the old URLs even with account or project prefixes', () => {
  const next = {
    chatgpt: 'https://chatgpt.com/g/project/c/next', claude: 'https://claude.ai/chat/next',
    gemini: 'https://gemini.google.com/u/1/app/next', grok: 'https://grok.com/c/next', meta: 'https://www.meta.ai/prompt/next',
  };
  const saved = Object.fromEntries(Object.entries(next).map(([key, value]) => [key, value.replace('next', 'old')]));
  assert.deepEqual(mergeProviderUrls(saved, next, {}, {}), next);
});
