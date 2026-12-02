/*
 * Format 2 data layer (Phase B). Runs in the Electron main process and is the only code
 * that writes to the database. Plain Node, so it is fully unit-tested.
 *
 *  - Every change call takes a requestId and runs in one transaction; a repeated
 *    requestId returns the stored result instead of applying twice (idempotency).
 *  - No call accepts XP, gold, levels, badges or ledger rows. Rewards are computed here
 *    by the reward engine for ONE academic year (progression = teacher db → year → pupil).
 *  - Completed years refuse every change (D10).
 * See docs/phase-b-plan-final.md §4–§8.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const E = require('../src/js/engine.js');
const CSV = require('./csv.js');
const T = require('./terms.js');

const FORMAT = 2;
const APP_ID = 'classroom-quest';
const SCHEMA = fs.readFileSync(path.join(__dirname, 'schema-v2.sql'), 'utf8');
const DEFAULT_QUEST = { name: 'Class Quest', goal: 5000, reward: 'A class celebration' };
const DEFAULT_DISPLAY = { leaderboard: true, names: 'short', raidNumbers: true };
const ARCHETYPES = ['knight', 'mage', 'ranger', 'healer', 'brawler', 'inventor'];

class UserError extends Error {
  constructor(message, code) { super(message); this.code = code || 'INVALID'; }
}

/** Time-ordered random ID (UUIDv7). */
function uuidv7() {
  const b = crypto.randomBytes(16);
  let ms = BigInt(Date.now());
  for (let i = 5; i >= 0; i--) { b[i] = Number(ms & 0xffn); ms >>= 8n; }
  b[6] = (b[6] & 0x0f) | 0x70;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
const now = () => new Date().toISOString();
const today = () => new Date().toISOString().slice(0, 10);
// The computer's own calendar date (term changes follow the teacher's clock, not UTC).
const localToday = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };

// ---- small validators ---------------------------------------------------------------
const isStr = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= (max || 200);
function need(cond, msg) { if (!cond) throw new UserError(msg); }
function text(v, what, max) { need(isStr(v, max), `${what} is required (at most ${max || 200} characters)`); return v.trim(); }
function optText(v, what, max) {
  if (v === undefined || v === null || String(v).trim() === '') return null;
  return text(String(v), what, max);
}
function requestIdOf(args) {
  need(args && typeof args.requestId === 'string' && args.requestId.length >= 8 && args.requestId.length <= 64, 'requestId is required');
  return args.requestId;
}
function splitName(full) {
  const parts = String(full).trim().split(/\s+/);
  return parts.length > 1 ? { first: parts.slice(0, -1).join(' '), last: parts[parts.length - 1] } : { first: parts[0], last: '' };
}
function shortName(first, last) { return last ? `${first} ${last[0]}.` : first; }

/** Read the format of a database file without changing it. null = not a Classroom Quest file. */
function readFormat(file) {
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    const hasMeta = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'meta'").get();
    if (!hasMeta) return null;
    const app = db.prepare("SELECT value FROM meta WHERE key = 'app'").get();
    if (!app || app.value !== APP_ID) return null;
    const v = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get();
    return v ? Number(v.value) : 1;
  } finally { if (db) db.close(); }
}

/** Validate a backup / data file. Accepts format 1 (needs migration) and 2. */
function inspectFile(file) {
  let db;
  try {
    const format = readFormat(file);
    if (format === null) return { ok: false, error: 'This file is not a Classroom Quest backup.' };
    if (format > FORMAT) return { ok: false, error: 'This backup was made by a newer version of Classroom Quest.' };
    db = new DatabaseSync(file, { readOnly: true });
    const check = db.prepare('PRAGMA quick_check').get();
    if (!check || Object.values(check)[0] !== 'ok') return { ok: false, error: 'This backup file is damaged.' };
    const n = (t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
    if (format === 1) return { ok: true, format, teacher: null, years: 0, pupils: n('students'), assessments: n('assessments'), ledger: n('ledger'), newestActivity: newest(db, ['ledger']) };
    const prof = db.prepare('SELECT display_name FROM teacher_profile WHERE id = 1').get();
    return { ok: true, format, teacher: prof ? prof.display_name : null, years: n('academic_years'), classes: n('classes'), pupils: n('pupils'),
      assessments: n('assessments'), ledger: n('ledger'), newestActivity: newest(db, ['ledger', 'result_events', 'audit_events']) };
  } catch (e) {
    return { ok: false, error: 'This file could not be read as a Classroom Quest backup.' };
  } finally { if (db) db.close(); }
}
/** "Newest activity" = latest timestamp in the history tables. */
function newest(db, tables) {
  let max = null;
  for (const t of tables) {
    const r = db.prepare(`SELECT MAX(at) AS m FROM ${t}`).get();
    if (r && r.m && (!max || r.m > max)) max = r.m;
  }
  return max;
}

// =====================================================================================
function open(file, opts) {
  opts = opts || {};
  const exists = fs.existsSync(file) && fs.statSync(file).size > 0;
  if (exists) {
    const format = readFormat(file);
    if (format === null) { const e = new UserError('This file is not a Classroom Quest data file.', 'NOT_CQ'); throw e; }
    if (format === 1) throw new UserError('This data file is from Classroom Quest 0.1 and needs to be migrated.', 'NEEDS_MIGRATION');
    if (format > FORMAT) throw new UserError(`This data file was created by a newer version of Classroom Quest (format ${format}). Please update the app.`, 'NEWER_SCHEMA');
  } else {
    fs.mkdirSync(path.dirname(file), { recursive: true });
  }
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = DELETE; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON;');
  if (!exists) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(SCHEMA);
      db.prepare('INSERT INTO meta (key, value) VALUES (?, ?), (?, ?)').run('app', APP_ID, 'schema_version', String(FORMAT));
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); db.close(); throw e; }
  }
  return createWorkspace(db, file);
}

