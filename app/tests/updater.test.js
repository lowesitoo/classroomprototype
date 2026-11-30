// Automatic updates: nothing installs without a verified safety backup; offline is harmless.
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const { createUpdater, versionChange } = require('../electron/updater.js');

function fakeUpdater() {
  const au = new EventEmitter();
  au.checks = 0; au.installs = [];
  au.checkForUpdates = () => { au.checks++; return au.nextCheck ? au.nextCheck() : Promise.resolve(null); };
  au.quitAndInstall = (silent, runAfter) => au.installs.push({ silent, runAfter });
  return au;
}
function setup(backup) {
  const au = fakeUpdater();
  const seen = [];
  const backups = [];
  const u = createUpdater({ autoUpdater: au, enabled: true, notify: (s) => seen.push(s.status),
    backup: backup || (() => { backups.push('before-update'); return 'before-update.cqbackup'; }) });
  return { au, u, seen, backups };
}

test('a downloaded update installs on close only after a safety backup', () => {
  const { au, u, backups } = setup();
  assert.equal(au.autoInstallOnAppQuit, false, 'never installs on quit by default');
  au.emit('update-available', { version: '0.3.1' });
  au.emit('update-downloaded', { version: '0.3.1' });
  assert.equal(u.state.status, 'ready');
  assert.equal(au.autoInstallOnAppQuit, false, 'still off until the app closes and backs up');
  assert.equal(u.prepareInstall(), true);
  assert.deepEqual(backups, ['before-update']);
  assert.equal(au.autoInstallOnAppQuit, true);
  assert.equal(u.prepareInstall(), true);
  assert.equal(backups.length, 1, 'one backup per update version');
});

test('a failed backup postpones the update and tells the teacher', () => {
  let fail = true;
  const { au, u } = setup(() => { if (fail) throw new Error('disk full'); return 'ok'; });
  au.emit('update-downloaded', { version: '0.3.1' });
  assert.equal(u.prepareInstall(), false);
  assert.equal(au.autoInstallOnAppQuit, false, 'no install without a backup');
  assert.equal(u.state.status, 'postponed');
  assert.match(u.state.error, /safety backup.*disk full/);
  assert.equal(u.installNow(), false, 'Restart now refuses too');
  assert.equal(au.installs.length, 0);
  fail = false;
  assert.equal(u.prepareInstall(), true, 'next time it works');
  assert.equal(u.state.status, 'ready');
});

test('Restart now backs up, then quits and installs silently and reopens', () => {
  const { au, u, backups } = setup();
  assert.equal(u.installNow(), false, 'nothing to install yet');
  au.emit('update-downloaded', { version: '0.3.1' });
  assert.equal(u.installNow(), true);
  assert.deepEqual(au.installs, [{ silent: true, runAfter: true }]);
  assert.equal(backups.length, 1);
});

test('no class data yet: nothing to back up, the update may install', () => {
  const { au, u } = setup(() => null);
  au.emit('update-downloaded', { version: '0.3.1' });
  assert.equal(u.prepareInstall(), true);
});

test('offline or a host error is harmless, and a ready update stays ready', async () => {
  const { au, u } = setup();
  au.nextCheck = () => Promise.reject(new Error('net::ERR_INTERNET_DISCONNECTED'));
  assert.equal(await u.check(), null, 'check never throws');
  au.emit('error', new Error('net::ERR_INTERNET_DISCONNECTED'));
  assert.equal(u.state.status, 'offline');
  au.emit('update-downloaded', { version: '0.3.1' });
  au.emit('error', new Error('later failure'));
  assert.equal(u.state.status, 'ready');
});

test('disabled (development, tests, macOS for now): never checks or installs', async () => {
  const au = fakeUpdater();
  const u = createUpdater({ autoUpdater: au, enabled: false, notify: () => {}, backup: () => 'x' });
  assert.equal(await u.check(), null);
  assert.equal(au.checks, 0);
  assert.equal(u.state.status, 'disabled');
  assert.equal(u.installNow(), false);
});

test('version change is detected only between two different recorded versions', () => {
  assert.equal(versionChange(null, '0.3.0'), null, 'first install');
  assert.equal(versionChange('0.3.0', '0.3.0'), null);
  assert.deepEqual(versionChange('0.2.0', '0.3.0'), { from: '0.2.0', to: '0.3.0' });
});
