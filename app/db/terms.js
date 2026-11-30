/*
 * Grading terms: three per academic year (DepEd three-term calendar, DO 009 s. 2026,
 * from SY 2026–2027; it replaced the four quarters).
 *
 * Terms are calendar settings, not records: they live in kv ("terms:<yearId>") and are
 * never written to results or the ledger. An assessment belongs to a term by its date,
 * so changing term dates re-groups assessments and never changes a reward.
 *
 * Rule: an assessment belongs to the LAST term whose start is on or before its date
 * (dates before Term 1 count as Term 1; a date in a break counts as the term before it).
 */
'use strict';

const COUNT = 3;

// DepEd Order 009, s. 2026: SY 2026–2027 runs June 8, 2026 – April 8, 2027.
const DEPED_2026 = [
  ['2026-06-08', '2026-09-15'],
  ['2026-09-16', '2026-12-18'],
  ['2027-01-04', '2027-04-08'],
];
const SOURCE = 'DepEd three-term calendar (DO 009, s. 2026)';

const isDate = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d + 'T00:00:00Z'))
  && new Date(d + 'T00:00:00Z').toISOString().slice(0, 10) === d;
const shift = (d, years) => String(Number(d.slice(0, 4)) + years) + d.slice(4);

/** The calendar year a school year starts in (June–May school years). */
function startYearOf(y) {
  if (y.starts_on && isDate(y.starts_on)) return Number(y.starts_on.slice(0, 4));
  const m = /(20\d\d)/.exec(y.name || '');
  if (m) return Number(m[1]);
  const c = new Date(y.created_at || Date.now());
  return c.getFullYear() - (c.getMonth() < 5 ? 1 : 0);
}

/** Default terms for a year row ({ name, starts_on, ends_on, created_at }): DepEd dates, moved to that year. */
function defaultTerms(y) {
  const by = startYearOf(y) - 2026;
  const terms = DEPED_2026.map(([s, e], i) => ({ n: i + 1, name: `Term ${i + 1}`, startsOn: shift(s, by), endsOn: shift(e, by) }));
  // The teacher's own year dates win at the two ends, when they still leave room for three terms.
  if (isDate(y.starts_on) && y.starts_on < terms[1].startsOn) terms[0].startsOn = y.starts_on;
  if (isDate(y.ends_on) && y.ends_on > terms[2].startsOn) terms[2].endsOn = y.ends_on;
  return terms;
}

/** Check a list of three terms from the teacher; returns a clean copy or throws a message string. */
function validate(list) {
  if (!Array.isArray(list) || list.length !== COUNT) throw 'Enter dates for all three terms';
  const out = list.map((t, i) => {
    const n = i + 1;
    if (!t || !isDate(t.startsOn) || !isDate(t.endsOn)) throw `Term ${n} needs a valid start and end date`;
    if (t.startsOn > t.endsOn) throw `Term ${n} must end on or after it starts`;
    return { n, name: `Term ${n}`, startsOn: t.startsOn, endsOn: t.endsOn };
  });
  for (let i = 1; i < COUNT; i++) {
    if (out[i].startsOn <= out[i - 1].endsOn) throw `Term ${i + 1} must start after Term ${i} ends`;
  }
  return out;
}

/** Term number (1–3) for an ISO date (YYYY-MM-DD or a full timestamp). */
function termOf(date, terms) {
  const d = String(date || '').slice(0, 10);
  let n = 1;
  for (const t of terms) if (d >= t.startsOn) n = t.n;
  return n;
}

module.exports = { COUNT, DEPED_2026, SOURCE, isDate, startYearOf, defaultTerms, validate, termOf };
