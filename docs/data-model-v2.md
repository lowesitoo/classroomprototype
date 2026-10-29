# Data model v2: technical direction (not implemented)

**Status: superseded.** Format 2 was implemented in Phase B (0.2.0); see `app/db/schema-v2.sql` and `phase-b-plan-final.md`. Kept for history.

**Original status:** this is the plan from Phase A. The database format is still **v1**. Nothing here is built yet; v2 is planned for Phase B.

## 1. Today's database (format v1)

The database is `%APPDATA%\Classroom Quest\classroom-quest.db`: one file per Windows user, using Node's built-in SQLite.

| Table | Holds | Notes |
|---|---|---|
| `meta` | `app = classroom-quest`, `schema_version = 1` | Used by the migration runner and backup checks |
| `students` | pupils | `id`, `name`, `display_name`, character fields, `sort` |
| `assessments` | assessments and activities | **subject and category are free text**, with no class or teacher |
| `results` | the current entry per (assessment, pupil) | Replaced when a teacher corrects it; the history lives in the ledger |
| `ledger` | every XP and gold change | **Append-only**: triggers abort any UPDATE or DELETE. The key is `res:<assessment>:<pupil>:<component>`. |
| `achievements` | one row per (pupil, badge) | Insert-only |
| `batches` | save reports (JSON) | Derived from the ledger, for display only |
| `kv` | class info, display settings, drafts, peak levels | JSON values |

What's missing for v2: academic years, grades, sections, a list of subjects, categories per subject, teachers, assignments, enrollments and groups. Today the whole app is one class.

## 2. Target relationships

```
academic_years ─┐
grade_levels ───┼── sections (class) ──┬── enrollments ── pupils (= students)
                │                      ├── assignments ── teachers
subjects ── categories                 │        (teacher × section × subject, dated)
                │                      └── group_sets ── groups ── group_members
assessments (section, subject, category, author teacher, kind: score | activity | group)
   ├── results (pupil)                       individual entries
   ├── assessment_groups / participants      snapshot of the team membership used
   └── ledger rows (unchanged shape)         rewards, still append-only
```

Proposed new tables:

| Table | Key columns |
|---|---|
| `academic_years` | id, name, starts_on, ends_on, is_current |
| `grade_levels` | id, name, sort |
| `sections` | id, academic_year_id, grade_level_id, name, archived_at |
| `subjects` | id, name, short_name, colour, icon, active, sort |
| `categories` | id, subject_id, name, comparable (bool), sort |
| `teachers` | id, name, role (`admin` / `teacher`), pin_hash (optional), active |
| `assignments` | id, teacher_id, section_id, subject_id, starts_on, ends_on (null = current) |
| `enrollments` | pupil_id, section_id, starts_on, ends_on |
| `group_sets`, `groups`, `group_members` | reusable teams per section |
| `assessment_participants` | assessment_id, pupil_id, group_id, status, standout. A snapshot, so changing teams later never rewrites history. |

New columns on `assessments`: `section_id`, `subject_id`, `category_id`, `teacher_id` (the author, kept as history), `archived_at`. New columns on `results`: `recorded_by`, `updated_at`.

**The ledger keeps exactly the same shape.** Each row already points at its assessment, which in v2 carries the section, subject and teacher. This gives the historical context the requirements ask for without touching any existing ledger row.

### How the staffing scenarios map

- **One teacher for the whole grade:** assignments for every subject of that section.
- **Specialist teachers:** e.g. Teacher A gets Math assignments for Grade 2, 3 and 4 sections, and Teacher B gets English for the same sections. Both see the **same** pupil rows through enrollments, so no pupil is duplicated.
- **A mix of subjects across grades:** each assignment row is one (teacher, section, subject) combination. Any combination is valid.
- **Reassignment:** set `ends_on` on the old assignment and add a new one. Assessments keep `teacher_id` for history.
- **Permissions:** a teacher can create or correct results only where they have a current assignment for that section and subject. `admin` can do everything. On a shared computer this is a guide for the screens, **not a security boundary**. Anyone with the Windows login can open the database file.

## 3. Migration plan v1 → v2 (Phase B)

