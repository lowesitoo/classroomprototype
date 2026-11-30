// Grading terms: three per academic year (DepEd three-term calendar, DO 009 s. 2026).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const W = require('../db/workspace.js');
const T = require('../db/terms.js');
const E = require('../src/js/engine.js');

let rid = 0;
const req = () => 'terms-request-' + (++rid).toString().padStart(6, '0');
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cq-terms-')), 'classroom-quest.db');

function setup(yearName) {
  const ws = W.open(tmp());
  const r = ws.api.setupWorkspace({ requestId: req(), teacherName: 'Teacher A', yearName: yearName || 'SY 2026–2027', gradeName: 'Grade 4',
    subjects: ['Math 4'], pupils: ['Ana Santos', 'Ben Cruz'] });
  const view = ws.api.getClassView({ classId: r.classId });
  const pid = Object.fromEntries(view.students.map((s) => [s.firstName, s.id]));
  return { ws, api: ws.api, yearId: r.yearId, classId: r.classId, subjectId: view.context.subjects[0].id, pid };
}

test('defaults follow the DepEd SY 2026–2027 calendar, moved to other years', () => {
  const t = T.defaultTerms({ name: 'SY 2026–2027' });
  assert.deepEqual(t.map((x) => [x.name, x.startsOn, x.endsOn]), [
    ['Term 1', '2026-06-08', '2026-09-15'], ['Term 2', '2026-09-16', '2026-12-18'], ['Term 3', '2027-01-04', '2027-04-08']]);
  const next = T.defaultTerms({ name: 'AY 2027-2028' });
  assert.equal(next[0].startsOn, '2027-06-08');
  assert.equal(next[2].endsOn, '2028-04-08');
  const own = T.defaultTerms({ name: 'This year', starts_on: '2026-06-01', ends_on: '2027-04-30' });
  assert.equal(own[0].startsOn, '2026-06-01', "the year's own start wins");
  assert.equal(own[2].endsOn, '2027-04-30', "the year's own end wins");
  assert.equal(T.defaultTerms({ name: 'Year', created_at: '2027-02-10T00:00:00Z' })[0].startsOn, '2026-06-08', 'Jan–May belongs to the year that began the June before');
});

test('an assessment belongs to the last term that started on or before its date', () => {
  const t = T.defaultTerms({ name: '2026-2027' });
  assert.equal(T.termOf('2026-05-01', t), 1, 'before Term 1 counts as Term 1');
  assert.equal(T.termOf('2026-09-15', t), 1);
  assert.equal(T.termOf('2026-09-16', t), 2);
  assert.equal(T.termOf('2026-12-28', t), 2, 'the Christmas break counts as Term 2');
  assert.equal(T.termOf('2027-01-04T08:00:00.000Z', t), 3, 'timestamps work too');
  assert.equal(T.termOf('2027-06-01', t), 3);
});

test('term dates are validated: three terms, in order, no overlap', () => {
  const ok = T.defaultTerms({ name: '2026' });
  assert.equal(T.validate(ok).length, 3);
  assert.throws(() => T.validate(ok.slice(0, 2)), /all three/);
  assert.throws(() => T.validate([ok[0], Object.assign({}, ok[1], { startsOn: ok[0].endsOn }), ok[2]]), /Term 2 must start after Term 1 ends/);
  assert.throws(() => T.validate([Object.assign({}, ok[0], { endsOn: '2026-05-01' }), ok[1], ok[2]]), /Term 1 must end/);
  assert.throws(() => T.validate([Object.assign({}, ok[0], { startsOn: '2026-02-30' }), ok[1], ok[2]]), /valid/);
});

