// Migration safety: version checks, backup-before-migrate, rollback on failure,
// and compatibility with databases written by v0.1.0. Uses throwaway migrations only;
// the shipped app has no migrations yet (schema format stays 1).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const Store = require('../db/store.js');
const Migrate = require('../db/migrate.js');
const E = require('../src/js/engine.js');
const D = require('./fixtures/demo-data.js');

const FIXTURE = path.join(__dirname, 'fixtures', 'v0.1.0-demo.cqbackup');
function tmpCopy(src) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cq-mig-'));
  const f = path.join(dir, 'classroom-quest.db');
  if (src) fs.copyFileSync(src, f);
  return f;
}
const hash = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const version = (f) => { const d = new DatabaseSync(f, { readOnly: true }); const v = d.prepare("SELECT value FROM meta WHERE key='schema_version'").get().value; d.close(); return Number(v); };

test('the shipped app has no pending migrations (format stays 1)', () => {
  assert.equal(Migrate.MIGRATIONS.length, 0);
  assert.equal(Store.SCHEMA_VERSION, '1');
});

test('a v0.1.0 database opens, loads and keeps every reward unchanged', () => {
  const f = tmpCopy(FIXTURE);
  const s = Store.open(f);
  const st = s.load();
  assert.equal(st.ledger.length, 310);
  assert.deepEqual(E.totals(st, 's16'), { xp: 726, gold: 49 });
  assert.equal(st.assessments.find((a) => a.id === 'mq4').finalized, true);
  s.close();
});

test('a v0.1.0 database accepts new patch saves (backward compatible writes)', () => {
  const f = tmpCopy(FIXTURE);
  let s = Store.open(f);
  const st = s.load();
  const prevLedger = st.ledger.length, prevBatches = st.batches.length;
  const before = Object.keys(st.results.mq4);
  st.results.mq4.s16.score = 12;
  const b = E.reconcile(st, { at: '2026-10-29T10:00:00.000Z', label: 'fix', assessmentId: 'mq4' }, E.scopeFor(st, 'mq4', before));
  s.savePatch({ results: { mq4: st.results.mq4 }, ledger: st.ledger.slice(prevLedger), ledgerStart: prevLedger, batches: st.batches.slice(prevBatches), batchStart: prevBatches, kv: { peak: st.peak, lastBatchId: b.id } });
  s.close();
  s = Store.open(f);
  assert.equal(E.totals(s.load(), 's16').xp, 726 - 22);
  s.close();
});

test('a fresh database is created at format 1', () => {
  const f = tmpCopy();
  Store.open(f).close();
  assert.equal(version(f), 1);
});

test('a database from a newer app version is refused and left untouched', () => {
  const f = tmpCopy(FIXTURE);
  const d = new DatabaseSync(f); d.exec("UPDATE meta SET value = '99' WHERE key = 'schema_version'"); d.close();
  const h = hash(f);
  assert.throws(() => Store.open(f), (e) => e.code === 'NEWER_SCHEMA');
  assert.equal(hash(f), h);
});

test('a non-Classroom-Quest SQLite file is refused and left untouched', () => {
  const f = tmpCopy();
  const d = new DatabaseSync(f); d.exec('CREATE TABLE other (x)'); d.close();
  const h = hash(f);
  assert.throws(() => Store.open(f), (e) => e.code === 'NOT_CQ');
  assert.equal(hash(f), h);
});

test('a successful migration runs once, after the backup hook, and the file reopens', () => {
  const f = tmpCopy(FIXTURE);
  const calls = [];
  const migrations = [{ version: 2, name: 'add example table', up: (db) => db.exec('CREATE TABLE example_v2 (id TEXT PRIMARY KEY)') }];
  Store.open(f, { migrations, beforeMigrate: (from) => calls.push(from) }).close();
  assert.deepEqual(calls, [1]);
  assert.equal(version(f), 2);
  const s = Store.open(f, { migrations, beforeMigrate: (from) => calls.push(from) });
  assert.deepEqual(calls, [1], 'no second backup when nothing is pending');
  assert.equal(s.load().ledger.length, 310);
  s.close();
});

test('a failing migration rolls back completely and the database stays usable', () => {
  const f = tmpCopy(FIXTURE);
  const migrations = [{ version: 2, name: 'broken', up: (db) => { db.exec('CREATE TABLE half_done (id TEXT)'); db.exec('THIS IS NOT SQL'); } }];
  assert.throws(() => Store.open(f, { migrations }), (e) => e.code === 'MIGRATION_FAILED');
  assert.equal(version(f), 1);
  const d = new DatabaseSync(f, { readOnly: true });
  assert.equal(d.prepare("SELECT name FROM sqlite_master WHERE name = 'half_done'").get(), undefined);
  d.close();
  const s = Store.open(f); // the current app still opens it
  assert.equal(s.load().ledger.length, 310);
  s.close();
});

test('migrations can never rewrite ledger history (triggers stay in force)', () => {
  const f = tmpCopy(FIXTURE);
  const migrations = [{ version: 2, name: 'tries to edit ledger', up: (db) => db.exec('UPDATE ledger SET xp = 0') }];
  assert.throws(() => Store.open(f, { migrations }), (e) => e.code === 'MIGRATION_FAILED' && /append-only/.test(e.message));
  const s = Store.open(f);
  assert.equal(E.totals(s.load(), 's16').xp, 726);
  s.close();
});

test('seed state still round-trips through a fresh file (sanity)', () => {
  const f = tmpCopy();
  const s = Store.open(f);
  const st = D.buildSeedState();
  s.save(st);
  assert.deepEqual(s.load().ledger, st.ledger);
  s.close();
});
