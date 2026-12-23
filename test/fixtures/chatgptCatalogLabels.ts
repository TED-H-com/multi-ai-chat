import { readFileSync } from 'node:fs';

// The labels ChatGPT web build 47fe67c7 gives the controls the extension looks for,
// recorded in chatgpt-catalog-labels.json exactly as shipped: the English default of
// each message from ChatGPT's JavaScript and its translation from each of the 65
// message catalogs. The label lists in src/content/chatgptDom.ts must equal what is
// derived here, so a typo or a missing language in them fails a test. When ChatGPT
// changes these labels, regenerate the JSON from the new build with
// scripts/chatgpt-catalog-fixture.py and update the lists to match.

interface CatalogFixture {
  build: string;
  catalogs: Record<string, string>;
  messages: Record<string, Record<string, string>>;
}

export const CHATGPT_CATALOG = JSON.parse(
  readFileSync(new URL('./chatgpt-catalog-labels.json', import.meta.url), 'utf8'),
) as CatalogFixture;

// Every distinct label of the given messages in English and every catalog, trimmed the
// way the extension trims a label before it compares it. A locale without its own
// translation shows the English label, which is always included.
export function catalogLabels(...messageIds: string[]): string[] {
  const labels = new Set<string>();
  for (const id of messageIds) {
    const byLocale = CHATGPT_CATALOG.messages[id];
    if (!byLocale?.en) throw new Error(`The catalog fixture has no English label for ${id}`);
    labels.add(byLocale.en.trim());
    for (const label of Object.values(byLocale)) labels.add(label.trim());
  }
  return [...labels];
}

// The account button of a signed-in page.
export const CATALOG_PROFILE_MENU_LABELS = catalogLabels('codex.profileFooter.openProfileMenu');

// The same button on a signed-out page.
export const CHATGPT_SETTINGS_BUTTON_LABELS = catalogLabels(
  'codex.profileFooter.openSettings',
  'codex.profileFooter.settingsFallback',
);

// The primary action while a reply streams and the composer is empty.
export const CATALOG_STOP_LABELS = catalogLabels(
  'chatgptConversations.composer.stop.ariaLabel',
  'composer.submitButtonTooltip.stop',
);

// The primary action while a reply streams and the composer holds text.
export const CATALOG_FOLLOW_UP_LABELS = catalogLabels(
  'composer.submitButtonTooltip.queue',
  'composer.submitButtonTooltip.steer',
);

// Every label the primary action shows while no reply streams: Send, voice on an empty
// composer, dictation, and Send relabeled while a file upload is pending.
export const CHATGPT_IDLE_ACTION_LABELS = catalogLabels(
  'chatgptConversations.composer.send.ariaLabel',
  'composer.submitButtonTooltip.send',
  'browserVoice.start',
  'browserVoice.loading',
  'browserVoice.loadError',
  'composer.dictation.submitInput',
  'chatgptConversations.composer.fileUploadPending',
);
