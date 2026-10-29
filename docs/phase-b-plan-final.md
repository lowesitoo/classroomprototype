# Phase B implementation plan: final

**Status: implemented in 0.2.0** (milestones M1–M7; see `docs/release-0.2.0.md`). Level 100 and the other deferred items remain out of scope.

**Original status:** final plan, **all decisions approved (D1–D11)**, ready for a separate implementation phase. **Nothing in it was implemented at the time.** No application code, schema file, package, dependency, database or browser-demo file was changed to write it.
**Based on:** Revision 4 (`docs/phase-b-plan-r4.md`), which is kept unchanged. The earlier revision 3 (`docs/phase-b-plan.md`) is also kept. The changes from revision 4 are listed in §12.
**Repository baseline:** `main` @ `e917683` (v0.1.1, schema format 1).

**Labels:**
- **[EXISTS]** confirmed in the repository
- **[PARTIAL]** partly implemented
- **[PROPOSED]** to be implemented
- **[Dn]** approved decision (§11)

---

## 1. Scope and architecture

**What Phase B delivers:** the desktop app becomes a real, local-only classroom workspace.
- One teacher per Windows account, with **Teacher Database → Academic Year → Grade → optional Section/Class → Subjects → Assessments**.
- Year-scoped progression and a trusted data layer.
- Reviewed migration, CSV pupil lists, hardened backups, and an empty first start.
- **Out of scope:** the browser demo, encryption, sync, Level 100, new badges, team quests, and the shop.

**Architecture:**
- **Electron + local SQLite**, one database file per Windows account at `%APPDATA%\Classroom Quest\classroom-quest.db` [EXISTS]. It works fully offline, with no internet requirement, cloud service or recurring cost [D-base].
- **The main process is the only part of the app that changes data or calculates rewards.**
  - The renderer (the screens) sends *requests*, e.g. "save these scores for this assessment".
  - The main process validates them, writes them in one transaction, and runs the existing reward engine itself.
  - **The renderer can't submit XP, gold, levels, badges or ledger rows** [D-base].
- **The reward engine** [EXISTS] is kept, with its stable reward keys and difference-only posting. It gains a year view, an ID generator and a rules version [PROPOSED].
- **Progression scope = teacher database → academic year → pupil** [D1]. All subjects add up to one level per pupil per year, with per-subject XP for reports.

---

## 2. Repository findings (kept from revision 4, plus this review)

| Area | Finding |
|---|---|
| Desktop app | [EXISTS] Electron 45 + `node:sqlite`. Runtime dependencies: the two bundled font packages only. |
| Schema (format 1) | [EXISTS] `meta`, `students`, `assessments`, `results`, `ledger` (append-only, protected by triggers), `achievements`, `batches`, `kv`. The migration runner exists (backup hook, transaction per migration, rollback, refuses newer formats); there are no migrations yet. |
| Structure | [EXISTS] One implicit class. `kv.classInfo = { name: "Grade 4 · Sunflower Guild", teacher: "Ms. Rivera", term: "Quarter 2" }`. Subject and category are free text. No year, grade, section or teacher records. |
| First start | [EXISTS] **0.1.x always seeds the fictional demo class** (`app.js:63`). `src/index.html` loads `js/data.js`, which contains the demo seed. **0.1.x can't create pupils**, so every existing desktop database holds only the 16 demo pupils, plus any scores the teacher entered. |
| Unsaved work in format 1 | [EXISTS] Score-entry drafts are stored in `kv.drafts`. Two demo assessments exist as not-yet-final (`pending: true`). |
| Sync, encryption, admin | **None in the code.** They existed only in planning documents. |
| Rewards | [EXISTS] `engine.reconcile()` runs **in the renderer**. The main process checks only the shape of the ledger rows. IDs are numbered by save count (`b15-3`). |
| Backups | [EXISTS] 14 daily backups, manual export, validated restore with a safety copy, atomic swap and rollback, startup recovery, last export time, 7-day reminder. [PARTIAL] Automatic-backup failures go only to an internal log; there's no "older than current data" check. |
| Projector | [EXISTS] Separate window, no raw scores, and the support list stays on the teacher dashboard. |
| Browser demo | [EXISTS] Repo root, using `localStorage`. Its `js/engine.js`, `js/data.js` and `js/art.js` are currently kept identical to `app/src/js` by a drift test. |
| Tests (run 30 Oct 2026; not re-run for this document) | **Unit:** 45 pass, 0 fail, 13 `test.todo` (describing an obsolete design). **Browser demo:** 10/10. **Journeys:** 5/6. |
| **Known issue (QA item)** | **Intermittent** (2 of about 13 runs): after **A** marks a pupil absent, keyboard focus sometimes lands on an input outside the grid instead of the next pupil. Diagnostics are captured; the root cause isn't yet known. |

---

