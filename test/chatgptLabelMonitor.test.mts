import { execFileSync } from 'node:child_process';
import test from 'node:test';

// Rehearse discovery, extraction and comparison without network access.
test('catalog monitoring checks labels and locale coverage, ignores unrelated hashes and rejects missing assets', () => {
  execFileSync('python3', ['-I', '-c', `
import json, runpy, tempfile
from pathlib import Path

monitor = runpy.run_path('scripts/check-chatgpt-labels.py')
capture = monitor['capture']
compare = monitor['differences']
assets = monitor['ASSETS']
messages = json.loads(monitor['FIXTURE'].read_text())['messages']
catalog = 'es-419.a0b1c2d3e4.json'
public = {
    '/': '<html data-build="aabbccdd"><script src="' + assets + 'entry.js"></script>',
    assets + 'entry.js': 'assets/' + catalog + ' ' + ' '.join(
        'id:' + json.dumps(k) + ',defaultMessage:' + json.dumps(v['en'])
        for k, v in messages.items() if 'en' in v),
    assets + catalog: json.dumps({k: v['es-419'] for k, v in messages.items()}),
}
capture.__globals__['fetch'] = public.__getitem__
with tempfile.TemporaryDirectory() as work:
    sample = capture(Path(work))
assert set(sample['catalogs']) == {'es-419'}
assert not list(compare(sample, dict(sample, build='old', catalogs={'es-419': 'old.json'})))
assert list(compare(sample, dict(sample, catalogs={}))) == ['Catalog coverage changed for es-419']
key = 'composer.submitButtonTooltip.queue'
edited = dict(sample['messages'])
edited[key] = dict(edited[key], **{'es-419': 'changed'})
assert list(compare(sample, dict(sample, messages=edited))) == [key + ' changed for es-419']
legacy = 'composer.submitButtonTooltip.stop'
active = 'chatgptConversations.composer.stop.ariaLabel'
assert sample['messages'][legacy] == {'es-419': 'Detener'}
assert sample['messages'][active]['en'] == 'Stop'
entry = assets + 'entry.js'
public[entry] += ' id:"' + legacy + '",defaultMessage:"Stop"'
public[assets + catalog] = json.dumps({k: v['es-419'] for k, v in messages.items() if k != legacy})
with tempfile.TemporaryDirectory() as work:
    changed = capture(Path(work))
assert list(compare(sample, changed)) == [legacy + ' changed for en', legacy + ' changed for es-419']
public[entry] = public[entry].replace(active, 'missing')
with tempfile.TemporaryDirectory() as work:
    try:
        capture(Path(work))
    except SystemExit as error:
        assert active in str(error)
    else:
        raise AssertionError('accepted a missing active Stop label')
public['/'] = '<html data-build="aabbccdd"><script src="' + assets + '../bad.js"></script>'
with tempfile.TemporaryDirectory() as work:
    try:
        capture(Path(work))
    except RuntimeError as error:
        assert 'startup scripts' in str(error)
    else:
        raise AssertionError('accepted an invalid script path')
`]);
});
