"""Regenerate test/fixtures/chatgpt-catalog-labels.json from a ChatGPT web build.

Usage:
    python3 -I scripts/chatgpt-catalog-fixture.py <catalog-dir> <chunk-dir> <build-id> <output>

ChatGPT's web app loads one message catalog per locale, a JSON object of message
ID to text named <locale>.<10-hex-digit hash>.json, and defines the English text
of each message in its JavaScript chunks as id:"<message ID>",defaultMessage:"...".
Save every catalog of one build in <catalog-dir>, and the chunks that define the
messages below in <chunk-dir>; the fixture's source text dates them to this month.
The files are downloaded data: the script only parses them, and -I keeps Python
from importing modules from their directory.

The fixture records each message exactly as shipped. The label lists in
src/content/chatgptDom.ts must equal the trimmed values (test/chatgptDom.test.mts
checks this), so update them together with the fixture.
"""
import datetime
import json
import os
import re
import sys

# Build a74de5bc uses a disabled Send button on the placeholder composer.
# Its startup scripts no longer define this tooltip, but its translations
# still include distinct Stop labels used by earlier tabs.
LEGACY_STOP_TOOLTIP = 'composer.submitButtonTooltip.stop'

MESSAGE_IDS = [
    'codex.profileFooter.openProfileMenu',
    'codex.profileFooter.openSettings',
    'codex.profileFooter.settingsFallback',
    'chatgptConversations.composer.send.ariaLabel',
    'composer.submitButtonTooltip.send',
    'chatgptConversations.composer.stop.ariaLabel',
    LEGACY_STOP_TOOLTIP,
    'composer.submitButtonTooltip.queue',
    'composer.submitButtonTooltip.steer',
    'composer.dictation.submitInput',
    'browserVoice.start',
    'browserVoice.loading',
    'browserVoice.loadError',
    'chatgptConversations.composer.fileUploadPending',
]


def main(cat_dir, js_dir, build, out):
    english = {}
    for name in sorted(os.listdir(js_dir)):
        with open(os.path.join(js_dir, name), encoding='utf-8', errors='replace') as f:
            text = f.read()
        for message_id in MESSAGE_IDS:
            pattern = r'id:"' + re.escape(message_id) + r'",defaultMessage:"((?:[^"\\]|\\.)*)"'
            for m in re.finditer(pattern, text):
                value = json.loads('"' + m.group(1) + '"')
                if english.setdefault(message_id, value) != value:
                    sys.exit(f'conflicting English defaults for {message_id}')
    missing = [i for i in MESSAGE_IDS if i not in english and i != LEGACY_STOP_TOOLTIP]
    if missing:
        sys.exit(f'no English default for {missing}')

    catalogs, messages = {}, {i: {'en': english[i]} if i in english else {} for i in MESSAGE_IDS}
    for name in sorted(os.listdir(cat_dir)):
        m = re.fullmatch(r'([A-Za-z]{2,3}(?:-[A-Za-z0-9]+)?)\.([0-9a-f]{10})\.json', name)
        if not m:
            sys.exit(f'unexpected catalog file name {name!r}')
        locale = m.group(1)
        if locale in catalogs:
            sys.exit(f'two catalogs for {locale}')
        catalogs[locale] = name
        with open(os.path.join(cat_dir, name), encoding='utf-8') as f:
            data = json.load(f)
        for message_id in MESSAGE_IDS:
            value = data.get(message_id)
            if value is None:
                continue
            if not isinstance(value, str):
                sys.exit(f'{name}: {message_id} is not plain text: {value!r}')
            messages[message_id][locale] = value

    captured = f'{datetime.date.today():%B %Y}'
    fixture = {
        'source': f'ChatGPT web build {build}, {captured}: English defaults present in startup '
                  'JavaScript and translations from the listed catalogs, as shipped.',
        'build': build,
        'catalogs': catalogs,
        'messages': messages,
    }
    with open(out, 'w', encoding='utf-8') as f:
        json.dump(fixture, f, ensure_ascii=False, indent=2)
        f.write('\n')
    print(len(catalogs), 'catalogs')
    for message_id in MESSAGE_IDS:
        values = messages[message_id]
        absent = sorted(set(catalogs) - set(values))
        padded = [locale for locale, value in values.items() if value != value.strip()]
        print(f'{message_id}: {len(values)} values, missing {absent}, untrimmed {padded}')


if __name__ == '__main__':
    if len(sys.argv) != 5:
        sys.exit(__doc__)
    main(*sys.argv[1:5])
