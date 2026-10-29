'use strict';
/*
 * CSV pupil lists (plan §7.3, D7). Pure functions, no database access.
 *
 * Accepted inputs:
 *   - the versioned file this app exports:
 *       cq_pupil_list_version,pupil_id,first_name,last_name,display_name,character,source_class
 *   - a simple two-column first_name,last_name file, with or without a header
 * Only identity columns are read. Nothing academic is ever imported.
 */

const LIST_VERSION = 1;
const HEADER = ['cq_pupil_list_version', 'pupil_id', 'first_name', 'last_name', 'display_name', 'character', 'source_class'];
const MAX_BYTES = 1024 * 1024;
const MAX_ROWS = 500;

/** RFC 4180 parsing: quoted fields, doubled quotes, CRLF/LF, a UTF-8 BOM; ";" lists (some Excel locales) too. */
function parse(text) {
  let s = String(text == null ? '' : text);
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  const firstLine = s.split(/\r?\n/, 1)[0] || '';
  const delim = !firstLine.includes(',') && firstLine.includes(';') ? ';' : ',';
  const rows = [];
  let row = [], field = '', quoted = false, i = 0;
  while (i < s.length) {
    const c = s[i];
    if (quoted) {
      if (c === '"') { if (s[i + 1] === '"') { field += '"'; i += 2; continue; } quoted = false; i++; continue; }
      field += c; i++; continue;
    }
    if (c === '"' && field === '') { quoted = true; i++; continue; }
    if (c === delim) { row.push(field); field = ''; i++; continue; }
    if (c === '\r' || c === '\n') {
      row.push(field); rows.push(row); row = []; field = '';
      i += c === '\r' && s[i + 1] === '\n' ? 2 : 1;
      continue;
    }
    field += c; i++;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

/** A cell for Excel: quoted when needed; a leading = + - @ is neutralised so a name can never run as a formula. */
function cell(v) {
  let s = String(v == null ? '' : v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\r\n;]/.test(s) || s !== s.trim() ? '"' + s.replace(/"/g, '""') + '"' : s;
}
/** UTF-8 with a BOM and CRLF line ends, so Excel on Windows opens it with the right characters. */
function stringify(rows) { return '﻿' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n'; }

function exportList(pupils) {
  return stringify([HEADER].concat(pupils.map((p) => [LIST_VERSION, p.id, p.firstName, p.lastName || '', p.displayName, p.archetype, p.sourceClass || ''])));
}

const norm = (s) => String(s == null ? '' : s).trim().replace(/\s+/g, ' ');
const looksLikeHeader = (r) => /first[\s_]*name/i.test(r[0] || '') || (/^name$/i.test((r[0] || '').trim()) && r.length > 1);

/**
 * Read a pupil list. Returns { format, error?, rows: [{ row, pupilId, first, last, display, character, reason? }] }.
 * `row` is the line number the teacher sees in Excel. `reason` marks an invalid row in plain language.
 */
function readPupilList(text) {
  if (typeof text !== 'string' || !text.trim()) return { format: null, error: 'The file is empty.', rows: [] };
  if (Buffer.byteLength(text, 'utf8') > MAX_BYTES) return { format: null, error: 'The file is larger than 1 MB. Is it a pupil list?', rows: [] };
  const all = parse(text);
  const lines = all.map((cells, i) => ({ cells, row: i + 1 })).filter((l) => l.cells.some((c) => c.trim() !== ''));
  if (!lines.length) return { format: null, error: 'The file is empty.', rows: [] };
  const head = lines[0].cells.map((c) => c.trim().toLowerCase());
  const out = [];
  let format;
  if (head[0] === HEADER[0]) {
    format = 'versioned';
    const col = Object.fromEntries(HEADER.map((h) => [h, head.indexOf(h)]));
    for (const h of ['first_name', 'last_name']) if (col[h] < 0) return { format, error: `The file has no "${h}" column.`, rows: [] };
    for (const l of lines.slice(1)) {
      const get = (h) => (col[h] >= 0 ? norm(l.cells[col[h]]) : '');
      const v = get('cq_pupil_list_version');
      const r = { row: l.row, pupilId: get('pupil_id') || null, first: get('first_name'), last: get('last_name'), display: get('display_name'), character: get('character') };
      if (!/^\d+$/.test(v)) r.reason = `Row ${l.row}: the list version is missing`;
      else if (Number(v) > LIST_VERSION) r.reason = `Row ${l.row}: made by a newer version of Classroom Quest`;
      else if (!r.first) r.reason = `Row ${l.row}: first name is missing`;
      out.push(r);
    }
  } else {
    format = 'simple';
    const body = looksLikeHeader(lines[0].cells) ? lines.slice(1) : lines;
    for (const l of body) {
      const cells = l.cells.map(norm);
      const r = { row: l.row, pupilId: null, first: cells[0] || '', last: cells[1] || '', display: '', character: '' };
      if (cells.filter(Boolean).length > 2) r.reason = `Row ${l.row}: expected two columns (first name, last name)`;
      else if (!r.first) r.reason = `Row ${l.row}: first name is missing`;
      else if (!r.last) r.reason = `Row ${l.row}: last name is missing`;
      out.push(r);
    }
  }
  if (out.length > MAX_ROWS) return { format, error: `The file has ${out.length} pupils; at most ${MAX_ROWS} can be imported at once.`, rows: [] };
  for (const r of out) {
    if (r.reason) continue;
    if (r.first.length > 60 || r.last.length > 60 || r.display.length > 60) r.reason = `Row ${r.row}: a name is longer than 60 characters`;
    if (r.pupilId && !/^[0-9a-f-]{8,64}$/i.test(r.pupilId)) r.pupilId = null; // not one of ours: matched by name instead
  }
  if (!out.length) return { format, error: 'The file has a header but no pupils.', rows: [] };
  return { format, rows: out };
}

module.exports = { LIST_VERSION, HEADER, parse, stringify, exportList, readPupilList };