## 3. Academic structure [D1, D3, D5]

```
Teacher database (1 profile)
 └─ Academic Year  (active | completed)
     └─ Grade      e.g. "Grade 4"
         └─ Class  = one section of that grade; name optional, e.g. "Archimedes" or blank
             ├─ Roster: enrollments (one per pupil per year)
             └─ Subjects  e.g. "Math 4", "English 4"
                 └─ Assessments ─ Results (only for pupils on this class's roster)
```

- **A section/class is an enrollment group, not a label.** Each class has its own roster and its own subjects and assessments.
- **Grade with no sections:** the grade has exactly **one class with a blank name**.
  - The interface presents it as "Grade 4" and skips the section step, so teachers enroll pupils "in Grade 4".
  - In the database, the pupil is enrolled in that grade's single class.
- **Grade with sections** (e.g. Section A and Section B, or Archimedes and Galileo): pupils enroll in **one** of them.
- **Section naming rule:**
  - **A blank name is allowed only while a grade has a single class.** That follows "a section name may be blank when a grade has only one class".
  - Adding a second class to a grade asks the teacher to name the first one before continuing.
  - Names are free text and are never assigned automatically.
  - Renaming changes only the name, never IDs or records.
  - (This rule replaces revision 4's "at most one unnamed section".)
- **Enrollment is per class, never per subject.** All subjects of the class apply to every pupil on its roster.
- **One enrollment per pupil per academic year** in this teacher's database.
- **No cross-teacher sharing:** another teacher's classes live in their own database.

---

## 4. Schema (format 2) and isolation [PROPOSED]

| Table | Columns | Constraints |
|---|---|---|
| `teacher_profile` | id, display_name, school_name (optional, display only), created_at | exactly one row (`CHECK (id = 1)`) [D2] |
| `academic_years` | id, teacher_id → teacher_profile, name, starts_on, ends_on, status (`active` / `completed`), rules_version, created_at | `UNIQUE(name)` |
| `grades` | id, year_id, name, sort, archived_at | `UNIQUE(year_id, name)` |
| `classes` (sections) | id, grade_id, name (NULL = blank), sort, archived_at | `UNIQUE(grade_id, name)`. The data layer enforces the blank-name rule (§3); a trigger rejects a blank name while the grade has another class. |
| `subjects` | id, class_id, name, sort, archived_at | `UNIQUE(class_id, name)` |
| `pupils` | id (UUIDv7), first_name, last_name, display_name, character fields, created_at, archived_at | **Identity only.** No LRN, no academic data. |
| `enrollments` | id, year_id, class_id, pupil_id, created_at, ended_at | `UNIQUE(year_id, pupil_id)`. Trigger: the class must belong to `year_id`. A mid-year class move updates `class_id` and writes an audit record with the old and new class (D11). |
| `assessments` | id, subject_id, title, category, kind (`score` / `activity`), max, date, status (`draft` / `final` / `archived`), created_at | Year, grade and class come **only** through the subject |
| `results` | assessment_id, pupil_id, status, score, updated_at | `PRIMARY KEY(assessment_id, pupil_id)`. Eligibility (§7.2, D11) is checked in the data layer and backed by an insert trigger. |
| `result_events` | id, request_id, assessment_id, pupil_id, old → new, at | Append-only |
| `ledger` | id, year_id NOT NULL, subject_id (NULL for non-subject rows), key, kind, pupil_id, assessment_id, xp, gold, label, detail, request_id, origin (`engine` / `migrated`), at, seq | Append-only (UPDATE/DELETE triggers). Insert trigger: a subject, if present, must belong to `year_id`. Index `(year_id, pupil_id)`. |
| `achievements` | year_id, pupil_id, badge_id, at, origin | `PRIMARY KEY(year_id, pupil_id, badge_id)` |
| `progression` | year_id, pupil_id, peak_level | |
| `save_reports` | id, year_id, request_id, data | |
| `requests` | id (UUID from the renderer), kind, at, result_json | Makes every request idempotent (safe to repeat) |
| `year_events` | id, year_id, action (`complete` / `reopen`), reason, summary_json, at | Append-only |
| `audit_events` | id, action, year_id (nullable), details_json, at | Append-only (§9.4) |
| `migration_records` | id, legacy_table, legacy_value, mapped_to, status (`mapped` / `needs_review` / `kept_unmapped`), note | |
| `meta`, `kv` | display settings, drafts, backup status | Drafts are keyed by assessment ID |

**Isolation rules:**
- **Teacher:** one profile per database. A second teacher means a second Windows account and a separate file. Nothing in one database can affect another.
- **Year:** progression, badges and ledger totals are always queried by `year_id`.
  - The year is derived through subject → class → grade → year, so it can't disagree with itself.
  - Ledger and achievement rows store `year_id`, and a trigger checks it against the subject.
- **Comparisons stay inside one year:** improvement and personal-best checks group by (pupil, subject, category), and subjects belong to one year's class.

---

## 5. Migration and first start [D4, D8]

### 5.1 Two scenarios

| | **A. Fresh install** (no database) | **B. Existing format 1 database** |
|---|---|---|
| Start | Welcome: *Set up a new workspace* · *Restore from a backup* | **Migration Review** (§5.3). Old data isn't opened as live data until the teacher decides. |
| Data | **Empty.** No pupils, assessments, results, rewards, badges or progression | The teacher's records migrated, **or** a fresh workspace with the old file preserved as a backup |
| Setup | profile → academic year → grades → classes (name optional, §3) → subjects (name *suggestions* as chips, not records) → pupils (paste, CSV, or later) | — |
| Browser-demo data | never imported | never imported |

**Removed from the desktop app:**
- The seeding call (`app.js:63`) and the `js/data.js` script tag in `src/index.html`.
- "Fill demo scores", "Run the demo save" and "Reset to demo class".

The demo seed moves to `app/tests/fixtures/` for tests only. **The packaged app must not contain it** (tested, §8).

### 5.2 Staged, non-destructive migration
1. **Copy** the original file to `backups\before-migration-v1-<time>.cqbackup`. It's never pruned automatically.
2. **Build** format 2 in a separate file, `classroom-quest.migrating.db`, reading the original read-only. **The original is never modified.**
3. **Infer** the mappings (§5.3) and the report.
4. **Show the Migration Review screen.** The teacher corrects the mappings, then chooses:
   - **Migrate**
   - **Start fresh instead** (the old data stays in the backup)
   - **Not now** (quit, nothing changed)
5. **Apply** the corrections in one transaction, then **verify** (§5.4).
   - If everything passes: swap the files atomically. The original is kept as `classroom-quest.v1-original.db` until the teacher deletes it.
   - **Start fresh:** the original is moved aside in the same way and an empty workspace is created.
6. **Any failure:** delete the staged file, leave the original untouched, and offer *Try again*, *Start fresh* or *Quit*.
7. **Rollback after migrating:** reinstall 0.1.1 and restore `before-migration-v1-*.cqbackup`. 0.1.1 refuses format 2 files; that behaviour is already tested.

### 5.3 Mappings (all editable on the review screen)

| Legacy source | Proposed | Status |
|---|---|---|
| `classInfo.teacher` | profile display name | mapped |
| (no year stored) | "AY 2026–2027", inferred from the assessment dates (Sept–Oct 2026) assuming a June–May school year | **needs review** |
| `classInfo.name` "Grade 4 · Sunflower Guild" | grade "Grade 4" (the text before " · "); **class name blank**. The full label is kept in `migration_records`, with a one-click *"Use 'Sunflower Guild' as the section name"*. | **needs review**; never inferred silently |
| `classInfo.term` "Quarter 2" | no field | `kept_unmapped` (recorded) |
| `assessments.subject` | subjects of that class. Only names identical after trimming and ignoring case are merged; look-alikes are flagged. | mapped / needs review |
| `assessments` status | finalized → `final`; **`pending` → `draft`** | mapped |
| `assessments.category` | kept as text | mapped |
| `students` | `pupils` with the same IDs, enrolled in the class for the year | mapped |
| `ledger` rows (all) | **Copied with original XP, gold, key, kind, label, detail, time and order (`seq`).** Adds `year_id`, `subject_id` (from its assessment; NULL for the 16 "Imported progress" carry-over rows and the badge-XP rows) and `origin = migrated`. | mapped. Rows with no subject are shown as *"historical XP not tied to a subject"*. |
| `achievements`, `kv.peak`, `batches` | the migrated year (`origin = migrated`), `progression`, `save_reports` | mapped |
| **`kv.drafts`** | **migrated as drafts** for their assessments, so unsaved score entries aren't lost | mapped (changed from revision 4) |
| `kv.demoScores` | demo-only sample values: not migrated | `kept_unmapped` (recorded) |

**One context for all format 1 data.** Every format 1 record belongs to one class, so each one can be given the migrated year and nothing is left without one. If the teacher says the data spans two school years, the screen explains that 0.1.x data can't be split reliably; it migrates as one year, and this is recorded.

**Demo class detection.** The screen recognises the demo class from the demo pupil IDs and names and the `demoScores` marker, and says: *"This data is the Classroom Quest sample class (fictional pupils)."* Both choices are offered. *Start fresh* is the recommended default.

### 5.4 Verification (any failure blocks the swap)
- **Row counts:** pupils, enrollments, assessments, results, ledger, achievements and drafts match the source.
- **Ledger:** every row's original values equal the source row.
- **XP and gold per pupil:** identical before and after.
- **Peak levels:** `peak_level` is at least the level implied by total XP (v1 level table). Inconsistencies are flagged, not changed.
- **Relationships:** every result's pupil is enrolled in that class; every assessment has a subject; ledger year matches subject.
- **Integrity check:** passes.
- **The migration summary is stored** in `audit_events` and can be viewed later. It covers counts, totals, mapped and unmapped items, and the teacher's choices.

**Historical accuracy afterwards:**
- Migrated rows are never recalculated.
- If the teacher corrects a migrated assessment later, only the difference for the edited reward keys is posted, using that year's `rules_version` (1, today's rules) [D4].

