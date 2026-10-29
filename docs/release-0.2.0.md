# Classroom Quest 0.2.0 — release notes and verification

**Date:** 30 October 2026 · **Installer:** `app/dist/Classroom Quest Setup 0.2.0.exe` (per-user NSIS, unsigned) · SHA-256 `8bfc34fb514fa26c1fe5f5c328bd9225a4c08031c5b46ad087f7ce0eeba94e52`

Phase B is complete: every milestone in `phase-b-plan-final.md` (M1–M7) is implemented and merged into `main`. The installer has **not** been installed over the teacher copy on this computer.

## What 0.2.0 is

A local-only, offline Windows app with one database per Windows account: **Teacher → Academic Year → Grade → optional Section → Subjects → Assessments → Results**. The main process owns every write and all reward calculation; the screens can't send XP, gold or ledger rows.

| Milestone | Delivered |
|---|---|
| M1 | Format 2 schema, trusted data layer, empty first start, reviewed staged migration of 0.1 data |
| M2 | Context bar (year + class always visible); Classes & Pupils: years, grades, sections, subjects, pupils, enrollment, audited class moves, leaving |
| M3 | Assessment details; archive / restore / delete-draft (archived results stay visible); XP by subject, one level per year; projector read model with no score fields, other requests refused |
| M4 | Complete a year (typed name, drafts), read-only completed years, reopen with reason; new-year wizard (copy structure, carry over, CSV, or fresh); History |
| M5 | CSV pupil lists: export (identity only), reviewed import with New / Already here / Possible duplicate / Already enrolled / Invalid; nothing overwritten, nothing academic created |
| M6 | Red banner on every screen after two failed automatic backups; Check data after every restore; clean-install restore verified |
| M7 | All suites on the packaged app, offline enforced (CSP + main-process block), fuses verified, migration rehearsal, docs; fix: stable pupil order |

## Automated verification (all on this build)

| Suite | Result |
|---|---|
| Unit (`npm test`) | **109 pass, 0 fail**, 0 pending |
| Browser demo (`node --test tests/` at the repository root) | **10/10**; demo files pinned by SHA-256 and unchanged |
| Journeys (`npm run test:journeys`) | **15/15** on the real app, the real demo and the **packaged** build |
| Packaged archive | contains no demo pupils, seed code or tests |
| Hardening fuses on the built exe | RunAsNode off, NODE_OPTIONS off, --inspect off, app.asar only, asar integrity on, cookie encryption on |

The packaged journey covers: setup through the form, keyboard score entry, re-save without duplicate rewards, CSV import, the projector (no score fields; teacher data refused), path traversal and unknown requests refused, network requests refused, the new-year wizard with carry-over, completing a year, and a restart with everything persisted plus a daily backup.

## Migration rehearsal (copy of a real 0.1.x data folder)

The 0.1 database on this computer (`%APPDATA%\Classroom Quest\classroom-quest.db`) was **copied** to a temporary folder and migrated there; the original was only read and its SHA-256 was identical afterwards. That folder holds the 0.1 demo class (fictional), recognised as such.

| Check | Before | After |
|---|---|---|
| Pupils / enrollments | 16 / 16 | 16 / 16 |
| Assessments / results | 15 / 205 | 15 / 205 |
| Ledger rows / badges | 270 / 67 | 270 / 67 |
| Total XP / gold | 17,839 / 1,428 | 17,839 / 1,428 |
| Check data | — | 0 issues |
| Original kept + pre-migration backup | — | yes + yes |
| New save after migration | — | rewards once; re-save adds nothing |

## Manual checks still to do (can't be automated here)

1. **Second Windows profile:** install 0.2.0 → setup → enter scores → back up to a USB drive → restore on the other profile → uninstall → confirm the data folder is kept.
2. **Real Windows dialogs:** click through Save (backup, pupil list) and Open (restore) once; the journeys answer them through the test seam.
3. **Upgrade over 0.1.1** on a spare account with real 0.1 data: the Migration Review appears, numbers match, and 0.1.1 refuses the migrated file without damaging it.
4. **SmartScreen:** the unsigned installer shows "Windows protected your PC" → More info → Run anyway.
5. **Excel:** open an exported pupil list; names with accents and "Dela Cruz, Jr." look right.

## Known limitations

- Unsigned installer, no auto-update.
- **Not encrypted:** the database, backups and CSV files can be read by anyone with access to the Windows account, the disk or the file. Use a Windows password and Device Encryption/BitLocker where available.
- Level 10 is the top level; Level 100 (rules version 2) is Phase C.
- No git remote is configured, so nothing has been pushed.