The runner already exists (`app/db/migrate.js`) and is tested with throwaway migrations. v2 becomes `MIGRATIONS[0] = { version: 2, … }`.

**Before the migration:**
1. The runner copies the file first (`backups/before-migration-v1-<time>.cqbackup`). The daily backup gives an extra copy.

**Inside one transaction:**

2. Create the new tables.
3. Create one academic year, one grade level and one section from today's class info.
4. Create subjects from `SELECT DISTINCT subject FROM assessments`, normalised (trimmed, case-insensitive merge).
5. Create categories from distinct (subject, category) pairs, using the same normalisation.
6. Create one admin teacher from `classInfo.teacher`, with assignments for every subject.
7. Enroll every pupil in the section.
8. Fill the new assessment columns from those rows.
9. Leave `ledger`, `achievements` and `batches` exactly as they are.
10. Set `schema_version = 2`. **If any step fails, everything rolls back and the file stays v1**, which is already tested.

**After the migration:**

11. Reopen and check row counts and per-pupil XP and gold totals against the pre-migration copy. If they differ, restore the copy and show an error.

**Category merge caveat.** Merging "Quiz" and "quiz" makes assessments comparable that weren't before. Improvement bonuses therefore need care:
- **Already-posted rewards are not recalculated** by the migration.
- The engine only recalculates the pupils a later save affects.
- If a later correction touches an affected pupil, any change shows up as a visible **adjustment** in the ledger, never as a silent rewrite.

**Tests to add with v2:**
- Migrating the committed v0.1.0 fixture.
- Migrating a synthetic 600-pupil database.
- Failure at each step leaves the file at v1.
- Totals are identical before and after.
- A v1 backup restores into a v2 app.
- A v2 app refuses to downgrade.

## 4. Level 100 migration requirements (Phase C)

These are fixed now so the later work can't drift from them. The curve is in `docs/level-100-curve.md`.

1. **XP and gold never change.** Levels are derived from total XP, so a new curve needs no ledger rows.
2. **No pupil's level is ever lowered.** The proposed curve was fitted so that, for every old level, cum_new(L) ≤ cum_old(L).
3. **`peak` (appearance level) is on the old 1–10 scale.** Convert it as new level = the level at the XP threshold of the old peak level, then take the max with the level from current XP. A pupil keeps every look they had unlocked.
4. **Historical save reports** (`batches.levelUps`) keep their old numbers. New reports carry `levelScale: 2`, and old ones are read as scale 1.
5. **The old one-time badges stay earned.** "Level 5 Hero" and "Legendary Hero" become legacy badges; none are revoked.
6. **The curve lives only in `engine.js`,** chosen by a setting (`journey: 1 | 3 years`). The screens never compute levels themselves.

These are recorded as pending tests in `app/tests/future.test.js`.

## 5. Ready for sync later, without building it now

The deployment is one database on one computer. To keep future sync possible:
- **IDs:** new records get random IDs (UUID), never autoincrement numbers. Existing IDs are kept.
- **One owner per assessment and its results:** the author's assignment. Roster and assignment tables are edited by admins only. This keeps future merges conflict-free.
- **Rewards stay an append-only log with stable keys.** Two copies merge by union, and duplicates are rejected by key.
- **Change tracking:** each new table gets `created_at` and `updated_at`, and archiving replaces deletion.

## 6. Encryption (not implemented: needs a decision)

The database and backup files are **not encrypted**. They rely on the Windows account and BitLocker if enabled. Options, to decide before real pupil data is stored:

| Option | Pros | Cons |
|---|---|---|
| SQLCipher via a native SQLite module, with the key protected by Windows (Electron `safeStorage` / DPAPI) | Whole-file encryption, standard and transparent | Replaces built-in `node:sqlite` with a native module. Backups become unreadable without the key, so export needs a password-protected format. Needs a migration that re-encrypts the file. |
| Encrypt only the sensitive columns (pupil names) in the app | Stays on `node:sqlite` | Partial protection; names must be decrypted for every screen |
| Rely on BitLocker and Windows login | Zero work | Not enforced by the app |

**Recommendation:** SQLCipher with a `safeStorage` key, plus password-protected backup export. Plan it as its own phase, with a migration that writes an encrypted copy and verifies it before switching over.