---

## 6. Trusted main-process API and reward integrity [PROPOSED]

### 6.1 API
All calls are served only to the app's own page [EXISTS, from Phase A].
- **Read calls** (no writes): `getWorkspace`, `listYears`, `getYearView`, `getClassRoster`, `getAssessment`, `getProgression` (teacher view), `getDisplayData` (projector), `getBackupStatus`, `getAuditHistory`, `previewImport`, `previewRestore`, `previewMigration`.
- **Change calls** (validated, transactional, each with a `requestId` so repeats are harmless):
  - `setupWorkspace`, `updateProfile`
  - `createYear` (including structure copy and carry-over), `completeYear`, `reopenYear`
  - `saveGrade`, `saveClass`, `saveSubject` (create, rename, archive)
  - `savePupil`, `archivePupil`, `enrollPupils`
  - `createAssessment`, `updateAssessment` (title, date, category, max), `saveResults`, `archiveAssessment`, `restoreAssessment`, `deleteDraftAssessment`
  - `saveDraft`, `saveDisplaySettings`
  - `importPupils(previewId)`, `exportPupils`, `backupNow`, `restoreBackup(previewId)`, `finalizeMigration(choices)`, `checkData`
- **No call accepts XP, gold, levels, badges, ledger rows or progression.** Rewards are only ever *outputs*.
- **File paths never come from the renderer.**
  - The main process opens the Save/Open dialogs itself.
  - Previews return an ID, and the commit call refers only to that ID.
  - Daily backups are chosen by name from the main process's own list (the existing name-only check).
