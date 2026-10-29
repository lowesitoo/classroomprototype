// M5: CSV pupil lists — parsing, export, preview statuses, import (§7.3, D7).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const W = require('../db/workspace.js');
const CSV = require('../db/csv.js');

let rid = 0;
const req = () => 'm5-request-' + (++rid).toString().padStart(6, '0');
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cq-m5-')), 'classroom-quest.db');
const count = (ws, sql, ...a) => ws.db.prepare(sql).get(...a).n;
const academic = (ws) => ['assessments', 'results', 'ledger', 'achievements', 'progression', 'save_reports'].map((t) => count(ws, `SELECT COUNT(*) AS n FROM ${t}`));

function setup() {
  const ws = W.open(tmp());
  const api = ws.api;
  const r = api.setupWorkspace({ requestId: req(), teacherName: 'Teacher A', yearName: 'AY 2026–2027', gradeName: 'Grade 4', className: 'Archimedes',
    subjects: ['Math 4'], pupils: ['Ana Santos', 'Ben Cruz'] });
  const gradeId = api.getContext()[0].grades[0].id;
  const galileo = api.saveClass({ requestId: req(), gradeId, name: 'Galileo' }).id;
  const v = api.getClassView({ classId: r.classId });
  const subj = v.context.subjects[0].id;
  const a = api.createAssessment({ requestId: req(), subjectId: subj, title: 'Q', category: 'Quiz', kind: 'score', max: 10 }).id;
  api.saveResults({ requestId: req(), assessmentId: a, results: Object.fromEntries(v.students.map((s) => [s.id, { status: 'present', score: 9 }])) });
  return { ws, api, yearId: r.yearId, archimedes: r.classId, galileo, pid: Object.fromEntries(v.students.map((s) => [s.firstName, s.id])) };
}

test('parser: quotes, doubled quotes, CRLF, BOM, blank lines, semicolon lists', () => {
  assert.deepEqual(CSV.parse('﻿a,b\r\n"Dela Cruz, Jr.","say ""hi"""\n\nx;y'), [['a', 'b'], ['Dela Cruz, Jr.', 'say "hi"'], [''], ['x;y']]);
  assert.deepEqual(CSV.parse('first;last\nAna;Santos'), [['first', 'last'], ['Ana', 'Santos']]);
  assert.deepEqual(CSV.parse('"multi\nline",z'), [['multi\nline', 'z']]);
});

test('export: identity columns only, UTF-8 BOM, CRLF, formula-like names neutralised', () => {
  const { ws, api, yearId, archimedes, pid } = setup();
  api.savePupil({ requestId: req(), pupil: { id: pid.Ben, lastName: 'Cruz, Jr.', displayName: '=HYPERLINK("x")' } });
  const out = api.exportPupilList({ yearId, classIds: [archimedes] });
  assert.equal(out.count, 2);
  assert.equal(out.fileName, 'Pupils Grade 4 · Archimedes AY 2026–2027.csv');
  assert.ok(out.csv.startsWith('﻿cq_pupil_list_version,pupil_id,first_name,last_name,display_name,character,source_class\r\n'));
  const rows = CSV.parse(out.csv);
  assert.deepEqual(rows[0], CSV.HEADER);
  const ben = rows.find((r) => r[1] === pid.Ben);
  assert.equal(ben[3], 'Cruz, Jr.');
  assert.equal(ben[4], "'=HYPERLINK(\"x\")", 'a leading = can never run as a formula in Excel');
  assert.equal(ben[6], 'Grade 4 · Archimedes');
  assert.doesNotMatch(out.csv, /xp|gold|score|level|badge/i, 'nothing academic in the file');
  assert.equal(count(ws, "SELECT COUNT(*) AS n FROM audit_events WHERE action = 'pupils_exported'"), 1);
  assert.throws(() => api.exportPupilList({ yearId, classIds: ['nope'] }), /no pupils/);
});

test('two-column lists with and without a header; invalid rows have plain-language reasons', () => {
  const { api, archimedes } = setup();
  const withHeader = api.previewPupilImport({ classId: archimedes, text: 'First Name,Last Name\nDan,Lim\nEva,Tan\n' });
  assert.equal(withHeader.format, 'simple');
  assert.deepEqual(withHeader.rows.map((r) => [r.row, r.first, r.last, r.status]), [[2, 'Dan', 'Lim', 'new'], [3, 'Eva', 'Tan', 'new']]);
  const noHeader = api.previewPupilImport({ classId: archimedes, text: 'Dan,Lim\n  Eva , Tan \n' });
  assert.deepEqual(noHeader.rows.map((r) => [r.first, r.last, r.status]), [['Dan', 'Lim', 'new'], ['Eva', 'Tan', 'new']]);
  const bad = api.previewPupilImport({ classId: archimedes, text: 'Dan,Lim\n,Tan\nFe\nGo,Yu,extra\n' });
  assert.deepEqual(bad.rows.map((r) => r.reason || r.status), ['new', 'Row 2: first name is missing', 'Row 3: last name is missing', 'Row 4: expected two columns (first name, last name)']);
  assert.deepEqual(bad.counts, { new: 1, invalid: 3 });
  assert.match(api.previewPupilImport({ classId: archimedes, text: '  \n' }).error, /empty/);
  assert.match(api.previewPupilImport({ classId: archimedes, text: 'cq_pupil_list_version,pupil_id\n1,x\n' }).error, /first_name/);
  const newer = api.previewPupilImport({ classId: archimedes, text: CSV.HEADER.join(',') + '\n2,,Ana,Santos,,,\n' });
  assert.match(newer.rows[0].reason, /newer version/);
});