function createWorkspace(db, file) {
  const q = (sql) => db.prepare(sql);
  let inTx = false;
  function tx(fn) {
    if (inTx) return fn();
    db.exec('BEGIN IMMEDIATE');
    inTx = true;
    try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } finally { inTx = false; }
  }

  /** Run a change once per requestId, inside one transaction. */
  function once(requestId, kind, fn) {
    return tx(() => {
      const prior = q('SELECT result_json FROM requests WHERE id = ?').get(requestId);
      if (prior) return Object.assign(JSON.parse(prior.result_json), { replayed: true });
      const result = fn() || {};
      q('INSERT INTO requests (id, kind, at, result_json) VALUES (?, ?, ?, ?)').run(requestId, kind, now(), JSON.stringify(result));
      return result;
    });
  }
  function audit(action, yearId, details) {
    q('INSERT INTO audit_events (id, action, year_id, details_json, at) VALUES (?, ?, ?, ?, ?)').run(uuidv7(), action, yearId || null, JSON.stringify(details || {}), now());
  }
  function kvGet(key, fallback) { const r = q('SELECT value FROM kv WHERE key = ?').get(key); return r ? JSON.parse(r.value) : fallback; }
  function kvSet(key, value) { q('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(value)); }

  // ---- lookups -------------------------------------------------------------------------
  const profile = () => q('SELECT * FROM teacher_profile WHERE id = 1').get() || null;
  const year = (id) => q('SELECT * FROM academic_years WHERE id = ?').get(id);
  function activeYear(id) {
    const y = year(id);
    need(y, 'Academic year not found');
    if (y.status !== 'active') throw new UserError(`${y.name} is completed and read-only. Reopen it to make changes.`, 'YEAR_COMPLETED');
    return y;
  }
  function classContext(classId) {
    return q(`SELECT c.id AS class_id, c.name AS class_name, g.id AS grade_id, g.name AS grade_name, y.id AS year_id, y.name AS year_name, y.status AS year_status
      FROM classes c JOIN grades g ON g.id = c.grade_id JOIN academic_years y ON y.id = g.year_id WHERE c.id = ?`).get(classId);
  }
  function assessmentContext(aId) {
    return q(`SELECT a.*, s.name AS subject_name, s.class_id, g.year_id
      FROM assessments a JOIN subjects s ON s.id = a.subject_id JOIN classes c ON c.id = s.class_id JOIN grades g ON g.id = c.grade_id
      WHERE a.id = ?`).get(aId);
  }
  const rosterIds = (classId, yearId) => new Set(q('SELECT pupil_id FROM enrollments WHERE class_id = ? AND year_id = ? AND ended_at IS NULL').all(classId, yearId).map((r) => r.pupil_id));
  const yearPupilIds = (yearId) => new Set(q('SELECT pupil_id FROM enrollments WHERE year_id = ?').all(yearId).map((r) => r.pupil_id));
  const classLabel = (ctx) => ctx.grade_name + (ctx.class_name ? ' · ' + ctx.class_name : '');
  // Girl / boy look per pupil (teacher-set; drawn by art.js). kv, so the data format is unchanged.
  const looks = () => kvGet('looks', {});
  const LOOKS = ['girl', 'boy'];
  function pupilOut(p) {
    return { id: p.id, name: `${p.first_name}${p.last_name ? ' ' + p.last_name : ''}`, firstName: p.first_name, lastName: p.last_name,
      displayName: p.display_name, archetype: p.archetype, skin: p.skin, hair: p.hair, hairStyle: p.hair_style, look: looks()[p.id] || null };
  }
  function isReopened(yearId) {
    const last = q('SELECT action FROM year_events WHERE year_id = ? ORDER BY at DESC, rowid DESC LIMIT 1').get(yearId);
    return !!last && last.action === 'reopen';
  }

  // ---- grading terms (three per year; see db/terms.js) ---------------------------------------
  /** { terms, custom, current }: saved dates, else the DepEd defaults for that year. */
  function termsOf(yearId) {
    const saved = kvGet('terms:' + yearId, null);
    const terms = saved || T.defaultTerms(year(yearId));
    return { terms, custom: !!saved, current: T.termOf(localToday(), terms), source: T.SOURCE };
  }
  /** Term of a ledger row: its assessment's date, else (badges, opening XP) the day it was posted. */
  function ledgerTerm(e, dateOf, terms) { return T.termOf((e.aId && dateOf.get(e.aId)) || e.at, terms); }

  // ---- term grades: weights per subject (DO 015, s. 2026 defaults; the teacher may change them) ----
  function weightsFor(subjects) {
    const saved = kvGet('subjectWeights', {});
    const out = {};
    for (const s of subjects) out[s.id] = saved[s.id] ? Object.assign({ custom: true }, saved[s.id]) : Object.assign({ custom: false }, E.defaultWeights(s.name));
    return out;
  }

  // ---- pets (one per pupil per academic year; rules in engine.js PET) -------------------------
  const SPECIES = E.PET.SPECIES.map((x) => x.id);
  /** Species + name per pupil; pupils without a choice get a species from their id (stable). */
  function petsOf(yearId, sids) {
    const saved = kvGet('pets:' + yearId, {});
    const out = {};
    for (const sid of sids) {
      const h = Array.from(String(sid)).reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) >>> 0, 7);
      const species = (saved[sid] && saved[sid].species) || SPECIES[h % SPECIES.length];
      out[sid] = { species, name: (saved[sid] && saved[sid].name) || E.PET.SPECIES.find((x) => x.id === species).name, chosen: !!saved[sid] };
    }
    return out;
  }
  const petPeaks = (yearId) => kvGet('petPeak:' + yearId, {});
  /** Record pets that reached a new stage (stages are kept, like appearance). Returns [{ sid, from, to }]. */
  function updatePetPeaks(yearId, state, sids) {
    const peaks = petPeaks(yearId);
    const ups = [];
    for (const sid of sids) {
      const from = peaks[sid] || 0;
      const to = E.petStageFor(E.petGrowth(state, sid).total);
      if (to > from) { ups.push({ sid, from, to, name: E.PET.STAGES[to].name }); peaks[sid] = to; }
    }
    if (ups.length) kvSet('petPeak:' + yearId, peaks);
    return ups;
  }

  // ---- the engine's view of one academic year ----------------------------------------------
  function engineState(yearId) {
    const st = engineStateBase(yearId);
    const r = raidsOf(yearId, st);
    st.raids = r.raids;
    st.raidLoot = r.loot;
    return st;
  }

  /**
   * Term Boss raids of one year: for each class, one boss per term (engine.js raidFor), plus the
   * loot each pupil on the roster earns (pet snacks, trophies). Recomputed from results every time.
   */
  function raidsOf(yearId, st) {
    const tv = termsOf(yearId);
    const day = localToday();
    const raids = {};
    const loot = {};
    for (const c of q(`SELECT c.id FROM classes c JOIN grades g ON g.id = c.grade_id WHERE g.year_id = ?`).all(yearId)) {
      const pupils = q('SELECT pupil_id FROM enrollments WHERE class_id = ? AND year_id = ? AND ended_at IS NULL ORDER BY created_at, rowid').all(c.id, yearId).map((r) => r.pupil_id);
      const subjRows = q('SELECT id, name FROM subjects WHERE class_id = ? AND archived_at IS NULL').all(c.id);
      const subjectIds = subjRows.map((r) => r.id);
      const weights = weightsFor(subjRows);
      raids[c.id] = tv.terms.map((t) => {
        const seed = Array.from(c.id + yearId).reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7);
        const r = E.raidFor(st, { pupils, subjectIds, termNo: t.n, termEndsOn: t.endsOn, today: day, weights, seed, plan: kvGet('raidPlan:' + c.id, null) });
        for (const sid of pupils) {
          const l = loot[sid] = loot[sid] || { snacks: 0, trophies: [] };
          l.snacks += r.loot.snacks;
          if (r.loot.trophy) l.trophies.push(r.loot.trophy);
        }
        return r;
      });
    }
    return { raids, loot };
  }

  function engineStateBase(yearId) {
    const pupils = q(`SELECT p.* FROM pupils p JOIN enrollments e ON e.pupil_id = p.id WHERE e.year_id = ? ORDER BY e.created_at, e.rowid`).all(yearId);
    const assessments = q(`SELECT a.*, s.name AS subject_name, s.class_id FROM assessments a JOIN subjects s ON s.id = a.subject_id
      JOIN classes c ON c.id = s.class_id JOIN grades g ON g.id = c.grade_id WHERE g.year_id = ?`).all(yearId);
    const termList = termsOf(yearId).terms;
    const results = {};
    for (const a of assessments) results[a.id] = {};
    for (const r of q(`SELECT r.* FROM results r JOIN assessments a ON a.id = r.assessment_id JOIN subjects s ON s.id = a.subject_id
      JOIN classes c ON c.id = s.class_id JOIN grades g ON g.id = c.grade_id WHERE g.year_id = ?`).all(yearId)) {
      results[r.assessment_id][r.pupil_id] = { status: r.status, score: r.score };
    }
    const achievements = {};
    for (const r of q('SELECT * FROM achievements WHERE year_id = ?').all(yearId)) (achievements[r.pupil_id] = achievements[r.pupil_id] || {})[r.badge_id] = { at: r.at, batch: r.batch };
    const peak = {};
    for (const r of q('SELECT * FROM progression WHERE year_id = ?').all(yearId)) peak[r.pupil_id] = r.peak_level;
    return {
      students: pupils.map(pupilOut),
      assessments: assessments.map((a) => ({ id: a.id, title: a.title, subject: a.subject_name, subjectId: a.subject_id, classId: a.class_id, term: T.termOf(a.date, termList), category: a.category,
        kind: a.kind, max: a.max == null ? undefined : a.max, date: a.date, finalized: a.status === 'final' })),
      results,
      ledger: q('SELECT * FROM ledger WHERE year_id = ? ORDER BY seq').all(yearId).map((r) => ({ id: r.id, key: r.key, batch: r.batch, at: r.at,
        kind: r.kind, sid: r.pupil_id, aId: r.assessment_id, xp: r.xp, gold: r.gold, label: r.label, detail: r.detail })),
      achievements,
      batches: q('SELECT data FROM save_reports WHERE year_id = ? ORDER BY seq').all(yearId).map((r) => JSON.parse(r.data)),
      peak,
    };
  }

  /** Recalculate rewards for one year (affected pupils only) and append what changed. */
  function reconcileYear(yearId, meta, assessmentId, previousSids, requestId, decorate) {
    const y = year(yearId);
    need(y.rules_version === 1, 'Unsupported reward rules version ' + y.rules_version);
    const state = engineState(yearId);
    const baseLedger = state.ledger.length;
    const scope = assessmentId ? E.scopeFor(state, assessmentId, previousSids) : undefined;
    const batch = E.reconcile(state, Object.assign({ at: now() }, meta), scope, { newId: uuidv7 });
    batch.petUps = updatePetPeaks(yearId, state, scope ? Array.from(scope.sids) : state.students.map((s) => s.id));
    if (decorate) decorate(batch);
    const subjectOf = new Map(state.assessments.map((a) => [a.id, a.subjectId]));
    let seq = (q('SELECT MAX(seq) AS m FROM ledger').get().m || 0);
    const ins = q(`INSERT INTO ledger (id, seq, year_id, subject_id, key, batch, kind, pupil_id, assessment_id, xp, gold, label, detail, request_id, origin, at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'engine', ?)`);
    for (const e of state.ledger.slice(baseLedger)) {
      ins.run(e.id, ++seq, yearId, e.aId ? subjectOf.get(e.aId) || null : null, e.key, e.batch, e.kind, e.sid, e.aId || null, e.xp, e.gold, e.label, e.detail, requestId || null, e.at);
    }
    const insAch = q("INSERT INTO achievements (year_id, pupil_id, badge_id, at, batch, origin) VALUES (?, ?, ?, ?, ?, 'engine')");
    for (const x of batch.achievements) insAch.run(yearId, x.sid, x.id, batch.at, batch.id);
    const upPeak = q('INSERT INTO progression (year_id, pupil_id, peak_level) VALUES (?, ?, ?) ON CONFLICT(year_id, pupil_id) DO UPDATE SET peak_level = excluded.peak_level');
    for (const sid of scope ? scope.sids : state.students.map((s) => s.id)) if (state.peak[sid]) upPeak.run(yearId, sid, state.peak[sid]);
    const rseq = (q('SELECT MAX(seq) AS m FROM save_reports').get().m || 0) + 1;
    q('INSERT INTO save_reports (id, seq, year_id, request_id, data) VALUES (?, ?, ?, ?, ?)').run(batch.id, rseq, yearId, requestId || null, JSON.stringify(batch));
    return batch;
  }

  /** The latest score save of a year (kept per year, so work in one year never changes another's view). */
  function lastReport(yearId) {
    const own = kvGet('lastReport:' + yearId, null);
    if (own) return own;
    const legacy = kvGet('lastReportId', null); // written by the 0.1 migration (one year only)
    return legacy && q('SELECT 1 FROM save_reports WHERE id = ? AND year_id = ?').get(legacy, yearId) ? legacy : null;
  }

  /** The class to open: the one asked for, else the last one opened, else the newest active one. */
  function currentClass(classId) {
    let ctx = (classId || kvGet('currentClass', null)) && classContext(classId || kvGet('currentClass', null));
    if (!ctx) {
      const first = q(`SELECT c.id FROM classes c JOIN grades g ON g.id = c.grade_id JOIN academic_years y ON y.id = g.year_id
        WHERE c.archived_at IS NULL ORDER BY (y.status = 'active') DESC, y.created_at DESC, g.sort, c.sort LIMIT 1`).get();
      need(first, 'No class yet');
      ctx = classContext(first.id);
    }
    return ctx;
  }

  /**
   * XP per pupil per subject for one year. Rows without a subject are grouped as opening XP carried
   * in from version 0.1 ("carry:" keys) or as "Badges & other".
   */
  function subjectXp(yearId) {
    const out = {};
    for (const r of q(`SELECT l.pupil_id, l.subject_id, s.name, CASE WHEN l.subject_id IS NULL AND l.key LIKE 'carry:%' THEN 1 ELSE 0 END AS carry, SUM(l.xp) AS xp
      FROM ledger l LEFT JOIN subjects s ON s.id = l.subject_id WHERE l.year_id = ? GROUP BY l.pupil_id, l.subject_id, carry ORDER BY xp DESC`).all(yearId)) {
      if (!r.xp) continue;
      const name = r.subject_id ? r.name : r.carry ? 'Earlier XP (before this app)' : 'Badges & other';
      (out[r.pupil_id] = out[r.pupil_id] || []).push({ subjectId: r.subject_id, name, xp: r.xp });
    }
    return out;
  }

  /**
   * The projector's read model: only what the classroom display shows. It is derived here so the
   * display window never receives results, scores, percentages or ledger details.
   */
  function displayData(ctx) {
    const st = engineState(ctx.year_id);
    const roster = rosterIds(ctx.class_id, ctx.year_id);
    const pupils = st.students.filter((s) => roster.has(s.id));
    const isCarry = (e) => e.key.startsWith('carry:');
    const mine = st.ledger.filter((e) => roster.has(e.sid));
    const tv = termsOf(ctx.year_id);
    const dateOf = new Map(st.assessments.map((a) => [a.id, a.date]));
    const term = tv.terms[tv.current - 1];
    const since = st.ledger.reduce((m, e) => Math.max(m, Date.parse(e.at)), 0) - 14 * 864e5;
    const recent = mine.filter((e) => !isCarry(e) && Date.parse(e.at) >= since);
    const scored = st.assessments.filter((a) => a.finalized && a.kind === 'score').sort(E.byDate);
    const avgRecent = (sid) => {
      const h = scored.map((a) => { const r = (st.results[a.id] || {})[sid]; return r && E.SCORED.has(r.status) && r.score != null ? E.pct(r.score, a.max) : null; })
        .filter((x) => x != null).slice(-3);
      return h.length ? h.reduce((x, y) => x + y, 0) / h.length : null;
    };
    const slim = (b) => b && {
      id: b.id,
      levelUps: b.levelUps.filter((l) => roster.has(l.sid)).map((l) => ({ sid: l.sid, from: l.from, to: l.to, title: l.title })),
      unlocks: b.unlocks.filter((u) => roster.has(u.sid)).map((u) => ({ sid: u.sid, item: { name: u.item.name } })),
      achievements: b.achievements.filter((x) => roster.has(x.sid)).map((x) => ({ sid: x.sid, id: x.id })),
      petUps: (b.petUps || []).filter((x) => roster.has(x.sid)).map((x) => ({ sid: x.sid, from: x.from, to: x.to, name: x.name })),
    };
    const celebrations = [];
    for (const b of st.batches.slice().reverse()) {
      if (b.id === 'b1') continue;
      for (const l of b.levelUps) {
        if (!roster.has(l.sid) || celebrations.some((x) => x.sid === l.sid)) continue;
        const u = b.unlocks.filter((x) => x.sid === l.sid).pop();
        celebrations.push({ sid: l.sid, from: l.from, to: l.to, title: l.title, unlock: u ? u.item.name : null });
      }
      if (celebrations.length >= 6) break;
    }
    const moments = (sid) => {
      const set = new Set();
      for (const e of recent) {
        if (e.sid !== sid || e.kind !== 'award') continue;
        if (e.label === 'Improvement bonus') set.add('Getting stronger');
        if (e.label === 'Personal best') set.add('Personal best!');
      }
      return Array.from(set);
    };
    const badgeWall = {};
    st.batches.filter((b) => Date.parse(b.at) >= since).forEach((b) => b.achievements.forEach((x) => {
      if (x.id === 'century' || x.id === 'first_steps' || !roster.has(x.sid)) return;
      (badgeWall[x.id] = badgeWall[x.id] || new Set()).add(x.sid);
    }));
    const pets = petsOf(ctx.year_id, pupils.map((s) => s.id));
    const peaks = petPeaks(ctx.year_id);
    const lastId = lastReport(ctx.year_id);
    const last = st.batches.find((b) => b.id === lastId);
    return {
      version: 1,
      className: classLabel(ctx),
      yearName: ctx.year_name,
      quest: kvGet('quest', DEFAULT_QUEST),
      termName: term.name,
      // The class quest runs per term: XP earned together in the current term.
      questXp: mine.reduce((n, e) => (isCarry(e) || ledgerTerm(e, dateOf, tv.terms) !== tv.current ? n : n + e.xp), 0),
      display: kvGet('display', DEFAULT_DISPLAY),
      pupils: pupils.map((s) => { const sum = E.studentSummary(st, s.id);
        return { id: s.id, name: s.name, displayName: s.displayName, archetype: s.archetype, skin: s.skin, hair: s.hair, hairStyle: s.hairStyle, look: s.look,
          level: sum.level, appearanceLevel: sum.appearanceLevel,
          pet: (() => { const pi = E.petInfo(st, s.id, peaks[s.id]); return { species: pets[s.id].species, name: pets[s.id].name, stage: pi.stage, accessories: pi.accessories, trophies: pi.trophies, charm: sum.appearanceLevel >= 8 }; })() }; }),
      raid: (() => {
        const r = (st.raids[ctx.class_id] || [])[tv.current - 1];
        if (!r) return null;
        return { boss: r.boss, termNo: r.termNo, termName: term.name, hp: r.hp, dealt: r.dealt, left: r.left, status: r.status, phase: r.phase, phasesCleared: r.phasesCleared,
          loot: r.loot, battles: r.battles.map((b) => ({ id: b.id, subject: b.subject, type: b.type, date: b.date, shieldBreak: b.shieldBreak, total: b.total,
            hpBefore: b.hpBefore, hpAfter: b.hpAfter, finalBlow: b.finalBlow, resting: b.resting,
            hits: b.hits.map((h) => ({ sid: h.sid, damage: h.damage, crit: h.crit, surge: h.surge, makeup: h.makeup, skills: h.skills })) })) };
      })(),
      raidSeen: kvGet('raidSeen', {}),
      celebrations,
      rising: pupils.map((s) => ({ sid: s.id, moments: moments(s.id) })).filter((x) => x.moments.length).slice(0, 5),
      badgeWall: Object.entries(badgeWall).map(([id, set]) => ({ id, count: set.size })),
      excellence: pupils.filter((s) => { const v = avgRecent(s.id); return v != null && v >= 0.9; }).map((s) => s.id),
      leaders: pupils.map((s) => ({ sid: s.id, xp: recent.reduce((n, e) => (e.sid === s.id ? n + e.xp : n), 0) })).sort((a, b) => b.xp - a.xp).slice(0, 5),
      lastBatch: slim(last),
      lastLevelUpBatch: slim(st.batches.filter((b) => b.levelUps.some((l) => roster.has(l.sid)) || (b.petUps || []).some((x) => roster.has(x.sid))).pop()),
      celebratedLast: !!(last && kvGet('celebrated', {})[last.id]),
    };
  }

  // ---- CSV import: plan (read-only) and apply ---------------------------------------------------
  const nameKey = (first, last) => (String(first || '') + ' ' + String(last || '')).trim().replace(/\s+/g, ' ').toLowerCase();
  /**
   * Status of every row of a pupil list, against the identities in this database and (when given)
   * the enrollments of one year. Possible duplicates are never merged automatically.
   */
  function planImport(text, yearId) {
    const list = CSV.readPupilList(text);
    if (list.error) return { format: list.format, error: list.error, rows: [], counts: {} };
    const byId = new Map(q('SELECT * FROM pupils').all().map((p) => [p.id, p]));
    const byName = new Map();
    for (const p of byId.values()) { const k = nameKey(p.first_name, p.last_name); if (!byName.has(k)) byName.set(k, p); }
    const enrolledIn = new Map(yearId ? q(`SELECT e.pupil_id, c.name AS class_name, g.name AS grade_name FROM enrollments e JOIN classes c ON c.id = e.class_id
      JOIN grades g ON g.id = c.grade_id WHERE e.year_id = ?`).all(yearId).map((r) => [r.pupil_id, classLabel(r)]) : []);
    const seenInFile = new Map();
    const fullName = (p) => `${p.first_name}${p.last_name ? ' ' + p.last_name : ''}`;
    const rows = list.rows.map((r) => {
      const out = { row: r.row, first: r.first, last: r.last, display: r.display, character: r.character };
      if (r.reason) return Object.assign(out, { status: 'invalid', reason: r.reason });
      const known = r.pupilId && byId.get(r.pupilId);
      if (known) {
        if (seenInFile.has('id:' + known.id)) return Object.assign(out, { status: 'invalid', reason: `Row ${r.row}: the same pupil is listed twice (see row ${seenInFile.get('id:' + known.id)})` });
        seenInFile.set('id:' + known.id, r.row);
        // Existing pupils are never overwritten: differences are shown, not applied.
        const differences = [];
        if (r.first !== known.first_name || (r.last || '') !== (known.last_name || '')) differences.push(`name in file: ${(r.first + ' ' + r.last).trim()} (kept: ${fullName(known)})`);
        if (r.display && r.display !== known.display_name) differences.push(`display name in file: ${r.display} (kept: ${known.display_name})`);
        if (r.character && r.character !== known.archetype) differences.push(`character in file: ${r.character} (kept: ${known.archetype})`);
        Object.assign(out, { pupilId: known.id, name: fullName(known), differences });
        if (enrolledIn.has(known.id)) return Object.assign(out, { status: 'enrolled', className: enrolledIn.get(known.id) });
        return Object.assign(out, { status: 'existing' });
      }
      const key = nameKey(r.first, r.last);
      const match = byName.get(key);
      const earlier = seenInFile.get('name:' + key);
      seenInFile.set('name:' + key, seenInFile.get('name:' + key) || r.row);
      if (match) return Object.assign(out, { status: 'duplicate', matchId: match.id, matchName: fullName(match), matchClass: enrolledIn.get(match.id) || null });
      if (earlier) return Object.assign(out, { status: 'duplicate', matchRow: earlier, matchName: `row ${earlier} of this file` });
      return Object.assign(out, { status: 'new' });
    });
    const counts = {};
    for (const r of rows) counts[r.status] = (counts[r.status] || 0) + 1;
    return { format: list.format, rows, counts };
  }

  /** Create identities and enrollments for a reviewed plan. Never creates assessments, results, ledger rows, badges or progression. */
  function applyImport(plan, yearId, classId, decisions, t) {
    const enrolled = yearPupilIds(yearId);
    let added = 0, reused = 0, skipped = 0, n = q('SELECT COUNT(*) AS n FROM pupils').get().n;
    const enroll = (pid) => { q('INSERT INTO enrollments (id, year_id, class_id, pupil_id, created_at) VALUES (?, ?, ?, ?, ?)').run(uuidv7(), yearId, classId, pid, t); enrolled.add(pid); };
    const create = (r) => {
      const id = uuidv7();
      const first = text(r.first, 'First name', 60);
      const last = optText(r.last, 'Last name', 60) || '';
      const archetype = ARCHETYPES.includes(r.character) ? r.character : ARCHETYPES[n % ARCHETYPES.length];
      q('INSERT INTO pupils (id, first_name, last_name, display_name, archetype, skin, hair, hair_style, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, first, last, r.display || shortName(first, last), archetype, n % 5, '#1b1b1b', n % 4, t);
      n++;
      enroll(id); added++;
    };
    for (const r of plan.rows) {
      if (r.status === 'invalid' || r.status === 'enrolled') { skipped++; continue; }
      if (r.status === 'new') { create(r); continue; }
      if (r.status === 'existing') { if (enrolled.has(r.pupilId)) skipped++; else { enroll(r.pupilId); reused++; } continue; }
      // possible duplicate: the teacher decides
      const d = decisions[r.row] || decisions[String(r.row)];
      need(d === 'same' || d === 'new', `Row ${r.row}: choose "same pupil" or "new pupil" for ${r.first} ${r.last}`.trim());
      if (d === 'new') create(r);
      else if (r.matchId && !enrolled.has(r.matchId)) { enroll(r.matchId); reused++; }
      else skipped++;
    }
    return { added, reused, skipped };
  }

  // ---- validation of score entries ------------------------------------------------------------
  const SCORE_STATUSES = new Set(E.SCORE_STATUSES.map((s) => s.id));
  const ACTIVITY_STATUSES = new Set(E.ACTIVITY_STATUSES.map((s) => s.id));
  function checkEntry(a, max, pid, r) {
    need(r && typeof r === 'object', `Result for ${pid} is invalid`);
    if (a.kind === 'activity') {
      need(ACTIVITY_STATUSES.has(r.status), `Unknown status "${r.status}"`);
      return { status: r.status, score: null };
    }
    need(SCORE_STATUSES.has(r.status), `Unknown status "${r.status}"`);
    if (!E.SCORED.has(r.status)) return { status: r.status, score: null };
    need(typeof r.score === 'number' && Number.isFinite(r.score), 'Every entered score must be a number');
    need(r.score >= 0 && r.score <= max, `Scores must be between 0 and ${max}`);
    return { status: r.status, score: r.score };
  }

  // =====================================================================================
  // Public API (called through IPC by the renderer; see electron/main.js)
  // =====================================================================================
  const api = {
    getStartupInfo() {
      const p = profile();
      return { hasWorkspace: !!p, teacherName: p ? p.display_name : null };
    },

    /** First-run setup: profile, first year, one grade/class, subjects, pupils. */
    setupWorkspace(args) {
      const requestId = requestIdOf(args);
      return once(requestId, 'setupWorkspace', () => {
        need(!profile(), 'This workspace is already set up');
        const teacher = text(args.teacherName, 'Your name', 80);
        const school = optText(args.schoolName, 'School name', 120);
        const yearName = text(args.yearName, 'Academic year name', 40);
        const gradeName = text(args.gradeName, 'Grade', 40);
        const className = optText(args.className, 'Section name', 60);
        const subjects = (Array.isArray(args.subjects) ? args.subjects : []).map((s) => String(s).trim()).filter(Boolean);
        need(subjects.length > 0, 'Add at least one subject');
        need(new Set(subjects.map((s) => s.toLowerCase())).size === subjects.length, 'Subject names must be different');
        subjects.forEach((s) => text(s, 'Subject name', 60));
        const pupils = Array.isArray(args.pupils) ? args.pupils : [];
        const t = now();
        q('INSERT INTO teacher_profile (id, display_name, school_name, created_at) VALUES (1, ?, ?, ?)').run(teacher, school, t);
        const yearId = uuidv7(), gradeId = uuidv7(), classId = uuidv7();
        q("INSERT INTO academic_years (id, teacher_id, name, status, rules_version, created_at) VALUES (?, 1, ?, 'active', 1, ?)").run(yearId, yearName, t);
        q('INSERT INTO grades (id, year_id, name, sort) VALUES (?, ?, ?, 0)').run(gradeId, yearId, gradeName);
        q('INSERT INTO classes (id, grade_id, name, sort) VALUES (?, ?, ?, 0)').run(classId, gradeId, className);
        subjects.forEach((s, i) => q('INSERT INTO subjects (id, class_id, name, sort) VALUES (?, ?, ?, ?)').run(uuidv7(), classId, s, i));
        const added = addPupils(pupils, yearId, classId, t);
        kvSet('quest', DEFAULT_QUEST);
        kvSet('currentClass', classId);
        audit('workspace_setup', yearId, { teacher, year: yearName, grade: gradeName, class: className, subjects: subjects.length, pupils: added });
        return { yearId, classId, pupils: added };
      });
    },

    /** Years → grades → classes → subjects, for navigation. */
    getContext() {
      const years = q('SELECT * FROM academic_years ORDER BY created_at').all();
      return years.map((y) => ({ id: y.id, name: y.name, status: y.status,
        grades: q('SELECT * FROM grades WHERE year_id = ? AND archived_at IS NULL ORDER BY sort, name').all(y.id).map((g) => ({ id: g.id, name: g.name,
          classes: q('SELECT * FROM classes WHERE grade_id = ? AND archived_at IS NULL ORDER BY sort, name').all(g.id).map((c) => ({ id: c.id, name: c.name,
            subjects: q('SELECT id, name FROM subjects WHERE class_id = ? AND archived_at IS NULL ORDER BY sort, name').all(c.id) })) })) }));
    },

    /** Everything the screens need for one class, in the shape the existing screens use. */
    getClassView(args) {
      const p = profile();
      need(p, 'No workspace yet');
      const ctx = currentClass(args && args.classId);
      const yearId = ctx.year_id;
      const st = engineState(yearId);
      const roster = rosterIds(ctx.class_id, yearId);
      const subjects = q('SELECT id, name FROM subjects WHERE class_id = ? AND archived_at IS NULL ORDER BY sort, name').all(ctx.class_id);
      const subjectIds = new Set(subjects.map((s) => s.id));
      const classAssessments = q('SELECT * FROM assessments WHERE subject_id IN (SELECT id FROM subjects WHERE class_id = ?) AND status <> \'archived\' ORDER BY date, created_at').all(ctx.class_id)
        .filter((a) => subjectIds.has(a.subject_id));
      const subjectName = new Map(subjects.map((s) => [s.id, s.name]));
      const tv = termsOf(yearId);
      const termOfDate = (d) => T.termOf(d, tv.terms);
      const dateOf = new Map(st.assessments.map((a) => [a.id, a.date]));
      for (const e of st.ledger) e.term = ledgerTerm(e, dateOf, tv.terms);
      const results = {};
      for (const a of classAssessments) results[a.id] = st.results[a.id] || {};
      // Archived assessments stay visible to the teacher (D6), with their results, outside the reward screens.
      const archived = q("SELECT a.*, s.name AS subject_name FROM assessments a JOIN subjects s ON s.id = a.subject_id WHERE s.class_id = ? AND a.status = 'archived' ORDER BY a.date, a.created_at")
        .all(ctx.class_id).map((a) => ({ id: a.id, title: a.title, subject: a.subject_name, category: a.category, kind: a.kind,
          max: a.max == null ? undefined : a.max, date: a.date, term: termOfDate(a.date), results: st.results[a.id] || {} }));
      return {
        version: 2,
        context: { yearId, yearName: ctx.year_name, yearStatus: ctx.year_status, gradeName: ctx.grade_name, className: ctx.class_name, classId: ctx.class_id, subjects },
        classInfo: { name: classLabel(ctx), teacher: p.display_name, school: p.school_name, term: ctx.year_name, quest: kvGet('quest', DEFAULT_QUEST) },
        students: st.students.filter((s) => roster.has(s.id)),
        otherPupils: st.students.filter((s) => !roster.has(s.id)),
        assessments: classAssessments.map((a) => ({ id: a.id, title: a.title, subject: subjectName.get(a.subject_id), subjectId: a.subject_id,
          category: a.category, kind: a.kind, max: a.max == null ? undefined : a.max, date: a.date, term: termOfDate(a.date), finalized: a.status === 'final', pending: a.status === 'draft' })),
        terms: tv.terms,
        currentTerm: tv.current,
        grading: { mode: E.gradingMode(ctx.grade_name, T.startYearOf(year(yearId))), weights: weightsFor(subjects) },
        termsCustom: tv.custom,
        results,
        archived,
        subjectXp: subjectXp(yearId),
        ledger: st.ledger,
        achievements: st.achievements,
        batches: st.batches,
        peak: st.peak,
        pets: petsOf(yearId, st.students.map((s) => s.id)),
        raids: st.raids[ctx.class_id] || [],
        raidPlan: Object.assign({}, E.RAID.EXPECTED, kvGet('raidPlan:' + ctx.class_id, {})),
        raidLoot: st.raidLoot,
        petPeak: petPeaks(yearId),
        drafts: kvGet('drafts', {}),
        display: kvGet('display', DEFAULT_DISPLAY),
        celebrated: kvGet('celebrated', {}),
        lastBatchId: lastReport(yearId),
        demoScores: {},
      };
    },

    selectClass(args) {
      need(args && classContext(args.classId), 'Class not found');
      kvSet('currentClass', args.classId);
      return { ok: true };
    },

    createAssessment(args) {
      const requestId = requestIdOf(args);
      return once(requestId, 'createAssessment', () => {
        const s = q(`SELECT s.*, g.year_id FROM subjects s JOIN classes c ON c.id = s.class_id JOIN grades g ON g.id = c.grade_id WHERE s.id = ?`).get(args.subjectId);
        need(s, 'Subject not found');
        activeYear(s.year_id);
        const kind = args.kind === 'activity' ? 'activity' : 'score';
        const max = kind === 'score' ? Number(args.max) : null;
        if (kind === 'score') need(Number.isInteger(max) && max > 0 && max <= 1000, 'Max score must be a whole number above 0');
        const date = args.date && /^\d{4}-\d{2}-\d{2}$/.test(args.date) ? args.date : today();
        const id = uuidv7();
        q("INSERT INTO assessments (id, subject_id, title, category, kind, max, date, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', ?)")
          .run(id, s.id, text(args.title, 'Title', 120), text(args.category || 'Written Work', 'Category', 60), kind, max, date, now());
        return { id };
      });
    },

    /** Save the score grid for one assessment. results = { pupilId: { status, score } } for the class roster. */
    saveResults(args) {
      const requestId = requestIdOf(args);
      return once(requestId, 'saveResults', () => {
        const a = assessmentContext(args.assessmentId);
        need(a, 'Assessment not found');
        activeYear(a.year_id);
        need(a.status !== 'archived', 'This assessment is archived. Restore it first.');
        let max = a.max;
        if (a.kind === 'score' && args.max !== undefined && args.max !== a.max) {
          need(a.status === 'draft', 'The max score can only be changed before the first save');
          max = Number(args.max);
          need(Number.isInteger(max) && max > 0 && max <= 1000, 'Max score must be a whole number above 0');
          q('UPDATE assessments SET max = ? WHERE id = ?').run(max, a.id);
        }
        need(args.results && typeof args.results === 'object' && !Array.isArray(args.results), 'results are required');
        const roster = rosterIds(a.class_id, a.year_id);
        const inYear = yearPupilIds(a.year_id);
        const existing = new Map(q('SELECT * FROM results WHERE assessment_id = ?').all(a.id).map((r) => [r.pupil_id, r]));
        const previousSids = Array.from(existing.keys());
        const t = now();
        const ev = q(`INSERT INTO result_events (id, request_id, assessment_id, pupil_id, old_status, old_score, new_status, new_score, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
        const incoming = new Map();
        for (const [pid, r] of Object.entries(args.results)) {
          need(inYear.has(pid), 'A pupil in this grid is not enrolled in this academic year');
          need(existing.has(pid) || roster.has(pid), 'New results can only be entered for pupils on this class roster');
          incoming.set(pid, checkEntry(a, max, pid, r));
        }
        let changed = 0;
        // Pupils on the roster who were left blank lose their earlier result; pupils who moved class keep theirs (D11).
        for (const [pid, old] of existing) {
          if (incoming.has(pid) || !roster.has(pid)) continue;
          q('DELETE FROM results WHERE assessment_id = ? AND pupil_id = ?').run(a.id, pid);
          ev.run(uuidv7(), requestId, a.id, pid, old.status, old.score, null, null, t);
          changed++;
        }
        for (const [pid, r] of incoming) {
          const old = existing.get(pid);
          if (old && old.status === r.status && old.score === r.score) continue;
          if (old) q('UPDATE results SET status = ?, score = ?, updated_at = ? WHERE assessment_id = ? AND pupil_id = ?').run(r.status, r.score, t, a.id, pid);
          else q('INSERT INTO results (assessment_id, pupil_id, status, score, updated_at) VALUES (?, ?, ?, ?, ?)').run(a.id, pid, r.status, r.score, t);
          ev.run(uuidv7(), requestId, a.id, pid, old ? old.status : null, old ? old.score : null, r.status, r.score, t);
          changed++;
        }
        const wasFinal = a.status === 'final';
        if (!wasFinal) q("UPDATE assessments SET status = 'final' WHERE id = ?").run(a.id);
        const batch = reconcileYear(a.year_id, { label: a.title, assessmentId: a.id }, a.id, previousSids, requestId, (b) => {
          b.live = true;
          b.mode = !wasFinal ? 'first' : b.entries.length ? 'correction' : 'resave';
          b.blank = Number.isInteger(args.blank) ? args.blank : 0;
        });
        const drafts = kvGet('drafts', {});
        if (drafts[a.id]) { delete drafts[a.id]; kvSet('drafts', drafts); }
        kvSet('lastReport:' + a.year_id, batch.id);
        if (isReopened(a.year_id) && changed) audit('edit_in_reopened_year', a.year_id, { assessment: a.title, changed });
        return { reportId: batch.id, mode: batch.mode, changed };
      });
    },

    archiveAssessment(args) {
      const requestId = requestIdOf(args);
      return once(requestId, 'archiveAssessment', () => {
        const a = assessmentContext(args.assessmentId);
        need(a, 'Assessment not found');
        activeYear(a.year_id);
        if (a.status === 'archived') return { ok: true, noop: true };
        const n = q('SELECT COUNT(*) AS n FROM results WHERE assessment_id = ?').get(a.id).n;
        need(n > 0, 'This assessment has no results. Delete the draft instead.');
        q("UPDATE assessments SET status = 'archived' WHERE id = ?").run(a.id);
        const sids = q('SELECT pupil_id FROM results WHERE assessment_id = ?').all(a.id).map((r) => r.pupil_id);
        const batch = reconcileYear(a.year_id, { label: 'Archived: ' + a.title, assessmentId: a.id }, a.id, sids, requestId);
        audit('assessment_archived', a.year_id, { assessment: a.title, id: a.id, reversals: batch.entries.length });
        return { ok: true, reportId: batch.id };
      });
    },

    restoreAssessment(args) {
      const requestId = requestIdOf(args);
      return once(requestId, 'restoreAssessment', () => {
        const a = assessmentContext(args.assessmentId);
        need(a, 'Assessment not found');
        activeYear(a.year_id);
        if (a.status !== 'archived') return { ok: true, noop: true };
        q("UPDATE assessments SET status = 'final' WHERE id = ?").run(a.id);
        const batch = reconcileYear(a.year_id, { label: 'Restored: ' + a.title, assessmentId: a.id }, a.id, [], requestId);
        audit('assessment_restored', a.year_id, { assessment: a.title, id: a.id, awards: batch.entries.length });
        return { ok: true, reportId: batch.id };
      });
    },

    deleteDraftAssessment(args) {
      const requestId = requestIdOf(args);
      return once(requestId, 'deleteDraftAssessment', () => {
        const a = assessmentContext(args.assessmentId);
        if (!a) return { ok: true, noop: true };
        activeYear(a.year_id);
        need(a.status === 'draft', 'Only drafts can be deleted. Archive saved assessments instead.');
        need(q('SELECT COUNT(*) AS n FROM results WHERE assessment_id = ?').get(a.id).n === 0, 'This assessment has results. Archive it instead.');
        need(q('SELECT COUNT(*) AS n FROM ledger WHERE assessment_id = ?').get(a.id).n === 0, 'This assessment has reward history. Archive it instead.');
        q('DELETE FROM assessments WHERE id = ?').run(a.id);
        const drafts = kvGet('drafts', {});
        if (drafts[a.id]) { delete drafts[a.id]; kvSet('drafts', drafts); }
        audit('assessment_deleted', a.year_id, { assessment: a.title, id: a.id });
        return { ok: true };
      });
    },

    /**
     * Edit an assessment's details. The title can always change (past reward labels keep the old
     * text, D4). Category and date decide which quizzes are compared for bonuses, so they are
     * locked once results have been rewarded.
     */
    updateAssessment(args) {
      const requestId = requestIdOf(args);
      return once(requestId, 'updateAssessment', () => {
        const a = assessmentContext(args.assessmentId);
        need(a, 'Assessment not found');
        activeYear(a.year_id);
        need(a.status !== 'archived', 'This assessment is archived. Restore it first.');
        const title = args.title === undefined ? a.title : text(args.title, 'Title', 120);
        const category = args.category === undefined ? a.category : text(args.category, 'Category', 60);
        const date = args.date === undefined ? a.date : args.date;
        need(/^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(date + 'T00:00:00Z')), 'Date must be a valid date');
        if (a.status !== 'draft') need(category === a.category && date === a.date, 'Category and date are locked after results are saved, to keep past rewards comparable');
        q('UPDATE assessments SET title = ?, category = ?, date = ? WHERE id = ?').run(title, category, date, a.id);
        if (a.status !== 'draft' && title !== a.title) audit('assessment_renamed', a.year_id, { id: a.id, from: a.title, to: title });
        return { ok: true };
      });
    },

    /** Read model for the projector window (see displayData). */
    getDisplayData(args) {
      need(profile(), 'No workspace yet');
      return displayData(currentClass(args && args.classId));
    },

    /** Autosave of an unsaved score grid (no rewards). */
    saveDraft(args) {
      need(args && typeof args.assessmentId === 'string', 'assessmentId is required');
      const a = assessmentContext(args.assessmentId);
      need(a, 'Assessment not found');
      activeYear(a.year_id);
      const d = args.draft;
      need(d && typeof d === 'object' && d.rows && typeof d.rows === 'object', 'Draft is invalid');
      need(JSON.stringify(d).length < 200000, 'Draft is too large');
      return tx(() => {
        const drafts = kvGet('drafts', {});
        drafts[a.id] = { max: Number(d.max) || a.max, rows: d.rows, dirty: true };
        kvSet('drafts', drafts);
        return { ok: true };
      });
    },

    saveDisplaySettings(args) {
      return tx(() => {
        if (args && args.display) {
          const d = args.display;
          need(typeof d.leaderboard === 'boolean' && ['full', 'short', 'none'].includes(d.names), 'Display settings are invalid');
          need(d.raidNumbers === undefined || typeof d.raidNumbers === 'boolean', 'Display settings are invalid');
          kvSet('display', { leaderboard: d.leaderboard, names: d.names, raidNumbers: d.raidNumbers !== false });
        }
        if (args && typeof args.raidSeenId === 'string' && args.raidSeenId.length < 80) {
          const seen = kvGet('raidSeen', {});
          seen[args.raidSeenId] = true;
          kvSet('raidSeen', seen);
        }
        if (args && typeof args.celebratedReportId === 'string') {
          const c = kvGet('celebrated', {});
          c[args.celebratedReportId] = true;
          kvSet('celebrated', c);
        }
        return { ok: true };
      });
    },

    /** Identity edits (name, character). Allowed in any year state; audited. */
    savePupil(args) {
      const requestId = requestIdOf(args);
      return once(requestId, 'savePupil', () => {
        const p = args.pupil || {};
        const row = q('SELECT * FROM pupils WHERE id = ?').get(p.id);
        need(row, 'Pupil not found');
        const next = {
          first: p.firstName !== undefined ? text(p.firstName, 'First name', 60) : row.first_name,
          last: p.lastName !== undefined ? (optText(p.lastName, 'Last name', 60) || '') : row.last_name,
          display: p.displayName !== undefined ? text(p.displayName, 'Display name', 60) : row.display_name,
          archetype: p.archetype !== undefined ? p.archetype : row.archetype,
        };
        need(ARCHETYPES.includes(next.archetype), 'Unknown character type');
        const hairStyle = p.hairStyle !== undefined ? Number(p.hairStyle) : row.hair_style;
        need(Number.isInteger(hairStyle) && hairStyle >= 0 && hairStyle <= 3, 'Unknown hair style');
        q('UPDATE pupils SET first_name = ?, last_name = ?, display_name = ?, archetype = ?, hair_style = ? WHERE id = ?').run(next.first, next.last, next.display, next.archetype, hairStyle, row.id);
        if (p.look !== undefined) {
          need(LOOKS.includes(p.look), 'Look must be girl or boy');
          const all = looks();
          all[row.id] = p.look;
          kvSet('looks', all);
        }
        audit('pupil_edited', null, { pupil: row.id, changes: Object.keys(p).filter((k) => k !== 'id') });
        return { ok: true };
      });
    },

    // ---- M2: workspace structure -------------------------------------------------------------
    updateProfile(args) {
      const requestId = requestIdOf(args);
      return once(requestId, 'updateProfile', () => {
        need(profile(), 'No workspace yet');
        const name = text(args.displayName, 'Your name', 80);
        const school = optText(args.schoolName, 'School name', 120);
        q('UPDATE teacher_profile SET display_name = ?, school_name = ? WHERE id = 1').run(name, school);
        audit('profile_updated', null, { name, school });
        return { ok: true };
      });
    },

    /** A new, empty academic year (carry-over arrives with the new-year wizard in M4). */
    createYear(args) {
      const requestId = requestIdOf(args);
      return once(requestId, 'createYear', () => {
        need(profile(), 'No workspace yet');
        const name = text(args.name, 'Academic year name', 40);
        need(!q('SELECT 1 FROM academic_years WHERE name = ?').get(name), `There is already an academic year called "${name}"`);
        const id = uuidv7();
        q("INSERT INTO academic_years (id, teacher_id, name, status, rules_version, created_at) VALUES (?, 1, ?, 'active', 1, ?)").run(id, name, now());
        audit('year_created', id, { name });
        return { id };
      });
    },

    renameYear(args) {
      const requestId = requestIdOf(args);
      return once(requestId, 'renameYear', () => {
        const y = activeYear(args.yearId);
        const name = text(args.name, 'Academic year name', 40);
        need(!q('SELECT 1 FROM academic_years WHERE name = ? AND id <> ?').get(name, y.id), `There is already an academic year called "${name}"`);
        q('UPDATE academic_years SET name = ? WHERE id = ?').run(name, y.id);
        audit('year_renamed', y.id, { from: y.name, to: name });
        return { ok: true };
      });
    },

    /** Create (no gradeId) or rename a grade. A new grade gets one class with a blank name. */
    saveGrade(args) {
      const requestId = requestIdOf(args);
      return once(requestId, 'saveGrade', () => {
        const name = text(args.name, 'Grade', 40);
        if (args.gradeId) {
          const g = q('SELECT * FROM grades WHERE id = ?').get(args.gradeId);
          need(g, 'Grade not found');
          activeYear(g.year_id);
          need(!q('SELECT 1 FROM grades WHERE year_id = ? AND name = ? AND id <> ?').get(g.year_id, name, g.id), `This year already has "${name}"`);
          q('UPDATE grades SET name = ? WHERE id = ?').run(name, g.id);
          audit('grade_renamed', g.year_id, { from: g.name, to: name });
          return { id: g.id };
        }
        const y = activeYear(args.yearId);
        need(!q('SELECT 1 FROM grades WHERE year_id = ? AND name = ?').get(y.id, name), `This year already has "${name}"`);
        const gid = uuidv7(), cid = uuidv7();
        const sort = q('SELECT COUNT(*) AS n FROM grades WHERE year_id = ?').get(y.id).n;
        q('INSERT INTO grades (id, year_id, name, sort) VALUES (?, ?, ?, ?)').run(gid, y.id, name, sort);
        q('INSERT INTO classes (id, grade_id, name, sort) VALUES (?, ?, NULL, 0)').run(cid, gid);
        audit('grade_created', y.id, { name });
        return { id: gid, classId: cid };
      });
    },

    /**
     * Create or rename a class (section). A blank name is allowed only while the grade has a
     * single class: adding a second class needs `firstClassName` for the existing unnamed one.
     */
    saveClass(args) {
      const requestId = requestIdOf(args);
      return once(requestId, 'saveClass', () => {
        const name = optText(args.name, 'Section name', 60);
        if (args.classId) {
          const ctx = classContext(args.classId);
          need(ctx, 'Section not found');
          activeYear(ctx.year_id);
          const siblings = q('SELECT COUNT(*) AS n FROM classes WHERE grade_id = ? AND id <> ?').get(ctx.grade_id, ctx.class_id).n;
          need(name || siblings === 0, 'Every section needs a name when a grade has more than one section');
          if (name) need(!q('SELECT 1 FROM classes WHERE grade_id = ? AND name = ? AND id <> ?').get(ctx.grade_id, name, ctx.class_id), `${ctx.grade_name} already has a section called "${name}"`);
          q('UPDATE classes SET name = ? WHERE id = ?').run(name, ctx.class_id);
          audit('section_renamed', ctx.year_id, { grade: ctx.grade_name, from: ctx.class_name, to: name });
          return { id: ctx.class_id };
        }
        const g = q('SELECT * FROM grades WHERE id = ?').get(args.gradeId);
        need(g, 'Grade not found');
        activeYear(g.year_id);
        need(name, 'A new section needs a name');
        const unnamed = q('SELECT * FROM classes WHERE grade_id = ? AND name IS NULL').get(g.id);
        if (unnamed) {
          const first = optText(args.firstClassName, 'Name of the existing section', 60);
          need(first, `Please also name the existing ${g.name} section, so the two can be told apart`);
          need(first.toLowerCase() !== name.toLowerCase(), 'The two sections need different names');
          q('UPDATE classes SET name = ? WHERE id = ?').run(first, unnamed.id);
          audit('section_renamed', g.year_id, { grade: g.name, from: null, to: first });
        }
        need(!q('SELECT 1 FROM classes WHERE grade_id = ? AND name = ?').get(g.id, name), `${g.name} already has a section called "${name}"`);
        const id = uuidv7();
        const sort = q('SELECT COUNT(*) AS n FROM classes WHERE grade_id = ?').get(g.id).n;
        q('INSERT INTO classes (id, grade_id, name, sort) VALUES (?, ?, ?, ?)').run(id, g.id, name, sort);
        audit('section_created', g.year_id, { grade: g.name, name });
        return { id };
      });
    },

    /** Create (classId) or rename (subjectId) a subject. */
    saveSubject(args) {
      const requestId = requestIdOf(args);
      return once(requestId, 'saveSubject', () => {
        const name = text(args.name, 'Subject name', 60);
        if (args.subjectId) {
          const s = q('SELECT * FROM subjects WHERE id = ?').get(args.subjectId);
          need(s, 'Subject not found');
          const ctx = classContext(s.class_id);
          activeYear(ctx.year_id);
          need(!q('SELECT 1 FROM subjects WHERE class_id = ? AND name = ? AND id <> ?').get(s.class_id, name, s.id), `This section already has "${name}"`);
          q('UPDATE subjects SET name = ? WHERE id = ?').run(name, s.id);
          audit('subject_renamed', ctx.year_id, { from: s.name, to: name });
          return { id: s.id };
        }
        const ctx = classContext(args.classId);
        need(ctx, 'Section not found');
        activeYear(ctx.year_id);
        need(!q('SELECT 1 FROM subjects WHERE class_id = ? AND name = ?').get(ctx.class_id, name), `This section already has "${name}"`);
        const id = uuidv7();
        const sort = q('SELECT COUNT(*) AS n FROM subjects WHERE class_id = ?').get(ctx.class_id).n;
        q('INSERT INTO subjects (id, class_id, name, sort) VALUES (?, ?, ?, ?)').run(id, ctx.class_id, name, sort);
        audit('subject_created', ctx.year_id, { class: classLabel(ctx), name });
        return { id };
      });
    },

    /** Hide (or show again) a grade, section or subject. Records and rewards are kept. */
    setArchived(args) {
      const requestId = requestIdOf(args);
      return once(requestId, 'setArchived', () => {
        const kinds = { grade: 'grades', class: 'classes', subject: 'subjects' };
        const table = kinds[args.kind];
        need(table, 'Unknown item type');
        const row = q(`SELECT * FROM ${table} WHERE id = ?`).get(args.id);
        need(row, 'Not found');
        const yearId = args.kind === 'grade' ? row.year_id : args.kind === 'class' ? classContext(row.id).year_id : classContext(row.class_id).year_id;
        activeYear(yearId);
        if (args.archived && args.kind === 'class') {
          need(q('SELECT COUNT(*) AS n FROM enrollments WHERE class_id = ? AND ended_at IS NULL').get(row.id).n === 0, 'Move or remove the pupils in this section before hiding it');
        }
        if (args.archived && args.kind === 'grade') {
          need(q('SELECT COUNT(*) AS n FROM enrollments e JOIN classes c ON c.id = e.class_id WHERE c.grade_id = ? AND e.ended_at IS NULL').get(row.id).n === 0, 'Move or remove the pupils in this grade before hiding it');
        }
        q(`UPDATE ${table} SET archived_at = ? WHERE id = ?`).run(args.archived ? now() : null, row.id);
        audit(args.archived ? `${args.kind}_archived` : `${args.kind}_unarchived`, yearId, { name: row.name });
        return { ok: true };
      });
    },

    // ---- M2: pupils and enrollment -----------------------------------------------------------
    /** Everything the Classes & Pupils screen needs for one year. */
    /** Choose a pupil's pet species and name for this year (teacher action, any time). */
    savePet(args) {
      const requestId = requestIdOf(args);
      return once(requestId, 'savePet', () => {
        const y = activeYear(args.yearId);
        need(q('SELECT 1 FROM enrollments WHERE year_id = ? AND pupil_id = ?').get(y.id, args.pupilId), 'Pupil is not in this academic year');
        need(SPECIES.includes(args.species), 'Unknown pet');
        const name = optText(args.name, 'Pet name', 30) || E.PET.SPECIES.find((x) => x.id === args.species).name;
        const pets = kvGet('pets:' + y.id, {});
        pets[args.pupilId] = { species: args.species, name };
        kvSet('pets:' + y.id, pets);
        audit('pet_saved', y.id, { pupil: args.pupilId, species: args.species, name });
        return { ok: true };
      });
    },

    /** Buy a pet treat or accessory with the pupil's gold. Price and effect come from the engine. */
    buyPetItem(args) {
      const requestId = requestIdOf(args);
      return once(requestId, 'buyPetItem', () => {
        const y = activeYear(args.yearId);
        const item = E.shopItem(args.itemId);
        need(item, 'Unknown shop item');
        need(q('SELECT 1 FROM enrollments WHERE year_id = ? AND pupil_id = ? AND ended_at IS NULL').get(y.id, args.pupilId), 'Pupil is not in a class this year');
        const st = engineState(y.id);
        const gold = E.totals(st, args.pupilId).gold;
        if (item.kind === 'accessory') need(!E.petPurchases(st, args.pupilId).some((x) => x.itemId === item.id), `Already has the ${item.name}`);
        need(gold >= item.price, `Not enough gold: ${item.name} costs ${item.price}, and there are ${gold}`);
        const id = uuidv7(), at = now();
        const key = `shop:${item.id}:${id}`;
        const seq = (q('SELECT MAX(seq) AS m FROM ledger').get().m || 0) + 1;
        q(`INSERT INTO ledger (id, seq, year_id, subject_id, key, batch, kind, pupil_id, assessment_id, xp, gold, label, detail, request_id, origin, at)
          VALUES (?, ?, ?, NULL, ?, ?, 'purchase', ?, NULL, 0, ?, ?, ?, ?, 'engine', ?)`)
          .run(id, seq, y.id, key, 'shop-' + id, args.pupilId, -item.price, 'Pet shop: ' + item.name, `Spent ${item.price} gold`, requestId, at);
        st.ledger.push({ id, key, sid: args.pupilId, xp: 0, gold: -item.price, at, kind: 'purchase' });
        const petUps = updatePetPeaks(y.id, st, [args.pupilId]);
        audit('pet_item_bought', y.id, { pupil: args.pupilId, item: item.id, price: item.price });
        return { ok: true, ledgerId: id, gold: gold - item.price, petUps };
      });
    },

    /** Undo a purchase: gold comes back as a new ledger row (the ledger is never edited). */
    refundPetItem(args) {
      const requestId = requestIdOf(args);
      return once(requestId, 'refundPetItem', () => {
        const row = q("SELECT * FROM ledger WHERE id = ? AND kind = 'purchase'").get(args.ledgerId);
        need(row, 'Purchase not found');
        const y = activeYear(row.year_id);
        need(!q('SELECT 1 FROM ledger WHERE key = ?').get('refund:' + row.key), 'This purchase was already undone');
        const id = uuidv7();
        const seq = (q('SELECT MAX(seq) AS m FROM ledger').get().m || 0) + 1;
        q(`INSERT INTO ledger (id, seq, year_id, subject_id, key, batch, kind, pupil_id, assessment_id, xp, gold, label, detail, request_id, origin, at)
          VALUES (?, ?, ?, NULL, ?, ?, 'refund', ?, NULL, 0, ?, ?, ?, ?, 'engine', ?)`)
          .run(id, seq, y.id, 'refund:' + row.key, 'shop-' + id, row.pupil_id, -row.gold, row.label + ' (undone)', `Gold returned: ${-row.gold}`, requestId, now());
        audit('pet_item_refunded', y.id, { pupil: row.pupil_id, key: row.key });
        return { ok: true };
      });
    },

    /** How many Written Works and Performance Tasks the teacher plans per subject per term (boss HP balance). */
    saveRaidPlan(args) {
      const requestId = requestIdOf(args);
      return once(requestId, 'saveRaidPlan', () => {
        const ctx = classContext(args.classId);
        need(ctx, 'Class not found');
        activeYear(ctx.year_id);
        const ww = Number(args.ww), pt = Number(args.pt);
        need([ww, pt].every((x) => Number.isInteger(x) && x >= 1 && x <= 12), 'Enter whole numbers from 1 to 12');
        kvSet('raidPlan:' + ctx.class_id, { ww, pt });
        audit('raid_plan_saved', ctx.year_id, { class: classLabel(ctx), ww, pt });
        return { ok: true };
      });
    },

    /** Term-grade weights of one subject (Written Work / Performance Tasks / Exams, whole numbers adding up to 100). */
    saveSubjectWeights(args) {
      const requestId = requestIdOf(args);
      return once(requestId, 'saveSubjectWeights', () => {
        const s = q(`SELECT s.*, g.year_id FROM subjects s JOIN classes c ON c.id = s.class_id JOIN grades g ON g.id = c.grade_id WHERE s.id = ?`).get(args.subjectId);
        need(s, 'Subject not found');
        activeYear(s.year_id);
        const all = kvGet('subjectWeights', {});
        if (args.reset) delete all[s.id];
        else {
          const w = args.weights || {};
          const v = ['ww', 'pt', 'ex'].map((k) => Number(w[k]));
          need(v.every((x) => Number.isInteger(x) && x >= 0 && x <= 100), 'Weights must be whole numbers from 0 to 100');
          need(v[0] + v[1] + v[2] === 100, 'The three weights must add up to 100%');
          all[s.id] = { ww: v[0], pt: v[1], ex: v[2] };
        }
        kvSet('subjectWeights', all);
        audit('subject_weights_saved', s.year_id, { subject: s.name, weights: args.reset ? 'DepEd default' : all[s.id] });
        return { ok: true };
      });
    },

    /** Set the three term dates of a year (DepEd defaults until saved). Rewards never change. */
    saveTerms(args) {
      const requestId = requestIdOf(args);
      return once(requestId, 'saveTerms', () => {
        const y = activeYear(args.yearId);
        let terms;
        if (args.reset) { q('DELETE FROM kv WHERE key = ?').run('terms:' + y.id); terms = T.defaultTerms(y); }
        else {
          try { terms = T.validate(args.terms); } catch (msg) { throw new UserError(String(msg)); }
          kvSet('terms:' + y.id, terms);
        }
        audit('terms_saved', y.id, { reset: !!args.reset, terms: terms.map((t) => `${t.name}: ${t.startsOn} to ${t.endsOn}`) });
        return { ok: true, terms };
      });
    },

    getYearOverview(args) {
      const y = year(args && args.yearId);
      need(y, 'Academic year not found');
      const grades = q('SELECT * FROM grades WHERE year_id = ? ORDER BY sort, name').all(y.id).map((g) => ({
        id: g.id, name: g.name, archived: !!g.archived_at,
        classes: q('SELECT * FROM classes WHERE grade_id = ? ORDER BY sort, name').all(g.id).map((c) => ({
          id: c.id, name: c.name, archived: !!c.archived_at,
          pupils: q('SELECT COUNT(*) AS n FROM enrollments WHERE class_id = ? AND ended_at IS NULL').get(c.id).n,
          subjects: q('SELECT id, name, archived_at FROM subjects WHERE class_id = ? ORDER BY sort, name').all(c.id).map((s) => ({ id: s.id, name: s.name, archived: !!s.archived_at,
            assessments: q("SELECT COUNT(*) AS n FROM assessments WHERE subject_id = ? AND status <> 'archived'").get(s.id).n })),
        })),
      }));
      const enrolled = q(`SELECT p.*, e.class_id, e.ended_at FROM enrollments e JOIN pupils p ON p.id = e.pupil_id WHERE e.year_id = ? ORDER BY p.last_name, p.first_name`).all(y.id);
      const enrolledIds = new Set(enrolled.map((p) => p.id));
      const available = q('SELECT * FROM pupils WHERE archived_at IS NULL ORDER BY last_name, first_name').all().filter((p) => !enrolledIds.has(p.id));
      return {
        year: { id: y.id, name: y.name, status: y.status },
        terms: termsOf(y.id),
        grades,
        pupils: enrolled.map((p) => Object.assign(pupilOut(p), { classId: p.class_id, left: !!p.ended_at })),
        notEnrolled: available.map(pupilOut),
      };
    },

    /**
     * Add new pupils to a class. Names identical (ignoring case and spaces) to a pupil already
     * enrolled this year are skipped and reported, unless allowDuplicates is set.
     */
    addPupils(args) {
      const requestId = requestIdOf(args);
      return once(requestId, 'addPupils', () => {
        const ctx = classContext(args.classId);
        need(ctx, 'Section not found');
        activeYear(ctx.year_id);
        const list = Array.isArray(args.pupils) ? args.pupils : [];
        need(list.length > 0, 'Add at least one name');
        need(list.length <= 200, 'At most 200 pupils at a time');
        const norm = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();
        const existing = new Set(q('SELECT p.first_name, p.last_name FROM enrollments e JOIN pupils p ON p.id = e.pupil_id WHERE e.year_id = ?').all(ctx.year_id)
          .map((p) => norm(p.first_name + ' ' + p.last_name)));
        const toAdd = [], skipped = [];
        for (const item of list) {
          const nm = typeof item === 'string' ? splitName(item) : { first: item.firstName, last: item.lastName || '' };
          if (!nm.first || !String(nm.first).trim()) continue;
          const key = norm(nm.first + ' ' + (nm.last || ''));
          if (existing.has(key) && !args.allowDuplicates) { skipped.push(`${nm.first} ${nm.last || ''}`.trim()); continue; }
          existing.add(key);
          toAdd.push({ firstName: nm.first, lastName: nm.last });
        }
        const added = addPupils(toAdd, ctx.year_id, ctx.class_id, now());
        audit('pupils_added', ctx.year_id, { class: classLabel(ctx), added, skipped: skipped.length });
        return { added, skipped };
      });
    },

    /** Enroll an existing pupil (e.g. from another year) in a class; also re-joins a pupil who left. */
    enrollPupil(args) {
      const requestId = requestIdOf(args);
      return once(requestId, 'enrollPupil', () => {
        const ctx = classContext(args.classId);
        need(ctx, 'Section not found');
        activeYear(ctx.year_id);
        const p = q('SELECT * FROM pupils WHERE id = ? AND archived_at IS NULL').get(args.pupilId);
        need(p, 'Pupil not found');
        const e = q('SELECT * FROM enrollments WHERE year_id = ? AND pupil_id = ?').get(ctx.year_id, p.id);
        if (e && !e.ended_at) throw new UserError('This pupil is already in a section this year. Use "Move to another section".');
        if (e) {
          q('UPDATE enrollments SET class_id = ?, ended_at = NULL WHERE id = ?').run(ctx.class_id, e.id);
          audit('pupil_rejoined', ctx.year_id, { pupil: p.id, class: classLabel(ctx) });
        } else {
          q('INSERT INTO enrollments (id, year_id, class_id, pupil_id, created_at) VALUES (?, ?, ?, ?, ?)').run(uuidv7(), ctx.year_id, ctx.class_id, p.id, now());
          audit('pupil_enrolled', ctx.year_id, { pupil: p.id, class: classLabel(ctx) });
        }
        return { ok: true };
      });
    },

    /** Mid-year class move (D11): earlier results stay with their assessments; no reward rows. */
    movePupil(args) {
      const requestId = requestIdOf(args);
      return once(requestId, 'movePupil', () => {
        const to = classContext(args.toClassId);
        need(to, 'Section not found');
        activeYear(to.year_id);
        const e = q('SELECT * FROM enrollments WHERE year_id = ? AND pupil_id = ? AND ended_at IS NULL').get(to.year_id, args.pupilId);
        need(e, 'This pupil is not in a section this year');
        if (e.class_id === to.class_id) return { ok: true, noop: true };
        const from = classContext(e.class_id);
        q('UPDATE enrollments SET class_id = ? WHERE id = ?').run(to.class_id, e.id);
        audit('pupil_moved', to.year_id, { pupil: args.pupilId, from: classLabel(from), to: classLabel(to) });
        return { ok: true };
      });
    },

    /** The pupil leaves their class this year (D11). Past results, rewards and badges are kept. */
    leaveClass(args) {
      const requestId = requestIdOf(args);
      return once(requestId, 'leaveClass', () => {
        activeYear(args.yearId);
        const e = q('SELECT * FROM enrollments WHERE year_id = ? AND pupil_id = ? AND ended_at IS NULL').get(args.yearId, args.pupilId);
        if (!e) return { ok: true, noop: true };
        q('UPDATE enrollments SET ended_at = ? WHERE id = ?').run(now(), e.id);
        audit('pupil_left', args.yearId, { pupil: args.pupilId, class: classLabel(classContext(e.class_id)) });
        return { ok: true };
      });
    },

    /** Archive a pupil identity (hidden from lists). Only when they are in no section this year or any other. */
    archivePupil(args) {
      const requestId = requestIdOf(args);
      return once(requestId, 'archivePupil', () => {
        const p = q('SELECT * FROM pupils WHERE id = ?').get(args.pupilId);
        need(p, 'Pupil not found');
        const active = q(`SELECT y.name FROM enrollments e JOIN academic_years y ON y.id = e.year_id WHERE e.pupil_id = ? AND e.ended_at IS NULL AND y.status = 'active'`).get(p.id);
        need(!active, `Remove the pupil from their section in ${active ? active.name : ''} first`);
        q('UPDATE pupils SET archived_at = ? WHERE id = ?').run(args.restore ? null : now(), p.id);
        audit(args.restore ? 'pupil_unarchived' : 'pupil_archived', null, { pupil: p.id });
        return { ok: true };
      });
    },

    /** Integrity check: database health, relationships, and reward totals (report only). */
    // ---- M4: academic-year lifecycle (§8) ------------------------------------------------------
    /** What completing (or reopening) a year means: totals, drafts still open, and its history. */
    getYearSummary(args) {
      const y = year(args && args.yearId);
      need(y, 'Academic year not found');
      const n = (sql) => q(sql).get(y.id).n;
      const inYear = `SELECT a.id FROM assessments a JOIN subjects s ON s.id = a.subject_id JOIN classes c ON c.id = s.class_id JOIN grades g ON g.id = c.grade_id WHERE g.year_id = ?`;
      return {
        year: { id: y.id, name: y.name, status: y.status, startsOn: y.starts_on, endsOn: y.ends_on, reopened: isReopened(y.id) },
        counts: {
          pupils: n('SELECT COUNT(*) AS n FROM enrollments WHERE year_id = ?'),
          classes: n('SELECT COUNT(*) AS n FROM classes c JOIN grades g ON g.id = c.grade_id WHERE g.year_id = ? AND c.archived_at IS NULL'),
          assessments: n(`SELECT COUNT(*) AS n FROM assessments WHERE status = 'final' AND id IN (${inYear})`),
          results: n(`SELECT COUNT(*) AS n FROM results WHERE assessment_id IN (${inYear})`),
          xp: q('SELECT COALESCE(SUM(xp), 0) AS n FROM ledger WHERE year_id = ?').get(y.id).n,
          badges: n('SELECT COUNT(*) AS n FROM achievements WHERE year_id = ?'),
        },
        drafts: q(`SELECT a.id, a.title, g.name AS grade_name, c.name AS class_name FROM assessments a JOIN subjects s ON s.id = a.subject_id
          JOIN classes c ON c.id = s.class_id JOIN grades g ON g.id = c.grade_id WHERE g.year_id = ? AND a.status = 'draft' ORDER BY a.created_at`).all(y.id)
          .map((d) => ({ id: d.id, title: d.title, className: classLabel(d) })),
        events: q('SELECT action, reason, at FROM year_events WHERE year_id = ? ORDER BY at, rowid').all(y.id),
      };
    },

    /** Complete a year: everything is kept and becomes read-only. The teacher types the year's name. */
    completeYear(args) {
      const requestId = requestIdOf(args);
      return once(requestId, 'completeYear', () => {
        const y = activeYear(args.yearId);
        need(typeof args.confirmName === 'string' && args.confirmName.trim() === y.name, `Type "${y.name}" exactly to confirm`);
        const summary = api.getYearSummary({ yearId: y.id });
        if (summary.drafts.length) {
          need(args.discardDrafts === true, `${summary.drafts.length} assessment${summary.drafts.length === 1 ? ' has' : 's have'} no saved results yet. Save or discard ${summary.drafts.length === 1 ? 'it' : 'them'} first.`);
          const drafts = kvGet('drafts', {});
          for (const d of summary.drafts) {
            need(q('SELECT COUNT(*) AS n FROM results WHERE assessment_id = ?').get(d.id).n === 0, 'A draft has results');
            q('DELETE FROM assessments WHERE id = ?').run(d.id);
            delete drafts[d.id];
          }
          kvSet('drafts', drafts);
          audit('drafts_discarded', y.id, { drafts: summary.drafts.map((d) => d.title) });
        }
        q("UPDATE academic_years SET status = 'completed' WHERE id = ?").run(y.id);
        q("INSERT INTO year_events (id, year_id, action, reason, summary_json, at) VALUES (?, ?, 'complete', NULL, ?, ?)").run(uuidv7(), y.id, JSON.stringify(summary.counts), now());
        audit('year_completed', y.id, Object.assign({ name: y.name }, summary.counts));
        return { ok: true };
      });
    },

    /** Reopen a completed year. Corrections then affect that year only (its own rules version). */
    reopenYear(args) {
      const requestId = requestIdOf(args);
      return once(requestId, 'reopenYear', () => {
        const y = year(args.yearId);
        need(y, 'Academic year not found');
        if (y.status === 'active') return { ok: true, noop: true };
        const reason = optText(args.reason, 'Reason', 300);
        q("UPDATE academic_years SET status = 'active' WHERE id = ?").run(y.id);
        q("INSERT INTO year_events (id, year_id, action, reason, summary_json, at) VALUES (?, ?, 'reopen', ?, NULL, ?)").run(uuidv7(), y.id, reason, now());
        audit('year_reopened', y.id, { name: y.name, reason });
        return { ok: true };
      });
    },

    /**
     * New-year wizard, in one transaction (§8.2). Nothing is written before this call, so cancelling
     * the wizard changes nothing. Only names (structure) and pupil identities + enrollments are
     * copied: no assessments, results, XP, gold, levels or badges. Everyone starts at Level 1.
     *   grades: [{ name, classes: [{ key, name, subjects: [name] }] }]
     *   carryOver: { fromYearId, pupils: [{ pupilId, toKey }] } or null
     */
    startYear(args) {
      const requestId = requestIdOf(args);
      return once(requestId, 'startYear', () => {
        need(profile(), 'No workspace yet');
        const name = text(args.name, 'Academic year name', 40);
        need(!q('SELECT 1 FROM academic_years WHERE name = ?').get(name), `There is already an academic year called "${name}"`);
        const isDate = (d) => d == null || d === '' || (/^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d + 'T00:00:00Z')));
        need(isDate(args.startsOn) && isDate(args.endsOn), 'Dates must be valid dates');
        const startsOn = args.startsOn || null, endsOn = args.endsOn || null;
        need(!startsOn || !endsOn || startsOn < endsOn, 'The year must end after it starts');
        const grades = Array.isArray(args.grades) ? args.grades : [];
        need(grades.length <= 30, 'At most 30 grades');
        const lower = (s) => String(s).trim().toLowerCase();
        need(new Set(grades.map((g) => lower(g.name))).size === grades.length, 'Grade names must be different');
        const t = now();
        const id = uuidv7();
        q("INSERT INTO academic_years (id, teacher_id, name, starts_on, ends_on, status, rules_version, created_at) VALUES (?, 1, ?, ?, ?, 'active', 1, ?)").run(id, name, startsOn, endsOn, t);
        const classByKey = new Map();
        let classes = 0, subjects = 0;
        grades.forEach((g, gi) => {
          const gid = uuidv7();
          const gname = text(g.name, 'Grade', 40);
          q('INSERT INTO grades (id, year_id, name, sort) VALUES (?, ?, ?, ?)').run(gid, id, gname, gi);
          const cls = Array.isArray(g.classes) && g.classes.length ? g.classes : [{ key: 'auto-' + gi, name: null, subjects: [] }];
          const names = cls.map((c) => optText(c.name, 'Section name', 60));
          if (cls.length > 1) need(names.every(Boolean), `Every section in ${gname} needs a name when it has more than one`);
          need(new Set(names.map((x) => lower(x || ''))).size === names.length, `Section names in ${gname} must be different`);
          cls.forEach((c, ci) => {
            const cid = uuidv7();
            q('INSERT INTO classes (id, grade_id, name, sort) VALUES (?, ?, ?, ?)').run(cid, gid, names[ci], ci);
            need(typeof c.key === 'string' && c.key && !classByKey.has(c.key), 'Each section needs its own key');
            classByKey.set(c.key, cid);
            classes++;
            const subs = (Array.isArray(c.subjects) ? c.subjects : []).map((s) => text(s, 'Subject name', 60));
            need(new Set(subs.map(lower)).size === subs.length, 'Subject names in a section must be different');
            subs.forEach((s, si) => { q('INSERT INTO subjects (id, class_id, name, sort) VALUES (?, ?, ?, ?)').run(uuidv7(), cid, s, si); subjects++; });
          });
        });
        let carried = 0;
        const co = args.carryOver;
        if (co && Array.isArray(co.pupils) && co.pupils.length) {
          const from = year(co.fromYearId);
          need(from, 'The year to carry pupils over from was not found');
          const eligible = new Set(q('SELECT pupil_id FROM enrollments WHERE year_id = ? AND ended_at IS NULL').all(from.id).map((r) => r.pupil_id));
          const seen = new Set();
          for (const p of co.pupils) {
            need(p && eligible.has(p.pupilId), `A pupil to carry over is not on a ${from.name} roster`);
            need(!seen.has(p.pupilId), 'A pupil was listed twice');
            seen.add(p.pupilId);
            const cid = classByKey.get(p.toKey);
            need(cid, 'Choose a section in the new year for every pupil carried over');
            q('INSERT INTO enrollments (id, year_id, class_id, pupil_id, created_at) VALUES (?, ?, ?, ?, ?)').run(uuidv7(), id, cid, p.pupilId, t);
            carried++;
          }
          audit('pupils_carried_over', id, { from: from.name, to: name, pupils: carried });
        }
        let imported = 0;
        const ci = args.csvImport;
        if (ci && typeof ci.text === 'string') {
          const cid = classByKey.get(ci.toKey);
          need(cid, 'Choose the section the pupil list goes into');
          const plan = planImport(ci.text, id);
          need(!plan.error, plan.error);
          const res = applyImport(plan, id, cid, ci.decisions || {}, t);
          imported = res.added + res.reused;
          audit('pupils_imported', id, Object.assign({ class: 'new year', format: plan.format }, res));
        }
        audit('year_created', id, { name, grades: grades.length, classes, subjects, pupilsCarriedOver: carried, pupilsImported: imported });
        const first = classByKey.values().next().value;
        if (first) kvSet('currentClass', first);
        return { id, classId: first || null, pupils: carried + imported };
      });
    },

    /** Data & Backup → History: audit events, year events and score saves, newest first. */
    getHistory(args) {
      const limit = Math.min(1000, Math.max(1, Number((args && args.limit) || 300)));
      const yearName = new Map(q('SELECT id, name FROM academic_years').all().map((y) => [y.id, y.name]));
      const rows = [];
      for (const r of q('SELECT action, year_id, details_json, at FROM audit_events ORDER BY at DESC, rowid DESC LIMIT ?').all(limit)) {
        rows.push({ at: r.at, source: 'audit', action: r.action, year: yearName.get(r.year_id) || null, details: JSON.parse(r.details_json) });
      }
      for (const r of q(`SELECT e.request_id, MIN(e.at) AS at, COUNT(*) AS changes, a.title, a.id AS aid, g.year_id
        FROM result_events e JOIN assessments a ON a.id = e.assessment_id JOIN subjects s ON s.id = a.subject_id JOIN classes c ON c.id = s.class_id JOIN grades g ON g.id = c.grade_id
        GROUP BY e.request_id, e.assessment_id ORDER BY at DESC LIMIT ?`).all(limit)) {
        rows.push({ at: r.at, source: 'scores', action: 'scores_saved', year: yearName.get(r.year_id) || null, details: { assessment: r.title, changes: r.changes } });
      }
      rows.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
      return rows.slice(0, limit);
    },

    // ---- M5: CSV pupil lists (§7.3) ------------------------------------------------------------
    /** Save a pupil list (identity only; no results, XP, gold, badges or progression). */
    exportPupilList(args) {
      const y = year(args && args.yearId);
      need(y, 'Academic year not found');
      const ids = Array.isArray(args.classIds) && args.classIds.length ? args.classIds : null;
      const rows = q(`SELECT p.*, c.id AS class_id, c.name AS class_name, g.name AS grade_name FROM enrollments e JOIN pupils p ON p.id = e.pupil_id
        JOIN classes c ON c.id = e.class_id JOIN grades g ON g.id = c.grade_id WHERE e.year_id = ? AND e.ended_at IS NULL ORDER BY g.sort, c.sort, p.last_name, p.first_name`).all(y.id)
        .filter((r) => !ids || ids.includes(r.class_id));
      need(rows.length, 'There are no pupils to export');
      const labels = Array.from(new Set(rows.map((r) => classLabel(r))));
      const pupils = rows.map((r) => Object.assign(pupilOut(r), { sourceClass: classLabel(r) }));
      audit('pupils_exported', y.id, { classes: labels, pupils: pupils.length });
      const safe = (s) => s.replace(/[\\/:*?"<>|]+/g, '-').trim();
      return { fileName: safe(`Pupils ${labels.length === 1 ? labels[0] : 'all sections'} ${y.name}`) + '.csv', csv: CSV.exportList(pupils), count: pupils.length };
    },

    /** Read-only: what importing this file into a class would do, row by row. */
    previewPupilImport(args) {
      need(args && typeof args.text === 'string', 'Choose a file first');
      let yearId = null;
      if (args.classId) { const ctx = classContext(args.classId); need(ctx, 'Section not found'); yearId = ctx.year_id; }
      return planImport(args.text, yearId);
    },

    /** Import a reviewed pupil list into a class, in one transaction. decisions: { [row]: 'same' | 'new' } for possible duplicates. */
    importPupils(args) {
      const requestId = requestIdOf(args);
      return once(requestId, 'importPupils', () => {
        const ctx = classContext(args.classId);
        need(ctx, 'Section not found');
        activeYear(ctx.year_id);
        const plan = planImport(args.text, ctx.year_id);
        need(!plan.error, plan.error);
        const r = applyImport(plan, ctx.year_id, ctx.class_id, args.decisions || {}, now());
        audit('pupils_imported', ctx.year_id, Object.assign({ class: classLabel(ctx), format: plan.format }, r));
        return r;
      });
    },

    checkData() {
      const issues = [];
      const ic = q('PRAGMA integrity_check').get();
      if (Object.values(ic)[0] !== 'ok') issues.push('Database integrity check: ' + Object.values(ic)[0]);
      const orphanResults = q(`SELECT COUNT(*) AS n FROM results r LEFT JOIN assessments a ON a.id = r.assessment_id WHERE a.id IS NULL`).get().n;
      if (orphanResults) issues.push(`${orphanResults} results belong to a missing assessment`);
      const notEnrolled = q(`SELECT COUNT(*) AS n FROM results r JOIN assessments a ON a.id = r.assessment_id JOIN subjects s ON s.id = a.subject_id
        JOIN classes c ON c.id = s.class_id JOIN grades g ON g.id = c.grade_id
        LEFT JOIN enrollments e ON e.pupil_id = r.pupil_id AND e.year_id = g.year_id WHERE e.id IS NULL`).get().n;
      if (notEnrolled) issues.push(`${notEnrolled} results belong to pupils not enrolled in that year`);
      const years = [];
      for (const y of q('SELECT * FROM academic_years').all()) {
        const st = engineState(y.id);
        const targets = E.computeTargets(st);
        const sums = new Map();
        const origins = new Map();
        for (const r of q("SELECT key, origin, SUM(xp) AS xp, SUM(gold) AS gold FROM ledger WHERE year_id = ? AND key LIKE 'res:%' GROUP BY key, origin").all(y.id)) {
          const cur = sums.get(r.key) || { xp: 0, gold: 0 };
          cur.xp += r.xp; cur.gold += r.gold; sums.set(r.key, cur);
          origins.set(r.key, (origins.get(r.key) || new Set()).add(r.origin));
        }
        let mismatches = 0;
        for (const key of new Set([...targets.keys(), ...sums.keys()])) {
          if (origins.has(key) && origins.get(key).has('migrated')) continue; // historical values are never re-derived (D4)
          const t = targets.get(key) || { xp: 0, gold: 0 };
          const s = sums.get(key) || { xp: 0, gold: 0 };
          if (t.xp !== s.xp || t.gold !== s.gold) mismatches++;
        }
        if (mismatches) issues.push(`${y.name}: ${mismatches} reward entries differ from the scores`);
        const tot = q('SELECT COALESCE(SUM(xp), 0) AS xp, COALESCE(SUM(gold), 0) AS gold, COUNT(*) AS n FROM ledger WHERE year_id = ?').get(y.id);
        years.push({ year: y.name, ledgerRows: tot.n, xp: tot.xp, gold: tot.gold, mismatches });
      }
      const report = { ok: issues.length === 0, issues, years, at: now() };
      tx(() => audit('data_check', null, report));
      return report;
    },
  };

  function addPupils(list, yearId, classId, t) {
    let n = 0;
    for (const item of list) {
      const nm = typeof item === 'string' ? splitName(item) : { first: item.firstName, last: item.lastName || '' };
      if (!nm.first || !String(nm.first).trim()) continue;
      const first = text(nm.first, 'First name', 60);
      const last = optText(nm.last, 'Last name', 60) || '';
      const id = uuidv7();
      q('INSERT INTO pupils (id, first_name, last_name, display_name, archetype, skin, hair, hair_style, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, first, last, shortName(first, last), ARCHETYPES[n % ARCHETYPES.length], n % 5, '#1b1b1b', n % 4, t);
      q('INSERT INTO enrollments (id, year_id, class_id, pupil_id, created_at) VALUES (?, ?, ?, ?, ?)').run(uuidv7(), yearId, classId, id, t);
      n++;
    }
    return n;
  }

  return {
    file, api, db,
    isEmpty: () => !profile(),
    backupTo(dest) {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      if (fs.existsSync(dest)) fs.unlinkSync(dest);
      db.prepare('VACUUM INTO ?').run(dest);
    },
    newestActivity: () => newest(db, ['ledger', 'result_events', 'audit_events']),
    audit: (action, yearId, details) => tx(() => audit(action, yearId, details)),
    close: () => db.close(),
    _internal: { engineState, uuidv7, tx },
  };
}

module.exports = { open, readFormat, inspectFile, uuidv7, UserError, FORMAT, SCHEMA, DEFAULT_QUEST, DEFAULT_DISPLAY, ARCHETYPES };
