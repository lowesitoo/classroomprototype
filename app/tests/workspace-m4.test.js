// M4: complete / reopen academic years, the new-year wizard (carry-over or fresh) and history.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const W = require('../db/workspace.js');
const E = require('../src/js/engine.js');

let rid = 0;
const req = () => 'm4-request-' + (++rid).toString().padStart(6, '0');
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cq-m4-')), 'classroom-quest.db');
const count = (ws, sql, ...a) => ws.db.prepare(sql).get(...a).n;
const YEAR1 = 'AY 2026–2027';

/** Year 1 with two sections, scores, rewards and badges. */
function setup() {
  const ws = W.open(tmp());
  const api = ws.api;
  const r = api.setupWorkspace({ requestId: req(), teacherName: 'Teacher A', yearName: YEAR1, gradeName: 'Grade 4', className: 'Archimedes',
    subjects: ['Math 4', 'English 4'], pupils: ['Ana Santos', 'Ben Cruz', 'Carla Reyes'] });
  const gradeId = api.getContext()[0].grades[0].id;
  const galileo = api.saveClass({ requestId: req(), gradeId, name: 'Galileo' }).id;
  api.saveSubject({ requestId: req(), classId: galileo, name: 'Math 4' });
  api.addPupils({ requestId: req(), classId: galileo, pupils: ['Dan Lim', 'Eva Tan'] });
  const v = api.getClassView({ classId: r.classId });
  const pid = Object.fromEntries(v.students.map((s) => [s.firstName, s.id]));
  for (const s of api.getClassView({ classId: galileo }).students) pid[s.firstName] = s.id;
  const math = v.context.subjects.find((s) => s.name === 'Math 4').id;
  const a = api.createAssessment({ requestId: req(), subjectId: math, title: 'Quiz 1', category: 'Quiz', kind: 'score', max: 20 }).id;
  api.saveResults({ requestId: req(), assessmentId: a, results: { [pid.Ana]: { status: 'present', score: 18 }, [pid.Ben]: { status: 'present', score: 12 } } });
  return { ws, api, yearId: r.yearId, archimedes: r.classId, galileo, pid, math, quiz: a };
}

/** Wizard payload: copy year 1's structure renamed to Grade 5, carry everyone over. */
function wizard(api, yearId, opts) {
  const ov = api.getYearOverview({ yearId });
  const grades = ov.grades.map((g) => ({ name: g.name.replace('4', '5'),
    classes: g.classes.map((c) => ({ key: 'k-' + c.id, name: c.name, subjects: c.subjects.map((s) => s.name.replace('4', '5')) })) }));
  const pupils = ov.pupils.filter((p) => !p.left).map((p) => ({ pupilId: p.id, toKey: 'k-' + p.classId }));
  return Object.assign({ requestId: req(), name: 'AY 2027–2028', startsOn: '2027-06-01', endsOn: '2028-04-30', grades,
    carryOver: { fromYearId: yearId, pupils } }, opts || {});
}

test('completing a year needs the typed name, lists drafts, and makes the year read-only', () => {
  const { ws, api, yearId, math, quiz, pid } = setup();
  const draft = api.createAssessment({ requestId: req(), subjectId: math, title: 'Unfinished', category: 'Quiz', kind: 'score', max: 10 }).id;
  const s = api.getYearSummary({ yearId });
  assert.deepEqual(s.drafts.map((d) => [d.title, d.className]), [['Unfinished', 'Grade 4 · Archimedes']]);
  assert.equal(s.counts.pupils, 5);
  assert.equal(s.counts.assessments, 1);
  assert.throws(() => api.completeYear({ requestId: req(), yearId, confirmName: 'AY 2026-2027' }), /exactly/, 'a near-miss name is refused');
  assert.throws(() => api.completeYear({ requestId: req(), yearId, confirmName: YEAR1 }), /no saved results yet/);
  assert.equal(api.getYearSummary({ yearId }).year.status, 'active', 'refusals change nothing');
  const ledger = count(ws, 'SELECT COUNT(*) AS n FROM ledger');
  api.completeYear({ requestId: req(), yearId, confirmName: ` ${YEAR1} `, discardDrafts: true });
  assert.equal(count(ws, 'SELECT COUNT(*) AS n FROM assessments WHERE id = ?', draft), 0, 'the draft was discarded');
  assert.equal(count(ws, 'SELECT COUNT(*) AS n FROM ledger'), ledger, 'everything else is kept');
  assert.equal(api.getYearSummary({ yearId }).year.status, 'completed');
  for (const fn of [
    () => api.saveResults({ requestId: req(), assessmentId: quiz, results: {} }),
    () => api.createAssessment({ requestId: req(), subjectId: math, title: 'X', category: 'Quiz', kind: 'score', max: 10 }),
    () => api.archiveAssessment({ requestId: req(), assessmentId: quiz }),
    () => api.saveDraft({ assessmentId: quiz, draft: { rows: {} } }),
    () => api.saveSubject({ requestId: req(), subjectId: math, name: 'Maths' }),
    () => api.addPupils({ requestId: req(), classId: api.getContext()[0].grades[0].classes[0].id, pupils: ['Zed'] }),
    () => api.leaveClass({ requestId: req(), yearId, pupilId: pid.Ana }),
    () => api.renameYear({ requestId: req(), yearId, name: 'Other' }),
  ]) assert.throws(fn, (e) => e.code === 'YEAR_COMPLETED');
  // Identity edits are still allowed (pupils belong to every year) and audited.
  api.savePupil({ requestId: req(), pupil: { id: pid.Ana, displayName: 'Ana S.' } });
  assert.equal(count(ws, "SELECT COUNT(*) AS n FROM audit_events WHERE action = 'pupil_edited'"), 1);
  assert.ok(api.getClassView({}).students.length > 0, 'still viewable');
  assert.equal(count(ws, "SELECT COUNT(*) AS n FROM year_events WHERE action = 'complete'"), 1);
});

