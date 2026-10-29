// Format 1 → 2 staged migration (db/migrate-v1.js), against the committed v0.1.0 database fixture.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const M = require('../db/migrate-v1.js');
const W = require('../db/workspace.js');
const V1 = require('../db/store.js');
const E = require('../src/js/engine.js');
const D = require('./fixtures/demo-data.js');

const FIXTURE = path.join(__dirname, 'fixtures', 'v0.1.0-demo.cqbackup');
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cq-m1-'));
const hash = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
let rid = 0;
const req = () => 'mig-request-' + (++rid).toString().padStart(6, '0');

function choicesFrom(p, extra) {
  return Object.assign({ teacherName: p.teacherName, yearName: p.yearName, gradeName: p.gradeName, className: null, subjects: p.subjects }, extra);
}

test('inference helpers', () => {
  assert.deepEqual(M.parseClassName('Grade 4 · Sunflower Guild'), { grade: 'Grade 4', rest: 'Sunflower Guild', label: 'Grade 4 · Sunflower Guild' });
  assert.equal(M.parseClassName('Archimedes').grade, '');
  assert.equal(M.inferYear({ assessments: [{ date: '2026-09-08' }, { date: '2026-10-28' }] }).name, 'AY 2026–2027');
  assert.equal(M.inferYear({ assessments: [{ date: '2027-02-01' }] }).name, 'AY 2026–2027');
});

test('preview proposes mappings, surfaces the legacy label and detects the demo class, without touching the file', () => {
  const f = path.join(dir(), 'v1.db'); fs.copyFileSync(FIXTURE, f);
  const h = hash(f);
  const p = M.preview(f);
  assert.equal(p.yearName, 'AY 2026–2027');
  assert.equal(p.gradeName, 'Grade 4');
  assert.equal(p.suggestedClassName, 'Sunflower Guild');
  assert.equal(p.className, null, 'section is not inferred silently');
  assert.equal(p.isDemo, true);
  assert.deepEqual(p.subjects.map((s) => s.name).sort(), ['English', 'Math', 'Science']);
  assert.equal(p.counts.ledger, 310);
  assert.match(p.issues.join(' '), /Sunflower Guild/);
  assert.equal(hash(f), h, 'original byte-identical');
});

test('migration keeps every ledger row and per-pupil total exactly, adds no engine rows, and leaves the original untouched', () => {
  const d = dir();
  const f = path.join(d, 'v1.db'); fs.copyFileSync(FIXTURE, f);
  const h = hash(f);
  const staged = path.join(d, 'staged.db');
  const report = M.build(f, staged, choicesFrom(M.preview(f)));
  assert.equal(report.ok, true, report.problems.join('; '));
  assert.equal(hash(f), h);
  for (const [k, v] of Object.entries(report.counts)) assert.equal(v.before, v.after, k);
  assert.deepEqual({ ...report.totals.before }, { ...report.totals.after });
  const ws = W.open(staged);
  assert.equal(ws.db.prepare("SELECT COUNT(*) AS n FROM ledger WHERE origin <> 'migrated'").get().n, 0, 'nothing recalculated');
  assert.equal(ws.db.prepare('SELECT COALESCE(SUM(xp), 0) AS v FROM ledger WHERE pupil_id = ?').get('s16').v, 726);
  assert.equal(ws.db.prepare('SELECT name FROM classes').get().name, null);
  assert.equal(ws.db.prepare("SELECT status FROM migration_records WHERE legacy_table = 'kv.classInfo.name'").get().status, 'needs_review');
  assert.equal(ws.db.prepare("SELECT status FROM assessments WHERE id = 'hw4'").get().status, 'draft', 'pending → draft');
  assert.equal(ws.api.checkData().ok, true);
  ws.close();
});

test('the teacher can use the legacy label as the section name and rename subjects', () => {
  const d = dir();
  const f = path.join(d, 'v1.db'); fs.copyFileSync(FIXTURE, f);
  const p = M.preview(f);
  const subjects = p.subjects.map((s) => ({ legacy: s.legacy, name: s.legacy + ' 4' }));
  const staged = path.join(d, 'staged.db');
  assert.equal(M.build(f, staged, choicesFrom(p, { className: 'Sunflower Guild', subjects, yearName: 'SY 2026-2027' })).ok, true);
  const ws = W.open(staged);
  assert.equal(ws.db.prepare('SELECT name FROM classes').get().name, 'Sunflower Guild');
  assert.deepEqual(ws.db.prepare('SELECT name FROM subjects ORDER BY name').all().map((r) => r.name), ['English 4', 'Math 4', 'Science 4']);
  assert.equal(ws.db.prepare('SELECT name FROM academic_years').get().name, 'SY 2026-2027');
  ws.close();
});

