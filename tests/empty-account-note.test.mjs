// #1292: the empty-wallet welcome says when the signed-in account holds no wallet from another device. Unit level: the
// condition, and the sync engine's device-only marker (set by a pull that finds no cards, cleared by one that does and by turning sync off).
import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {createWalletSync, setSyncOn, readEmptyAccount, EMPTY_ACCOUNT_KEY} from '../src/walletSync.js';
import {DEVICE_ONLY, DOCUMENT_STORAGE, migrateWalletDocument} from '../src/walletDocument.js';

const root = fileURLToPath(new URL('..', import.meta.url));
let mod;
async function load() {
  if (mod) return mod;
  const {outputFiles: [out]} = await build({stdin: {contents: `export {showEmptyAccountNote} from './src/WalletOnboarding.jsx';`, resolveDir: root, loader: 'jsx'},
    bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic', logLevel: 'silent', loader: {'.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl', '.jpg': 'dataurl', '.webp': 'dataurl'}});
  const module = {exports: {}};
  new Function('module', 'exports', 'require', out.text)(module, module.exports, createRequire(new URL('../package.json', import.meta.url)));
  return (mod = module.exports);
}
const memory = () => { const m = new Map(); return {getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k)}; };

test('shown only signed in, with sync on, an empty wallet and an account that held no cards', async () => {
  const {showEmptyAccountNote: show} = await load();
  const base = {kind: 'web', gateway: true, account: {email: 'synthetic.user@example.test'}, syncOn: true, emptyAccount: true, cards: 0};
  assert.equal(show(base), true);
  assert.equal(show({...base, account: null}), false, 'signed out');
  assert.equal(show({...base, syncOn: false}), false, 'sync off');
  assert.equal(show({...base, emptyAccount: false}), false, 'the account holds a wallet with cards');
  assert.equal(show({...base, cards: 1}), false, 'a card was added here');
  assert.equal(show({...base, kind: 'extension'}), false);
  assert.equal(show({...base, gateway: false}), false);
});

test('the marker is device-only and never in the wallet document', () => {
  assert.ok(EMPTY_ACCOUNT_KEY in DEVICE_ONLY);
  assert.ok(!(EMPTY_ACCOUNT_KEY in DOCUMENT_STORAGE));
});

test('a pull with no document or no cards sets the marker; a pull with cards clears it; sync off forgets it', async () => {
  const storage = memory();
  storage.setItem('cardybara-account-session-v1', JSON.stringify({token: 'cbs_' + 'A'.repeat(43), expiresAt: Math.floor(Date.now() / 1000) + 86400, email: 'synthetic.user@example.test'}));
  setSyncOn(storage, true);
  const empty = migrateWalletDocument({});
  let remote = {revision: 0, formatVersion: null, document: null};
  const transport = {get: async () => remote, put: async r => ({ok: true, revision: (r.baseRevision || 0) + 1})};
  const sync = createWalletSync({transport, readLocal: async () => empty, applyLocal: async () => {}, storage, isOn: () => true});
  assert.equal(await sync.sync(true), 'synced');
  assert.equal(readEmptyAccount(storage), true, 'no stored wallet');
  remote = {revision: 1, formatVersion: empty.formatVersion, document: empty};
  await sync.sync(true);
  assert.equal(readEmptyAccount(storage), true, 'our own empty copy still holds no cards');
  const withCards = migrateWalletDocument({walletCards: {cards: [{id: 'card-1', bank: 'Synthetic', name: 'Synthetic One', tail: '1111'}], removed: []}});
  remote = {revision: 2, formatVersion: withCards.formatVersion, document: withCards};
  await sync.sync(true);
  assert.equal(readEmptyAccount(storage), false, 'a pull brought cards');
  storage.setItem(EMPTY_ACCOUNT_KEY, '1');
  setSyncOn(storage, false);
  assert.equal(readEmptyAccount(storage), false, 'sync off forgets it');
});
