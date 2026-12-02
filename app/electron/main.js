/*
 * Electron main process: windows, the local workspace database, migration, and backups.
 * Everything stays on this computer; the app makes no network requests.
 * The main process owns all database writes and reward calculations (db/workspace.js);
 * the screens can only call the allow-listed methods below.
 */
'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, screen, Menu, session } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { createDataManager } = require('./data-manager.js');
const { menuTemplate, projectorDisplay, friendlyFileError } = require('./platform.js');

const IS_MAC = process.platform === 'darwin';

// Developers/tests can point the app at a throwaway data folder.
if (process.env.CQ_DATA_DIR) app.setPath('userData', path.resolve(process.env.CQ_DATA_DIR));
if (!app.requestSingleInstanceLock()) app.quit();

const INDEX = path.join(__dirname, '..', 'src', 'index.html');
const INDEX_URL = pathToFileURL(INDEX).href;
const PRELOAD = path.join(__dirname, 'preload.js');

// Journey tests drive native dialogs through a JSON file. Never active in the installed app.
const TEST_AUTOMATION = !app.isPackaged && process.env.CQ_TEST_AUTOMATION === '1';

// Data-layer methods the screens may call. `quiet` ones don't make other windows reload.
const API_METHODS = {
  getStartupInfo: { read: true }, getContext: { read: true }, getClassView: { read: true }, checkData: { read: true },
  setupWorkspace: {}, selectClass: {}, createAssessment: {}, saveResults: {}, archiveAssessment: {}, restoreAssessment: {},
  deleteDraftAssessment: {}, savePupil: {}, saveDisplaySettings: {}, saveDraft: { quiet: true },
  // M2: workspace structure, pupils and enrollment
  getYearOverview: { read: true }, updateProfile: {}, saveTerms: {}, saveSubjectWeights: {}, saveRaidPlan: {}, savePet: {}, buyPetItem: {}, refundPetItem: {}, createYear: {}, renameYear: {}, saveGrade: {}, saveClass: {}, saveSubject: {},
  setArchived: {}, addPupils: {}, enrollPupil: {}, movePupil: {}, leaveClass: {}, archivePupil: {},
  // M3: assessment details and the projector read model
  updateAssessment: {}, getDisplayData: { read: true },
  // M4: year lifecycle, new-year wizard, history
  getYearSummary: { read: true }, completeYear: {}, reopenYear: {}, startYear: {}, getHistory: { read: true },
  // M5: CSV pupil lists (export goes through the csv:exportPupils channel, which writes the file)
  previewPupilImport: { read: true }, importPupils: {},
};
// The projector window may only read its own payload and change display settings (no scores, no other data).
const DISPLAY_METHODS = new Set(['getDisplayData', 'saveDisplaySettings']);
const DISPLAY_CHANNELS = new Set(['app:startup', 'api:call']);

let data, mainWin, displayWin;
const { createUpdater, versionChange } = require('./updater.js');
let updater = null;
let justUpdated = null; // { from, to, ok, issues } on the first start after an update
const autoBackup = () => { try { data.autoBackupIfDue(); } catch (e) { console.error('Automatic backup failed:', e.message); } };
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
    if (TEST_AUTOMATION) { console.log('[dialog] ' + options.message + (options.detail ? ' | ' + options.detail.split('\n')[0] : '')); return { response: options.cancelId === undefined ? 0 : (testAnswers().confirm === false ? options.cancelId : 0) }; }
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
    width: 1440, height: 900, minWidth: 900, minHeight: 560, show: false, // fits a 13-inch MacBook at "larger text" scaling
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
  if (data.state !== 'ready') return;
  if (displayWin && !displayWin.isDestroyed()) { displayWin.show(); displayWin.focus(); return; }
  const here = mainWin ? screen.getDisplayMatching(mainWin.getBounds()) : screen.getPrimaryDisplay();
  const other = projectorDisplay(screen.getAllDisplays(), here.id);
  const b = (other || here).workArea;
  displayWin = new BrowserWindow({
    x: b.x + 40, y: b.y + 40, width: Math.min(1280, b.width - 80), height: Math.min(800, b.height - 80),
    title: 'Classroom Quest — Classroom Display', backgroundColor: '#140f33', autoHideMenuBar: true, webPreferences,
  });
  displayWin.loadFile(INDEX, { hash: '/display', query: { window: 'display' } });
  if (other) displayWin.once('ready-to-show', () => displayWin.setFullScreen(true));
  displayWin.on('closed', () => { displayWin = null; });
}

