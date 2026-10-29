# Classroom Quest: project status (end of Phase A)

> **Historical.** This describes the end of Phase A (0.1.1). For the current state see `docs/release-0.2.0.md`.

**Date:** 30 October 2026
**Version:** desktop app 0.1.1 (built, not yet installed or released)
**Repository state:** local git repo, branch `main`, 4 commits. The original delivery is tagged `v0.1.0-baseline`. No remote has been set up.

## 1. What the product is

**Classroom Quest** (a working name) is a **teacher-operated, RPG-style academic tracking and reward system for elementary pupils**:
- **Teachers** enter assessment results. The app automatically turns them into XP, gold coins, levels, badges and evolving fantasy characters.
- **Pupils** never use the app: no accounts or devices. The teacher shows class progress on a projector.
- **Goal:** motivate learning through three paths:
  - academic excellence
  - personal improvement
  - consistency and participation

  It must never publicly label weak performers or show raw grades on the projector.

## 2. Decisions so far

| Decision | Status |
|---|---|
| Teacher-operated; pupils don't interact | Confirmed |
| Windows desktop app; teachers use their own laptops, so installs are allowed | Confirmed |
| Offline-first: one local SQLite database on one Windows computer; no cloud, accounts, hosted backend or recurring costs | Confirmed for now |
| Multiple teachers = separate profiles on that **one shared computer**; profiles are **not** a security boundary | Confirmed for now |
| Sync between laptops (OneDrive or network folders are explicitly ruled out as "sync") | Deferred; a later phase, only if needed |
| Electron + Node's built-in `node:sqlite`; plain HTML/CSS/JS with no UI framework | Implemented |
| A browser demo stays deployed on Vercel for showing the concept | Implemented |
| Database encryption | Not decided; options documented |
| Level 100 curve, "3-year journey" pace, badge families, specialties, team-quest rules | **Proposed, not yet approved** (details in §6) |

## 3. What exists today

**Browser demo** (repo root; deployed at classroomprototype.vercel.app): the five-screen concept prototype, with all data simulated in browser storage.
1. Teacher Dashboard
2. Quick Score Entry
3. Automatic Rewards
4. Character Progression
5. Classroom Display (projector)

**Windows desktop app** (`app/`):
- **Screens:** the same five screens plus a Data & Backup screen, on a real local SQLite database at `%APPDATA%\Classroom Quest\classroom-quest.db`.
- **Installer:** installs per user with no admin rights, and creates desktop and Start-menu shortcuts. It's unsigned, so Windows SmartScreen shows a warning.
- **Projector:** a separate window that goes full screen automatically on a second display.
- **Backups:** manual export (`.cqbackup` = SQLite file), automatic daily backups (14 kept), restore with a safety copy, and a 7-day backup reminder.
- **Data:** still starts with a **fictional 16-pupil demo class**. There's no real class or pupil setup yet.

**Score entry today:**
- One grid for the class, with keyboard entry (Enter or arrows to move).
- Paste a column of scores from a spreadsheet.
- Statuses: present, absent, excused, make-up pending, make-up done, not assessed.
- Validation, autosaved drafts, and a live XP and gold preview.

**Reward engine** (current rules, prototype defaults):
- **Base XP** = 10 + round(40 × score%), so 10–50 per assessment.
- **Gold bands:** <50% → 1, 50–69% → 2, 70–84% → 3, 85–94% → 4, ≥95% → 5.
- **Bonuses:**
  - +5 XP and +1 gold for improving 10+ points on a comparable assessment (same subject and category).
  - +5 XP for a personal best.
  - +5 XP per completed activity.
- **10 levels** (100 … 3,200 XP), with 5 visual evolution stages and 9 cosmetic unlocks.
- **12 one-time badges.** Badges tied to an event that already pays a bonus give no extra XP.
- **No penalties:** absences never deduct XP.

**Reward integrity (core invariants):**
- Each reward has a stable key: `res:<assessment>:<pupil>:<component>`.
- On every save, the engine computes what each result *should* be worth and posts only the difference.
- Re-saving posts nothing; editing a score posts an adjustment; a result that no longer qualifies gets a visible reversal.
- The ledger is **append-only**, enforced by SQLite triggers.
- Appearance unlocks are never taken away, even if a correction lowers XP.

## 4. What Phase A delivered (just completed and merged)

Phase A was stabilisation only, with no new features.

**Git baseline**
- The repo was initialised and the delivered state committed unchanged and tagged.
- The work was done on a branch and then merged.

