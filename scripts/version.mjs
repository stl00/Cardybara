// The product version (stl00/Cardybara#1137): MAJOR.MINOR.BUILD, e.g. 1.0.569, one number for the PWA and the
// connector built from the same commit. MAJOR.MINOR is release.json "version", set by hand only for a big product
// change. BUILD is automatic, so nobody bumps anything and parallel PRs never conflict on a version file:
//   1. CARDYBARA_BUILD_NUMBER, digits only, when set;
//   2. else the number of commits reachable from HEAD (`git rev-list --count HEAD`): every squash merge adds one;
//   3. else 0 when there is no git, so a build never fails for lack of git.
// A checkout whose git cannot be read (a .git is there, or GIT_DIR is set, and `git rev-list` fails) is not "no git":
// `strict` refuses it instead of shipping 1.0.0 (#1137 review); the dev server and tests still fall back to 0.
// A shallow clone counts only the commits it fetched, a wrong small number. `strict` (the connector package and every
// Vite build, which the web deploy is) refuses one unless the override is given; the dev server and tests fall back.
// package.json "version" is not the product version; `npm run product-version` prints this one for the current checkout.
// Python build scripts run this file (`node scripts/version.mjs [--strict]`), so there is one rule.
import {existsSync, readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const VERSION_FORMAT = /^\d+\.\d+\.\d+$/;

// Chrome's manifest "version": one to four dot-separated integers, each at most 65535, without leading zeros.
export const manifestVersionValid = v => typeof v === 'string' && /^(0|[1-9]\d*)(\.(0|[1-9]\d*)){0,3}$/.test(v) && v.split('.').every(n => Number(n) <= 65535);

export function baseVersion(root = ROOT) {
  const {version} = JSON.parse(readFileSync(join(root, 'release.json'), 'utf8'));
  if (!/^\d+\.\d+$/.test(version ?? '')) throw Error('release.json "version" must be MAJOR.MINOR, e.g. "1.0"');
  return version;
}

// Whether cwd is inside a git checkout, asked of the file system so it still answers when git itself cannot run.
function inCheckout(cwd, env) {
  if ((env.GIT_DIR ?? '').trim()) return true;
  for (let dir = resolve(cwd); ; dir = dirname(dir)) {
    if (existsSync(join(dir, '.git'))) return true;
    if (dirname(dir) === dir) return false;
  }
}

export function buildNumber({env = process.env, cwd = ROOT, strict = false} = {}) {
  const named = (env.CARDYBARA_BUILD_NUMBER ?? '').trim();
  if (named) {
    if (!/^\d+$/.test(named)) throw Error('CARDYBARA_BUILD_NUMBER must be digits only');
    return String(BigInt(named));
  }
  const git = (...args) => execFileSync('git', args, {cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trim();
  let count = '';
  try { count = git('rev-list', '--count', 'HEAD'); } catch {}
  if (!/^\d+$/.test(count)) {
    if (strict && inCheckout(cwd, env)) throw Error('This is a git checkout but `git rev-list --count HEAD` failed, so there is no build number. Fix git here (is it installed, is the repository readable and owned by this user?) or set CARDYBARA_BUILD_NUMBER.');
    return '0';
  }
  if (strict) {
    let shallow = 'false';
    try { shallow = git('rev-parse', '--is-shallow-repository'); } catch {}
    if (shallow === 'true') throw Error(`This checkout is a shallow clone, so its commit count (${count}) is not the build number. Fetch the full history (actions/checkout fetch-depth: 0) or set CARDYBARA_BUILD_NUMBER.`);
  }
  return count;
}

export const productVersion = ({root = ROOT, env = process.env, cwd = root, strict = false} = {}) => baseVersion(root) + '.' + buildNumber({env, cwd, strict});

// Defines __PRODUCT_VERSION__ for src/version.js in every Vite build (the web app and the extension's wallet) and the dev server.
export function productVersionPlugin({root = ROOT, env = process.env} = {}) {
  const rootDir = root instanceof URL ? fileURLToPath(root) : root;
  return {
    name: 'cardybara-product-version',
    config: (_, {command}) => ({define: {__PRODUCT_VERSION__: JSON.stringify(productVersion({root: rootDir, env, strict: command === 'build'}))}}),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { console.log(productVersion({strict: process.argv.includes('--strict')})); }
  catch (error) { console.error(error.message); process.exit(1); }
}
