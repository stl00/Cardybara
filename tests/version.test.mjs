// #1137: one product version, MAJOR.MINOR.BUILD, for the PWA and the connector built from the same commit.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {baseVersion, buildNumber, manifestVersionValid, productVersion, VERSION_FORMAT} from '../scripts/version.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const release = JSON.parse(readFileSync(join(root, 'release.json'), 'utf8'));
const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...a], {cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trim();
function repo(t, commits) {
  const dir = mkdtempSync(join(tmpdir(), 'cardybara-version-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  git(dir, 'init', '-q');
  for (let i = 0; i < commits; i++) git(dir, 'commit', '-q', '--allow-empty', '-m', 'c' + i);
  return dir;
}

test('release.json holds MAJOR.MINOR only, and package.json does not pose as the product version', () => {
  assert.equal(release.version, '1.0');
  assert.equal(release.label, undefined);
  assert.equal(baseVersion(), '1.0');
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  assert.equal(pkg.version, '1.0.0');
  assert.equal(pkg.scripts['product-version'], 'node scripts/version.mjs');
});

test('BUILD is the commit count of HEAD', t => {
  const dir = repo(t, 3);
  assert.equal(buildNumber({cwd: dir, env: {}}), '3');
  assert.equal(productVersion({cwd: dir, env: {}}), release.version + '.3');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'one more');
  assert.equal(productVersion({cwd: dir, env: {}, strict: true}), release.version + '.4', 'every commit adds one');
  // This checkout, as `npm run product-version` prints it.
  const printed = spawnSync(process.execPath, [join(root, 'scripts/version.mjs')], {cwd: root, encoding: 'utf8', env: {...process.env, CARDYBARA_BUILD_NUMBER: ''}});
  assert.equal(printed.status, 0, printed.stderr);
  assert.equal(printed.stdout.trim(), productVersion({env: {}}));
  assert.match(printed.stdout.trim(), VERSION_FORMAT);
});

test('CARDYBARA_BUILD_NUMBER overrides the count; anything but digits is refused', t => {
  const dir = repo(t, 2);
  assert.equal(buildNumber({cwd: dir, env: {CARDYBARA_BUILD_NUMBER: '569'}}), '569');
  assert.equal(buildNumber({cwd: dir, env: {CARDYBARA_BUILD_NUMBER: ' 0569 '}}), '569');
  assert.equal(buildNumber({cwd: dir, env: {CARDYBARA_BUILD_NUMBER: ''}}), '2', 'empty means unset');
  for (const bad of ['1.2', '-1', 'abc', '12a', '1e3']) assert.throws(() => buildNumber({cwd: dir, env: {CARDYBARA_BUILD_NUMBER: bad}}), /digits only/, bad);
});

test('without git the build number is 0, so a build never fails for lack of git', () => {
  const outside = mkdtempSync(join(tmpdir(), 'cardybara-no-git-'));
  try {
    assert.equal(buildNumber({cwd: outside, env: {}}), '0');
    assert.equal(productVersion({cwd: outside, env: {}, strict: true}), release.version + '.0');
  } finally { rmSync(outside, {recursive: true, force: true}); }
});

test('a checkout whose git cannot be read is refused by release and deploy builds, not shipped as build 0', t => {
  const dir = repo(t, 2);
  rmSync(join(dir, '.git', 'HEAD'));
  assert.equal(buildNumber({cwd: dir, env: {}}), '0', 'the dev server and tests still fall back');
  assert.throws(() => buildNumber({cwd: dir, env: {}, strict: true}), /git checkout[^]*failed[^]*CARDYBARA_BUILD_NUMBER/);
  assert.throws(() => buildNumber({cwd: join(dir, '.git'), env: {}, strict: true}), /git checkout/, 'found from a folder below the checkout root');
  assert.equal(buildNumber({cwd: dir, env: {CARDYBARA_BUILD_NUMBER: '7'}, strict: true}), '7');
});

test('a shallow clone is refused by release and deploy builds unless the number is given; dev falls back', t => {
  const full = repo(t, 4), shallow = join(full, 'shallow');
  execFileSync('git', ['clone', '-q', '--depth', '1', 'file://' + full, shallow], {stdio: 'ignore'});
  assert.equal(buildNumber({cwd: shallow, env: {}}), '1', 'the wrong small count a shallow clone gives');
  assert.throws(() => buildNumber({cwd: shallow, env: {}, strict: true}), /shallow clone[^]*fetch-depth: 0[^]*CARDYBARA_BUILD_NUMBER/);
  assert.equal(buildNumber({cwd: shallow, env: {CARDYBARA_BUILD_NUMBER: '4'}, strict: true}), '4');
  const cli = spawnSync(process.execPath, [join(root, 'scripts/version.mjs'), '--strict'], {cwd: shallow, encoding: 'utf8', env: {...process.env, CARDYBARA_BUILD_NUMBER: ''}});
  assert.equal(cli.status, 0, 'the CLI counts the checkout it lives in, not the working directory');
});

test('the version is a valid Chrome manifest version, and an old prerelease label is not', () => {
  for (const ok of ['1.0.0', '1.0.569', '1.0.65535', productVersion({env: {}})]) assert.ok(manifestVersionValid(ok) && VERSION_FORMAT.test(ok), ok);
  for (const bad of ['0.2.0-beta.1', '1.0.65536', '01.0.1', '1.0.', '1..2', '1.2.3.4.5', '', null]) assert.equal(manifestVersionValid(bad), false, String(bad));
  assert.ok(manifestVersionValid('0.2.0') && manifestVersionValid('1.0.1'), 'an older installed connector keeps a valid version; 1.0.x is an upgrade over 0.2.0');
});
