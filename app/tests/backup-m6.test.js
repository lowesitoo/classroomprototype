// M6: backup and restore extensions (§9): clean-install restore, Check data after restore, failure tracking.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createDataManager } = require('../electron/data-manager.js');
const E = require('../src/js/engine.js');

let rid = 0;
const req = () => 'm6-request-' + (++rid).toString().padStart(6, '0');
const freshDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cq-m6-'));
const TABLES = ['teacher_profile', 'academic_years', 'grades', 'classes', 'subjects', 'pupils', 'enrollments', 'assessments', 'results',
  'result_events', 'ledger', 'achievements', 'progression', 'save_reports', 'year_events', 'audit_events', 'kv'];
const counts = (m) => Object.fromEntries(TABLES.map((t) => [t, m.workspace.db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n]));
const totals = (m) => m.workspace.db.prepare('SELECT year_id, pupil_id, SUM(xp) AS xp, SUM(gold) AS gold FROM ledger GROUP BY 1, 2 ORDER BY 1, 2').all();

/** Two years, two sections, scores, an archived assessment, a completed year, carry-over. */
function richWorkspace() {
  const m = createDataManager({ dir: freshDir() });
  m.openLive();
  const api = m.workspace.api;
  const s = api.setupWorkspace({ requestId: req(), teacherName: 'Teacher A', yearName: 'AY 2026–2027', gradeName: 'Grade 4', className: 'Archimedes',
    subjects: ['Math 4', 'English 4'], pupils: ['Ana Santos', 'Ben Cruz', 'Carla Reyes'] });
  const gradeId = api.getContext()[0].grades[0].id;
  const galileo = api.saveClass({ requestId: req(), gradeId, name: 'Galileo' }).id;
  api.saveSubject({ requestId: req(), classId: galileo, name: 'Math 4' });
  api.importPupils({ requestId: req(), classId: galileo, text: 'Dan,Lim\nEva,Tan\n' });
  const v = api.getClassView({ classId: s.classId });
  for (const [i, subj] of v.context.subjects.entries()) {
    const a = api.createAssessment({ requestId: req(), subjectId: subj.id, title: 'Quiz ' + i, category: 'Quiz', kind: 'score', max: 20 }).id;
    api.saveResults({ requestId: req(), assessmentId: a, results: Object.fromEntries(v.students.map((p, k) => [p.id, { status: 'present', score: 12 + k * 3 }])) });
    if (i === 1) api.archiveAssessment({ requestId: req(), assessmentId: a });
  }
  api.completeYear({ requestId: req(), yearId: s.yearId, confirmName: 'AY 2026–2027' });
  const ov = api.getYearOverview({ yearId: s.yearId });
  api.startYear({ requestId: req(), name: 'AY 2027–2028', grades: [{ name: 'Grade 5', classes: [{ key: 'a', name: '', subjects: ['Math 5'] }] }],
    carryOver: { fromYearId: s.yearId, pupils: ov.pupils.slice(0, 3).map((p) => ({ pupilId: p.id, toKey: 'a' })) } });
  return m;
}

test('a backup restored on a clean install reproduces the whole hierarchy with identical counts and totals', () => {
  const src = richWorkspace();
  const before = { counts: counts(src), totals: totals(src), context: src.workspace.api.getContext() };
  const file = path.join(freshDir(), 'usb.cqbackup');
  src.exportTo(file);

  const clean = createDataManager({ dir: freshDir() });
  clean.openLive();
  assert.equal(clean.state, 'setup', 'a clean install starts empty');
  const res = clean.restoreFrom(file);
  assert.equal(res.ok, true, res.error);
  assert.equal(clean.state, 'ready');
  assert.equal(res.check.ok, true, 'Check data ran after the restore and found nothing: ' + JSON.stringify(res.check.issues));
  const after = counts(clean);
  // The backup holds the same audit rows (exportTo audits the export after writing the file); the restore adds
  // its own record, and Check data records its result.
  const added = clean.workspace.db.prepare('SELECT action FROM audit_events ORDER BY rowid').all().slice(before.counts.audit_events).map((r) => r.action).sort();
  assert.deepEqual(added, ['backup_restored', 'data_check'].sort(), 'the restore and the check are audited');
  after.audit_events -= added.length;
  assert.deepEqual(after, before.counts, 'every table has the same number of rows');
  assert.deepEqual(totals(clean), before.totals, 'per-pupil XP and gold per year are identical');
  assert.deepEqual(clean.workspace.api.getContext(), before.context, 'years → grades → sections → subjects identical');
  // The restored workspace is fully usable: the completed year is still read-only, the active one accepts scores.
  const y = clean.workspace.api.getContext();
  assert.deepEqual(y.map((x) => x.status), ['completed', 'active']);
  const v2 = clean.workspace.api.getClassView({ classId: y[1].grades[0].classes[0].id });
  assert.ok(v2.students.every((p) => E.totals(v2, p.id).xp === 0), 'year 2 still starts at 0 XP');
});

test('a restore whose data fails Check data reports it (the restore itself still succeeds)', () => {
  const src = richWorkspace();
  const file = path.join(freshDir(), 'broken.cqbackup');
  src.exportTo(file);
  // Damage a copy behind the app's back: a ledger row now points at a pupil who isn't enrolled that year.
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(file);
  db.exec('DROP TRIGGER IF EXISTS ledger_subject_year');
  const row = db.prepare('SELECT year_id FROM ledger LIMIT 1').get();
  db.prepare("INSERT INTO ledger (id, seq, year_id, subject_id, key, batch, kind, pupil_id, assessment_id, xp, gold, label, detail, request_id, origin, at) VALUES ('x-1', 999999, ?, NULL, 'res:x:ghost:base', 'b', 'award', 'ghost-pupil', NULL, 50, 5, 'L', 'D', NULL, 'engine', '2026-01-01T00:00:00Z')").run(row.year_id);
  db.close();
  const clean = createDataManager({ dir: freshDir() });
  clean.openLive();
  const res = clean.restoreFrom(file);
  assert.equal(res.ok, true);
  assert.equal(res.check.ok, false, 'the problem is reported');
  assert.ok(res.check.issues.length >= 1);
});

test('two automatic backup failures in a row are reported; a success resets the count', () => {
  const m = richWorkspace();
  const status = () => m.backupStatus().automatic;
  // Make the backups folder unusable (a file where the folder should be).
  fs.rmSync(m.paths.backups, { recursive: true, force: true });
  fs.writeFileSync(m.paths.backups, 'not a folder');
  for (let i = 0; i < 2; i++) assert.throws(() => m.autoBackupIfDue());
  assert.equal(status().failures, 2);
  assert.ok(status().lastError);
  fs.rmSync(m.paths.backups, { force: true });
  fs.mkdirSync(m.paths.backups);
  assert.ok(m.autoBackupIfDue(), 'backs up again once the folder works');
  assert.equal(status().failures, 0);
  assert.equal(status().kept, 14);
  assert.equal(status().sameComputer, true, 'automatic backups are labelled as this computer only');
});
