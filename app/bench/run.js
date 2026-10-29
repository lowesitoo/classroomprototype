/*
 * Benchmark the hot paths of score entry against a synthetic ~600-pupil school.
 *   node bench/run.js            (prints a table; uses a temp database)
 * Measures what the app actually does per keystroke and per save.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const E = require('../src/js/engine.js');
const Store = require('../db/store.js');
const { buildRewardedSchool } = require('./synthetic.js');

function time(fn, runs) {
  fn(); // warm-up
  const t = [];
  for (let i = 0; i < runs; i++) { const s = performance.now(); fn(); t.push(performance.now() - s); }
  t.sort((a, b) => a - b);
  return { median: t[Math.floor(t.length / 2)], max: t[t.length - 1], runs };
}

const school = buildRewardedSchool();
const { state } = school;
const target = state.assessments.find((a) => a.kind === 'score' && a.id.startsWith('s0w37')); // last week, section 0
const sids = Object.keys(state.results[target.id]);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cq-bench-'));
const store = Store.open(path.join(dir, 'bench.db'));
store.save(state);

const rows = [];
const add = (name, r, note) => rows.push({ name, median: r.median.toFixed(1), max: r.max.toFixed(1), runs: r.runs, note: note || '' });

// 1) Per-keystroke preview (what scores.mount → previewTargets does today: full computeTargets on a shadow state).
add('Preview targets (per keystroke)', time(() => {
  const shadow = Object.assign({}, state, { results: Object.assign({}, state.results, { [target.id]: state.results[target.id] }) });
  if (E.computeTargets.length >= 2 && E.scopeFor) E.computeTargets(shadow, { sids: new Set(sids) });
  else E.computeTargets(shadow);
}, 5), E.scopeFor ? 'scoped to the assessment\'s pupils' : 'full history');

// 2) Reward processing for one corrected score (reconcile).
let flip = 0;
add('Reconcile after 1 score edit', time(() => {
  state.results[target.id][sids[0]].score = (flip++ % 2) ? 12 : 13;
  if (E.scopeFor) E.reconcile(state, { assessmentId: target.id }, E.scopeFor(state, target.id));
  else E.reconcile(state, { assessmentId: target.id });
}, 5), E.scopeFor ? 'affected pupils only' : 'all pupils');

// 3) Draft autosave (every keystroke today: whole state through IPC + full DB write).
add('Draft autosave: IPC clone', time(() => structuredClone(store.savePatch ? { kv: { drafts: { [target.id]: { max: 20, rows: {} } } } } : state), 5),
  store.savePatch ? 'patch only' : 'whole state');
add('Draft autosave: DB write', time(() => {
  if (store.savePatch) store.savePatch({ kv: { drafts: { [target.id]: { max: 20, rows: {} } } } });
  else store.save(state);
}, 5), store.savePatch ? 'patch' : 'full rewrite');

// 4) Saving one assessment's results (DB side).
add('Save results: DB write', time(() => {
  if (store.savePatch) store.savePatch({ assessments: [target], results: { [target.id]: state.results[target.id] }, ledger: state.ledger.slice(-10), ledgerStart: state.ledger.length - 10, batches: state.batches.slice(-1), batchStart: state.batches.length - 1 });
  else store.save(state);
}, 5), store.savePatch ? 'patch' : 'full rewrite');

// 5) Load (app start / other window reload).
add('Load whole database', time(() => store.load(), 3));

store.close();
const sizeMb = (fs.statSync(path.join(dir, 'bench.db')).size / 1e6).toFixed(1);
fs.rmSync(dir, { recursive: true, force: true });

const n = (o) => Object.keys(o).length;
console.log(`Synthetic school: ${state.students.length} pupils · ${state.assessments.length} assessments · ` +
  `${Object.values(state.results).reduce((x, r) => x + n(r), 0)} results · ${state.ledger.length} ledger rows · DB ${sizeMb} MB`);
console.log(`Initial full reward pass for the year: ${(school.seedMs / 1000).toFixed(1)} s · Node ${process.versions.node} · ${os.cpus()[0].model}`);
console.table(rows);
