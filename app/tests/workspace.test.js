// Format 2 data layer (db/workspace.js): the trusted main-process API.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const W = require('../db/workspace.js');
const E = require('../src/js/engine.js');

let rid = 0;
const req = () => 'test-request-' + (++rid).toString().padStart(6, '0');
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cq-ws-')), 'classroom-quest.db');

function setup(extra) {
  const ws = W.open(tmp());
  ws.api.setupWorkspace(Object.assign({ requestId: req(), teacherName: 'Teacher A', yearName: 'AY 2026–2027', gradeName: 'Grade 4',
    subjects: ['Math 4', 'English 4'], pupils: ['Ana Santos', 'Ben Cruz', 'Carla Reyes'] }, extra));
  const view = ws.api.getClassView();
  const subj = Object.fromEntries(view.context.subjects.map((s) => [s.name, s.id]));
  const pupil = Object.fromEntries(view.students.map((s) => [s.firstName, s.id]));
  return { ws, api: ws.api, view, subj, pupil };
}
const xp = (ws, pid, yearId) => ws.db.prepare('SELECT COALESCE(SUM(xp), 0) AS v FROM ledger WHERE pupil_id = ?' + (yearId ? ' AND year_id = ?' : '')).get(...[pid].concat(yearId ? [yearId] : [])).v;
const ledgerCount = (ws) => ws.db.prepare('SELECT COUNT(*) AS n FROM ledger').get().n;
function quiz(api, subjectId, max) { return api.createAssessment({ requestId: req(), subjectId, title: 'Quiz', category: 'Quiz', kind: 'score', max: max || 20 }).id; }

test('a fresh database is an empty workspace (no demo data)', () => {
  const ws = W.open(tmp());
  assert.equal(ws.isEmpty(), true);
  assert.deepEqual(ws.api.getStartupInfo(), { hasWorkspace: false, teacherName: null });
  for (const t of ['pupils', 'assessments', 'results', 'ledger', 'achievements', 'academic_years']) {
    assert.equal(ws.db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n, 0, t);
  }
  ws.close();
});

test('setup creates profile, year, grade, one unnamed class, subjects and pupils; replay is harmless', () => {
  const ws = W.open(tmp());
  const args = { requestId: req(), teacherName: 'Teacher A', yearName: 'AY 2026–2027', gradeName: 'Grade 4', subjects: ['Math 4'], pupils: ['Ana Santos'] };
  const first = ws.api.setupWorkspace(args);
  const again = ws.api.setupWorkspace(args);
  assert.equal(again.replayed, true);
  assert.equal(again.classId, first.classId);
  assert.equal(ws.db.prepare('SELECT COUNT(*) AS n FROM pupils').get().n, 1);
  assert.equal(ws.db.prepare('SELECT name FROM classes').get().name, null, 'no section name assigned automatically');
  assert.throws(() => ws.api.setupWorkspace(Object.assign({}, args, { requestId: req() })), /already set up/);
  ws.close();
});

test('saving results awards rewards in the main process; extra fields from the screens are ignored', () => {
  const { ws, api, subj, pupil } = setup();
  const a = quiz(api, subj['Math 4']);
  api.saveResults({ requestId: req(), assessmentId: a, results: { [pupil.Ana]: { status: 'present', score: 18, xp: 99999, gold: 99999 } } });
  assert.equal(xp(ws, pupil.Ana), 10 + Math.round(40 * 0.9) + 10, 'base 46 + First Steps 10');
  for (const m of ['addLedger', 'awardXp', 'setXp', 'saveLedger', 'save', 'savePatch']) assert.equal(ws.api[m], undefined, m);
  ws.close();
});

test('the same requestId twice applies once; re-saving the same scores posts nothing', () => {
  const { ws, api, subj, pupil } = setup();
  const a = quiz(api, subj['Math 4']);
  const args = { requestId: req(), assessmentId: a, results: { [pupil.Ana]: { status: 'present', score: 15 } } };
  api.saveResults(args);
  const n = ledgerCount(ws);
  assert.equal(api.saveResults(args).replayed, true);
  assert.equal(ledgerCount(ws), n);
  const r = api.saveResults(Object.assign({}, args, { requestId: req() }));
  assert.equal(r.mode, 'resave');
  assert.equal(ledgerCount(ws), n);
  ws.close();
});

