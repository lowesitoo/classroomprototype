# Phase B implementation plan (revision 3): local-only classroom edition

**Status: superseded** by `phase-b-plan-final.md` (implemented in 0.2.0). Kept for history.

**Original status:** for review. **Nothing in this plan is implemented.** This revision was a planning review only: no source file, schema, package or database was changed.
**Replaces:** revisions 1 (with sync) and 2 (local-only with accounts and encryption). `docs/data-model-v2.md` (sections, assignments, sync readiness, encryption) is **superseded** by §2 of this plan and will be updated once this plan is approved.

**Labels:**
- **[EXISTS]** confirmed in the repository
- **[PARTIAL]** partly implemented
- **[PROPOSED]** not implemented
- **[DECISION]** needs your approval (§13)

---

## 0. Repository inspection (30 Oct 2026, `main` @ `e917683`, v0.1.1)

| Area | Finding |
|---|---|
| Desktop app | [EXISTS] Electron 45 + Node's built-in `node:sqlite`. Database at `%APPDATA%\Classroom Quest\classroom-quest.db`. Runtime dependencies: only two bundled font packages. |
| Schema (format 1) | [EXISTS] `meta`, `students`, `assessments`, `results`, `ledger`, `achievements`, `batches`, `kv`. The ledger is append-only, enforced by triggers. Migration runner: backup hook, one transaction per migration, rollback, refuses newer formats. No migrations yet. |
| Academic structure | **None.** One implicit class. `kv.classInfo = { name: "Grade 4 · Sunflower Guild", teacher: "Ms. Rivera", term: "Quarter 2" }`. Subject and category are free text on each assessment (demo: Math, English, Science; Quiz, Unit Test, Spelling Test, Quick Check, Homework). No academic year exists anywhere. |
| Sync / cloud / encryption / admin | **None in code.** Searched for SQLCipher, `safeStorage`, outbox, sync state, teachers, assignments and sections: no matches in `app/src`, `app/db` or `app/electron`. These existed only in planning documents, plus a throwaway scratch test outside the repo. **No code needs removing; only the documents change.** |
| Rewards | [EXISTS] `engine.reconcile()` with stable reward keys and diff-only posting: re-saving posts nothing, corrections post adjustments or reversals. Scoped to the pupils a save affects. Proven equal to the v0.1.0 engine by fixture tests. **It runs in the screen code (renderer)**, which sends ledger rows to the main process; the main process validates their shape, not their correctness. Ledger and save-report IDs (`b15-3`) are numbered from the count of saves. |
| Backups | [EXISTS] Daily automatic backup (14 kept), manual export, restore with validation, safety copy, atomic swap and rollback if the file won't open, startup recovery from the latest daily backup, last-export time, 7-day reminder. [PARTIAL] **Automatic-backup failures are only written to the console**, not shown to the teacher. There's no "the backup is older than your current data" warning. |
| Projector | [EXISTS] Separate window; no raw scores (journey test checks for no "%"); "check in with" list shown only on the teacher dashboard. |
| Browser demo | [EXISTS] Repo root: the v1 single-class model in `localStorage`. `js/engine.js`, `js/data.js` and `js/art.js` are copies of `app/src/js`, kept identical by a drift test. |
| Tests (run today) | **Unit:** 45 pass, 0 fail, 13 pending (`test.todo`). **Browser demo:** 10/10. **Journeys:** 5/6 pass. |
| Known defect | **⚠ Intermittent** (2 of ~13 runs): after **A** marks a pupil absent, keyboard focus should move to the next pupil but sometimes lands on an input outside the grid. Captured by the Phase A diagnostics. Not yet determined whether it's a product bug or test timing; investigate in M1. |

---

## 1. Executive summary

- **One local SQLite database per teacher installation**, as today.
  - The **academic year is the top-level container**, and **every record is tied to it through the hierarchy Year → Grade → Subject**.
  - No sync, no server, no cloud, no encryption, no accounts or permission system. Everything works offline.
- **The main process becomes the only place that changes data.**
  - The screens send *intentions*: "save these scores", "create this year", "carry over these pupils".
  - The main process validates them, writes them in one transaction, and calculates rewards itself with the existing engine.
  - The screens can no longer write XP, gold or ledger rows.
