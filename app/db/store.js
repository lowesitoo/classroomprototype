/*
 * Local storage layer: maps the app's state object to an SQLite file.
 * Uses Node's built-in node:sqlite (no native modules to compile).
 *
 * This is the only file that knows about SQLite. A future hosted backend
 * would replace it with the same load()/save()/savePatch() contract.
 *
 * Writes:
 *  - savePatch(patch): routine saves. Writes only what changed (one draft, one
 *    assessment's results, new ledger rows…). Validated before anything is written.
 *  - save(state): full rewrite, used only when seeding or resetting the demo class.
 * Ledger and achievement rows are insert-only in both paths.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const Migrate = require('./migrate.js');

const APP_ID = 'classroom-quest';
const SCHEMA = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
const KV_KEYS = ['classInfo', 'display', 'peak', 'drafts', 'demoScores', 'lastBatchId', 'celebrated'];
const SCHEMA_VERSION = String(Migrate.latestVersion(Migrate.MIGRATIONS));

const nul = (v) => (v === undefined ? null : v);
const bit = (v) => (v ? 1 : 0);

class NotClassroomQuestError extends Error {
  constructor() { super('This file is not a Classroom Quest data file.'); this.code = 'NOT_CQ'; }
}

/**
 * Open (creating if needed) a database file.
 * opts.migrations / opts.beforeMigrate(fromVersion): see db/migrate.js.
 */
