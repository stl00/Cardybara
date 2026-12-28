// #1527: the live site check itself, in real headless Chrome, against the built dist/web on loopback: the healthy build passes and
// deliberately broken copies of it fail. Runs in `npm run test:web`, so a redesign that moves what the check looks for fails
// before it is live and raises a false incident.
import test from 'node:test';
import assert from 'node:assert/strict';
import {cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {WEB_DIR, serve} from '../scripts/web-chrome.mjs';
import {visit} from '../scripts/web-live-check.mjs';

const required = process.env.npm_lifecycle_event === 'test:web';
const opts = {timeout: 120000, skip: !required && !existsSync(WEB_DIR) && 'dist/web is not built (npm run build:web); npm run test:web runs this'};

async function check(t, change, renderMs) {
  const dir = mkdtempSync(join(tmpdir(), 'cardybara-live-check-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  cpSync(WEB_DIR, dir, {recursive: true});
  const entry = join(dir, /<script type="module"[^>]* src="\/(assets\/[^"]+\.js)"/.exec(readFileSync(join(dir, 'index.html'), 'utf8'))[1]);
  if (change) writeFileSync(entry, change(readFileSync(entry, 'utf8')));
  const server = await serve(dir);
  t.after(() => { server.closeAllConnections(); server.close(); });
  return visit({origin: `http://127.0.0.1:${server.address().port}`, ...(renderMs ? {renderMs} : {})});
}

test('the built web app passes the live site check', opts, async t => {
  assert.deepEqual(await check(t), {state: 'ok', problems: []});
});

test('a build that throws at start, a blank page, fails', opts, async t => {
  const r = await check(t, () => `throw Error('deliberately broken');`, 3000);
  assert.equal(r.state, 'broken');
  assert.match(r.problems[0], /^overview: timed out waiting for the page to render/);
  assert.ok(r.problems.some(p => /^exception: Error: deliberately broken/.test(p)), r.problems.join('\n'));
});

test('a build that renders but throws later fails', opts, async t => {
  const r = await check(t, code => code + `\n;setTimeout(()=>{throw Error('deliberately late')},0);`);
  assert.equal(r.state, 'broken');
  assert.ok(r.problems.every(p => /^exception: Error: deliberately late/.test(p)), r.problems.join('\n'));
});
