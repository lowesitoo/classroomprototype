-- Classroom Quest local database (SQLite). Schema version 1.
-- One file per teacher install, stored in the Windows user profile (AppData).

CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS students (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  display_name TEXT NOT NULL,
  archetype    TEXT NOT NULL,
  skin         INTEGER NOT NULL DEFAULT 1,
  hair         TEXT NOT NULL DEFAULT '#1b1b1b',
  hair_style   INTEGER NOT NULL DEFAULT 0,
  sort         INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS assessments (
  id        TEXT PRIMARY KEY,
  title     TEXT NOT NULL,
  subject   TEXT NOT NULL,
  category  TEXT NOT NULL,
  kind      TEXT NOT NULL CHECK (kind IN ('score', 'activity')),
  max       REAL,
  date      TEXT NOT NULL,
  finalized INTEGER NOT NULL DEFAULT 0,
  pending   INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS results (
  assessment_id TEXT NOT NULL REFERENCES assessments(id),
  student_id    TEXT NOT NULL REFERENCES students(id),
  status        TEXT NOT NULL,
  score         REAL,
  PRIMARY KEY (assessment_id, student_id)
);

-- Reward ledger: append-only. Corrections are new adjustment/reversal rows.
CREATE TABLE IF NOT EXISTS ledger (
  id            TEXT PRIMARY KEY,
  seq           INTEGER NOT NULL,
  key           TEXT NOT NULL,
  batch         TEXT NOT NULL,
  at            TEXT NOT NULL,
  kind          TEXT NOT NULL,
  student_id    TEXT NOT NULL,
  assessment_id TEXT,
  xp            INTEGER NOT NULL,
  gold          INTEGER NOT NULL,
  label         TEXT NOT NULL,
  detail        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ledger_key ON ledger(key);
CREATE INDEX IF NOT EXISTS ledger_student ON ledger(student_id);

CREATE TRIGGER IF NOT EXISTS ledger_no_update BEFORE UPDATE ON ledger
BEGIN SELECT RAISE(ABORT, 'ledger is append-only'); END;
CREATE TRIGGER IF NOT EXISTS ledger_no_delete BEFORE DELETE ON ledger
BEGIN SELECT RAISE(ABORT, 'ledger is append-only'); END;

-- One-time achievements: never removed.
CREATE TABLE IF NOT EXISTS achievements (
  student_id     TEXT NOT NULL,
  achievement_id TEXT NOT NULL,
  at             TEXT NOT NULL,
  batch          TEXT NOT NULL,
  PRIMARY KEY (student_id, achievement_id)
);

-- Save reports shown on the Automatic Rewards screen (derived; JSON).
CREATE TABLE IF NOT EXISTS batches (
  id   TEXT PRIMARY KEY,
  seq  INTEGER NOT NULL,
  data TEXT NOT NULL
);

-- Small settings and UI state (class info, display options, drafts…), JSON values.
CREATE TABLE IF NOT EXISTS kv (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
