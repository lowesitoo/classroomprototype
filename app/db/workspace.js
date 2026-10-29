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

const FORMAT = 2;
const APP_ID = 'classroom-quest';
const SCHEMA = fs.readFileSync(path.join(__dirname, 'schema-v2.sql'), 'utf8');
const DEFAULT_QUEST = { name: 'Class Quest', goal: 5000, reward: 'A class celebration' };
const DEFAULT_DISPLAY = { leaderboard: true, names: 'short' };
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
  function pupilOut(p) {
    return { id: p.id, name: `${p.first_name}${p.last_name ? ' ' + p.last_name : ''}`, firstName: p.first_name, lastName: p.last_name,
      displayName: p.display_name, archetype: p.archetype, skin: p.skin, hair: p.hair, hairStyle: p.hair_style };
  }
  function isReopened(yearId) {
    const last = q('SELECT action FROM year_events WHERE year_id = ? ORDER BY at DESC, rowid DESC LIMIT 1').get(yearId);
    return !!last && last.action === 'reopen';
  }

  // ---- the engine's view of one academic year ----------------------------------------------
  function engineState(yearId) {
    const pupils = q(`SELECT p.* FROM pupils p JOIN enrollments e ON e.pupil_id = p.id WHERE e.year_id = ? ORDER BY e.created_at, p.id`).all(yearId);
    const assessments = q(`SELECT a.*, s.name AS subject_name FROM assessments a JOIN subjects s ON s.id = a.subject_id
      JOIN classes c ON c.id = s.class_id JOIN grades g ON g.id = c.grade_id WHERE g.year_id = ?`).all(yearId);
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
      assessments: assessments.map((a) => ({ id: a.id, title: a.title, subject: a.subject_name, subjectId: a.subject_id, category: a.category,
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
      let classId = args && args.classId;
      if (!classId) classId = kvGet('currentClass', null);
      let ctx = classId && classContext(classId);
      if (!ctx) {
        const first = q(`SELECT c.id FROM classes c JOIN grades g ON g.id = c.grade_id JOIN academic_years y ON y.id = g.year_id
          WHERE c.archived_at IS NULL ORDER BY (y.status = 'active') DESC, y.created_at DESC, g.sort, c.sort LIMIT 1`).get();
        need(first, 'No class yet');
        ctx = classContext(first.id);
      }
      const yearId = ctx.year_id;
      const st = engineState(yearId);
      const roster = rosterIds(ctx.class_id, yearId);
      const subjects = q('SELECT id, name FROM subjects WHERE class_id = ? AND archived_at IS NULL ORDER BY sort, name').all(ctx.class_id);
      const subjectIds = new Set(subjects.map((s) => s.id));
      const classAssessments = q('SELECT * FROM assessments WHERE subject_id IN (SELECT id FROM subjects WHERE class_id = ?) AND status <> \'archived\' ORDER BY date, created_at').all(ctx.class_id)
        .filter((a) => subjectIds.has(a.subject_id));
      const subjectName = new Map(subjects.map((s) => [s.id, s.name]));
      const results = {};
      for (const a of classAssessments) results[a.id] = st.results[a.id] || {};
      return {
        version: 2,
        context: { yearId, yearName: ctx.year_name, yearStatus: ctx.year_status, gradeName: ctx.grade_name, className: ctx.class_name, classId: ctx.class_id, subjects },
        classInfo: { name: classLabel(ctx), teacher: p.display_name, school: p.school_name, term: ctx.year_name, quest: kvGet('quest', DEFAULT_QUEST) },
        students: st.students.filter((s) => roster.has(s.id)),
        otherPupils: st.students.filter((s) => !roster.has(s.id)),
        assessments: classAssessments.map((a) => ({ id: a.id, title: a.title, subject: subjectName.get(a.subject_id), subjectId: a.subject_id,
          category: a.category, kind: a.kind, max: a.max == null ? undefined : a.max, date: a.date, finalized: a.status === 'final', pending: a.status === 'draft' })),
        results,
        ledger: st.ledger,
        achievements: st.achievements,
        batches: st.batches,
        peak: st.peak,
        drafts: kvGet('drafts', {}),
        display: kvGet('display', DEFAULT_DISPLAY),
        celebrated: kvGet('celebrated', {}),
        lastBatchId: kvGet('lastReportId', null),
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
          .run(id, s.id, text(args.title, 'Title', 120), text(args.category || 'Quiz', 'Category', 60), kind, max, date, now());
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
        kvSet('lastReportId', batch.id);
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
          kvSet('display', { leaderboard: d.leaderboard, names: d.names });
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
        q('UPDATE pupils SET first_name = ?, last_name = ?, display_name = ?, archetype = ? WHERE id = ?').run(next.first, next.last, next.display, next.archetype, row.id);
        audit('pupil_edited', null, { pupil: row.id, changes: Object.keys(p).filter((k) => k !== 'id') });
        return { ok: true };
      });
    },

    /** Integrity check: database health, relationships, and reward totals (report only). */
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
