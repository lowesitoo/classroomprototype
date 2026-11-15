# Classroom Quest — macOS test plan and results

**Date:** 16 November 2026 · **Code:** branch `macos-support`

## Test environment actually used

| | |
|---|---|
| Computer | Windows 11 Pro, AMD Ryzen 7 9800X3D (8 cores), 31 GB RAM |
| Build tested | Packaged **Windows x64** app (`dist/win-unpacked`, Electron 45.1.0) and the unpacked dev app |
| macOS / Apple Silicon / MacBook Neo | **Not available — no macOS test was run.** No `.app`/`.dmg` was built (electron-builder only builds macOS apps on macOS). |

Everything marked **Passed** below ran on Windows. Everything that depends on macOS is **Not run** and must be done
on an Apple Silicon Mac, ideally a MacBook Neo with 8 GB.

## Automated results (Windows)

| Suite | Result |
|---|---|
| Unit tests (`npm test`) | **115 pass, 0 fail** (109 before + 6 new in `tests/platform.test.js`) |
| Browser demo (`node --test tests/` at repo root) | **10 / 10**; demo files unchanged (pinned SHA-256 + `git diff`) |
| Journeys (`npm run test:journeys`) | **18 / 18** (15 before + 3 new) on the dev app and the packaged app |

New tests for this work:

- **macOS menu template** (pure function, runs anywhere): Edit roles present (cut/copy/paste/undo/redo/select all),
  Quit/Hide/Minimize/Close/Full screen present, no dev tools in the installed app, Classroom Display is ⇧⌘D, and no
  menu shortcut uses a bare letter the score grid needs (A/E/M/P/D/N). Windows: no menu.
- **Projector display choice**: the display the teacher isn't using; none → normal window.
- **Plain-language file errors**: unplugged / I/O error, full, read-only, permission denied.
- **Verified manual backup**: success only after read-back; an unwritable destination and a corrupt write both throw;
  the previous good backup is untouched; no `.partial` file left.
- **Failed daily backup** leaves no file and is retried (not skipped for the day).
- **Interrupted restore** (partial copy, missing drive): clear message, current data byte-identical, no safety copy.
- **Journey — MacBook Neo screen sizes** (1204×700, 1024×580, 900×560 at 2× pixel density): no sideways scrolling on
  8 screens, Save button reachable, wizard action reachable; keyboard flow (Return / **A** absent) at the smallest size.
- **Journey — absent-marking focus** (the reported intermittent issue): 20 rounds of fast **A, A, score+Return, A, M**
  with no pauses; focus always on the next pupil; statuses saved correctly. **20/20 passed.** (The original defect — a
  delayed autofocus — was fixed in Phase A; a later "Enter ignored" report was traced to pupils entered together
  being listed in a random order, fixed in 0.2.0. No remaining failure was reproduced.)
- **Journey — draft survives closing the app straight after typing** (guards the new batched draft writes): 3/3.

## Performance (packaged Windows build on the PC above — not a MacBook Neo)

Window kept rendering (Windows occlusion detection disabled for the measurement, so hidden-window savings don't flatter
the numbers). Data: the migrated 0.1 demo class (16 pupils, 15 assessments, 270 reward entries) unless noted.

| Measure | Result |
|---|---|
| Start-up to first screen, empty workspace (3 runs) | 226 / 172 / 173 ms |
| Start-up to dashboard, with the class | 178 ms |
| Idle CPU, dashboard / heroes (30 s each) | **0.1 % / 0.05 %** of one core (was ≈ 50 % before this work) |
| Idle memory, dashboard (4 processes) | 360 MB working set, 222 MB private |
| During assessment entry | 411 MB working set, 353 MB private |
| Typing 16 scores with Return (automation speed) | 84 ms |
| Save → rewards screen | **38 ms** (was 676 ms before batching draft writes) |
| `getClassView` round trip | median 3.5 ms, max 4 ms |
| Projector open (5 processes) | 540 MB working set, 425 MB private; ≈ 18 % of one core (was ≈ 91 %) |

