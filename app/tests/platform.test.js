// macOS adaptation: menu, projector display choice, plain-language file errors, safe backups and restores.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { menuTemplate, projectorDisplay, friendlyFileError } = require('../electron/platform.js');
const { createDataManager } = require('../electron/data-manager.js');

const roles = (items) => items.flatMap((i) => [i.role, ...(i.submenu ? roles(i.submenu) : [])]).filter(Boolean);

test('macOS gets a standard menu; Windows keeps no menu bar', () => {
  assert.equal(menuTemplate('win32', {}), null);
  assert.equal(menuTemplate('linux', {}), null);
  const m = menuTemplate('darwin', { appName: 'Classroom Quest', isDev: false, onOpenDisplay: () => 1, onOpenBackups: () => 1 });
  assert.deepEqual(m.map((x) => x.label || x.role), ['Classroom Quest', 'Edit', 'View', 'Window', 'help']);
  const r = roles(m);
  // Without these roles, ⌘C/⌘V/⌘X/⌘A/⌘Z do nothing in text fields on macOS, and ⌘Q doesn't quit.
  for (const role of ['quit', 'hide', 'undo', 'redo', 'cut', 'copy', 'paste', 'selectAll', 'minimize', 'close', 'togglefullscreen']) assert.ok(r.includes(role), role);
  assert.equal(r.includes('toggleDevTools'), false, 'no developer tools in the installed app');
  assert.ok(roles(menuTemplate('darwin', { isDev: true })).includes('toggleDevTools'));
  const display = m.find((x) => x.label === 'Window').submenu.find((x) => x.label === 'Classroom Display');
  assert.equal(display.accelerator, 'CmdOrCtrl+Shift+D');
  // Nothing in the menu uses the letters the score grid relies on (A, E, M, P, D, N) as a plain shortcut.
  const accels = JSON.stringify(m).match(/"accelerator":"[^"]+"/g) || [];
  for (const a of accels) assert.match(a, /Cmd|Ctrl/);
});

test('the projector goes to the display the teacher is not using', () => {
  const laptop = { id: 1 }, projector = { id: 7 };
  assert.equal(projectorDisplay([laptop, projector], 1), projector);
  assert.equal(projectorDisplay([laptop, projector], 7), laptop);
  assert.equal(projectorDisplay([laptop], 1), null, 'only the built-in display: a normal window');
  assert.equal(projectorDisplay([], 1), null);
});

test('file errors are explained in plain language', () => {
  assert.match(friendlyFileError({ code: 'ENOENT', message: 'x' }, 'save the backup'), /USB drive.*plugged in/);
  assert.match(friendlyFileError({ code: 'EIO', message: 'x' }), /isn't available/);
  assert.match(friendlyFileError({ message: 'disk I/O error' }), /isn't available/);
  assert.match(friendlyFileError({ code: 'ENOSPC' }), /drive is full/);
  assert.match(friendlyFileError({ message: 'database or disk is full' }), /drive is full/);
  assert.match(friendlyFileError({ code: 'EROFS' }), /read-only/);
  assert.match(friendlyFileError({ code: 'EACCES' }), /isn't allowed to use that folder/);
  assert.match(friendlyFileError({ message: 'weird' }, 'save the pupil list'), /^Couldn't save the pupil list: weird$/);
});

function ready() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cq-mac-'));
  const m = createDataManager({ dir });
  m.openLive();
  m.workspace.api.setupWorkspace({ requestId: 'mac-0001', teacherName: 'T', yearName: 'AY 2026–2027', gradeName: 'Grade 4', subjects: ['Math 4'], pupils: ['Ana Santos'] });
  return m;
}

test('a manual backup is only reported once it was written and read back; failures leave no file and keep the old one', () => {
  const m = ready();
  const usb = fs.mkdtempSync(path.join(os.tmpdir(), 'cq-usb-'));
  const dest = path.join(usb, 'class.cqbackup');
  m.exportTo(dest);
  assert.equal(require('../db/workspace.js').inspectFile(dest).ok, true);
  const good = fs.readFileSync(dest);
  // The destination can't be written (here: its "folder" is actually a file, as when a drive path goes stale).
  assert.throws(() => m.exportTo(path.join(dest, 'x', 'class.cqbackup')));
  // A write that produces a broken file is caught by the read-back check.
  const real = m.workspace.backupTo;
  m.workspace.backupTo = (p) => fs.writeFileSync(p, 'half a file');
  assert.throws(() => m.exportTo(dest), (e) => e.code === 'EVERIFY');
  m.workspace.backupTo = real;
  assert.deepEqual(fs.readFileSync(dest), good, 'the earlier good backup is untouched');
  assert.deepEqual(fs.readdirSync(usb).filter((f) => f.endsWith('.partial')), [], 'no half-written file left behind');
  assert.equal(m.backupStatus().external.path, dest, 'status still points at the last verified backup');
});

test('a failed daily backup leaves no file, so it is retried instead of being skipped for the day', () => {
  const m = ready();
  const real = m.workspace.backupTo;
  m.workspace.backupTo = (p) => fs.writeFileSync(p, 'junk');
  assert.throws(() => m.autoBackupIfDue());
  assert.deepEqual(m.listBackups('auto-'), []);
  m.workspace.backupTo = real;
  assert.ok(m.autoBackupIfDue(), 'retried and written');
  assert.equal(m.backupStatus().automatic.failures, 0);
});

test('an interrupted restore copy changes nothing', () => {
  const m = ready();
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cq-usb-')), 'class.cqbackup');
  m.exportTo(file);
  m.workspace.api.addPupils({ requestId: 'mac-0002', classId: m.workspace.api.getClassView().context.classId, pupils: ['Ben Cruz'] });
  const before = fs.readFileSync(m.paths.db);
  const backupsBefore = m.listBackups('before-').length;
  const realCopy = fs.copyFileSync;
  fs.copyFileSync = (src, dst) => { fs.writeFileSync(dst, fs.readFileSync(src).subarray(0, 4096)); }; // drive unplugged mid-copy
  let r;
  try { r = m.restoreFrom(file); } finally { fs.copyFileSync = realCopy; }
  assert.equal(r.ok, false);
  assert.match(r.error, /plugged in.*current data was not changed/);
  assert.deepEqual(fs.readFileSync(m.paths.db), before);
  assert.equal(m.listBackups('before-').length, backupsBefore, 'no safety copy needed: nothing was replaced');
  fs.copyFileSync = () => { throw Object.assign(new Error('no such file'), { code: 'ENOENT' }); };
  try { r = m.restoreFrom(file); } finally { fs.copyFileSync = realCopy; }
  assert.match(r.error, /isn't available.*current data was not changed/);
  assert.equal(m.workspace.api.getClassView().students.length, 2, 'workspace still open and unchanged');
});
