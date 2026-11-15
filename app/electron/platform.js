/*
 * Platform helpers for the main process, kept free of Electron imports so they can be unit-tested
 * on any computer (tests/platform.test.js).
 */
'use strict';

/**
 * Application menu template. macOS needs a real menu: without an Edit menu, ⌘C / ⌘V / ⌘X / ⌘A / ⌘Z
 * don't work in text fields, and without the app menu there is no ⌘Q. Windows keeps no menu bar
 * (returns null), as before.
 */
function menuTemplate(platform, opts) {
  if (platform !== 'darwin') return null;
  const o = opts || {};
  const name = o.appName || 'Classroom Quest';
  const view = [
    { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' },
    { type: 'separator' },
    { role: 'togglefullscreen' },
  ];
  if (o.isDev) view.push({ type: 'separator' }, { role: 'toggleDevTools' });
  return [
    { label: name, submenu: [
      { role: 'about', label: `About ${name}` },
      { type: 'separator' },
      { role: 'hide', label: `Hide ${name}` }, { role: 'hideOthers' }, { role: 'unhide' },
      { type: 'separator' },
      { role: 'quit', label: `Quit ${name}` },
    ] },
    { label: 'Edit', submenu: [
      { role: 'undo' }, { role: 'redo' },
      { type: 'separator' },
      { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'pasteAndMatchStyle' }, { role: 'delete' }, { role: 'selectAll' },
    ] },
    { label: 'View', submenu: view },
    { label: 'Window', submenu: [
      { role: 'minimize' }, { role: 'zoom' },
      ...(o.onOpenDisplay ? [{ type: 'separator' }, { label: 'Classroom Display', accelerator: 'CmdOrCtrl+Shift+D', click: o.onOpenDisplay }] : []),
      { type: 'separator' },
      { role: 'front' },
      { role: 'close' },
    ] },
    { role: 'help', submenu: [
      ...(o.onOpenBackups ? [{ label: 'Open the Backups Folder', click: o.onOpenBackups }] : []),
    ] },
  ];
}

/**
 * Where the projector window should go: the first display that isn't the one the teacher's
 * window is on (a MacBook Neo drives at most one external display), or null when there is none.
 */
function projectorDisplay(displays, teacherDisplayId) {
  return (displays || []).find((d) => d.id !== teacherDisplayId) || null;
}

/**
 * A plain-language message for a file error while saving a backup or pupil list, or restoring.
 * Covers a USB drive that was unplugged, is full, is read-only, or a folder the app may not use.
 */
function friendlyFileError(err, action) {
  const what = action || 'save the file';
  const code = err && err.code;
  const raw = String((err && err.message) || err || '');
  if (code === 'ENOSPC' || /SQLITE_FULL|disk is full|database or disk is full/i.test(raw)) return `Couldn't ${what}: the drive is full. Free some space or choose another drive.`;
  if (code === 'EROFS') return `Couldn't ${what}: the drive is read-only. Choose another drive or folder.`;
  if (code === 'EACCES' || code === 'EPERM') return `Couldn't ${what}: Classroom Quest isn't allowed to use that folder. Choose another folder, such as Documents or a USB drive.`;
  if (code === 'ENOENT' || code === 'ENODEV' || code === 'ENXIO' || code === 'EIO' || /SQLITE_IOERR|SQLITE_CANTOPEN|disk I\/O error|unable to open/i.test(raw)) {
    return `Couldn't ${what}: the drive or folder isn't available. If it's a USB drive, check that it's plugged in, then try again.`;
  }
  return `Couldn't ${what}: ${raw || 'unknown error'}`;
}

module.exports = { menuTemplate, projectorDisplay, friendlyFileError };
