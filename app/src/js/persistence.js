/*
 * Builds incremental save patches from the in-memory state (renderer side).
 * Loaded in the browser as window.Persistence and in Node tests via require().
 *
 * A tracker remembers how many ledger rows and save reports (batches) are already
 * written; each patch carries the explicitly changed records plus anything appended
 * since. Ledger and achievement inserts are idempotent, so re-sending is safe.
 */
(function (root) {
  'use strict';

  function createTracker() {
    let ledger = 0, batches = 0;
    return {
      markSaved(state) { ledger = state.ledger.length; batches = state.batches.length; },
      /** Undo a markSaved after a failed write so the rows are sent again. */
      rewind(to) { ledger = Math.min(ledger, to.ledger); batches = Math.min(batches, to.batches); },
      position() { return { ledger, batches }; },
      /**
       * spec: { students:[…], assessments:[…], results:[assessmentId…], kv:[key…], quiet }
       * Returns { patch, previous } and marks the state as saved.
       */
      build(state, spec) {
        spec = spec || {};
        const patch = {};
        if (spec.quiet) patch.quiet = true;
        if (spec.students) patch.students = spec.students;
        if (spec.assessments) patch.assessments = spec.assessments;
        if (spec.results) patch.results = Object.fromEntries(spec.results.map((id) => [id, state.results[id] || {}]));
        if (spec.kv) patch.kv = Object.fromEntries(spec.kv.map((k) => [k, state[k] === undefined ? null : state[k]]));
        const previous = { ledger, batches };
        if (state.ledger.length > ledger) { patch.ledger = state.ledger.slice(ledger); patch.ledgerStart = ledger; }
        if (state.batches.length > batches) {
          patch.batches = state.batches.slice(batches);
          patch.batchStart = batches;
          patch.achievements = patch.batches.flatMap((b) => b.achievements.map((x) =>
            Object.assign({ sid: x.sid, id: x.id }, state.achievements[x.sid][x.id])));
        }
        this.markSaved(state);
        return { patch, previous };
      },
    };
  }

  const Persistence = { createTracker };
  if (typeof module !== 'undefined' && module.exports) module.exports = Persistence;
  else root.Persistence = Persistence;
})(typeof window !== 'undefined' ? window : globalThis);
