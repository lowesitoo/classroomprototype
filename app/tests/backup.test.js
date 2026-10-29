// Backup, restore and recovery (electron/backup.js) on isolated temp folders.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createDataManager } = require('../electron/backup.js');
const E = require('../src/js/engine.js');
const D = require('./fixtures/demo-data.js');

function fresh(opts) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cq-bak-'));
  const m = createDataManager(Object.assign({ dir }, opts));
  m.openLive();
  return m;
}
function seeded(opts) {
  const m = fresh(opts);
  m.store.save(D.buildSeedState());
  return m;
}
const xp = (m, sid) => E.totals(m.store.load(), sid).xp;

test('automatic backup: one per day, skipped for an empty database, pruned to 14', () => {
  const empty = fresh();
  assert.equal(empty.autoBackupIfDue(), null);
  const m = seeded();
  fs.mkdirSync(m.paths.backups, { recursive: true });
  for (let d = 1; d <= 20; d++) fs.writeFileSync(path.join(m.paths.backups, `auto-2025-01-${String(d).padStart(2, '0')}.cqbackup`), 'old');
  assert.ok(m.autoBackupIfDue());
  assert.equal(m.autoBackupIfDue(), null, 'second call the same day does nothing');
  const autos = m.listBackups('auto-');
  assert.equal(autos.length, 14);
  assert.ok(autos[0].name.startsWith('auto-' + new Date().toISOString().slice(0, 10)), 'newest kept');
});

test('export → change data → restore brings the exported data back', () => {
  const m = seeded();
  const out = path.join(m.paths.dir, 'export.cqbackup');
  m.exportTo(out);
  assert.ok(m.info().lastExportAt);
  const original = xp(m, 's01');
  const st = m.store.load();
  st.results.mq4 = st.demoScores.mq4;
  st.assessments.find((a) => a.id === 'mq4').finalized = true;
  E.reconcile(st, { assessmentId: 'mq4' });
  m.store.save(st);
  assert.notEqual(xp(m, 's01'), original);

  const r = m.restoreFrom(out);
  assert.equal(r.ok, true);
  assert.equal(xp(m, 's01'), original);
  assert.ok(r.safety && fs.existsSync(r.safety), 'safety copy of the replaced data exists');
  assert.ok(!fs.existsSync(m.paths.db + '.previous') && !fs.existsSync(m.paths.db + '.restore-tmp'), 'no temp files left');

  // …and the safety copy itself restores the changed data (restore is undoable).
  assert.equal(m.restoreFrom(r.safety).ok, true);
  assert.notEqual(xp(m, 's01'), original);
});

test('a v0.1.0 backup file restores into the current app', () => {
  const m = seeded();
  const r = m.restoreFrom(path.join(__dirname, 'fixtures', 'v0.1.0-demo.cqbackup'));
  assert.equal(r.ok, true);
  assert.equal(xp(m, 's16'), 726);
});

test('invalid and damaged backup files are rejected; live data is untouched', () => {
  const m = seeded();
  const before = xp(m, 's01');
  const junk = path.join(m.paths.dir, 'junk.cqbackup');
  fs.writeFileSync(junk, 'definitely not a database');
  assert.equal(m.restoreFrom(junk).ok, false);

  const good = path.join(m.paths.dir, 'good.cqbackup');
  m.exportTo(good);
  const truncated = path.join(m.paths.dir, 'truncated.cqbackup');
  fs.writeFileSync(truncated, fs.readFileSync(good).subarray(0, 20000));
  assert.equal(m.restoreFrom(truncated).ok, false);

  assert.equal(m.restoreFrom(path.join(m.paths.dir, 'missing.cqbackup')).ok, false);
  assert.equal(xp(m, 's01'), before);
});

test('if a restored file cannot be opened, the previous data is put back', () => {
  let allowMigration = true;
  const migrations = [{ version: 2, name: 'conditional', up: (db) => { if (!allowMigration) throw new Error('simulated failure'); db.exec('CREATE TABLE IF NOT EXISTS v2_marker (x)'); } }];
  const m = fresh({ migrations });
  m.store.save(D.buildSeedState()); // live is at format 2
  const before = xp(m, 's01');
  allowMigration = false; // restoring a format-1 backup now needs a migration that fails
  const r = m.restoreFrom(path.join(__dirname, 'fixtures', 'v0.1.0-demo.cqbackup'));
  assert.equal(r.ok, false);
  assert.match(r.error, /could not be opened/);
  assert.equal(xp(m, 's01'), before, 'previous live data still in place and open');
});

test('startup recovery: an unreadable database is kept aside and the latest daily backup restored', () => {
  const m = seeded();
  m.autoBackupIfDue();
  const good = xp(m, 's01');
  m.close();
  fs.writeFileSync(m.paths.db, 'corrupted bytes');
  assert.throws(() => m.openLive());
  const r = m.recoverFromLatestAuto();
  assert.equal(r.ok, true);
  assert.ok(fs.existsSync(r.keptAs), 'unreadable file kept, not deleted');
  assert.equal(xp(m, 's01'), good);
});

test('reset makes a safety copy, then an empty database', () => {
  const m = seeded();
  const { safety } = m.resetToEmpty();
  assert.ok(fs.existsSync(safety));
  assert.equal(m.store.isEmpty(), true);
});
