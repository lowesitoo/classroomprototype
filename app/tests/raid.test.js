// Term Boss raid: every graded assessment is a battle weighted like the DepEd term grade; hits from
// scores, shield break, abilities, Power Surge, HP tuned to an ~85% term average, loot, projector payload.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const W = require('../db/workspace.js');
const E = require('../src/js/engine.js');

/** A class (archetypes given) and assessments in Term 1, Math. [id, type, date, [score% per pupil | null = absent]] */
function makeState(archetypes, list) {
  const students = archetypes.map((a, i) => ({ id: 'p' + i, archetype: a }));
  const st = { students, assessments: [], results: {}, ledger: [], raidLoot: null };
  list.forEach(([id, category, date, scores]) => {
    st.assessments.push({ id, title: id, subject: 'Math', subjectId: 'math', category, kind: 'score', max: 100, date, term: 1, finalized: true });
    st.results[id] = {};
    scores.forEach((pc, i) => { st.results[id]['p' + i] = pc == null ? { status: 'absent' } : { status: 'present', score: pc }; });
  });
  return st;
}
const raid = (st, extra) => E.raidFor(st, Object.assign({ pupils: st.students.map((s) => s.id), subjectIds: ['math'], termNo: 1, termEndsOn: '2026-12-18', today: '2026-11-01' }, extra || {}));
const knights = (n) => Array(n).fill('knight');
/** Expected hit: 1.2 × score %, at least 20; 95%+ is a critical hit (×1.2, a Mage ×1.6). */
const hitOf = (pc, mult, power, mage) => Math.round(Math.max(20, 1.2 * pc) * (pc >= 95 ? (mage ? 1.6 : 1.2) : 1) * (mult || 1) * power);
// Math (core) weights 20/50/30: Written Work 20/4 = 5 points → power .5; Performance Task 50/2 = 25 → 2.5;
// Summative Tests 30 × .3 = 9 → .9; Term Exam 30 × .4 = 12 → 1.2. A subject's term adds up to power 10.

test('every graded assessment is a battle; power follows its share of the term grade', () => {
  const st = makeState(['healer'], [['w', 'Written Work', '2026-10-01', [90]], ['p', 'Performance Task', '2026-10-02', [90]],
    ['s', 'Summative Test 1', '2026-10-03', [90]], ['t', 'Term Exam', '2026-10-04', [90]], ['q', 'Quiz', '2026-10-05', [90]]]);
  const r = raid(st);
  assert.deepEqual(r.battles.map((b) => b.power), [0.5, 2.5, 0.9, 1.2, 0.5], 'an older "Quiz" counts as Written Work');
  assert.ok(Math.abs(r.battles[1].hits[0].damage - r.battles[0].hits[0].damage * 5) <= 5, 'a Performance Task hits 5× a quiz');
});

test('hits grow smoothly with the score × power; showing up always counts; absent pupils rest at camp', () => {
  const b = raid(makeState(knights(6), [['s1', 'Summative Test 1', '2026-10-01', [96, 90, 80, 65, 10, null]]])).battles[0];
  assert.deepEqual(b.hits.map((h) => h.damage), [96, 90, 80, 65, 10].map((pc) => hitOf(pc, 1, 0.9)), 'shield holds: 3 of 5 passed');
  assert.equal(b.hits[4].damage, Math.round(20 * 0.9), 'never below 20 × power');
  assert.equal(b.hits[0].crit, true);
  assert.deepEqual(b.resting, ['p5']);
  assert.equal(b.shieldBreak, false);
});