- **Pupils are permanent identities.** Enrollment, subjects, assessments, results and progression all belong to one year, and a new year starts fresh. Carry-over reuses identities without copying any academic data.
- **Backup and restore** keep the Phase A design and add three things:
  - backup failures shown to the teacher
  - a "this backup is older than your data" warning
  - a monthly retention tier
- **Pupil lists** move between computers as a CSV file. Whole-classroom transfers use a full backup.
- **Encryption is out of the MVP,** and the limitation is stated plainly (§12).

---

## 2. Academic hierarchy and proposed schema (format 2) [PROPOSED]

### 2.1 Tables

```
academic_years ─< grades ─< subjects ─< assessments ─< results >─ pupils
       │            │                                   │
       │            └─< enrollments >─ pupils            └─ (results only for pupils enrolled in that grade)
       └─ ledger, achievements, progression, year_events   (all carry year_id)
```

| Table | Columns | Key constraints |
|---|---|---|
| `teacher_profile` | single row: id, display_name, created_at | One profile per database (§3) |
| `academic_years` | id, name, starts_on, ends_on, status (`active` / `completed`), created_at | `UNIQUE(name)` |
| `grades` | id, **year_id**, name, sort, archived_at | `UNIQUE(year_id, name)` |
| `subjects` | id, **grade_id**, name (e.g. "Math 4"), sort, archived_at | `UNIQUE(grade_id, name)` |
| `pupils` | id, first_name, last_name, display_name, character fields, created_at, archived_at | Identity only. No LRN. No academic data. |
| `enrollments` | id, **year_id**, grade_id, pupil_id, created_at, ended_at | `UNIQUE(year_id, pupil_id)` (one grade per pupil per year). Trigger: `grade.year_id = year_id`. |
| `assessments` | id, **subject_id**, title, category, kind (`score` / `activity`), max, date, status (`draft` / `final` / `archived`), created_at | Year and grade come only *through* the subject, so they can't disagree |
| `results` | assessment_id, pupil_id, status, score, updated_at | `PRIMARY KEY(assessment_id, pupil_id)`. Trigger: the pupil must be enrolled in the assessment's grade. |
| `result_events` | id, assessment_id, pupil_id, old → new, at | Append-only: history of score corrections |
| `ledger` | id, **year_id NOT NULL**, subject_id (null for non-subject rows), key, kind, pupil_id, assessment_id, xp, gold, label, detail, request_id, at, seq | Append-only (existing triggers). Index `(year_id, pupil_id)`. |
| `achievements` | **year_id**, pupil_id, badge_id, at | `PRIMARY KEY(year_id, pupil_id, badge_id)`, so badges are earned per year |
| `progression` | year_id, pupil_id, peak_level | Replaces `kv.peak` |
| `save_reports` | id, year_id, request_id, data | Replaces `batches` |
| `requests` | id (UUID), kind, at, result_json | Idempotency: a repeated request returns the stored result (§7) |
| `year_events` | id, year_id, action (`complete` / `reopen`), reason, summary_json, at | Append-only |
| `audit_events` | id, action, details, at | Append-only: restores, imports, carry-overs, migrations, assessment archiving |
| `meta`, `kv` | as now (display settings, drafts) | |

**Removed compared with revision 2:**
- multiple teachers and passwords, transferred status
- sections and assignments, the `school` row
- `planned` year status
- encrypted `.cqx` files, recovery keys
- group tables (not needed until team quests)

### 2.2 How the schema prevents cross-year mixing
- **Year is derived, not repeated:** assessment → subject → grade → year. There's no second `year_id` column on assessments that could disagree.
- **Database triggers** reject:
  - a result for a pupil who isn't enrolled in that grade for that year
  - an enrollment whose grade is in another year
- **"Math 4" in two years are two separate subject rows** with different IDs. Nothing is shared between years except the pupil's identity.
- **Improvement and personal-best comparisons** group by (pupil, subject, category). Subjects are per year, so comparisons **can never cross years**, with no extra rule needed.
- **Every reward row and badge stores its `year_id`.** Totals are always queried per year.
- **The data layer refuses to change a completed year** (§5).

---

## 3. Teacher profile and classroom ownership [PROPOSED]

