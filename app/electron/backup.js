/*
 * Backups, restore and recovery for the local database. Plain Node (no Electron),
 * so every path here is covered by tests/backup.test.js.
 *
 * createDataManager({ dir }) owns the open store and the files in `dir`:
 *   classroom-quest.db        live database
 *   backups/auto-YYYY-MM-DD.cqbackup     one per day, last 14 kept
 *   backups/before-<reason>-<stamp>.cqbackup  safety copies, last 5 kept
 *   settings.json             last manual export time/path
 */
'use strict';
const fs = require('fs');
const path = require('path');
const Store = require('../db/store.js');

const KEEP_AUTO_BACKUPS = 14;
const KEEP_SAFETY_BACKUPS = 5;
const today = () => new Date().toISOString().slice(0, 10);
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 23);

function createDataManager(opts) {
  const dir = opts.dir;
  const paths = {
    dir,
    db: path.join(dir, 'classroom-quest.db'),
    backups: path.join(dir, 'backups'),
    settings: path.join(dir, 'settings.json'),
  };
  const storeOpts = { migrations: opts.migrations, beforeMigrate: (from) => preMigrationBackup(from) };
  let store = null;

  function readSettings() {
    try { return JSON.parse(fs.readFileSync(paths.settings, 'utf8')); } catch (e) { return {}; }
  }
  function writeSettings(patch) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(paths.settings, JSON.stringify(Object.assign(readSettings(), patch), null, 2));
  }

  function listBackups(prefix) {
    if (!fs.existsSync(paths.backups)) return [];
    return fs.readdirSync(paths.backups)
      .filter((f) => f.startsWith(prefix) && f.endsWith('.cqbackup'))
      .map((f) => { const st = fs.statSync(path.join(paths.backups, f)); return { name: f, at: st.mtime.toISOString(), size: st.size }; })
      .sort((a, b) => (a.name < b.name ? 1 : -1));
  }
  function prune(prefix, keep) {
    for (const b of listBackups(prefix).slice(keep)) fs.unlinkSync(path.join(paths.backups, b.name));
  }

  /** File-level copy of the database before a migration touches it (store not open yet). */
  function preMigrationBackup(fromVersion) {
    const file = path.join(paths.backups, `before-migration-v${fromVersion}-${stamp()}.cqbackup`);
    fs.mkdirSync(paths.backups, { recursive: true });
    fs.copyFileSync(paths.db, file);
    return file;
  }

  /** Open the live database. Throws the store's error (corrupt, newer version, failed migration). */
  function openLive() {
    store = Store.open(paths.db, storeOpts);
    return store;
  }

  function autoBackupIfDue() {
    if (!store || store.isEmpty()) return null;
    const file = path.join(paths.backups, `auto-${today()}.cqbackup`);
    if (fs.existsSync(file)) return null;
    store.backupTo(file);
    prune('auto-', KEEP_AUTO_BACKUPS);
    return file;
  }

  function safetyBackup(reason) {
    if (!store || store.isEmpty()) return null;
    const file = path.join(paths.backups, `before-${reason}-${stamp()}.cqbackup`);
    store.backupTo(file);
    prune('before-', KEEP_SAFETY_BACKUPS);
    return file;
  }

  function exportTo(dest) {
    store.backupTo(dest);
    writeSettings({ lastExportAt: new Date().toISOString(), lastExportPath: dest });
  }

  /**
   * Replace the live database with a validated backup. The current data is kept as a
   * safety copy first; if the restored file cannot be opened, the previous data is put back.
   */
  function restoreFrom(file) {
    const info = Store.inspectBackup(file);
    if (!info.ok) return { ok: false, error: info.error };
    const safety = safetyBackup('restore');
    const tmp = paths.db + '.restore-tmp';
    fs.copyFileSync(file, tmp);
    store.close();
    store = null;
    const previous = paths.db + '.previous';
    fs.renameSync(paths.db, previous);
    fs.renameSync(tmp, paths.db);
    try {
      openLive();
    } catch (e) {
      // Put the previous database back exactly as it was.
      try { fs.unlinkSync(paths.db); } catch (x) { /* ignore */ }
      fs.renameSync(previous, paths.db);
      openLive();
      return { ok: false, error: 'The backup could not be opened: ' + e.message };
    }
    fs.unlinkSync(previous);
    return { ok: true, safety, info };
  }

  /** Replace all data with an empty database (the renderer then seeds the demo class). */
  function resetToEmpty() {
    const safety = safetyBackup('reset');
    store.close();
    store = null;
    fs.unlinkSync(paths.db);
    openLive();
    return { safety };
  }

  /**
   * Startup recovery when the live database cannot be opened: move the unreadable file
   * aside (never deleted) and restore the newest automatic backup.
   */
  function recoverFromLatestAuto() {
    const latest = listBackups('auto-')[0];
    if (!latest) return { ok: false, error: 'No automatic backup is available.' };
    const info = Store.inspectBackup(path.join(paths.backups, latest.name));
    if (!info.ok) return { ok: false, error: info.error };
    if (store) { store.close(); store = null; }
    const aside = paths.db.replace(/\.db$/, `.unreadable-${stamp()}.db`);
    if (fs.existsSync(paths.db)) fs.renameSync(paths.db, aside);
    fs.copyFileSync(path.join(paths.backups, latest.name), paths.db);
    openLive();
    return { ok: true, restored: latest.name, keptAs: aside };
  }

  function info() {
    const s = readSettings();
    return {
      dbFile: paths.db, backupDir: paths.backups,
      lastExportAt: s.lastExportAt || null, lastExportPath: s.lastExportPath || null,
      auto: listBackups('auto-'), safety: listBackups('before-'),
    };
  }

  return {
    paths, openLive, get store() { return store; }, autoBackupIfDue, safetyBackup, exportTo, restoreFrom,
    resetToEmpty, recoverFromLatestAuto, listBackups, info, close: () => { if (store) { store.close(); store = null; } },
  };
}

module.exports = { createDataManager, KEEP_AUTO_BACKUPS, KEEP_SAFETY_BACKUPS };
