// M3: subject-scoped assessments, details, archive/restore/delete-draft, per-subject XP and the projector read model.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const W = require('../db/workspace.js');
const E = require('../src/js/engine.js');

let rid = 0;
const req = () => 'm3-request-' + (++rid).toString().padStart(6, '0');
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cq-m3-')), 'classroom-quest.db');
const count = (ws, sql, ...a) => ws.db.prepare(sql).get(...a).n;

function setup() {
  const ws = W.open(tmp());
  const r = ws.api.setupWorkspace({ requestId: req(), teacherName: 'Teacher A', yearName: 'AY 2026–2027', gradeName: 'Grade 4',
    subjects: ['Math 4', 'English 4'], pupils: ['Ana Santos', 'Ben Cruz'] });
  const view = ws.api.getClassView({ classId: r.classId });
  const subj = Object.fromEntries(view.context.subjects.map((s) => [s.name, s.id]));
  const pid = Object.fromEntries(view.students.map((s) => [s.firstName, s.id]));
  return { ws, api: ws.api, yearId: r.yearId, classId: r.classId, subj, pid };
}
const quiz = (api, subjectId, title, max) => api.createAssessment({ requestId: req(), subjectId, title: title || 'Quiz', category: 'Quiz', kind: 'score', max: max || 20 }).id;
const xpOf = (api, classId, sid) => E.totals(api.getClassView({ classId }), sid).xp;

test('several subjects add up to one level; the breakdown shows where the XP came from', () => {
  const { api, classId, subj, pid } = setup();
  const m = quiz(api, subj['Math 4'], 'Math Q1');
  const e = quiz(api, subj['English 4'], 'English Q1');
  api.saveResults({ requestId: req(), assessmentId: m, results: { [pid.Ana]: { status: 'present', score: 20 } } });
  api.saveResults({ requestId: req(), assessmentId: e, results: { [pid.Ana]: { status: 'present', score: 10 } } });
  const v = api.getClassView({ classId });
  const rows = v.subjectXp[pid.Ana];
  const bySubject = Object.fromEntries(rows.map((r) => [r.name, r.xp]));
  assert.ok(bySubject['Math 4'] > 0 && bySubject['English 4'] > 0);
  assert.equal(rows.reduce((n, r) => n + r.xp, 0), E.totals(v, pid.Ana).xp, 'the breakdown adds up to the one year total');
  assert.equal(E.studentSummary(v, pid.Ana).level, E.levelInfo(E.totals(v, pid.Ana).xp).level, 'one level from the combined XP');
  assert.equal(v.subjectXp[pid.Ben], undefined, 'no rows for a pupil with no XP');
});

test('"Math 4" counts toward the Math subject badge (subject family ignores the grade number)', () => {
  assert.equal(E.subjectFamily('Math 4'), 'math');
  assert.equal(E.subjectFamily('  English 10 '), 'english');
  assert.equal(E.subjectFamily('Science'), 'science');
  assert.equal(E.subjectFamily('Words'), 'words');
  const { api, classId, subj, pid } = setup();
  for (let i = 0; i < 5; i++) {
    const a = quiz(api, subj['Math 4'], 'Math ' + i, 10);
    api.saveResults({ requestId: req(), assessmentId: a, results: { [pid.Ben]: { status: 'present', score: 6 } } });
  }
  assert.ok(api.getClassView({ classId }).achievements[pid.Ben].math_explorer, 'Math Explorer earned from five "Math 4" quizzes');
});

test('re-saving the same results grants nothing; a repeated request is replayed', () => {
  const { ws, api, classId, subj, pid } = setup();
  const a = quiz(api, subj['Math 4']);
  const results = { [pid.Ana]: { status: 'present', score: 15 } };
  const id = req();
  api.saveResults({ requestId: id, assessmentId: a, results });
  const n = count(ws, 'SELECT COUNT(*) AS n FROM ledger');
  assert.equal(api.saveResults({ requestId: id, assessmentId: a, results }).replayed, true);
  const again = api.saveResults({ requestId: req(), assessmentId: a, results });
  assert.equal(again.mode, 'resave');
  assert.equal(count(ws, 'SELECT COUNT(*) AS n FROM ledger'), n, 'no new ledger rows');
  assert.ok(xpOf(api, classId, pid.Ana) > 0);
});

