# Classroom Quest — Windows desktop app (Phase 1)

The concept prototype (one folder up) as an installable Windows app with a **local SQLite database**. It is installed per user on the teacher's own laptop, needs no admin rights, and runs fully offline. Nothing is sent to the internet.

**Phase 1 scope:** the five prototype screens running on real local storage, plus backup/restore and an installer. The app still starts with the fictional demo class; setting up a real class is Phase 2.

## For teachers: install

1. Run `Classroom Quest Setup 0.1.0.exe`. It installs in a few seconds, with no questions asked.
2. Windows may show **"Windows protected your PC"** because the installer isn't code-signed yet. Click **More info → Run anyway**.
3. Open **Classroom Quest** from the desktop or Start-menu shortcut.

To uninstall, go to **Settings → Apps → Classroom Quest → Uninstall**. Class data and backups are kept unless deleted by hand (see below).

## For developers

```bash
npm install
npm start          # run the app
npm test           # engine + storage tests (node --test)
npm run dist       # build dist/Classroom Quest Setup <version>.exe
```

Requires Node 22.12+. npm 11 blocks dependency install scripts; Electron downloads its runtime on first `npm start`, or you can run `node node_modules/electron/install.js` to fetch it up front.

Useful while developing:

- `CQ_DATA_DIR=<folder> npm start` uses a throwaway data folder instead of the real one.
- `Ctrl+Shift+I` opens DevTools in unpackaged runs.
- `src/index.html` also opens in a plain browser, falling back to `localStorage` (no backup features).

### Layout

| Path | Purpose |
|---|---|
| `electron/main.js` | Main process: windows, database, backups, IPC, security settings |
| `electron/preload.js` | The only API the screens can call (`window.cq`) |
| `db/schema.sql` | SQLite schema. The ledger is append-only, enforced by triggers. |
| `db/store.js` | Maps app state ↔ SQLite (`load`, `save`, `backupTo`, `inspectBackup`). The only file that knows about SQLite. |
| `src/` | Screens, reward engine, art, styles (from the prototype, plus a Data & Backup screen) |
| `tests/` | `engine.test.js` (reward rules), `store.test.js` (round-trip, persistence, append-only ledger, backups) |
| `build/icon.png` | App icon, rendered from the character art |

### Technical choices

- **Electron 45** with Node's built-in **`node:sqlite`**, so there are no native modules to compile or rebuild.
- Renderer security: windows use `contextIsolation`, `sandbox`, no Node integration, a strict CSP, and block external navigation and pop-ups.
- Fonts (Fredoka, Nunito; OFL) are bundled via `@fontsource`, so the app needs no internet.
- **Saving:** each change saves the whole state in one SQLite transaction. That is milliseconds at class size.
  - Ledger and achievement rows are insert-only.
  - Results, assessments and settings are upserted.
- **Projector window:** a second window that goes full screen automatically on a second display. When either window saves, the other reloads.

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

## Verified in Phase 1

- Tests pass: engine and storage.
- The installer installs per user with no admin prompt and creates desktop and Start-menu shortcuts plus an Apps & Features entry. The installed app launches from its shortcut.
- Score entry → save → rewards works in the app. Data survives closing and relaunching. The projector window opens and auto-plays the celebration.
- The daily backup is created and listed. The packaged app runs from its archive with bundled fonts.

**Not yet exercised end to end:** the native Save/Open/confirm dialogs (backup to file, restore). Their file logic is unit-tested, but they need a manual click-through.

## Known limitations / next phases

- **Unsigned installer:** SmartScreen warns on first run. A code-signing certificate removes this.
- **No auto-update yet:** new versions mean running a new installer. Data is kept across updates.
- **Phase 2:** real class and pupil setup (create, import, archive) to replace the demo class.
- **Not encrypted:** the database relies on the laptop's Windows login, and BitLocker if enabled. File encryption is planned before wider rollout.
- **Single machine, single teacher:** moving to a new laptop works by backup → restore.
- **Uninstall leaves data in place:** class data and backups stay in AppData after uninstalling, to protect against accidental loss.
