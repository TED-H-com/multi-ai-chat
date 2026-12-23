import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { load } from 'js-yaml';
import webpack from 'webpack';
import webpackConfig from '../webpack.config.cjs';

const version = '0.5.0';
const filename = `multi-ai-chat-store-v${version}.zip`;

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'package-extension-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of ['scripts', 'dist', 'store', 'runner']) mkdirSync(join(root, dir));
  copyFileSync('scripts/package-extension.py', join(root, 'scripts/package-extension.py'));
  writeFileSync(join(root, 'package.json'), JSON.stringify({ version }));
  writeFileSync(join(root, 'dist/manifest.json'), JSON.stringify({ version }));
  const source = join(root, 'dist/background.js');
  writeFileSync(source, 'first build');
  const archive = join(root, 'store', filename);
  const checksum = `${archive}.sha256`;
  const pack = (...args: string[]) => spawnSync('python3', ['scripts/package-extension.py', ...args], {
    cwd: root, encoding: 'utf8',
  });
  return { root, source, archive, checksum, pack };
}

test('repackaging changed bytes preserves the release ZIP and checksum without an explicit override', (t) => {
  const { root, source, archive, checksum, pack } = fixture(t);
  const first = pack();
  assert.equal(first.status, 0, first.stderr);
  const original = readFileSync(archive);
  const expected = readFileSync(checksum, 'utf8');
  assert.equal(expected, `${createHash('sha256').update(original).digest('hex')}  ${filename}\n`);
  assert.equal(pack().status, 0);
  assert.deepEqual(readFileSync(archive), original);
  writeFileSync(source, 'different build');
  const refused = pack();
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /--overwrite-checksum/);
  assert.deepEqual(readFileSync(archive), original);
  assert.equal(readFileSync(checksum, 'utf8'), expected);
  assert.deepEqual(readdirSync(join(root, 'store')).sort(), [filename, `${filename}.sha256`]);
  const override = pack('--overwrite-checksum');
  assert.equal(override.status, 0, override.stderr);
  const replacement = readFileSync(archive);
  assert.notDeepEqual(replacement, original);
  assert.equal(readFileSync(checksum, 'utf8'), `${createHash('sha256').update(replacement).digest('hex')}  ${filename}\n`);
});

test('a committed checksum alone protects a release on a fresh checkout', (t) => {
  const { archive, checksum, pack } = fixture(t);
  const committed = `${'0'.repeat(64)}  ${filename}\n`;
  writeFileSync(checksum, committed);
  const result = pack();
  assert.notEqual(result.status, 0);
  assert.equal(existsSync(archive), false);
  assert.equal(readFileSync(checksum, 'utf8'), committed);
});

test('the Store workflow blocks a mismatched release checksum before any upload', (t) => {
  const { root, checksum, source } = fixture(t);
  const workflow = load(readFileSync('.github/workflows/chrome-web-store.yml', 'utf8'));
  const steps = workflow.jobs.publish.steps;
  const bundle = steps.findIndex((step: any) => step.id === 'bundle');
  assert.ok(bundle >= 0 && bundle < steps.findIndex((step: any) => step.uses?.startsWith('actions/upload-artifact')));
  assert.ok(bundle < steps.findIndex((step: any) => step.id === 'cws'));
  const script = steps[bundle].run.replaceAll('${{ steps.package.outputs.version }}', version);
  const archive = join(root, 'runner', filename);
  // macOS supplies shasum instead of the Ubuntu runner's sha256sum.
  const tools = 'command -v sha256sum >/dev/null || sha256sum() { shasum -a 256 "$@"; }\n';
  const run = (mode = 'upload-only') => spawnSync('bash', ['-c', tools + script], {
    cwd: root, encoding: 'utf8',
    env: { ...process.env, ARCHIVE: archive, GITHUB_OUTPUT: join(root, 'output'), PUBLISH_MODE: mode },
  });
  const absent = run();
  assert.equal(absent.status, 0, absent.stderr);
  // Only a draft upload may proceed without the checksum committed with the release.
  for (const mode of ['staged', 'automatic']) {
    const unpinned = run(mode);
    assert.notEqual(unpinned.status, 0, mode);
    assert.match(unpinned.stderr, /No committed release checksum/);
  }
  copyFileSync(`${archive}.sha256`, checksum);
  for (const mode of ['upload-only', 'staged', 'automatic']) {
    const matching = run(mode);
    assert.equal(matching.status, 0, matching.stderr);
  }
  writeFileSync(source, 'different build');
  // A fresh runner has no sidecar of its own to catch the mismatch.
  rmSync(`${archive}.sha256`);
  for (const mode of ['upload-only', 'staged', 'automatic']) {
    const mismatch = run(mode);
    assert.notEqual(mismatch.status, 0, mode);
    assert.match(mismatch.stderr, /does not match the committed release checksum/);
  }
});

test('the Store workflow tests the packaged extension in Chromium before any upload', () => {
  const workflow = load(readFileSync('.github/workflows/chrome-web-store.yml', 'utf8'));
  const steps = workflow.jobs.publish.steps;
  const smoke = steps.findIndex((step: any) => /^\s*npm run test:browser\s*$/m.test(step.run ?? ''));
  assert.ok(smoke >= 0, 'browser smoke step is missing');
  // Every mode that uploads must pass it; only the read-only status check skips it.
  assert.equal(steps[smoke].if, "inputs.publish_mode != 'status-only'");
  assert.equal(steps[smoke]['continue-on-error'], undefined);
  assert.ok(smoke > steps.findIndex((step: any) => step.id === 'bundle'));
  assert.ok(smoke < steps.findIndex((step: any) => step.id === 'auth'));
  assert.ok(smoke < steps.findIndex((step: any) => step.id === 'cws'));
});

test('development source maps avoid eval under MV3 and production keeps source maps off', () => {
  function devtool(mode: string) {
    const config = typeof webpackConfig === 'function' ? webpackConfig({}, { mode }) : webpackConfig;
    const options = webpack.config.getNormalizedWebpackOptions({ ...config, mode });
    webpack.config.applyWebpackOptionsDefaults(options);
    return options.devtool;
  }
  assert.doesNotMatch(JSON.stringify(devtool('development')), /eval/);
  assert.equal(devtool('production'), false);
});
