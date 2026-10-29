# Classroom Quest — concept prototype

A clickable concept demo of a **teacher-operated, RPG-style academic tracking and reward system** for elementary classrooms. The teacher enters results; the system turns them into XP, gold, levels, badges and evolving characters, then shows progress on a projector. Pupils never use the app.

> **Windows desktop app:** the installable build (Electron + local SQLite) lives in [`app/`](app/README.md). This root folder stays the browser demo deployed to Vercel.
>
> **Shared code:** `js/engine.js`, `js/data.js` and `js/art.js` are **copies** of `app/src/js/`. Edit them there, then run `npm run sync-demo` in `app/`; a test fails if they drift. Design docs are in [`docs/`](docs/).

> "Classroom Quest" is a placeholder name. This prototype exists so product and engineering can agree on the experience before production work starts. It is **not** production code.

## Run it

No install and no build step. You need a modern browser; Node (any recent version) is only needed for the local server and the tests.

```bash
node serve.js
```

Then open <http://localhost:5173>. Opening `index.html` directly from disk also works.

Run the reward-engine tests:

```bash
node --test tests/
```

**Before a demo**, click **Reset demo data** (sidebar, bottom) to return to the initial fictional class.

## Suggested demo path (≈5 minutes)

1. **Teacher Dashboard**: class overview, the class quest, pending assessments, recent level-ups and badges, excellence and improvement, and a private "check in with" list.
2. **Quick Score Entry**: pick *Math Quiz 4 · Fractions*.
   - Type a few scores and press <kbd>Enter</kbd> to move down.
   - Press <kbd>A</kbd> to mark a pupil absent.
   - Type `25` to see the out-of-range validation.
   - Then click **Fill demo scores** and save.
3. **Automatic Rewards**: what the save produced:
   - XP and gold
   - improvements and personal bests
   - Math Explorer badges
   - 5 level-ups with before/after art and new appearances
   - the per-pupil ledger
4. Click **Save same results again**. The engine posts **0 entries** and reports results as "already rewarded".
5. Click **Correct a score**, change Theo's 18 to 12, and save. The ledger gets a −8 XP adjustment plus visible reversals of his improvement and personal-best bonuses. Nothing is deleted.
6. Open *Spelling Test 3* and type a score for Omar (make-up pending). The status flips to *Make-up done*. He earns the normal reward once and the **Persistent Hero** badge.
7. **Character Progression**: filter by Academic / Rising stars, then open a hero. You'll see:
   - their evolution track and level road (unlocks per level)
   - all badges, earned and locked
   - their reward history
   - a teacher-assigned character switcher
8. **Classroom Display**: a full-screen projector view. A celebration plays automatically for the latest save. Use the bottom toolbar to:
   - toggle the leaderboard
   - cycle names (full / first + initial / hidden)
   - replay the celebration
   - go full screen

## What's in the box

| File | Purpose |
|---|---|
| `index.html` | App shell and sidebar navigation |
| `js/engine.js` | **Reward engine.** Pure functions with no DOM. Holds the rules, levels, unlocks, achievements, `computeTargets()` and `reconcile()`. |
| `js/data.js` | Fictional class: 16 pupils and 15 assessments in a readable score matrix. Replays history through the engine. |
| `js/art.js` | Parametric SVG characters: 6 archetypes, with layers unlocked by level. Also coin, XP and badge icons. |
| `js/app.js` | The five screens and the hash router |
| `css/styles.css` | Visual design: light parchment/indigo for the teacher, dark for the projector |
| `tests/engine.test.js` | Engine tests: boundaries, validation, absences, re-save, edit, reversal, demo seed |
| `serve.js` | 20-line zero-dependency static server |

There are no dependencies. Fonts load from Google Fonts and fall back to system fonts when offline.

## How the reward engine works

- **Base XP** = `10 + round(40 × score%)`, which gives 10–50 XP. Score % is capped to the 0–100% range.
- **Gold bands**:

  | Score | Coins |
  |---|---|
  | <50% | 1 |
  | 50–69% | 2 |
  | 70–84% | 3 |
  | 85–94% | 4 |
  | ≥95% | 5 |

- **Improvement**: +5 XP and +1 gold when the score is ≥10 points above the most recent *comparable* result. Comparable means the same subject and the same category.
- **Personal best**: +5 XP for a new best in that subject/category.
- **Completion activities**: +5 XP each.
- **Achievements** are one-time. Badges for events that already pay a bonus (*Getting Stronger*, *Personal Best*) are badge-only, so the same event is not rewarded twice.
- **No penalties.** Absent, excused, make-up pending and not-assessed results earn nothing and remove nothing, and they are excluded from improvement comparisons.
- **Duplicate protection.** Every reward has a stable key: `res:<assessment>:<pupil>:<base|improve|pb|activity>`. On each save, `reconcile()` recomputes what every result *should* be worth and compares it with the ledger, then posts only the difference:
  - an **award** for a new reward
  - an **adjustment** when a reward's value changed
  - a **reversal** when a reward no longer applies

  Re-saving therefore posts nothing, and editing a score never grants a second full reward.
- **Levels** use the 10 cumulative thresholds from the project doc (100, 250, … 3,200 XP). **Appearance unlocks are kept** even if a later correction lowers XP.

All values live in `RULES`, `LEVELS`, `UNLOCKS` and `ACHIEVEMENTS` at the top of `js/engine.js`. They are prototype defaults, not final requirements.

## What is simulated

- All data is fictional and lives in the browser: in memory, mirrored to `localStorage`. **Reset demo data** restores the seed.
- "Term 1 progress imported" is a demo-only ledger entry per pupil. It gives the class a realistic spread of levels (1–10).
- Saving runs the real engine locally; there is no server.
- Score-entry drafts autosave locally, so you can switch assessments and come back.

## Not built (by design or still to do)

**Out of scope for this prototype:**

- Authentication, roles, a backend, a database, multiple classes or teachers, hosting, billing.
- An editable rules UI. Rules are edited in code.
- Class/student management screens (create, edit, archive, import).
- Assessment templates and filters by subject or date.
- Data export and reports.
- A shop or inventory for spending gold. Gold accumulates, but nothing can be bought yet.
- Manual bonus XP with a reason.
- Team goals beyond the single class quest.
- Undo and an editable audit trail. The ledger is visible but read-only.

**Known limitations:**

- Keyboard entry covers Enter/↑/↓ and the status letters. Spreadsheet paste fills the score column downward, but it only accepts numbers or status letters.
- Changing the max score is only allowed before the first save. It is locked afterwards to keep comparisons valid; production needs a rule for this.
- Corrections recompute downstream improvement bonuses automatically, but badges already earned are never revoked. That is a product decision to confirm.
- Improvement and personal-best bonuses can stack on the same result (+10 XP). Decide whether that counts as the "same event".
- A present pupil with a score of 0 earns the 10 XP participation component. Production should require explicit "attempted" confirmation, as the spec suggests.
- Character art is placeholder vector art: one parametric body with archetype hats and gear. It shows the evolution concept but is not final artwork.
- The display is designed for 16:9 / 16:10 projectors at 1280px wide or more. Below 1200px it scrolls instead of fitting one screen.
- Not yet tested with screen readers, and not formally contrast-checked.

## Open questions this prototype surfaces

- Should the leaderboard be on by default? It is currently on, based on recent XP, and shows the top 5 only.
- Should the "Hall of Excellence" exist, given it implicitly reflects grades? Thresholds are teacher-only.
- How many evolution stages are affordable to illustrate? Currently 5 stages and 9 per-level unlocks.
- Should gold be visible on the projector? It is currently shown only on the teacher screens.
