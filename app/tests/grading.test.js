// DepEd term grades (DO 015, s. 2026), assessment types and their reward multipliers.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const W = require('../db/workspace.js');
const E = require('../src/js/engine.js');

const mk = (id, category, max) => ({ id, category, kind: 'score', max, finalized: true });
const stateOf = (as, scores, status) => ({ results: Object.fromEntries(as.map((a) => [a.id, { A: { status: status || 'present', score: scores[a.id] } }])) });

test('the official worked example (Annex D, Table 5: Science, KS2) gives IG 85.8 → term grade 88', () => {
  const as = [mk('w1', 'Written Work', 20), mk('w2', 'Written Work', 25), mk('w3', 'Written Work', 20), mk('w4', 'Written Work', 20),
    mk('p1', 'Performance Task', 25), mk('p2', 'Performance Task', 25), mk('s1', 'Summative Test 1', 20), mk('s2', 'Summative Test 2', 20), mk('t', 'Term Exam', 40)];
  const r = E.termGrade(stateOf(as, { w1: 17, w2: 22, w3: 20, w4: 15, p1: 20, p2: 23, s1: 15, s2: 18, t: 35 }), 'A', as, E.defaultWeights('Science 6'), 'transmuted');
  assert.equal(Math.round(r.ps.ww), 87);
  assert.equal(r.ps.pt, 86);
  assert.equal(r.ps.ex, 84.5, 'ST1 30% + ST2 30% + TE 40%');
  assert.equal(r.ig.toFixed(1), '85.8');
  assert.equal(r.tg, 88);
  assert.equal(r.partial, false);
});

test('the adjusted transmutation table (Table 4) at its boundaries', () => {
  const cases = [[100, 100], [99.5, 100], [99.49, 99], [85.34, 88], [85.33, 87], [71.18, 76], [71.17, 75], [70, 75], [69.99, 74], [65.34, 74], [65.33, 73], [4.68, 61], [4.67, 60], [0, 60]];
  for (const [ig, tg] of cases) assert.equal(E.transmute(ig), tg, `IG ${ig}`);
  assert.equal(E.TRANSMUTATION.length, 41, 'every row of Table 4');
});

test('grading mode follows the phased rollout: Grade 1 descriptive now, Grade 2 next year; zero-based from 2027', () => {
  assert.equal(E.gradingMode('Grade 1', 2026), 'descriptive');
  assert.equal(E.gradingMode('GRADE 2', 2026), 'transmuted', 'Grades 2 and 3 stay numeric in SY 2026–2027');
  assert.equal(E.gradingMode('GRADE 2', 2027), 'descriptive');
  assert.equal(E.gradingMode('Grade 3', 2027), 'zero-based');
  assert.equal(E.gradingMode('Grade 3', 2028), 'descriptive');
  assert.equal(E.gradingMode('Grade 5', 2026), 'transmuted');
  assert.equal(E.gradingMode('Grade 5', 2027), 'zero-based');
  assert.equal(E.gradingMode('Kindergarten', 2026), 'descriptive');
  const as = [mk('w', 'Written Work', 100)];
  assert.equal(E.termGrade(stateOf(as, { w: 85 }), 'A', as, E.defaultWeights('Math'), 'zero-based').tg, 85, 'no transmutation');
});

test('DepEd default weights: core subjects 20/50/30, EPP/TLE and MAPEH 20/60/20', () => {
  for (const n of ['English 4', 'Filipino', 'Mathematics 5', 'Science', 'Araling Panlipunan', 'GMRC']) assert.deepEqual(E.defaultWeights(n), { ww: 20, pt: 50, ex: 30 }, n);
  for (const n of ['MAPEH 4', 'EPP 5', 'TLE', 'Music', 'Arts', 'P.E.', 'Health']) assert.deepEqual(E.defaultWeights(n), { ww: 20, pt: 60, ex: 20 }, n);
});