- **[DECISION] One teacher profile per installation, meaning per Windows user account. No in-app sign-in.**
  - Setup asks for the teacher's display name and creates the first academic year.
  - That teacher owns everything in that database.
- **Why this is enough:**
  - App data already lives in the Windows user's own profile folder, and other standard Windows users can't read it by default.
  - Two teachers on one computer each use **their own Windows account** and get completely separate databases. Nobody can accidentally edit another teacher's records, and it needs no extra code.
  - An in-app password **without encryption** would only hide the screens, not protect the file. It would also add forgotten-password recovery work.
- **The active teacher is always shown** (name in the sidebar). Every save report and audit event records it.
- **Not supported** (state it in the README): two teachers sharing **one** Windows account would share one database. If that's common in your schools, a lightweight local sign-in can be added later. It isn't needed for the MVP.
- **Deferred:** transferred status, teacher management, roles.

---

## 4. Pupil identity, enrollment, carry-over and export/import [PROPOSED]

### 4.1 Identity and enrollment
- **A pupil is created once** and keeps the same ID forever. They're enrolled in **one grade per year**.
- **[DECISION] Enrollment is at the grade level:** an enrolled pupil takes all of that grade's subjects. The score grid for "Math 4" lists the pupils enrolled in Grade 4 that year.
  - Simplest option, and it matches how elementary classes work.
  - A per-subject opt-out can be added later if needed.
- **Pupils are archived, never deleted,** once they have any results.

### 4.2 New academic year wizard (three choices)
1. **Name and dates** of the new year, e.g. "AY 2027–2028".
2. **Grades and subjects:**
   - Start empty.
   - Or **copy the structure** from another year (grade and subject names only). The teacher can rename subjects in a list (Grade 4 → Grade 5; "Math 4" → "Math 5").
3. **Pupils:**
   - **A. Carry over:**
     - Pick the source year. Its pupils are listed by grade, all ticked; untick anyone leaving.
     - For each source grade, pick the **target grade**. It defaults to the same name; one click selects "the next grade" for a class moving up.
   - **B. Import a pupil list (CSV):** see §4.3.
   - **C. Start fresh:** add pupils later.
4. **Review screen**, e.g. *"27 pupils will be enrolled in Grade 5. Nothing else is copied: no assessments, results, XP, gold, levels or badges."*
5. **Confirm.** Everything happens in **one transaction**, logged in `audit_events`.
   - **Nothing is created until this step.** Cancelling at any point changes nothing.

**What carry-over copies:** only pupil identities, plus new enrollments in the chosen grade. It **never** copies assessments, results, XP, gold, levels, badges or ledger rows. The previous year keeps all its history.

### 4.3 Pupil-list export and import (CSV) [DECISION: format]
- **Export:** choose a year and grade(s) → `Pupils <grade> <year>.csv`, saved anywhere (USB is fine). It's UTF-8 CSV and opens in Excel.

  ```
  cq_pupil_list_version,pupil_id,first_name,last_name,display_name,character
  1,0192f0c8-…,Ana,Santos,Ana S.,mage
  ```

  **It contains no results and no reward data.** The export screen says it contains pupil names and should be stored carefully.
- **Import** (into a chosen year and grade):
  1. Read the file and check the columns and the version (1).
  2. Show a **preview table** with a status per row:
     - **New**
     - **Already here** (same `pupil_id`), which re-links to the existing pupil instead of creating a new one
     - **Possible duplicate** (same first and last name, ignoring case and spaces). The teacher chooses "same pupil" or "new pupil", and it's **never merged automatically**.
     - **Invalid** (missing name)
  3. Confirm → one transaction → result summary.
- **What import accepts:** a hand-made CSV with just `first_name,last_name`, so the same importer also takes a spreadsheet list. Rows with no `pupil_id` are treated as new or possible duplicates.
- **Pupil-list files never create assessments or rewards.** A test checks this.
- **Full classroom moves** (pupils, results and history) use a **full backup and restore** (§8), not this.
- **Deferred:** partial academic-record transfer (a single pupil's history into another teacher's database).

---

## 5. Academic-year lifecycle and isolation [PROPOSED]

### 5.1 States
- `active` ⇄ `completed`. Teachers can create, open and switch years at any time.
- The **year switcher** is always visible, and each year has its own colour on the context bar.
- **Completed years open read-only** with a banner: *"AY 2026–2027 is completed (read-only). Reopen to make corrections."*

