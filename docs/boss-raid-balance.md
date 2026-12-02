# Term Boss: balance and simulation

**Rule:** if the class **averages about 85% over the term**, it defeats the boss, near the end of the term. A class around 80% does not.

## How damage works

- **Every graded assessment is a battle.** Its **power** is its share of the subject's term grade, out of 100 points, ÷ 10, using the subject's DepEd weights (DO 015, s. 2026).
  - Written Work and Performance Tasks split their share over the **planned count per subject per term** (default 4 and 2; the teacher sets it on the dashboard boss card), or over the actual count if it's higher.
  - Math, 20/50/30: Written Work 0.5 each · Performance Task 2.5 each · Summative Test 0.9 · Term Exam 1.2. A full term adds up to power 10 per subject.
- **Hit** = 1.2 × score %, never below 20 (showing up counts). 95%+ is a **critical hit** (×1.2; a Mage ×1.6).
  - A smooth hit (rather than score bands) makes damage follow the class **average**, however spread out the class is.
- **Bonuses:**
  - Power Surge: +20 for beating your own last result in that subject and kind of assessment by 5+ points.
  - Healer Rally: up to +10 for classmates under 75%.
  - Ranger Mark: up to +15% for everyone.
  - Knight Guard: up to +5% for the next battle.
  - Brawler Combo: +10% per other strong Brawler.
  - Level and pet strength: up to +12%.
  - Shield Break: ×1.25 for everyone when 80% of the pupils who took it passed (rounded down; 75% with an Inventor's Gadget).
- **Mark, Rally and Guard scale with the share of those characters who scored 85%+, not their number,** so class size doesn't change the outcome. The level/pet bonus is kept small so the number of subjects feeding XP doesn't decide the fight.
- **HP** = pupils × subjects × 10 × `RAID.TARGET` (156).
- **Damage per battle** = hit × multipliers × power.

## Simulation (`app/bench/raid-sim.js`)

The simulator builds random classes and gives each one a full term for every subject: 4 Written Works, 2 Performance Tasks, ST1, ST2 and the Term Exam, with about 3% absences. Each pupil's ability is drawn around the class average (between-pupil spread), and each result around the pupil's ability (week-to-week noise). XP, levels and pets come from the real reward engine (`E.reconcile`). 50 classes per row, `TARGET` 156.

| Scenario | ~80% class | ~82% | ~84% | **~85%** | ~86% | ~88% |
|---|---|---|---|---|---|---|
| Steady class (everyone near the average), 30 pupils, 5 subjects | 0% | 0% | 12% | **98%** | 100% | 100% |
| Normal class (spread 6, noise 8), 30 pupils, 5 subjects | 0% | 16% | 72% | **98%** | 98% | 100% |
| Widely spread class (spread 10, noise 10) | 4% | 10–44% | 84% | **88%** | 94% | 100% |
| Teacher who records one subject | 0% | 12% | 48% | **68–86%** | 100% (87.6%) | 100% |
| Small class (12 pupils) | 4% | 20% | 54% | **84–94%** | 100% (87.5%) | 100% |
| Lighter schedule (2 WW, 1 PT; plan set to match) | 0% | 8% | 64% | **88–100%** | 100% | 100% |

- **Timing:** winning classes land the final blow at about **90–98% of the way through the term**, usually during Summative Test 2 or the Term Exam, so the boss stays a threat all term.
- **Shield Break:** happens in about 98% of battles for an 85% class and about 55% for an 80% class, so a struggling group visibly holds the class back.

**Known edges:**
- A **teacher who records only one subject** has a slightly harder boss: less XP means slightly smaller level/pet bonuses.
- A **very small class with one subject** (6 pupils) sits near 50% at 85%.
- If a teacher gives **fewer assessments than planned** without updating the plan, the boss is harder, because the missing assessments' power is never dealt. The dashboard card asks for the plan for this reason.

Re-run after changing any rule:

```bash
cd app
SUBJ=5 SPREAD=6 NOISE=8 node bench/raid-sim.js 156 50 30 full
```