test('Shield Break: 80% of the class passing makes every hit ×1.25 (whole pupils, rounding down); an Inventor lowers it to 75%', () => {
  const b = raid(makeState(knights(5), [['s1', 'Summative Test 1', '2026-10-01', [80, 80, 80, 80, 50]]])).battles[0];
  assert.equal(b.shieldBreak, true);
  assert.deepEqual(b.hits.map((h) => h.damage), [80, 80, 80, 80, 50].map((pc) => hitOf(pc, 1.25, 0.9)), '× 1.25 for everyone');
  assert.equal(raid(makeState(knights(12), [['s1', 'Summative Test 1', '2026-10-01', [...Array(9).fill(80), 50, 50, 50]]])).battles[0].shieldBreak, true, '9 of 12 is enough (80% rounded down)');
  const three5 = [90, 80, 80, 50, 50];
  assert.equal(raid(makeState(knights(5), [['s1', 'Summative Test 1', '2026-10-01', three5]])).battles[0].shieldBreak, false);
  assert.equal(raid(makeState(['inventor', 'knight', 'knight', 'knight', 'knight'], [['s1', 'Summative Test 1', '2026-10-01', three5]])).battles[0].shieldBreak, true, 'Gadget');
});

test('abilities: Mage Arcane Burst, Healer Rally, Ranger Mark; Power Surge for beating your own last result', () => {
  const h = raid(makeState(['mage', 'healer', 'knight', 'ranger'], [['s1', 'Summative Test 1', '2026-10-01', [96, 90, 60, 50]]])).battles[0].hits; // the Ranger scored 50%: no Mark
  assert.equal(h[0].damage, hitOf(96, 1, 0.9, true), 'a Mage crit is ×1.6');
  assert.ok(h[0].skills.includes('Arcane Burst'));
  assert.equal(h[2].damage, Math.round((1.2 * 60 + 10) * 0.9), 'Rallied: +10');
  assert.ok(h[2].skills.includes('Rallied'));
  const st2 = makeState(['ranger', 'knight'], [['s1', 'Summative Test 1', '2026-10-01', [90, 60]], ['s2', 'Summative Test 2', '2026-10-15', [90, 70]]]);
  const b2 = raid(st2).battles[1];
  assert.ok(b2.hits[1].surge, '60% → 70% is a Power Surge');
  assert.ok(b2.hits[0].skills.includes('Mark'));
  assert.ok(b2.hits[1].damage >= Math.round((1.2 * 70 + 20) * 1.05 * 0.9), 'surge +20 and the Ranger\'s Mark');
});

test('HP: pupils × subjects × 10 × target; the planned count keeps quizzes fair; status over the term', () => {
  const st = makeState(knights(3), []);
  assert.equal(raid(st).hp, 3 * 1 * 10 * E.RAID.TARGET);
  assert.equal(raid(st).status, 'waiting');
  assert.equal(raid(st, { today: '2026-12-20' }).status, 'escaped');
  const two = makeState(knights(1), [['w1', 'Written Work', '2026-10-01', [90]], ['w2', 'Written Work', '2026-10-02', [90]]]);
  assert.equal(raid(two).battles[0].power, 0.5, 'planned 4 Written Works: each is 5 points');
  assert.equal(raid(two, { plan: { ww: 2, pt: 1 } }).battles[0].power, 1, 'a teacher who plans 2 gets 10 points each');
  const six = makeState(knights(1), Array.from({ length: 6 }, (_, i) => ['w' + i, 'Written Work', '2026-10-0' + (i + 1), [90]]));
  assert.ok(Math.abs(raid(six).battles[0].power - 20 / 6 / 10) < 1e-9, 'more than planned: the 20 points are shared');
});

/**
 * A full term for one subject (4 Written Work, 2 Performance Tasks, ST1, ST2, Term Exam). Each pupil's
 * score swings around their average from one assessment to the next, as real results do, and XP is
 * earned through the real reward engine (levels and pets give a little strength).
 */
function fullTerm(archetypes, avgs) {
  const plan = [['Written Work', 1], ['Written Work', 2], ['Performance Task', 3], ['Summative Test 1', 4], ['Written Work', 5], ['Written Work', 6], ['Performance Task', 7], ['Summative Test 2', 8], ['Term Exam', 9]];
  const swing = [-6, 4, -2, 6, -4, 2, -6, 5, 1];
  const st = makeState(archetypes, plan.map(([t, d], i) => ['a' + i, t, '2026-10-' + String(d).padStart(2, '0'), avgs.map((m, k) => Math.max(0, Math.min(100, m + swing[(i + k) % 9])))]));
  Object.assign(st, { achievements: {}, batches: [], peak: {} });
  E.reconcile(st, { at: '2026-11-01T00:00:00Z' });
  return st;
}

