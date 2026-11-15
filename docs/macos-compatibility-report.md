# Classroom Quest — macOS / MacBook Neo compatibility report

**Date:** 16 November 2026 · **App version:** 0.2.0 + macOS adaptation (branch `macos-support`)
**Target:** MacBook Neo — Apple A18 Pro (ARM64), 8 GB unified memory, 13-inch 2408 × 1506, one external display, macOS.

> **Verification status.** All work was done and tested on **Windows 11 (x64)**. No Mac, Apple Silicon machine or
> MacBook Neo was available. Nothing in this report claims macOS or Neo validation that wasn't performed; the macOS
> checks still to run are listed in `docs/macos-test-report.md`. electron-builder can't build macOS apps on Windows
> ("Build for macOS is supported only on macOS"), so **no `.app` or `.dmg` was produced yet**.

## 1. What the app is built on

| Item | Finding | macOS / Apple Silicon impact |
|---|---|---|
| Electron | 45.1.0 (Chromium + Node 24) | Ships native arm64 builds; supports macOS 12 Monterey and later (`minimumSystemVersion: 12.0` set). |
| Packaging | electron-builder 26.18.0 | Builds `.app`, `.dmg`, `.zip` for arm64 — **on a Mac only**. |
| Database | Node's built-in `node:sqlite` (`DatabaseSync`), inside Electron | **No native module to compile.** Nothing to rebuild for arm64; no Rosetta. |
| Dependencies | `@fontsource/fredoka`, `@fontsource/nunito` (font files only) | Platform-independent. |
| Native code in the repo | None | No x86-only binaries to worry about beyond Electron itself (arm64 build is used). |

**Conclusion:** the stack has no Apple Silicon blockers on paper. The packaged arm64 app still has to be built and
run on a Mac to confirm (§7).

## 2. Windows-specific assumptions found, and what was done

| # | Finding | Severity on macOS | Change |
|---|---|---|---|
| 1 | `Menu.setApplicationMenu(null)` — no menu at all | **High.** On macOS, ⌘C/⌘V/⌘X/⌘A/⌘Z don't work in text fields without an Edit menu; no ⌘Q; no app menu | Standard macOS menu (`electron/platform.js`): app menu (About, Hide, Quit), Edit (role-based clipboard/undo), View (zoom, full screen; dev tools only in development), Window (minimize, zoom, **Classroom Display ⇧⌘D**, close), Help (**Open the Backups Folder**). Windows still has no menu bar. |
| 2 | Closing the last window quits the app | Medium (macOS convention) | macOS: closing the window keeps the app in the Dock; clicking the Dock icon reopens it (`activate`); ⌘Q quits. The database is closed exactly once on quit (`will-quit`), after a last daily backup if due. Windows unchanged. |
| 3 | Projector window not handled when a display is unplugged | Medium | `display-removed` handler: if the display window is full screen or off-screen, it leaves full screen and returns to the teacher's screen as a normal window. Projector placement uses a tested helper (the display the teacher isn't on). Opening from the Window menu works without the main window. |
| 4 | Data folder comments said `%APPDATA%` | None (code already used `app.getPath('userData')`) | Comments updated. On macOS the data lives in `~/Library/Application Support/Classroom Quest/` (database, `backups/`, `settings.json`, kept 0.1 originals, migration records inside the database). Nothing is stored in the app bundle, Downloads or a temp folder. |
| 5 | Manual backup / CSV export wrote straight to the destination; backup deleted an existing file of the same name first | **Medium on any platform** (USB drive unplugged mid-write) | Every backup (daily, safety, manual) is written to `name.partial`, **read back and checked** (`inspectFile`: format + `PRAGMA quick_check`), then renamed into place. A failure leaves no file named like a backup and never removes the previous good one. CSV exports are written, read back, then renamed. Errors are shown in plain language (unplugged / full / read-only / not allowed). The app only reports success after verification. |
| 6 | A failed daily backup could leave a broken `auto-<date>.cqbackup` that blocked retries that day | Medium (any platform) | Fixed by #5: nothing is left behind, so the next attempt runs. |
| 7 | Restore copied the backup into place without checking the copy | Medium (USB unplugged during restore) | The backup is copied and **checked before** the safety copy and swap; a failed or partial copy returns a clear message and leaves current data untouched. Safety copy, atomic swap and rollback unchanged. |
| 8 | Screen text said "Windows account"; full-screen hint said "F11" | Low | Platform-aware wording (`window.cq.platform`, a label only): "Mac user account", "Control-Command-F", FileVault mention on Mac. |
| 9 | Window minimum 1024 × 680 | **High on a 13-inch Mac at "larger text"** (≈ 1024 × 640 points minus menu/title bar) | Minimum 900 × 560. Compact layout for short screens (≤ 760 px / ≤ 620 px tall): tighter headings and spacing, scrollable sidebar. |
| 10 | Dev-tools shortcut checked Ctrl only | Dev only | Also ⌘ (development builds only; never in the installed app). |
| 11 | Packaging targeted Windows only; icon 256 px | Blocking for a Mac build (macOS needs ≥ 512 px) | `mac` build config (§5); 1024 px icon **redrawn from the same artwork** (`build/make-mac-icon.js`, the level-6 mage from `src/js/art.js` on the purple gold-framed tile, transparent corners). Windows icon unchanged. |