test('reopening is logged with a reason; earlier events are kept; it can be completed again', () => {
  const { ws, api, yearId } = setup();
  api.completeYear({ requestId: req(), yearId, confirmName: YEAR1 });
  api.reopenYear({ requestId: req(), yearId, reason: 'Late make-up quiz' });
  assert.equal(api.reopenYear({ requestId: req(), yearId }).noop, true);
  const s = api.getYearSummary({ yearId });
  assert.equal(s.year.status, 'active');
  assert.equal(s.year.reopened, true);
  assert.deepEqual(s.events.map((e) => [e.action, e.reason]), [['complete', null], ['reopen', 'Late make-up quiz']]);
  api.completeYear({ requestId: req(), yearId, confirmName: YEAR1 });
  assert.equal(count(ws, 'SELECT COUNT(*) AS n FROM year_events'), 3);
  assert.throws(() => ws.db.prepare('DELETE FROM year_events').run(), /append-only/);
});

test('new-year wizard: carries identities and enrollments only; everyone starts at L1, 0 XP, 0 gold, no badges', () => {
  const { ws, api, yearId, pid } = setup();
  assert.ok(Object.keys(api.getClassView({}).achievements[pid.Ana] || {}).length > 0, 'year 1 has badges');
  api.leaveClass({ requestId: req(), yearId, pupilId: pid.Eva }); // left mid-year: not offered for carry-over
  const before = { ledger: count(ws, 'SELECT COUNT(*) AS n FROM ledger'), ach: count(ws, 'SELECT COUNT(*) AS n FROM achievements'), pupils: count(ws, 'SELECT COUNT(*) AS n FROM pupils') };
  const args = wizard(api, yearId);
  const r = api.startYear(args);
  assert.equal(r.pupils, 4);
  assert.equal(count(ws, 'SELECT COUNT(*) AS n FROM pupils'), before.pupils, 'same pupil identities, no copies');
  assert.equal(count(ws, 'SELECT COUNT(*) AS n FROM ledger'), before.ledger, 'no reward rows copied');
  assert.equal(count(ws, 'SELECT COUNT(*) AS n FROM achievements'), before.ach, 'no badges copied');
  assert.equal(count(ws, 'SELECT COUNT(*) AS n FROM assessments a JOIN subjects s ON s.id = a.subject_id JOIN classes c ON c.id = s.class_id JOIN grades g ON g.id = c.grade_id WHERE g.year_id = ?', r.id), 0);
  const ctx = api.getContext().find((y) => y.id === r.id);
  assert.deepEqual(ctx.grades.map((g) => [g.name, g.classes.map((c) => [c.name, c.subjects.map((s) => s.name)])]),
    [['Grade 5', [['Archimedes', ['Math 5', 'English 5']], ['Galileo', ['Math 5']]]]]);
  const v = api.getClassView({ classId: r.classId });
  assert.equal(v.context.yearId, r.id);
  assert.deepEqual(v.students.map((s) => s.firstName).sort(), ['Ana', 'Ben', 'Carla']);
  for (const s of v.students) {
    const sum = E.studentSummary(v, s.id);
    assert.deepEqual([sum.level, sum.xp, sum.gold], [1, 0, 0]);
    assert.equal(v.achievements[s.id], undefined);
  }
  const y = ws.db.prepare('SELECT * FROM academic_years WHERE id = ?').get(r.id);
  assert.deepEqual([y.starts_on, y.ends_on, y.status], ['2027-06-01', '2028-04-30', 'active']);
  assert.equal(count(ws, "SELECT COUNT(*) AS n FROM audit_events WHERE action = 'pupils_carried_over'"), 1);
  // Repeating the same request (double click) does nothing more.
  assert.equal(api.startYear(args).replayed, true);
  assert.equal(count(ws, 'SELECT COUNT(*) AS n FROM academic_years'), 2);
});

