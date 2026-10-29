# Classroom Quest — Windows desktop app

A teacher-operated, RPG-style progress tracker for elementary classes, as an installable Windows app with a **local SQLite database**. It is installed per user, needs no admin rights, and runs fully offline. Nothing is sent to the internet.

**Current version: 0.2.0-alpha.3 (Phase B, milestone M3)**
- **What's new in M3:**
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
  - Year completion and carry-over (M4).
  - CSV pupil lists (M5).

See `../docs/phase-b-plan-final.md`.

## For teachers: install

1. Run `Classroom Quest Setup 0.2.0-alpha.3.exe`. It installs in a few seconds, with no questions asked.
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

## Verified (0.2.0-alpha.3)

- **Unit tests:** 91 pass, 0 fail. 6 more are pending (`test.todo`), listing the acceptance criteria for later milestones.
- **Browser demo tests:** 10/10. The demo files are pinned and unchanged.
- **Journey tests:** 10/10 on the real app, the real demo and the packaged build:
  - fresh install (empty workspace, setup through the form, keyboard entry, validation, paste, absent and excused, re-save without duplicates, correction, restart persistence)
  - 0.1 upgrade via the review screen (legacy label offered, XP preserved, make-up)
  - "Start fresh"
  - M2: unnamed single section, naming on adding a second, move with no reward rows, duplicate-name check, a second independent year, switching back, renaming
  - M3: rename, archive with inline confirmation (results still visible), restore, delete a draft, per-subject XP adding up to the one total, projector payload without score fields and refusing other requests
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

- **Years can be created but not yet completed or carried over** (M4); a new year starts empty and its classes are set up on the Classes & Pupils screen.
- **No CSV pupil lists yet** (M5); pupils are added by typing or pasting one name per line.
- **Unsigned installer, no auto-update.**
- **Not encrypted** (see Security).
- **Uninstalling keeps data** in AppData, to protect against accidental loss.
