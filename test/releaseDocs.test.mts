// The README files, the site, the Store submission text and the release notes
// tell users which archive to download and which checksum to expect. They must
// name the release of the current version and give the committed checksum,
// which CI compares with the archive it builds.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const { version } = JSON.parse(read('package.json')) as { version: string };
const archive = `multi-ai-chat-store-v${version}.zip`;
const READMES = ['README.md', 'README.zh-TW.md', 'README.ja.md', 'README.de.md', 'README.ko.md'];
const RELEASE_DOCUMENTS = [...READMES, 'site/index.html', 'store/SUBMISSION.md', `store/RELEASE-v${version}.md`];

function committedChecksum(): string {
  const match = /^([0-9a-f]{64}) {2}(\S+)\n$/.exec(read(`store/${archive}.sha256`));
  assert.ok(match, `store/${archive}.sha256 must hold one "<SHA-256>  <file>" line`);
  assert.equal(match[2], archive);
  return match[1] ?? '';
}

test('the committed checksum names the archive of the current version', () => {
  assert.match(committedChecksum(), /^[0-9a-f]{64}$/);
});

test('every release document gives the committed checksum and links only to the current release', () => {
  const checksum = committedChecksum();
  for (const path of RELEASE_DOCUMENTS) {
    const text = read(path);
    assert.deepEqual([...new Set(text.match(/\b[0-9a-f]{64}\b/g))], [checksum], `${path} must give the committed checksum and no other`);
    const linked = new Set(Array.from(text.matchAll(/releases\/(?:tag|download)\/v(\d+\.\d+\.\d+)/g), match => match[1]));
    assert.deepEqual([...linked], [version], `${path} must link to the v${version} release and no other`);
    for (const [, file] of text.matchAll(/releases\/download\/v[^/\s]+\/([^\s)"'<]+)/g)) {
      assert.ok(file === archive || file === `${archive}.sha256`, `${path} links to ${file}`);
    }
  }
});

test('every README and every language of the site describe the current release', () => {
  const tag = `v${version}`;
  for (const path of READMES) {
    const headings = read(path).split('\n').filter(line => /^#{1,6} /.test(line));
    assert.ok(headings.some(heading => heading.includes(tag)), `${path} has no heading for ${tag}`);
  }
  const highlights = Array.from(read('site/assets/site.js').matchAll(/releaseHighlight: "([^"]*)"/g), match => match[1] ?? '');
  assert.equal(highlights.length, READMES.length, 'one release highlight per site language');
  for (const highlight of highlights) assert.ok(highlight.includes(tag), highlight);
  // The page shows this text before the script picks a language.
  const page = /data-i18n="releaseHighlight">([^<]*)</.exec(read('site/index.html'));
  assert.ok(page?.[1]?.includes(tag), 'site/index.html does not name the current release');
});