test('preview shows every status; possible duplicates are never merged automatically', () => {
  const { ws, api, yearId, archimedes, galileo, pid } = setup();
  const exported = api.exportPupilList({ yearId, classIds: [archimedes] }).csv;
  // A second year: Ana carried over (already enrolled), Ben not yet.
  const y2 = api.startYear({ requestId: req(), name: 'AY 2027–2028', grades: [{ name: 'Grade 5', classes: [{ key: 'a', name: '', subjects: ['Math 5'] }] }],
    carryOver: { fromYearId: yearId, pupils: [{ pupilId: pid.Ana, toKey: 'a' }] } });
  const text = exported.trimEnd() + '\r\n1,,Ben,Cruz,,,\r\n1,,Carla,Reyes,,,\r\n1,,carla, reyes ,,,\r\n1,,,NoFirst,,,\r\n';
  const p = api.previewPupilImport({ classId: y2.classId, text });
  const st = Object.fromEntries(p.rows.map((r) => [r.row, r.status]));
  assert.deepEqual(st, { 2: 'existing', 3: 'enrolled', 4: 'duplicate', 5: 'new', 6: 'duplicate', 7: 'invalid' });
  assert.equal(p.rows.find((r) => r.row === 3).className, 'Grade 5');
  assert.equal(p.rows.find((r) => r.row === 4).matchId, pid.Ben, 'same name as an existing pupil');
  assert.equal(p.rows.find((r) => r.row === 6).matchRow, 5, 'same name as an earlier row');
  // Import refuses until every possible duplicate has a decision; refusing changes nothing.
  const before = count(ws, 'SELECT COUNT(*) AS n FROM pupils');
  assert.throws(() => api.importPupils({ requestId: req(), classId: y2.classId, text }), /choose "same pupil" or "new pupil"/);
  assert.equal(count(ws, 'SELECT COUNT(*) AS n FROM pupils'), before);
  const acad = academic(ws);
  const r = api.importPupils({ requestId: req(), classId: y2.classId, text, decisions: { 4: 'same', 6: 'new' } });
  // Row 2 (Ben, existing; the export is sorted by last name) re-uses Ben; row 4 "same" is Ben again → already enrolled now → skipped.
  assert.deepEqual(r, { added: 2, reused: 1, skipped: 3 });
  assert.equal(count(ws, 'SELECT COUNT(*) AS n FROM pupils'), before + 2, 'Carla twice, as the teacher chose "new pupil"');
  assert.deepEqual(academic(ws), acad, '0 assessments, results, ledger rows, badges or progression created');
  const roster = api.getClassView({ classId: y2.classId }).students.map((s) => s.name).sort();
  assert.deepEqual(roster, ['Ana Santos', 'Ben Cruz', 'Carla Reyes', 'carla reyes']);
  assert.equal(count(ws, "SELECT COUNT(*) AS n FROM audit_events WHERE action = 'pupils_imported'"), 1);
  assert.ok(galileo);
});

test('existing pupils are never overwritten; differences are only shown', () => {
  const { ws, api, yearId, archimedes, pid } = setup();
  const rows = CSV.parse(api.exportPupilList({ yearId, classIds: [archimedes] }).csv).filter((r) => r.length > 1);
  const ana = rows.find((r) => r[1] === pid.Ana);
  ana[2] = 'Anabel'; ana[4] = 'Belle'; ana[5] = 'ranger';
  const y2 = api.startYear({ requestId: req(), name: 'AY 2027–2028', grades: [{ name: 'Grade 5', classes: [{ key: 'a', name: '', subjects: [] }] }] });
  const text = CSV.stringify(rows);
  const p = api.previewPupilImport({ classId: y2.classId, text });
  const row = p.rows.find((r) => r.pupilId === pid.Ana);
  assert.equal(row.status, 'existing');
  assert.equal(row.differences.length, 3);
  const before = ws.db.prepare('SELECT * FROM pupils WHERE id = ?').get(pid.Ana);
  api.importPupils({ requestId: req(), classId: y2.classId, text });
  assert.deepEqual(ws.db.prepare('SELECT * FROM pupils WHERE id = ?').get(pid.Ana), before, 'identity unchanged');
  assert.equal(api.getClassView({ classId: y2.classId }).students.length, 2);
});

test('the new-year wizard can take a pupil list; a completed year refuses imports', () => {
  const { ws, api, yearId, archimedes } = setup();
  const r = api.startYear({ requestId: req(), name: 'AY 2027–2028', grades: [{ name: 'Grade 5', classes: [{ key: 'a', name: '', subjects: ['Math 5'] }] }],
    csvImport: { text: 'first_name,last_name\nDan,Lim\nAna,Santos\n', toKey: 'a', decisions: { 3: 'same' } } });
  assert.equal(r.pupils, 2);
  assert.deepEqual(api.getClassView({ classId: r.classId }).students.map((s) => s.name).sort(), ['Ana Santos', 'Dan Lim']);
  assert.throws(() => api.startYear({ requestId: req(), name: 'AY 2028–2029', grades: [{ name: 'G', classes: [{ key: 'a', name: '', subjects: [] }] }],
    csvImport: { text: 'Ana,Santos\n', toKey: 'a' } }), /choose "same pupil"/);
  assert.equal(count(ws, "SELECT COUNT(*) AS n FROM academic_years WHERE name = 'AY 2028–2029'"), 0, 'the whole wizard rolled back');
  api.completeYear({ requestId: req(), yearId, confirmName: 'AY 2026–2027' });
  assert.throws(() => api.importPupils({ requestId: req(), classId: archimedes, text: 'Zed,Zee\n' }), (e) => e.code === 'YEAR_COMPLETED');
  assert.ok(api.exportPupilList({ yearId }).count > 0, 'export still works in a completed year');
});
