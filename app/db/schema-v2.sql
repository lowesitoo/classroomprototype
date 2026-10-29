-- Classroom Quest local database, format 2 (Phase B).
-- One database per Windows account = one teacher workspace.
-- Teacher database → Academic Year → Grade → Class (optional name) → Subjects → Assessments → Results.
-- See docs/phase-b-plan-final.md §4.

CREATE TABLE meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE teacher_profile (
  id           INTEGER PRIMARY KEY CHECK (id = 1),
  display_name TEXT NOT NULL,
  school_name  TEXT,
  created_at   TEXT NOT NULL
);

CREATE TABLE academic_years (
  id            TEXT PRIMARY KEY,
  teacher_id    INTEGER NOT NULL REFERENCES teacher_profile(id),
  name          TEXT NOT NULL UNIQUE,
  starts_on     TEXT,
  ends_on       TEXT,
  status        TEXT NOT NULL CHECK (status IN ('active', 'completed')),
  rules_version INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL
);

CREATE TABLE grades (
  id          TEXT PRIMARY KEY,
  year_id     TEXT NOT NULL REFERENCES academic_years(id),
  name        TEXT NOT NULL,
  sort        INTEGER NOT NULL DEFAULT 0,
  archived_at TEXT,
  UNIQUE (year_id, name)
);

-- A class (section) is an enrollment group with its own roster and subjects.
-- name NULL = blank, allowed only while the grade has a single class.
CREATE TABLE classes (
  id          TEXT PRIMARY KEY,
  grade_id    TEXT NOT NULL REFERENCES grades(id),
  name        TEXT,
  sort        INTEGER NOT NULL DEFAULT 0,
  archived_at TEXT,
  UNIQUE (grade_id, name)
);
CREATE TRIGGER classes_blank_needs_single_insert BEFORE INSERT ON classes
WHEN (NEW.name IS NULL AND EXISTS (SELECT 1 FROM classes WHERE grade_id = NEW.grade_id))
  OR EXISTS (SELECT 1 FROM classes WHERE grade_id = NEW.grade_id AND name IS NULL)
BEGIN SELECT RAISE(ABORT, 'every class needs a name when a grade has more than one class'); END;
CREATE TRIGGER classes_blank_needs_single_update BEFORE UPDATE OF name ON classes
WHEN NEW.name IS NULL AND EXISTS (SELECT 1 FROM classes WHERE grade_id = NEW.grade_id AND id <> NEW.id)
BEGIN SELECT RAISE(ABORT, 'every class needs a name when a grade has more than one class'); END;

CREATE TABLE subjects (
  id          TEXT PRIMARY KEY,
  class_id    TEXT NOT NULL REFERENCES classes(id),
  name        TEXT NOT NULL,
  sort        INTEGER NOT NULL DEFAULT 0,
  archived_at TEXT,
  UNIQUE (class_id, name)
);

-- Identity only: no academic data, no LRN.
CREATE TABLE pupils (
  id           TEXT PRIMARY KEY,
  first_name   TEXT NOT NULL,
  last_name    TEXT NOT NULL DEFAULT '',
  display_name TEXT NOT NULL,
  archetype    TEXT NOT NULL,
  skin         INTEGER NOT NULL DEFAULT 1,
  hair         TEXT NOT NULL DEFAULT '#1b1b1b',
  hair_style   INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL,
  archived_at  TEXT
);

