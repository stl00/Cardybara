// #1021: a stopped test Chrome takes its renderers with it.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {readFile, readdir} from 'node:fs/promises';
import {CHROME_GROUP, stopChrome} from '../scripts/stop-chrome.mjs';

const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const gone = async pid => { for (let i = 0; i < 100 && alive(pid); i++) await new Promise(r => setTimeout(r, 50)); return !alive(pid); };
// A stand-in for Chrome: a main process that ends on SIGTERM and a renderer that ignores it.
const RENDERER = `process.on('SIGTERM',()=>{});console.log(process.pid);setInterval(()=>{},1000)`;
const MAIN = `require('child_process').spawn(process.execPath,['-e',${JSON.stringify(RENDERER)}],{stdio:['ignore','inherit','ignore']});setInterval(()=>{},1000)`;
async function start() {
  const child = spawn(process.execPath, ['-e', MAIN], {...CHROME_GROUP, stdio: ['ignore', 'pipe', 'ignore']});
  const renderer = await new Promise(r => child.stdout.once('data', d => r(Number(d))));
  return {child, renderer};
}

test('stopping Chrome also ends a renderer that ignores SIGTERM', {skip: process.platform === 'win32'}, async () => {
  const {child, renderer} = await start();
  await stopChrome(child);
  assert.ok(await gone(child.pid) && await gone(renderer));
});

test('a renderer left by a main process that already died is ended too', {skip: process.platform === 'win32'}, async () => {
  const {child, renderer} = await start();
  const exited = new Promise(r => child.once('exit', r));
  child.kill('SIGKILL');
  await exited;
  assert.ok(alive(renderer), 'the renderer outlives a signal to the main process alone');
  await stopChrome(child);
  assert.ok(await gone(renderer));
});

test('every script that drives Chrome over a pipe starts it as a group', async () => {
  for (const dir of ['scripts', 'tests', 'tests/helpers']) for (const f of await readdir(dir)) {
    if (!f.endsWith('.mjs')) continue;
    const at = (await readFile(`${dir}/${f}`, 'utf8')).split('\n').filter(l => /spawn\((await findChrome\(\)|chrome),/.test(l) && !l.includes('CHROME_GROUP'));
    assert.deepEqual(at, [], `${dir}/${f} must spawn with CHROME_GROUP and end with stopChrome`);
  }
});
