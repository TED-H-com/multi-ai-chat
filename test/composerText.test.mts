import assert from 'node:assert/strict';
import test from 'node:test';
import { composerMatchesPrompt, draftMatchesPrompt, readComposerText } from '../src/content/composerText.ts';

const rich = (innerText: string) => ({ tagName: 'DIV', innerText, textContent: innerText.replace(/\n/g, '') }) as unknown as Element;

test('rich-editor matching tolerates observed paragraph spacing without losing source distinctions', () => {
  assert.equal(composerMatchesPrompt(rich("First paragraph\n\nThe user's next paragraph"), "First paragraph\nThe user's next paragraph"), true);
  assert.equal(composerMatchesPrompt(rich('hello\nworld'), 'helloworld'), false);
  assert.equal(composerMatchesPrompt(rich('Use a  b'), 'Use a b'), false);
  assert.equal(composerMatchesPrompt(rich('Keep "a  b"'), 'Keep "a b"'), false);
  assert.equal(composerMatchesPrompt(rich('Keep `a  b`'), 'Keep `a b`'), false);
  assert.equal(composerMatchesPrompt(rich('**OK**'), 'OK'), false);
});

test('quoted text that spans lines matches after a rich editor pastes each line as a paragraph', () => {
  // ProseMirror pastes plain text as one paragraph per line and drops blank
  // lines; innerText then puts a blank line between paragraphs.
  const pasted = (prompt: string) => rich(prompt.split(/\n+/).join('\n\n'));
  const prompts = ['say "a\nb"', 'Run "echo a \\\nb" now', 'a 12" pizza\nand "hi"', 'x = """doc\n\nmore"""'];
  for (const prompt of prompts) {
    assert.equal(composerMatchesPrompt(pasted(prompt), prompt), true, prompt);
    assert.equal(draftMatchesPrompt(pasted(prompt), prompt), true, prompt);
  }
  // Spacing and the word boundary of a line break still count inside quotes.
  assert.equal(composerMatchesPrompt(pasted('say "a\nb"'), 'say "ab"'), false);
  assert.equal(draftMatchesPrompt(pasted('say "a \nb"'), 'say "a\nb"'), false);
});

test('an empty paragraph holding a non-breaking space matches a blank line', () => {
  // The default injector's last resort writes each line as a paragraph and
  // fills an empty one with a non-breaking space.
  assert.equal(composerMatchesPrompt(rich('a\n\n\u00A0\n\nb'), 'a\n\nb'), true);
  assert.equal(draftMatchesPrompt(rich('a\n\n\u00A0\n\nb'), 'a\n\nb'), true);
  // A non-breaking space beside other text is still part of it.
  assert.equal(composerMatchesPrompt(rich('a \u00A0\n\nb'), 'a\n\nb'), false);
});

test('plain input readback uses its current value rather than DOM text', () => {
  const input = { tagName: 'TEXTAREA', value: 'current draft', textContent: 'old draft' } as unknown as Element;
  assert.equal(readComposerText(input), 'current draft');
  assert.equal(composerMatchesPrompt(input, 'old draft'), false);
});

test('a textarea keeps its line breaks, so they must match the prompt', () => {
  const textarea = (value: string) => ({ tagName: 'TEXTAREA', value, textContent: '' }) as unknown as Element;
  for (const prompt of ['say "a\nb"', 'first\nsecond']) {
    assert.equal(composerMatchesPrompt(textarea(prompt.replaceAll('\n', '\n\n')), prompt), false, prompt);
    assert.equal(composerMatchesPrompt(textarea(prompt), prompt), true, prompt);
  }
  assert.equal(composerMatchesPrompt(textarea('first\r\nsecond\n'), 'first\nsecond'), true);
});
