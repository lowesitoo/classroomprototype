// Acceptance criteria from docs/phase-b-plan-final.md that later milestones must turn into real tests.
// Recorded as pending (todo) so they appear in every run until implemented.
const test = require('node:test');

// M5 — CSV pupil lists
test.todo('M5: versioned and two-column CSV import with preview; possible duplicates never merged; no academic data imported');

// M6 / M7 — backup UX and release
test.todo('M6: backup-failure banner after two consecutive failures; older-backup confirmation through the UI');
test.todo('M7: restore on a second Windows profile; migration rehearsal on copies of real 0.1.x data folders');