test('archive and restore are idempotent, reverse and re-award exactly, and keep the results visible', () => {
  const { ws, api, classId, subj, pid } = setup();
  const a = quiz(api, subj['Math 4'], 'Fractions');
  api.saveResults({ requestId: req(), assessmentId: a, results: { [pid.Ana]: { status: 'present', score: 18 }, [pid.Ben]: { status: 'absent' } } });
  const before = xpOf(api, classId, pid.Ana);
  const rowsBefore = count(ws, 'SELECT COUNT(*) AS n FROM ledger');
  const firstArchive = req();
  api.archiveAssessment({ requestId: firstArchive, assessmentId: a });
  const afterArchive = count(ws, 'SELECT COUNT(*) AS n FROM ledger');
  assert.ok(afterArchive > rowsBefore, 'reversals appended, nothing deleted');
  assert.equal(ws.db.prepare('SELECT COALESCE(SUM(xp), 0) AS n FROM ledger WHERE assessment_id = ?').get(a).n, 0, 'its XP is fully reversed');
  assert.equal(ws.db.prepare('SELECT COALESCE(SUM(gold), 0) AS n FROM ledger WHERE assessment_id = ?').get(a).n, 0, 'and its gold');
  // Badges already earned stay earned (achievements are append-only).
  // Same request again, and a new request: no further rows.
  assert.equal(api.archiveAssessment({ requestId: firstArchive, assessmentId: a }).replayed, true);
  assert.equal(api.archiveAssessment({ requestId: req(), assessmentId: a }).noop, true);
  assert.equal(count(ws, 'SELECT COUNT(*) AS n FROM ledger'), afterArchive);
  // Visible to the teacher, with its results, but not in the grid list.
  const v = api.getClassView({ classId });
  assert.equal(v.assessments.some((x) => x.id === a), false);
  assert.deepEqual(v.archived.map((x) => [x.title, x.results[pid.Ana].score]), [['Fractions', 18]]);
  assert.throws(() => api.saveResults({ requestId: req(), assessmentId: a, results: {} }), /archived/);
  assert.throws(() => api.updateAssessment({ requestId: req(), assessmentId: a, title: 'X' }), /archived/);
  // Restore twice: awarded once.
  api.restoreAssessment({ requestId: req(), assessmentId: a });
  const afterRestore = count(ws, 'SELECT COUNT(*) AS n FROM ledger');
  assert.equal(api.restoreAssessment({ requestId: req(), assessmentId: a }).noop, true);
  assert.equal(count(ws, 'SELECT COUNT(*) AS n FROM ledger'), afterRestore);
  assert.equal(xpOf(api, classId, pid.Ana), before);
  assert.equal(api.getClassView({ classId }).archived.length, 0);
});

test('drafts can be deleted; saved assessments cannot', () => {
  const { ws, api, subj, pid } = setup();
  const d = quiz(api, subj['English 4'], 'Draft');
  api.deleteDraftAssessment({ requestId: req(), assessmentId: d });
  assert.equal(count(ws, 'SELECT COUNT(*) AS n FROM assessments WHERE id = ?', d), 0);
  const s = quiz(api, subj['English 4'], 'Saved');
  api.saveResults({ requestId: req(), assessmentId: s, results: { [pid.Ana]: { status: 'present', score: 5 } } });
  assert.throws(() => api.deleteDraftAssessment({ requestId: req(), assessmentId: s }), /Only drafts/);
});

test('updateAssessment: title always; category and date only before the first save; labels in history unchanged', () => {
  const { ws, api, subj, pid } = setup();
  const a = quiz(api, subj['Math 4'], 'Quiz 1');
  api.updateAssessment({ requestId: req(), assessmentId: a, title: 'Quiz 1 · Fractions', category: 'Long test', date: '2026-09-15' });
  let row = ws.db.prepare('SELECT * FROM assessments WHERE id = ?').get(a);
  assert.deepEqual([row.title, row.category, row.date], ['Quiz 1 · Fractions', 'Long test', '2026-09-15']);
  assert.throws(() => api.updateAssessment({ requestId: req(), assessmentId: a, date: '2026-02-31x' }), /valid date/);
  api.saveResults({ requestId: req(), assessmentId: a, results: { [pid.Ana]: { status: 'present', score: 12 } } });
  const labels = ws.db.prepare('SELECT label, detail FROM ledger ORDER BY seq').all();
  api.updateAssessment({ requestId: req(), assessmentId: a, title: 'Renamed' });
  assert.throws(() => api.updateAssessment({ requestId: req(), assessmentId: a, category: 'Quiz' }), /locked/);
  assert.throws(() => api.updateAssessment({ requestId: req(), assessmentId: a, date: '2026-10-01' }), /locked/);
  row = ws.db.prepare('SELECT * FROM assessments WHERE id = ?').get(a);
  assert.equal(row.title, 'Renamed');
  assert.deepEqual(ws.db.prepare('SELECT label, detail FROM ledger ORDER BY seq').all(), labels, 'past ledger rows are never rewritten');
  assert.equal(count(ws, "SELECT COUNT(*) AS n FROM audit_events WHERE action = 'assessment_renamed'"), 1);
});

