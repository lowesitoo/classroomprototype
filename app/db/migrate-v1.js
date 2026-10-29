/*
 * Format 1 → format 2 migration (Phase B, D4). Non-destructive and staged:
 *  - The original file is never opened for writing; everything reads a temporary copy.
 *  - preview() proposes mappings for the Migration Review screen.
 *  - build() writes a NEW staging file with the teacher's choices, then verifies it.
 *    The caller (electron/backup.js) swaps files only if verification passes.
 *  - Historical ledger rows are copied with their original values. Nothing is recalculated.
 * See docs/phase-b-plan-final.md §5.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const V1 = require('./store.js');
const W = require('./workspace.js');
const E = require('../src/js/engine.js');

// Recognises the 0.1.x sample class by fingerprints of its fictional pupil names, so the
// app ships no demo content at all (D8). Never used to create data.
const DEMO_NAME_FINGERPRINTS = new Set(["6e7ea443e98a3d9e","0656418860b5bc94","e5f8415b813ccfa6","8377ae9c4a2a895a","3ab2a56cd030a82d","e5eb2d06bab260c6","5fa1bb4123dd4dd4","0ed3a75c6717653b","3c58b705a72485bd","b28b87bc1a93e83f","968bd639480814d9","3c4200e0fc778d05","c548c606c0987a1d","4231b63fc7eb1e0a","0399e3d6a2d55f09","29eec2b74df693d7"]);
const fingerprint = (name) => crypto.createHash('sha256').update('cq-demo:' + name).digest('hex').slice(0, 16);

function readV1(file) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cq-migrate-'));
  const copy = path.join(dir, 'source.db');
  fs.copyFileSync(file, copy);
  const s = V1.open(copy);
  try {
    const state = s.load();
    if (!state) throw new W.UserError('The old data file is empty.', 'EMPTY');
    return state;
  } finally {
    s.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const norm = (s) => String(s || '').trim().replace(/\s+/g, ' ');
const key = (s) => norm(s).toLowerCase();

/** Philippine school years run June–May (assumption A1). */
function inferYear(state) {
  const dates = state.assessments.map((a) => a.date).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '')).sort();
  if (!dates.length) return { name: '', reason: 'No assessment dates found; please name the academic year.' };
  const [y, m] = dates[0].split('-').map(Number);
  const start = m >= 6 ? y : y - 1;
  return { name: `AY ${start}–${start + 1}`, reason: `Inferred from assessment dates ${dates[0]} to ${dates[dates.length - 1]} (June–May school year). Please confirm.` };
}

function parseClassName(name) {
  const label = norm(name);
  const m = /^(grade\s*\d+|kinder(?:garten)?)\s*(?:[·•|:–-]\s*(.*))?$/i.exec(label);
  if (m) return { grade: norm(m[1]).replace(/^grade\s*/i, 'Grade '), rest: m[2] ? norm(m[2]) : null, label };
  return { grade: '', rest: null, label };
}

function isDemoClass(state) {
  const matches = state.students.filter((s) => DEMO_NAME_FINGERPRINTS.has(fingerprint(s.name))).length;
  return matches >= 12 || (state.demoScores && Object.keys(state.demoScores).length > 0 && matches >= 8);
}

function totals(state) {
  let xp = 0, gold = 0;
  for (const e of state.ledger) { xp += e.xp; gold += e.gold; }
  return { xp, gold };
}