test('a class averaging about 88% defeats the boss late in the term; loot and a trophy for every pet', () => {
  const st = fullTerm(['knight', 'mage', 'ranger', 'healer', 'brawler', 'inventor'], [88, 90, 86, 88, 89, 87]);
  const r = raid(st);
  assert.equal(r.status, 'defeated');
  const at = r.battles.findIndex((b) => b.finalBlow);
  assert.ok(at >= 6, 'the final blow comes late in the term, battle ' + (at + 1) + ' of 9');
  assert.deepEqual(r.loot, { snacks: 2 * E.RAID.LOOT.phase + E.RAID.LOOT.defeat, trophy: 'kraken' });
  st.raidLoot = { p0: { snacks: r.loot.snacks, trophies: ['kraken'] } };
  const pi = E.petInfo(st, 'p0', 0);
  assert.equal(pi.counts.boss, r.loot.snacks, 'boss loot grows the pet');
  assert.deepEqual(pi.trophies, ['kraken']);
});

test('a class at 78% cannot beat it, even with one top pupil', () => {
  const r = raid(fullTerm(knights(6), [98, 78, 75, 72, 70, 73]));
  assert.notEqual(r.status, 'defeated');
  assert.ok(r.left > r.hp * 0.2, 'not even close');
});

test('workspace: raids per term in the class view, plan saved, the projector gets names + damage (never scores)', () => {
  const ws = W.open(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cq-raid-')), 'classroom-quest.db'));
  let n = 0; const req = () => 'raid-req-' + String(++n).padStart(6, '0');
  const r = ws.api.setupWorkspace({ requestId: req(), teacherName: 'T', yearName: 'SY 2026–2027', gradeName: 'Grade 4', subjects: ['Math 4'], pupils: ['Ana Santos', 'Ben Cruz'] });
  const v0 = ws.api.getClassView({ classId: r.classId });
  const cur = v0.terms[v0.currentTerm - 1];
  const id = ws.api.createAssessment({ requestId: req(), subjectId: v0.context.subjects[0].id, title: 'Quiz 1', category: 'Written Work', kind: 'score', max: 20, date: cur.startsOn }).id;
  ws.api.saveResults({ requestId: req(), assessmentId: id, results: { [v0.students[0].id]: { status: 'present', score: 19 }, [v0.students[1].id]: { status: 'absent' } } });
  const v = ws.api.getClassView({ classId: r.classId });
  assert.equal(v.raids.length, 3);
  assert.equal(v.raids[v.currentTerm - 1].battles.length, 1, 'a Written Work is a battle too');
  assert.deepEqual(v.raidPlan, { ww: 4, pt: 2 });
  ws.api.saveRaidPlan({ requestId: req(), classId: r.classId, ww: 3, pt: 1 });
  assert.deepEqual(ws.api.getClassView({ classId: r.classId }).raidPlan, { ww: 3, pt: 1 });
  assert.throws(() => ws.api.saveRaidPlan({ requestId: req(), classId: r.classId, ww: 0, pt: 1 }), /1 to 12/);
  const d = ws.api.getDisplayData({ classId: r.classId });
  assert.ok(d.raid.battles[0].hits[0].damage > 0);
  assert.deepEqual(d.raid.battles[0].resting, [v0.students[1].id]);
  assert.equal(JSON.stringify(d).includes('"score"'), false, 'no scores on the projector');
  assert.equal(d.display.raidNumbers, true, 'damage numbers shown by default');
  ws.api.saveDisplaySettings({ display: { leaderboard: true, names: 'short', raidNumbers: false }, raidSeenId: id });
  const d2 = ws.api.getDisplayData({ classId: r.classId });
  assert.equal(d2.display.raidNumbers, false);
  assert.equal(d2.raidSeen[id], true);
});
