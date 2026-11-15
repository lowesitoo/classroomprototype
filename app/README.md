# Classroom Quest — Windows desktop app

A teacher-operated, RPG-style progress tracker for elementary classes, as an installable Windows app with a **local SQLite database**. It is installed per user, needs no admin rights, and runs fully offline. Nothing is sent to the internet.

**Current version: 0.2.0 (Phase B complete)**. Release notes, verification and the manual checklist: `../docs/release-0.2.0.md`.
- **What's new in 0.2.0 (M7, release checks):**
  - Every suite runs against the **packaged** app, including a full teacher workflow (setup, keyboard scores, CSV, projector, new year, completing a year, restart).
  - **Offline enforced twice:** the page's Content Security Policy and a main-process block refuse every request that isn't one of the app's own files.
  - Hardening fuses verified on the built exe (no run-as-Node, no NODE_OPTIONS, no --inspect, app.asar only, integrity checked).
  - Migration rehearsed on a copy of a real 0.1.x data folder: identical counts and totals, Check data clean, original untouched.
  - Fix: pupils always appear in the order they were entered (pupils added together could swap places between restarts).
- **From M6:**
  - A **red banner on every screen** after two automatic backups fail in a row, with **Back up now** right in the banner. One failure shows a warning on Data & Backup and the dashboard.
  - **Check data runs after every restore**; if it finds problems, a dialog lists them (the previous data stays in a safety copy).
  - Verified: a backup restored on a **clean install** ("Restore from a backup" on the welcome screen) reproduces every year, section, subject, pupil, result and XP total exactly.
- **From M5:**
  - **Export a pupil list** (CSV, UTF-8, opens in Excel) for one section or the whole year: identity columns only, no scores, XP, gold or badges. Allowed in completed years. Names that start with = + - @ are neutralised so they can't run as Excel formulas.
  - **Import a pupil list** into a section (Classes & Pupils) or in the new-year wizard: choose a file or paste the list. Accepted: the versioned file this app exports, or a simple two-column first name / last name file, with or without a header (comma or semicolon).
  - A **preview** shows every row as New, Already here (same pupil ID), Possible duplicate (same name: you choose "same pupil" or "new pupil"; never merged automatically), Already enrolled (skipped) or Invalid (with a plain-language reason). Existing pupils are never changed; differences are only shown. One transaction, audited. Import never creates assessments, results, rewards, badges or progression.