/**
 * The projector was unplugged: bring its window back to the teacher's screen as a normal window.
 * (macOS and Windows usually move windows themselves, but a full-screen window can be left in an
 * empty Space or off-screen.)
 */
function onDisplayRemoved() {
  if (!displayWin || displayWin.isDestroyed()) return;
  const remaining = screen.getAllDisplays();
  const b = displayWin.getBounds();
  const visible = remaining.some((d) => b.x < d.bounds.x + d.bounds.width && b.x + b.width > d.bounds.x && b.y < d.bounds.y + d.bounds.height && b.y + b.height > d.bounds.y);
  if (visible && !displayWin.isFullScreen()) return;
  const home = (mainWin ? screen.getDisplayMatching(mainWin.getBounds()) : screen.getPrimaryDisplay()).workArea;
  const place = () => {
    if (!displayWin || displayWin.isDestroyed()) return;
    displayWin.setBounds({ x: home.x + 40, y: home.y + 40, width: Math.min(1280, home.width - 80), height: Math.min(800, home.height - 80) });
  };
  if (displayWin.isFullScreen()) { displayWin.once('leave-full-screen', place); displayWin.setFullScreen(false); } else place();
}

function broadcast(channel, exceptContents) {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed() && w.webContents !== exceptContents) w.webContents.send(channel);
  }
}
const parentOf = (ev) => BrowserWindow.fromWebContents(ev.sender) || mainWin;

// ---- IPC -------------------------------------------------------------------------------
/** Register a handler that only answers the app's own top-level page. */
const isDisplaySender = (ev) => !!displayWin && !displayWin.isDestroyed() && ev.sender === displayWin.webContents;
function handle(channel, fn) {
  ipcMain.handle(channel, (ev, ...args) => {
    if (!ev.senderFrame || ev.senderFrame.parent !== null || !isAppPage(ev.senderFrame.url)) throw new Error('Refused: untrusted sender');
    if (isDisplaySender(ev) && !DISPLAY_CHANNELS.has(channel)) throw new Error('Refused: not available in the classroom display');
    return fn(ev, ...args);
  });
}

