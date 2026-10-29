// M2: workspace structure (years, grades, sections, subjects), pupils and enrollment.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const W = require('../db/workspace.js');

let rid = 0;
const req = () => 'm2-request-' + (++rid).toString().padStart(6, '0');
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cq-m2-')), 'classroom-quest.db');

function setup() {
  const ws = W.open(tmp());
  const r = ws.api.setupWorkspace({ requestId: req(), teacherName: 'Teacher A', yearName: 'AY 2026–2027', gradeName: 'Grade 4', subjects: ['Math 4'], pupils: ['Ana Santos', 'Ben Cruz'] });
  return { ws, api: ws.api, yearId: r.yearId, classId: r.classId };
}
const count = (ws, sql, ...a) => ws.db.prepare(sql).get(...a).n;

test('the same grade and subject names in two years are independent', () => {
  const { ws, api, classId } = setup();
  const y2 = api.createYear({ requestId: req(), name: 'AY 2027–2028' }).id;
  const g2 = api.saveGrade({ requestId: req(), yearId: y2, name: 'Grade 4' });
  const s2 = api.saveSubject({ requestId: req(), classId: g2.classId, name: 'Math 4' }).id;
  const s1 = api.getContext()[0].grades[0].classes[0].subjects[0].id;
  assert.notEqual(s1, s2);
  // A score in year 1 doesn't appear in year 2.
  const a1 = api.createAssessment({ requestId: req(), subjectId: s1, title: 'Q', category: 'Quiz', kind: 'score', max: 10 }).id;
  const ana = api.getClassView({ classId }).students.find((p) => p.firstName === 'Ana').id;
  api.saveResults({ requestId: req(), assessmentId: a1, results: { [ana]: { status: 'present', score: 10 } } });
  api.enrollPupil({ requestId: req(), pupilId: ana, classId: g2.classId });
  const v2 = api.getClassView({ classId: g2.classId });
  assert.equal(v2.assessments.length, 0);
  assert.equal(v2.ledger.length, 0, 'year 2 starts with no rewards');
  assert.equal(v2.students[0].id, ana, 'same pupil identity in the new year');
  assert.throws(() => api.createYear({ requestId: req(), name: 'AY 2027–2028' }), /already an academic year/);
  ws.close();
});

test('adding a second section requires naming the first; blank names only for a single section', () => {
  const { ws, api, classId } = setup();
  const gradeId = ws.db.prepare('SELECT grade_id FROM classes WHERE id = ?').get(classId).grade_id;
  assert.throws(() => api.saveClass({ requestId: req(), gradeId, name: 'Galileo' }), /also name the existing/);
  assert.throws(() => api.saveClass({ requestId: req(), gradeId, name: 'Galileo', firstClassName: 'galileo' }), /different names/);
  const g = api.saveClass({ requestId: req(), gradeId, name: 'Galileo', firstClassName: 'Archimedes' });
  const names = ws.db.prepare('SELECT name FROM classes WHERE grade_id = ? ORDER BY sort').all(gradeId).map((r) => r.name);
  assert.deepEqual(names, ['Archimedes', 'Galileo']);
  assert.throws(() => api.saveClass({ requestId: req(), classId: g.id, name: '' }), /needs a name/);
  assert.throws(() => api.saveClass({ requestId: req(), gradeId, name: 'Archimedes' }), /already has a section/);
  ws.close();
});

test('renaming a year, grade, section or subject changes no records', () => {
  const { ws, api, yearId, classId } = setup();
  const subjectId = api.getContext()[0].grades[0].classes[0].subjects[0].id;
  const a = api.createAssessment({ requestId: req(), subjectId, title: 'Q', category: 'Quiz', kind: 'score', max: 10 }).id;
  const ana = api.getClassView({ classId }).students[0].id;
  api.saveResults({ requestId: req(), assessmentId: a, results: { [ana]: { status: 'present', score: 8 } } });
  const snap = () => JSON.stringify(['ledger', 'results', 'enrollments', 'assessments', 'achievements'].map((t) => ws.db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all()));
  const before = snap();
  const gradeId = ws.db.prepare('SELECT grade_id FROM classes WHERE id = ?').get(classId).grade_id;
  api.renameYear({ requestId: req(), yearId, name: 'SY 2026–2027' });
  api.saveGrade({ requestId: req(), gradeId, name: 'Grade Four' });
  api.saveClass({ requestId: req(), classId, name: 'Sampaguita' });
  api.saveSubject({ requestId: req(), subjectId, name: 'Mathematics 4' });
  assert.equal(snap(), before);
  assert.equal(api.getClassView({ classId }).classInfo.name, 'Grade Four · Sampaguita');
  assert.equal(count(ws, "SELECT COUNT(*) AS n FROM audit_events WHERE action LIKE '%renamed'"), 4);
  ws.close();
});

test('adding pupils skips names already enrolled this year unless confirmed', () => {
  const { ws, api, classId } = setup();
  const r = api.addPupils({ requestId: req(), classId, pupils: ['ana  santos', 'Carla Reyes', '  ', 'Carla Reyes'] });
  assert.equal(r.added, 1);
  assert.deepEqual(r.skipped, ['ana santos', 'Carla Reyes']);
  const r2 = api.addPupils({ requestId: req(), classId, pupils: ['Ana Santos'], allowDuplicates: true });
  assert.equal(r2.added, 1);
  assert.equal(api.getClassView({ classId }).students.length, 4);
  assert.equal(count(ws, 'SELECT COUNT(*) AS n FROM ledger'), 0, 'adding pupils creates no rewards');
  ws.close();
});

