/*
 * Electron main process: windows, the local SQLite database, and backups.
 * Everything stays on this computer; the app makes no network requests.
 */
'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, screen, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const Store = require('../db/store.js');

// Developers/tests can point the app at a throwaway data folder.
if (process.env.CQ_DATA_DIR) app.setPath('userData', path.resolve(process.env.CQ_DATA_DIR));
if (!app.requestSingleInstanceLock()) app.quit();

const INDEX = path.join(__dirname, '..', 'src', 'index.html');
const PRELOAD = path.join(__dirname, 'preload.js');
const KEEP_AUTO_BACKUPS = 14;
const KEEP_SAFETY_BACKUPS = 5;

let paths, store, mainWin, displayWin;

// ---- paths + small settings file -------------------------------------------------
function initPaths() {
  const dir = app.getPath('userData'); // %APPDATA%\Classroom Quest
  paths = {
    dir,
    db: path.join(dir, 'classroom-quest.db'),
    backups: path.join(dir, 'backups'),
    settings: path.join(dir, 'settings.json'),
  };
}
function readSettings() {
  try { return JSON.parse(fs.readFileSync(paths.settings, 'utf8')); } catch (e) { return {}; }
}
function writeSettings(patch) {
  fs.writeFileSync(paths.settings, JSON.stringify(Object.assign(readSettings(), patch), null, 2));
}
const today = () => new Date().toISOString().slice(0, 10);
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

// ---- backups -----------------------------------------------------------------------
function listBackups(prefix) {
  if (!fs.existsSync(paths.backups)) return [];
  return fs.readdirSync(paths.backups)
    .filter((f) => f.startsWith(prefix) && f.endsWith('.cqbackup'))
    .map((f) => { const st = fs.statSync(path.join(paths.backups, f)); return { name: f, at: st.mtime.toISOString(), size: st.size }; })
    .sort((a, b) => (a.at < b.at ? 1 : -1));
}
function prune(prefix, keep) {
  for (const b of listBackups(prefix).slice(keep)) fs.unlinkSync(path.join(paths.backups, b.name));
}
function autoBackupIfDue() {
  if (store.isEmpty()) return;
  const file = path.join(paths.backups, `auto-${today()}.cqbackup`);
  if (fs.existsSync(file)) return;
  store.backupTo(file);
  prune('auto-', KEEP_AUTO_BACKUPS);
}
function safetyBackup(reason) {
  if (store.isEmpty()) return null;
  const file = path.join(paths.backups, `before-${reason}-${stamp()}.cqbackup`);
  store.backupTo(file);
  prune('before-', KEEP_SAFETY_BACKUPS);
  return file;
}

/** Replace the live database with `file` (already validated), keeping a safety copy first. */
function replaceDatabase(file) {
  safetyBackup('restore');
  store.close();
  fs.copyFileSync(file, paths.db);
  store = Store.open(paths.db);
  broadcast('state:changed', null);
}

// ---- windows -------------------------------------------------------------------------
const webPreferences = { preload: PRELOAD, contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false };

function harden(win) {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (ev, url) => { if (!url.startsWith('file://')) ev.preventDefault(); });
  if (!app.isPackaged) {
    win.webContents.on('before-input-event', (ev, input) => {
      if (input.control && input.shift && input.key.toLowerCase() === 'i') win.webContents.toggleDevTools();
    });
  }
}

function createMainWindow() {
  mainWin = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1024, minHeight: 680, show: false,
    title: 'Classroom Quest', backgroundColor: '#f5efe2', webPreferences,
  });
  harden(mainWin);
  mainWin.loadFile(INDEX, { hash: '/dashboard' });
  mainWin.once('ready-to-show', () => { mainWin.maximize(); mainWin.show(); });
  mainWin.on('closed', () => {
    mainWin = null;
    if (displayWin && !displayWin.isDestroyed()) displayWin.close();
  });
}

/** Projector window: goes full screen on a second display if one is connected. */
function openDisplayWindow() {
  if (displayWin && !displayWin.isDestroyed()) { displayWin.show(); displayWin.focus(); return; }
  const here = screen.getDisplayMatching(mainWin.getBounds());
  const other = screen.getAllDisplays().find((d) => d.id !== here.id);
  const b = (other || here).workArea;
  displayWin = new BrowserWindow({
    x: b.x + 40, y: b.y + 40, width: Math.min(1280, b.width - 80), height: Math.min(800, b.height - 80),
    title: 'Classroom Quest — Classroom Display', backgroundColor: '#140f33', autoHideMenuBar: true, webPreferences,
  });
  harden(displayWin);
  displayWin.loadFile(INDEX, { hash: '/display', query: { window: 'display' } });
  if (other) displayWin.once('ready-to-show', () => displayWin.setFullScreen(true));
  displayWin.on('closed', () => { displayWin = null; });
}