-- One enrollment per pupil per year; a mid-year class move updates class_id (D11).
CREATE TABLE enrollments (
  id         TEXT PRIMARY KEY,
  year_id    TEXT NOT NULL REFERENCES academic_years(id),
  class_id   TEXT NOT NULL REFERENCES classes(id),
  pupil_id   TEXT NOT NULL REFERENCES pupils(id),
  created_at TEXT NOT NULL,
  ended_at   TEXT,
  UNIQUE (year_id, pupil_id)
);
CREATE TRIGGER enrollments_same_year_insert BEFORE INSERT ON enrollments
WHEN (SELECT g.year_id FROM classes c JOIN grades g ON g.id = c.grade_id WHERE c.id = NEW.class_id) IS NOT NEW.year_id
BEGIN SELECT RAISE(ABORT, 'class belongs to another academic year'); END;
CREATE TRIGGER enrollments_same_year_update BEFORE UPDATE OF class_id, year_id ON enrollments
WHEN (SELECT g.year_id FROM classes c JOIN grades g ON g.id = c.grade_id WHERE c.id = NEW.class_id) IS NOT NEW.year_id
BEGIN SELECT RAISE(ABORT, 'class belongs to another academic year'); END;

-- Year, grade and class come only through the subject.
CREATE TABLE assessments (
  id         TEXT PRIMARY KEY,
  subject_id TEXT NOT NULL REFERENCES subjects(id),
  title      TEXT NOT NULL,
  category   TEXT NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('score', 'activity')),
  max        REAL,
  date       TEXT NOT NULL,
  status     TEXT NOT NULL CHECK (status IN ('draft', 'final', 'archived')),
  created_at TEXT NOT NULL
);

CREATE TABLE results (
  assessment_id TEXT NOT NULL REFERENCES assessments(id),
  pupil_id      TEXT NOT NULL REFERENCES pupils(id),
  status        TEXT NOT NULL,
  score         REAL,
  updated_at    TEXT NOT NULL,
  PRIMARY KEY (assessment_id, pupil_id)
);
-- New results only for pupils currently on the assessment's class roster (D11).
-- Corrections to existing results are UPDATEs and stay possible after a class move.
CREATE TRIGGER results_on_roster BEFORE INSERT ON results
WHEN NOT EXISTS (
  SELECT 1 FROM assessments a
  JOIN subjects s ON s.id = a.subject_id
  JOIN classes c ON c.id = s.class_id
  JOIN grades g ON g.id = c.grade_id
  JOIN enrollments e ON e.pupil_id = NEW.pupil_id AND e.year_id = g.year_id AND e.class_id = c.id AND e.ended_at IS NULL
  WHERE a.id = NEW.assessment_id)
BEGIN SELECT RAISE(ABORT, 'pupil is not on this class roster'); END;

CREATE TABLE result_events (
  id            TEXT PRIMARY KEY,
  request_id    TEXT,
  assessment_id TEXT NOT NULL,
  pupil_id      TEXT NOT NULL,
  old_status    TEXT,
  old_score     REAL,
  new_status    TEXT,
  new_score     REAL,
  at            TEXT NOT NULL
);

-- Reward ledger: append-only. Corrections are new adjustment/reversal rows.
CREATE TABLE ledger (
  id            TEXT PRIMARY KEY,
  seq           INTEGER NOT NULL UNIQUE,
  year_id       TEXT NOT NULL REFERENCES academic_years(id),
  subject_id    TEXT REFERENCES subjects(id),
  key           TEXT NOT NULL,
  batch         TEXT NOT NULL,
  kind          TEXT NOT NULL,
  pupil_id      TEXT NOT NULL,
  assessment_id TEXT,
  xp            INTEGER NOT NULL,
  gold          INTEGER NOT NULL,
  label         TEXT NOT NULL,
  detail        TEXT NOT NULL,
  request_id    TEXT,
  origin        TEXT NOT NULL CHECK (origin IN ('engine', 'migrated')),
  at            TEXT NOT NULL
);
CREATE INDEX ledger_year_pupil ON ledger(year_id, pupil_id);
CREATE INDEX ledger_key ON ledger(year_id, key);
CREATE TRIGGER ledger_subject_year BEFORE INSERT ON ledger
WHEN NEW.subject_id IS NOT NULL AND (
  SELECT g.year_id FROM subjects s JOIN classes c ON c.id = s.class_id JOIN grades g ON g.id = c.grade_id WHERE s.id = NEW.subject_id
) IS NOT NEW.year_id
BEGIN SELECT RAISE(ABORT, 'ledger subject belongs to another academic year'); END;
CREATE TRIGGER ledger_no_update BEFORE UPDATE ON ledger
BEGIN SELECT RAISE(ABORT, 'ledger is append-only'); END;
CREATE TRIGGER ledger_no_delete BEFORE DELETE ON ledger
BEGIN SELECT RAISE(ABORT, 'ledger is append-only'); END;