function registerIpc() {
  handle('app:startup', () => ({ state: data.state }));
  handle('app:quit', () => { app.quit(); return true; });

  handle('api:call', (ev, method, args) => {
    const spec = Object.prototype.hasOwnProperty.call(API_METHODS, method) ? API_METHODS[method] : null;
    if (!spec) throw new Error('Unknown request: ' + String(method));
    if (isDisplaySender(ev) && !DISPLAY_METHODS.has(method)) throw new Error('Refused: not available in the classroom display');
    const ws = data.requireWorkspace();
    const result = ws.api[method](args && typeof args === 'object' ? args : {});
    if (method === 'setupWorkspace') autoBackup(); // first backup as soon as a workspace exists
    if (!spec.read && !spec.quiet) broadcast('state:changed', ev.sender);
    return result;
  });

  handle('migration:preview', () => data.migrationPreview());
  handle('migration:finalize', (ev, choices) => {
    const r = data.migrationFinalize(choices && typeof choices === 'object' ? choices : {});
    if (r.ok) autoBackup();
    return { ok: r.ok, report: r.report };
  });
  handle('migration:startFresh', () => { data.migrationStartFresh(); return { ok: true }; });

  handle('backup:status', () => data.backupStatus());
  handle('update:status', () => ({ state: updater ? updater.state : { status: 'disabled' }, version: app.getVersion(), justUpdated }));
  handle('update:install', () => (updater ? updater.installNow() : false));
  handle('update:dismiss', () => { justUpdated = null; return true; });

  handle('backup:export', async (ev) => {
    const res = await ask.save(parentOf(ev), {
      title: 'Save a backup of your classroom',
      defaultPath: path.join(app.getPath('documents'), `Classroom Quest backup ${today()}.cqbackup`),
      filters: [{ name: 'Classroom Quest backup', extensions: ['cqbackup'] }],
    });
    if (res.canceled || !res.filePath) return { ok: false, canceled: true };
    try { data.exportTo(res.filePath); } catch (e) {
      const error = friendlyFileError(e, 'save the backup');
      await ask.message(parentOf(ev), { type: 'error', title: 'Backup not saved', message: error, detail: 'No backup file was created. Your classroom data is unchanged.' });
      return { ok: false, error };
    }
    return { ok: true };
  });

  /** Validate, show what's inside (and whether it's older than the current data), confirm, restore. */
  async function confirmAndRestore(win, file) {
    const p = data.previewRestore(file);
    if (!p.ok) { await ask.message(win, { type: 'error', title: 'Cannot restore', message: p.error }); return { ok: false, error: p.error }; }
    const when = (iso) => (iso ? new Date(iso).toLocaleString() : 'unknown');
    const detail = [
      path.basename(file),
      p.format === 1 ? 'Classroom Quest 0.1 backup: it will be reviewed and migrated after restoring.' : `Teacher: ${p.teacher || '—'} · ${p.years} academic year(s) · ${p.classes} class(es)`,
      `${p.pupils} pupils · ${p.assessments} assessments · ${p.ledger} reward entries`,
      `Newest activity in backup: ${when(p.newestActivity)}`,
      '',
      'All current data will be replaced (nothing is merged). A safety copy of the current data is made first.',
    ].join('\n');
    const r = await ask.message(win, {
      type: 'warning', buttons: ['Restore backup', 'Cancel'], defaultId: 1, cancelId: 1, title: 'Restore backup?',
      message: 'Replace your current classroom data with this backup?', detail,
    });
    if (r.response !== 0) return { ok: false, canceled: true };
    if (p.olderThanCurrent) {
      const r2 = await ask.message(win, {
        type: 'warning', buttons: ['Restore the older backup', 'Cancel'], defaultId: 1, cancelId: 1, title: 'This backup is older',
        message: 'This backup is older than your current data.',
        detail: `Your data was last changed ${when(p.currentNewestActivity)}; the backup ends ${when(p.newestActivity)}. Restoring will remove the changes made after the backup.`,
      });
      if (r2.response !== 0) return { ok: false, canceled: true };
    }
    const res = data.restoreFrom(file);
    if (!res.ok) { await ask.message(win, { type: 'error', title: 'Restore failed', message: res.error }); return res; }
    broadcast('state:changed', null);
    if (res.check && !res.check.ok) {
      await ask.message(win, { type: 'warning', title: 'Restored, with warnings', message: 'The backup was restored, but Check data found problems.',
        detail: res.check.issues.slice(0, 8).join('\n') + '\n\nYour previous data was kept as a safety copy in the backups folder.' });
    }
    return { ok: true, state: res.state, check: res.check ? { ok: res.check.ok, issues: res.check.issues.length } : null };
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

  /** Save a pupil list chosen on the Classes & Pupils screen (UTF-8 with BOM, opens in Excel). */
  handle('csv:exportPupils', async (ev, args) => {
    const a = args && typeof args === 'object' ? args : {};
    const ws = data.requireWorkspace();
    const out = ws.api.exportPupilList({ yearId: a.yearId, classIds: Array.isArray(a.classIds) ? a.classIds.map(String) : null });
    const res = await ask.save(parentOf(ev), {
      title: 'Save the pupil list', defaultPath: path.join(app.getPath('documents'), out.fileName),
      filters: [{ name: 'CSV (Excel)', extensions: ['csv'] }],
    });
    if (res.canceled || !res.filePath) return { ok: false, canceled: true };
    const tmp = res.filePath + '.partial';
    try {
      fs.writeFileSync(tmp, out.csv, 'utf8');
      if (fs.readFileSync(tmp, 'utf8') !== out.csv) throw Object.assign(new Error('the saved file could not be read back'), { code: 'EVERIFY' });
      fs.renameSync(tmp, res.filePath);
    } catch (e) {
      try { fs.unlinkSync(tmp); } catch (x) { /* nothing written */ }
      const error = friendlyFileError(e, 'save the pupil list');
      await ask.message(parentOf(ev), { type: 'error', title: 'Pupil list not saved', message: error });
      return { ok: false, error };
    }
    return { ok: true, count: out.count, file: path.basename(res.filePath) };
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
      if ((input.control || input.meta) && input.shift && input.key.toLowerCase() === 'i') contents.toggleDevTools();
    });
  }
});