test('missing components and absences: the grade so far uses what is there, and says so', () => {
  const as = [mk('w', 'Written Work', 20), mk('p', 'Performance Task', 20), mk('x', 'Quiz', 10)];
  const r = E.termGrade(stateOf(as, { w: 20, p: 10, x: 10 }), 'A', as, E.defaultWeights('Math'), 'transmuted');
  assert.equal(r.ps.ww, 100, 'an older "Quiz" counts as Written Work');
  assert.equal(r.partial, true);
  assert.deepEqual(r.missing, ['ex']);
  assert.equal(r.ig, Math.round(((100 * 20 + 50 * 50) / 70) * 100) / 100, 'weights of the components present');
  assert.equal(E.termGrade(stateOf(as, {}, 'absent'), 'A', as, E.defaultWeights('Math')), null, 'absent: nothing counted');
});

test('bigger tasks earn bigger rewards; older categories keep ×1; exams compare with each other', () => {
  const st = { students: [{ id: 'A' }], assessments: [], results: {}, ledger: [] };
  const add = (id, category, date, score) => { st.assessments.push({ id, title: id, subject: 'Math', category, kind: 'score', max: 20, date, finalized: true }); st.results[id] = { A: { status: 'present', score } }; };
  add('q', 'Quiz', '2026-10-01', 20); add('w', 'Written Work', '2026-10-02', 20); add('p', 'Performance Task', '2026-10-03', 20);
  add('s1', 'Summative Test 1', '2026-10-04', 12); add('s2', 'Summative Test 2', '2026-10-05', 18); add('t', 'Term Exam', '2026-10-06', 20);
  const t = E.computeTargets(st);
  const xp = (id) => t.get(`res:${id}:A:base`).xp;
  assert.equal(xp('q'), 50); assert.equal(xp('w'), 50); assert.equal(xp('p'), 100); assert.equal(xp('t'), 150);
  assert.equal(t.get('res:p:A:base').gold, 10);
  assert.ok(t.has('res:s2:A:improve'), 'Summative Test 2 improving on Summative Test 1 earns the improvement bonus');
  const g = E.petGrowth(st, 'A');
  assert.equal(g.counts.top, 1 + 1 + 2 + 3 + 0, 'snacks follow the multiplier (Quiz, WW, PT×2, TE×3; ST1 60% and ST2 90%→great)');
});

test('teachers can change a subject\'s weights; they must add up to 100; reset brings the DepEd default back', () => {
  const ws = W.open(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cq-grading-')), 'classroom-quest.db'));
  let n = 0; const req = () => 'grading-req-' + String(++n).padStart(6, '0');
  const r = ws.api.setupWorkspace({ requestId: req(), teacherName: 'T', yearName: 'SY 2026–2027', gradeName: 'Grade 4', subjects: ['Math 4', 'MAPEH 4'], pupils: ['Ana Santos'] });
  const view = () => ws.api.getClassView({ classId: r.classId });
  const subj = Object.fromEntries(view().context.subjects.map((s) => [s.name, s.id]));
  assert.equal(view().grading.mode, 'transmuted');
  assert.deepEqual(view().grading.weights[subj['MAPEH 4']], { custom: false, ww: 20, pt: 60, ex: 20 });
  assert.throws(() => ws.api.saveSubjectWeights({ requestId: req(), subjectId: subj['Math 4'], weights: { ww: 30, pt: 50, ex: 30 } }), /add up to 100/);
  ws.api.saveSubjectWeights({ requestId: req(), subjectId: subj['Math 4'], weights: { ww: 25, pt: 50, ex: 25 } });
  assert.deepEqual(view().grading.weights[subj['Math 4']], { custom: true, ww: 25, pt: 50, ex: 25 });
  ws.api.saveSubjectWeights({ requestId: req(), subjectId: subj['Math 4'], reset: true });
  assert.equal(view().grading.weights[subj['Math 4']].custom, false);
  const id = ws.api.createAssessment({ requestId: req(), subjectId: subj['Math 4'], title: 'New', kind: 'score', max: 10 }).id;
  assert.equal(view().assessments.find((a) => a.id === id).category, 'Written Work', 'new assessments default to Written Work');
});
