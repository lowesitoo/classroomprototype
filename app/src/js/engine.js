/*
 * Reward engine — pure functions, no DOM.
 * Loaded in the browser as window.Engine, and in Node (tests) via require().
 *
 * Core idea: rewards are never "granted" directly. computeTargets() derives what
 * every finalized result SHOULD be worth; reconcile() compares that with what the
 * ledger already holds (per idempotency key) and posts only the difference.
 * Re-saving therefore posts nothing, and editing a score posts an adjustment.
 */
(function (root) {
  'use strict';

  // ---- Prototype defaults (provisional — see README) -----------------------
  const RULES = {
    baseMin: 10,              // Base XP = 10 + round(40 × score%)
    baseRange: 40,
    improveThreshold: 0.10,   // +10 percentage points vs most recent comparable
    improveXp: 5,
    improveGold: 1,
    personalBestXp: 5,
    activityXp: 5,            // completion activities (homework, reading log…)
    activityGold: 0,
    coinBands: [[0.95, 5], [0.85, 4], [0.70, 3], [0.50, 2], [0, 1]],
  };

  const LEVELS = [
    { level: 1, xp: 0, title: 'Rookie' },
    { level: 2, xp: 100, title: 'Learner' },
    { level: 3, xp: 250, title: 'Adventurer' },
    { level: 4, xp: 450, title: 'Pathfinder' },
    { level: 5, xp: 700, title: 'Apprentice Hero' },
    { level: 6, xp: 1000, title: 'Guardian' },
    { level: 7, xp: 1400, title: 'Champion' },
    { level: 8, xp: 1900, title: 'Elite Hero' },
    { level: 9, xp: 2500, title: 'Master Hero' },
    { level: 10, xp: 3200, title: 'Legendary Hero' },
  ];

  // Cosmetic unlock gained on reaching each level (rendered by art.js).
  const UNLOCKS = {
    2: { id: 'scarf', name: 'Starter Scarf' },
    3: { id: 'cape', name: 'Adventurer Cape' },
    4: { id: 'trim', name: 'Gold-Trim Outfit' },
    5: { id: 'armor', name: 'Hero Armor & Upgraded Gear', major: true },
    6: { id: 'pauldrons', name: 'Guardian Shoulder Guards' },
    7: { id: 'aura', name: 'Champion Aura', major: true },
    8: { id: 'pet_charm', name: 'Pet Charm (a glowing charm for your pet)' },
    9: { id: 'sparkles', name: 'Starlight Sparkles' },
    10: { id: 'legend', name: 'Legendary Crown & Wings', major: true },
  };

  // Major visual evolution stages (a small reusable set keeps art production manageable).
  const STAGES = [
    { minLevel: 1, name: 'Rookie' },
    { minLevel: 3, name: 'Adventurer' },
    { minLevel: 5, name: 'Apprentice Hero' },
    { minLevel: 7, name: 'Champion' },
    { minLevel: 10, name: 'Legendary Hero' },
  ];

  const SCORE_STATUSES = [
    { id: 'present', label: 'Present', key: 'p' },
    { id: 'absent', label: 'Absent', key: 'a' },
    { id: 'excused', label: 'Excused', key: 'e' },
    { id: 'makeup_pending', label: 'Make-up pending', key: 'm' },
    { id: 'makeup_done', label: 'Make-up done', key: 'd' },
    { id: 'not_assessed', label: 'Not assessed', key: 'n' },
  ];
  const ACTIVITY_STATUSES = [
    { id: 'done', label: 'Completed' },
    { id: 'not_done', label: 'Not yet' },
    { id: 'excused', label: 'Excused' },
  ];
  // Only these statuses earn rewards or count in improvement comparisons.
  const SCORED = new Set(['present', 'makeup_done']);

  // xp > 0 achievements pay once; badge-only ones avoid double rewards for the same event.
  const ACHIEVEMENTS = [
    { id: 'first_steps', name: 'First Steps', desc: 'Finalize a first assessment result', xp: 10, glyph: '1', color: '#3fa7ff' },
    { id: 'getting_stronger', name: 'Getting Stronger', desc: 'Improve by 10+ points on a comparable assessment', xp: 0, note: 'Badge only — the improvement bonus already pays XP', glyph: '↑', color: '#2fbf71' },
    { id: 'personal_best', name: 'Personal Best', desc: 'Set a new personal best in a comparable category', xp: 0, note: 'Badge only — the personal-best bonus already pays XP', glyph: '★', color: '#f5a524' },
    { id: 'flawless', name: 'Flawless Quest', desc: 'Earn full marks on an assessment', xp: 0, glyph: '✦', color: '#e8459a' },
    { id: 'math_explorer', name: 'Math Explorer', desc: 'Complete 5 Mathematics assessments', xp: 10, glyph: '÷', color: '#7b5cff' },
    { id: 'wordsmith', name: 'Wordsmith', desc: 'Complete 5 English assessments', xp: 10, glyph: 'Aa', color: '#ff7a45' },
    { id: 'science_seeker', name: 'Science Seeker', desc: 'Complete 5 Science assessments', xp: 10, glyph: '⚗', color: '#13b5b1' },
    { id: 'prepared', name: 'Prepared Adventurer', desc: 'Complete 5 assigned homework activities', xp: 10, glyph: '✓', color: '#8bc34a' },
    { id: 'persistent', name: 'Persistent Hero', desc: 'Complete a make-up assessment', xp: 0, glyph: '⟳', color: '#c77dff' },
    { id: 'century', name: 'Century Club', desc: 'Earn 100 XP in total', xp: 0, glyph: '100', color: '#d4a017' },
    { id: 'level5', name: 'Level 5 Hero', desc: 'Reach Level 5', xp: 0, glyph: 'V', color: '#ff5d5d' },
    { id: 'legendary', name: 'Legendary Hero', desc: 'Reach Level 10', xp: 0, glyph: '♛', color: '#ffb300' },
  ];

  // ---- Small calculators ----------------------------------------------------
  function pct(score, max) {
    if (!(max > 0)) return 0;
    return Math.min(1, Math.max(0, score / max));
  }
  function baseXp(p) { return RULES.baseMin + Math.round(RULES.baseRange * p); }
  function coinsFor(p) {
    for (const [min, coins] of RULES.coinBands) if (p >= min - 1e-9) return coins;
    return 0;
  }
  function fmtPct(p) { return Math.round(p * 100) + '%'; }

  function levelInfo(xp) {
    let cur = LEVELS[0];
    for (const l of LEVELS) if (xp >= l.xp) cur = l;
    const next = LEVELS.find((l) => l.level === cur.level + 1) || null;
    const progress = next ? (xp - cur.xp) / (next.xp - cur.xp) : 1;
    return { level: cur.level, title: cur.title, floor: cur.xp, next: next ? next.xp : null, toNext: next ? next.xp - xp : 0, progress };
  }
  function stageFor(level) {
    let idx = 0;
    STAGES.forEach((s, i) => { if (level >= s.minLevel) idx = i; });
    return idx;
  }

  /** Validate a raw score cell. Blank is allowed (not entered yet). */
  function validateScore(raw, max) {
    const s = String(raw == null ? '' : raw).trim();
    if (s === '') return { ok: true, value: null };
    if (!/^\d+(\.\d+)?$/.test(s)) return { ok: false, error: 'Enter a number' };
    const v = Number(s);
    if (v < 0) return { ok: false, error: 'Below 0' };
    if (v > max) return { ok: false, error: 'Above max (' + max + ')' };
    return { ok: true, value: v };
  }

  function byDate(a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1; }

  // ---- Indexes (performance) ------------------------------------------------------
  // The ledger is append-only, so per-pupil totals and per-key sums can be kept
  // incrementally: an index is valid for a ledger array as long as it only grew.
  const ledgerIndexes = typeof WeakMap !== 'undefined' ? new WeakMap() : null;
  function ledgerIndex(ledger) {
    let ix = ledgerIndexes && ledgerIndexes.get(ledger);
    if (!ix || ix.n > ledger.length) {
      ix = { n: 0, totals: new Map(), sums: new Map(), sidsByAssessment: new Map() };
      if (ledgerIndexes) ledgerIndexes.set(ledger, ix);
    }
    for (; ix.n < ledger.length; ix.n++) {
      const e = ledger[ix.n];
      const t = ix.totals.get(e.sid) || { xp: 0, gold: 0 };
      t.xp += e.xp; t.gold += e.gold;
      ix.totals.set(e.sid, t);
      if (e.key.startsWith('res:')) {
        const cur = ix.sums.get(e.key) || { xp: 0, gold: 0, n: 0, sid: e.sid, aId: e.aId, label: e.label };
        cur.xp += e.xp; cur.gold += e.gold; cur.n++;
        ix.sums.set(e.key, cur);
      }
      if (e.aId) {
        if (!ix.sidsByAssessment.has(e.aId)) ix.sidsByAssessment.set(e.aId, new Set());
        ix.sidsByAssessment.get(e.aId).add(e.sid);
      }
    }
    return ix;
  }

  /**
   * Pupils whose rewards can change when assessment `aId` is saved: everyone with a
   * result now, everyone who had one before (`previousSids`), and everyone already
   * rewarded for it. Rewards depend only on a pupil's own results, so nobody else is affected.
   */
  function scopeFor(state, aId, previousSids) {
    const sids = new Set(Object.keys(state.results[aId] || {}));
    for (const sid of previousSids || []) sids.add(sid);
    for (const sid of ledgerIndex(state.ledger).sidsByAssessment.get(aId) || []) sids.add(sid);
    return { sids };
  }

  function inScope(scope, sid) { return !scope || scope.sids.has(sid); }

  function pushAll(arr, items) { for (const x of items) arr.push(x); } // avoids the argument limit of push.apply

  // ---- Target computation -----------------------------------------------------
  /**
   * Returns Map<key, target> for every reward that finalized results deserve.
   * Keys are stable per (assessment, student, component) — the idempotency key.
   * scope (optional): { sids: Set } — compute only these pupils (their full history).
   * Iteration order is the same as a full run (date order, then roster order).
   */
  // ---- Assessment types (DepEd Order No. 015, s. 2026) ------------------------------
  // The category of an assessment is one of these names. Older free-text categories ("Quiz",
  // "Homework"…) count as Written Work for term grades and earn normal (×1) rewards.
  // reward: XP/gold/snack multiplier, so bigger tasks earn more. part: share of the Exams component.
  const ASSESSMENT_TYPES = [
    { id: 'ww', name: 'Written Work', component: 'ww', reward: 1 },
    { id: 'pt', name: 'Performance Task', component: 'pt', reward: 2 },
    { id: 'st1', name: 'Summative Test 1', component: 'ex', part: 0.3, reward: 2 },
    { id: 'st2', name: 'Summative Test 2', component: 'ex', part: 0.3, reward: 2 },
    { id: 'te', name: 'Term Exam', component: 'ex', part: 0.4, reward: 3 },
  ];
  /** Type of an assessment from its category; null for older free-text categories. */
  function typeOf(a) { return ASSESSMENT_TYPES.find((t) => t.name === (a && a.category)) || null; }
  const rewardMult = (a) => (typeOf(a) || { reward: 1 }).reward;
  /** Improvement and personal bests compare like with like: the three exams compare with each other. */
  const compareGroup = (a) => { const t = typeOf(a); return t && t.component === 'ex' ? 'Exams' : a.category; };

  function computeTargets(state, scope) {
    const targets = new Map();
    const hist = {}; // `${sid}|${subject}|${category}` -> [{pct,title}]
    const finalized = state.assessments.filter((a) => a.finalized).sort(byDate);
    const order = new Map(state.students.map((s, i) => [s.id, i]));

    for (const a of finalized) {
      const res = state.results[a.id] || {};
      const sids = Object.keys(res).filter((sid) => order.has(sid) && inScope(scope, sid)).sort((x, y) => order.get(x) - order.get(y));
      for (const sid of sids) {
        const s = { id: sid };
        const r = res[s.id];
        const base = { sid: s.id, aId: a.id };

        if (a.kind === 'activity') {
          if (r.status === 'done') {
            targets.set(`res:${a.id}:${s.id}:activity`, Object.assign({}, base, {
              xp: RULES.activityXp, gold: RULES.activityGold, label: 'Activity completed',
              detail: `${a.title}: completed (+${RULES.activityXp} XP)`,
            }));
          }
          continue;
        }
        if (!SCORED.has(r.status) || r.score == null) continue;

        const p = pct(r.score, a.max);
        const m = rewardMult(a);
        const bx = baseXp(p) * m;
        const g = coinsFor(p) * m;
        targets.set(`res:${a.id}:${s.id}:base`, Object.assign({}, base, {
          xp: bx, gold: g, label: r.status === 'makeup_done' ? 'Make-up assessment reward' : 'Assessment reward',
          detail: `${r.score}/${a.max} → 10 + round(40 × ${fmtPct(p)})${m > 1 ? ` = ${baseXp(p)} × ${m} (${a.category})` : ''} = ${bx} XP, ${g} gold`, pct: p,
        }));

        const hk = `${s.id}|${a.subject}|${compareGroup(a)}`;
        const prior = hist[hk] || [];
        if (prior.length) {
          const prev = prior[prior.length - 1];
          if (p - prev.pct >= RULES.improveThreshold - 1e-9) {
            targets.set(`res:${a.id}:${s.id}:improve`, Object.assign({}, base, {
              xp: RULES.improveXp, gold: RULES.improveGold, label: 'Improvement bonus',
              detail: `${fmtPct(prev.pct)} → ${fmtPct(p)} vs ${prev.title}`,
            }));
          }
          const best = prior.reduce((m, x) => Math.max(m, x.pct), -Infinity);
          if (p > best + 1e-9) {
            targets.set(`res:${a.id}:${s.id}:pb`, Object.assign({}, base, {
              xp: RULES.personalBestXp, gold: 0, label: 'Personal best',
              detail: `New best in ${a.subject} ${compareGroup(a)} (was ${fmtPct(best)})`,
            }));
          }
        }
        prior.push({ pct: p, title: a.title });
        hist[hk] = prior;
      }
    }
    return targets;
  }

  // ---- Derived student stats --------------------------------------------------
  function totals(state, sid) {
    const t = ledgerIndex(state.ledger).totals.get(sid);
    return { xp: t ? t.xp : 0, gold: t ? t.gold : 0 };
  }
  function studentSummary(state, sid) {
    const t = totals(state, sid);
    const li = levelInfo(t.xp);
    const peak = Math.max(li.level, (state.peak && state.peak[sid]) || 1);
    return Object.assign({ sid }, t, li, { appearanceLevel: peak, stage: stageFor(peak) });
  }

  function achievementStats(state, sid, targets) {
    const st = { scoredBySubject: {}, activities: 0, improved: false, pb: false, flawless: false, makeup: false };
    for (const a of state.assessments) {
      if (!a.finalized) continue;
      const r = (state.results[a.id] || {})[sid];
      if (!r) continue;
      if (a.kind === 'activity') { if (r.status === 'done') st.activities++; continue; }
      if (!SCORED.has(r.status) || r.score == null) continue;
      const fam = subjectFamily(a.subject);
      st.scoredBySubject[fam] = (st.scoredBySubject[fam] || 0) + 1;
      if (r.score >= a.max) st.flawless = true;
      if (r.status === 'makeup_done') st.makeup = true;
    }
    for (const [k, t] of targets) {
      if (t.sid !== sid) continue;
      if (k.endsWith(':improve')) st.improved = true;
      if (k.endsWith(':pb')) st.pb = true;
    }
    return st;
  }

  /** "Math 4" and "Math" are the same subject family for subject badges (grade number ignored). */
  function subjectFamily(name) { return String(name || '').trim().replace(/\s+\d+$/, '').toLowerCase(); }

  function achievementMet(id, st, sum) {
    const n = (subj) => st.scoredBySubject[subjectFamily(subj)] || 0;
    const anyScored = Object.keys(st.scoredBySubject).length > 0;
    switch (id) {
      case 'first_steps': return anyScored;
      case 'getting_stronger': return st.improved;
      case 'personal_best': return st.pb;
      case 'flawless': return st.flawless;
      case 'math_explorer': return n('Math') >= 5;
      case 'wordsmith': return n('English') >= 5;
      case 'science_seeker': return n('Science') >= 5;
      case 'prepared': return st.activities >= 5;
      case 'persistent': return st.makeup;
      case 'century': return sum.xp >= 100;
      case 'level5': return sum.level >= 5;
      case 'legendary': return sum.level >= 10;
      default: return false;
    }
  }

  // ---- Reconcile: the only function that writes rewards -------------------------
  /**
   * Bring the ledger in line with current results. Returns a batch record that
   * explains what changed (used by the Automatic Rewards screen).
   * meta: { at, label, assessmentId, seed }
   * opts.newId (optional): ID generator for save reports and ledger rows. The desktop data layer
   * passes UUIDv7 so IDs never collide across years; without it the v0.1 numbering is kept.
   * scope (optional, from scopeFor): only these pupils are recomputed. Valid when every
   * other pupil was already reconciled — then the result is identical to a full run
   * (tests/scope.test.js proves this). Omit it for seeding or after rule changes.
   */
  function reconcile(state, meta, scope, opts) {
    const at = meta.at || new Date().toISOString();
    const newId = opts && opts.newId;
    const batchId = newId ? newId() : 'b' + (state.batches.length + 1);
    const pupils = scope ? state.students.filter((s) => scope.sids.has(s.id)) : state.students;
    const before = {};
    for (const s of pupils) before[s.id] = studentSummary(state, s.id);

    const targets = computeTargets(state, scope);

    // Current ledger sums per result key (from the incremental index).
    const sums = ledgerIndex(state.ledger).sums;

    const entries = [];
    let alreadyRewarded = 0;
    const keys = new Set(targets.keys());
    for (const [k, cur] of sums) if (inScope(scope, cur.sid)) keys.add(k);
    for (const key of keys) {
      const t = targets.get(key);
      const cur = Object.assign({ xp: 0, gold: 0, n: 0 }, sums.get(key)); // copy: the index is live
      const dx = (t ? t.xp : 0) - cur.xp;
      const dg = (t ? t.gold : 0) - cur.gold;
      if (dx === 0 && dg === 0) {
        if (t && cur.n > 0 && t.aId === meta.assessmentId) alreadyRewarded++;
        continue;
      }
      const kind = cur.n === 0 ? 'award' : t ? 'adjustment' : 'reversal';
      const src = t || cur;
      entries.push({
        id: newId ? newId() : batchId + '-' + (entries.length + 1), key, batch: batchId, at, kind,
        sid: src.sid, aId: src.aId, xp: dx, gold: dg, label: kind === 'reversal' ? src.label + ' (reversed)' : src.label,
        detail: kind === 'award' ? t.detail
          : kind === 'adjustment' ? `Correction: ${t.detail} (was ${cur.xp} XP, ${cur.gold} gold)`
          : 'Result no longer qualifies — reward reversed, not deleted',
      });
    }
    pushAll(state.ledger, entries);

    // One-time achievements. Loop because achievement XP can unlock level badges.
    const newAch = [];
    state.achievements = state.achievements || {};
    for (let pass = 0; pass < 3; pass++) {
      let found = false;
      for (const s of pupils) {
        const st = achievementStats(state, s.id, targets);
        const sum = studentSummary(state, s.id);
        const owned = state.achievements[s.id] = state.achievements[s.id] || {};
        for (const ach of ACHIEVEMENTS) {
          if (owned[ach.id] || !achievementMet(ach.id, st, sum)) continue;
          owned[ach.id] = { at, batch: batchId };
          newAch.push({ sid: s.id, id: ach.id });
          found = true;
          if (ach.xp) {
            const e = { id: newId ? newId() : batchId + '-a' + newAch.length, key: `ach:${ach.id}:${s.id}`, batch: batchId, at, kind: 'award',
              sid: s.id, aId: null, xp: ach.xp, gold: 0, label: 'Achievement: ' + ach.name, detail: ach.desc };
            state.ledger.push(e); entries.push(e);
          }
        }
      }
      if (!found) break;
    }

    // Level changes and appearance unlocks (unlocks are kept even if a correction lowers XP).
    state.peak = state.peak || {};
    const levelUps = [], levelDowns = [], unlocks = [];
    for (const s of pupils) {
      const b = before[s.id];
      const a = studentSummary(state, s.id);
      if (a.level > b.level) levelUps.push({ sid: s.id, from: b.level, to: a.level, title: a.title });
      if (a.level < b.level) levelDowns.push({ sid: s.id, from: b.level, to: a.level });
      const prevPeak = state.peak[s.id] || b.level;
      if (a.level > prevPeak) {
        for (let l = prevPeak + 1; l <= a.level; l++) if (UNLOCKS[l]) unlocks.push({ sid: s.id, level: l, item: UNLOCKS[l] });
      }
      state.peak[s.id] = Math.max(prevPeak, a.level);
    }

    const batch = {
      id: batchId, at, label: meta.label || 'Save', assessmentId: meta.assessmentId || null, seed: !!meta.seed,
      entries: entries.map((e) => e.id), xp: entries.reduce((n, e) => n + e.xp, 0), gold: entries.reduce((n, e) => n + e.gold, 0),
      awards: entries.filter((e) => e.kind === 'award').length,
      adjustments: entries.filter((e) => e.kind !== 'award').length,
      alreadyRewarded, achievements: newAch, levelUps, levelDowns, unlocks,
    };
    state.batches.push(batch);
    return batch;
  }

  // ---- Pets -------------------------------------------------------------------------
  // Every pupil hatches a pet each academic year. It grows from "snacks" earned by good work:
  // strong scores most of all, and also improvement, make-ups and completed activities, so no
  // pupil is stuck with an egg. Growth is derived from results (like XP), so corrections correct
  // it; a pet's stage, once reached, is kept (like appearance unlocks). Treats bought with gold
  // add a little growth; accessories are cosmetic. Purchases are ledger rows the shop writes
  // ("shop:<item>:<id>", undone by "refund:<that key>"); reconcile never touches them.
  const PET = {
    SPECIES: [
      { id: 'dragon', name: 'Dragonling' },
      { id: 'fox', name: 'Fox Sprite' },
      { id: 'owl', name: 'Owlet' },
      { id: 'turtle', name: 'Shellby' },
      { id: 'bunny', name: 'Bunbun' },
      { id: 'axolotl', name: 'Lotl' },
    ],
    STAGES: [
      { min: 0, name: 'Egg' },
      { min: 10, name: 'Hatchling' },
      { min: 35, name: 'Buddy' },
      { min: 80, name: 'Hero Pet' },
      { min: 150, name: 'Mythic Pet' },
    ],
    // Snacks per finalized result. Score bands use the DepEd scale: 75% is passing.
    SNACKS: { top: 3, great: 2, pass: 1, improve: 2, makeup: 1, activity: 1 },
    BANDS: [[0.95, 'top'], [0.85, 'great'], [0.75, 'pass']],
    SHOP: [
      { id: 'treat', kind: 'treat', name: 'Star Snack', price: 6, growth: 2, desc: 'A tasty treat: +2 snacks of growth' },
      { id: 'bow', kind: 'accessory', name: 'Ribbon Bow', price: 12 },
      { id: 'scarf', kind: 'accessory', name: 'Cozy Scarf', price: 15 },
      { id: 'hat', kind: 'accessory', name: 'Party Hat', price: 20 },
      { id: 'shades', kind: 'accessory', name: 'Cool Shades', price: 25 },
      { id: 'cape', kind: 'accessory', name: 'Tiny Cape', price: 30 },
    ],
  };
  const shopItem = (id) => PET.SHOP.find((x) => x.id === id) || null;

  /** Purchases still in force for one pupil: [{ key, itemId, at }] (refunded ones left out). */
  function petPurchases(state, sid) {
    const refunded = new Set();
    for (const e of state.ledger) if (e.sid === sid && e.key.startsWith('refund:')) refunded.add(e.key.slice(7));
    return state.ledger.filter((e) => e.sid === sid && e.key.startsWith('shop:') && !refunded.has(e.key))
      .map((e) => ({ key: e.key, id: e.id, itemId: e.key.split(':')[1], at: e.at }));
  }

  /** Snacks earned by one pupil this year: { work, treats, total, counts }. */
  function petGrowth(state, sid) {
    const S = PET.SNACKS;
    const counts = { top: 0, great: 0, pass: 0, improve: 0, makeup: 0, activity: 0, treat: 0 };
    for (const a of state.assessments) {
      if (!a.finalized) continue;
      const r = (state.results[a.id] || {})[sid];
      if (!r) continue;
      if (a.kind === 'activity') { if (r.status === 'done') counts.activity++; continue; }
      if (!SCORED.has(r.status) || r.score == null) continue;
      const p = pct(r.score, a.max);
      const band = PET.BANDS.find(([min]) => p >= min - 1e-9);
      if (band) counts[band[1]] += rewardMult(a); // a Performance Task or exam counts double (Term Exam triple)
      if (r.status === 'makeup_done') counts.makeup++;
    }
    for (const key of computeTargets(state, { sids: new Set([sid]) }).keys()) if (key.endsWith(':improve')) counts.improve++;
    let work = 0;
    for (const k of Object.keys(S)) work += counts[k] * S[k];
    const treat = shopItem('treat');
    counts.treat = petPurchases(state, sid).filter((x) => x.itemId === 'treat').length;
    const treats = counts.treat * treat.growth;
    const loot = state.raidLoot && state.raidLoot[sid];
    counts.boss = loot ? loot.snacks : 0;
    return { work, treats, boss: counts.boss, total: work + treats + counts.boss, counts };
  }
  function petStageFor(growth) {
    let i = 0;
    PET.STAGES.forEach((st, k) => { if (growth >= st.min) i = k; });
    return i;
  }
  /** Everything a screen needs about one pupil's pet. `peak` = highest stage reached (kept). */
  function petInfo(state, sid, peak) {
    const g = petGrowth(state, sid);
    const reached = petStageFor(g.total);
    const stage = Math.max(reached, peak || 0);
    const next = PET.STAGES[stage + 1] || null;
    const floor = PET.STAGES[stage].min;
    return {
      growth: g.total, work: g.work, treats: g.treats, counts: g.counts, stage, stageName: PET.STAGES[stage].name,
      next: next && { name: next.name, at: next.min, toGo: Math.max(0, next.min - g.total) },
      pct: next ? Math.max(0, Math.min(100, Math.round(((g.total - floor) / (next.min - floor)) * 100))) : 100,
      accessories: Array.from(new Set(petPurchases(state, sid).map((x) => x.itemId).filter((id) => (shopItem(id) || {}).kind === 'accessory'))),
      trophies: (state.raidLoot && state.raidLoot[sid] && state.raidLoot[sid].trophies) || [],
    };
  }

  // ---- Term grades (DepEd Order No. 015, s. 2026, Annex D) ----------------------------------
  // Teacher-only. PS = raw / highest possible × 100 per component; Exams PS = ST1 30% + ST2 30% +
  // TE 40% of their own PSs; IG = Σ PS × weight; TG = IG through the adjusted transmutation table
  // (SY 2026–2027: IG 70.00 → 75), written as a whole number. Final grade = average of the term grades.
  const WEIGHTS = {
    core: { ww: 20, pt: 50, ex: 30 },      // English, Filipino, Mathematics, Science, AP, GMRC (Table 9 / Annex D Table 1)
    practical: { ww: 20, pt: 60, ex: 20 }, // EPP/TLE, MAPEH
  };
  const PRACTICAL = /\b(mapeh|music|arts?|p\.?\s?e\.?|physical|health|epp|tle|edukasyong pantahanan|livelihood)\b/i;
  const defaultWeights = (subjectName) => Object.assign({}, PRACTICAL.test(subjectName || '') ? WEIGHTS.practical : WEIGHTS.core);
  // Table 4. Adjusted Transmutation Table: [lowest initial grade, transmuted grade].
  const TRANSMUTATION = [
    [99.50, 100], [98.32, 99], [97.14, 98], [95.96, 97], [94.78, 96], [93.60, 95], [92.42, 94], [91.24, 93], [90.06, 92], [88.88, 91],
    [87.70, 90], [86.52, 89], [85.34, 88], [84.16, 87], [82.98, 86], [81.80, 85], [80.62, 84], [79.44, 83], [78.26, 82], [77.08, 81],
    [75.90, 80], [74.72, 79], [73.54, 78], [72.36, 77], [71.18, 76], [70.00, 75], [65.34, 74], [60.67, 73], [56.01, 72], [51.34, 71],
    [46.67, 70], [42.01, 69], [37.34, 68], [32.68, 67], [28.01, 66], [23.35, 65], [18.68, 64], [14.01, 63], [9.35, 62], [4.68, 61], [0, 60],
  ];
  function transmute(ig) {
    const v = Math.round(ig * 100) / 100;
    for (const [min, tg] of TRANSMUTATION) if (v >= min) return tg;
    return 60;
  }
  /**
   * How a class is graded in the school year starting in `startYear` (DO 015, s. 2026, phased):
   *  - 'descriptive' (no numeric grades): Kindergarten always; Grade 1 from SY 2026–2027, Grade 2 from
   *    SY 2027–2028, Grade 3 from SY 2028–2029 (as the revised curriculum reaches each grade).
   *  - 'transmuted': numeric grades through the adjusted transmutation table, SY 2026–2027 only.
   *  - 'zero-based': numeric grades without transmutation (TG = IG, 75 passing), from SY 2027–2028.
   */
  function gradingMode(gradeName, startYear) {
    const g = String(gradeName || '');
    const y = startYear || 2026;
    if (/kinder|\bk\b/i.test(g)) return 'descriptive';
    const m = /(\d+)/.exec(g);
    const grade = m ? Number(m[1]) : null;
    if (grade != null && grade <= 3 && grade <= y - 2025) return 'descriptive';
    return y <= 2026 ? 'transmuted' : 'zero-based';
  }
  /**
   * One pupil's term grade in one subject. assessments: that subject's finalized score assessments
   * for the term. Missing components are reported (partial) and the IG uses the weights present.
   */
  function termGrade(state, sid, assessments, weights, mode) {
    const sums = { ww: [0, 0, 0], pt: [0, 0, 0] }; // raw, highest possible, count
    const exParts = {};
    let pending = 0;
    for (const a of assessments) {
      if (!a.finalized || a.kind !== 'score') continue;
      const r = (state.results[a.id] || {})[sid];
      if (!r) continue;
      if (r.status === 'makeup_pending') { pending++; continue; }
      if (!SCORED.has(r.status) || r.score == null) continue; // absent/excused: not counted
      const t = typeOf(a) || ASSESSMENT_TYPES[0];
      if (t.component === 'ex') {
        const x = exParts[t.id] = exParts[t.id] || [0, 0, t.part];
        x[0] += r.score; x[1] += a.max;
      } else { const c = sums[t.component]; c[0] += r.score; c[1] += a.max; c[2]++; }
    }
    const ps = {};
    for (const c of ['ww', 'pt']) if (sums[c][1] > 0) ps[c] = (sums[c][0] / sums[c][1]) * 100;
    const parts = Object.values(exParts);
    if (parts.length) {
      const share = parts.reduce((n, x) => n + x[2], 0);
      ps.ex = parts.reduce((n, x) => n + (x[0] / x[1]) * 100 * x[2], 0) / share;
    }
    const present = ['ww', 'pt', 'ex'].filter((c) => ps[c] != null);
    if (!present.length) return null;
    const wsum = present.reduce((n, c) => n + weights[c], 0);
    const ig = present.reduce((n, c) => n + ps[c] * weights[c], 0) / wsum;
    const missing = ['ww', 'pt', 'ex'].filter((c) => ps[c] == null).concat(['st1', 'st2', 'te'].filter((id) => ps.ex != null && !exParts[id]));
    const igr = Math.round(ig * 100) / 100;
    return { ps, ig: igr, tg: mode === 'zero-based' ? Math.round(igr) : transmute(ig), partial: missing.length > 0 || pending > 0, missing, pending };
  }
  /** Indicative descriptor for a numeric grade (Annex C conversion matrix). */
  function descriptor(n) {
    return n >= 90 ? 'Advancing' : n >= 80 ? 'Benchmarking' : n >= 75 ? 'Connecting' : n >= 65 ? 'Developing' : 'Emerging';
  }

  // ---- Term Boss raid ---------------------------------------------------------------------
  // One boss per term for each class. Every graded assessment is a battle, weighted like the DepEd
  // term grade: a battle's power is its share of the subject's term grade (a Performance Task hits
  // about five times harder than one quiz; the Term Exam is a big hit). Each pupil's hit comes from
  // that score, grows a little with level and pet stage, and the class breaks the shield when most
  // of it passes. HP is set (by simulation, docs/boss-raid-balance.md) so a class averaging about
  // 85% over the term defeats the boss near the end of the term.
  // Derived from saved results like everything else: corrections correct the battle. Loot is pet
  // snacks and a trophy (no XP or gold), so it never touches the reward ledger.
  const RAID = {
    BOSSES: [
      { id: 'kraken', name: 'Gloomtide Kraken' },
      { id: 'wyrm', name: 'Ember Wyrm' },
      { id: 'colossus', name: 'Hollow Colossus' },
      { id: 'yeti', name: 'Frostfang Yeti' },
      { id: 'slime', name: 'King Gloop' },
      { id: 'roc', name: 'Stormwing Roc' },
      { id: 'thorn', name: 'Thornbloom Beast' },
    ],
    // A hit grows smoothly with the score (so damage follows the class average, however spread out),
    // never below 20 (showing up always counts); 95%+ is a critical hit.
    HIT_PER_PCT: 120, HIT_MIN: 20, CRIT_AT: 0.95, CRIT: 1.2, MAGE_CRIT: 1.6,
    SURGE: 20, SURGE_GAIN: 0.05, RALLY: 10,
    LEVEL_BONUS: 0.01, PET_BONUS: 0.02, STRENGTH_CAP: 0.12, // small, so the class average decides (not how many subjects feed XP)
    MARK: 0.05, MARK_CAP: 0.15, GUARD: 0.05, COMBO: 0.10,
    SHIELD: 0.8, SHIELD_INVENTOR: 0.75, SHIELD_MULT: 1.25,
    // Expected assessments per subject per term (DepEd practice); a battle's power = its share of
    // the subject's 100 grade points ÷ 10. HP per pupil per subject = 10 × TARGET.
    EXPECTED: { ww: 4, pt: 2 },
    TARGET: 156, // tuned by simulation: an ~85% term average wins near the end (docs/boss-raid-balance.md)
    LOOT: { phase: 5, defeat: 15 },
    PHASES: ['Arrives', 'Enraged', 'Final stand'],
  };
  const isExam = (a) => { const t = typeOf(a); return !!t && t.component === 'ex'; };
  /**
   * o: { pupils: [ids on the class roster], subjectIds, termNo (1–3), termEndsOn, today (YYYY-MM-DD),
   *      weights: { subjectId: { ww, pt, ex } } (defaults from the subject name), seed,
   *      plan: { ww, pt } Written Works / Performance Tasks the teacher plans per subject per term }
   */
  function raidFor(state, o) {
    // o.seed (from the class and year) varies the line-up, so classes and years meet different bosses.
    const boss = RAID.BOSSES[((o.seed || 0) + o.termNo - 1) % RAID.BOSSES.length];
    const perPupil = RAID.TARGET;
    const hp = Math.max(1, o.pupils.length * o.subjectIds.length * 10 * perPupil);
    const subj = new Set(o.subjectIds);
    const exams = state.assessments.filter((a) => a.finalized && a.kind === 'score' && subj.has(a.subjectId) && a.term === o.termNo).sort(byDate);
    // Battle power: the assessment's share of its subject's term grade (out of 100) ÷ 10. Written Work
    // and Performance Tasks split their share over the planned count (or the actual count, if more),
    // so a class averaging 85% can win whether the teacher gives few or many assessments.
    const plan = Object.assign({}, RAID.EXPECTED, o.plan || {});
    const count = {};
    for (const a of exams) { const t = typeOf(a) || ASSESSMENT_TYPES[0]; const k = a.subjectId + '|' + t.component; count[k] = (count[k] || 0) + 1; }
    const power = (a) => {
      const w = (o.weights && o.weights[a.subjectId]) || defaultWeights(a.subject);
      const t = typeOf(a) || ASSESSMENT_TYPES[0];
      const share = t.component === 'ex' ? w.ex * t.part : w[t.component] / Math.max(plan[t.component], count[a.subjectId + '|' + t.component] || 0);
      return share / 10;
    };
    const archOf = new Map(state.students.map((x) => [x.id, x.archetype]));
    const strengthOf = new Map();
    const noLoot = Object.assign({}, state, { raidLoot: null }); // boss loot must not feed its own damage
    const strength = (sid) => {
      if (!strengthOf.has(sid)) {
        const lv = levelInfo(totals(state, sid).xp).level;
        const pet = petStageFor(petGrowth(noLoot, sid).total);
        strengthOf.set(sid, Math.min(RAID.STRENGTH_CAP, (lv - 1) * RAID.LEVEL_BONUS + pet * RAID.PET_BONUS));
      }
      return strengthOf.get(sid);
    };
    const last = {};
    const battles = [];
    let dealt = 0, raw = 0, pupilExams = 0, guarded = 0, defeatedAt = null;
    for (const a of exams) {
      if (defeatedAt != null) break; // the boss is down: later assessments are not fights against it
      const res = state.results[a.id] || {};
      const scored = [];
      const resting = [];
      for (const sid of o.pupils) {
        const r = res[sid];
        if (r && SCORED.has(r.status) && r.score != null) scored.push({ sid, p: pct(r.score, a.max), makeup: r.status === 'makeup_done' });
        else resting.push(sid);
      }
      const strong = (arch) => scored.filter((x) => x.p >= 0.85 - 1e-9 && archOf.get(x.sid) === arch).length;
      // Shield Break: at least 80% of the pupils who took it passed (75% with an Inventor's Gadget),
      // counted in whole pupils rounding down, so small classes aren't held to a stricter bar.
      const passed = scored.filter((x) => x.p >= 0.75 - 1e-9).length;
      const shieldBreak = scored.length > 0 && passed >= Math.max(1, Math.floor((strong('inventor') ? RAID.SHIELD_INVENTOR : RAID.SHIELD) * scored.length + 1e-9));
      // Mark: up to +15%, by the share of the class's Rangers who did well (not their headcount),
      // so small and large classes get the same help.
      const rangers = o.pupils.filter((sid) => archOf.get(sid) === 'ranger').length;
      const mark = rangers ? RAID.MARK_CAP * (strong('ranger') / rangers) : 0;
      // Rally and Guard also scale by the share of Healers / Knights who did well (class size neutral).
      const share = (arch) => { const all = o.pupils.filter((sid) => archOf.get(sid) === arch).length; return all ? strong(arch) / all : 0; };
      const rally = RAID.RALLY * share('healer');
      const brawlers = strong('brawler');
      const ABILITY = { knight: 'Guard', ranger: 'Mark', healer: 'Rally', inventor: 'Gadget', mage: 'Arcane Burst', brawler: 'Combo' };
      const pw = power(a);
      const hits = scored.map((x) => {
        const arch = archOf.get(x.sid);
        const crit = x.p >= RAID.CRIT_AT - 1e-9;
        const skills = [];
        let base = Math.max(RAID.HIT_MIN, RAID.HIT_PER_PCT * x.p);
        if (crit) base *= arch === 'mage' ? RAID.MAGE_CRIT : RAID.CRIT;
        if (x.p < 0.75 - 1e-9 && rally > 0) { base += rally; skills.push('Rallied'); }
        const key = x.sid + '|' + a.subject + '|' + compareGroup(a);
        const surge = last[key] != null && x.p - last[key] >= RAID.SURGE_GAIN - 1e-9;
        if (surge) base += RAID.SURGE;
        last[key] = x.p;
        let mult = 1 + strength(x.sid) + mark + guarded;
        if (arch === 'brawler' && x.p >= 0.85 - 1e-9 && brawlers > 1) mult += RAID.COMBO * (brawlers - 1);
        if (x.p >= 0.85 - 1e-9 && ABILITY[arch] && (arch !== 'mage' || crit) && (arch !== 'brawler' || brawlers > 1)) skills.unshift(ABILITY[arch]);
        if (shieldBreak) mult *= RAID.SHIELD_MULT;
        return { sid: x.sid, damage: Math.max(1, Math.round(base * mult * pw)), crit, surge, makeup: x.makeup, skills };
      });
      const total = hits.reduce((n, h) => n + h.damage, 0);
      raw += total; pupilExams += scored.length;
      const before = dealt;
      if (defeatedAt == null) dealt = Math.min(hp, dealt + total);
      if (defeatedAt == null && dealt >= hp) defeatedAt = a.id;
      battles.push({ id: a.id, title: a.title, subject: a.subject, type: (typeOf(a) || ASSESSMENT_TYPES[0]).name, power: pw, date: a.date, hits, resting, shieldBreak,
        total, hpBefore: hp - before, hpAfter: hp - dealt, finalBlow: defeatedAt === a.id });
      guarded = RAID.GUARD * share('knight');
    }
    const defeated = defeatedAt != null;
    const left = hp - dealt;
    const status = defeated ? 'defeated' : (o.today && o.termEndsOn && o.today > o.termEndsOn) ? 'escaped' : exams.length ? 'fighting' : 'waiting';
    const phasesCleared = defeated ? 3 : dealt >= (hp * 2) / 3 ? 2 : dealt >= hp / 3 ? 1 : 0;
    const snacks = Math.min(2, phasesCleared) * RAID.LOOT.phase + (defeated ? RAID.LOOT.defeat : 0);
    return {
      boss, termNo: o.termNo, hp, dealt, left, status, phase: left > (hp * 2) / 3 ? 0 : left > hp / 3 ? 1 : 2,
      phasesCleared, battles, perPupil, avgHit: pupilExams ? raw / pupilExams : null,
      loot: { snacks, trophy: defeated ? boss.id : null },
    };
  }

  const Engine = {
    RULES, LEVELS, UNLOCKS, STAGES, ACHIEVEMENTS, SCORE_STATUSES, ACTIVITY_STATUSES, SCORED,
    pct, baseXp, coinsFor, fmtPct, levelInfo, stageFor, validateScore,
    computeTargets, reconcile, scopeFor, totals, studentSummary, byDate, subjectFamily,
    PET, shopItem, petPurchases, petGrowth, petStageFor, petInfo,
    ASSESSMENT_TYPES, typeOf, rewardMult, WEIGHTS, defaultWeights, TRANSMUTATION, transmute, gradingMode, termGrade, descriptor,
    RAID, raidFor, isExam,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = Engine;
  else root.Engine = Engine;
})(typeof window !== 'undefined' ? window : globalThis);