- **The projector has its own read call.** `getDisplayData` returns level, XP, gold, badges and names only. **Raw scores never leave the main process to the projector window.**
- **Removed:** the generic `state:save` and `state:patch` channels [EXISTS → removed].

### 6.2 `saveResults`, one transaction
1. **Check:**
   - `requestId` is new; if not, return the stored result.
   - The year is active.
   - The assessment isn't archived.
   - Every pupil is eligible (§7.2).
   - Each score is between 0 and the maximum.
   - Each status is valid.
2. **Store:** upsert the results and append `result_events`.
3. **Reward:** build the **year view** and run `engine.reconcile` **for that year only**, limited to the affected pupils, with the year's `rules_version`.
4. **Record:** append ledger rows (`year_id`, `subject_id`, `request_id`, `origin = engine`, UUIDv7 IDs), achievements, `progression` and the save report.
5. **Record and commit:** insert the request into `requests`, then commit. A crash leaves all or nothing.

`updateAssessment` changing `max` or `category` reruns step 3 for that assessment's pupils, in the same transaction. Only the differences are posted.

### 6.3 Assessment lifecycle [D6]

| Action | Allowed when | Reward effect | Repeated |
|---|---|---|---|
| Create | year active | none | — |
| Save / correct results | year active, not archived | awards, then difference-only adjustments or reversals | same scores → nothing posted; same `requestId` → stored result |
| Archive | has results; year active | reconcile without it → reversal rows (append-only) | already archived → no-op |
| Restore | archived; year active | reconcile with it → awards back to the correct value | already active → no-op |
| Delete | draft **with no results** | none | — |

Archived results stay visible to the teacher, and every action is audited.

### 6.4 Reward rules and the data check
- **`rules_version` per year.** Phase B is version 1, today's rules. A future engine adds a new version for **new** years only, so historical years never change because the engine changed.
- **The engine keeps its pure functions and keys.** It takes an ID generator, so the Phase A equivalence fixtures still compare exactly.
- **Check data** (after migration and restore, and on demand):
  - database integrity check, relationship checks, ledger sums per (year, pupil)
  - `origin = engine` rows recalculated and compared, report only
  - `origin = migrated` rows compared with the recorded migration totals
  - **Never corrects anything automatically.**

---

## 7. Pupils, enrollment and CSV [D3, D7]

### 7.1 Identity vs. enrollment
- **`pupils` (identity):** name, display name and character. Reused across years; archived, never deleted, once they have results.
- **`enrollments`:** one per pupil per year, in one class.
- **Results, ledger rows and badges** always belong to a year.
- **Pupil identity edits** (name, character) are allowed in any year state, including when years are completed. They're audited (§8).

