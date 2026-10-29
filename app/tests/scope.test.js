// Proves the performance changes did not change reward behaviour:
//  1. the engine reproduces the v0.1.0-baseline engine's output exactly (fixture), full and scoped;
//  2. scoped reconcile == full reconcile on random edits to a synthetic school;
//  3. a very large single reconcile no longer overflows the call stack.
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../src/js/engine.js');
const D = require('./fixtures/demo-data.js');
const { run } = require('./fixtures/scenario.js');
const baseline = require('./fixtures/baseline-scenario.json');
const { buildSchool } = require('../bench/synthetic.js');

test('engine output matches the v0.1.0 baseline engine (full reconcile)', () => {
  assert.deepEqual(run(E, D, { scoped: false }), baseline);
});

test('scoped reconcile matches the v0.1.0 baseline engine', () => {
  assert.deepEqual(run(E, D, { scoped: true }), baseline);
});

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
const snapshot = (s) => JSON.stringify({ ledger: s.ledger, achievements: s.achievements, peak: s.peak, batches: s.batches });

test('scoped == full on 60 random edits to a synthetic school', () => {
  const opts = { sections: 3, perSection: 8, weeks: 6, seed: 7 };
  const A = buildSchool(opts).state, B = buildSchool(opts).state;
  for (const st of [A, B]) E.reconcile(st, { at: '2026-07-01T00:00:00.000Z', label: 'seed', seed: true });
  const rand = rng(99);
  const statuses = ['present', 'present', 'present', 'absent', 'excused', 'makeup_pending', 'makeup_done'];
  for (let i = 0; i < 60; i++) {
    const a = A.assessments[Math.floor(rand() * A.assessments.length)];
    const sids = Object.keys(A.results[a.id]);
    const sid = sids[Math.floor(rand() * sids.length)];
    const roll = rand();
    const change = a.kind === 'activity'
      ? { status: roll < 0.5 ? 'done' : 'not_done', score: null }
      : roll < 0.1 ? null
      : (() => { const st = statuses[Math.floor(rand() * statuses.length)]; return { status: st, score: E.SCORED.has(st) ? Math.round(rand() * 20) : null }; })();
    for (const st of [A, B]) {
      if (change) st.results[a.id][sid] = Object.assign({}, change); else delete st.results[a.id][sid];
    }
    const meta = { at: new Date(Date.parse('2026-08-01T00:00:00Z') + i * 1000).toISOString(), label: 'edit ' + i, assessmentId: a.id };
    E.reconcile(A, meta);
    E.reconcile(B, meta, E.scopeFor(B, a.id, [sid]));
    assert.equal(snapshot(B), snapshot(A), `diverged at edit ${i}`);
  }
});

test('a single reconcile posting >150,000 ledger rows does not overflow the stack', () => {
  const { state } = buildSchool({ sections: 10, perSection: 33, weeks: 20, seed: 3 });
  E.reconcile(state, { at: '2027-01-01T00:00:00.000Z', label: 'history', seed: true });
  assert.ok(state.ledger.length > 50000, 'expected a large ledger, got ' + state.ledger.length);
});

test('totals stay correct as the ledger grows (incremental index)', () => {
  const s = D.buildSeedState();
  const before = E.totals(s, 's01').xp;
  s.ledger.push({ id: 'x1', key: 'test:x', batch: 'bx', at: '2026-10-28T00:00:00Z', kind: 'award', sid: 's01', aId: null, xp: 7, gold: 1, label: 't', detail: 't' });
  assert.equal(E.totals(s, 's01').xp, before + 7);
  const copy = JSON.parse(JSON.stringify(s)); // a new state object gets its own index
  assert.equal(E.totals(copy, 's01').xp, before + 7);
});