**Performance** on a synthetic school of 594 pupils (158k results, 176k ledger rows), median ms:

| | Before | After | Target |
|---|---:|---:|---:|
| Per keystroke (preview + draft autosave) | ≈ 874 | ≈ 10.5 | < 16 ✅ |
| Saving one assessment (reward processing + database write) | ≈ 1,756 | ≈ 25 | < 100 ✅ |
| Loading the whole database (startup, or the other window reloading) | 688 | 722 | unchanged |

- **How:** reward recalculation is limited to the pupils a save affects, totals use an incremental index, and saves write only what changed.
- **Same results:** tests prove the output is identical to the original engine and to a full recalculation.
- **Crash fixed:** rewarding about 100k+ rows in one call used to crash with "Maximum call stack size exceeded".

**Data safety**
- **Migration runner:** backs up the file first, runs each migration in one transaction, rolls back completely on failure, and refuses databases from newer versions. **No migration exists yet; the format is still v1.**
- **Restore:** swaps files in one step and puts the previous data back if the restored file can't be opened.
- **Startup recovery:** an unreadable database is offered a restore from the latest daily backup and kept rather than deleted.
- **Validation:** the store checks every save and refuses malformed data.

**Security**
- The renderer is sandboxed with no Node access, and has a strict content security policy with no network access.
- External navigation, pop-ups and webviews are blocked, and all permission requests are denied.
- Internal calls are answered only for the app's own page.
- Electron's security switches are hardened in the packaged build.
- **Not encrypted.**

**Shared code**
- `app/src/js` is the single source for the engine, demo data and art.
- A script copies them to the browser demo, and a test fails if they drift.

**Tests**
- **Before:** 10 + 16 unit tests.
- **Now:**
  - 45 unit tests pass, plus 13 pending tests recording requirements for later phases.
  - 10 demo tests pass.
  - 6 end-to-end journey tests pass. They drive the real app, the real browser demo and the packaged build through Chromium's debugging protocol, with no new dependencies.
- **Journeys cover:** keyboard entry, validation, paste, absences, re-save, corrections, make-ups, restart persistence, the projector window, backup → change → restore through the UI, invalid backups, and renderer isolation.
- **Flaky test:** one journey failed intermittently once in 11 runs, waiting for keyboard focus. It didn't reproduce in 8 reruns, and diagnostics were added.

**Docs (in `docs/`)**
- `data-model-v2.md`: the future schema, migration plan, Level 100 migration rules, sync readiness and encryption options.
- `benchmarks.md`
- `level-100-curve.md`: the full 100-level table and simulation.

**Not verified**
- Clicking the real Windows Save/Open dialogs. The tests answer them automatically, so the logic behind them is covered but the dialogs themselves aren't.
- The live Vercel demo hasn't been redeployed, so it still runs the old (equivalent) engine.
- The 0.1.1 installer hasn't been installed on a real machine.

## 5. Current data model (format v1) and the planned v2

**v1 tables:**

| Table | Holds |
|---|---|
| `meta` | app id, schema version |
| `students` | pupils |
| `assessments` | subject and category are **free text**; no class or teacher |
| `results` | the current entry per assessment and pupil |
| `ledger` | every XP and gold change; append-only |
| `achievements` | one row per pupil and badge |
| `batches` | save reports (JSON) |
| `kv` | settings and drafts |

Today the whole app is **one class**. There are no academic years, grades, sections, subject list, teachers, assignments, enrollments or groups.

**Planned v2** (documented, not built):
- **New tables:** `academic_years`, `grade_levels`, `sections`, `subjects`, `categories`, `teachers` (role admin or teacher), `assignments` (teacher × section × subject, dated), `enrollments` (pupil × section, dated), and `group_sets`, `groups`, `group_members`.
- **Per-activity snapshot:** `assessment_participants` records team membership for each group activity.
- **New columns:** assessments gain section, subject, category and author teacher.
- **The ledger shape stays unchanged.**

**The v1 → v2 migration:**
1. Runs as a single transaction after an automatic backup.
2. Creates one year, grade and section from the current class.
3. Builds subjects and categories from the existing free text (normalised).
4. Creates one admin teacher with all assignments and enrolls every pupil.
5. Doesn't touch the ledger.
6. Verifies per-pupil XP and gold totals afterwards.

**Supports staffing scenarios such as:**
- One teacher covering a whole grade.
- Teacher A on Math for Grades 2–4 while Teacher B has English for the same pupils, with no duplicated pupil records.
- Mixed subject and grade combinations.
- Mid-year reassignment, with history kept.

