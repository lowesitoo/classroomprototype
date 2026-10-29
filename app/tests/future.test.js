// Acceptance criteria from docs/phase-b-plan-final.md that later milestones must turn into real tests.
// Recorded as pending (todo) so they appear in every run until implemented.
const test = require('node:test');

// M4 — year lifecycle and carry-over
test.todo('M4: complete a year (typed confirmation) → read-only; reopen is logged; year events append-only');
test.todo('M4: new-year wizard: carry over / CSV / fresh; cancel changes nothing; everyone starts at L1, 0 XP, 0 gold');
test.todo('M4: reopening and correcting year 1 leaves year 2 byte-identical (through the UI)');

// M5 — CSV pupil lists
test.todo('M5: versioned and two-column CSV import with preview; possible duplicates never merged; no academic data imported');

// M6 / M7 — backup UX and release
test.todo('M6: backup-failure banner after two consecutive failures; older-backup confirmation through the UI');
test.todo('M7: restore on a second Windows profile; migration rehearsal on copies of real 0.1.x data folders');
