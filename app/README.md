# Classroom Quest — Windows desktop app

The concept prototype (one folder up) as an installable Windows app with a **local SQLite database**. It is installed per user on the teacher's own laptop, needs no admin rights, and runs fully offline. Nothing is sent to the internet.

**Current scope (0.1.1):** the five prototype screens on real local storage, with backup/restore and an installer. Phase A hardened storage, speed, tests and security without changing features. The app still starts with the fictional demo class; real class setup comes in Phase B.

## For teachers: install

1. Run `Classroom Quest Setup 0.1.1.exe`. It installs in a few seconds, with no questions asked.
2. Windows may show **"Windows protected your PC"** because the installer isn't code-signed yet. Click **More info → Run anyway**.
3. Open **Classroom Quest** from the desktop or Start-menu shortcut.

To uninstall, go to **Settings → Apps → Classroom Quest → Uninstall**. Class data and backups are kept unless deleted by hand (see below).

## For developers

```bash
npm install
npm start              # run the app
npm test               # unit tests: engine, storage, migrations, backups, patches, shared code
npm run build:dir      # unpacked build in dist/win-unpacked (fast)
npm run test:journeys  # drives the real app + browser demo (run build:dir first for the packaged check)
npm run bench          # performance on a synthetic ~600-pupil school (see ../docs/benchmarks.md)
npm run sync-demo      # copy shared engine/data/art to the browser demo after editing them
npm run dist           # build dist/Classroom Quest Setup <version>.exe
```

Requires Node 22.12+. npm 11 blocks dependency install scripts; Electron downloads its runtime on first `npm start`, or you can run `node node_modules/electron/install.js` to fetch it up front.

Useful while developing:

- `CQ_DATA_DIR=<folder> npm start` uses a throwaway data folder instead of the real one. **Tests always use temporary folders and never touch `%APPDATA%\Classroom Quest`.**
- `Ctrl+Shift+I` opens DevTools in unpackaged runs.
- `src/index.html` also opens in a plain browser, falling back to `localStorage` (no backup features).

### Layout

| Path | Purpose |
|---|---|
| `electron/main.js` | Main process: windows, IPC (sender-checked), security defaults, startup recovery |
| `electron/backup.js` | Backups, restore, reset and recovery. Plain Node, so it's fully unit-tested. |
| `electron/preload.js` | The only API the screens can call (`window.cq`) |
| `db/schema.sql` | Schema format 1. The ledger is append-only, enforced by triggers. |
| `db/store.js` | State ↔ SQLite: `load`, `save` (full), `savePatch` (incremental), validation, `inspectBackup` |
| `db/migrate.js` | Migration runner: backup first, one transaction each, rollback on failure, refuses newer formats. No migrations yet. |
| `src/js/engine.js` | Reward rules. **Canonical copy**, shared with the browser demo via `npm run sync-demo`. |
| `src/js/persistence.js` | Builds incremental save patches in the renderer |
| `src/` (other) | Screens, demo data, art, styles |
| `tests/` | Unit tests; `journeys/` holds end-to-end journeys; `fixtures/` holds a v0.1.0 database and the baseline engine's output |
| `bench/` | Synthetic school generator and benchmark |
| `build/icon.png` | App icon, rendered from the character art |

### Technical choices

- **Electron 45** with Node's built-in **`node:sqlite`**, so there are no native modules to compile or rebuild.
- **Saving.** Routine saves are **incremental**: one draft, one assessment's results, the new ledger rows.
  - The store validates every payload and rejects malformed data.
  - Full saves are used only to seed or reset the demo class.
  - Ledger and achievement rows are insert-only.
- **Reward recalculation** covers only the pupils a save affects (`Engine.scopeFor`). Tests prove the result is identical to a full recalculation, and to the v0.1.0 engine.
- **Projector window:** a second window that goes full screen automatically on a second display. When one window saves, the other reloads; draft autosaves don't trigger this.
- Fonts (Fredoka, Nunito; OFL) are bundled via `@fontsource`, so the app needs no internet.

