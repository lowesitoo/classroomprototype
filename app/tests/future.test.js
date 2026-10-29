// Acceptance criteria from docs/phase-b-plan-final.md that later milestones must turn into real tests.
// Recorded as pending (todo) so they appear in every run until implemented.
const test = require('node:test');

// M2 — workspace and class management
test.todo('M2: create, open, switch and rename academic years; the active year and class are always visible');
test.todo('M2: adding a second class to a grade asks for names; renaming changes no records');
test.todo('M2: pupils can be created, edited and archived; enrollment one class per pupil per year (UI)');
test.todo('M2: mid-year class move and leaving through the UI write an audit record and no reward rows (D11)');

// M3 — assessments, progression, projector
test.todo('M3: archive / restore / delete-draft from the UI; archived results stay visible to the teacher');
test.todo('M3: per-subject XP breakdown in the teacher view; one level per pupil per year');
test.todo('M3: projector reads a dedicated display payload without any score fields');

// M4 — year lifecycle and carry-over
test.todo('M4: complete a year (typed confirmation) → read-only; reopen is logged; year events append-only');
test.todo('M4: new-year wizard: carry over / CSV / fresh; cancel changes nothing; everyone starts at L1, 0 XP, 0 gold');
test.todo('M4: reopening and correcting year 1 leaves year 2 byte-identical (through the UI)');

// M5 — CSV pupil lists
test.todo('M5: versioned and two-column CSV import with preview; possible duplicates never merged; no academic data imported');

// M6 / M7 — backup UX and release
test.todo('M6: backup-failure banner after two consecutive failures; older-backup confirmation through the UI');
test.todo('M7: restore on a second Windows profile; migration rehearsal on copies of real 0.1.x data folders');
