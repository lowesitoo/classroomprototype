/*
 * Automatic updates (docs/auto-update-plan.md).
 *
 *  - electron-updater checks the release host, downloads in the background and verifies the
 *    download (SHA-512 from latest.yml). It uses its own network session ("electron-updater"),
 *    so the screens stay offline.
 *  - Nothing installs without a verified safety backup of the class data: install-on-quit is
 *    switched on only after `backup()` succeeded, right before the database closes. If the
 *    backup fails, the update is postponed (the teacher is told) and tried again next time.
 *  - Never restarts on its own: it installs when the teacher closes the app, or when they
 *    click "Restart now".
 *
 * Plain Node with injected dependencies, so it is unit-tested without Electron.
 */
'use strict';

/**
 * @param {object} o
 * @param {any} o.autoUpdater   electron-updater's autoUpdater (or a fake in tests)
 * @param {() => (string|null)} o.backup  writes a verified safety backup; returns its path, or
 *                              null when there is no class data yet; throws when it fails
 * @param {(state: object) => void} o.notify  sends the state to the screens
 * @param {boolean} o.enabled
 */
function createUpdater(o) {
  const au = o.autoUpdater;
  const log = o.log || (() => {});
  let state = { status: o.enabled ? 'idle' : 'disabled', version: null, percent: null, error: null };
  let backedUpFor = null;
  const set = (patch) => { state = Object.assign({}, state, patch); try { o.notify(state); } catch (e) { /* window gone */ } };

  if (o.enabled) {
    au.autoDownload = true;
    au.autoInstallOnAppQuit = false; // switched on only after a verified backup (prepareInstall)
    au.allowDowngrade = false;
    au.on('checking-for-update', () => { if (state.status !== 'ready') set({ status: 'checking', error: null }); });
    au.on('update-not-available', () => set({ status: 'current', error: null }));
    au.on('update-available', (info) => set({ status: 'downloading', version: info && info.version, percent: 0, error: null }));
    au.on('download-progress', (p) => set({ status: 'downloading', percent: Math.round((p && p.percent) || 0) }));
    au.on('update-downloaded', (info) => set({ status: 'ready', version: (info && info.version) || state.version, percent: 100, error: null }));
    au.on('error', (e) => {
      log('Update check failed: ' + (e && e.message));
      // No internet is normal in school; a ready update stays ready.
      if (state.status !== 'ready' && state.status !== 'postponed') set({ status: 'offline', error: String((e && e.message) || e) });
    });
  }

  /** Check now (start-up and every few hours). Never throws: offline is normal. */
  function check() {
    if (!o.enabled) return Promise.resolve(null);
    try {
      return Promise.resolve(au.checkForUpdates()).catch((e) => { log('Update check failed: ' + e.message); return null; });
    } catch (e) { return Promise.resolve(null); }
  }

  /**
   * Called while the app closes, BEFORE the database closes. Makes the safety backup and only
   * then allows the downloaded update to install. Returns true when the update will install.
   */
  function prepareInstall() {
    if (state.status !== 'ready' && state.status !== 'postponed') return false;
    if (backedUpFor === state.version) { au.autoInstallOnAppQuit = true; return true; }
    try {
      o.backup(); // throws when the backup could not be written and verified
      backedUpFor = state.version;
      au.autoInstallOnAppQuit = true;
      if (state.status === 'postponed') set({ status: 'ready', error: null });
      return true;
    } catch (e) {
      au.autoInstallOnAppQuit = false;
      set({ status: 'postponed', error: 'A safety backup of your class could not be made (' + e.message + '). The update will try again next time.' });
      return false;
    }
  }

  /** "Restart now": back up, then quit and install (silently) and reopen the app. */
  function installNow() {
    if (!prepareInstall()) return false;
    au.quitAndInstall(true, true);
    return true;
  }

  return { check, prepareInstall, installNow, get state() { return state; } };
}

/**
 * First start after an update: compares the running version with the one recorded last time.
 * Returns { from, to } when the version changed (null on a first install or the same version).
 */
function versionChange(previous, current) {
  if (!previous || previous === current) return null;
  return { from: previous, to: current };
}

module.exports = { createUpdater, versionChange };
