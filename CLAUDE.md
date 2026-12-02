# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Classroom Quest: a teacher-operated, RPG-style progress tracker for Philippine elementary classes (DepEd). Teachers enter scores; the app turns them into XP, gold, levels, badges, auras, pets and term grades, and shows class progress on a projector. Pupils never use the app.

Two products live here:
- **`app/`**: the real product. Electron desktop app (Windows, plus an untested macOS build) with a local SQLite database (`node:sqlite`). Plain HTML/CSS/JS, no UI framework, no bundler.
- **Repo root** (`index.html`, `js/`, `css/`, `serve.js`): the original browser demo deployed to Vercel. **It is frozen** (decision D8). `app/tests/shared-code.test.js` pins its files by SHA-256, so editing them fails the tests. The root README's mention of `npm run sync-demo` is outdated: that script no longer exists.

## Commands (run in `app/`)

```bash
npm start                      # run the app (dev data folder)
npm test                       # all unit tests (node --test "tests/*.test.js")
node --test tests/pets.test.js # one test file
node --test --test-name-pattern="transmutation" tests/grading.test.js   # one test
npm run build:dir              # unpacked Windows build in dist/win-unpacked (needed by the packaged journey and the fuse test)
npm run test:journeys          # drives the real Electron app via CDP (tests/journeys/); run build:dir first
npm run release:check          # release gate (needs GH_TOKEN)
npm run release:win            # gate → test:all → draft release → electron-builder publish → finalize
```

Root demo tests: `node --test tests/` from the repo root. There is no linter.

- `CQ_DATA_DIR=<folder>` points the app at a throwaway data folder (journeys and scripts use it). Real data lives in `%APPDATA%\Classroom Quest`.
- Journeys and screenshot scripts use `app/tests/journeys/harness.js` (`launchApp`, `page.eval`, `Page.captureScreenshot`). Seed fictional data with `W.open(dbFile).api.*` before launching.

## Architecture

**Trust boundary.** `app/db/workspace.js` (main process) is the only code that writes data or calculates rewards. The renderer (`app/src/js/app.js`) gets a read model from `getClassView` and calls named methods through `window.cq.call(method, args)`.
- Every IPC method must be allow-listed in `API_METHODS` in `app/electron/main.js`. A new workspace API method is unreachable until it's added there.
- The projector window may only call `getDisplayData` and `saveDisplaySettings`. Its payload (`displayData()` in workspace.js) must never contain scores, percentages or ledger details. A journey checks this.
- The preload API (`electron/preload.js`) is checked against an exact list in the security journey. Adding a `window.cq.*` function means updating that list on purpose.
- Every change call takes a `requestId` and runs inside `once()`, a transaction that is idempotent per request id. Completed academic years refuse changes (`activeYear()`).

**Reward engine** (`app/src/js/engine.js`): pure functions shared by main and renderer.
- `computeTargets()` derives what every result *should* be worth, keyed `res:<assessment>:<pupil>:<component>`.
- `reconcile()` appends only the difference to the ledger. Re-saving posts nothing; corrections post adjustments or reversals.
- **The ledger is append-only** (SQLite triggers). Never UPDATE or DELETE ledger, achievements or history rows; corrections are new rows.
- Only `res:` keys are reconciled and checked by `checkData`. Pet-shop purchases are separate ledger rows (`shop:<item>:<id>`, undone by `refund:<key>`) that reconcile never touches.
- Everything else (pet growth, term grades, terms) is **derived from results** at read time, so score corrections correct them automatically. "Peak" values (appearance level, pet stage) are stored so they are never taken away.

**Data model** (`app/db/schema-v2.sql`, "format 2"): Teacher → Academic Year → Grade → Class (section) → Subjects → Assessments → Results, plus enrollments, ledger, achievements and audit tables.
- **Newer features deliberately avoid schema changes** and live in the `kv` table, so older 0.2/0.3 builds can still open the file: term dates `terms:<yearId>`, pets `pets:<yearId>` and `petPeak:<yearId>`, gender `looks`, `subjectWeights`.
- Bumping `FORMAT` would make older apps refuse the file; avoid it unless unavoidable.
- `app/db/migrate-v1.js` is the one-time 0.1 → format 2 migration.

**DepEd rules** (sources: DO 009 s. 2026 for terms, DO 015 s. 2026 for grading; cited in code comments):
- Three terms per year (`app/db/terms.js`, DepEd SY 2026–2027 dates as editable defaults). An assessment belongs to the term its date falls in.
- Assessment `category` is one of `E.ASSESSMENT_TYPES`: Written Work, Performance Task, Summative Test 1, Summative Test 2, Term Exam. Legacy free-text categories count as Written Work. Types multiply rewards (PT/ST ×2, TE ×3).
- `E.termGrade()` / `E.transmute()` implement Annex D. `tests/grading.test.js` holds the order's worked example (IG 85.8 → TG 88); keep it passing.
- `E.gradingMode(grade, schoolYearStart)`: Grade 1 is descriptive from SY 2026–27, Grade 2 from 2027–28, Grade 3 from 2028–29. Transmutation applies only in SY 2026–27; it's zero-based after that.

**Term Boss raid** (`E.raidFor`, `raidsOf()` in workspace.js):
- One boss per term per class; every graded assessment is a battle. Its power is its share of the subject's term grade (DepEd weights, split over the teacher's planned count, kv `raidPlan:<classId>`).
- Hits grow smoothly with the score, plus small level/pet strength, Shield Break and archetype abilities. The abilities scale by share of the class, so class size is neutral.
- HP (`RAID.TARGET`) is tuned by `app/bench/raid-sim.js` so an ~85% term average wins near the end of the term (`docs/boss-raid-balance.md`). Re-run the simulator after changing any raid rule.
- Like everything else it is derived from results. Its loot (pet snacks and trophies) goes in through `state.raidLoot`, never the ledger.
- The projector replays battles in an arena (`display.raid()` in app.js). Damage numbers can be hidden with the `raidNumbers` display setting.

**Art** (`app/src/js/art.js`): parametric SVG.
- `character()` layers unlocks by level, plus a teacher-set girl/boy look and a hair style.
- Auras grow per evolution stage. Animations are paused on teacher screens and run only on the projector, to limit idle CPU (see the comments in `styles.css`).
- `pet()` draws six species at five stages.

**Automatic updates** (`app/electron/updater.js`, `docs/auto-update-plan.md`):
- electron-updater pulls from GitHub Releases on `lowesitoo/classroomprototype`, in installed Windows builds only (off in development, tests and with `CQ_DATA_DIR`).
- Install-on-quit is enabled only after a verified `before-update` safety backup.
- Releases upload into a draft; `build/github-release.js finalize` publishes only when the installer, `.blockmap` and `latest.yml` are all present.

## Product rules to preserve

- The projector never shows raw scores, percentages or anything that singles out weak performers. The Class Record (term grades) is teacher-only.
- No penalties: absences never cost XP; corrections reverse visibly and never silently delete.
- Offline by design: the renderer's network access is blocked (CSP `connect-src 'none'` plus a main-process `onBeforeRequest` block). Only the updater, on its own session, goes online.
- All names in tests, screenshots and guides are fictional.

## Docs

`docs/` holds the plans and release notes (`phase-b-plan-final.md`, `release-0.2.0.md`, `auto-update-plan.md`).
- The teacher guide is generated from the real app. `docs/guide/content.js` is the single script for both the PDF and the narrated video, and `docs/guide/tour.test.js` takes the screenshots; see `docs/guide/README.md`.
- Generated guide files (PDF, MP4, shots, audio) are git-ignored.
