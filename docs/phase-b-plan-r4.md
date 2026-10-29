# Phase B implementation plan (revision 4): local-only classroom edition

**Status: superseded** by `phase-b-plan-final.md` (implemented in 0.2.0). Kept for history.

**Original status:** for final review. **This is a plan only. No code, schema, package or database has been changed.**
**Baseline document:** revision 3 (`docs/phase-b-plan.md`, your `phase-b-plan(2).md`), kept unchanged. This file supersedes it.
**Repository baseline:** `main` @ `e917683` (v0.1.1, schema format 1).

**Labels:**
- **[EXISTS]** confirmed in the repository
- **[PARTIAL]** partly implemented
- **[PROPOSED]** not implemented
- **[DECIDED Dn]** your confirmed decision
- **[RECOMMEND]** a documented recommendation that doesn't block implementation

## Summary of what changed in revision 4

1. **Progression scope is teacher → academic year → pupil** [D1].
   - The teacher boundary is the database itself: one Windows account = one profile = one database [D2].
   - Within a database, every reward, badge and level is scoped to one academic year.
   - All subjects of that teacher and year add up to one level per pupil, with per-subject XP kept for reports.
2. **Hierarchy: Workspace → Academic Year → Grade → *optional* Section → Subjects → Assessments/Results** [D5].
   - Enrollment is per **class**, meaning grade plus optional section, never per subject [D3].
3. **Migration preserves historical ledger values exactly** and never recalculates them [D4].
   - It's staged in a separate file and shown on a **Migration Review** screen, where the teacher corrects mappings before anything is finalized.
   - Legacy labels such as "Sunflower Guild" are preserved and surfaced, never forced into a grade or section.
4. **Fresh installations start empty: no demo data** [D8].
   - Existing 0.1.x databases are found to contain only the fictional demo class (§0), so the review screen offers *Start fresh (old data kept as a backup)* or *Migrate anyway*.
5. **Archiving** assessments with results; **deleting** only empty drafts. Both are idempotent and transactional [D6].
6. **Versioned CSV** pupil lists, kept separate from enrollment [D7].
7. **14 daily backups.** Monthly backups are removed. The screens clearly distinguish local backups from external ones [D9].
8. **Completed years are read-only until reopened** [D10].
9. **Browser demo frozen**, with a regression test, and the desktop engine evolves separately [D8].

---

## 0. Repository findings (kept from revision 3, plus new findings)

| Area | Finding |
|---|---|
| Desktop app | [EXISTS] Electron 45 + `node:sqlite`. Database at `%APPDATA%\Classroom Quest\classroom-quest.db`, so one per Windows account. Runtime dependencies: only the two bundled font packages. |
| Schema (format 1) | [EXISTS] `meta`, `students`, `assessments`, `results`, `ledger` (append-only, protected by triggers), `achievements`, `batches`, `kv`. The migration runner exists: backup hook, one transaction per migration, rollback, refuses newer formats. No migrations yet. |
| Academic structure | **None.** One implicit class, `kv.classInfo = { name: "Grade 4 · Sunflower Guild", teacher: "Ms. Rivera", term: "Quarter 2" }`. Subject and category are free text (Math, English, Science; Quiz, Unit Test, Spelling Test, Quick Check, Homework). No academic year, section or teacher record. |
| **First start (new finding)** | [EXISTS] **0.1.x always seeds the fictional demo class on first start** (`app.js:63`, `D.buildSeedState()`). It also has **no way to create pupils** (no pupil-creation code). So **every existing desktop database contains only the 16 fictional demo pupils**, possibly with scores the teacher entered or corrected. Demo-only features: "Fill demo scores", "Run the demo save", "Reset to demo class". |
| Sync / encryption / admin | **None in code** (repository search). These existed only in planning documents, so nothing needs removing from code. |
| Rewards | [EXISTS] `engine.reconcile()`: stable reward keys `res:<assessment>:<pupil>:<component>`, diff-only posting (re-save posts nothing; corrections post adjustments or reversals), limited to affected pupils, proven identical to the v0.1.0 engine by fixtures. **It runs in the screens (renderer);** the main process validates only the shape of the ledger rows. IDs are numbered by save count (`b15-3`). |
| Backups | [EXISTS] 14 daily automatic backups; manual export; validated restore with a safety copy, atomic swap and rollback; startup recovery; last *export* time; 7-day reminder. [PARTIAL] **Automatic-backup failures go only to an internal log, so the teacher never sees them.** No "older than your data" warning. |
| Projector | [EXISTS] Separate window; no raw scores (journey test); "check in with" list shown only on the teacher dashboard. |
| Browser demo | [EXISTS] Repo root, single-class model in `localStorage`. `js/engine.js`, `js/data.js` and `js/art.js` are copies of `app/src/js`, kept identical by a drift test. |
| Tests (run 30 Oct) | **Unit:** 45 pass, 0 fail, 13 `test.todo` (describing the obsolete revision 1–2 design, to be rewritten). **Browser demo:** 10/10. **Journeys:** 5/6. |
| Known defect | **⚠ Intermittent** (2 of ~13 runs): after **A** marks a pupil absent, keyboard focus sometimes lands on an input outside the grid instead of the next pupil. Captured by the Phase A diagnostics; the cause (product bug or test timing) isn't yet known. Fix in M1. |

---