function broadcast(channel, exceptContents) {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed() && w.webContents !== exceptContents) w.webContents.send(channel);
  }
}
const parentOf = (ev) => BrowserWindow.fromWebContents(ev.sender) || mainWin;

// ---- IPC -------------------------------------------------------------------------------
function registerIpc() {
  ipcMain.handle('state:load', () => store.load());
  ipcMain.handle('state:save', (ev, state) => {
    store.save(state);
    broadcast('state:changed', ev.sender);
    return true;
  });

  ipcMain.handle('backup:info', () => {
    const s = readSettings();
    return {
      dbFile: paths.db, backupDir: paths.backups,
      lastExportAt: s.lastExportAt || null, lastExportPath: s.lastExportPath || null,
      auto: listBackups('auto-'), safety: listBackups('before-'),
    };
  });

  ipcMain.handle('backup:export', async (ev) => {
    const res = await dialog.showSaveDialog(parentOf(ev), {
      title: 'Save a backup of your class',
      defaultPath: path.join(app.getPath('documents'), `Classroom Quest backup ${today()}.cqbackup`),
      filters: [{ name: 'Classroom Quest backup', extensions: ['cqbackup'] }],
    });
    if (res.canceled || !res.filePath) return { ok: false, canceled: true };
    store.backupTo(res.filePath);
    writeSettings({ lastExportAt: new Date().toISOString(), lastExportPath: res.filePath });
    return { ok: true, path: res.filePath };
  });

  async function confirmRestore(win, file) {
    const info = Store.inspectBackup(file);
    if (!info.ok) { await dialog.showMessageBox(win, { type: 'error', title: 'Cannot restore', message: info.error }); return false; }
    const r = await dialog.showMessageBox(win, {
      type: 'warning', buttons: ['Restore backup', 'Cancel'], defaultId: 1, cancelId: 1, title: 'Restore backup?',
      message: 'Replace your current class data with this backup?',
      detail: `${path.basename(file)}\n${info.students} pupils · ${info.assessments} assessments · ${info.ledger} reward entries\n\n` +
        'Your current data is saved first as a safety backup, so this can be undone.',
    });
    return r.response === 0;
  }

  ipcMain.handle('backup:restoreFile', async (ev) => {
    const win = parentOf(ev);
    const res = await dialog.showOpenDialog(win, {
      title: 'Choose a Classroom Quest backup', properties: ['openFile'],
      filters: [{ name: 'Classroom Quest backup', extensions: ['cqbackup', 'db'] }],
    });
    if (res.canceled || !res.filePaths[0]) return { ok: false, canceled: true };
    if (!(await confirmRestore(win, res.filePaths[0]))) return { ok: false, canceled: true };
    replaceDatabase(res.filePaths[0]);
    return { ok: true };
  });

  ipcMain.handle('backup:restoreLocal', async (ev, name) => {
    const file = path.join(paths.backups, path.basename(String(name)));
    if (!fs.existsSync(file)) return { ok: false, error: 'Backup not found' };
    if (!(await confirmRestore(parentOf(ev), file))) return { ok: false, canceled: true };
    replaceDatabase(file);
    return { ok: true };
  });

  ipcMain.handle('backup:openFolder', () => {
    fs.mkdirSync(paths.backups, { recursive: true });
    return shell.openPath(paths.backups);
  });

  ipcMain.handle('demo:reset', async (ev) => {
    const r = await dialog.showMessageBox(parentOf(ev), {
      type: 'warning', buttons: ['Reset to demo class', 'Cancel'], defaultId: 1, cancelId: 1, title: 'Reset demo data?',
      message: 'Replace all class data with the fictional demo class?',
      detail: 'Your current data is saved first as a safety backup in the backups folder.',
    });
    if (r.response !== 0) return false;
    safetyBackup('reset');
    store.close();
    fs.unlinkSync(paths.db);
    store = Store.open(paths.db);
    return true; // the renderer seeds the demo class and saves it
  });

  ipcMain.handle('display:open', () => { openDisplayWindow(); return true; });
}

// ---- lifecycle --------------------------------------------------------------------------
app.on('second-instance', () => {
  if (mainWin) { if (mainWin.isMinimized()) mainWin.restore(); mainWin.focus(); }
});

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  initPaths();
  store = Store.open(paths.db);
  registerIpc();
  try { autoBackupIfDue(); } catch (e) { console.error('Auto backup failed:', e); }
  setInterval(() => { try { autoBackupIfDue(); } catch (e) { console.error('Auto backup failed:', e); } }, 60 * 60 * 1000);
  createMainWindow();
});

app.on('window-all-closed', () => {
  try { autoBackupIfDue(); } catch (e) { /* best effort */ }
  if (store) store.close();
  app.quit();
});