- **From M4:**
  - **Complete an academic year** (Classes & Pupils → Complete…): shows totals, lists unsaved drafts (save or discard them), and asks you to type the year's name. Everything is kept and becomes read-only; score entry shows the grid but can't change it.
  - **Reopen** a completed year, with an optional reason. Corrections recalculate that year only; other years stay byte-identical.
  - **New academic year wizard**: name and dates → copy the grades, sections and subjects of an earlier year (names only, editable, with a "next grade" suggestion) or start empty → carry pupils over (untick anyone leaving, choose each section's destination) or start with no pupils → review → create, in one transaction. Cancel changes nothing. Everyone starts at Level 1, 0 XP, 0 gold and no badges.
  - **History** (Data & Backup → History): year events, carry-over, score saves and other changes, newest first, append-only.
  - The "latest save" shown on the projector is now kept per year.
- **From M3:**
  - Score entry: **Assessment details & actions**: rename any assessment (past reward history keeps its wording); category and date can change only before the first save.
  - **Archive** a saved assessment (its XP and gold are reversed, never deleted), **restore** it (awarded again exactly once), or **delete** a never-saved draft. Archived assessments and their results stay visible to the teacher.
  - **XP by subject** on each hero: all subjects add up to one level for the year.
  - The projector has its **own read model** (`getDisplayData`) with no scores, percentages or reward details, and the main process refuses every other data request from the projector window.
  - Fixes: subject badges now count "Math 4" as Math; the Class Quest counts only the open class's pupils.
- **From M2:**
  - A context bar that always shows the active academic year and class, with switching.
  - A **Classes & Pupils** screen: teacher profile; create and rename years; grades, sections and subjects (add, rename, archive); add pupils (duplicate names held back until confirmed), edit, archive, enroll, move between sections (audited, no reward changes) and mark as left.
- **From M1:**
  - The new data format: Teacher → Academic Year → Grade → optional Section → Subjects.
  - A trusted data layer in the main process.
  - An **empty first start** (no demo data).
  - A reviewed migration for 0.1 data.
- **What comes next:**
  - Phase C (not started): Level 100 (rules version 2) and the other deferred items in the plan.

See `../docs/phase-b-plan-final.md`.

## For teachers: install

**macOS (MacBook Neo / Apple Silicon):** see the separate teacher guide `../docs/macos-teacher-guide.md` (install from the `.dmg`, first-launch security prompt, backups, projector). Mac build and test status: `../docs/macos-compatibility-report.md` and `../docs/macos-test-report.md`. **The macOS build has not yet been run on a Mac.**

**Windows:**

1. Run `Classroom Quest Setup 0.2.0.exe`. It installs in a few seconds, with no questions asked.
2. Windows may show **"Windows protected your PC"** because the installer isn't code-signed yet. Click **More info → Run anyway**.
3. Open **Classroom Quest** from the desktop or Start-menu shortcut.

**First start, new computer.** Classroom Quest opens with an empty workspace and asks for:
- your name and the academic year
- your grade, and a section name if you want one (it can stay blank)
- the subjects you teach that class
- your pupils (optional: they can be added later)

**First start after using 0.1.** Classroom Quest shows **Update your Classroom Quest data** and changes nothing until you choose:
- **Migrate this data:** review the proposed year, grade, section and subjects first.
- **Start fresh instead.**
- **Not now.**

Either way, the old file is kept and backed up. 0.1 always started with a fictional sample class, so *Start fresh* is recommended unless you entered scores you want to keep.

**Shared computers.** The workspace belongs to the Windows account. Everyone using the same Windows account shares it, so each teacher should use their own Windows account.

To uninstall, go to **Settings → Apps → Classroom Quest → Uninstall**. Classroom data and backups are kept unless deleted by hand (see below).

## For developers

```bash
npm install
npm start              # run the app
npm test               # unit tests: data layer, migration, engine, backups, demo freeze
npm run build:dir      # unpacked build in dist/win-unpacked (fast)
npm run test:journeys  # drives the real app + browser demo (run build:dir first for the packaged check)
npm run bench          # performance on a synthetic ~600-pupil school (see ../docs/benchmarks.md)
npm run dist           # build dist/Classroom Quest Setup <version>.exe

# macOS (run on an Apple Silicon Mac; electron-builder can't build Mac apps on Windows)
npm run build:dir:mac  # dist/mac-arm64/Classroom Quest.app, ad-hoc signed (journeys find it automatically)
npm run dist:mac:adhoc # dist/Classroom Quest-<version>-arm64.dmg + .zip, ad-hoc signed (pilot)
npm run dist:mac       # Developer ID signed (needs a certificate); see ../docs/macos-compatibility-report.md §6
```

Requires Node 22.12+. npm 11 blocks dependency install scripts; Electron downloads its runtime on first `npm start`, or you can run `node node_modules/electron/install.js` to fetch it up front.

Useful while developing:

- `CQ_DATA_DIR=<folder> npm start` uses a throwaway data folder instead of the real one. **Tests always use temporary folders and never touch `%APPDATA%\Classroom Quest`.**
- `Ctrl+Shift+I` opens DevTools in unpackaged runs.

### Layout

| Path | Purpose |
|---|---|
| `electron/main.js` | Main process: windows, IPC with an **allow-list of data calls**, dialogs, security defaults, startup recovery |
| `electron/data-manager.js` | Startup states (setup / migration / ready), migration swap, backups, restore, recovery, backup status. Plain Node, fully unit-tested. |
| `electron/preload.js` | The only API the screens can call (`window.cq`) |
| `db/schema-v2.sql` | **Format 2** schema, with triggers enforcing: blank section name only for a single class, enrollments stay in their year, new results only for the current roster, append-only ledger and history |
| `db/workspace.js` | **Trusted data layer.** Idempotent requests, transactions, per-year reward calculation, read models for the screens. No call accepts XP, gold or ledger rows. |
| `db/migrate-v1.js` | 0.1 → 2 migration: preview, staged build from a temporary copy, verification. Original values preserved and never recalculated. |
| `db/store.js`, `db/schema.sql`, `db/migrate.js` | Format 1 (0.1) reader and its migration runner, used to read old data and backups |
| `src/js/engine.js` | Reward rules (rules version 1). It now evolves separately from the frozen browser demo. |
| `src/` (other) | Screens (read-only views; every change goes through the data layer), art, styles |
| `tests/` | Unit tests; `journeys/` holds end-to-end journeys; `fixtures/` holds a v0.1.0 database, the baseline engine output and the demo class (**test-only**) |
| `bench/` | Synthetic school generator and benchmark |

### Technical choices

- **Electron 45** with Node's built-in **`node:sqlite`**: no native modules.
- **One database per Windows account = one teacher workspace.** Progression is per **academic year and pupil**: all subjects add up to one level, with per-subject XP kept on every reward row.
- **The main process owns every write.** The screens send requests (`saveResults`, `createAssessment`, …), each with a `requestId`.
  - Each request runs in one transaction.
  - A repeated `requestId` returns the stored result, so it never applies twice.
  - Rewards are calculated by the engine for one year, limited to the affected pupils.
- **Reward IDs** are random time-ordered IDs (UUIDv7), so they never collide across years.
- **Completed years refuse changes in the data layer.** Year completion and reopening arrive in M4.
- **History never changes:** ledger, achievements, `result_events`, `year_events` and `audit_events` are append-only (database triggers).
- **Browser demo frozen** (repo root). Its files are pinned by hash in `tests/shared-code.test.js`. The desktop app ships **no demo content**; the demo class is a test fixture only.

### Security

- **Renderer:** windows use `contextIsolation`, `sandbox` and no Node integration, with a strict CSP and no network access (`connect-src 'none'`).
- **Navigation:** external navigation, pop-ups and webviews are blocked, and all permission requests are denied.
- **IPC:** handlers answer only the app's own top-level page.
  - Data calls are restricted to an allow-list.
  - File paths for restore and export come only from the main process's dialogs.
- **Electron fuses** (packaged build):
  - RunAsNode, `NODE_OPTIONS` and `--inspect` are off.
  - Embedded asar integrity and app-only-from-asar are on.
- **Test-only dialog seam:** works only in **unpackaged** runs with `CQ_TEST_AUTOMATION=1`.
- **Not encrypted:** anyone with access to this Windows account, an administrator account, the disk, or a backup file can read pupil names and scores. Windows file permissions keep other *standard* users out, but **that is not encryption**. A Windows password and BitLocker or Device Encryption are recommended.

## Where data lives

| What | Location |
|---|---|
| Workspace database (format 2) | `%APPDATA%\Classroom Quest\classroom-quest.db` |
| The 0.1 file after migration or fresh start | `%APPDATA%\Classroom Quest\classroom-quest.v1-original-<time>.db` |
| Automatic and safety backups | `%APPDATA%\Classroom Quest\backups\` |
| **macOS:** all of the above | `~/Library/Application Support/Classroom Quest/` (same names; `backups/` inside). The app bundle in /Applications holds no data. |
| App files | `%LOCALAPPDATA%\Programs\classroom-quest\` |

## Backups

- **Back up now…** saves one `.cqbackup` file with the whole workspace wherever you choose (USB, another drive).
  - The app records where it went.
  - It shows whether the file can still be found ("can't confirm" when the drive isn't connected).
- **Automatic daily backups:** made once a day (at start, hourly while open, on exit, and right after setup or migration). **The last 14 are kept, on this computer.** They protect against mistakes, not against losing the computer, and the app says so. Failures are shown on Data & Backup.
- **Restore:**
  - The backup is validated first, and you see what's inside: teacher, years, classes, pupils, newest activity.
  - **An extra confirmation** is required if it's older than your current data.
  - A safety copy of the current data is made first.
  - Restore always replaces the workspace and never merges.
  - If the restored file can't be opened, the previous data is put back.
- **0.1 backups** can be restored; they then go through the migration review.
- **Startup recovery:** if the database can't be read, the latest daily backup is offered, and the unreadable file is kept.

## Verified (0.2.0)

- **Unit tests:** 109 pass, 0 fail. The pending `test.todo` list is gone: every acceptance criterion is now a real test or a manual check in `docs/release-0.2.0.md`.
- **Browser demo tests:** 10/10. The demo files are pinned and unchanged.
- **Journey tests:** 15/15 on the real app, the real demo and the packaged build:
  - fresh install (empty workspace, setup through the form, keyboard entry, validation, paste, absent and excused, re-save without duplicates, correction, restart persistence)
  - 0.1 upgrade via the review screen (legacy label offered, XP preserved, make-up)
  - "Start fresh"
  - M2: unnamed single section, naming on adding a second, move with no reward rows, duplicate-name check, a second independent year, switching back, renaming
  - M3: rename, archive with inline confirmation (results still visible), restore, delete a draft, per-subject XP adding up to the one total, projector payload without score fields and refusing other requests
  - M4: completing with the typed name and a draft, read-only grid, wizard cancel, copy as the next grade, carry-over with one pupil leaving, fresh start at Level 1, reopen with a reason, History
  - M5: export through the Save dialog, edit in "Excel", import a real file through the file picker with a duplicate decision, a pasted list in the new-year wizard
  - M6: failure banner on every screen after two failures, backup from the banner; clean install → restore from the welcome screen with identical years, sections, pupils and totals
  - M7: the packaged app end to end (setup, keyboard scores, re-save, CSV, projector lock-down, path checks, offline, new year, complete year, restart)
  - projector (no raw scores)
  - backup → change → restore with the older-backup confirmation; invalid file refused
  - renderer security (no Node, allow-listed calls only, navigation blocked)
  - browser demo
  - packaged app starting empty
- **Packaged archive** checked to contain no demo pupils or seed code.
- **Score-entry focus defect** (the Phase A QA item): fixed. See the git log for the 20-run verification.
- **Not covered by automation:** clicking the real Windows Save/Open dialogs (the journeys answer them through the test seam), and restoring on a second Windows profile (an M7 manual check).

## Recovering a previous version

- **Code:**
  - `git checkout v0.1.0-baseline` is the original delivery.
  - `main` is Phase A (0.1.1).
  - Phase B milestones are merged from `phase-b-m1`, `phase-b-m2`, and so on.
- **Installers:** `dist/` isn't in git, so **keep the 0.1.1 installer**.
  - 0.1.1 can't open format 2 data; it refuses with "newer version" and doesn't damage it.
  - To go back after migrating: reinstall 0.1.1 and restore `backups\before-migration-v1-*.cqbackup`.
- **Data:** use **Data & Backup → Back up now** before upgrading, and keep the file.

## Known limitations

- **Unsigned installer, no auto-update.**
- **Not encrypted** (see Security).
- **Uninstalling keeps data** in AppData, to protect against accidental loss.
