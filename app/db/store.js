/*
 * Local storage layer: maps the app's state object to an SQLite file.
 * Uses Node's built-in node:sqlite (no native modules to compile).
 *
 * This is the only file that knows about SQLite. A future hosted backend
 * would replace it with the same load()/save() contract.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const SCHEMA_VERSION = '1';
const APP_ID = 'classroom-quest';
const SCHEMA = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
const KV_KEYS = ['classInfo', 'display', 'peak', 'drafts', 'demoScores', 'lastBatchId', 'celebrated'];

const nul = (v) => (v === undefined ? null : v);
const bit = (v) => (v ? 1 : 0);

function open(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = DELETE; PRAGMA synchronous = FULL;');
  db.exec(SCHEMA);
  const meta = db.prepare('SELECT value FROM meta WHERE key = ?');
  if (!meta.get('app')) {
    db.prepare('INSERT INTO meta (key, value) VALUES (?, ?), (?, ?)').run('app', APP_ID, 'schema_version', SCHEMA_VERSION);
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

  /** Write the whole state in one transaction. Ledger and achievements are insert-only. */
  function save(state) {
    tx(() => {
      const ids = (list) => new Set(list.map((x) => x.id));

      const upStudent = db.prepare(`INSERT INTO students (id, name, display_name, archetype, skin, hair, hair_style, sort)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, display_name = excluded.display_name,
        archetype = excluded.archetype, skin = excluded.skin, hair = excluded.hair, hair_style = excluded.hair_style, sort = excluded.sort`);
      state.students.forEach((s, i) => upStudent.run(s.id, s.name, s.displayName, s.archetype, nul(s.skin), nul(s.hair), nul(s.hairStyle), i));
      const keepS = ids(state.students);
      for (const r of db.prepare('SELECT id FROM students').all()) if (!keepS.has(r.id)) db.prepare('DELETE FROM students WHERE id = ?').run(r.id);

      const upAssess = db.prepare(`INSERT INTO assessments (id, title, subject, category, kind, max, date, finalized, pending)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET title = excluded.title, subject = excluded.subject,
        category = excluded.category, kind = excluded.kind, max = excluded.max, date = excluded.date,
        finalized = excluded.finalized, pending = excluded.pending`);
      for (const a of state.assessments) upAssess.run(a.id, a.title, a.subject, a.category, a.kind, nul(a.max), a.date, bit(a.finalized), bit(a.pending));
      const keepA = ids(state.assessments);
      for (const r of db.prepare('SELECT id FROM assessments').all()) if (!keepA.has(r.id)) db.prepare('DELETE FROM assessments WHERE id = ?').run(r.id);

      // Results are the teacher's current entries; their history lives in the ledger.
      db.exec('DELETE FROM results');
      const insResult = db.prepare('INSERT INTO results (assessment_id, student_id, status, score) VALUES (?, ?, ?, ?)');
      for (const [aId, byStudent] of Object.entries(state.results)) {
        for (const [sid, r] of Object.entries(byStudent)) insResult.run(aId, sid, r.status, nul(r.score));
      }

      const insLedger = db.prepare(`INSERT OR IGNORE INTO ledger (id, seq, key, batch, at, kind, student_id, assessment_id, xp, gold, label, detail)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      state.ledger.forEach((e, i) => insLedger.run(e.id, i, e.key, e.batch, e.at, e.kind, e.sid, nul(e.aId), e.xp, e.gold, e.label, e.detail));

      const insAch = db.prepare('INSERT OR IGNORE INTO achievements (student_id, achievement_id, at, batch) VALUES (?, ?, ?, ?)');
      for (const [sid, owned] of Object.entries(state.achievements)) {
        for (const [achId, v] of Object.entries(owned)) insAch.run(sid, achId, v.at, v.batch);
      }

      const upBatch = db.prepare('INSERT INTO batches (id, seq, data) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET seq = excluded.seq, data = excluded.data');
      state.batches.forEach((b, i) => upBatch.run(b.id, i, JSON.stringify(b)));

      const upKv = db.prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
      for (const k of KV_KEYS) upKv.run(k, JSON.stringify(state[k] === undefined ? null : state[k]));
    });
  }

  /** Consistent copy of the live database to `dest` (overwrites). */
  function backupTo(dest) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    if (fs.existsSync(dest)) fs.unlinkSync(dest);
    db.prepare('VACUUM INTO ?').run(dest);
  }

  return { file, load, save, isEmpty, backupTo, close: () => db.close() };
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
    return { ok: true, students: n('students'), assessments: n('assessments'), ledger: n('ledger') };
  } catch (e) {
    return { ok: false, error: 'This file could not be read as a Classroom Quest backup.' };
  } finally {
    if (db) db.close();
  }
}

module.exports = { open, inspectBackup, SCHEMA_VERSION };