/** Proposal for the Migration Review screen. Read-only. */
function preview(v1File) {
  const st = readV1(v1File);
  const yr = inferYear(st);
  const cls = parseClassName(st.classInfo && st.classInfo.name);
  const subjects = [];
  const seen = new Map();
  for (const a of st.assessments) {
    const k = key(a.subject);
    if (!seen.has(k)) { seen.set(k, true); subjects.push({ legacy: norm(a.subject), name: norm(a.subject) }); }
  }
  const lookalikes = [];
  for (let i = 0; i < subjects.length; i++) for (let j = i + 1; j < subjects.length; j++) {
    const a = key(subjects[i].name), b = key(subjects[j].name);
    if (a.startsWith(b) || b.startsWith(a)) lookalikes.push(`${subjects[i].name} / ${subjects[j].name}`);
  }
  const noSubjectRows = st.ledger.filter((e) => !e.aId).length;
  const issues = [];
  if (!yr.name) issues.push('No academic year could be inferred.');
  if (!cls.grade) issues.push(`The class name "${cls.label}" does not contain a recognisable grade. Please enter the grade.`);
  if (cls.rest) issues.push(`The class name contains the label "${cls.rest}". It is kept, and can be used as the section name.`);
  if (lookalikes.length) issues.push('Similar subject names (not merged automatically): ' + lookalikes.join(', '));
  if (noSubjectRows) issues.push(`${noSubjectRows} historical reward entries are not tied to a subject (for example imported progress). They are kept unchanged in the academic year.`);
  if (st.classInfo && st.classInfo.term) issues.push(`The term label "${st.classInfo.term}" has no place in the new structure; it is recorded in the migration notes.`);
  return {
    teacherName: norm(st.classInfo && st.classInfo.teacher),
    yearName: yr.name, yearReason: yr.reason,
    gradeName: cls.grade, legacyLabel: cls.label, suggestedClassName: cls.rest, className: null,
    subjects,
    counts: { pupils: st.students.length, assessments: st.assessments.length,
      results: Object.values(st.results).reduce((n, r) => n + Object.keys(r).length, 0),
      ledger: st.ledger.length, achievements: Object.values(st.achievements).reduce((n, o) => n + Object.keys(o).length, 0),
      drafts: Object.keys(st.drafts || {}).length },
    totals: totals(st),
    isDemo: isDemoClass(st),
    issues,
  };
}

/**
 * Build the format 2 database at `stagingFile` from `v1File` with the teacher's choices,
 * then verify it. Returns { ok, report } or throws (staging file removed by the caller).
 * choices: { teacherName, yearName, gradeName, className|null, subjects: [{ legacy, name }] }
 */
