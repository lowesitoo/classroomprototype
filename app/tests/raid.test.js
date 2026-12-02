// Term Boss raid: hits from exam scores, shield break, abilities, Power Surge, HP, loot, projector payload.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const W = require('../db/workspace.js');
const E = require('../src/js/engine.js');

/** A class of pupils (archetypes given) and exams in Term 1, Math. scores: { examId: [pct per pupil | null = absent] } */
function makeState(archetypes, exams) {
  const students = archetypes.map((a, i) => ({ id: 'p' + i, archetype: a }));
  const st = { students, assessments: [], results: {}, ledger: [], raidLoot: null };
  exams.forEach(([id, category, date, scores, subject]) => {
    st.assessments.push({ id, title: id, subject: subject || 'Math', subjectId: subject || 'math', category, kind: 'score', max: 100, date, term: 1, finalized: true });
    st.results[id] = {};
    scores.forEach((pc, i) => { st.results[id]['p' + i] = pc == null ? { status: 'absent' } : { status: 'present', score: pc }; });
  });
  return st;
}
const raid = (st, extra) => E.raidFor(st, Object.assign({ pupils: st.students.map((s) => s.id), subjectIds: ['math'], termNo: 1, termEndsOn: '2026-12-18', today: '2026-11-01' }, extra || {}));

test('hits follow the score bands; showing up always counts; absent pupils rest at camp', () => {
  const st = makeState(['knight', 'knight', 'knight', 'knight', 'knight', 'knight'], [['s1', 'Summative Test 1', '2026-10-01', [96, 90, 80, 65, 30, null]]]);
  const b = raid(st).battles[0];
  assert.deepEqual(b.hits.map((h) => h.damage), [140, 100, 70, 40, 20], 'crit 140 · 100 · 70 · 40 · 20 (shield holds: 3 of 5 passed)');
  assert.equal(b.hits[0].crit, true);
  assert.deepEqual(b.resting, ['p5']);
  assert.equal(b.shieldBreak, false);
});

test('Shield Break: 80% of the class passing makes every hit ×1.25; an Inventor lowers it to 75%', () => {
  const pass4of5 = [80, 80, 80, 80, 50];
  const b = raid(makeState(['knight', 'knight', 'knight', 'knight', 'knight'], [['s1', 'Summative Test 1', '2026-10-01', pass4of5]])).battles[0];
  assert.equal(b.shieldBreak, true);
  assert.deepEqual(b.hits.map((h) => h.damage), [88, 88, 88, 88, 25], '70 and 20 ×1.25 (rounded)');
  const three4 = [90, 80, 80, 50]; // 75% pass
  assert.equal(raid(makeState(['knight', 'knight', 'knight', 'knight'], [['s1', 'Summative Test 1', '2026-10-01', three4]])).battles[0].shieldBreak, false);
  assert.equal(raid(makeState(['inventor', 'knight', 'knight', 'knight'], [['s1', 'Summative Test 1', '2026-10-01', three4]])).battles[0].shieldBreak, true, 'Gadget');
});

test('abilities: Mage Arcane Burst, Healer Rally, Ranger Mark; Power Surge for beating your own last exam', () => {
  const st = makeState(['mage', 'healer', 'knight', 'ranger'], [['s1', 'Summative Test 1', '2026-10-01', [96, 90, 60, 50]]]);
  const h = raid(st).battles[0].hits; // the Ranger scored 50%, so no Mark in this battle
  assert.equal(h[0].damage, 200, 'a Mage crit hits 200');
  assert.ok(h[0].skills.includes('Arcane Burst'));
  assert.equal(h[2].damage, 50, 'Rallied: 40 + 10');
  assert.ok(h[2].skills.includes('Rallied'));
  const st2 = makeState(['ranger', 'knight'], [['s1', 'Summative Test 1', '2026-10-01', [90, 60]], ['s2', 'Summative Test 2', '2026-10-15', [90, 70]]]);
  const b2 = raid(st2).battles[1];
  assert.ok(b2.hits[1].surge, '60% → 70% is a Power Surge');
  assert.ok(b2.hits[0].skills.includes('Mark'));
  assert.ok(b2.hits[1].damage >= Math.round((40 + 30) * 1.05), 'surge +30 and the Ranger\'s Mark');
});