### 7.2 Eligibility for results and mid-year class moves [D11]
- **New results:** a pupil can get a result only if they're **enrolled in that year** and **currently in the assessment's class**. The class grid shows the current roster.
- **Existing results:** correcting a result the pupil already has is allowed while the year is active, even after they've moved to another class or left.
- **Moving class during the year:**
  - Allowed **within the same academic year**, with an audit record (old class, new class, date).
  - Earlier results stay with their original assessments in the old class, and remain viewable and correctable while the year is active.
  - **The year's progression is unaffected:** progression is per year, not per class, so no reward rows are posted because of the move.
  - Moving a pupil into another year isn't a move. That's an enrollment in that year, through the new-year wizard or enrollment.
- **Leaving the class:** sets `ended_at` on the enrollment. Past results, rewards and badges are kept. A pupil whose enrollment has ended gets no new results.
- **Completed years:** moves and leaving are locked like every other enrollment change (§8.1) until the year is reopened.

### 7.3 CSV export and import
**Export:** choose a year and class(es), then save `Pupils <class> <year>.csv`, UTF-8, which opens in Excel.

```
cq_pupil_list_version,pupil_id,first_name,last_name,display_name,character,source_class
1,0192f0c8-…,Ana,Santos,Ana S.,mage,Grade 4 · Archimedes
```

- The first six columns are **identity**. `source_class` is information only and never creates classes or enrollments.
- **No results, XP, gold, badges or progression are included.**
- The screen warns that the file contains pupil names in plain text.

**Accepted inputs:** the versioned file, or a **simple two-column** `first_name,last_name` file, with or without a header.

**Import** (into a class the teacher chooses, or from the new-year wizard):
1. Parse the file and check the format and version.
2. Show a **preview** with a status for every row:
   - **New**
   - **Already here** (same `pupil_id`): re-uses that identity
   - **Possible duplicate** (same first and last name, ignoring case and spaces): the teacher chooses "same pupil" or "new pupil", and it's **never merged automatically**
   - **Already enrolled** this year (skipped, with the class named)
   - **Invalid**, with a plain-language reason, e.g. "Row 7: last name is missing"
3. The teacher reviews and confirms.
4. One transaction creates the new identities and enrollments, plus an audit record.
5. Show a summary.

- **Existing pupils are never overwritten.** Differences in the file are shown in the preview, not applied.
- **Import never creates assessments, results, ledger rows, badges or progression.**

---

## 8. Academic-year locking, reopening and new years [D10]

### 8.1 What "completed" locks

| Locked until reopened | Still allowed |
|---|---|
| Grades, classes, subjects, enrollments of that year | Viewing everything, reports, projector view of that year |
| Assessments: create, edit, archive, restore, delete | Carrying pupils over *from* it into a new year |
| Results, drafts, rewards and badges of that year | Pupil identity edits (pupils belong to all years), audited |
| | Backups, export of pupil lists |

**The data layer enforces this;** it isn't only hidden in the screens.

### 8.2 Complete, reopen and new year
- **Complete:**
  1. List the drafts to finish or discard.
  2. Explain: everything is kept and becomes read-only; other years aren't affected.
  3. Show totals.
  4. **Type the year's name to confirm.**
  5. Write `year_events` and `audit_events` rows.
- **Reopen:**
  - A consequences screen (*"changes will affect AY 2026–2027 only"*), an optional reason, then confirm.
  - Write `year_events` and `audit_events`; earlier events are never deleted.
  - Corrections recalculate only that year, using its own `rules_version`, so a newer year can't change.
- **New year wizard.** **Cancel leaves the database unchanged.**
  1. Name and dates.
  2. Structure: empty, or copy the grades, classes and subjects of a chosen year (names only, editable).
  3. Pupils:
     - **Carry over:** source year, then pupils by class, all ticked; untick anyone leaving. Choose a target class for each source class; a "next grade" shortcut *suggests* targets, and the teacher reviews them.
     - **Or CSV.**
     - **Or start fresh.**
  4. Review: *"Nothing else is copied: no assessments, results, XP, gold, levels or badges."*
  5. Confirm: one transaction, plus an audit record.
  - **Everyone starts at Level 1, 0 XP, 0 gold and no badges.** Earlier badges stay in their own year.
- **Several years can be active at once.** The year switcher and the year-coloured context bar always show which year is open.

### 8.3 Audit
`audit_events` records:
- setup, profile and structure renames
- pupil identity edits
- year create, complete and reopen
- carry-over, CSV import and export
- assessment archive, restore and delete
- edits in a reopened year
- backup failures, restores, recoveries
- the migration summary
- data-check results

Score corrections are recorded in `result_events`. All of it is viewable under Data & Backup → History.

---

## 9. Backup and restore [D9]

