// Incremental (patch) saves must produce exactly the same database as full saves,
// and the store must refuse malformed data from the renderer.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const E = require('../src/js/engine.js');
const D = require('./fixtures/demo-data.js');
const P = require('../src/js/persistence.js');
const Store = require('../db/store.js');

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cq-patch-')), 'db.db');

/** Replays what app.js does for each kind of teacher action, saving with patches. */
function teacherSession(store) {
  const state = D.buildSeedState();
  store.save(state);
  const tracker = P.createTracker();
  tracker.markSaved(state);
  const persist = (spec) => store.savePatch(tracker.build(state, spec).patch);
  const saveResults = (aId, mutate) => {
    const a = state.assessments.find((x) => x.id === aId);
    const previous = Object.keys(state.results[aId] || {});
    mutate();
    a.finalized = true; a.pending = false;
    const b = E.reconcile(state, { at: '2026-10-29T10:00:00.000Z', label: a.title, assessmentId: aId }, E.scopeFor(state, aId, previous));
    Object.assign(b, { live: true, mode: 'first', blank: 0 });
    state.lastBatchId = b.id;
    delete state.drafts[aId];
    persist({ assessments: [a], results: [aId], kv: ['peak', 'lastBatchId', 'drafts'] });
  };

  state.drafts.mq4 = { max: 20, rows: { s01: { status: 'present', raw: '1' } }, dirty: true };
  persist({ kv: ['drafts'], quiet: true });                        // draft autosave
  saveResults('mq4', () => { state.results.mq4 = JSON.parse(JSON.stringify(state.demoScores.mq4)); });
  saveResults('mq4', () => { state.results.mq4.s16.score = 12; }); // correction
  saveResults('sp3', () => { state.results.sp3.s14 = { status: 'makeup_done', score: 21 }; });
  const q = { id: 'qx', title: 'Filipino Quiz 1', subject: 'Filipino', category: 'Quiz', kind: 'score', max: 10, date: '2026-10-29', finalized: false, pending: true };
  state.assessments.push(q);
  persist({ assessments: [q] });                                   // quick assessment
  state.students[3].archetype = 'mage';
  persist({ students: [state.students[3]] });                      // character change
  state.display.leaderboard = false;
  persist({ kv: ['display'] });                                    // projector toggle
  state.celebrated = state.celebrated || {}; // as app.js does before first use
  state.celebrated[state.lastBatchId] = true;
  persist({ kv: ['celebrated'] });
  return state;
}

// load() returns assessments in date order and always includes `pending`; compare independent of that.
const normalize = (s) => JSON.parse(JSON.stringify(Object.assign({}, s, {
  assessments: s.assessments.map((a) => Object.assign({ pending: false }, a)).sort((a, b) => (a.id < b.id ? -1 : 1)),
})));

test('patch saves give the same database as a full save of the same state', () => {
  const a = Store.open(tmp());
  const finalState = teacherSession(a);
  const viaPatches = a.load();
  const b = Store.open(tmp());
  b.save(finalState);
  assert.deepEqual(normalize(viaPatches), normalize(b.load()));
  assert.deepEqual(normalize(viaPatches), normalize(Object.assign({}, finalState, { version: 1 })));
  a.close(); b.close();
});

test('re-sending a patch never duplicates ledger rows or achievements', () => {
  const s = Store.open(tmp());
  const state = D.buildSeedState();
  s.save(state);
  const n = s.load().ledger.length;
  s.savePatch({ ledger: state.ledger.slice(0, 5), ledgerStart: 0 });
  s.savePatch({ achievements: [{ sid: 's01', id: 'first_steps', at: 'x', batch: 'y' }] });
  const back = s.load();
  assert.equal(back.ledger.length, n);
  assert.notEqual(back.achievements.s01.first_steps.at, 'x', 'existing achievement is never overwritten');
  s.close();
});

test('the store refuses malformed patches and writes nothing', () => {
  const s = Store.open(tmp());
  const state = D.buildSeedState();
  s.save(state);
  const before = JSON.stringify(s.load());
  const bad = [
    { evil: true },
    { kv: { notASetting: 1 } },
    { ledger: [{ id: 'x' }], ledgerStart: 0 },
    { ledger: [Object.assign({}, state.ledger[0], { id: 'new', xp: 1.5 })], ledgerStart: 999 },
    { results: { mq4: { s01: { status: 'present', score: -3 } } } },
    { results: { mq4: { s01: { status: 'present', score: NaN } } } },
    { assessments: [{ id: 'z', title: 'z', subject: 'Math', category: 'Quiz', kind: 'essay', date: '2026-01-01' }] },
    { students: [{ id: 's99' }] },
    'not an object',
  ];
  for (const p of bad) assert.throws(() => s.savePatch(p), /invalid data/i, JSON.stringify(p));
  assert.equal(JSON.stringify(s.load()), before);
  s.close();
});
