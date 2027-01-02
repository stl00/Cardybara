// A gateway on real SQLite with one signed-up account, and "devices" that sync their chats through it (#1227). Synthetic data only.
import {localGateway, memoryMail} from '../../gateway/src/local.mjs';
import {ROUTES} from '../../gateway/src/gateway.js';
import {createChatStore} from '../../src/chatStore.js';
import {createChatSync, memoryState} from '../../src/chatSync.js';
import {hashAccount} from '../../src/walletSync.js';
import {sqliteD1} from './sqlite-d1.mjs';

export const ORIGIN = 'https://app.cardybara.test', GATEWAY = 'https://gateway.test', PASSWORD = 'synthetic-pass-0001';
export async function rig({start = Date.parse('2026-12-30T12:00:00Z')} = {}) {
  const db = sqliteD1(), mail = memoryMail(), logs = [], requests = [];
  const t = {db, mail, logs, requests, clock: start, offline: false};
  const gateway = localGateway({vars: {ALLOWED_ORIGINS: ORIGIN, ACCOUNT_EMAIL_FROM: 'Cardybara <no-reply@mail.cardybara.test>'}, bindings: {DB: db, EMAIL: mail}, log: l => logs.push(l), now: () => t.clock});
  t.env = gateway.env;
  t.call = async (method, path, body, token) => {
    const r = await gateway.handle(new Request(GATEWAY + path, {method, headers: {Origin: ORIGIN, ...(token ? {Authorization: 'Bearer ' + token} : {}), ...(body ? {'Content-Type': 'application/json'} : {})}, ...(body ? {body: JSON.stringify(body)} : {})}));
    return {status: r.status, body: await r.json()};
  };
  t.signUp = async email => {
    await t.call('POST', ROUTES.signUp, {email, password: PASSWORD});
    const code = /\b(\d{6})\b/.exec(mail.sent.findLast(m => m.to === email).text)[1];
    return {email, ...(await t.call('POST', ROUTES.verify, {email, code})).body};
  };
  t.signInAgain = async email => ({email, ...(await t.call('POST', ROUTES.session, {email, password: PASSWORD})).body});
  t.device = session => {
    const rows = new Map(), backend = {getAll: async () => [...rows.values()].map(r => structuredClone(r)), put: async r => { rows.set(r.id, structuredClone(r)); }, remove: async id => { rows.delete(id); }, clear: async () => { rows.clear(); }};
    const kept = new Map([['cardybara-account-session-v1', JSON.stringify(session)], ['cardybara-sync-v1', '{"on":true}']]), storage = {getItem: k => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: k => kept.delete(k)};
    const store = createChatStore({backend, now: () => t.clock, account: () => hashAccount(JSON.parse(storage.getItem('cardybara-account-session-v1'))?.email)}), state = memoryState(), events = [];
    const sync = createChatSync({gateway: GATEWAY, storage, store, state, now: () => t.clock, isOn: async () => device.on, timeoutMs: 200,
      fetchFn: async (url, init) => { if (t.offline) throw TypeError('offline'); await device.onRequest?.(init); requests.push({url, ...init}); return gateway.handle(new Request(url, {method: init.method, body: init.body, headers: {Origin: ORIGIN, ...init.headers}})); }});
    sync.subscribe(e => events.push(e));
    const device = {store, sync, state, storage, events, rows, on: true, onRequest: null,
      signIn: s => s ? storage.setItem('cardybara-account-session-v1', JSON.stringify(s)) : storage.removeItem('cardybara-account-session-v1'),
      setSync: on => storage.setItem('cardybara-sync-v1', JSON.stringify({on}))};
    return device;
  };
  return t;
}
/** Adds one finished question and answer to a conversation the way the chat does. */
export async function ask(device, id, question, answer, {held = 'card-a', memory = {}} = {}) {
  const old = await device.store.load(id);
  await device.store.save({id, held, memory, createdAt: old?.createdAt,
    turns: [...(old?.turns || []), {role: 'user', content: question}, {role: 'assistant', content: answer, tools: ['choose_card']}],
    history: [...(old?.history || []), {role: 'user', content: question}, {role: 'assistant', content: answer}]});
}
export const words = async (device, id) => (await device.store.load(id))?.turns.map(x => x.content);
