/*
 * Owns the workspace file, startup state, migration, backups, restore and recovery.
 * Plain Node (no Electron) so every path is unit-tested (tests/data-manager.test.js).
 *
 * Files in `dir` (Electron's userData folder: %APPDATA%\Classroom Quest on Windows,
 * ~/Library/Application Support/Classroom Quest on macOS):
 *   classroom-quest.db                         live workspace (format 2)
 *   classroom-quest.v1-original-<time>.db      the 0.1 file, kept after migration or fresh start
 *   backups/auto-YYYY-MM-DD.cqbackup           daily, last 14 kept (D9) — same computer only
 *   backups/before-<reason>-<time>.cqbackup    safety copies (last 5 kept, existing behaviour)
 *   backups/before-migration-v1-<time>.cqbackup  never pruned automatically
 *   settings.json                              backup status (last automatic / external backup, failures)
 *
 * Startup states: 'setup' (empty workspace) · 'migration' (0.1 file waiting for review) · 'ready'.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const W = require('../db/workspace.js');
const M = require('../db/migrate-v1.js');
const { friendlyFileError } = require('./platform.js');

const KEEP_AUTO_BACKUPS = 14;
const KEEP_SAFETY_BACKUPS = 5;
const today = () => new Date().toISOString().slice(0, 10);
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 23);

function createDataManager(opts) {
  const dir = opts.dir;
  const paths = {
    dir,
    db: path.join(dir, 'classroom-quest.db'),
    staging: path.join(dir, 'classroom-quest.migrating.db'),
    backups: path.join(dir, 'backups'),
    settings: path.join(dir, 'settings.json'),
  };
  let ws = null;
  let state = null;

  function readSettings() { try { return JSON.parse(fs.readFileSync(paths.settings, 'utf8')); } catch (e) { return {}; } }
  function writeSettings(patch) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(paths.settings, JSON.stringify(Object.assign(readSettings(), patch), null, 2));
  }
  function listBackups(prefix) {
    let names;
    try { names = fs.readdirSync(paths.backups); } catch (e) { return []; } // missing or unusable folder: report no backups, never crash
    return names
      .filter((f) => f.startsWith(prefix) && f.endsWith('.cqbackup'))
      .map((f) => { const st = fs.statSync(path.join(paths.backups, f)); return { name: f, at: st.mtime.toISOString(), size: st.size }; })
      .sort((a, b) => (a.name < b.name ? 1 : -1));
  }
  function prune(prefix, keep) { for (const b of listBackups(prefix).slice(keep)) fs.unlinkSync(path.join(paths.backups, b.name)); }
  function fileCopy(reason) {
    fs.mkdirSync(paths.backups, { recursive: true });
    const file = path.join(paths.backups, `before-${reason}-${stamp()}.cqbackup`);
    fs.copyFileSync(paths.db, file);
    return file;
  }
  /**
   * Write a backup to `dest` safely: into `dest.partial` first, read it back as a valid workspace,
   * then move it into place. A failed or interrupted write (e.g. a USB drive unplugged) never leaves
   * a broken file named like a backup, and never removes an earlier good backup of the same name.
   */
  function writeVerified(dest) {
    const tmp = dest + '.partial';
    try {
      try { fs.unlinkSync(tmp); } catch (e) { /* no leftover */ }
      requireWorkspace().backupTo(tmp);
      const info = W.inspectFile(tmp);
      if (!info.ok) throw Object.assign(new Error('the saved copy could not be read back (' + info.error + ')'), { code: 'EVERIFY' });
      fs.renameSync(tmp, dest);
      return info;
    } catch (e) {
      try { fs.unlinkSync(tmp); } catch (x) { /* already gone */ }
      throw e;
    }
  }
  function keepOriginal() {
    const kept = paths.db.replace(/\.db$/, `.v1-original-${stamp()}.db`);
    fs.renameSync(paths.db, kept);
    return kept;
  }

  /** Open the live workspace and decide the startup state. Throws for unreadable / newer files. */
  function openLive() {
    if (ws) { ws.close(); ws = null; }
    if (fs.existsSync(paths.staging)) fs.unlinkSync(paths.staging); // leftover of an interrupted migration
    if (fs.existsSync(paths.db) && fs.statSync(paths.db).size > 0) {
      const format = W.readFormat(paths.db);
      if (format === null) throw new W.UserError('This file is not a Classroom Quest data file.', 'NOT_CQ');
      if (format === 1) { state = 'migration'; return state; }
    }
    ws = W.open(paths.db);
    state = ws.isEmpty() ? 'setup' : 'ready';
    return state;
  }

  function requireWorkspace() { if (!ws) throw new W.UserError('The workspace is not open yet.', 'NOT_READY'); return ws; }

  // ---- migration (state 'migration') -------------------------------------------------------
  function migrationPreview() {
    if (state !== 'migration') throw new W.UserError('No migration is waiting.');
    return M.preview(paths.db);
  }
  /** Migrate with the teacher's choices. The original is only moved aside after verification passes. */
  function migrationFinalize(choices) {
    if (state !== 'migration') throw new W.UserError('No migration is waiting.');
    const backup = fileCopy('migration-v1');
    let report;
    try {
      report = M.build(paths.db, paths.staging, choices);
    } catch (e) {
      if (fs.existsSync(paths.staging)) fs.unlinkSync(paths.staging);
      throw e;
    }
    if (!report.ok) {
      fs.unlinkSync(paths.staging);
      return { ok: false, report, backup };
    }
    const kept = keepOriginal();
    fs.renameSync(paths.staging, paths.db);
    openLive();
    return { ok: true, report, backup, kept };
  }
  /** Start with an empty workspace; the 0.1 file is kept as a backup and renamed original. */
  function migrationStartFresh() {
    if (state !== 'migration') throw new W.UserError('No migration is waiting.');
    const backup = fileCopy('migration-v1');
    const kept = keepOriginal();
    openLive();
    ws.audit('started_fresh_instead_of_migration', null, { kept: path.basename(kept), backup: path.basename(backup) });
    return { ok: true, backup, kept };
  }

  // ---- backups -----------------------------------------------------------------------------
  function autoBackupIfDue() {
    if (!ws || ws.isEmpty()) return null;
    const file = path.join(paths.backups, `auto-${today()}.cqbackup`);
    if (fs.existsSync(file)) return null;
    try {
      writeVerified(file);
      prune('auto-', KEEP_AUTO_BACKUPS);
      writeSettings({ lastAutoAt: new Date().toISOString(), autoFailures: 0, lastAutoError: null });
      return file;
    } catch (e) {
      const s = readSettings();
      writeSettings({ autoFailures: (s.autoFailures || 0) + 1, lastAutoError: e.message, lastAutoErrorAt: new Date().toISOString() });
      try { ws.audit('backup_failed', null, { error: e.message }); } catch (x) { /* best effort */ }
      throw e;
    }
  }
  function safetyBackup(reason) {
    if (ws && !ws.isEmpty()) {
      const file = path.join(paths.backups, `before-${reason}-${stamp()}.cqbackup`);
      writeVerified(file);
      prune('before-' + reason, KEEP_SAFETY_BACKUPS);
      return file;
    }
    if (!ws && fs.existsSync(paths.db)) return fileCopy(reason);
    return null;
  }
  /** Manual backup to a teacher-chosen place (USB drive, Documents…). Throws if it wasn't written and verified. */
  function exportTo(dest) {
    writeVerified(dest);
    writeSettings({ lastExportAt: new Date().toISOString(), lastExportPath: dest });
    ws.audit('backup_exported', null, { file: path.basename(dest) });
  }

  /** Validate a backup and compare it with the current data, without changing anything. */
  function previewRestore(file) {
    const info = W.inspectFile(file);
    if (!info.ok) return info;
    const current = ws && !ws.isEmpty() ? ws.newestActivity() : null;
    return Object.assign(info, {
      currentNewestActivity: current,
      olderThanCurrent: !!(current && (!info.newestActivity || info.newestActivity < current)),
    });
  }
  /**
   * Replace the whole workspace with a validated backup (never merges). A safety copy of the
   * current data is made first; if the restored file cannot be opened, the previous data is put back.
   */
  function restoreFrom(file) {
    const info = W.inspectFile(file);
    if (!info.ok) return { ok: false, error: info.error };
    // Copy and check the backup before touching the current data (the source may be a USB drive).
    const tmp = paths.db + '.restore-tmp';
    try { fs.copyFileSync(file, tmp); } catch (e) {
      try { fs.unlinkSync(tmp); } catch (x) { /* nothing copied */ }
      return { ok: false, error: friendlyFileError(e, 'read the backup') + ' Your current data was not changed.' };
    }
    if (!W.inspectFile(tmp).ok) {
      try { fs.unlinkSync(tmp); } catch (x) { /* ignore */ }
      return { ok: false, error: "The backup couldn't be copied completely. If it's on a USB drive, check that it's still plugged in, then try again. Your current data was not changed." };
    }
    const safety = safetyBackup('restore');
    if (ws) { ws.close(); ws = null; }
    const previous = paths.db + '.previous';
    const hadDb = fs.existsSync(paths.db);
    if (hadDb) fs.renameSync(paths.db, previous);
    fs.renameSync(tmp, paths.db);
    try {
      openLive();
    } catch (e) {
      try { fs.unlinkSync(paths.db); } catch (x) { /* ignore */ }
      if (hadDb) fs.renameSync(previous, paths.db);
      openLive();
      return { ok: false, error: 'The backup could not be opened: ' + e.message };
    }
    if (hadDb) fs.unlinkSync(previous);
    let check = null;
    if (ws && !ws.isEmpty()) { try { check = ws.api.checkData(); } catch (e) { check = { ok: false, issues: [e.message] }; } }
    if (ws) ws.audit('backup_restored', null, { file: path.basename(file), format: info.format, check: check ? (check.ok ? 'ok' : check.issues.length + ' issue(s)') : 'not run' });
    return { ok: true, safety, info, state, check };
  }

  /** Startup recovery: keep the unreadable file (renamed) and restore the newest daily backup. */
  function recoverFromLatestAuto() {
    const latest = listBackups('auto-')[0];
    if (!latest) return { ok: false, error: 'No automatic backup is available.' };
    const info = W.inspectFile(path.join(paths.backups, latest.name));
    if (!info.ok) return { ok: false, error: info.error };
    if (ws) { ws.close(); ws = null; }
    const aside = paths.db.replace(/\.db$/, `.unreadable-${stamp()}.db`);
    if (fs.existsSync(paths.db)) fs.renameSync(paths.db, aside);
    fs.copyFileSync(path.join(paths.backups, latest.name), paths.db);
    openLive();
    if (ws) ws.audit('recovered_from_daily_backup', null, { backup: latest.name, keptAs: path.basename(aside) });
    return { ok: true, restored: latest.name, keptAs: aside };
  }

  /** Backup status for the screens. Automatic = this computer only; external = teacher-chosen location. */
  function backupStatus() {
    const s = readSettings();
    let external = null;
    if (s.lastExportPath) {
      let reachable = null;
      try { reachable = fs.existsSync(s.lastExportPath); } catch (e) { reachable = null; }
      external = { at: s.lastExportAt, path: s.lastExportPath, confirmed: reachable === true };
    }
    return {
      dbFile: paths.db, backupDir: paths.backups,
      automatic: { lastAt: s.lastAutoAt || null, failures: s.autoFailures || 0, lastError: s.lastAutoError || null, kept: KEEP_AUTO_BACKUPS, sameComputer: true },
      external,
      newestActivity: ws && !ws.isEmpty() ? ws.newestActivity() : null,
      auto: listBackups('auto-'), safety: listBackups('before-'),
    };
  }

  return {
    // The state is derived live: an empty workspace becomes 'ready' as soon as setup completes.
    paths, openLive, get state() { return ws ? (ws.isEmpty() ? 'setup' : 'ready') : state; }, get workspace() { return ws; }, requireWorkspace,
    migrationPreview, migrationFinalize, migrationStartFresh,
    autoBackupIfDue, safetyBackup, exportTo, previewRestore, restoreFrom, recoverFromLatestAuto, backupStatus, listBackups,
    close: () => { if (ws) { ws.close(); ws = null; } },
  };
}

module.exports = { createDataManager, KEEP_AUTO_BACKUPS, KEEP_SAFETY_BACKUPS };
