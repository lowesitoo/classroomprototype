/*
 * A scripted sequence of teacher actions on the demo class, used to prove that engine
 * changes keep identical results. run(Engine, Data, { scoped }) returns a compact,
 * comparable summary of everything the engine wrote.
 */
'use strict';

function run(E, D, opts) {
  const scoped = !!(opts && opts.scoped);
  const s = D.buildSeedState();
  let clock = Date.parse('2026-10-28T09:00:00.000Z');
  const save = (aId, mutate) => {
    const before = Object.keys(s.results[aId] || {});
    mutate();
    const a = s.assessments.find((x) => x.id === aId);
    a.finalized = true;
    clock += 60e3;
    const meta = { at: new Date(clock).toISOString(), label: a.title, assessmentId: aId };
    return scoped ? E.reconcile(s, meta, E.scopeFor(s, aId, before)) : E.reconcile(s, meta);
  };

  save('mq4', () => { s.results.mq4 = JSON.parse(JSON.stringify(s.demoScores.mq4)); });   // first save
  save('mq4', () => {});                                                                   // re-save: nothing new
  save('mq4', () => { s.results.mq4.s16.score = 12; });                                    // correction down
  save('mq4', () => { s.results.mq4.s16.score = 19; s.results.mq4.s01.score = 15; });     // two corrections
  save('mq4', () => { s.results.mq4.s05 = { status: 'excused', score: null }; });          // scored → excused (reversal)
  save('mq4', () => { delete s.results.mq4.s09; });                                        // result removed
  save('sp3', () => { s.results.sp3.s14 = { status: 'makeup_done', score: 21 }; });        // make-up completed
  save('mq3', () => { s.results.mq3.s10.score = 20; });                                    // edit an older quiz (affects later bonuses)
  save('hw4', () => { s.results.hw4 = JSON.parse(JSON.stringify(s.demoScores.hw4)); });   // completion activity
  save('hw4', () => { s.results.hw4.s02 = { status: 'not_done', score: null }; });

  return {
    ledger: s.ledger.map((e) => [e.id, e.key, e.kind, e.sid, e.aId, e.xp, e.gold, e.label, e.detail].join('|')),
    achievements: s.achievements,
    peak: s.peak,
    batches: s.batches.map((b) => ({ id: b.id, xp: b.xp, gold: b.gold, awards: b.awards, adjustments: b.adjustments,
      alreadyRewarded: b.alreadyRewarded, achievements: b.achievements, levelUps: b.levelUps, levelDowns: b.levelDowns, unlocks: b.unlocks.map((u) => u.sid + ':' + u.level) })),
    totals: s.students.map((st) => [st.id, E.totals(s, st.id).xp, E.totals(s, st.id).gold]),
  };
}

module.exports = { run };
