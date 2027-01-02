// A D1 stand-in on Node's own SQLite, for code whose SQL is beyond memoryD1 (gateway/src/local.mjs): the encrypted chat
// history (#1227) uses json_each, INSERT ... SELECT and grouping, which should run on the real engine in a test.
import {DatabaseSync} from 'node:sqlite';
import {readFileSync, readdirSync} from 'node:fs';

const dir = new URL('../../gateway/migrations/', import.meta.url);
export const allMigrations = () => readdirSync(dir).filter(f => f.endsWith('.sql')).sort().map(f => readFileSync(new URL(f, dir), 'utf8')).join('\n');

export function sqliteD1({migrations = allMigrations()} = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec(migrations);
  const plain = row => row && {...row};
  const statement = (sql, args = []) => ({
    bind: (...a) => statement(sql, a),
    async first() { return plain(db.prepare(sql).get(...args)) ?? null; },
    async all() { return {results: db.prepare(sql).all(...args).map(plain), success: true, meta: {}}; },
    async run() { const r = db.prepare(sql).run(...args); return {results: [], success: true, meta: {changes: Number(r.changes)}}; },
    exec: () => db.prepare(sql).run(...args),
  });
  return {
    prepare: sql => statement(sql),
    // One transaction, all or nothing, as on D1.
    async batch(list) {
      db.exec('BEGIN');
      try { const out = list.map(s => ({meta: {changes: Number(s.exec().changes)}})); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
    rows: (table, where = '1=1') => db.prepare(`SELECT * FROM ${table} WHERE ${where}`).all().map(plain),
    dump() { return db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(t => JSON.stringify(db.prepare(`SELECT * FROM ${t.name}`).all())).join('\n'); },
  };
}