## 6. Proposed v2 product design (needs approval)

- **Level 100 curve.**
  - XP to the next level = (60 + 4.5 × (level − 1)) × pace. That's 60 XP per level at Level 1, rising to 460 at Level 99.
  - **"3-year journey"** (the default): Level 100 at 27,795 XP. **"1-year journey":** pace × ⅓, Level 100 at 9,280 XP.
  - **Simulated, 3-year:** a typical pupil reaches about L47 after year 1 and L89 after year 3. A consistent high achiever reaches L100 at about week 116. Lower scorers who are persistent reach about L81, and frequently absent pupils about L76.
  - The curve was fitted so migration **never lowers any existing pupil's level**; the old Level 10 becomes Level 27.
- **Level rewards:**
  - A new rank and evolution step every 10 levels: Apprentice → Adventurer → Pathfinder → Guardian → Hero (L50, the big change) → Champion → Elite → Mythic → Master → Legendary.
  - A "Hero's Choice" cosmetic every 5 levels. This also gives gold a purpose.
- **New XP sources:**
  - participation +5 (tapped by the teacher, max 2 per day)
  - a weekly "all activities done" streak +10
  - team quests
  - badge tiers
- **Badges:** about 30 in 6 families (Academic, Growth, Consistency, Teamwork, Milestones, Teacher Recognition), with Bronze/Silver/Gold/Legendary tiers. Deliberately **no attendance badges**.
- **Specialties:** worked out from recent evidence, for example a pupil's *own* strongest subject at ≥75% average, Rising Star, or Quest Finisher. At most 2 are shown, each with a subject accessory. They're never announced as lost and never show a weakness.
- **Team quests:**
  - One score per team.
  - Each present member gets 10 + 30 × team score % (a bit less than an individual assessment).
  - A teacher-marked standout gets +5.
  - Teams keep no long-term score, so changing teams never costs a pupil anything.
  - Absent members get no reward and no penalty.
- **Projector v2:**
  - Selectable scenes, chosen from a remote panel in the main window.
  - Batched celebrations.
  - An optional leaderboard with several categories, off by default.
  - Text at least 28px.
- **Teacher flow:**
  - A 7-step resumable setup wizard: school/year → grades/sections → subjects → teachers & assignment grid → pupils (paste or CSV) → game settings → summary.
  - A "My classes" home screen.
  - A context bar (Year ▸ Section ▸ Subject ▸ Assessment) with the save status.
  - Saving stays on the grid and shows a summary panel.
- **Navigation:** Home · Scores · Heroes · Team Quests · Projector, plus Settings.

## 7. Known issues and risks

- **No real class setup yet.** The grid shows every pupil as one class, and screen redrawing at 600 pupils hasn't been measured.
- **Slow full reload.** Loading the whole database takes about 0.7 s at 600 pupils. It happens at startup and in the projector window after each non-draft save.
- **No encryption.** The recommendation is SQLCipher with a key protected by Windows, plus password-protected backup export. That needs a native module and its own phase.
- **Distribution.** The installer is unsigned and there's no auto-update.
- **Not real security.** Teacher profiles on a shared computer would limit the screens, not access to the data.
- **Category merge caveat.** Merging "Quiz" and "quiz" during the v2 migration makes new comparisons possible. Past rewards are never recalculated silently; any change appears as a ledger adjustment.

## 8. Recommended next step: Phase B (school structure and setup)

**Proposed scope:**
1. The v2 schema and the v1 → v2 migration, using the existing runner and tests.
2. Management for years, grades, sections, subjects, categories, teachers, assignments and pupils, including paste or CSV import and duplicate checks.
3. The setup wizard, with a "Just me, I teach everything" shortcut.
4. Teacher profiles (optional PIN) with assignment-based screen filtering.
5. The new navigation and context bar.
6. A score grid scoped to one section and subject.
7. Responsive layout.

**Out of scope for Phase B:** Level 100, new badges and specialties, team quests and projector v2. Those stay in Phases C–F.

**Decisions needed before or during Phase B:**
- Approve the Level 100 curve and the default journey length (3-year or 1-year).
- Confirm the suggested default subject list. It currently includes Filipino, which implies a Philippine curriculum: confirm the school context.
- Choose the pupil fields to collect (minimum: first name and last initial).
- Decide whether to sign the installer and plan encryption before a pilot with real pupil data.
- Decide whether Phase B should also redeploy the Vercel demo or leave it as the v1 concept.
