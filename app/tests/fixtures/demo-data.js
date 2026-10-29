/*
 * TEST FIXTURE ONLY — the fictional 0.1 demo class. Never bundled into the desktop app (Phase B, D8).
 * Fictional demo data. Nothing here is real.
 * buildSeedState() replays the term's saved assessments through the real engine,
 * so the history, ledger, achievements and level-ups on screen are all derived.
 */
(function (root) {
  'use strict';
  const Engine = root.Engine || (typeof require !== 'undefined' ? require('../../src/js/engine.js') : null);

  const CLASS_INFO = {
    name: 'Grade 4 · Sunflower Guild',
    teacher: 'Ms. Rivera',
    term: 'Quarter 2',
    // Class goal: XP earned together this quarter (imported Term 1 XP does not count).
    quest: { name: 'Wake the Sleeping Dragon', goal: 8000, reward: 'Class story-and-games afternoon' },
  };

  // Assessments in date order. kind: 'score' (numeric) or 'activity' (completion).
  const ASSESSMENTS = [
    { id: 'mq1', title: 'Math Quiz 1 · Place Value', subject: 'Math', category: 'Quiz', kind: 'score', max: 20, date: '2026-09-08' },
    { id: 'sp1', title: 'Spelling Test 1', subject: 'English', category: 'Spelling Test', kind: 'score', max: 25, date: '2026-09-11' },
    { id: 'sc1', title: 'Science Check 1 · Plants', subject: 'Science', category: 'Quick Check', kind: 'score', max: 10, date: '2026-09-16' },
    { id: 'hw1', title: 'Reading Log · Week 3', subject: 'English', category: 'Homework', kind: 'activity', date: '2026-09-19' },
    { id: 'mq2', title: 'Math Quiz 2 · Addition & Subtraction', subject: 'Math', category: 'Quiz', kind: 'score', max: 20, date: '2026-09-23' },
    { id: 'sp2', title: 'Spelling Test 2', subject: 'English', category: 'Spelling Test', kind: 'score', max: 25, date: '2026-09-29' },
    { id: 'mut', title: 'Math Unit Test 1 · Numbers', subject: 'Math', category: 'Unit Test', kind: 'score', max: 50, date: '2026-10-02' },
    { id: 'hw2', title: 'Reading Log · Week 4', subject: 'English', category: 'Homework', kind: 'activity', date: '2026-10-03' },
    { id: 'sc2', title: 'Science Check 2 · Water Cycle', subject: 'Science', category: 'Quick Check', kind: 'score', max: 10, date: '2026-10-07' },
    { id: 'mq3', title: 'Math Quiz 3 · Multiplication', subject: 'Math', category: 'Quiz', kind: 'score', max: 20, date: '2026-10-14' },
    { id: 'hw3', title: 'Math Practice Sheet · Week 5', subject: 'Math', category: 'Homework', kind: 'activity', date: '2026-10-17' },
    { id: 'sp3', title: 'Spelling Test 3', subject: 'English', category: 'Spelling Test', kind: 'score', max: 25, date: '2026-10-21' },
    { id: 'sc3', title: 'Science Check 3 · Animal Habitats', subject: 'Science', category: 'Quick Check', kind: 'score', max: 10, date: '2026-10-23' },
    // Not yet entered — used for the live demo.
    { id: 'mq4', title: 'Math Quiz 4 · Fractions', subject: 'Math', category: 'Quiz', kind: 'score', max: 20, date: '2026-10-28', pending: true },
    { id: 'hw4', title: 'Reading Log · Week 6', subject: 'English', category: 'Homework', kind: 'activity', date: '2026-10-28', pending: true },
  ];
  const COLS = ASSESSMENTS.map((a) => a.id);

  // Codes: number = score · A absent · E excused · M make-up pending · X not assessed · Y done · N not done
  // Columns follow ASSESSMENTS order; the last two (mq4, hw4) are the demo "Fill demo scores" values.
  // archetype: knight | mage | ranger | healer | brawler | inventor     skin: 0–4     hairStyle: 0 short · 1 long · 2 puffs · 3 spiky
  //                     id     name               arch        skin hair       style carryXp gold   mq1 sp1 sc1 hw1 mq2 sp2 mut hw2 sc2 mq3 hw3 sp3 sc3   mq4 hw4
  const ROSTER = [
    ['s01', 'Amara Okafor',    'mage',     4, '#1b1b1b', 2, 1925,  160, '19 24 10 Y 20 25 48 Y 10 19 Y 24 10  20 Y'],
    ['s02', 'Bea Santos',      'healer',   2, '#3b2417', 1,  664,   55, '16 21 8 Y 17 22 41 Y 9 17 Y 22 9  18 Y'],
    ['s03', 'Caleb Nguyen',    'ranger',   1, '#141414', 0,  329,   27, '14 18 7 Y 15 17 36 N 7 15 Y 19 8  16 Y'],
    ['s04', 'Diego Ramos',     'knight',   3, '#5a3a22', 3,    0,    0, '11 15 6 N 12 14 30 Y A 12 N 15 6  13 N'],
    ['s05', 'Elif Yilmaz',     'inventor', 1, '#8a3b1d', 1,  956,   80, '18 23 9 Y 18 24 45 Y 9 18 Y 23 9  19 Y'],
    ['s06', 'Finn O\'Brien',   'ranger',   0, '#c2562a', 0,  121,   10, '13 17 E Y E 18 34 Y E 14 Y 18 7  15 Y'],
    ['s07', 'Hana Sato',       'healer',   1, '#101010', 1, 1625,  135, '20 24 10 Y 19 25 49 Y 10 20 Y 25 10  19 Y'],
    ['s08', 'Isla Reyes',      'mage',     2, '#2e1c12', 2,   71,    6, '12 16 6 Y 13 18 35 Y 7 15 Y 20 8  17 Y'],
    ['s09', 'Jonah Park',      'brawler',  1, '#161616', 3,  197,   16, '15 19 8 Y 14 19 A Y 8 16 N 20 8  15 Y'],
    ['s10', 'Kiko Dela Cruz',  'inventor', 2, '#1a1a1a', 0,   38,    3, '7 12 4 N 8 13 22 Y 5 10 Y 15 6  16 Y'],
    ['s11', 'Leila Haddad',    'knight',   2, '#2a1a10', 1, 2874,  240, '19 25 10 Y 20 24 50 Y 10 20 Y 25 10  20 Y'],
    ['s12', 'Mateo Cruz',      'brawler',  3, '#4a2e1a', 0,  547,   46, '16 20 8 Y 16 20 40 Y 8 17 Y 21 9  17 Y'],
    ['s13', 'Nia Johnson',     'healer',   4, '#121212', 2,    0,    0, 'X X X X X X X X X X X 19 8  15 Y'],
    ['s14', 'Omar Siddiqui',   'knight',   3, '#151515', 0,  442,   37, '15 18 7 Y 15 19 38 Y 8 16 Y M 8  16 Y'],
    ['s15', 'Priya Raman',     'mage',     3, '#0f0f0f', 1, 1110,   93, '18 22 9 Y 18 23 44 Y 9 18 Y 23 9  18 Y'],
    ['s16', 'Theo Lindqvist',  'brawler',  0, '#e3b85c', 3,  261,   22, '8 15 6 Y 10 16 24 Y 6 13 Y 17 7  18 Y'],
  ];

  const CODE_STATUS = { A: 'absent', E: 'excused', M: 'makeup_pending', X: 'not_assessed', Y: 'done', N: 'not_done' };

  function parseCell(code, a) {
    if (/^\d/.test(code)) return { status: 'present', score: Number(code) };
    const status = CODE_STATUS[code];
    if (a.kind === 'activity' && status === 'not_assessed') return null;
    return { status, score: null };
  }

  function buildSeedState() {
    const students = ROSTER.map(([id, name, archetype, skin, hair, hairStyle]) => {
      const parts = name.split(' ');
      return { id, name, displayName: parts[0] + ' ' + parts[parts.length - 1][0] + '.', archetype, skin, hair, hairStyle };
    });
    const state = {
      version: 1,
      classInfo: JSON.parse(JSON.stringify(CLASS_INFO)),
      students,
      assessments: ASSESSMENTS.map((a) => Object.assign({ finalized: false }, a)),
      results: {},
      ledger: [],
      achievements: {},
      batches: [],
      peak: {},
      drafts: {},
      demoScores: {},
      display: { leaderboard: true, names: 'short' },
      lastBatchId: null,
    };

    // Term 1 progress imported as one ledger entry per pupil (demo scaffolding).
    const at0 = '2026-08-31T08:00:00.000Z';
    state.batches.push({ id: 'b1', at: at0, label: 'Term 1 progress imported', seed: true, entries: [], xp: 0, gold: 0,
      awards: 0, adjustments: 0, alreadyRewarded: 0, achievements: [], levelUps: [], levelDowns: [], unlocks: [] });
    ROSTER.forEach(([id, , , , , , carryXp, carryGold]) => {
      if (!carryXp) return;
      state.ledger.push({ id: 'b1-' + id, key: 'carry:' + id, batch: 'b1', at: at0, kind: 'award', sid: id, aId: null,
        xp: carryXp, gold: carryGold, label: 'Imported progress', detail: 'XP and gold carried over from Term 1' });
      state.peak[id] = Engine.levelInfo(carryXp).level;
    });

    // Fill result cells and demo values.
    ROSTER.forEach(([id, , , , , , , , cells]) => {
      cells.trim().split(/\s+/).forEach((code, i) => {
        const a = ASSESSMENTS[i];
        const r = parseCell(code, a);
        if (!r) return;
        if (a.pending) { (state.demoScores[a.id] = state.demoScores[a.id] || {})[id] = r; return; }
        (state.results[a.id] = state.results[a.id] || {})[id] = r;
      });
    });

    // Replay each saved assessment through the engine in date order.
    for (const a of state.assessments) {
      if (a.pending) continue;
      a.finalized = true;
      Engine.reconcile(state, { at: a.date + 'T15:30:00.000Z', label: a.title, assessmentId: a.id, seed: true });
    }
    return state;
  }

  const Data = { CLASS_INFO, ASSESSMENTS, ROSTER, COLS, buildSeedState };
  if (typeof module !== 'undefined' && module.exports) module.exports = Data;
  else root.Data = Data;
})(typeof window !== 'undefined' ? window : globalThis);