// ---- startup: open the workspace, or recover --------------------------------------------
function openDataOrRecover() {
  try { data.openLive(); return true; } catch (e) {
    if (e.code === 'NEWER_SCHEMA') {
      ask.messageSync({ type: 'error', title: 'Update needed', message: e.message, buttons: ['Quit'] });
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
  // macOS: a standard menu (⌘C/⌘V/⌘Q work in every field). Windows: no menu bar, as before.
  const template = menuTemplate(process.platform, { appName: app.getName(), isDev: !app.isPackaged,
    onOpenDisplay: () => openDisplayWindow(), onOpenBackups: () => { fs.mkdirSync(data.paths.backups, { recursive: true }); shell.openPath(data.paths.backups); } });
  Menu.setApplicationMenu(template ? Menu.buildFromTemplate(template) : null);
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => cb(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  // Offline by design: the app only ever loads its own packaged files. Anything else is refused.
  session.defaultSession.webRequest.onBeforeRequest((details, cb) => cb({ cancel: !/^(file|data|blob|devtools):/i.test(details.url) }));
  // %APPDATA%\Classroom Quest on Windows; ~/Library/Application Support/Classroom Quest on macOS.
  data = createDataManager({ dir: app.getPath('userData') });
  if (!openDataOrRecover()) { app.quit(); return; }
  registerIpc();
  autoBackup();
  setInterval(autoBackup, 60 * 60 * 1000);
  afterUpdateCheck();
  startUpdater();
  createMainWindow();
  screen.on('display-removed', onDisplayRemoved);
});

// ---- Automatic updates (electron/updater.js, docs/auto-update-plan.md) -----------------------------
/**
 * Windows installed builds only. Never in development, tests or with a custom data folder. macOS
 * needs a Developer ID signature for updates (not yet), so Mac teachers keep installing by hand.
 */
function updatesEnabled() {
  return app.isPackaged && process.platform === 'win32' && !process.env.CQ_DATA_DIR && !TEST_AUTOMATION && process.env.CQ_NO_UPDATES !== '1';
}
function startUpdater() {
  const enabled = updatesEnabled();
  updater = createUpdater({
    enabled,
    autoUpdater: enabled ? require('electron-updater').autoUpdater : null,
    backup: () => data.safetyBackup('update'),
    notify: (state) => { if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('app:update', state); },
    log: (m) => console.error(m),
  });
  if (!enabled) return;
  setTimeout(() => updater.check(), 30 * 1000); // let the app settle first
  setInterval(() => updater.check(), 4 * 60 * 60 * 1000);
}
/** First start after an update: record it, check the data, and tell the teacher how it went. */
function afterUpdateCheck() {
  const file = path.join(app.getPath('userData'), 'app-version.json');
  let previous = null;
  try { previous = JSON.parse(fs.readFileSync(file, 'utf8')).version; } catch (e) { /* first run */ }
  const change = versionChange(previous, app.getVersion());
  try { fs.writeFileSync(file, JSON.stringify({ version: app.getVersion(), at: new Date().toISOString() })); } catch (e) { /* read-only? try next start */ }
  if (!change || data.state !== 'ready') return;
  try {
    const ws = data.requireWorkspace();
    const r = ws.api.checkData();
    const issues = r.issues.concat(r.years.filter((y) => y.mismatches).map((y) => `${y.year}: ${y.mismatches} reward totals differ`));
    ws.audit('app_updated', null, Object.assign({}, change, { issues: issues.length }));
    justUpdated = Object.assign({}, change, { ok: issues.length === 0, issues });
  } catch (e) {
    justUpdated = Object.assign({}, change, { ok: false, issues: [e.message] });
  }
}

/** Close the database once, after a last daily backup if one is due. */
let shutDown = false;
function shutdown() {
  if (shutDown || !data) return;
  shutDown = true;
  try { data.autoBackupIfDue(); } catch (e) { /* recorded in settings; shown next start */ }
  // A downloaded update installs only after a verified safety backup, made while the data is still open.
  if (updater) updater.prepareInstall();
  data.close();
}

// macOS: closing the window keeps Classroom Quest in the Dock; clicking the Dock icon reopens it.
// ⌘Q (or Quit in the Dock menu) quits. Windows: closing the last window quits, as before.
app.on('window-all-closed', () => {
  if (IS_MAC) { autoBackup(); return; }
  shutdown();
  app.quit();
});
app.on('activate', () => {
  if (!mainWin && data && !shutDown) createMainWindow();
});
app.on('will-quit', shutdown);
