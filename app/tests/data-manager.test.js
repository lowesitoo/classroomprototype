// Startup states, migration swap, backups, restore and recovery (electron/data-manager.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { createDataManager } = require('../electron/data-manager.js');
const W = require('../db/workspace.js');

const FIXTURE = path.join(__dirname, 'fixtures', 'v0.1.0-demo.cqbackup');
const hash = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
let rid = 0;
const req = () => 'dm-request-' + (++rid).toString().padStart(6, '0');

function manager(seedV1) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cq-dm-'));
  if (seedV1) fs.copyFileSync(FIXTURE, path.join(dir, 'classroom-quest.db'));
  const m = createDataManager({ dir });
  m.openLive();
  return m;
}
function ready() {
  const m = manager();
  m.workspace.api.setupWorkspace({ requestId: req(), teacherName: 'T', yearName: 'AY 2026–2027', gradeName: 'Grade 4', subjects: ['Math 4'], pupils: ['Ana Santos'] });
  m.openLive();
  return m;
}
function score(m, value) {
  const api = m.workspace.api;
  const v = api.getClassView();
  const a = api.createAssessment({ requestId: req(), subjectId: v.context.subjects[0].id, title: 'Q', category: 'Quiz', kind: 'score', max: 20 }).id;
  api.saveResults({ requestId: req(), assessmentId: a, results: { [v.students[0].id]: { status: 'present', score: value } } });
}
const totalXp = (m) => m.workspace.db.prepare('SELECT COALESCE(SUM(xp), 0) AS v FROM ledger').get().v;

test('fresh install → setup state with an empty workspace', () => {
  const m = manager();
  assert.equal(m.state, 'setup');
  assert.equal(m.workspace.isEmpty(), true);
  assert.equal(m.workspace.db.prepare('SELECT COUNT(*) AS n FROM pupils').get().n, 0);
});

test('a 0.1 database opens in migration state and is not touched', () => {
  const m = manager(true);
  const h = hash(m.paths.db);
  assert.equal(m.state, 'migration');
  assert.equal(m.workspace, null);
  assert.equal(m.migrationPreview().isDemo, true);
  assert.equal(hash(m.paths.db), h);
});

test('migrate: verified swap, original kept, pre-migration backup made', () => {
  const m = manager(true);
  const h = hash(m.paths.db);
  const p = m.migrationPreview();
  const r = m.migrationFinalize({ teacherName: p.teacherName, yearName: p.yearName, gradeName: p.gradeName, className: 'Sunflower Guild', subjects: p.subjects });
  assert.equal(r.ok, true, (r.report.problems || []).join('; '));
  assert.equal(m.state, 'ready');
  assert.equal(hash(r.kept), h, 'original 0.1 file kept byte-identical');
  assert.equal(hash(r.backup), h, 'backup of the original made first');
  assert.equal(W.readFormat(m.paths.db), 2);
  assert.equal(m.workspace.api.getClassView().classInfo.name, 'Grade 4 · Sunflower Guild');
  assert.equal(fs.existsSync(m.paths.staging), false);
});

test('a failed migration leaves the 0.1 file in place and stays in migration state', () => {
  const m = manager(true);
  const h = hash(m.paths.db);
  const p = m.migrationPreview();
  assert.throws(() => m.migrationFinalize({ teacherName: 'x', yearName: '', gradeName: p.gradeName, subjects: p.subjects }), /academic year/);
  assert.equal(m.state, 'migration');
  assert.equal(hash(m.paths.db), h);
  assert.equal(fs.existsSync(m.paths.staging), false);
});

test('start fresh: empty workspace, original kept and backed up', () => {
  const m = manager(true);
  const h = hash(m.paths.db);
  const r = m.migrationStartFresh();
  assert.equal(m.state, 'setup');
  assert.equal(hash(r.kept), h);
  assert.equal(m.workspace.db.prepare('SELECT COUNT(*) AS n FROM ledger').get().n, 0);
});

test('automatic backups: once a day, 14 kept, status recorded; failures are recorded', () => {
  const m = ready();
  fs.mkdirSync(m.paths.backups, { recursive: true });
  for (let d = 1; d <= 20; d++) fs.writeFileSync(path.join(m.paths.backups, `auto-2025-01-${String(d).padStart(2, '0')}.cqbackup`), 'old');
  assert.ok(m.autoBackupIfDue());
  assert.equal(m.autoBackupIfDue(), null);
  assert.equal(m.listBackups('auto-').length, 14);
  const s = m.backupStatus();
  assert.ok(s.automatic.lastAt);
  assert.equal(s.automatic.sameComputer, true);
  assert.equal(s.external, null, 'no external backup claimed');
  // Simulate a failure: the backups folder becomes unusable (a file is in its place).
  fs.rmSync(m.paths.backups, { recursive: true });
  fs.writeFileSync(m.paths.backups, 'not a folder');
  assert.throws(() => m.autoBackupIfDue());
  assert.equal(m.backupStatus().automatic.failures, 1);
});