function open(file, opts) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA journal_mode = DELETE; PRAGMA synchronous = FULL;');
    const hasMeta = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'meta'").get();
    if (!hasMeta) {
      const tables = db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table'").get().n;
      if (tables > 0) throw new NotClassroomQuestError();
      db.exec('BEGIN IMMEDIATE');
      try {
        db.exec(SCHEMA);
        db.prepare('INSERT INTO meta (key, value) VALUES (?, ?), (?, ?)').run('app', APP_ID, 'schema_version', '1');
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
    } else {
      const app = db.prepare("SELECT value FROM meta WHERE key = 'app'").get();
      if (!app || app.value !== APP_ID) throw new NotClassroomQuestError();
    }
    Migrate.migrate(db, opts);
  } catch (e) {
    db.close();
    throw e;
  }

  function tx(fn) {
    db.exec('BEGIN IMMEDIATE');
    try { fn(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
  }

  function isEmpty() {
    return db.prepare('SELECT COUNT(*) AS n FROM students').get().n === 0;
  }

  /** Rebuild the app's state object from the database (null if empty). */
  function load() {
    if (isEmpty()) return null;
    const kv = {};
    for (const r of db.prepare('SELECT key, value FROM kv').all()) kv[r.key] = JSON.parse(r.value);

    const results = {};
    for (const r of db.prepare('SELECT * FROM results').all()) {
      (results[r.assessment_id] = results[r.assessment_id] || {})[r.student_id] = { status: r.status, score: r.score };
    }
    const achievements = {};
    for (const r of db.prepare('SELECT * FROM achievements').all()) {
      (achievements[r.student_id] = achievements[r.student_id] || {})[r.achievement_id] = { at: r.at, batch: r.batch };
    }
    return {
      version: 1,
      classInfo: kv.classInfo || {},
      students: db.prepare('SELECT * FROM students ORDER BY sort, name').all().map((r) => ({
        id: r.id, name: r.name, displayName: r.display_name, archetype: r.archetype, skin: r.skin, hair: r.hair, hairStyle: r.hair_style,
      })),
      assessments: db.prepare('SELECT * FROM assessments ORDER BY date, id').all().map((r) => {
        const a = { id: r.id, title: r.title, subject: r.subject, category: r.category, kind: r.kind, date: r.date,
          finalized: !!r.finalized, pending: !!r.pending };
        if (r.max != null) a.max = r.max;
        return a;
      }),
      results,
      ledger: db.prepare('SELECT * FROM ledger ORDER BY seq').all().map((r) => ({
        id: r.id, key: r.key, batch: r.batch, at: r.at, kind: r.kind, sid: r.student_id, aId: r.assessment_id,
        xp: r.xp, gold: r.gold, label: r.label, detail: r.detail,
      })),
      achievements,
      batches: db.prepare('SELECT data FROM batches ORDER BY seq').all().map((r) => JSON.parse(r.data)),
      peak: kv.peak || {},
      drafts: kv.drafts || {},
      demoScores: kv.demoScores || {},
      display: kv.display || { leaderboard: true, names: 'short' },
      lastBatchId: kv.lastBatchId == null ? null : kv.lastBatchId,
      celebrated: kv.celebrated || {},
    };
  }

  // ---- row writers shared by save() and savePatch() --------------------------------
  const sql = {
    student: db.prepare(`INSERT INTO students (id, name, display_name, archetype, skin, hair, hair_style, sort)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, display_name = excluded.display_name,
      archetype = excluded.archetype, skin = excluded.skin, hair = excluded.hair, hair_style = excluded.hair_style, sort = excluded.sort`),
    assessment: db.prepare(`INSERT INTO assessments (id, title, subject, category, kind, max, date, finalized, pending)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET title = excluded.title, subject = excluded.subject,
      category = excluded.category, kind = excluded.kind, max = excluded.max, date = excluded.date,
      finalized = excluded.finalized, pending = excluded.pending`),
    deleteResults: db.prepare('DELETE FROM results WHERE assessment_id = ?'),
    result: db.prepare('INSERT INTO results (assessment_id, student_id, status, score) VALUES (?, ?, ?, ?)'),
    ledger: db.prepare(`INSERT OR IGNORE INTO ledger (id, seq, key, batch, at, kind, student_id, assessment_id, xp, gold, label, detail)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    achievement: db.prepare('INSERT OR IGNORE INTO achievements (student_id, achievement_id, at, batch) VALUES (?, ?, ?, ?)'),
    batch: db.prepare('INSERT INTO batches (id, seq, data) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET seq = excluded.seq, data = excluded.data'),
    kv: db.prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'),
  };
  const sortOf = new Map(); // keeps roster order for patched students
  const write = {
    student: (s, i) => sql.student.run(s.id, s.name, s.displayName, s.archetype, nul(s.skin), nul(s.hair), nul(s.hairStyle), i),
    assessment: (a) => sql.assessment.run(a.id, a.title, a.subject, a.category, a.kind, nul(a.max), a.date, bit(a.finalized), bit(a.pending)),
    results(aId, byStudent) {
      sql.deleteResults.run(aId);
      for (const [sid, r] of Object.entries(byStudent)) sql.result.run(aId, sid, r.status, nul(r.score));
    },
    ledger: (e, seq) => sql.ledger.run(e.id, seq, e.key, e.batch, e.at, e.kind, e.sid, nul(e.aId), e.xp, e.gold, e.label, e.detail),
    achievement: (sid, achId, v) => sql.achievement.run(sid, achId, v.at, v.batch),
    batch: (b, seq) => sql.batch.run(b.id, seq, JSON.stringify(b)),
    kv: (k, v) => sql.kv.run(k, JSON.stringify(v === undefined ? null : v)),
  };

  /** Full rewrite of the whole state in one transaction (seeding / demo reset only). */
  function save(state) {
    validateState(state);
    tx(() => {
      const ids = (list) => new Set(list.map((x) => x.id));
      state.students.forEach((s, i) => { write.student(s, i); sortOf.set(s.id, i); });
      const keepS = ids(state.students);
      for (const r of db.prepare('SELECT id FROM students').all()) if (!keepS.has(r.id)) db.prepare('DELETE FROM students WHERE id = ?').run(r.id);

      for (const a of state.assessments) write.assessment(a);
      const keepA = ids(state.assessments);
      for (const r of db.prepare('SELECT id FROM assessments').all()) if (!keepA.has(r.id)) db.prepare('DELETE FROM assessments WHERE id = ?').run(r.id);

      // Results are the teacher's current entries; their history lives in the ledger.
      db.exec('DELETE FROM results');
      for (const [aId, byStudent] of Object.entries(state.results)) {
        for (const [sid, r] of Object.entries(byStudent)) sql.result.run(aId, sid, r.status, nul(r.score));
      }
      state.ledger.forEach((e, i) => write.ledger(e, i));
      for (const [sid, owned] of Object.entries(state.achievements)) {
        for (const [achId, v] of Object.entries(owned)) write.achievement(sid, achId, v);
      }
      state.batches.forEach((b, i) => write.batch(b, i));
      for (const k of KV_KEYS) write.kv(k, state[k]);
    });
  }

  /** Write only the parts of the state that changed (see validatePatch for the shape). */
  function savePatch(patch) {
    validatePatch(patch);
    tx(() => {
      if (patch.students) {
        if (!sortOf.size) for (const r of db.prepare('SELECT id, sort FROM students').all()) sortOf.set(r.id, r.sort);
        for (const s of patch.students) write.student(s, sortOf.has(s.id) ? sortOf.get(s.id) : sortOf.size);
      }
      for (const a of patch.assessments || []) write.assessment(a);
      for (const [aId, byStudent] of Object.entries(patch.results || {})) write.results(aId, byStudent);
      (patch.ledger || []).forEach((e, i) => write.ledger(e, patch.ledgerStart + i));
      for (const x of patch.achievements || []) write.achievement(x.sid, x.id, x);
      (patch.batches || []).forEach((b, i) => write.batch(b, patch.batchStart + i));
      for (const [k, v] of Object.entries(patch.kv || {})) write.kv(k, v);
    });
  }

  /** Consistent copy of the live database to `dest` (overwrites). */
  function backupTo(dest) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    if (fs.existsSync(dest)) fs.unlinkSync(dest);
    db.prepare('VACUUM INTO ?').run(dest);
  }

  return { file, load, save, savePatch, isEmpty, backupTo, close: () => db.close() };
}

// ---- validation of data coming from the renderer -------------------------------------
class InvalidDataError extends Error {
  constructor(msg) { super('Refused to save invalid data: ' + msg); this.code = 'INVALID_DATA'; }
}
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v) => typeof v === 'string' && v.length > 0 && v.length <= 500;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
function need(cond, msg) { if (!cond) throw new InvalidDataError(msg); }

function checkStudent(s) { need(isObj(s) && isStr(s.id) && isStr(s.name) && isStr(s.displayName) && isStr(s.archetype), 'pupil record'); }
function checkAssessment(a) {
  need(isObj(a) && isStr(a.id) && isStr(a.title) && isStr(a.subject) && isStr(a.category) && isStr(a.date), 'assessment record');
  need(a.kind === 'score' || a.kind === 'activity', 'assessment kind');
  need(a.kind === 'activity' || (isNum(a.max) && a.max > 0), 'assessment max score');
}
function checkResults(byStudent) {
  need(isObj(byStudent), 'results');
  for (const [sid, r] of Object.entries(byStudent)) {
    need(isStr(sid) && isObj(r) && isStr(r.status), 'result');
    need(r.score === null || r.score === undefined || (isNum(r.score) && r.score >= 0), 'result score');
  }
}
function checkLedger(e) {
  need(isObj(e) && isStr(e.id) && isStr(e.key) && isStr(e.batch) && isStr(e.at) && isStr(e.kind) && isStr(e.sid), 'ledger entry');
  need(Number.isInteger(e.xp) && Number.isInteger(e.gold) && typeof e.label === 'string' && typeof e.detail === 'string', 'ledger amounts');
}

function validateState(s) {
  need(isObj(s) && Array.isArray(s.students) && Array.isArray(s.assessments) && isObj(s.results) && Array.isArray(s.ledger)
    && isObj(s.achievements) && Array.isArray(s.batches), 'state shape');
  s.students.forEach(checkStudent);
  s.assessments.forEach(checkAssessment);
  Object.values(s.results).forEach(checkResults);
  s.ledger.forEach(checkLedger);
}

function validatePatch(p) {
  need(isObj(p), 'patch');
  const allowed = new Set(['students', 'assessments', 'results', 'ledger', 'ledgerStart', 'achievements', 'batches', 'batchStart', 'kv', 'quiet']);
  for (const k of Object.keys(p)) need(allowed.has(k), 'unknown field ' + k);
  if (p.students !== undefined) { need(Array.isArray(p.students), 'students'); p.students.forEach(checkStudent); }
  if (p.assessments !== undefined) { need(Array.isArray(p.assessments), 'assessments'); p.assessments.forEach(checkAssessment); }
  if (p.results !== undefined) { need(isObj(p.results), 'results'); Object.values(p.results).forEach(checkResults); }
  if (p.ledger !== undefined) {
    need(Array.isArray(p.ledger) && Number.isInteger(p.ledgerStart) && p.ledgerStart >= 0, 'ledger');
    p.ledger.forEach(checkLedger);
  }
  if (p.batches !== undefined) need(Array.isArray(p.batches) && Number.isInteger(p.batchStart) && p.batchStart >= 0 && p.batches.every((b) => isObj(b) && isStr(b.id)), 'batches');
  if (p.achievements !== undefined) need(Array.isArray(p.achievements) && p.achievements.every((x) => isObj(x) && isStr(x.sid) && isStr(x.id) && isStr(x.at) && isStr(x.batch)), 'achievements');
  if (p.kv !== undefined) { need(isObj(p.kv), 'kv'); for (const k of Object.keys(p.kv)) need(KV_KEYS.includes(k), 'unknown setting ' + k); }
}

/** Check that a file is a Classroom Quest backup before restoring it. */
function inspectBackup(file) {
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    const app = db.prepare("SELECT value FROM meta WHERE key = 'app'").get();
    if (!app || app.value !== APP_ID) return { ok: false, error: 'This file is not a Classroom Quest backup.' };
    const v = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get();
    if (!v || Number(v.value) > Number(SCHEMA_VERSION)) return { ok: false, error: 'This backup was made by a newer version of Classroom Quest.' };
    const n = (t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
    const integrity = db.prepare('PRAGMA quick_check').get();
    if (!integrity || Object.values(integrity)[0] !== 'ok') return { ok: false, error: 'This backup file is damaged.' };
    return { ok: true, version: Number(v.value), students: n('students'), assessments: n('assessments'), ledger: n('ledger') };
  } catch (e) {
    return { ok: false, error: 'This file could not be read as a Classroom Quest backup.' };
  } finally {
    if (db) db.close();
  }
}

module.exports = { open, inspectBackup, validatePatch, validateState, SCHEMA_VERSION, NotClassroomQuestError, InvalidDataError, KV_KEYS };