test('the projector payload contains no score fields', () => {
  const { api, classId, subj, pid } = setup();
  for (let i = 0; i < 3; i++) {
    const a = quiz(api, subj['Math 4'], 'Quiz ' + i, 20);
    api.saveResults({ requestId: req(), assessmentId: a, results: { [pid.Ana]: { status: 'present', score: 19 + (i % 2) }, [pid.Ben]: { status: 'present', score: 7 } } });
  }
  const d = api.getDisplayData({ classId });
  const keys = new Set();
  (function walk(o) { if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { keys.add(k); walk(v); } })(d);
  for (const k of ['score', 'scores', 'max', 'pct', 'results', 'detail', 'ledger', 'entries', 'avg', 'raw']) assert.equal(keys.has(k), false, 'no "' + k + '" in the payload');
  const json = JSON.stringify(d);
  assert.doesNotMatch(json, /\d+\s*\/\s*20\b/, 'no raw score text');
  assert.doesNotMatch(json, /\d+%/, 'no percentages');
  assert.deepEqual(d.pupils.map((p) => p.firstName), [undefined, undefined], 'only display fields per pupil');
  assert.deepEqual(d.excellence, [pid.Ana], 'Hall of Excellence lists ids only');
  assert.ok(d.questXp > 0 && d.pupils.every((p) => p.level >= 1));
});

test('the projector and class quest only count the open class', () => {
  const { api, classId, yearId, subj, pid } = setup();
  const a = quiz(api, subj['Math 4']);
  api.saveResults({ requestId: req(), assessmentId: a, results: { [pid.Ana]: { status: 'present', score: 20 } } });
  const gradeId = api.getContext()[0].grades[0].id;
  const other = api.saveClass({ requestId: req(), gradeId, name: 'Galileo', firstClassName: 'Archimedes' }).id;
  const os2 = api.saveSubject({ requestId: req(), classId: other, name: 'Math 4' }).id;
  api.addPupils({ requestId: req(), classId: other, pupils: ['Dan Lim'] });
  const danId = api.getClassView({ classId: other }).students[0].id;
  const b = quiz(api, os2);
  api.saveResults({ requestId: req(), assessmentId: b, results: { [danId]: { status: 'present', score: 20 } } });
  const mine = api.getDisplayData({ classId });
  assert.deepEqual(mine.pupils.map((p) => p.id).sort(), [pid.Ana, pid.Ben].sort());
  const anaXp = xpOf(api, classId, pid.Ana);
  assert.equal(mine.questXp, anaXp, 'Dan in Galileo does not count toward Archimedes');
  assert.equal(api.getDisplayData({ classId: other }).questXp, xpOf(api, other, danId));
  assert.ok(yearId);
});

test('completed years refuse assessment writes', () => {
  const { ws, api, yearId, subj, pid } = setup();
  const a = quiz(api, subj['Math 4']);
  api.saveResults({ requestId: req(), assessmentId: a, results: { [pid.Ana]: { status: 'present', score: 10 } } });
  const d = quiz(api, subj['Math 4'], 'Draft');
  ws.db.prepare("UPDATE academic_years SET status = 'completed' WHERE id = ?").run(yearId);
  for (const fn of [
    () => quiz(api, subj['Math 4']),
    () => api.saveResults({ requestId: req(), assessmentId: a, results: {} }),
    () => api.updateAssessment({ requestId: req(), assessmentId: a, title: 'X' }),
    () => api.archiveAssessment({ requestId: req(), assessmentId: a }),
    () => api.restoreAssessment({ requestId: req(), assessmentId: a }),
    () => api.deleteDraftAssessment({ requestId: req(), assessmentId: d }),
  ]) assert.throws(fn, (e) => e.code === 'YEAR_COMPLETED');
  assert.ok(api.getDisplayData({}).pupils.length === 2, 'reading still works');
});