test('a correction posts only the difference', () => {
  const { ws, api, subj, pupil } = setup();
  const a = quiz(api, subj['Math 4']);
  api.saveResults({ requestId: req(), assessmentId: a, results: { [pupil.Ana]: { status: 'present', score: 10 } } });
  const before = xp(ws, pupil.Ana);
  const r = api.saveResults({ requestId: req(), assessmentId: a, results: { [pupil.Ana]: { status: 'present', score: 20 } } });
  assert.equal(r.mode, 'correction');
  assert.equal(xp(ws, pupil.Ana) - before, 20 + 0); // 30 → 50 base; Flawless is badge-only
  assert.equal(ws.db.prepare("SELECT COUNT(*) AS n FROM result_events WHERE pupil_id = ?").get(pupil.Ana).n, 2);
  ws.close();
});

test('invalid saves are refused and leave nothing behind', () => {
  const { ws, api, subj, pupil } = setup();
  const a = quiz(api, subj['Math 4']);
  const n = ledgerCount(ws);
  assert.throws(() => api.saveResults({ requestId: req(), assessmentId: a, results: { [pupil.Ana]: { status: 'present', score: 21 } } }), /between 0 and 20/);
  assert.throws(() => api.saveResults({ requestId: req(), assessmentId: a, results: { [pupil.Ana]: { status: 'teleported', score: null } } }), /Unknown status/);
  assert.throws(() => api.saveResults({ requestId: req(), assessmentId: a, results: { stranger: { status: 'present', score: 5 } } }), /not enrolled/);
  assert.throws(() => api.saveResults({ assessmentId: a, results: {} }), /requestId/);
  assert.equal(ledgerCount(ws), n);
  assert.equal(ws.db.prepare('SELECT COUNT(*) AS n FROM results').get().n, 0);
  assert.equal(ws.db.prepare("SELECT status FROM assessments WHERE id = ?").get(a).status, 'draft');
  ws.close();
});

test('two subjects of the same teacher and year add up to one progression, with a per-subject breakdown', () => {
  const { ws, api, subj, pupil, view } = setup();
  const m = quiz(api, subj['Math 4']);
  const e = quiz(api, subj['English 4']);
  api.saveResults({ requestId: req(), assessmentId: m, results: { [pupil.Ana]: { status: 'present', score: 20 } } });
  api.saveResults({ requestId: req(), assessmentId: e, results: { [pupil.Ana]: { status: 'present', score: 10 } } });
  const bySubject = Object.fromEntries(ws.db.prepare('SELECT subject_id, SUM(xp) AS xp FROM ledger WHERE pupil_id = ? AND subject_id IS NOT NULL GROUP BY subject_id').all(pupil.Ana).map((r) => [r.subject_id, r.xp]));
  assert.equal(bySubject[subj['Math 4']], 50);
  assert.equal(bySubject[subj['English 4']], 30);
  const v = api.getClassView();
  assert.equal(E.totals(v, pupil.Ana).xp, 50 + 30 + 10, 'one total including the First Steps badge XP');
  assert.equal(v.context.yearId, view.context.yearId);
  ws.close();
});