function build(v1File, stagingFile, choices) {
  const st = readV1(v1File);
  const proposal = preview(v1File);
  const c = Object.assign({}, proposal, choices || {});
  // Validate the teacher's choices before creating any file.
  const teacher = norm(c.teacherName) || 'Teacher';
  const yearName = norm(c.yearName);
  const gradeName = norm(c.gradeName);
  if (!yearName) throw new W.UserError('Please enter the academic year name.');
  if (!gradeName) throw new W.UserError('Please enter the grade.');
  const className = c.className ? norm(c.className) : null;
  if (fs.existsSync(stagingFile)) fs.unlinkSync(stagingFile);
  const ws = W.open(stagingFile);
  const db = ws.db;
  const q = (sql) => db.prepare(sql);
  const t = new Date().toISOString();
  const id = W.uuidv7;

  db.exec('BEGIN IMMEDIATE');
  try {
    q('INSERT INTO teacher_profile (id, display_name, created_at) VALUES (1, ?, ?)').run(teacher, t);
    const yearId = id(), gradeId = id(), classId = id();
    q("INSERT INTO academic_years (id, teacher_id, name, status, rules_version, created_at) VALUES (?, 1, ?, 'active', 1, ?)").run(yearId, yearName, t);
    q('INSERT INTO grades (id, year_id, name, sort) VALUES (?, ?, ?, 0)').run(gradeId, yearId, gradeName);
    q('INSERT INTO classes (id, grade_id, name, sort) VALUES (?, ?, ?, 0)').run(classId, gradeId, className);

    // Subjects: legacy name → chosen name; only names identical after normalising are merged.
    const subjectByLegacyKey = new Map();
    const subjectByName = new Map();
    (c.subjects || []).forEach((s, i) => {
      const name = norm(s.name) || norm(s.legacy);
      let sid = subjectByName.get(key(name));
      if (!sid) { sid = id(); subjectByName.set(key(name), sid); q('INSERT INTO subjects (id, class_id, name, sort) VALUES (?, ?, ?, ?)').run(sid, classId, name, i); }
      subjectByLegacyKey.set(key(s.legacy), sid);
    });

    const enrolled = new Set();
    st.students.forEach((s, i) => {
      const parts = norm(s.name).split(' ');
      const first = parts.length > 1 ? parts.slice(0, -1).join(' ') : parts[0];
      const last = parts.length > 1 ? parts[parts.length - 1] : '';
      q('INSERT INTO pupils (id, first_name, last_name, display_name, archetype, skin, hair, hair_style, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(s.id, first, last, s.displayName || first, W.ARCHETYPES.includes(s.archetype) ? s.archetype : 'knight', s.skin == null ? 1 : s.skin, s.hair || '#1b1b1b', s.hairStyle || 0, t);
      q('INSERT INTO enrollments (id, year_id, class_id, pupil_id, created_at) VALUES (?, ?, ?, ?, ?)').run(id(), yearId, classId, s.id, t);
      enrolled.add(s.id);
    });

    const subjectOfAssessment = new Map();
    for (const a of st.assessments) {
      const sid = subjectByLegacyKey.get(key(a.subject));
      if (!sid) throw new W.UserError(`Subject "${a.subject}" has no mapping.`);
      subjectOfAssessment.set(a.id, sid);
      const status = a.finalized ? 'final' : 'draft';
      q('INSERT INTO assessments (id, subject_id, title, category, kind, max, date, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(a.id, sid, norm(a.title) || 'Untitled', norm(a.category) || 'Quiz', a.kind === 'activity' ? 'activity' : 'score', a.kind === 'activity' ? null : a.max, a.date, status, t);
    }
    for (const [aId, byPupil] of Object.entries(st.results)) {
      if (!subjectOfAssessment.has(aId)) continue;
      for (const [pid, r] of Object.entries(byPupil)) {
        if (!enrolled.has(pid)) continue;
        q('INSERT INTO results (assessment_id, pupil_id, status, score, updated_at) VALUES (?, ?, ?, ?, ?)').run(aId, pid, r.status, r.score == null ? null : r.score, t);
      }
    }

    // Ledger: original values and order, never recalculated.
    const insL = q(`INSERT INTO ledger (id, seq, year_id, subject_id, key, batch, kind, pupil_id, assessment_id, xp, gold, label, detail, request_id, origin, at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'migrated', ?)`);
    st.ledger.forEach((e, i) => insL.run(e.id, i + 1, yearId, e.aId ? subjectOfAssessment.get(e.aId) || null : null, e.key, e.batch, e.kind, e.sid, e.aId || null, e.xp, e.gold, e.label, e.detail, e.at));

    for (const [pid, owned] of Object.entries(st.achievements)) {
      for (const [badge, v] of Object.entries(owned)) q("INSERT INTO achievements (year_id, pupil_id, badge_id, at, batch, origin) VALUES (?, ?, ?, ?, ?, 'migrated')").run(yearId, pid, badge, v.at, v.batch);
    }
    for (const [pid, lvl] of Object.entries(st.peak || {})) q('INSERT INTO progression (year_id, pupil_id, peak_level) VALUES (?, ?, ?)').run(yearId, pid, lvl);
    st.batches.forEach((b, i) => q('INSERT INTO save_reports (id, seq, year_id, request_id, data) VALUES (?, ?, ?, NULL, ?)').run(b.id, i + 1, yearId, JSON.stringify(b)));

    const kv = q('INSERT INTO kv (key, value) VALUES (?, ?)');
    const drafts = {};
    for (const [aId, d] of Object.entries(st.drafts || {})) if (subjectOfAssessment.has(aId)) drafts[aId] = d;
    kv.run('drafts', JSON.stringify(drafts));
    kv.run('display', JSON.stringify(st.display || W.DEFAULT_DISPLAY));
    kv.run('celebrated', JSON.stringify(st.celebrated || {}));
    kv.run('lastReportId', JSON.stringify(st.lastBatchId || null));
    kv.run('quest', JSON.stringify((st.classInfo && st.classInfo.quest) || W.DEFAULT_QUEST));
    kv.run('currentClass', JSON.stringify(classId));

    const rec = q('INSERT INTO migration_records (id, legacy_table, legacy_value, mapped_to, status, note) VALUES (?, ?, ?, ?, ?, ?)');
    rec.run(id(), 'kv.classInfo.name', proposal.legacyLabel, `${gradeName}${className ? ' · ' + className : ''}`, className || !proposal.suggestedClassName ? 'mapped' : 'needs_review',
      proposal.suggestedClassName && !className ? `Label "${proposal.suggestedClassName}" kept here; it was not used as a section name.` : null);
    rec.run(id(), 'academic year', proposal.yearReason || '', yearName, 'mapped', 'Confirmed by the teacher on the review screen.');
    if (st.classInfo && st.classInfo.term) rec.run(id(), 'kv.classInfo.term', st.classInfo.term, null, 'kept_unmapped', 'No field in the new structure.');
    if (st.demoScores && Object.keys(st.demoScores).length) rec.run(id(), 'kv.demoScores', `${Object.keys(st.demoScores).length} assessments`, null, 'kept_unmapped', 'Sample values from the 0.1 demo; not migrated.');
    for (const s of c.subjects || []) rec.run(id(), 'assessments.subject', s.legacy, norm(s.name) || s.legacy, 'mapped', null);
    const noSubject = st.ledger.filter((e) => !e.aId).length;
    if (noSubject) rec.run(id(), 'ledger', `${noSubject} rows without an assessment`, yearName, 'needs_review', 'Historical XP not tied to a subject; values unchanged.');
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    ws.close();
    throw e;
  }

  try {
    const report = verify(st, ws);
    report.choices = { teacherName: teacher, yearName, gradeName, className, subjects: c.subjects };
    report.proposal = { yearReason: proposal.yearReason, legacyLabel: proposal.legacyLabel, issues: proposal.issues, isDemo: proposal.isDemo };
    if (report.ok) ws.audit('migration_from_v1', null, report);
    return report;
  } finally {
    ws.close(); // never leave the staging file open (it must be removable on failure)
  }
}

/** Compare the format 1 source with the staged format 2 database. */
function verify(st, ws) {
  const db = ws.db;
  const n = (sql) => db.prepare(sql).get().n;
  const problems = [];
  const counts = {
    pupils: [st.students.length, n('SELECT COUNT(*) AS n FROM pupils')],
    enrollments: [st.students.length, n('SELECT COUNT(*) AS n FROM enrollments')],
    assessments: [st.assessments.length, n('SELECT COUNT(*) AS n FROM assessments')],
    results: [Object.values(st.results).reduce((x, r) => x + Object.keys(r).length, 0), n('SELECT COUNT(*) AS n FROM results')],
    ledger: [st.ledger.length, n('SELECT COUNT(*) AS n FROM ledger')],
    achievements: [Object.values(st.achievements).reduce((x, o) => x + Object.keys(o).length, 0), n('SELECT COUNT(*) AS n FROM achievements')],
  };
  for (const [k, [a, b]] of Object.entries(counts)) if (a !== b) problems.push(`${k}: ${a} before, ${b} after`);

  const rows = new Map(db.prepare('SELECT * FROM ledger').all().map((r) => [r.id, r]));
  let ledgerDiff = 0;
  for (const e of st.ledger) {
    const r = rows.get(e.id);
    if (!r || r.key !== e.key || r.kind !== e.kind || r.pupil_id !== e.sid || (r.assessment_id || null) !== (e.aId || null) || r.xp !== e.xp
      || r.gold !== e.gold || r.label !== e.label || r.detail !== e.detail || r.at !== e.at || r.batch !== e.batch) ledgerDiff++;
  }
  if (ledgerDiff) problems.push(`${ledgerDiff} ledger rows differ from the original`);

  const perPupil = [];
  for (const s of st.students) {
    const before = E.totals(st, s.id);
    const after = db.prepare('SELECT COALESCE(SUM(xp), 0) AS xp, COALESCE(SUM(gold), 0) AS gold FROM ledger WHERE pupil_id = ?').get(s.id);
    if (before.xp !== after.xp || before.gold !== after.gold) problems.push(`${s.displayName}: XP/gold ${before.xp}/${before.gold} before, ${after.xp}/${after.gold} after`);
    const peak = (st.peak || {})[s.id];
    const implied = E.levelInfo(before.xp).level;
    perPupil.push({ pupil: s.id, xp: before.xp, gold: before.gold, peak: peak || null, impliedLevel: implied, peakConsistent: !peak || peak >= implied });
  }
  const inconsistentPeaks = perPupil.filter((p) => !p.peakConsistent).length;
  const ic = db.prepare('PRAGMA integrity_check').get();
  if (Object.values(ic)[0] !== 'ok') problems.push('Integrity check failed');
  const t = totals(st);
  return {
    ok: problems.length === 0, problems,
    counts: Object.fromEntries(Object.entries(counts).map(([k, [a, b]]) => [k, { before: a, after: b }])),
    totals: { before: t, after: db.prepare('SELECT COALESCE(SUM(xp), 0) AS xp, COALESCE(SUM(gold), 0) AS gold FROM ledger').get() },
    inconsistentPeaks,
    drafts: Object.keys(JSON.parse(db.prepare("SELECT value FROM kv WHERE key = 'drafts'").get().value)).length,
  };
}

module.exports = { preview, build, verify, inferYear, parseClassName, isDemoClass };