### Security

- **Renderer:** windows use `contextIsolation`, `sandbox` and no Node integration, with a strict CSP and no network access (`connect-src 'none'`).
- **Navigation:** external navigation, pop-ups and webviews are blocked, and all permission requests are denied.
- **IPC:** handlers answer only the app's own top-level page.
- **Electron fuses** (packaged build):
  - RunAsNode, `NODE_OPTIONS` and `--inspect` are off.
  - Embedded asar integrity and app-only-from-asar are on.
- **Test-only dialog seam:** journey tests answer native dialogs from a JSON file. It works only in **unpackaged** runs with `CQ_TEST_AUTOMATION=1`.
- **Not encrypted:** the database and backups rely on the Windows account (and BitLocker). Teacher profiles in later phases won't be a security boundary either. See `../docs/data-model-v2.md` §6.

## Where data lives

| What | Location |
|---|---|
| Database | `%APPDATA%\Classroom Quest\classroom-quest.db` |
| Automatic backups | `%APPDATA%\Classroom Quest\backups\` |
| App files | `%LOCALAPPDATA%\Programs\classroom-quest\` |

## Backups

- **Back up now…** saves a single `.cqbackup` file (an SQLite copy made with `VACUUM INTO`) wherever the teacher chooses, e.g. a USB stick or OneDrive folder.
- **Automatic daily backup:** made on start, hourly while the app is open, and on exit, once per day. The last 14 are kept, on the same laptop.
- **Restore** checks that the file really is a Classroom Quest backup and asks for confirmation. It saves a safety copy of the current data first, so a restore can be undone.
- A reminder appears on the dashboard and Data & Backup screen when there has been no file backup for 7 days.

## Verified (Phase A, version 0.1.1)

- **Unit tests:** 45 pass, 0 fail. 13 more are pending (`test.todo`): the requirements recorded for later phases.
- **Browser demo tests:** 10/10.
- **Journey tests:** 6/6 on the real app and the real demo:
  - Keyboard entry, validation, paste, absent and excused handling.
  - No duplicate rewards on re-save; corrections; make-up assessments; persistence across restarts.
  - Projector window; backup → change → restore through the UI; invalid backup refused.
  - The renderer can't use Node or navigate away.
  - All browser-demo screens; the packaged build.

  One journey failed intermittently once in 11 runs (a focus wait); it didn't reproduce in 8 repeated runs, and it now logs diagnostics if it fails.
- **Backups:** backup files written by **v0.1.0** restore into this version (tested with a committed fixture).
- **Not covered by automation:** clicking the real Windows Save/Open dialogs. The journeys answer them through the test seam, so the file logic behind them is tested but the dialogs themselves aren't.

## Recovering a previous version

- **Code:** `git checkout v0.1.0-baseline` restores the exact delivered prototype and app. `main` points to the same commit; Phase A work is on `phase-a-foundations`.
- **Installer:** `dist/` isn't in git, so **keep a copy of `Classroom Quest Setup 0.1.0.exe`**. Reinstalling it over 0.1.1 keeps the data folder. Both versions use database format 1, so either opens the other's data.
- **Data:** git doesn't contain any class data. Use **Data & Backup → Back up now** before upgrading, and keep the `.cqbackup` file. The daily backups are in `%APPDATA%\Classroom Quest\backups\`.

## Known limitations / next phases

- **Unsigned installer:** SmartScreen warns on first run. A code-signing certificate removes this.
- **No auto-update yet:** new versions mean running a new installer. Data is kept across updates.
- **Phase B:** real class and pupil setup (create, import, archive) to replace the demo class. See `../docs/data-model-v2.md`.
- **Not encrypted:** the database relies on the laptop's Windows login, and BitLocker if enabled. File encryption is planned before wider rollout.
- **Single machine, single teacher:** moving to a new laptop works by backup → restore.
- **Uninstall leaves data in place:** class data and backups stay in AppData after uninstalling, to protect against accidental loss.
