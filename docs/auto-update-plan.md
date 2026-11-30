# Classroom Quest: automatic updates plan

**Date:** 30 November 2026 · **Status:** D1 decided (GitHub Releases on `lowesitoo/classroomprototype`); updater implemented in 0.3.0 (§10). Not yet released.
**Goal:** teachers never download an installer again after one last manual install, and an update never loses or damages their class data.

## 1. Why data is already safe across installs

| Fact (0.2.0, verified in code) | Consequence |
|---|---|
| Class data lives in `%APPDATA%\Classroom Quest\` (macOS: `~/Library/Application Support/Classroom Quest/`), **not** in the install folder | Installing a new version replaces program files only |
| The NSIS installer has `deleteAppDataOnUninstall: false` | Even uninstall/reinstall keeps the data |
| Daily automatic backups (14 kept) + `before-*` safety backups + manual `.cqbackup` export | There is always a recent copy to fall back on |
| A data file from a **newer** format is refused, never opened or changed (`NEWER_SCHEMA`) | An old app can't corrupt newer data |
| Format migrations run in one transaction, after a backup (`migrate.js` `beforeMigrate`) | A failed migration rolls back completely |

This release line (terms, auras, pets) adds **no format change**: terms and pets are kept in the existing `kv` table, and shop purchases are ordinary append-only ledger rows. Format 2 files open in both directions.

## 2. Recommended approach

Use **electron-updater** (part of electron-builder, which already builds our installers) with the **NSIS** target we ship today.

```
Teacher's laptop                                   Release host (static files)
┌────────────────────────────┐   HTTPS, version    ┌──────────────────────────────┐
│ Classroom Quest 0.3.x       │ ─ check only ────▶ │ latest.yml  (version, sha512) │
│  main process: updater ─────┼──────────────────▶ │ Classroom Quest Setup x.exe   │
│  screens: still offline     │   download in bg   │ *.blockmap (small diffs)      │
└────────────────────────────┘                     └──────────────────────────────┘
```

- **Check** at start-up and every 4 hours while open. With no internet (common in schools) it fails quietly and the app works as normal.
- **Download** in the background. Differential downloads (blockmap) keep updates small on school Wi-Fi.
- **Verify** the download's SHA-512 against `latest.yml` before anything runs.
- **Install when the teacher closes the app** (`autoInstallOnAppQuit`). Nothing ever restarts mid-lesson or during score entry. A small banner says "Update ready: it installs when you close Classroom Quest", with a "Restart now" button.
- **The screens stay offline.** electron-updater uses its own network session (`electron-updater` partition), so the renderer's block-everything rule (`main.js`, `onBeforeRequest`) stays as it is. The CSP stays `connect-src 'none'`.
- **What is sent:** the update request carries only the app version and the computer's IP address, like any download. No pupil data, names or scores are ever sent.

## 3. Data-safety steps around every update

1. **Before installing:** call `data.safetyBackup('update')` and write a verified `before-update-<date>.cqbackup` (keep the last 3). If the backup fails, **don't install**. Show "Update postponed: a safety backup could not be made" and try again next time.
2. **Install:** a per-user installer, so no admin rights are needed. It replaces program files only; `%APPDATA%` is untouched.
3. **First start after an update:**
   - If the data format changed, `migrate()` makes its own pre-migration backup and runs in one transaction.
   - Then run **Check data** automatically. If it reports problems, show the red banner and offer "Restore the pre-update backup".
4. **Record it:** add an `app_updated` audit event (from/to version) and a "What's new" note on the dashboard the first time the new version opens.
5. **Rollback:** an older app refuses newer-format data, so rollback = reinstall the previous installer and restore `before-update-*.cqbackup`. Keep the previous installer on the release host, and add a "Roll back to the previous version" support page in the teacher guide.

## 4. Release process (for us, not teachers)

1. Bump `version` in `app/package.json` (semantic versions: 0.3.0, 0.3.1 …).
2. `npm run test:all`: unit tests, packaged build, journeys. No release unless all pass.
3. Add one release check (`release.test.js`): a format-2 database from the **previous** release (fixture) opens in the new build with identical totals. This is the "no data lost" gate.
4. `electron-builder --win --publish always` uploads the installer, the blockmap and `latest.yml`.
5. **Staged rollout:** publish to the **pilot** channel first (`channel: beta`, the pilot teachers). After 1 week with no issues, promote to **stable**. Use `stagingPercentage` in `latest.yml` for a gradual roll-out once there are more schools.
6. Keep every installer on the host; never delete old ones (they're the rollback path).

## 5. macOS

Auto-update on macOS needs the app to be **signed with an Apple Developer ID and notarized** (Apple Developer Program, US$99/year). Today's Mac builds are ad-hoc signed (`dist:mac:adhoc`), which can't auto-update. Until signing exists, Mac teachers stay on manual installs; the app can still *tell* them a new version is available, with a download link.

## 6. Windows signing (recommended, not required)

Unsigned updates install fine through electron-updater. Signing (Azure Trusted Signing, about US$10/month, or an OV certificate) removes the SmartScreen "Windows protected your PC" warning on the one manual install. It also lets the updater verify that each update came from us (`publisherName`), which is stronger than the hash check alone. **Recommended before rolling out beyond the pilot.**

## 7. Rollout path from today

- Pilot computers run **0.2.0, which has no updater**. They need **one last manual install** of the first version with the updater (0.3.0: terms, auras, pets and updates). After that, every update is automatic.
- The 0.3.0 install keeps their data: same `%APPDATA%` folder, same format 2, plus the pre-install backup the installer flow makes.
- Before the pilot install, test it on a spare Windows account with a copy of real 0.2.0 data: install 0.3.0 over 0.2.0 → data identical → publish 0.3.1 → it auto-installs on close → data identical.

## 8. Decisions needed

| # | Decision | Recommendation |
|---|---|---|
| D1 | Where installers are hosted | **Decided: GitHub Releases on the public `lowesitoo/classroomprototype`.** Originally proposed: a public GitHub "releases-only" repository (free, HTTPS, works with electron-updater, no secrets in the app). Alternative: Cloudflare R2 (generic provider), nearly free, if the releases shouldn't be public. The Vercel site is better kept for the demo than for ~100 MB installers. |
| D2 | Install timing | **On close** (silent), plus a "Restart now" button. Never force a restart. |
| D3 | Windows code signing before wider rollout | Yes: Azure Trusted Signing |
| D4 | Apple Developer account for Mac auto-update | Only if Mac teachers are in scope beyond the pilot |
| D5 | Pilot/stable channels | Yes: pilot teachers on `beta` |
| D6 | Docs | Update "offline enforced" wording in README/teacher guide to "offline for all class data; checks for updates when online" |

## 9. Work items (after the decisions)

1. Add the `electron-updater` dependency and a `publish` config (D1) in `package.json`.
2. `electron/updater.js`: check/download, then on `update-downloaded` make the safety backup → set install-on-quit → notify the screens (new IPC event `app:update`). Disabled in tests and when `CQ_DATA_DIR` is set.
3. Screens: an update-ready banner, and "What's new" on the first start after an update.
4. First start after an update: automatic Check data, plus the `app_updated` audit event.
5. Tests: unit tests (updater state machine with a fake updater) and a journey (pre-update backup written; refused install when the backup fails), plus the previous-release fixture gate from §4.
6. Docs: release checklist, rollback guide, teacher guide section "Updates".

## 10. Implemented in 0.3.0 (branch `auto-update`)

| Piece | Where |
|---|---|
| Updater, backup-gated install on close, "Restart now" | `app/electron/updater.js` (unit tests: `tests/updater.test.js`) |
| Start-up check after 30 s, then every 4 h; Windows installed builds only (off in development, tests, `CQ_DATA_DIR`, `CQ_NO_UPDATES=1`, macOS) | `app/electron/main.js` `startUpdater()` |
| Safety backup `before-update-*.cqbackup` while the database is still open, before install | `main.js` `shutdown()` → `updater.prepareInstall()` |
| First start after an update: Check data, `app_updated` audit event, green "updated" or red "problems" banner | `main.js` `afterUpdateCheck()`, `app-version.json` in the data folder; journey test |
| Banners: update ready / postponed / just updated | `src/js/app.js` `updateBanner()` |
| Publish config: GitHub provider, `releaseType: release` | `app/package.json` `build.publish` |
| Release gate: refuses a placeholder owner, a missing `GH_TOKEN`, an unpackaged updater | `app/build/check-release.js` (`npm run release:check`) |

### Still to do before the first release

1. Done: releases are published on the existing public repository **`lowesitoo/classroomprototype`** (its source is already public, so a separate releases-only repository adds nothing). The updater reads its GitHub Releases.
2. Done: `build.publish[0]` is `lowesitoo/classroomprototype`. **Whoever controls this account can push updates to every teacher's computer**: keep 2-factor sign-in on, and limit who can publish releases.
3. Create a fine-grained GitHub token for that repository only (Contents: read and write), and set it as `GH_TOKEN` in the shell that releases. Never commit it.
4. `cd app && npm run release:win`: gate → all tests → build → upload installer, blockmap and `latest.yml` as a published GitHub release.
5. Pilot: install 0.3.0 by hand once (it's the first version with the updater). Then publish 0.3.1 and confirm it installs on close, the `before-update` backup exists, and the green banner appears.
