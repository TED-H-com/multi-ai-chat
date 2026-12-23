import assert from 'node:assert/strict';
import test from 'node:test';
import { SUPPORTED_LOCALES, t } from '../src/shared/i18n.ts';

// English is the fallback table. A locale that spreads it after its own entries
// replaces those translations with English at runtime.
const LOCALIZED_KEYS = [
  'trace.view_full',
  'trace.full_title',
  'trace.events',
  'trace.empty',
  'trace.recovery_hint',
  'trace.scroll_hint',
  'chat.partial',
  'connection.restore',
  'connection.restore_failed',
  'connection.fresh',
  'publish.manual',
  'session.save_failed',
];

test('localized panel strings are not replaced by the English fallback', () => {
  for (const locale of SUPPORTED_LOCALES) {
    if (locale === 'en') continue;
    for (const key of LOCALIZED_KEYS) {
      const english = t(key, undefined, 'en');
      assert.notEqual(english, key, `missing English source for ${key}`);
      assert.notEqual(t(key, undefined, locale), english, `${locale} shows English for ${key}`);
    }
  }
});