CREATE TABLE achievements (
  year_id  TEXT NOT NULL REFERENCES academic_years(id),
  pupil_id TEXT NOT NULL,
  badge_id TEXT NOT NULL,
  at       TEXT NOT NULL,
  batch    TEXT NOT NULL,
  origin   TEXT NOT NULL CHECK (origin IN ('engine', 'migrated')),
  PRIMARY KEY (year_id, pupil_id, badge_id)
);
CREATE TRIGGER achievements_no_update BEFORE UPDATE ON achievements
BEGIN SELECT RAISE(ABORT, 'achievements are permanent'); END;
CREATE TRIGGER achievements_no_delete BEFORE DELETE ON achievements
BEGIN SELECT RAISE(ABORT, 'achievements are permanent'); END;

CREATE TABLE progression (
  year_id    TEXT NOT NULL REFERENCES academic_years(id),
  pupil_id   TEXT NOT NULL,
  peak_level INTEGER NOT NULL,
  PRIMARY KEY (year_id, pupil_id)
);

CREATE TABLE save_reports (
  id         TEXT PRIMARY KEY,
  seq        INTEGER NOT NULL UNIQUE,
  year_id    TEXT NOT NULL REFERENCES academic_years(id),
  request_id TEXT,
  data       TEXT NOT NULL
);

-- Idempotency: a request id is applied at most once; repeats return the stored result.
CREATE TABLE requests (
  id          TEXT PRIMARY KEY,
  kind        TEXT NOT NULL,
  at          TEXT NOT NULL,
  result_json TEXT NOT NULL
);

CREATE TABLE year_events (
  id           TEXT PRIMARY KEY,
  year_id      TEXT NOT NULL REFERENCES academic_years(id),
  action       TEXT NOT NULL CHECK (action IN ('complete', 'reopen')),
  reason       TEXT,
  summary_json TEXT,
  at           TEXT NOT NULL
);

CREATE TABLE audit_events (
  id           TEXT PRIMARY KEY,
  action       TEXT NOT NULL,
  year_id      TEXT,
  details_json TEXT NOT NULL,
  at           TEXT NOT NULL
);

CREATE TABLE migration_records (
  id           TEXT PRIMARY KEY,
  legacy_table TEXT NOT NULL,
  legacy_value TEXT NOT NULL,
  mapped_to    TEXT,
  status       TEXT NOT NULL CHECK (status IN ('mapped', 'needs_review', 'kept_unmapped')),
  note         TEXT
);

CREATE TABLE kv (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- History tables are append-only.
CREATE TRIGGER result_events_no_change BEFORE UPDATE ON result_events BEGIN SELECT RAISE(ABORT, 'history is append-only'); END;
CREATE TRIGGER result_events_no_delete BEFORE DELETE ON result_events BEGIN SELECT RAISE(ABORT, 'history is append-only'); END;
CREATE TRIGGER year_events_no_change BEFORE UPDATE ON year_events BEGIN SELECT RAISE(ABORT, 'history is append-only'); END;
CREATE TRIGGER year_events_no_delete BEFORE DELETE ON year_events BEGIN SELECT RAISE(ABORT, 'history is append-only'); END;
CREATE TRIGGER audit_events_no_change BEFORE UPDATE ON audit_events BEGIN SELECT RAISE(ABORT, 'history is append-only'); END;
CREATE TRIGGER audit_events_no_delete BEFORE DELETE ON audit_events BEGIN SELECT RAISE(ABORT, 'history is append-only'); END;
