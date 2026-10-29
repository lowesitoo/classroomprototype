// Requirements fixed in Phase A for later phases. Recorded as pending (todo) tests so they
// show up in every test run until they are implemented. See docs/data-model-v2.md.
const test = require('node:test');

// Phase B — data model v2 migration
test.todo('v1 → v2 migration of the v0.1.0 fixture keeps every pupil, result and per-pupil XP/gold total');
test.todo('v1 → v2 migration of a synthetic ~600-pupil database completes and verifies totals');
test.todo('v1 → v2 migration failing at any step leaves the file at format 1 and usable');
test.todo('a format-1 backup restores into a format-2 app (migrated on open, with pre-migration copy)');
test.todo('teacher assignments: Teacher A Math for Grades 2–4 and Teacher B English for Grades 2–4 share the same pupil rows');
test.todo('reassignment ends the old assignment; historical assessments keep their original teacher');
test.todo('pupil changing section keeps all XP, badges and history (enrollment dated, not copied)');

// Phase C — Level 100
test.todo('level 1–100 thresholds follow the documented curve; requirement increases every level');
test.todo('level migration never lowers any pupil\'s level (all XP values 0…3,200 on the old scale)');
test.todo('peak appearance level converts from the 1–10 scale without losing any unlocked look');
test.todo('old save reports keep their level numbers (levelScale 1); new ones are levelScale 2');

// Phase E — team quests
test.todo('group score rewards each present member once; re-saving or editing never duplicates');
test.todo('absent group members get no reward and no penalty; changing teams later rewrites nothing');
