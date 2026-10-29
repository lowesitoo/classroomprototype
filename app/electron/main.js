/*
 * Electron main process: windows, the local SQLite database, and backups.
 * Everything stays on this computer; the app makes no network requests.
 */
'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, screen, Menu, session } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const Store = require('../db/store.js');
const { createDataManager } = require('./backup.js');

// Developers/tests can point the app at a throwaway data folder.
if (process.env.CQ_DATA_DIR) app.setPath('userData', path.resolve(process.env.CQ_DATA_DIR));
if (!app.requestSingleInstanceLock()) app.quit();

const INDEX = path.join(__dirname, '..', 'src', 'index.html');
const INDEX_URL = pathToFileURL(INDEX).href; // file:///…/src/index.html
const PRELOAD = path.join(__dirname, 'preload.js');

// Journey tests drive native dialogs through a JSON file. Never active in the installed app.
const TEST_AUTOMATION = !app.isPackaged && process.env.CQ_TEST_AUTOMATION === '1';

let data, mainWin, displayWin;
const today = () => new Date().toISOString().slice(0, 10);

// ---- dialogs (with a test seam) ------------------------------------------------------
function testAnswers() {
  try { return JSON.parse(fs.readFileSync(process.env.CQ_TEST_DIALOG_FILE, 'utf8')); } catch (e) { return {}; }
}
const ask = {
  async save(win, options) {
    if (TEST_AUTOMATION) { const t = testAnswers(); return t.savePath ? { canceled: false, filePath: t.savePath } : { canceled: true }; }
    return dialog.showSaveDialog(win, options);
  },
  async open(win, options) {
    if (TEST_AUTOMATION) { const t = testAnswers(); return t.openPath ? { canceled: false, filePaths: [t.openPath] } : { canceled: true, filePaths: [] }; }
    return dialog.showOpenDialog(win, options);
  },
  async message(win, options) {
    if (TEST_AUTOMATION) { console.log('[dialog] ' + options.message); return { response: options.cancelId === undefined ? 0 : (testAnswers().confirm === false ? options.cancelId : 0) }; }
    return dialog.showMessageBox(win, options);
  },
  messageSync(options) {
    if (TEST_AUTOMATION) { console.log('[dialog] ' + options.message); return 0; }
    return dialog.showMessageBoxSync(options);
  },
};

// ---- windows -------------------------------------------------------------------------
const webPreferences = { preload: PRELOAD, contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false };

