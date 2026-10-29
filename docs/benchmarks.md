# Score-entry performance (Phase A)

**Reproduce:** run `cd app && npm run bench`. The baseline column comes from running the same script in a git worktree of tag `v0.1.0-baseline`, in the same session.

**Synthetic school (`app/bench/synthetic.js`):** deterministic, fictional pupils.

| Measure | Value |
|---|---|
| Pupils | 594 (18 sections × 33) |
| Assessments | 4,788 (38 weeks × [4 scored + 3 activities] per section) |
| Results | 158,004 |
| Ledger rows | 175,621 |
| Database size | 52.9 MB |

The current app has a single class, so the whole school is one class whose assessments each have results for one section.

**Machine:** AMD Ryzen 7 9800X3D, Windows 11, Node 26.10 (the app's Electron 45 ships Node 24.22). Figures are medians of 5 runs (3 for load), in milliseconds.

| Operation (what the app does) | v0.1.0 baseline | Phase A | Target |
|---|---:|---:|---:|
| Score-entry preview, per keystroke (`computeTargets`) | 178 | **10.4** | < 16 ✅ |
| Reward processing after saving one corrected score (`reconcile`) | 1,194 | **23.6** | — |
| Draft autosave: data sent between app processes, per keystroke | 230 (whole state) | **< 0.1** (draft only) | — |
| Draft autosave: database write, per keystroke | 466 (full rewrite) | **< 0.1** (one row) | — |
| Saving one assessment's results: database write | 562 (full rewrite) | **1.8** | — |
| **Save total** (reward processing + DB write) | ≈ 1,756 | **≈ 25** | < 100 ✅ |
| **Per-keystroke total** (preview + autosave) | ≈ 874 | **≈ 10.5** | < 16 ✅ |
| Loading the whole database (app start, or reload after another window saves) | 688 | 722 | — (unchanged) |

## What these numbers do not cover
- **UI painting.** Rendering the grid (DOM updates) isn't included. The single-class UI would render all 594 rows. Phase B scopes the grid to one section (about 33 rows).
- **Loading time is unchanged.** It's about 0.7 s at this scale. It happens at start-up, and in the *other* window after a non-draft save (for example the projector reloading after scores are saved). Draft autosaves no longer trigger it. Incremental reload is a possible later improvement.
- **The one-time full reward pass** over a whole imported year takes 22 s here (34.5 s in the baseline, where a single call over the whole year crashed; see below). The app never does this during normal use.

## Defect found by the benchmark (fixed)
Reconciling a very large history in one call crashed with `RangeError: Maximum call stack size exceeded`: `ledger.push.apply(...)` hits JavaScript's argument limit with about 100,000+ rows. Normal saves never got near it, but a first reward pass over imported data would have. A regression test now posts more than 50,000 rows in a single reconcile.