test('new-year wizard: invalid input changes nothing (one transaction)', () => {
  const { ws, api, yearId, pid } = setup();
  const snapshot = () => ['academic_years', 'grades', 'classes', 'subjects', 'enrollments', 'audit_events'].map((t) => count(ws, `SELECT COUNT(*) AS n FROM ${t}`));
  const before = snapshot();
  const bad = [
    wizard(api, yearId, { name: YEAR1 }),
    wizard(api, yearId, { endsOn: '2027-01-01' }),
    (() => { const a = wizard(api, yearId); a.grades[0].classes[1].name = ''; return a; })(),
    (() => { const a = wizard(api, yearId); a.carryOver.pupils.push({ pupilId: pid.Ana, toKey: a.carryOver.pupils[0].toKey }); return a; })(),
    (() => { const a = wizard(api, yearId); a.carryOver.pupils[0].toKey = 'nope'; return a; })(),
    (() => { const a = wizard(api, yearId); a.carryOver.pupils.push({ pupilId: 'not-a-pupil', toKey: a.carryOver.pupils[0].toKey }); return a; })(),
  ];
  for (const args of bad) assert.throws(() => api.startYear(args));
  assert.deepEqual(snapshot(), before);
});

test('new-year wizard: start fresh (structure only, or nothing at all)', () => {
  const { api, yearId } = setup();
  const r = api.startYear(wizard(api, yearId, { carryOver: null }));
  assert.equal(r.pupils, 0);
  assert.equal(api.getClassView({ classId: r.classId }).students.length, 0);
  const empty = api.startYear({ requestId: req(), name: 'AY 2028–2029', grades: [] });
  assert.equal(empty.classId, null);
  assert.deepEqual(api.getContext().find((y) => y.id === empty.id).grades, []);
});

test('reopening and correcting year 1 leaves year 2 byte-identical', () => {
  const { ws, api, yearId, archimedes, quiz, pid } = setup();
  api.completeYear({ requestId: req(), yearId, confirmName: YEAR1 });
  const y2 = api.startYear(wizard(api, yearId));
  const y2Math = api.getClassView({ classId: y2.classId }).context.subjects[0].id;
  const a2 = api.createAssessment({ requestId: req(), subjectId: y2Math, title: 'Y2 Quiz', category: 'Quiz', kind: 'score', max: 20 }).id;
  api.saveResults({ requestId: req(), assessmentId: a2, results: { [pid.Ana]: { status: 'present', score: 20 }, [pid.Ben]: { status: 'present', score: 5 } } });
  const dumpYear2 = () => JSON.stringify(['ledger', 'achievements', 'progression', 'save_reports'].map((t) => ws.db.prepare(`SELECT * FROM ${t} WHERE year_id = ? ORDER BY 1, 2`).all(y2.id)))
    + JSON.stringify(api.getClassView({ classId: y2.classId }));
  const before = dumpYear2();
  api.reopenYear({ requestId: req(), yearId, reason: 'Correction' });
  api.selectClass({ classId: archimedes });
  api.saveResults({ requestId: req(), assessmentId: quiz, results: { [pid.Ana]: { status: 'present', score: 20 }, [pid.Ben]: { status: 'present', score: 19 } } });
  assert.equal(count(ws, "SELECT COUNT(*) AS n FROM audit_events WHERE action = 'edit_in_reopened_year'"), 1);
  api.selectClass({ classId: y2.classId });
  assert.equal(dumpYear2(), before, 'year 2 unchanged');
});

test('history lists year events, carry-over and score saves, newest first', () => {
  const { api, yearId } = setup();
  api.completeYear({ requestId: req(), yearId, confirmName: YEAR1 });
  api.reopenYear({ requestId: req(), yearId, reason: 'Fix' });
  api.startYear(wizard(api, yearId));
  const h = api.getHistory({});
  const actions = h.map((x) => x.action);
  for (const a of ['workspace_setup', 'scores_saved', 'year_completed', 'year_reopened', 'pupils_carried_over', 'year_created']) assert.ok(actions.includes(a), a);
  for (let i = 1; i < h.length; i++) assert.ok(h[i - 1].at >= h[i].at, 'newest first');
  assert.equal(h.find((x) => x.action === 'scores_saved').details.assessment, 'Quiz 1');
  assert.equal(h.find((x) => x.action === 'year_reopened').details.reason, 'Fix');
});