test('moving class mid-year (D11) is audited and posts no rewards; leaving keeps history; rejoining works', () => {
  const { ws, api, yearId, classId } = setup();
  const gradeId = ws.db.prepare('SELECT grade_id FROM classes WHERE id = ?').get(classId).grade_id;
  const other = api.saveClass({ requestId: req(), gradeId, name: 'Galileo', firstClassName: 'Archimedes' }).id;
  const subjectId = api.getContext()[0].grades[0].classes[0].subjects[0].id;
  const a = api.createAssessment({ requestId: req(), subjectId, title: 'Q', category: 'Quiz', kind: 'score', max: 10 }).id;
  const ana = api.getClassView({ classId }).students.find((p) => p.firstName === 'Ana').id;
  api.saveResults({ requestId: req(), assessmentId: a, results: { [ana]: { status: 'present', score: 9 } } });
  const ledger = count(ws, 'SELECT COUNT(*) AS n FROM ledger');
  api.movePupil({ requestId: req(), pupilId: ana, toClassId: other });
  assert.equal(count(ws, 'SELECT COUNT(*) AS n FROM ledger'), ledger, 'no reward rows for a move');
  assert.equal(count(ws, "SELECT COUNT(*) AS n FROM audit_events WHERE action = 'pupil_moved'"), 1);
  assert.equal(api.getClassView({ classId: other }).students.map((p) => p.id).includes(ana), true);
  assert.equal(api.getClassView({ classId }).students.map((p) => p.id).includes(ana), false);
  // Leaving: past results stay; no new results.
  api.leaveClass({ requestId: req(), yearId, pupilId: ana });
  assert.equal(count(ws, 'SELECT COUNT(*) AS n FROM results WHERE pupil_id = ?', ana), 1);
  const otherSubject = api.saveSubject({ requestId: req(), classId: other, name: 'Math 4' }).id;
  const b = api.createAssessment({ requestId: req(), subjectId: otherSubject, title: 'Q2', category: 'Quiz', kind: 'score', max: 10 }).id;
  assert.throws(() => api.saveResults({ requestId: req(), assessmentId: b, results: { [ana]: { status: 'present', score: 5 } } }), /roster/);
  assert.throws(() => api.movePupil({ requestId: req(), pupilId: ana, toClassId: classId }), /not in a section/);
  api.enrollPupil({ requestId: req(), pupilId: ana, classId });
  assert.equal(api.getClassView({ classId }).students.map((p) => p.id).includes(ana), true, 'rejoined');
  assert.throws(() => api.enrollPupil({ requestId: req(), pupilId: ana, classId: other }), /already in a section/);
  ws.close();
});

test('archiving hides items without deleting records; sections with pupils cannot be hidden', () => {
  const { ws, api, classId } = setup();
  const subjectId = api.getContext()[0].grades[0].classes[0].subjects[0].id;
  api.createAssessment({ requestId: req(), subjectId, title: 'Q', category: 'Quiz', kind: 'score', max: 10 });
  api.setArchived({ requestId: req(), kind: 'subject', id: subjectId, archived: true });
  assert.equal(api.getContext()[0].grades[0].classes[0].subjects.length, 0);
  assert.equal(count(ws, 'SELECT COUNT(*) AS n FROM assessments'), 1, 'records kept');
  api.setArchived({ requestId: req(), kind: 'subject', id: subjectId, archived: false });
  assert.equal(api.getContext()[0].grades[0].classes[0].subjects.length, 1);
  assert.throws(() => api.setArchived({ requestId: req(), kind: 'class', id: classId, archived: true }), /Move or remove the pupils/);
  ws.close();
});

test('archiving a pupil requires removing them from their section first', () => {
  const { ws, api, yearId, classId } = setup();
  const ben = api.getClassView({ classId }).students.find((p) => p.firstName === 'Ben').id;
  assert.throws(() => api.archivePupil({ requestId: req(), pupilId: ben }), /Remove the pupil/);
  api.leaveClass({ requestId: req(), yearId, pupilId: ben });
  api.archivePupil({ requestId: req(), pupilId: ben });
  assert.equal(api.getYearOverview({ yearId }).notEnrolled.some((p) => p.id === ben), false);
  ws.close();
});

test('profile edits and the completed-year lock', () => {
  const { ws, api, yearId, classId } = setup();
  api.updateProfile({ requestId: req(), displayName: 'Ms. Reyes', schoolName: 'Mabini ES' });
  const v = api.getClassView({ classId });
  assert.equal(v.classInfo.teacher, 'Ms. Reyes');
  assert.equal(v.classInfo.school, 'Mabini ES');
  ws.db.prepare("UPDATE academic_years SET status = 'completed' WHERE id = ?").run(yearId);
  const gradeId = ws.db.prepare('SELECT grade_id FROM classes WHERE id = ?').get(classId).grade_id;
  for (const f of [
    () => api.renameYear({ requestId: req(), yearId, name: 'X' }),
    () => api.saveGrade({ requestId: req(), yearId, name: 'Grade 5' }),
    () => api.saveClass({ requestId: req(), classId, name: 'X' }),
    () => api.saveSubject({ requestId: req(), classId, name: 'Science 4' }),
    () => api.addPupils({ requestId: req(), classId, pupils: ['New Pupil'] }),
    () => api.movePupil({ requestId: req(), pupilId: v.students[0].id, toClassId: classId }),
    () => api.leaveClass({ requestId: req(), yearId, pupilId: v.students[0].id }),
  ]) assert.throws(f, (e) => e.code === 'YEAR_COMPLETED');
  // Identity edits remain allowed (pupils belong to all years) and are audited.
  api.savePupil({ requestId: req(), pupil: { id: v.students[0].id, displayName: 'Ana S.' } });
  assert.equal(count(ws, "SELECT COUNT(*) AS n FROM audit_events WHERE action = 'pupil_edited'"), 1);
  ws.close();
});