test('the class view files assessments and ledger rows under terms', () => {
  const { api, classId, subjectId, pid } = setup();
  const make = (date) => {
    const id = api.createAssessment({ requestId: req(), subjectId, title: 'Quiz ' + date, category: 'Quiz', kind: 'score', max: 10, date }).id;
    api.saveResults({ requestId: req(), assessmentId: id, results: { [pid.Ana]: { status: 'present', score: 10 }, [pid.Ben]: { status: 'present', score: 5 } } });
    return id;
  };
  const a1 = make('2026-07-01'), a2 = make('2026-10-01'), a3 = make('2027-02-01');
  const v = api.getClassView({ classId });
  assert.equal(v.terms.length, 3);
  assert.equal(v.termsCustom, false);
  assert.ok(v.currentTerm >= 1 && v.currentTerm <= 3);
  const termOf = Object.fromEntries(v.assessments.map((a) => [a.id, a.term]));
  assert.deepEqual([termOf[a1], termOf[a2], termOf[a3]], [1, 2, 3]);
  for (const e of v.ledger) if (e.aId) assert.equal(e.term, termOf[e.aId], 'reward rows follow their assessment');
  const perTerm = [1, 2, 3].map((n) => v.ledger.filter((e) => e.term === n).reduce((s, e) => s + e.xp, 0));
  assert.equal(perTerm.reduce((x, y) => x + y, 0), v.ledger.reduce((s, e) => s + e.xp, 0), 'the three terms add up to the year');
});

test('saving term dates regroups assessments and never changes rewards', () => {
  const { ws, api, yearId, classId, subjectId, pid } = setup();
  const id = api.createAssessment({ requestId: req(), subjectId, title: 'Late quiz', category: 'Quiz', kind: 'score', max: 10, date: '2026-09-20' }).id;
  api.saveResults({ requestId: req(), assessmentId: id, results: { [pid.Ana]: { status: 'present', score: 9 } } });
  const before = api.getClassView({ classId });
  const ledgerRows = ws.db.prepare('SELECT COUNT(*) AS n FROM ledger').get().n;
  assert.equal(before.assessments.find((a) => a.id === id).term, 2);

  const terms = T.defaultTerms({ name: '2026' });
  terms[0].endsOn = '2026-09-25'; terms[1].startsOn = '2026-09-28';
  const r = api.saveTerms({ requestId: req(), yearId, terms });
  assert.equal(r.ok, true);
  const after = api.getClassView({ classId });
  assert.equal(after.termsCustom, true);
  assert.equal(after.assessments.find((a) => a.id === id).term, 1, 'moved to Term 1 by the new dates');
  assert.equal(ws.db.prepare('SELECT COUNT(*) AS n FROM ledger').get().n, ledgerRows, 'no reward rows written');
  assert.equal(E.totals(after, pid.Ana).xp, E.totals(before, pid.Ana).xp);
  assert.ok(ws.db.prepare("SELECT 1 FROM audit_events WHERE action = 'terms_saved'").get(), 'audited');
  assert.equal(api.getYearOverview({ yearId }).terms.custom, true);

  assert.throws(() => api.saveTerms({ requestId: req(), yearId, terms: terms.slice(0, 2) }), /all three/);
  api.saveTerms({ requestId: req(), yearId, reset: true });
  assert.equal(api.getClassView({ classId }).termsCustom, false, 'reset brings back the DepEd dates');
});

test('a completed year refuses new term dates', () => {
  const { api, yearId } = setup();
  api.completeYear({ requestId: req(), yearId, confirmName: 'SY 2026–2027' });
  assert.throws(() => api.saveTerms({ requestId: req(), yearId, terms: T.defaultTerms({ name: '2026' }) }), /read-only/);
});

test('the projector quest counts the current term only, and names it', () => {
  const { api, classId, subjectId, pid } = setup();
  const view = api.getClassView({ classId });
  const cur = view.terms[view.currentTerm - 1];
  const other = view.terms[view.currentTerm === 1 ? 1 : 0];
  const make = (date) => {
    const id = api.createAssessment({ requestId: req(), subjectId, title: 'Q ' + date, category: 'Quiz', kind: 'score', max: 10, date }).id;
    api.saveResults({ requestId: req(), assessmentId: id, results: { [pid.Ana]: { status: 'present', score: 10 } } });
  };
  make(cur.startsOn);
  make(other.startsOn);
  const v = api.getClassView({ classId });
  const d = api.getDisplayData({ classId });
  assert.equal(d.termName, cur.name);
  // Badges are filed by the day they were posted (today = the current term).
  const expected = v.ledger.filter((e) => e.term === v.currentTerm).reduce((n, e) => n + e.xp, 0);
  assert.equal(d.questXp, expected);
  assert.ok(d.questXp < v.ledger.reduce((n, e) => n + e.xp, 0), 'XP from the other term is left out');
  assert.equal(JSON.stringify(d).includes('"score"'), false, 'still no scores on the projector');
});