## 1. Product decisions and assumptions

**Fixed constraints:**
- Local-only Electron app with a local SQLite database, one per Windows account.
- No cloud, sync, internet requirement, hosting cost or encryption (no SQLCipher, no recovery keys).
- No LRN, no public registration and no school administration.
- The main process owns all writes and all reward calculation; the renderer can't submit XP, gold or ledger rows.
- Transactions for anything touching results or rewards; an append-only ledger; an audit trail.
- No raw scores on the projector and no stigmatizing labels.
- Browser demo unchanged; fresh installs empty.

**Assumptions (each documented where it's used):**
- A1. A typical Philippine school year runs from June to May. It's used only to *propose* the year name during migration, and the teacher confirms it.
- A2. A teacher uses one Windows account per computer for Classroom Quest. Shared accounts share a workspace (§3).
- A3. Category names are typed in per subject, chosen from that subject's existing categories or entered new, so comparisons aren't broken by typos.

---

## 2. Database schema (format 2) [PROPOSED]

### 2.1 Structure

```
teacher_profile (1 row) ─< academic_years ─< grades ─< sections (name optional) ─< subjects ─< assessments ─< results
                                 │                         │                                         │
                                 │                         └─< enrollments >─ pupils ────────────────┘
                                 └─ ledger · achievements · progression · year_events  (each row carries year_id)
```

| Table | Columns | Constraints |
|---|---|---|
| `teacher_profile` | id, display_name, school_name (optional, for display only), created_at | **Exactly one row** (`CHECK (id = 1)`) [D2] |
| `academic_years` | id, **teacher_id** → teacher_profile, name, starts_on, ends_on, status (`active` / `completed`), **rules_version**, created_at | `UNIQUE(name)` |
| `grades` | id, year_id, name (e.g. "Grade 4"), sort, archived_at | `UNIQUE(year_id, name)` |
| `sections` | id, grade_id, **name NULL allowed**, sort, archived_at | Named sections are unique within a grade (`UNIQUE(grade_id, name)`). **At most one unnamed section per grade** (partial unique index `WHERE name IS NULL`) [RECOMMEND §13] |
| `subjects` | id, section_id, name (e.g. "Math 4"), sort, archived_at | `UNIQUE(section_id, name)` |
| `pupils` | id (UUIDv7), first_name, last_name, display_name, character fields, created_at, archived_at | Identity only. **No LRN. No academic data.** |
| `enrollments` | id, year_id, section_id, pupil_id, created_at, ended_at | `UNIQUE(year_id, pupil_id)` = one class per pupil per year. Trigger: the section must belong to `year_id`. |
| `assessments` | id, subject_id, title, category, kind (`score` / `activity`), max, date, status (`draft` / `final` / `archived`), created_at | The year, grade and section come **only** through the subject |
| `results` | assessment_id, pupil_id, status, score, updated_at | `PRIMARY KEY(assessment_id, pupil_id)`. Trigger: the pupil must be enrolled in the assessment's section for that year. |
| `result_events` | id, request_id, assessment_id, pupil_id, old → new, at | Append-only |
| `ledger` | id, **year_id NOT NULL**, subject_id (NULL for non-subject rows), key, kind, pupil_id, assessment_id, xp, gold, label, detail, request_id, **origin** (`engine` / `migrated`), at, seq | Append-only (UPDATE/DELETE triggers). Insert trigger: `subject_id`, if set, must belong to `year_id`. Index `(year_id, pupil_id)`. |
| `achievements` | year_id, pupil_id, badge_id, at, origin | `PRIMARY KEY(year_id, pupil_id, badge_id)` |
| `progression` | year_id, pupil_id, peak_level | Replaces `kv.peak` |
| `save_reports` | id, year_id, request_id, data | Replaces `batches` |
| `requests` | id (UUID from the renderer), kind, at, result_json | Idempotency (§7) |
| `year_events` | id, year_id, action (`complete` / `reopen`), reason, summary_json, at | Append-only |
| `audit_events` | id, action, year_id (nullable), details_json, at | Append-only (§13 list) |
| `migration_records` | id, legacy_table, legacy_value, mapped_to, status (`mapped` / `needs_review` / `kept_unmapped`), note | Preserved legacy labels and mapping decisions (§9) |
| `meta`, `kv` | as now (display settings, drafts, backup status) | |

### 2.2 Isolation rules (teacher, year, class)
- **Teacher:** one profile per database [D2]. Every academic year belongs to it. A second teacher is a second Windows account, which gets a separate file. **No row in one database can affect another database.**
- **Progression scope = (year, pupil)** within this teacher's database [D1]. A pupil's level, XP, gold and badges come only from `ledger` and `achievements` rows with that `year_id`.
  - All of the teacher's subjects that year contribute to the one total.
  - Per-subject XP is the ledger summed by `subject_id`, shown in teacher reports.
  - There's no separate level per subject.
- **The year is derived, not duplicated:** assessment → subject → section → grade → year. Only the ledger and achievements store `year_id` (they can be unrelated to a subject), and a trigger checks it against the subject.
- **Comparisons can't cross years:** improvement and personal-best checks group by (pupil, subject, category), and subjects belong to one year's section.
- **Completed years:** the data layer refuses every write to a year with status `completed` [D10].

---

## 3. Teacher profile and workspace ownership [D2, PROPOSED]

- **First start creates the profile:** a display name, and an optional school name for the header. There's no password and no in-app sign-in. The Windows account is the boundary.
- **The active teacher is always shown** in the sidebar, and every audit event belongs to that workspace.
- **Shared Windows account limitation** (shown on first start and in the README): *"Everyone who uses this Windows account shares this Classroom Quest workspace and its pupils, scores and progression. Each teacher should use their own Windows account."*
- **Teacher B's separate class:** Teacher B, on their own Windows account or computer, has their own database. A pupil taught by both appears in both, either as separately created records or by importing the same CSV, which carries the same `pupil_id`. Progression in each database is completely independent [D1].
- **Out of scope:** teacher status, transfers, roles, multiple profiles per database.

---

## 4. Pupils, classes, sections and subjects [PROPOSED]

- **Identity vs. enrollment:**
  - A `pupils` row is the person: name, display name and character. It's created once and reused across years.
  - An `enrollments` row is "this pupil is in this class this year".
  - Academic records (results, ledger rows, badges) always belong to a year.
- **Class = grade + optional section** [D3, D5]:
  - Teachers enroll a pupil in a class **once**. All subjects of that class apply automatically, and pupils are never enrolled per subject.
  - A grade can have one unnamed section (most teachers) or several named ones, e.g. Grade 4 → Archimedes, Galileo. Section names are free text, can be renamed at any time and are never assigned automatically.
  - Renaming a section or grade changes only its name, never its ID or records.
- **Navigation:** AY 2026–2027 ▸ Grade 4 ▸ *[Archimedes]* ▸ Math 4 ▸ Assessments.
  - The section step is **skipped in the interface** when a grade has a single unnamed section.
  - The context bar always shows year, grade, section (if named) and subject, with a colour per year.
- **Pupils are archived** (not deleted) once they have results; otherwise they can be deleted.

---

## 5. Academic-year lifecycle, creation and carry-over [D10, PROPOSED]

### 5.1 Lifecycle
- **States:** `active` ⇄ `completed`.
- **Complete:**
  1. List any drafts to finish or discard.
  2. Explain: everything is kept and becomes read-only; other years aren't affected.
  3. Show totals.
  4. **Type the year's name to confirm.**
  5. Write `year_events` and `audit_events` rows.
- **Completed years open read-only** with a banner and a **Reopen…** button.
- **Reopen:** consequences screen (*"Changes will affect AY 2026–2027 only"*), optional reason, confirm. Write `year_events` and `audit_events`; earlier events are never deleted.
- **Corrections in a reopened year** recalculate only that year, with that year's `rules_version` (§7). A newer year's results, ledger, levels and badges can't change: different `year_id`, different subjects.

### 5.2 New academic year wizard
Nothing is written until the final step; **Cancel leaves the database unchanged**.

1. **Name and dates.**
2. **Structure:** empty, or **copy the grades, sections and subjects** of a chosen year (names only), as an editable list with rename (e.g. "Math 4" → "Math 5").
3. **Pupils:**
   - **Carry over:** pick the source year. Pupils are listed by source class, all ticked; untick anyone leaving. Choose a **target class** for each source class. A **"next grade"** shortcut *suggests* the targets; the teacher reviews them.
   - **Import a CSV pupil list** (§6).
   - **Start fresh.**
4. **Review:** *"27 pupils will be enrolled in Grade 5 · Archimedes. Nothing else is copied: no assessments, results, XP, gold, levels or achievements."*
5. **Confirm:** one transaction creates the year, structure and enrollments, plus an `audit_events` row.
   - The new year starts at **Level 1, 0 XP, 0 gold and no badges** for everyone. Previous-year badges stay in their year and are never counted as newly earned.

---

## 6. CSV pupil-list export and import [D7, PROPOSED]

- **Export:** choose a year and class(es), then save `Pupils <class> <year>.csv` anywhere. It's UTF-8 and opens in Excel.

  ```
  cq_pupil_list_version,pupil_id,first_name,last_name,display_name,character,source_class
  1,0192f0c8-…,Ana,Santos,Ana S.,mage,Grade 4 · Archimedes
  ```

  - The first six columns are **identity**.
  - `source_class` is **information only**. It's never used to create classes or enrollments.
  - **No results, XP, gold, achievements or progression are included.**
  - The screen warns that the file contains pupil names in plain text.
- **Accepted inputs:**
  - the versioned file above
  - **a simple two-column file** `first_name,last_name`, with or without a header
- **Import:** into a target class chosen by the teacher, or from the new-year wizard.
  1. Parse the file and check its format and version.
  2. Show a **preview** with a status for every row:
     - **New**
     - **Already here** (same `pupil_id`): re-uses that identity
     - **Possible duplicate** (same first and last name, ignoring case and spaces): the teacher chooses "same pupil" or "new pupil", and it's **never merged automatically**
     - **Already enrolled in this class:** skipped
     - **Invalid**, with a plain-language reason, e.g. "Row 7: last name is missing"
  3. The teacher reviews and adjusts the rows, then confirms.
  4. One transaction creates the new identities and enrollments, plus an `audit_events` row.
  5. Show a result summary.
- **Existing pupils are never overwritten.** A name difference in the file is shown in the preview, not applied.
- **Import never creates assessments, results, ledger rows or badges** (tested).

---

## 7. Reward engine, ledger and trusted data layer [PROPOSED; engine EXISTS]

### 7.1 Main-process API
The renderer only *asks*. The main process validates, writes inside a transaction and calculates rewards:
- `setupWorkspace`, `createYear`, `completeYear`, `reopenYear`
- `saveStructure` (grades, sections, subjects), `savePupil`, `enrollPupils`
- `createAssessment`, `saveResults`, `archiveAssessment`, `restoreAssessment`, `deleteDraftAssessment`
- `importPupils`, `exportPupils`, `backupNow`, `restoreBackup`, `checkData`

None of these accepts XP, gold, levels, ledger rows or badges.

### 7.2 `saveResults({ requestId, assessmentId, results })`, one transaction
1. **Check:**
   - `requestId` is not already in `requests`. If it is, return the stored result (idempotent).
   - The year is active.
   - The assessment isn't archived.
   - Each pupil is enrolled in the assessment's class.
   - Each score is between 0 and the maximum.
   - Each status is valid.
2. **Store:** upsert the results and append `result_events`.
3. **Reward:** build the **year view** (that year's subjects, assessments, results, ledger and badges) and run `engine.reconcile` **for that year only**, limited to the affected pupils (`scopeFor`, unchanged). It uses the year's `rules_version`.
4. **Record:**
   - Append ledger rows with `year_id`, `subject_id`, `request_id`, `origin = 'engine'` and UUIDv7 IDs (the engine takes an ID generator, so the Phase A fixtures still compare exactly).
   - Append achievements and `progression`, and write the save report.
5. Insert into `requests`, then commit. A crash means nothing is written.

### 7.3 Assessment lifecycle [D6]

| Action | Allowed when | Reward effect | Repeating it |
|---|---|---|---|
| Create | year active | none | — |
| Save / correct results | year active, not archived | awards, then **difference-only** adjustments or reversals | same scores again → nothing posted; same `requestId` → stored result |
| **Archive** | has results; year active | reconcile with the archived assessment excluded → **reversal rows** (append-only) | already archived → no-op |
| **Restore** | archived; year active | reconcile includes it again → awards bring each key back to its correct value | already active → no-op |
| **Delete** | draft **with no results** | none | — |

- **Archived results stay visible** to the teacher, marked "archived".
- **Every action writes an `audit_events` row.**
- **No duplicates:** reward keys make reconcile convergent (it only posts the difference to the correct value), and archive or restore can't duplicate.

### 7.4 Historical accuracy
- **Each academic year records a `rules_version`.** Phase B ships version 1, which is today's rules.
- A later engine (e.g. Level 100 in Phase C) adds version 2 for **new** years. Correcting a historical year still uses the rules it was created with, so **historical rewards never change because the engine changed**.
- **Migrated rows** (`origin = 'migrated'`) keep their original XP and gold. A later correction in that year posts only the difference for the edited reward keys, computed with rules version 1.

### 7.5 Data check ("Check data")
Runs after migration and restore, and on demand:
- **Database health:** the database integrity check, the relationship checks from §2.2, and ledger sums per (year, pupil).
- **Engine rows:** for `origin = 'engine'` rows, the engine recalculates and compares, **report only**.
- **Migrated rows:** compared with the migration's recorded totals.
- Mismatches are **reported, never auto-corrected**.

---

## 8. First run, fresh install and upgrade [D8, PROPOSED]

| | Scenario A: fresh install (no database) | Scenario B: upgrade (format 1 database found) |
|---|---|---|
| Start | **Welcome:** *Set up a new workspace* or *Restore from a backup* | **Migration Review** (§9). The app doesn't open the old data until the teacher decides. |
| Data | **Empty database. No demo pupils, assessments, results, rewards, badges or progression** | The teacher's actual records, migrated, or a fresh workspace with the old data kept as a backup file |
| Setup steps | profile → academic year → grades → optional sections → subjects (name *suggestions* as tappable chips, not records) → pupils (paste names, CSV, or later) → done | — |
| Empty states | Instructional text only, e.g. *"No pupils yet. Add them or import a list."* | — |
| Browser-demo data | Never imported | Never imported |

**Removed from the desktop app:**
- automatic demo seeding
- "Fill demo scores", "Run the demo save" and "Reset to demo class"

The demo seed (`data.js`) stays in the **browser demo** and moves to **test fixtures** in `app/tests`. The desktop app no longer bundles it as runtime data.

---

## 9. Migration (format 1 → 2) with teacher review [D4, PROPOSED]

### 9.1 Staged, non-destructive procedure
1. **Backup:** copy the original file to `backups\before-migration-v1-<time>.cqbackup`. This copy is kept and never pruned automatically.
2. **Stage:** build the format 2 database in a **separate file**, `classroom-quest.migrating.db`, reading the original read-only. **The original file is never modified.**
3. **Infer proposed mappings** (below) and the migration report.
4. **Show the Migration Review screen.** The teacher corrects mappings, then chooses one of:
   - **Migrate**
   - **Start fresh instead** (the old data stays in the backup file)
   - **Not now**: quit and change nothing
5. **Apply** the teacher's corrections to the staged file in one transaction. Then **verify** (§9.3). If verification passes, **swap files atomically**. The original is renamed `classroom-quest.v1-original.db` and kept until the teacher deletes it from Data & Backup.
6. **Any failure** deletes the staged file, leaves the original untouched and reports what failed. The app offers *Try again*, *Start fresh*, or *Quit*.

**Rollback after a successful migration:** reinstall 0.1.1 and restore `before-migration-v1-*.cqbackup` (0.1.1 refuses format 2 files, already tested).

### 9.2 Inferred mappings, shown for confirmation

| Legacy source | Proposed (editable on the review screen) | Status |
|---|---|---|
| `classInfo.teacher` "Ms. Rivera" | teacher profile display name | mapped (editable) |
| (no year exists) | **AY 2026–2027**, from assessment dates Sept–Oct 2026 and assumption A1 | **needs review**: the teacher confirms or renames |
| `classInfo.name` "Grade 4 · Sunflower Guild" | grade **"Grade 4"** (the text before " · "), **section blank** | **needs review.** The full legacy label is kept in `migration_records`. A one-click option on the review screen: *"Use 'Sunflower Guild' as the section name"*. Nothing is inferred silently. |
| `classInfo.term` "Quarter 2" | not mapped; there's no field for it | kept in `migration_records` as `kept_unmapped` |
| `assessments.subject` (Math, English, Science) | subjects under that class: "Math", "English", "Science" (renamable, e.g. "Math 4"). Only names identical after trimming and ignoring case are merged. | mapped; look-alikes, if any, flagged as needs review |
| `assessments.category` | kept as text | mapped |
| `students` (16) | `pupils`, same IDs, and enrollments in the class for the year | mapped |
| `ledger` rows **with** an assessment | the same row, **original XP, gold, key, kind, label, detail and time unchanged**, plus `year_id`, `subject_id` (from the assessment) and `origin = migrated` | mapped |
| `ledger` rows **without** an assessment (16 "Imported progress" carry-over rows, achievement-XP rows) | same values, the migrated year, **no subject** | **needs review** (informational). Shown as *"historical XP not tied to a subject"*; totals stay exact. |
| `achievements`, `kv.peak`, `batches` | the migrated year (`origin = migrated`), `progression`, `save_reports` | mapped |
| `kv.demoScores`, `kv.drafts` | demo-only data and abandoned drafts: **not migrated**, recorded as `kept_unmapped` | — |

**All format 1 records belong to one class and one context**, so every record *can* be given the migrated year. Nothing is left without a year.
- **If the teacher says the data spans two school years,** the review screen explains that 0.1.x data can't be split reliably. It migrates as one year, which the teacher names, and `migration_records` notes it.

**Demo-class detection:**
- Every 0.1.x database started as the fictional demo class (§0). The review screen detects this from the demo pupil IDs and names, and the `demoScores` marker.
- It states: *"This data is the Classroom Quest sample class (fictional pupils)."*
- The default choice is **Start fresh** (the old data stays in the backup). **Migrate** remains available for a teacher who wants to keep the scores they entered.

### 9.3 Verification (blocks the swap if anything fails)
- **Row counts:** pupils, enrollments, assessments, results, ledger rows, achievements, compared with the source.
- **Ledger:** every row, with its original values, equals its source row.
- **XP and gold per pupil:** identical before and after.
- **Peak levels:** `progression.peak_level ≥ the level implied by total XP`, using the v1 level table. Any inconsistency is flagged, not changed.
- **Relationships:** every result's pupil is enrolled in that class; every assessment has a subject; the year of each ledger row matches its subject.
- **Integrity check:** passes.
- **The migration summary is saved** in `audit_events` and can be viewed later. It covers counts, totals, mapped and unmapped items, and the teacher's choices.

---

## 10. Backup, restore and recovery [D9]

| Requirement | Status | Plan |
|---|---|---|
| Automatic local backups | [EXISTS] once a day, **14 kept** | Unchanged [D9]. **They're stored on the same computer**, so they protect against mistakes and file damage, **not against disk failure, theft or loss of the computer.** The interface says so. |
| Manual backup to USB or any folder (`.cqbackup`) | [EXISTS] | Unchanged. Contains the entire workspace: profile, all years, grades, sections, subjects, pupils, enrollments, assessments, results, ledger, achievements, audit and migration records. |
| Last successful automatic backup | [PARTIAL] | **[PROPOSED]** shown on Data & Backup and in the sidebar |
| External backup status | [PARTIAL] last export time and path recorded | **[PROPOSED]** *"Last external backup: 3 Mar, E:\…"*, plus *"drive not connected; can't confirm it still exists"* when the path can't be reached. The app never claims an external backup exists unless the file was confirmed at the last check. |
| Failure warnings | [PARTIAL] (internal log only) | **[PROPOSED]** an automatic-backup failure shows a warning; two failures in a row show a red banner |
| "Backup out of date" warnings | [PARTIAL] 7-day reminder | **[PROPOSED]** no external backup yet; or data changed since the last external backup and it's more than 7 days old; or the automatic backup is more than 2 days old while the app is in use |
| Validate before restore | [EXISTS] app ID, format version, integrity check | **[PROPOSED]** a contents preview: years, classes, pupils, assessments, newest activity date |
| Older-than-current-data check | — | **[PROPOSED]** *"This backup is older than your current data (last change 3 Mar vs backup 1 Mar). Restoring will remove later changes."* An extra confirmation is required. |
| Safety copy before replacing | [EXISTS] | Unchanged (required). The existing code keeps the last 5 safety copies; that's existing behaviour, not a new retention tier. |
| Atomic restore and rollback | [EXISTS] previous data put back if the restored file can't be opened | Unchanged. Plus **Check data** after restoring. |
| No merging | [EXISTS] restore replaces the whole workspace | Unchanged. Combining records happens only through the CSV preview. |
| First-start recovery | [EXISTS] unreadable database → offer the latest daily backup, keep the bad file | **[PROPOSED]** plus *Restore from a backup* on the welcome screen |
| Another PC or clean install | [PARTIAL] restore works on any computer | **[PROPOSED]** tested on a fresh data folder (automated) and on a second Windows profile (manual check, M7) |
| Format 1 backups restored into 0.2 | — | **[PROPOSED]** the restore goes through the §9 Migration Review |

**Optional later improvements (not in the MVP):** monthly backup tier, scheduled reminders to plug in a USB.

---

## 11. Projector and privacy

- **[EXISTS]** No raw scores; the support list stays on the teacher dashboard.
- **[PROPOSED]** The projector shows **one class in one year**: level, XP, gold, badges, level-ups.
  - Leaderboard and "Hall of Excellence" use XP and badges only.
  - It never shows another year or another class's pupils.
- **No stigmatizing labels** anywhere public.
- **Privacy without encryption** (stated in the README and on Data & Backup):
  - The database, backups and CSV files are **not encrypted by the app**. Anyone with access to this Windows account, an administrator account, the disk, or a backup or USB file can read pupil names and scores.
  - Windows file permissions keep other **standard** users out of the data folder by default. **This is not encryption.**
  - Recommended: a Windows password, Windows Device Encryption or BitLocker where available, keeping USB backups secure, and deleting old CSV exports.

---

## 12. Main-process security boundaries

- **[EXISTS] Phase A protections:**
  - renderer sandbox, no Node, content security policy with no network
  - navigation, pop-up, webview and permission denial
  - IPC answered only for the app's own page; hardening switches on the packaged build
- **[PROPOSED] Changes:**
  - The generic `state:save` / `state:patch` channels are **removed**; only the §7.1 calls remain, each with argument validation.
  - The main process holds the only database connection.
  - `requests` give idempotency for every mutating call.

---

## 13. Audit logging [PROPOSED]

Append-only `audit_events` record:
- workspace setup, profile and structure renames
- year created, completed or reopened (also in `year_events`)
- carry-over, CSV import and export
- assessment archive, restore and delete
- edits in a reopened year
- backups that failed, restores, recovery from a daily backup
- migrations (with the summary)
- "Check data" results

Score corrections are recorded in `result_events`. Audit history is viewable in Data & Backup → History.

---

## 14. Milestones

Each milestone ends with all tests passing and a working installer, is developed on its own git branch, and waits for your review.

### M0. Design freeze
- **Scope:** this plan, once approved.
- **Done when:** you approve it. No code involved.

### M1. Format 2 schema, trusted data layer, empty first start, migration
- **Scope:**
  - schema format 2 (§2)
  - main-process data layer and API (§7.1), with rewards in the main process and request idempotency
  - year view in the engine, ID generator, `rules_version` 1
  - **fresh install = empty workspace** with minimal setup (profile, year, one class, subjects, paste pupils), so the app stays usable
  - staged migration with the **Migration Review** screen (§9) and Check data
  - frozen browser-demo engine, with a regression test
  - demo-only desktop features removed
  - the intermittent score-entry focus defect investigated and fixed
- **Changes:**
  - `db/schema.sql` and the migration in `db/migrate.js`
  - `db/store.js`, plus new `db/data-layer.js` and `db/migrate-v1.js`
  - `engine.js` (year view, ID generator, rules version)
  - `electron/main.js` and `preload.js` (new API, old save channels removed)
  - `app.js` (calls the API; minimal setup and review screens)
  - `data.js` → test fixtures
- **Depends on:** M0
- **Acceptance:**
  - A fresh install has 0 pupils, assessments and ledger rows.
  - The v0.1.0 fixture and a 600-pupil synthetic format 1 file migrate with identical per-pupil XP and gold and identical ledger rows.
  - A failure injected at every step leaves the original byte-identical.
  - "Start fresh" keeps the old data in the backup.
  - The renderer can't write rewards.
  - Repeating a request has no effect.
  - The Phase A equivalence fixtures pass through the data layer.
  - The browser demo is byte-identical.
- **Tests:** migration, data layer, idempotency, fresh install, demo regression, existing journeys adapted
- **Rollback:** original kept plus the pre-migration backup; the 0.1.1 installer; this milestone's branch

### M2. Workspace and class management
- **Scope:**
  - full setup wizard
  - profile settings
  - create, open, switch and rename years
  - grades, **optional sections** (create, rename, blank allowed, at most one unnamed per grade) and subjects
  - pupils: create, edit, archive, paste names
  - class enrollment
  - year switcher and context bar (navigation skips an unnamed single section)
  - responsive layout of these screens
- **Depends on:** M1
- **Acceptance:**
  - Two years each containing "Grade 4 / Math 4" stay independent.
  - Custom section names are kept; a blank section is allowed; none is ever auto-assigned.
  - Renaming changes no records.
  - The active teacher and year are always visible.
- **Tests:** hierarchy, section rules, cross-year leakage, navigation journey
- **Rollback:** code only (schema from M1)

### M3. Assessments, results, rewards, progression, projector
- **Scope:**
  - subject-scoped assessments and the grid (keyboard, paste, validation retained), with categories from the subject's list
  - save stays on the grid with a summary
  - **archive, restore and delete-draft** (§7.3)
  - teacher/year progression and hero views with per-subject XP breakdown
  - projector per class and year
- **Depends on:** M1, M2
- **Acceptance:**
  - Several subjects add up to one level per pupil for the year.
  - Duplicate submissions grant nothing.
  - Archive and restore are idempotent with no duplicate ledger rows.
  - No raw scores in any public view.
  - Completed years refuse writes.
- **Tests:** reward integrity, assessment lifecycle, projector privacy, grid journeys
- **Rollback:** code only

### M4. Year completion, reopening, new year and carry-over
- **Scope:** §5 (complete, reopen, read-only years, new-year wizard with carry-over, CSV or fresh start), the History view
- **Depends on:** M3
- **Acceptance:**
  - A new year starts at L1 / 0 / 0 with no badges.
  - Carry-over copies identities and enrollments only.
  - Cancel changes nothing.
  - Reopening and correcting Year 1 leaves Year 2 byte-identical.
- **Tests:** lifecycle and isolation suite, carry-over
- **Rollback:** single transactions, with a safety copy before the wizard commits

### M5. CSV pupil lists
- **Scope:** §6
- **Depends on:** M2 (carry-over integration needs M4)
- **Acceptance:**
  - Versioned and two-column files are both accepted.
  - The preview shows new, already-here, possible-duplicate and invalid rows.
  - Nothing is overwritten.
  - Importing creates 0 assessments and 0 ledger rows.
- **Tests:** the CSV suite
- **Rollback:** single transaction

### M6. Backup, restore and recovery
- **Scope:** §10 (status display, local vs external, failure and staleness warnings, contents preview, older-than-current-data confirmation, welcome-screen restore, format 1 backup → migration review, Check data after restore)
- **Depends on:** M1. It can run alongside M2–M5.
- **Acceptance:**
  - 14 daily backups retained.
  - Failures and staleness are shown.
  - A failed restore leaves working data.
  - A clean install restores the full hierarchy with identical counts and totals.
- **Tests:** backup suite, clean-install journey
- **Rollback:** a safety copy before every restore

### M7. QA, rehearsal, security checks, packaging → v0.2.0
- **Scope:**
  - all suites on the **packaged** app
  - migration rehearsal on copies of real 0.1.x data folders
  - security checks (IPC calls, no network, hardening switches)
  - clean Windows profile test: install → setup → scores → backup to USB → restore on a second profile → uninstall keeps data
  - README: privacy, shared-account and backup limitations, rollback
  - obsolete documents rewritten (`data-model-v2.md`, the 13 `test.todo` entries)
- **Depends on:** M1–M6
- **Acceptance:** everything passes on the packaged build; the documented manual checks are done
- **Rollback:** the 0.1.1 installer and the pre-migration copies

---

## 15. Automated test plan

Kept as the baseline: the existing 45 unit, 10 demo and 6 journey tests. The 13 obsolete `test.todo` entries are rewritten. All new tests use temporary folders and synthetic or fixture data.

| Area | Tests |
|---|---|
| **Teacher isolation** | Two database files containing the same `pupil_id` (via CSV) keep fully independent XP, gold, levels and badges; awarding in database A leaves database B byte-identical; two subjects of the same teacher and year add up to one pupil total, with a correct per-subject breakdown; the shared-account notice is shown on first start (journey) |
| **Academic-year isolation** | A new year starts at L1 / 0 / 0 with no badges; no badge carries forward; correcting an old (reopened) year leaves the newer year's results, ledger, progression and badges byte-identical; a completed year refuses every write until reopened; the reopen is in `year_events` and `audit_events`; a historical correction uses that year's `rules_version` |
| **Hierarchy and sections** | Grades, sections and subjects created under the right year; the same names in two years are independent; custom names (Section A, Archimedes, Galileo) kept; a blank section allowed; no auto-assigned section; one unnamed section per grade enforced; renaming changes no records; triggers reject a cross-year enrollment and a result for an unenrolled pupil |
| **Migration** | Ledger rows byte-identical (original values); **no rewards recalculated** (`origin = migrated` rows unchanged, no engine rows added); XP and gold per pupil identical; "Sunflower Guild" kept in `migration_records` and offered, never forced; year, grade, section and subject mappings editable before finalizing; failure injected at every step leaves the original byte-identical and the staged file removed; summary totals reconciled; demo class detected with Start fresh as default; a format 1 backup restored into 0.2 opens the review |
| **Fresh install** | New data folder → 0 pupils, assessments, results, ledger rows, badges and progression; first start shows the welcome and setup; no demo controls exist; an upgrade keeps real records; **browser demo files unchanged** (pinned hashes) and the demo journey still passes |
| **Assessment lifecycle** | Empty draft deleted; assessment with results archived, not deleted; archive → reversals posted once; archive again → nothing; restore → awards posted once; restore again → nothing; same `requestId` replays; all audited |
| **Reward integrity** | Phase A equivalence fixtures through the data layer; the renderer can't submit XP, gold or ledger rows (any attempt is refused); a crash in the middle of a transaction leaves all or nothing; Check data detects a planted mismatch and changes nothing |
| **Backup and restore** | 14 daily retained, older pruned; failure shown in the UI; local vs external distinguished, including an external path that's unreachable; invalid or truncated files refused; an older backup needs the extra confirmation; a failed restore leaves the original working; restore replaces and never merges; clean-install restore reproduces the full hierarchy |
| **CSV** | Versioned file round trip (re-import → "already here", no new identity); two-column file accepted; malformed header, wrong version, missing names and bad encoding reported in plain language; possible duplicates never merged automatically; existing pupils never overwritten; importing creates 0 assessments and 0 ledger rows |
| **Privacy** | Projector, leaderboard and celebrations contain none of the pupils' actual score values; no other class or year appears |
| **Packaging** | The packaged app creates an empty database, migrates the format 1 fixture through the review screen, persists across restarts, backs up and restores, and makes no network requests |

---

## 16. Risks and limitations

- **No encryption:** the database, backups and CSV files can be read by anyone with access to the account, disk or files (§11).
- **Shared Windows account = shared workspace:** documented, and shown on first start.
- **Automatic backups are on the same disk:** only external backups protect against losing the computer. Warnings cover this, but it relies on teachers doing it.
- **Migration value is limited:** existing 0.1.x data is the fictional demo class. Migration is still supported and tested. The year and grade names are *proposed* and need the teacher's confirmation.
- **The data-layer refactor (M1) is the largest change.** Mitigated by the equivalence fixtures and journeys.
- **Intermittent score-entry focus defect** (§0). Fixed in M1.
- **The same pupil in two teachers' databases** has two records unless the same CSV is used, because the databases are independent by design.

**Deferred:** encryption, in-app sign-in, multiple profiles per database, teacher status, transferring individual academic records, monthly backups, Level 100 (Phase C, rules version 2), new badges and specialties, team quests, cosmetic shop, projector redesign, auto-update, code signing.

---

## 17. Decision register

| # | Decision | Status |
|---|---|---|
| D1 | Progression scope teacher → year → pupil; subjects add up to one level; per-subject XP for reports | **Approved**: database = teacher; `year_id` on ledger, achievements and progression |
| D2 | One teacher profile per Windows account, no in-app sign-in | **Approved** |
| D3 | Enrollment per class (grade + optional section), never per subject | **Approved**, interpreted with D5 (see contradictions) |
| D4 | Preserve historical ledger values; no recalculation; staged migration with review | **Approved** |
| D5 | Custom, optional section names; legacy labels preserved and surfaced | **Approved** |
| D6 | Archive assessments with results; delete only empty drafts; idempotent and audited | **Approved** |
| D7 | Versioned CSV plus a two-column format, with preview and duplicate checks | **Approved** |
| D8 | Browser demo frozen; desktop fresh install empty | **Approved** |
| D9 | 14 daily automatic backups | **Approved** (monthly tier removed) |
| D10 | Completed years read-only until explicitly reopened | **Approved** |

### Remaining recommendations (none block implementation)
1. **At most one unnamed section per grade.** Otherwise two blank sections of the same grade couldn't be told apart.
2. **Migration default for demo-derived databases is "Start fresh"**, with "Migrate" available.
3. **`rules_version` per academic year**, so a future engine change can't alter historical rewards.
4. **Projector scope is one class in one year.**
5. **Migration year name** is proposed from assessment dates (June–May year), and the teacher confirms it.

### Contradictions found and resolved
1. **D3 "grade-level enrollment" vs D5 sections.** Enrollment is at the **class** level (grade plus optional section). It's still never per subject, which keeps the intent of D3.
2. **Revision 3's hierarchy (Year → Grade → Subject) vs Year → Grade → Section → Subject.** Subjects now belong to the section, which is a grade's single unnamed section for most teachers.
3. **"Per teacher" progression vs one profile per database.** The teacher dimension is the database itself. `academic_years.teacher_id` ties every year to the single profile, so no extra column on the ledger is needed.
4. **Revision 3's migration put "Sunflower Guild" in the report or the grade name vs D5.** It's now preserved in `migration_records` and offered as a section name, never forced.
5. **Revision 3's in-place migration with no teacher review vs the confirmation requirement.** Migration is staged in a separate file with a review screen; the original is never modified.
6. **Revision 3 "Check data" recalculating rewards vs D4.** Migrated rows are compared only with their recorded totals. Only engine-created rows are recalculated, and only to report differences.
7. **Revision 3 monthly backups vs D9.** Removed.
8. **0.1.x always seeding demo data vs D8.** Seeding and demo controls are removed from the desktop. Upgrades detect the demo class and default to a fresh start.
9. **The Phase A drift test (demo = app engine) vs D8.** Replaced with pinned demo-file hashes, and the desktop engine evolves separately.
10. **The 13 pending `test.todo` entries** describe the obsolete revision 1–2 design (sections and assignments, teachers). They're rewritten in M7, and replaced earlier where a milestone covers them.

### Risks and limitations that remain
No encryption; shared Windows accounts share a workspace; local automatic backups don't protect against losing the computer; the migration year and grade are proposed and must be confirmed; the size of the M1 refactor; the intermittent focus defect.

---

**This plan has been revised. No code has been implemented.** Revision 3 (`docs/phase-b-plan.md`) was left unchanged; this revision is saved as `docs/phase-b-plan-r4.md`.