test('unsaved drafts are migrated', () => {
  const d = dir();
  const f = path.join(d, 'v1.db');
  const s = V1.open(f);
  const st = D.buildSeedState();
  st.drafts.mq4 = { max: 20, rows: { s01: { status: 'present', raw: '17' } }, dirty: true };
  s.save(st); s.close();
  const staged = path.join(d, 'staged.db');
  const report = M.build(f, staged, choicesFrom(M.preview(f)));
  assert.equal(report.ok, true);
  assert.equal(report.drafts, 1);
  const ws = W.open(staged);
  assert.equal(ws.api.getClassView().drafts.mq4.rows.s01.raw, '17');
  ws.close();
});

test('a failing migration leaves the original byte-identical and the staged file unusable', () => {
  const d = dir();
  const f = path.join(d, 'v1.db'); fs.copyFileSync(FIXTURE, f);
  const h = hash(f);
  const staged = path.join(d, 'staged.db');
  const p = M.preview(f);
  assert.throws(() => M.build(f, staged, choicesFrom(p, { subjects: p.subjects.slice(1) })), /no mapping/);
  assert.throws(() => M.build(f, staged, choicesFrom(p, { yearName: '' })), /academic year/);
  assert.equal(hash(f), h);
  const ws = W.open(staged);
  assert.equal(ws.db.prepare('SELECT COUNT(*) AS n FROM ledger').get().n, 0, 'rolled back: no partial data');
  ws.close();
});

test('after migration, a correction posts only the difference and never changes migrated rows', () => {
  const d = dir();
  const f = path.join(d, 'v1.db'); fs.copyFileSync(FIXTURE, f);
  const staged = path.join(d, 'staged.db');
  M.build(f, staged, choicesFrom(M.preview(f)));
  const ws = W.open(staged);
  const migrated = JSON.stringify(ws.db.prepare("SELECT * FROM ledger WHERE origin = 'migrated' ORDER BY seq").all());
  const view = ws.api.getClassView();
  const results = Object.fromEntries(Object.entries(view.results.mq4));
  results.s16 = { status: 'present', score: 12 };
  ws.api.saveResults({ requestId: req(), assessmentId: 'mq4', results });
  assert.equal(JSON.stringify(ws.db.prepare("SELECT * FROM ledger WHERE origin = 'migrated' ORDER BY seq").all()), migrated);
  assert.equal(ws.db.prepare('SELECT COALESCE(SUM(xp), 0) AS v FROM ledger WHERE pupil_id = ?').get('s16').v, 726 - 22, 'same result as the v0.1 correction journey');
  ws.close();
});

test('the data layer gives the same rewards as the v0.1 engine for the same scores (equivalence)', () => {
  const d = dir();
  const f = path.join(d, 'v1.db');
  const s = V1.open(f);
  const st = D.buildSeedState();
  s.save(st); s.close();
  const staged = path.join(d, 'staged.db');
  M.build(f, staged, choicesFrom(M.preview(f)));
  const ws = W.open(staged);
  const results = JSON.parse(JSON.stringify(st.demoScores.mq4));
  ws.api.saveResults({ requestId: req(), assessmentId: 'mq4', results });
  // Same operation directly through the engine on the format 1 state:
  st.results.mq4 = JSON.parse(JSON.stringify(st.demoScores.mq4));
  st.assessments.find((a) => a.id === 'mq4').finalized = true;
  E.reconcile(st, { assessmentId: 'mq4' });
  for (const p of st.students) {
    const v2 = ws.db.prepare('SELECT COALESCE(SUM(xp), 0) AS xp, COALESCE(SUM(gold), 0) AS gold FROM ledger WHERE pupil_id = ?').get(p.id);
    assert.deepEqual({ xp: v2.xp, gold: v2.gold }, E.totals(st, p.id), p.id);
  }
  ws.close();
});