### 5.2 Complete a year
1. **Check** for draft assessments; finish or discard them first.
2. **Explain:** all records stay, and are frozen until reopened. Other years aren't affected.
3. **Summary:** pupils, assessments, XP, gold and badge totals.
4. **Confirm:** type the year's name.
5. A `year_events` row is written, and the year becomes completed.

### 5.3 Reopen
1. **Consequences screen:** *"Corrections will change AY 2026–2027 only. AY 2027–2028 is not affected."*
2. Optional reason, then confirm. A `year_events` row is written; the completion event is never deleted.

### 5.4 Isolation guarantees
- **Every write is scoped to one year.** A correction recalculates rewards only for that year's pupils, using only that year's ledger.
- **Fresh start:** a new year starts at Level 1, 0 XP, 0 gold and no badges, because it has no ledger or achievement rows yet.
- **History stays where it was:** earlier years' badges remain under those years and are never counted as newly earned.
- **Consequential historical changes are logged in `audit_events`:** edits in a reopened year, archived assessments, and restores.

---

## 6. Local storage: one database vs. one file per year

| | **A. One database, year-scoped** (recommended) | B. One file per year |
|---|---|---|
| Carry-over (needs the previous year's pupils) | One transaction | Reads one file, writes another; no shared transaction |
| Pupil identity across years | One `pupils` table | Duplicated per file; identity has to be reconciled |
| Backups | One file = the whole classroom, always consistent | Several files must be backed up and restored *together* |
| Isolation | Foreign keys, triggers and a per-year data layer | Physical |
| Switching years | Instant | Close and reopen databases |
| Migrations | Once | Once per file, with a version mismatch risk |
| Code change from today | Small (same store, same backup) | Large |

**Recommendation: A.** The year is presented to the teacher as one unit, and isolation is enforced by the schema (§2.2) and the data layer (§7). Separate files would make carry-over and backups harder without making the data safer.

---

## 7. Reward calculation and ledger integrity [PROPOSED; engine EXISTS]

- **The data layer runs in the main process.** The screens call `saveResults({ requestId, assessmentId, results })`, `createAssessment(...)`, `archiveAssessment(...)` and so on. **No call accepts XP, gold, levels or ledger rows.**
- **Each save is one transaction:**
  1. **Check:**
     - the year is not completed
     - the assessment belongs to that year
     - every pupil is enrolled in its grade
     - every score is within 0 and the maximum
  2. **Store:** write the results and their `result_events`.
  3. **Reward:** run the **existing** engine for **that year only**, limited to the pupils affected (`scopeFor`, unchanged).
  4. **Record:** append the ledger rows and achievements with `year_id`, `subject_id` and `request_id`, plus the save report.
  5. Commit.
- **Creating, correcting and archiving:**
  - A new assessment with results gives **awards**.
  - Correcting a score posts only the difference, as an **adjustment** or **reversal**.
  - **Archiving** an assessment that has results sets its status to `archived`; the engine then sees no result targets for it and posts **reversals**. Restoring it posts the awards again.
  - Drafts with no results can be truly deleted. Results and ledger rows are never deleted.
- **No duplicates:**
  - (a) **Reward keys** make recalculation idempotent: re-saving the same scores posts nothing. This already exists and is tested.
  - (b) **`requests.id`:** retries, double clicks or a restart mid-save replay the stored result instead of saving again.
  - (c) **One transaction:** a crash leaves either everything or nothing.
- **IDs:**
  - New ledger and report IDs are random time-ordered IDs (UUIDv7), replacing `b15-3`-style numbering.
  - The engine takes an ID generator, so the Phase A equivalence fixtures still compare exactly by plugging in the old numbering.
- **Ledger and audit:**
  - Ledger UPDATE/DELETE stays blocked by triggers.
  - `result_events`, `year_events` and `audit_events` are insert-only.
- **No manual XP or gold**, ever: there's no API for it.
- **Verification** after migration and restore, also available as a "Check data" button:
  - Recalculate every year's expected rewards with the engine and **compare** them with the stored ledger totals per pupil.
  - **Report** mismatches; never fix them automatically.
  - Also run the database's own integrity check, plus row and relationship checks.

---

## 8. Backup, restore, export and import [EXISTS → extended]

| Feature | Status | Plan |
|---|---|---|
| Automatic local backup | [EXISTS] daily, 14 kept | **[PROPOSED]** add 6 monthly backups (the first one each month) |
| Manual backup to any folder or USB (`.cqbackup`) | [EXISTS] | Unchanged. Contains the whole database: every year, grade, subject, pupil, assessment, result, ledger row, badge and audit event. |
| Last successful backup time | [PARTIAL] last *export* shown | **[PROPOSED]** show the last automatic backup *and* the last external backup |
| Warnings | [PARTIAL] 7-day external reminder | **[PROPOSED]** show automatic-backup **failures** (currently console only); a red banner after 2 failures in a row |
| Validate before restore | [EXISTS] app ID, format version, integrity check | **[PROPOSED]** also show what's inside before confirming: years, pupils, assessments, the date of the newest activity |
| Don't silently overwrite newer data | — | **[PROPOSED]** if the current data has newer activity than the backup: *"This backup is older than your current data (last change 3 Mar vs backup 1 Mar). Restoring will remove changes made after 1 Mar."* An extra confirmation is required. |
| Safety copy before replacing | [EXISTS] | Unchanged |
| Restore failure recovery | [EXISTS] previous data put back if the restored file won't open | Unchanged. Plus an integrity check after restore (§7). |
| Move to another computer | [PARTIAL] restore works on any computer | **[PROPOSED]** a "Restore a classroom from backup" choice on first start, so there's no need to set up a demo first |
| Combining records | — | **Restore never merges**; it replaces the whole classroom after a safety copy. Merging records is only through pupil-list import, with a preview. |

**Retention and storage.**
- A typical classroom database (one teacher, about 3 grades, about 120 pupils, a year of results) is estimated at **2–6 MB**. That's extrapolated from the Phase A benchmark: 52.9 MB for 594 pupils × 4,788 assessments.
- 14 daily + 6 monthly + 5 safety copies ≈ 25 copies ≈ **50–150 MB**, which is acceptable on any laptop.
- Old copies are pruned automatically.

---

## 9. Migration plan: format 1 → format 2 [PROPOSED]

**What exists to migrate:** the demo class in each installation.
- 16 pupils, 15 assessments, 221 results, about 300 ledger rows, about 70 achievements, 15 save reports.
- The data in your installed 0.1.0 copy is also demo data.
- The product is unreleased, so **there is one migration and no legacy-compatibility layer**.

| Step | Action | Uncertainty |
|---|---|---|
| 0 | File copy → `backups\before-migration-v1-<time>.cqbackup` (existing runner) | — |
| 1 | Create the format 2 tables | — |
| 2 | **Academic year:** "AY 2026–2027", **inferred from assessment dates** (Sept–Oct 2026, assuming a June–May school year), set `active` | ⚠ No year is stored in v1. The name is a guess shown in the post-migration report; the teacher can rename it. |
| 3 | **Grade:** "Grade 4", from `classInfo.name` before " · " | ⚠ The hierarchy has no sections, so **"Sunflower Guild" has no place**. The proposal keeps it in the report only, or appends it to the grade name. [DECISION] |
| 4 | **Subjects:** one per distinct normalised `assessments.subject` under Grade 4 → "Math", "English", "Science", renamable to "Math 4" etc. Only identical names are merged (none ambiguous in the demo). | — |
| 5 | Pupils from `students` (same IDs); enrollments: all 16 in Grade 4 for the year | — |
| 6 | Assessments get `subject_id`; `pending` → `draft`, finalized → `final`; results copied as they are | — |
| 7 | **Ledger: rebuilt, not edited.** [DECISION] Create `ledger_v2`, copy **every** row with all original columns plus `year_id` (the migrated year) and `subject_id` (from its assessment; NULL for the 16 "Imported progress" carry-over rows and the achievement-XP rows). Check row by row that all original values are equal, then drop the old table. The triggers are recreated on the new table. | ⚠ The "Imported progress" rows are demo scaffolding with no subject. Kept as they are, with no subject, in the migrated year, so totals stay identical. |
| 8 | Achievements → `(year, pupil, badge)`; `kv.peak` → `progression`; `batches` → `save_reports`; `kv.classInfo.teacher` → `teacher_profile` | — |
| 9 | **Verify before commit:** row counts per table; **XP and gold per pupil equal**; ledger rows equal; every result's pupil is enrolled; every assessment has a subject; the database integrity check passes | Any mismatch → roll back the transaction (the file stays format 1) and report |
| 10 | `schema_version = 2`, commit, reopen, run the §7 "Check data" | Failure → restore the step 0 copy automatically |

**No historical reward is recalculated.** Step 10 only *compares*. If a v1 total doesn't match what the engine would calculate now, that's reported as a known difference, not "fixed".

**Rollback:**
- Reinstall 0.1.1 (keep its installer) and restore the step 0 copy.
- 0.1.1 refuses format 2 files ("newer version", already tested), so it can't damage them.

**Obsolete items to remove:**
- No sync, encryption or school-administration *code* exists, so there's nothing to remove from code.
- Remove from the documents: sections, assignments, teacher accounts and status, sync and encryption (`data-model-v2.md` and the 13 pending `test.todo` entries, which will be rewritten to match this plan).
- The `batches` and `kv.peak` structures are replaced.

**Browser demo boundary:**
- The demo stays on the format 1 single-class model.
- **[DECISION]** The demo's copy of `engine.js` would be **frozen** at today's version. The app's engine will get year scoping and the ID generator, and syncing those changes into the demo would change it. The drift test becomes a "the demo copy is unchanged" test.

---

## 10. MVP milestones

Each milestone ends with all tests passing and a working installer, then waits for your review. Each one has its own git branch, so it can be rolled back with git.

### M1. Format 2 database and trusted data layer
- **Covers priorities:** 1 (stable offline startup and storage), 13 (migration and data-integrity verification)
- **Scope:**
  - schema format 2
  - the format 1 → 2 migration with verification
  - the main-process data layer (`saveResults`, `createAssessment` …)
  - rewards moved to the main process
  - per-year engine view, request IDs, UUIDv7 IDs
  - the "Check data" check
  - the current screens kept working inside the migrated year and grade
  - investigation and fix of the intermittent score-entry focus defect
- **Changes:**
  - `db/schema.sql` and the `db/migrate.js` migration
  - `db/store.js`, plus a new `db/data-layer.js`
  - `engine.js`: year view and ID generator, with existing behaviour unchanged
  - `electron/main.js` and `preload.js`: replace the patch and save calls with the intention calls
  - `app.js`: call the data layer
- **Dependencies:** none
- **Acceptance:**
  - The v0.1.0 fixture and a 600-pupil synthetic database migrate with identical per-pupil XP and gold and identical ledger rows.
  - A failure injected at every step leaves the file at format 1.
  - The screens can't write rewards: any attempt is refused.
  - Retrying a request has no second effect.
  - All Phase A journeys pass on format 2.
- **Tests:** migration suite, data-layer suite, idempotency, Phase A equivalence through the new path
- **Rollback:** automatic pre-migration copy plus the 0.1.1 installer; this milestone's git branch

### M2. Teacher setup, academic years, grades, subjects, pupils
- **Covers priorities:** 2, 3, 4, 5
- **Scope:**
  - **First-run setup** (teacher name, first year, grades and subjects, or restore from a backup)
  - **Year switcher** and **context bar** (AY ▸ Grade ▸ Subject), with a colour per year
  - screens to create, rename and archive years, grades and subjects
  - pupil create, edit and archive, and enrollment in a grade
  - paste a list of names
- **Dependencies:** M1
- **Acceptance:**
  - Two years each containing "Grade 4 / Math 4" stay independent.
  - Navigating between years, grades and subjects never shows another year's data.
  - The active teacher and year are always visible.
- **Tests:** hierarchy unit tests, cross-year leakage tests, navigation journey
- **Rollback:** schema unchanged from M1, so this is code only

### M3. Assessments, results, progression and projector in context
- **Covers priorities:** 8, 9, 11
- **Scope:**
  - Subject-scoped assessment list and grid (existing keyboard, paste and validation)
  - Categories chosen from those already used in the subject, or typed new
  - Save stays on the grid, with a summary
  - Archive and restore of assessments
  - Per-year progression and hero views
  - Projector filtered to a year and grade
  - Responsive layout of these screens
- **Dependencies:** M1, M2. The **progression-scope decision** (§13 D1) is needed before this milestone.
- **Acceptance:**
  - Duplicate submissions grant nothing.
  - A correction changes only the difference.
  - Archiving reverses the rewards and restoring re-awards them.
  - The projector and every public view contain no raw scores.
- **Tests:** reward-integrity suite, projector privacy test across all public views, grid journeys
- **Rollback:** code only

### M4. Year lifecycle, carry-over and pupil lists
- **Covers priorities:** 6, 7, 10
- **Scope:**
  - complete and reopen a year, with `year_events`
  - the read-only completed year
  - the new-year wizard (carry over, import, start fresh)
  - CSV export and import with preview and duplicate flags
  - an audit history view
- **Dependencies:** M2 and M3
- **Acceptance:**
  - Carry-over copies only identities and enrollments.
  - A new year starts at L1 / 0 / 0.
  - Reopening Year 1 and correcting it leaves Year 2 **byte-identical**.
  - Importing a pupil list creates no assessments or rewards.
  - Possible duplicates are never auto-merged.
- **Tests:** lifecycle and isolation suite, carry-over tests, CSV tests (valid, malformed, duplicates, re-import)
- **Rollback:** code only; carry-over and import are single transactions, with a safety copy first

### M5. Backup and recovery hardening, full transfer
- **Covers priority:** 12
- **Scope:**
  - monthly backup tier
  - failure warnings and the last-backup display
  - backup contents preview and the "older than your data" warning
  - first-run "Restore a classroom"
  - "Check data" after restore
- **Dependencies:** M1 (the backup code exists already)
- **Acceptance:**
  - Restoring on a clean installation reproduces the full hierarchy, with identical counts and totals.
  - Incomplete or invalid backups are refused with no change.
  - An older backup needs the extra confirmation.
  - A failed restore leaves the previous data working.
- **Tests:** backup suite (extending the Phase A tests), clean-install journey
- **Rollback:** restore always keeps a safety copy

### M6. QA, migration rehearsal and packaging → v0.2.0
- **Covers priorities:** 13, 14
- **Scope:**
  - Full suites run against the **packaged** app.
  - A migration rehearsal on copies of a real 0.1.x data folder.
  - A clean Windows profile test: install → set up → enter scores → back up → restore on a second profile → uninstall keeps the data.
  - README: privacy limitations, the shared-account guidance, rollback steps.
  - Rewrite of the obsolete design documents.
- **Dependencies:** M1–M5
- **Acceptance:** everything green on the packaged build; the documented manual checks completed
- **Rollback:** keep the 0.1.1 installer and the pre-migration copies

**Order rationale:**
- M1 comes first because every other milestone depends on the format 2 data layer.
- Backup work (M5) depends only on M1, so it can run in parallel with M2–M4 if you want it earlier.
- Encryption has been removed, so no milestone waits on it.

---

## 11. Automated test plan

The baseline is the existing 45 unit, 10 demo and 6 journey tests, which are kept; the 13 pending ones are rewritten. All new tests use temporary folders and demo or synthetic data.

| Area | Tests |
|---|---|
| **Hierarchy** | create several years; grades and subjects under the right year; identical names in different years stay independent (separate IDs, separate results and rewards); triggers reject a cross-year enrollment and a result for a non-enrolled pupil; navigation journey across years, grades and subjects shows no foreign data |
| **Pupils** | create and enroll; carry over all or selected pupils; move to a different grade in the new year; same pupil ID afterwards and no duplicates; start fresh; CSV export and re-import gives "already here" with no new identity; malformed CSV (bad header, wrong version, empty names, broken encoding) refused or shown as invalid rows; possible duplicates flagged and never merged automatically; **importing creates 0 assessments and 0 ledger rows** |
| **Progression and history** | a new year starts at L1 / 0 / 0 with no badges; previous-year badges stay and aren't re-earned; correcting an old year leaves the newer year's results, ledger, XP, gold, levels and badges **byte-identical**; complete → reopen → complete keeps all `year_events`; a completed year refuses writes |
| **Reward integrity** | Phase A equivalence fixtures through the new data layer; the same request ID twice → one effect; restart mid-save → all or nothing; correction posts the difference; archiving reverses, restoring re-awards; **the screens can't submit XP, gold or ledger rows**; migration keeps per-pupil totals and ledger rows; pupil-list import and restore never create rewards; "Check data" finds a planted mismatch |
| **Backup and recovery** | automatic and manual backup; monthly tier pruning; failure surfaced in the UI; truncated or invalid files refused; valid restore reproduces the full hierarchy; failed restore keeps the previous data; an older backup needs the extra confirmation; restore on a clean installation (journey on a fresh data folder, and the M6 manual check on a second Windows profile) |
| **Privacy and ownership** | projector, leaderboard and celebrations contain no raw scores (checked against every score value, not just "%"); switching years never shows another year's pupils or progression; the active teacher is shown; a second Windows profile has a separate database |
| **Packaging** | the packaged app initialises a new database, migrates the format 1 fixture, survives restarts, backs up and restores, and makes no network requests (`connect-src 'none'`, checked in the journey) |

---

## 12. Risks, limitations and deferred features

**Limitations (stated in the README and on Data & Backup):**
- **No encryption.** Anyone with access to this Windows account, an administrator account, the disk, or **a backup file or USB stick** can read pupil names and scores. Windows file permissions limit other *standard* users only. They are **not** equivalent to encryption.
  - Recommended: a Windows password, Windows Device Encryption or BitLocker where available, and keeping backup USBs secured.
- **Pupil-list CSV files are plain text.** The export screen warns about this.
- **Two teachers sharing one Windows account would share one database** (§3).
- **One computer per classroom database.** Moving between computers is by backup and restore; there's no sync.

**Risks:**
- **Data loss** if a laptop dies between external backups. Mitigated by daily backups, warnings and the restore journey.
- **Migration guess:** the year name and grade name are inferred (§9 steps 2–3), and the teacher can rename them.
- **Intermittent score-entry focus defect** (§0). Investigated in M1.
- **The main-process data layer is the largest code change** of the phase. Mitigated by the Phase A equivalence fixtures and journeys.

**Deferred (post-MVP):** encryption, in-app sign-in, multiple teachers per database, teacher status, transferring individual academic records between installations, Level 100 (Phase C), new badges and specialties, team quests, cosmetic shop, projector redesign, auto-update, code signing.

---

## 13. Decisions needing your approval

| # | Decision | Recommendation | Trade-off | Blocks |
|---|---|---|---|---|
| D1 | **Progression scope.** Your example says "Level 12 in **Math 4**". Is a pupil's level per **subject** or per **year** (all subjects combined)? | **Per pupil per year, combined across that teacher's subjects** (one hero per pupil, as today), with a per-subject XP breakdown in the teacher view. The ledger stores the subject anyway, so per-subject levels remain possible later. | Per-subject means one hero level per subject: more numbers, and projector and badge changes. | **M3** (not M1) |
| D2 | Teacher model | One profile per installation / Windows account; no in-app sign-in | Shared Windows accounts would share a database | M2 |
| D3 | Enrollment level | Grade-level enrollment (all subjects of the grade) | No per-subject opt-out in the MVP | M2 |
| D4 | Ledger migration | Rebuild the ledger table by copying every row, verified row by row, adding a non-null year | A one-time table copy instead of a nullable "legacy year" rule forever | **M1** |
| D5 | Section label "Sunflower Guild" in the demo | Keep it only in the migration report (grade = "Grade 4") | Or keep it as "Grade 4 · Sunflower Guild" | M1 (minor) |
| D6 | Deleting an assessment with results | Archive it (reversing its rewards); hard-delete only drafts with no results | Teachers can't erase history | M3 |
| D7 | Pupil-list format | CSV with a version column (opens in Excel); also accepts a plain two-column name list | Plain text: privacy warning shown | M4 |
| D8 | Browser demo engine copy | Freeze it at today's version; the drift test becomes a "demo unchanged" test | The demo won't get engine fixes | M1 |
| D9 | Backup retention | 14 daily + 6 monthly + 5 safety copies (~50–150 MB) | More copies use more disk | M5 |
| D10 | Completed years | Read-only until reopened | One extra step for late corrections | M4 |