Not changed (checked, already portable): file dialogs (Electron's native dialogs → macOS sheets/panels), single-instance
lock, `shell.openPath` (opens Finder), offline request block and CSP, IPC allow-list, fuses, Node's SQLite.

## 3. MacBook Neo optimisations (8 GB, fanless laptop)

Measured on the Windows build (see the test report for conditions); the changes are platform-independent.

| Optimisation | Before | After |
|---|---|---|
| **Idle CPU with the window on screen.** Every animated character repainted 60×/s. Teacher screens now keep characters still (they animate on hover and in a hero's detail view). | ≈ 50 % of one core (≈ 42 % GPU + 10 % renderer), ≈ 30 % even with a single animated character | **≈ 0.1 %** |
| **Projector open.** The class strip and side panels animated every pupil's character; now only the spotlight hero and celebrations animate. | ≈ 91 % of one core | **≈ 18 %** |
| **Draft autosave.** Every keystroke in the score grid wrote the draft to disk (one transaction + fsync each), and Save queued behind them. Now written once typing pauses (600 ms), on leaving the grid, and on closing the window. | Save → rewards screen **676 ms** after typing 16 scores | **38 ms** |
| Window minimum and short-screen layout (§2 #9) | Window taller than a 13-inch screen at "larger text" | Fits; no sideways scrolling at 1204×700, 1024×580, 900×560 |

No dependencies, services or background processes were added. The only timer in the main process is the existing
hourly "is a daily backup due?" check. Idle memory (Windows build, 4 processes): ≈ 360 MB working set / 222 MB private;
with the projector open ≈ 540 MB / 425 MB — comfortable on 8 GB, but **to be re-measured on macOS** (Activity Monitor).

## 4. Product decisions preserved

Local-only, offline, no login, one workspace per OS user account; all writes and rewards in the main process; academic
hierarchy, enrollment per grade + optional section; one level per pupil per year; new years start at Level 1 / 0 XP /
0 gold; historical ledger never recalculated; archive-not-delete; completed years read-only; 14 daily backups, manual
backups, validated restore with safety copy, atomic swap and rollback; no raw scores or stigmatising labels on the
projector; **no encryption in the app** (FileVault documented as an optional macOS feature, not enabled by the app).
**The browser demo is untouched** (its files are pinned by SHA-256 and verified by the test suite). No schema change,
no migration change, no reward-rule change. Windows behaviour is unchanged apart from the shared improvements in §2
#5–7, §2 #9 and §3.

## 5. Packaging and distribution (macOS)

Configuration in `app/package.json` → `build.mac` / `build.dmg`:

- Targets: **`dmg` and `zip`, `arm64` only** (Apple Silicon; no Rosetta, no x64 slice).
- Icon `build/icon-mac.png` (1024 px); category Education; minimum macOS 12.0.
- Hardened runtime with `build/entitlements.mac.plist` — only `com.apple.security.cs.allow-jit` (needed by Electron's
  JavaScript engine). No camera, microphone, network-server, location or file entitlements; files are reached only
  through the native Open/Save dialogs the teacher uses.
- `.dmg` window: app icon + Applications shortcut (drag to install). Fuses as on Windows.

Commands (run **on a Mac** with Apple Silicon, from `app/`):

```
npm ci
npm test                      # unit tests
npm run build:dir:mac         # dist/mac-arm64/Classroom Quest.app (ad-hoc signed) for testing
npm run test:journeys         # end-to-end journeys incl. the packaged app
npm run dist:mac:adhoc        # dist/Classroom Quest-0.2.0-arm64.dmg (+ .zip), ad-hoc signed — pilot
npm run dist:mac              # Developer ID signed build (needs a certificate in the keychain or CSC_LINK)
```

`.github/workflows/macos.yml` runs all of the above on GitHub's Apple Silicon runners (`macos-14`), checks the bundle
is arm64-only with no x86_64 binaries, and uploads the `.dmg`. It is **not active**: the repository has no remote yet.

Data persistence: the app bundle contains no data. Replacing the app (update) or dragging it to the Trash (uninstall)
leaves `~/Library/Application Support/Classroom Quest/` untouched.

## 6. Signing and notarization

**No Apple Developer credentials were available, so nothing is signed or notarized.** Status and plan:

| Build | Signature | What teachers see on first launch (macOS 15 and later) |
|---|---|---|
| `dist:mac:adhoc` (pilot) | Ad-hoc (`identity: "-"`; required for arm64 code to run). Hardened runtime off (electron-builder warns ad-hoc + hardened runtime can fail to launch). | "Apple could not verify…" → **System Settings → Privacy & Security → Open Anyway** (once). Documented in the teacher guide. *To be confirmed on a Mac.* |
| `dist:mac` (release) | **Developer ID Application** certificate + hardened runtime + notarization | Opens normally. |

To produce the release build: enrol in the **Apple Developer Program**; create a **Developer ID Application**
certificate; provide it to the build as `CSC_LINK` (base64 .p12) + `CSC_KEY_PASSWORD` (CI secrets — **never commit
certificates**); provide notarization credentials as `APPLE_ID` + `APPLE_APP_SPECIFIC_PASSWORD` + `APPLE_TEAM_ID`
(or an App Store Connect API key); set `build.mac.notarize` to `true`; run `npm run dist:mac`. Do **not** advise teachers
to disable Gatekeeper or run `xattr`/Terminal commands.

## 7. Known limitations and risks

- **Not built or run on macOS yet** (no Mac available; cross-building isn't supported). Highest-value first checks:
  app launches from the `.dmg`; menu clipboard shortcuts work in text fields; data folder location; daily backup;
  USB backup/restore on exFAT and APFS drives; projector full screen on an external display and unplug recovery;
  Gatekeeper prompt text for the ad-hoc build; asar-integrity fuse with ad-hoc signing (electron-builder applies it;
  verify the app still launches).
- **Not tested on MacBook Neo hardware**; all performance numbers are from a Windows desktop (Ryzen 7 9800X3D, 31 GB).
  The A18 Pro is a fast chip but the Neo has half the RAM and no fan — re-measure with Activity Monitor.
- HTML full screen on the projector (the display's *Full screen* button) and window full screen (⌃⌘F) use macOS
  Spaces; behaviour with one external display to be confirmed.
- Unsigned/not notarized until Apple credentials exist (§6).
- No automatic updates (unchanged); updates = install the new `.dmg` over the old app.