function isAppPage(url) { return typeof url === 'string' && url.split(/[?#]/)[0] === INDEX_URL; }

function createMainWindow() {
  mainWin = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1024, minHeight: 680, show: false,
    title: 'Classroom Quest', backgroundColor: '#f5efe2', webPreferences,
  });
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
/** Register a handler that only answers the app's own page (not other frames or URLs). */
function handle(channel, fn) {
  ipcMain.handle(channel, (ev, ...args) => {
    if (!ev.senderFrame || ev.senderFrame.parent !== null || !isAppPage(ev.senderFrame.url)) throw new Error('Refused: untrusted sender');
    return fn(ev, ...args);
  });
}

function registerIpc() {
  handle('state:load', () => data.store.load());
  handle('state:save', (ev, state) => { // full rewrite: seeding / demo reset only
    data.store.save(state);
    broadcast('state:changed', ev.sender);
    return true;
  });
  handle('state:patch', (ev, patch) => { // routine saves: only what changed
    data.store.savePatch(patch);
    if (!patch.quiet) broadcast('state:changed', ev.sender);
    return true;
  });

  handle('backup:info', () => data.info());

  handle('backup:export', async (ev) => {
    const res = await ask.save(parentOf(ev), {
      title: 'Save a backup of your class',
      defaultPath: path.join(app.getPath('documents'), `Classroom Quest backup ${today()}.cqbackup`),
      filters: [{ name: 'Classroom Quest backup', extensions: ['cqbackup'] }],
    });
    if (res.canceled || !res.filePath) return { ok: false, canceled: true };
    data.exportTo(res.filePath);
    return { ok: true, path: res.filePath };
  });

  async function confirmAndRestore(win, file) {
    const info = Store.inspectBackup(file);
    if (!info.ok) { await ask.message(win, { type: 'error', title: 'Cannot restore', message: info.error }); return { ok: false, error: info.error }; }
    const r = await ask.message(win, {
      type: 'warning', buttons: ['Restore backup', 'Cancel'], defaultId: 1, cancelId: 1, title: 'Restore backup?',
      message: 'Replace your current class data with this backup?',
      detail: `${path.basename(file)}\n${info.students} pupils · ${info.assessments} assessments · ${info.ledger} reward entries\n\n` +
        'Your current data is saved first as a safety backup, so this can be undone.',
    });
    if (r.response !== 0) return { ok: false, canceled: true };
    const res = data.restoreFrom(file);
    if (!res.ok) { await ask.message(win, { type: 'error', title: 'Restore failed', message: res.error }); return res; }
    broadcast('state:changed', null);
    return { ok: true };
  }

  handle('backup:restoreFile', async (ev) => {
    const win = parentOf(ev);
    const res = await ask.open(win, {
      title: 'Choose a Classroom Quest backup', properties: ['openFile'],
      filters: [{ name: 'Classroom Quest backup', extensions: ['cqbackup', 'db'] }],
    });
    if (res.canceled || !res.filePaths[0]) return { ok: false, canceled: true };
    return confirmAndRestore(win, res.filePaths[0]);
  });

  handle('backup:restoreLocal', async (ev, name) => {
    const file = path.join(data.paths.backups, path.basename(String(name)));
    if (!fs.existsSync(file)) return { ok: false, error: 'Backup not found' };
    return confirmAndRestore(parentOf(ev), file);
  });

  handle('backup:openFolder', () => {
    fs.mkdirSync(data.paths.backups, { recursive: true });
    return shell.openPath(data.paths.backups);
  });

  handle('demo:reset', async (ev) => {
    const r = await ask.message(parentOf(ev), {
      type: 'warning', buttons: ['Reset to demo class', 'Cancel'], defaultId: 1, cancelId: 1, title: 'Reset demo data?',
      message: 'Replace all class data with the fictional demo class?',
      detail: 'Your current data is saved first as a safety backup in the backups folder.',
    });
    if (r.response !== 0) return false;
    data.resetToEmpty();
    return true; // the renderer seeds the demo class and saves it
  });

  handle('display:open', () => { openDisplayWindow(); return true; });
}

// ---- security defaults for every window ------------------------------------------------
app.on('web-contents-created', (ev, contents) => {
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', (e, url) => { if (!isAppPage(url)) e.preventDefault(); });
  contents.on('will-attach-webview', (e) => e.preventDefault());
  if (!app.isPackaged) {
    contents.on('before-input-event', (e, input) => {
      if (input.control && input.shift && input.key.toLowerCase() === 'i') contents.toggleDevTools();
    });
  }
});

// ---- startup: open the database, or recover ---------------------------------------------
function openDataOrRecover() {
  try { data.openLive(); return true; } catch (e) {
    if (e.code === 'NEWER_SCHEMA') {
      ask.messageSync({ type: 'error', title: 'Update needed', message: e.message, buttons: ['Quit'] });
      return false;
    }
    if (e.code === 'MIGRATION_FAILED') {
      ask.messageSync({ type: 'error', title: 'Could not update your data', buttons: ['Quit'],
        message: 'Classroom Quest could not update its data file. Your data was not changed.',
        detail: e.message + '\n\nA copy was saved in the backups folder before the update was attempted.' });
      return false;
    }
    const choice = ask.messageSync({ type: 'error', title: 'Data file problem', buttons: ['Restore latest automatic backup', 'Quit'], defaultId: 0, cancelId: 1,
      message: "Classroom Quest couldn't open its data file.",
      detail: e.message + '\n\nThe unreadable file is kept (renamed), never deleted.' });
    if (choice !== 0) return false;
    const r = data.recoverFromLatestAuto();
    if (r.ok) return true;
    ask.messageSync({ type: 'error', title: 'Recovery failed', message: r.error, buttons: ['Quit'] });
    return false;
  }
}

app.on('second-instance', () => {
  if (mainWin) { if (mainWin.isMinimized()) mainWin.restore(); mainWin.focus(); }
});

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => cb(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  data = createDataManager({ dir: app.getPath('userData') }); // %APPDATA%\Classroom Quest
  if (!openDataOrRecover()) { app.quit(); return; }
  registerIpc();
  const autoBackup = () => { try { data.autoBackupIfDue(); } catch (e) { console.error('Auto backup failed:', e.message); } };
  autoBackup();
  setInterval(autoBackup, 60 * 60 * 1000);
  createMainWindow();
});

app.on('window-all-closed', () => {
  if (data && data.store) {
    try { data.autoBackupIfDue(); } catch (e) { /* best effort */ }
    data.close();
  }
  app.quit();
});
