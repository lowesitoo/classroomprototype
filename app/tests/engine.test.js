// Run with: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../src/js/engine.js');
const D = require('./fixtures/demo-data.js');

function tinyState() {
  return {
    students: [{ id: 'a' }, { id: 'b' }],
    assessments: [
      { id: 'q1', subject: 'Math', category: 'Quiz', kind: 'score', max: 20, date: '2026-01-01', title: 'Q1', finalized: true },
      { id: 'q2', subject: 'Math', category: 'Quiz', kind: 'score', max: 20, date: '2026-01-08', title: 'Q2', finalized: true },
    ],
    results: { q1: { a: { status: 'present', score: 10 }, b: { status: 'absent', score: null } }, q2: {} },
    ledger: [], achievements: {}, batches: [], peak: {},
  };
}
const xpOf = (s, sid) => E.totals(s, sid).xp;

test('base XP formula boundaries', () => {
  assert.equal(E.baseXp(0), 10);
  assert.equal(E.baseXp(0.5), 30);
  assert.equal(E.baseXp(0.75), 40);
  assert.equal(E.baseXp(1), 50);
  assert.equal(E.pct(25, 20), 1, 'percentage is capped at 100%');
});

test('coin bands', () => {
  assert.deepEqual([0, 0.49, 0.5, 0.69, 0.7, 0.85, 0.94, 0.95, 1].map(E.coinsFor), [1, 1, 2, 2, 3, 4, 4, 5, 5]);
});

test('score validation', () => {
  assert.equal(E.validateScore('', 20).value, null);
  assert.equal(E.validateScore('21', 20).ok, false);
  assert.equal(E.validateScore('-1', 20).ok, false);
  assert.equal(E.validateScore('abc', 20).ok, false);
  assert.equal(E.validateScore('20', 20).value, 20);
});

test('level thresholds', () => {
  assert.equal(E.levelInfo(99).level, 1);
  assert.equal(E.levelInfo(100).level, 2);
  assert.equal(E.levelInfo(3199).level, 9);
  assert.equal(E.levelInfo(3200).level, 10);
});

test('absent pupils earn nothing and lose nothing', () => {
  const s = tinyState();
  E.reconcile(s, { assessmentId: 'q1' });
  assert.equal(xpOf(s, 'b'), 0);
  assert.ok(xpOf(s, 'a') > 0);
});

test('improvement bonus at exactly +10 points (float-safe)', () => {
  const s = tinyState();
  s.results.q1.a.score = 10; // 50%
  s.results.q2.a = { status: 'present', score: 12 }; // 60%
  const t = E.computeTargets(s);
  assert.ok(t.has('res:q2:a:improve'));
});

test('re-saving the same results posts nothing', () => {
  const s = tinyState();
  E.reconcile(s, { assessmentId: 'q1' });
  const n = s.ledger.length;
  const b = E.reconcile(s, { assessmentId: 'q1' });
  assert.equal(s.ledger.length, n);
  assert.equal(b.alreadyRewarded, 1);
});

test('editing a score posts only the difference', () => {
  const s = tinyState();
  E.reconcile(s, { assessmentId: 'q1' });
  const before = xpOf(s, 'a'); // 30 base + 10 First Steps
  s.results.q1.a.score = 18;
  const b = E.reconcile(s, { assessmentId: 'q1' });
  assert.equal(xpOf(s, 'a') - before, 16);
  assert.equal(b.adjustments, 1);
  assert.equal(b.achievements.length, 0, 'First Steps is not awarded twice');
});

test('changing a result to excused reverses its reward with a ledger entry', () => {
  const s = tinyState();
  E.reconcile(s, { assessmentId: 'q1' });
  s.results.q1.a = { status: 'excused', score: null };
  const b = E.reconcile(s, { assessmentId: 'q1' });
  assert.equal(b.adjustments, 1);
  assert.equal(s.ledger.filter((e) => e.kind === 'reversal').length, 1);
});

test('demo seed builds and the demo save levels up pupils', () => {
  const s = D.buildSeedState();
  s.results.mq4 = s.demoScores.mq4;
  s.assessments.find((a) => a.id === 'mq4').finalized = true;
  const b = E.reconcile(s, { assessmentId: 'mq4' });
  assert.ok(b.levelUps.length >= 3);
  assert.equal(E.reconcile(s, { assessmentId: 'mq4' }).entries.length, 0);
});