| Requirement | Status | Behaviour |
|---|---|---|
| Automatic backups | [EXISTS] daily, **14 kept** | **Stored on the same computer.** They protect against mistakes and file damage, **not** against disk failure, theft or loss of the computer, and the screens say so. |
| Manual / external backup (`.cqbackup`, saved anywhere, including USB) | [EXISTS] | Contains the whole workspace: profile, all years, grades, classes, subjects, pupils, enrollments, assessments, results, ledger, badges, audit and migration records |
| Last successful automatic backup shown | [PARTIAL] | [PROPOSED] Data & Backup and the sidebar |
| External backup status | [PARTIAL] time and path recorded | [PROPOSED] *"Last external backup: 3 Mar, E:\…"*, or *"drive not connected; can't confirm it still exists"*. The app never claims an external copy exists unless the file was confirmed at the last check. |
| Failure warnings | [PARTIAL] internal log only | [PROPOSED] warning on failure; red banner after two failures in a row |
| Out-of-date warnings | [PARTIAL] 7-day reminder | [PROPOSED] no external backup yet; or changes since the last external backup and it's more than 7 days old; or the automatic backup is more than 2 days old during use |
| Validation before restore | [EXISTS] app ID, format, integrity | [PROPOSED] contents preview: the backup's teacher profile name, years, classes, pupils, assessments, newest activity time |
| Older-than-current check | — | [PROPOSED] "Newest activity" = the latest timestamp among ledger, result-event and audit rows. If the current data is newer: *"Restoring will remove changes made after 1 Mar."* An extra confirmation is required. |
| Safety copy before replacing | [EXISTS] | Required. The existing code keeps the last 5 safety copies; that's existing behaviour, not a new retention tier. |
| Atomic restore and rollback | [EXISTS] | Unchanged. If the restored file can't be opened, the previous data is put back. **Check data** runs after restore. |
| No merging | [EXISTS] | Restore replaces the whole workspace. Combining records happens only through the CSV preview. |
| First-start recovery | [EXISTS] unreadable database → latest daily backup, bad file kept | [PROPOSED] plus *Restore from a backup* on the welcome screen |
| Format 1 backup restored into 0.2 | — | [PROPOSED] goes through the Migration Review (§5) |
| Other PC or clean install | [PARTIAL] | [PROPOSED] automated test on a fresh data folder, plus a manual check on a second Windows profile (M7) |

**Not in the MVP:** monthly backups, USB reminders.

**Privacy** (README and Data & Backup):
- **The database, backups and CSV files are not encrypted by the app.** Anyone with access to the Windows account, an administrator account, the disk, or a backup or CSV file can read pupil names and scores.
- Windows file permissions keep other *standard* users out by default; **that is not encryption**.
- Recommended: a Windows password, Device Encryption or BitLocker where available, keeping USB backups secure, deleting old CSV exports.

**Projector** [EXISTS → PROPOSED]:
- One class in one year.
- Shows level, XP, gold and badges only, using `getDisplayData`.
- No raw scores and no stigmatizing labels.

---

## 10. Milestones, acceptance and QA

Each milestone ends with passing tests and a working installer, on its own git branch, and waits for your review.

