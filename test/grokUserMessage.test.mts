import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { contentMatchesPrompt } from '../src/content/sendConfirmation.ts';
import { element } from './helpers/responseDom.mts';

// Resolve the reader's extensionless browser imports only while loading this module.
const reader = new URL('../src/content/grokUserMessage.ts', import.meta.url);
const hooks = registerHooks({
  resolve(id, context, next) {
    return next(context.parentURL === reader.href && id.startsWith('./') ? id + '.ts' : id, context);
  },
});
const { readGrokUserMessageText } = await import('../src/content/grokUserMessage.ts').finally(() => hooks.deregister());

function userMessage(...children: Element[]): Element {
  return element('div', [
    element('span', ['You said']),
    element('div', children, { class: 'response-content-markdown' }),
    element('button', ['Edit']),
  ], { 'data-testid': 'user-message' });
}

test('Grok matches a rendered prompt by its Markdown list and exact quoted spaces', () => {
  const bubble = userMessage(
    element('p', ['Compare "a  b" with "a b".']),
    element('ul', [element('li', ['Count spaces']), element('li', ['Explain'])]),
  );

  const text = readGrokUserMessageText(bubble);
  const prompt = 'Compare "a  b" with "a b".\n\n- Count spaces\n- Explain';
  assert.equal(text, prompt);
  assert.equal(contentMatchesPrompt(text, prompt), true);
  assert.equal(contentMatchesPrompt(text, prompt.replace('a  b', 'a b')), false);
});

test('Grok reads the fenced snippet inside a code card without toolbar labels or duplicate code', () => {
  const bubble = userMessage(
    element('p', ['Review this']),
    element('div', [
      element('div', ['Python', element('button', ['Copy code'])]),
      element('div', [element('pre', [element('code', ['if ok:\n    run()'], { 'data-lang': 'python' })])]),
      element('span', ['2 lines']),
    ], { 'data-testid': 'code-block' }),
    element('p', ['Then test it.']),
  );

  assert.equal(readGrokUserMessageText(bubble), 'Review this\n\n```python\nif ok:\n    run()\n```\n\nThen test it.');
});

test('Grok can confirm a prompt whose ordered steps resume at a specific number', () => {
  for (const start of [4, 0]) {
    const prompt = `Continue:\n\n${start}. Review\n${start + 1}. Publish`;
    const bubble = userMessage(
      element('p', ['Continue:']),
      element('ol', [element('li', ['Review']), element('li', ['Publish'])], { start: String(start) }),
    );

    const rendered = readGrokUserMessageText(bubble);
    assert.equal(contentMatchesPrompt(rendered, prompt), true, rendered);
    assert.equal(rendered, prompt);
  }
});

test('Grok matches the full prompt when a code card keeps an aria-hidden preview', () => {
  const bubble = userMessage(element('div', [
    element('div', [element('pre', ['first'])], { 'aria-hidden': 'true' }),
    element('pre', [element('code', ['first\nsecond'])]),
  ], { 'data-testid': 'code-block' }));

  const rendered = readGrokUserMessageText(bubble);
  assert.equal(contentMatchesPrompt(rendered, '```\nfirst\nsecond\n```'), true, rendered);
});