Large full year (Node's SQLite, same data layer): 45 pupils, 4 subjects, 160 assessments, 7,200 results, 13,356
reward entries, 14 MB database — save one assessment **45 ms** median (p95 73 ms, last 83 ms); open the class
**70 ms**; **verified manual backup 53 ms** (13.5 MB file).

Start-up times are measured from launching the process until the first screen is in the page (via the DevTools
protocol), on a warm disk.

## macOS test plan (to run on Apple Silicon — all **Not run**)

Run on a MacBook Neo (8 GB) if possible; otherwise any Apple Silicon Mac, noting the model. Record actual results.

### Application
| Test | How | Status |
|---|---|---|
| Build | `npm ci && npm run build:dir:mac && npm run dist:mac:adhoc` | Not run |
| arm64 only | `lipo -archs …/MacOS/Classroom Quest` → `arm64`; no `x86_64` in `find … -exec file` | Not run |
| Clean install from `.dmg` | Drag to Applications, eject, open from Launchpad; record the Gatekeeper prompt and *Open Anyway* steps | Not run |
| First launch | Empty Welcome screen; no demo data | Not run |
| Data location | `~/Library/Application Support/Classroom Quest/classroom-quest.db` after setup | Not run |
| Restart / persistence | ⌘Q, reopen: data present | Not run |
| Window close and reopen | ⌘W → app stays in Dock → click Dock icon → window back, data present | Not run |
| Menu | ⌘C/⌘V/⌘X/⌘A/⌘Z in a text field; ⌘Q; ⌘H; ⌘M; ⌃⌘F; ⌘+/⌘–/⌘0; ⇧⌘D; Help → Open the Backups Folder | Not run |
| Fuses / asar integrity | App launches with ad-hoc signature; `node --test tests/release.test.js` | Not run |
| Journeys on macOS | `npm run test:journeys` (includes the packaged app) | Not run |

### Classroom functionality (via the UI)
Create year → grades and sections → subjects → add pupils (typed and CSV) → create assessment → enter scores with
the keyboard → mark absent (A) → save → XP/gold awarded → archive and restore → complete and reopen a year.
**Not run on macOS** (all pass on Windows in the journeys).

### Backup and recovery
| Test | Status |
|---|---|
| Automatic backup appears in `…/Classroom Quest/backups/` | Not run |
| Manual backup to Documents; to a USB drive formatted **exFAT**, **APFS** and **FAT32** | Not run |
| Restore from USB | Not run |
| Invalid file refused (e.g. a renamed photo) | Not run |
| Unplug the USB drive during a backup → error message, no file left, old backup intact | Not run |
| Unplug the USB drive during a restore → error message, current data unchanged | Not run |
| Force Quit during use → reopen → data intact; unreadable-file recovery offers the latest daily backup | Not run |
| Restore on a second, clean macOS user account | Not run |

### Display and interaction
| Test | Status |
|---|---|
| Built-in display at default scaling and at "Larger Text" | Not run |
| One external monitor/projector in **Extended** mode: display window opens full screen there; teacher window stays on the laptop | Not run |
| Mirror mode: display window opens as a normal window | Not run |
| Unplug the projector while the display is full screen → window returns to the laptop screen | Not run |
| Re-plug → drag the window back, Full screen | Not run |
| Trackpad scrolling (natural scrolling), two-finger click, selection in text fields | Not run |
| Tab/⇧Tab, Return/Space on buttons, Esc closes hero details and celebrations | Not run |
| Score-grid keyboard flow and absent-marking focus | Not run |

### Performance on the Neo
Measure with **Activity Monitor** (CPU and Memory, sum all "Classroom Quest" processes): cold start time, idle memory,
memory during assessment entry, idle CPU on the dashboard (target < 1 %), CPU with the projector open, save time,
backup duration to USB. Record the macOS version, scaling setting and whether on battery.

## Failures and open issues

- No failures in the suites above.
- Found and fixed during this work (not macOS-specific): continuous idle CPU from character animations; per-keystroke
  draft writes slowing Save; unverified manual backups and exports; a failed daily backup could block retries; restore
  didn't check the copied file before swapping.
- Open: everything in the macOS test plan.
