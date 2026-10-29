// Storage layer tests: round-trip, append-only ledger, backup + inspect.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const E = require('../src/js/engine.js');
const D = require('./fixtures/demo-data.js');
const Store = require('../db/store.js');

function tmp(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cq-test-'));
  return path.join(dir, name);
}

test('empty database loads as null', () => {
  const s = Store.open(tmp('a.db'));
  assert.equal(s.load(), null);
  s.close();
});

test('state round-trips through SQLite unchanged', () => {
  const s = Store.open(tmp('b.db'));
  const state = D.buildSeedState();
  s.save(state);
  const back = s.load();
  assert.deepEqual(back.students, state.students);
  assert.deepEqual(back.results, state.results);
  assert.deepEqual(back.ledger, state.ledger);
  assert.deepEqual(back.achievements, state.achievements);
  assert.deepEqual(back.batches, state.batches);
  assert.equal(back.assessments.length, state.assessments.length);
  for (const sid of state.students.map((x) => x.id)) {
    assert.deepEqual(E.studentSummary(back, sid), E.studentSummary(state, sid));
  }
  s.close();
});

test('data survives closing and reopening the file', () => {
  const file = tmp('c.db');
  let s = Store.open(file);
  const state = D.buildSeedState();
  state.results.mq4 = state.demoScores.mq4;
  state.assessments.find((a) => a.id === 'mq4').finalized = true;
  E.reconcile(state, { assessmentId: 'mq4' });
  s.save(state);
  s.close();
  s = Store.open(file);
  const back = s.load();
  assert.equal(back.ledger.length, state.ledger.length);
  assert.equal(E.totals(back, 's01').xp, E.totals(state, 's01').xp);
  s.close();
});

test('ledger rows cannot be edited or deleted', () => {
  const file = tmp('d.db');
  const s = Store.open(file);
  s.save(D.buildSeedState());
  s.close();
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(file);
  assert.throws(() => db.exec('UPDATE ledger SET xp = 9999'), /append-only/);
  assert.throws(() => db.exec('DELETE FROM ledger'), /append-only/);
  db.close();
});

test('backup produces a valid, restorable file', () => {
  const s = Store.open(tmp('e.db'));
  const state = D.buildSeedState();
  s.save(state);
  const dest = tmp('backup.cqbackup');
  s.backupTo(dest);
  s.close();
  const info = Store.inspectBackup(dest);
  assert.equal(info.ok, true);
  assert.equal(info.students, 16);
  const r = Store.open(dest);
  assert.equal(r.load().ledger.length, state.ledger.length);
  r.close();
});

test('random files are rejected as backups', () => {
  const f = tmp('junk.cqbackup');
  fs.writeFileSync(f, 'not a database');
  assert.equal(Store.inspectBackup(f).ok, false);
});