| # | Scope | Depends on | Acceptance criteria | Tests | Rollback |
|---|---|---|---|---|---|
| **M0** | This plan approved (all decisions D1–D11 approved) | — | Approval | — | — |
| **M1** | Format 2 schema (§4); main-process API (§6) with idempotent requests; engine year view, ID generator, rules version 1; **empty first start** with minimal setup (profile, year, one grade/class, subjects, paste pupils); staged migration + review (§5); Check data; demo seed removed from the desktop; browser demo frozen with a pinned-file test; old save channels removed; **QA: focus-after-absent defect investigated and fixed** | M0 | A fresh install has 0 pupils, assessments and ledger rows. The packaged app contains no demo seed. The format 1 fixture and a 600-pupil synthetic file migrate with identical ledger rows and per-pupil totals, drafts kept. A failure injected at every step leaves the original byte-identical. *Start fresh* keeps the old file. The renderer can't write rewards (all calls refused). Repeated requests have no effect. Phase A equivalence fixtures pass through the API. Demo files are byte-identical. The focus journey passes **20 runs in a row**. | migration, API and integrity, fresh install, packaged contents, demo pinning, journeys | Original file plus pre-migration copy; 0.1.1 installer; branch |
| **M2** | Full setup wizard; profile; create, open, switch and rename years; grades, **classes** (blank-name rule, §3) and subjects; pupils (create, edit, archive, paste); enrollment, **mid-year class move and leaving (D11)**; year switcher and context bar; responsive layout | M1 | The same names in two years are independent. Blank name only while a grade has one class. Adding a second class asks for names. Renaming changes no records. One enrollment per pupil per year. A class move is audited and posts no rewards. The active year is always visible. | hierarchy, class rules, cross-year leakage, navigation journey | code only |
| **M3** | Subject-scoped assessments and grid (keyboard, paste, validation); save stays on the grid with a summary; `updateAssessment`; archive, restore and delete-draft; teacher/year progression with per-subject XP; projector via `getDisplayData` | M2 | Several subjects add up to one level. Duplicates grant nothing. Archive and restore are idempotent with no duplicate rows. The projector payload contains no score fields. Completed years refuse writes. | reward integrity, lifecycle, projector privacy, grid journeys | code only |
| **M4** | Complete, reopen, read-only years (§8.1); new-year wizard with carry-over, CSV or fresh; History view | M3 | A new year starts at L1 / 0 / 0 with no badges. Carry-over copies identities and enrollments only. Cancel changes nothing. Reopening and correcting Year 1 leaves Year 2 byte-identical. Identity edits allowed in completed years and audited. | lifecycle and isolation, carry-over | single transactions + safety copy |
| **M5** | CSV export and import (§7.3) | M2 (wizard integration after M4) | Versioned and two-column files accepted. The preview shows every status. Nothing overwritten. 0 assessments and 0 ledger rows created. | CSV suite | single transaction |
| **M6** | Backup and restore extensions (§9) | M1 (can run alongside M2–M5) | 14 daily kept. Failures and staleness shown. Local vs external distinguished. An older backup needs the extra confirmation. A failed restore leaves working data. A clean-install restore reproduces the full hierarchy with identical counts and totals. | backup suite, clean-install journey | safety copy before every restore |
| **M7** | All suites on the **packaged** app; migration rehearsal on copies of real 0.1.x data folders; security checks (IPC calls, file paths, no network, hardening switches); second Windows profile test (install → setup → scores → USB backup → restore → uninstall keeps data); README; obsolete documents and the 13 `test.todo` entries rewritten → **v0.2.0** | M1–M6 | Everything passes on the packaged build; manual checks recorded | full suite + manual checklist | 0.1.1 installer, pre-migration copies |

### QA test catalogue (to be written; none of these exist yet)

**Teacher isolation**
- Two database files with the same `pupil_id` (via CSV) have independent XP, gold, levels and badges; changes in A leave B byte-identical.
- Two subjects of one teacher and year add up to one total, with a correct per-subject breakdown.
- The shared-account notice is shown on first start.

**Year isolation**
- A new year starts at L1 / 0 / 0 with no badges; nothing carries forward.
- A correction in a reopened old year leaves the newer year byte-identical.
- A completed year refuses every write in §8.1 until reopened; identity edits are still allowed and audited.
- The reopen is logged; corrections use that year's `rules_version`.

**Structure and classes**
- Custom names are kept; a blank name is allowed only with one class; a second class requires names.
- No automatic names; renaming changes no records.
- One enrollment per pupil per year.
- Triggers reject a cross-year enrollment and a result for an ineligible pupil.

**Class moves (D11)**
- After a mid-year move, the pupil appears only on the new class's grid.
- Their earlier results in the old class are still shown and can be corrected while the year is active.
- The move writes an audit record and no ledger rows; the year's XP, gold, level and badges are unchanged.
- A new result for a pupil in a class they've left is refused; a pupil whose enrollment has ended can't get new results.
- Moves are refused in a completed year.

**Migration**
- Ledger rows identical; no engine rows added; per-pupil totals identical; drafts and draft assessments kept.
- The "Sunflower Guild" label is kept and offered, never forced; mappings are editable before finalizing.
- Failure at every step leaves the original byte-identical; summary totals reconcile.
- The demo class is detected; *Start fresh* keeps the old file.
- A format 1 backup restore opens the review.

**Fresh install and demo**
- A new data folder contains 0 records; the welcome and setup flow is shown; no demo controls exist.
- The packaged `app.asar` contains no demo roster.
- The browser demo files match pinned hashes and the demo journey passes.

**Reward integrity and API**
- No API call accepts reward fields; extra fields are refused.
- The same `requestId` replays the stored result; a crash mid-transaction leaves all or nothing.
- Archive and restore are idempotent; `updateAssessment` changing max posts only the differences.
- Check data detects a planted mismatch and changes nothing.
- The renderer can't supply file paths.

**Backup**
- 14 daily kept, older pruned; failures shown.
- An external path that can't be reached is reported as "can't confirm".
- Invalid and truncated files are refused; an older backup needs the extra confirmation.
- A failed restore leaves the original working; restore never merges.
- A clean-install restore reproduces everything.

**CSV**
- Round trip without duplicate identities; the two-column format works.
- Malformed rows are reported in plain language; possible duplicates are never merged automatically.
- Nothing is overwritten; nothing academic is imported.

**Privacy**
- Projector, leaderboard and celebration content contain none of the pupils' actual score values, and no other class or year.

**Packaging**
- The packaged app starts empty, migrates the fixture via review, persists across restarts, backs up and restores, and makes no network requests.