test('HP needs the whole class: pupils × subjects × 3 exams × 115 in Term 1; adaptive later', () => {
  const st = makeState(['knight', 'mage', 'ranger'], []);
  assert.equal(raid(st).hp, 3 * 1 * 3 * 115);
  assert.equal(raid(st).status, 'waiting');
  assert.equal(raid(st, { termNo: 2, prevPerPupil: 100 }).perPupil, 110, 'last term + 10% stretch');
  assert.equal(raid(st, { termNo: 2, prevPerPupil: 20 }).perPupil, 80, 'never hopelessly easy');
  assert.equal(raid(st, { termNo: 2, prevPerPupil: 400 }).perPupil, 170, 'never impossible');
  assert.equal(raid(st, { today: '2026-12-20' }).status, 'escaped');
});

test('a strong class defeats the boss: final blow, loot snacks and a trophy for every pet', () => {
  const arch = ['knight', 'mage', 'ranger', 'healer'];
  const st = makeState(arch, [['s1', 'Summative Test 1', '2026-10-01', [100, 100, 100, 100]], ['s2', 'Summative Test 2', '2026-10-15', [100, 100, 100, 100]], ['te', 'Term Exam', '2026-11-20', [100, 100, 100, 100]]]);
  const r = raid(st);
  assert.equal(r.status, 'defeated');
  assert.equal(r.left, 0);
  assert.equal(r.battles.filter((b) => b.finalBlow).length, 1);
  assert.deepEqual(r.loot, { snacks: 2 * E.RAID.LOOT.phase + E.RAID.LOOT.defeat, trophy: 'kraken' });
  st.raidLoot = { p0: { snacks: r.loot.snacks, trophies: ['kraken'] } };
  const pi = E.petInfo(st, 'p0', 0);
  assert.equal(pi.counts.boss, r.loot.snacks, 'boss loot grows the pet');
  assert.deepEqual(pi.trophies, ['kraken']);
});

test('a weak class cannot beat it with its top pupils alone', () => {
  const st = makeState(['knight', 'knight', 'knight', 'knight', 'knight'], [
    ['s1', 'Summative Test 1', '2026-10-01', [100, 60, 55, 50, 40]], ['s2', 'Summative Test 2', '2026-10-15', [100, 60, 55, 50, 40]], ['te', 'Term Exam', '2026-11-20', [100, 60, 55, 50, 40]]]);
  assert.notEqual(raid(st).status, 'defeated');
});

test('workspace: raids per term in the class view, the projector gets names + damage (never scores), settings saved', () => {
  const ws = W.open(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cq-raid-')), 'classroom-quest.db'));
  let n = 0; const req = () => 'raid-req-' + String(++n).padStart(6, '0');
  const r = ws.api.setupWorkspace({ requestId: req(), teacherName: 'T', yearName: 'SY 2026–2027', gradeName: 'Grade 4', subjects: ['Math 4'], pupils: ['Ana Santos', 'Ben Cruz'] });
  const v0 = ws.api.getClassView({ classId: r.classId });
  const cur = v0.terms[v0.currentTerm - 1];
  const id = ws.api.createAssessment({ requestId: req(), subjectId: v0.context.subjects[0].id, title: 'ST1', category: 'Summative Test 1', kind: 'score', max: 20, date: cur.startsOn }).id;
  ws.api.saveResults({ requestId: req(), assessmentId: id, results: { [v0.students[0].id]: { status: 'present', score: 19 }, [v0.students[1].id]: { status: 'absent' } } });
  const v = ws.api.getClassView({ classId: r.classId });
  assert.equal(v.raids.length, 3);
  assert.equal(v.raids[v.currentTerm - 1].battles.length, 1);
  const d = ws.api.getDisplayData({ classId: r.classId });
  assert.equal(d.raid.battles[0].hits[0].damage > 0, true);
  assert.deepEqual(d.raid.battles[0].resting, [v0.students[1].id]);
  assert.equal(JSON.stringify(d).includes('"score"'), false, 'no scores on the projector');
  assert.equal(d.display.raidNumbers, true, 'damage numbers shown by default');
  ws.api.saveDisplaySettings({ display: { leaderboard: true, names: 'short', raidNumbers: false }, raidSeenId: id });
  const d2 = ws.api.getDisplayData({ classId: r.classId });
  assert.equal(d2.display.raidNumbers, false);
  assert.equal(d2.raidSeen[id], true);
});