test('external backup status distinguishes a confirmed file from an unreachable one', () => {
  const m = ready();
  const out = path.join(m.paths.dir, 'usb', 'class.cqbackup');
  m.exportTo(out);
  assert.equal(m.backupStatus().external.confirmed, true);
  fs.rmSync(path.dirname(out), { recursive: true });
  assert.equal(m.backupStatus().external.confirmed, false);
});

test('restore round trip; an older backup is flagged; restore replaces and never merges', () => {
  const m = ready();
  score(m, 10);
  const out = path.join(m.paths.dir, 'b.cqbackup');
  m.exportTo(out);
  const before = totalXp(m);
  score(m, 20);
  assert.ok(totalXp(m) > before);
  const p = m.previewRestore(out);
  assert.equal(p.ok, true);
  assert.equal(p.olderThanCurrent, true);
  assert.equal(p.teacher, 'T');
  const r = m.restoreFrom(out);
  assert.equal(r.ok, true);
  assert.equal(totalXp(m), before, 'exactly the backup, nothing merged');
  assert.ok(fs.existsSync(r.safety), 'safety copy of the replaced data');
  assert.equal(m.workspace.api.checkData().ok, true);
});

test('restoring a 0.1 backup leads to the migration review', () => {
  const m = ready();
  const r = m.restoreFrom(FIXTURE);
  assert.equal(r.ok, true);
  assert.equal(m.state, 'migration');
});

test('invalid, truncated and missing backups are refused; data unchanged', () => {
  const m = ready();
  score(m, 12);
  const before = totalXp(m);
  const junk = path.join(m.paths.dir, 'junk.cqbackup'); fs.writeFileSync(junk, 'nope');
  const good = path.join(m.paths.dir, 'good.cqbackup'); m.exportTo(good);
  const cut = path.join(m.paths.dir, 'cut.cqbackup'); fs.writeFileSync(cut, fs.readFileSync(good).subarray(0, 20000));
  for (const f of [junk, cut, path.join(m.paths.dir, 'missing.cqbackup')]) assert.equal(m.restoreFrom(f).ok, false, f);
  assert.equal(totalXp(m), before);
});

test('if a restored file cannot be opened, the previous data is put back', () => {
  const m = ready();
  score(m, 14);
  const before = totalXp(m);
  // A file that passes inspection but is from a newer app version fails to open.
  const newer = path.join(m.paths.dir, 'newer.cqbackup');
  m.exportTo(newer);
  const { DatabaseSync } = require('node:sqlite');
  const d = new DatabaseSync(newer); d.exec("UPDATE meta SET value = '2' WHERE key = 'schema_version'"); d.close();
  const orig = W.inspectFile;
  W.inspectFile = () => ({ ok: true, format: 2 });
  try {
    const mod = require('../db/workspace.js');
    const realOpen = mod.open;
    let calls = 0;
    mod.open = (f, o) => { if (calls++ === 0) throw new Error('simulated open failure'); return realOpen(f, o); };
    const r = m.restoreFrom(newer);
    mod.open = realOpen;
    assert.equal(r.ok, false);
    assert.match(r.error, /could not be opened/);
  } finally { W.inspectFile = orig; }
  assert.equal(totalXp(m), before);
});

test('startup recovery: unreadable file kept aside, latest daily backup restored', () => {
  const m = ready();
  score(m, 16);
  m.autoBackupIfDue();
  const good = totalXp(m);
  m.close();
  fs.writeFileSync(m.paths.db, 'corrupted bytes that are not sqlite');
  assert.throws(() => m.openLive());
  const r = m.recoverFromLatestAuto();
  assert.equal(r.ok, true);
  assert.ok(fs.existsSync(r.keptAs));
  assert.equal(totalXp(m), good);
});

test('the startup state follows the workspace: setup becomes ready once a workspace exists', () => {
  const m = manager();
  assert.equal(m.state, 'setup');
  m.workspace.api.setupWorkspace({ requestId: req(), teacherName: 'T', yearName: 'AY 2026–2027', gradeName: 'Grade 4', subjects: ['Math 4'], pupils: [] });
  assert.equal(m.state, 'ready', 'no restart needed after setup');
});
