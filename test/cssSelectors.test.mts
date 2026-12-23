import assert from 'node:assert/strict';
import test from 'node:test';

import { matchesSelector } from './helpers/cssSelectors.mts';

const element = (tagName: string, attributes: Record<string, string> = {}) => ({
  tagName,
  getAttribute: (name: string) => attributes[name] ?? null,
});

test('the fake DOM selector matcher follows CSS for compound selectors', () => {
  const send = element('BUTTON', { type: 'submit', 'data-composer-primary-action': '', 'aria-label': '送信' });
  assert.equal(matchesSelector(send, 'button[data-composer-primary-action][type="submit"]'), true);
  assert.equal(matchesSelector(send, 'BUTTON[type="submit"]'), true);
  assert.equal(matchesSelector(send, 'div[type="submit"]'), false);
  assert.equal(matchesSelector(send, '[type="button"]'), false);
  assert.equal(matchesSelector(send, '[type="button"], [aria-label="送信"]'), true);
  assert.equal(matchesSelector(send, '[data-composer-primary-action=""]'), true);
  const link = element('A', { href: '/auth/login?next=%2F', class: 'nav  ProseMirror', id: 'login' });
  assert.equal(matchesSelector(link, 'a[href^="/auth/login"]'), true);
  assert.equal(matchesSelector(link, 'a[href$="%2F"]'), true);
  assert.equal(matchesSelector(link, '[href*="next"]'), true);
  assert.equal(matchesSelector(link, '[href^=""]'), false);
  assert.equal(matchesSelector(link, '.ProseMirror#login'), true);
  assert.equal(matchesSelector(link, '.Prose'), false);
  assert.equal(matchesSelector(link, '#log'), false);
});

test('the fake DOM selector matcher rejects syntax it does not implement', () => {
  const button = element('BUTTON');
  for (const selector of ['form button', 'form > button', 'button:not([disabled])', '*', "[type='submit']", '[class~="a"]', 'button,', '']) {
    assert.throws(() => matchesSelector(button, selector), /Unsupported selector/, selector);
  }
});