**Known issue**
- The focus-after-absent journey passes 20 consecutive runs before M1 is accepted.

---

## 11. Decision register (approved requirements)

| # | Requirement | Status |
|---|---|---|
| D-base | Offline, local-only Electron + SQLite. No cloud, sync, mandatory internet, LRN, in-app login or school administration. Main process owns all writes and reward calculation. Append-only ledger, transactions, audit. No raw scores or stigmatizing labels on the projector. No encryption in the MVP, clearly disclosed (no SQLCipher, no recovery keys). | Approved |
| D1 | Progression per teacher database → academic year → pupil. All subjects add up to one level; per-subject XP in reports. | Approved |
| D2 | One teacher profile and database per Windows account; a shared account means a shared workspace (documented). | Approved |
| D3 | Enrollment per grade and optional class, never per subject; one enrollment per pupil per year. | Approved |
| D4 | Historical ledger values preserved exactly, never recalculated. Reviewed, staged migration with backup, verification and summary. | Approved |
| D5 | Optional, custom section/class names; a class is an enrollment group with its own roster. Legacy labels preserved and surfaced, never forced. | Approved |
| D6 | Archive assessments that have results; delete only empty drafts. Idempotent, transactional, audited. | Approved |
| D7 | Versioned CSV plus a two-column format, with preview, validation, duplicate detection and review. Nothing overwritten; nothing academic imported. | Approved |
| D8 | Browser demo unchanged. Fresh desktop installs contain no demo data. Existing installs get a reviewed migration or a fresh start with the old database preserved. | Approved |
| D9 | 14 daily automatic backups; local and external clearly distinguished; validated, safety-copied, atomic restore. | Approved |
| D10 | Completed years read-only until explicitly reopened; reopening logged; no effect on other years. | Approved |
| D11 | Mid-year class move allowed within the same year, with an audit record. Earlier results stay with their original assessments and remain correctable while the year is active. Progression is unaffected. Leaving sets `ended_at` and keeps past records. | Approved (was U1) |

---

## 12. Changes from revision 4, risks and open decisions

### Substantive changes made in this final version
1. **Structure renamed and clarified:** `sections` → `classes`. A class is an enrollment group with its own roster and subjects. "No sections" means one class with a blank name, and the interface skips that step.
2. **Blank section name allowed only while a grade has one class** (from your wording). This replaces revision 4's "at most one unnamed section".
3. **Drafts are now migrated.** Revision 4 discarded `kv.drafts`, which would have lost unsaved teacher work. `pending` assessments → `draft`. Ledger order (`seq`) is explicitly preserved.
4. **"Start fresh" during migration also preserves the original file,** not only the backup copy.
5. **Complete API listed**, adding the read calls, `saveDraft`, `saveDisplaySettings` and `updateAssessment`.
   - **File paths never come from the renderer;** previews return an ID, and commits refer to it.
   - **The projector gets its own read call,** which contains no score fields.
6. **Completed-year locking spelled out** (§8.1). Pupil identity edits are allowed and audited, because pupils span years.
7. **Restore preview** shows the backup's teacher profile. "Newest activity", used by the older-than-current check, is defined.
8. **Acceptance criteria added:**
   - the packaged app contains no demo seed (`data.js` removed from the desktop page)
   - no API call accepts reward fields
   - the focus defect must pass 20 consecutive runs
9. **Eligibility rule** for results moved to the data layer, with a trigger backstop.
10. **Mid-year class moves and leaving** are now an approved rule (D11, previously open decision U1). It's built into the eligibility rule (§7.2), the M2 scope and the tests.

### Unresolved decisions
None. All decisions are approved (D1–D11).

### Recommendations kept from revision 4 (non-blocking)
- **Migration default:** *Start fresh* for demo-derived databases.
- **Reward rules version per year.**
- **Year name proposed from dates,** using the June–May assumption.

### Remaining risks and limitations
- **No encryption:** the database, backups and CSV files are readable by anyone with access to them.
- **Shared Windows account = shared workspace.**
- **Automatic backups don't survive losing the computer;** only external backups do.
- **Migrated year and grade names are proposals** that need the teacher's confirmation.
- **The M1 data-layer refactor is the largest change.**
- **The intermittent focus defect is unresolved**, and is now an M1 acceptance gate.
- **The same pupil in two teachers' databases** is two records unless the same CSV is used, by design.

**Deferred:** encryption, in-app sign-in, multiple profiles per database, teacher status, transferring individual academic records, monthly backups, Level 100 (Phase C, rules version 2), new badges and specialties, team quests, cosmetic shop, projector redesign, auto-update, code signing.

---

**This plan is final; all decisions D1–D11 are approved. No application code, schema, package, dependency, database or browser-demo file was changed. Revision 4 was not modified.**
