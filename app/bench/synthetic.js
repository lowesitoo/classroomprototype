/*
 * Synthetic school for benchmarks and scale tests. Deterministic, fictional, no real names.
 * Default: 18 sections × ~33 pupils (≈600), 38 weeks × (4 scored + 3 activities) per section.
 * Uses the current single-class state shape: every assessment carries results only for one section's pupils.
 */
'use strict';
const E = require('../src/js/engine.js');

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

function buildSchool(opts) {
  const o = Object.assign({ sections: 18, perSection: 33, weeks: 38, scoredPerWeek: 4, activitiesPerWeek: 3, seed: 42 }, opts);
  const rand = rng(o.seed);
  const arch = ['knight', 'mage', 'ranger', 'healer', 'brawler', 'inventor'];
  const students = [], sectionOf = {};
  for (let c = 0; c < o.sections; c++) for (let i = 0; i < o.perSection; i++) {
    const id = `p${String(c).padStart(2, '0')}${String(i).padStart(2, '0')}`;
    students.push({ id, name: `Pupil ${c + 1}-${i + 1}`, displayName: `P${c + 1}-${i + 1}`, archetype: arch[(c + i) % 6], skin: i % 5, hair: '#222222', hairStyle: i % 4 });
    sectionOf[id] = c;
  }
  const ability = Object.fromEntries(students.map((s) => [s.id, 0.35 + rand() * 0.6]));
  const subjects = [['Math', 'Quiz'], ['English', 'Spelling Test'], ['Science', 'Quick Check'], ['Filipino', 'Quiz']];
  const assessments = [], results = {};
  const start = Date.parse('2026-06-15T00:00:00Z');
  for (let w = 0; w < o.weeks; w++) for (let c = 0; c < o.sections; c++) {
    const date = new Date(start + w * 7 * 864e5 + c * 1000).toISOString().slice(0, 10);
    const members = students.filter((s) => sectionOf[s.id] === c);
    for (let k = 0; k < o.scoredPerWeek; k++) {
      const [subject, category] = subjects[k % subjects.length];
      const id = `s${c}w${w}k${k}`;
      assessments.push({ id, title: `${subject} ${category} W${w + 1}`, subject, category, kind: 'score', max: 20, date, finalized: true });
      results[id] = {};
      for (const s of members) {
        const roll = rand();
        if (roll < 0.04) results[id][s.id] = { status: 'absent', score: null };
        else if (roll < 0.05) results[id][s.id] = { status: 'excused', score: null };
        else results[id][s.id] = { status: 'present', score: Math.max(0, Math.min(20, Math.round(20 * (ability[s.id] + (w / o.weeks) * 0.1 + (rand() - 0.5) * 0.3)))) };
      }
    }
    for (let k = 0; k < o.activitiesPerWeek; k++) {
      const id = `a${c}w${w}k${k}`;
      assessments.push({ id, title: `Activity W${w + 1}.${k + 1}`, subject: subjects[k % 4][0], category: 'Homework', kind: 'activity', date, finalized: true });
      results[id] = {};
      for (const s of members) results[id][s.id] = { status: rand() < 0.85 ? 'done' : 'not_done', score: null };
    }
  }
  const state = {
    version: 1, classInfo: { name: 'Synthetic School', teacher: 'Test', term: 'Year', quest: { name: 'Q', goal: 1, reward: 'r' } },
    students, assessments, results, ledger: [], achievements: {}, batches: [], peak: {}, drafts: {}, demoScores: {},
    display: { leaderboard: true, names: 'short' }, lastBatchId: null, celebrated: {},
  };
  return { state, sectionOf, opts: o };
}

/** Build the school and reward its history one week at a time (as the app accumulates it). */
function buildRewardedSchool(opts) {
  const school = buildSchool(opts);
  const { state } = school;
  const byDate = {};
  for (const a of state.assessments) { a.finalized = false; (byDate[a.date.slice(0, 7) + 'w' + Math.floor(Number(a.date.slice(8)) / 7)] = byDate[a.date.slice(0, 7) + 'w' + Math.floor(Number(a.date.slice(8)) / 7)] || []).push(a); }
  const t0 = performance.now();
  for (const key of Object.keys(byDate).sort()) {
    byDate[key].forEach((a) => (a.finalized = true));
    E.reconcile(state, { at: byDate[key][0].date + 'T15:00:00.000Z', label: 'week ' + key, assessmentId: null, seed: true });
  }
  school.seedMs = performance.now() - t0;
  return school;
}

module.exports = { buildSchool, buildRewardedSchool };