test('archive reverses rewards once; restore re-awards once; repeats change nothing', () => {
  const { ws, api, subj, pupil } = setup();
  const a = quiz(api, subj['Math 4']);
  const b = quiz(api, subj['Math 4']);
  api.saveResults({ requestId: req(), assessmentId: a, results: { [pupil.Ana]: { status: 'present', score: 10 } } });
  api.saveResults({ requestId: req(), assessmentId: b, results: { [pupil.Ana]: { status: 'present', score: 16 } } });
  const full = xp(ws, pupil.Ana);
  api.archiveAssessment({ requestId: req(), assessmentId: b });
  const archived = xp(ws, pupil.Ana);
  assert.ok(archived < full);
  const n = ledgerCount(ws);
  assert.equal(api.archiveAssessment({ requestId: req(), assessmentId: b }).noop, true);
  assert.equal(ledgerCount(ws), n);
  api.restoreAssessment({ requestId: req(), assessmentId: b });
  assert.equal(xp(ws, pupil.Ana), full);
  const n2 = ledgerCount(ws);
  assert.equal(api.restoreAssessment({ requestId: req(), assessmentId: b }).noop, true);
  assert.equal(ledgerCount(ws), n2);
  assert.equal(ws.db.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE action IN ('assessment_archived', 'assessment_restored')").get().n, 2);
  assert.equal(ws.db.prepare('SELECT COUNT(*) AS n FROM results WHERE assessment_id = ?').get(b).n, 1, 'archived results stay available');
  ws.close();
});

test('only empty drafts can be deleted', () => {
  const { ws, api, subj, pupil } = setup();
  const empty = quiz(api, subj['Math 4']);
  api.deleteDraftAssessment({ requestId: req(), assessmentId: empty });
  assert.equal(ws.db.prepare('SELECT COUNT(*) AS n FROM assessments WHERE id = ?').get(empty).n, 0);
  const used = quiz(api, subj['Math 4']);
  api.saveResults({ requestId: req(), assessmentId: used, results: { [pupil.Ana]: { status: 'present', score: 12 } } });
  assert.throws(() => api.deleteDraftAssessment({ requestId: req(), assessmentId: used }), /Only drafts|Archive/);
  ws.close();
});

// Test helper: a second academic year with the same pupil (year creation UI arrives in M4).
function secondYear(ws, pupilId) {
  const db = ws.db;
  const y = W.uuidv7(), g = W.uuidv7(), c = W.uuidv7(), s = W.uuidv7(), t = new Date().toISOString();
  db.prepare("INSERT INTO academic_years (id, teacher_id, name, status, rules_version, created_at) VALUES (?, 1, 'AY 2027–2028', 'active', 1, ?)").run(y, t);
  db.prepare("INSERT INTO grades (id, year_id, name) VALUES (?, ?, 'Grade 5')").run(g, y);
  db.prepare('INSERT INTO classes (id, grade_id, name) VALUES (?, ?, NULL)').run(c, g);
  db.prepare("INSERT INTO subjects (id, class_id, name) VALUES (?, ?, 'Math 5')").run(s, c);
  db.prepare('INSERT INTO enrollments (id, year_id, class_id, pupil_id, created_at) VALUES (?, ?, ?, ?, ?)').run(W.uuidv7(), y, c, pupilId, t);
  return { yearId: y, classId: c, subjectId: s };
}

test('academic years are isolated; a new year starts at zero; completed years are read-only', () => {
  const { ws, api, subj, pupil, view } = setup();
  const y1 = view.context.yearId;
  const a1 = quiz(api, subj['Math 4']);
  api.saveResults({ requestId: req(), assessmentId: a1, results: { [pupil.Ana]: { status: 'present', score: 20 } } });
  const y2 = secondYear(ws, pupil.Ana);
  assert.equal(xp(ws, pupil.Ana, y2.yearId), 0, 'new year starts at 0 XP');
  assert.equal(ws.db.prepare('SELECT COUNT(*) AS n FROM achievements WHERE year_id = ?').get(y2.yearId).n, 0, 'no badges carry forward');
  const a2 = api.createAssessment({ requestId: req(), subjectId: y2.subjectId, title: 'Q', category: 'Quiz', kind: 'score', max: 10 }).id;
  api.saveResults({ requestId: req(), assessmentId: a2, results: { [pupil.Ana]: { status: 'present', score: 5 } } });
  const y2snapshot = JSON.stringify(ws.db.prepare('SELECT * FROM ledger WHERE year_id = ? ORDER BY seq').all(y2.yearId));
  // Correct year 1: year 2 must not change.
  api.saveResults({ requestId: req(), assessmentId: a1, results: { [pupil.Ana]: { status: 'present', score: 8 } } });
  assert.equal(JSON.stringify(ws.db.prepare('SELECT * FROM ledger WHERE year_id = ? ORDER BY seq').all(y2.yearId)), y2snapshot);
  // Completed year refuses changes.
  ws.db.prepare("UPDATE academic_years SET status = 'completed' WHERE id = ?").run(y1);
  assert.throws(() => api.saveResults({ requestId: req(), assessmentId: a1, results: { [pupil.Ana]: { status: 'present', score: 9 } } }), (e) => e.code === 'YEAR_COMPLETED');
  assert.throws(() => api.createAssessment({ requestId: req(), subjectId: subj['Math 4'], title: 'X', category: 'Quiz', kind: 'score', max: 10 }), (e) => e.code === 'YEAR_COMPLETED');
  ws.close();
});

test('class move (D11): earlier results stay correctable, no new results in the old class, progression unchanged', () => {
  const { ws, api, subj, pupil, view } = setup();
  const a = quiz(api, subj['Math 4']);
  api.saveResults({ requestId: req(), assessmentId: a, results: { [pupil.Ana]: { status: 'present', score: 10 }, [pupil.Ben]: { status: 'present', score: 10 } } });
  const db = ws.db;
  db.prepare("UPDATE classes SET name = 'Archimedes' WHERE id = ?").run(view.context.classId);
  const other = W.uuidv7();
  db.prepare("INSERT INTO classes (id, grade_id, name) VALUES (?, (SELECT grade_id FROM classes WHERE id = ?), 'Galileo')").run(other, view.context.classId);
  const before = xp(ws, pupil.Ana);
  db.prepare('UPDATE enrollments SET class_id = ? WHERE pupil_id = ?').run(other, pupil.Ana);
  assert.equal(xp(ws, pupil.Ana), before, 'moving posts no reward rows');
  // Grid of the old class no longer lists Ana; saving it without her keeps her result.
  api.saveResults({ requestId: req(), assessmentId: a, results: { [pupil.Ben]: { status: 'present', score: 12 } } });
  assert.equal(db.prepare('SELECT score FROM results WHERE assessment_id = ? AND pupil_id = ?').get(a, pupil.Ana).score, 10);
  // Her existing result can still be corrected…
  api.saveResults({ requestId: req(), assessmentId: a, results: { [pupil.Ana]: { status: 'present', score: 14 }, [pupil.Ben]: { status: 'present', score: 12 } } });
  assert.equal(db.prepare('SELECT score FROM results WHERE assessment_id = ? AND pupil_id = ?').get(a, pupil.Ana).score, 14);
  // …but she can't get a new result in the old class.
  const b = quiz(api, subj['Math 4']);
  assert.throws(() => api.saveResults({ requestId: req(), assessmentId: b, results: { [pupil.Ana]: { status: 'present', score: 5 } } }), /roster/);
  ws.close();
});

test('blank class name only while a grade has one class; cross-year enrollment refused', () => {
  const { ws, view, pupil } = setup();
  const db = ws.db;
  assert.throws(() => db.prepare("INSERT INTO classes (id, grade_id, name) VALUES ('x', (SELECT grade_id FROM classes WHERE id = ?), 'Galileo')").run(view.context.classId), /needs a name/);
  db.prepare("UPDATE classes SET name = 'Archimedes' WHERE id = ?").run(view.context.classId);
  db.prepare("INSERT INTO classes (id, grade_id, name) VALUES ('x', (SELECT grade_id FROM classes WHERE id = ?), 'Galileo')").run(view.context.classId);
  assert.throws(() => db.prepare("UPDATE classes SET name = NULL WHERE id = 'x'").run(), /needs a name/);
  const y2 = secondYear(ws, pupil.Ben);
  assert.throws(() => db.prepare('UPDATE enrollments SET class_id = ? WHERE pupil_id = ? AND year_id = ?').run(y2.classId, pupil.Ana, view.context.yearId), /another academic year/);
  ws.close();
});

test('ledger, achievements and history tables cannot be edited or deleted', () => {
  const { ws, api, subj, pupil } = setup();
  api.saveResults({ requestId: req(), assessmentId: quiz(api, subj['Math 4']), results: { [pupil.Ana]: { status: 'present', score: 12 } } });
  for (const sql of ['UPDATE ledger SET xp = 0', 'DELETE FROM ledger', 'DELETE FROM achievements', 'UPDATE result_events SET new_score = 1', 'DELETE FROM audit_events']) {
    assert.throws(() => ws.db.exec(sql), /append-only|permanent/, sql);
  }
  ws.close();
});

test('Check data passes on clean data and reports (never fixes) a planted mismatch', () => {
  const { ws, api, subj, pupil, view } = setup();
  const a = quiz(api, subj['Math 4']);
  api.saveResults({ requestId: req(), assessmentId: a, results: { [pupil.Ana]: { status: 'present', score: 12 } } });
  assert.equal(api.checkData().ok, true);
  const before = ledgerCount(ws);
  ws.db.prepare(`INSERT INTO ledger (id, seq, year_id, subject_id, key, batch, kind, pupil_id, assessment_id, xp, gold, label, detail, origin, at)
    VALUES ('planted', 9999, ?, ?, ?, 'x', 'award', ?, ?, 7, 0, 'x', 'x', 'engine', '2026-01-01')`).run(view.context.yearId, subj['Math 4'], `res:${a}:${pupil.Ana}:base`, pupil.Ana, a);
  const r = api.checkData();
  assert.equal(r.ok, false);
  assert.match(r.issues.join(' '), /differ from the scores/);
  assert.equal(ledgerCount(ws), before + 1, 'nothing corrected automatically');
  ws.close();
});

test('newer and foreign database files are refused', () => {
  const f = tmp();
  W.open(f).close();
  const { DatabaseSync } = require('node:sqlite');
  const d = new DatabaseSync(f); d.exec("UPDATE meta SET value = '9' WHERE key = 'schema_version'"); d.close();
  assert.throws(() => W.open(f), (e) => e.code === 'NEWER_SCHEMA');
  const g = tmp();
  const x = new DatabaseSync(g); x.exec('CREATE TABLE other (a)'); x.close();
  assert.throws(() => W.open(g), (e) => e.code === 'NOT_CQ');
});
