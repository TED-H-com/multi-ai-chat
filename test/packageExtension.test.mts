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

// Runs a workflow's browser smoke step with npx and npm stubbed out, and reports
// the command it ran and the files of the extension that command would load.
function runSmokeStep(t: TestContext, step: any) {
  const { root, pack } = fixture(t);
  const archive = join(root, 'runner', filename);
  assert.equal(pack('--output', archive).status, 0);
  // A build file left out of the archive must not reach the browser either.
  writeFileSync(join(root, 'dist/unpackaged.js'), 'not shipped');
  const bin = join(root, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'npx'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  writeFileSync(join(bin, 'npm'), '#!/bin/sh\n[ -n "$EXTENSION_DIR" ] || exit 3\n'
    + 'echo "$*" > "$RUNNER_TEMP/npm"\n(cd "$EXTENSION_DIR" && find . -type f | sort) > "$RUNNER_TEMP/loaded"\n', { mode: 0o755 });
  const result = spawnSync('bash', ['-c', step.run], {
    cwd: root, encoding: 'utf8',
    env: { ...process.env, ARCHIVE: archive, PATH: `${bin}:${process.env.PATH}`, RUNNER_TEMP: join(root, 'runner') },
  });
  assert.equal(result.status, 0, result.stderr);
  const output = (name: string) => readFileSync(join(root, 'runner', name), 'utf8').trim().split('\n');
  return { command: output('npm'), loaded: output('loaded') };
}

test('CI and the Store workflow load the browser smoke extension from the release archive', (t) => {
  const workflows = [
    { file: 'ci.yml', job: 'verify', archive: '${{ steps.archive.outputs.path }}' },
    { file: 'chrome-web-store.yml', job: 'publish', archive: '${{ steps.package.outputs.archive }}' },
  ];
  for (const { file, job, archive } of workflows) {
    const workflow = load(readFileSync(`.github/workflows/${file}`, 'utf8'));
    const step = workflow.jobs[job].steps.find((candidate: any) => /^\s*npm run test:browser\s*$/m.test(candidate.run ?? ''));
    assert.ok(step, `${file} has no browser smoke step`);
    assert.equal(step.env?.ARCHIVE, archive, `${file} must test the archive it built`);
    assert.deepEqual(runSmokeStep(t, step), { command: ['run test:browser'], loaded: ['./background.js', './manifest.json'] }, file);
  }
});

test('CI runs every browser check that needs no prepared profile', () => {
  const workflow = load(readFileSync('.github/workflows/ci.yml', 'utf8'));
  const commands = workflow.jobs['browser-checks'].steps.map((step: any) => step.run?.trim());
  // Every check that drives Chromium, except the installed-extension QA, which
  // attaches to a Chrome profile prepared by hand.
  const checks = readdirSync('scripts').filter((name) => /^check-.*\.cjs$/.test(name) && name !== 'check-extension-smoke.cjs'
    && readFileSync(join('scripts', name), 'utf8').includes("require(process.env.PLAYWRIGHT_MODULE || 'playwright')"));
  assert.ok(checks.length >= 4);
  for (const name of checks) assert.ok(commands.includes(`node scripts/${name}`), `${name} is not run in CI`);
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
