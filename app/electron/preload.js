// Bridge between the screens (renderer) and the main process. Only these calls are exposed.
// Data changes go through call(), which the main process validates against an allow-list;
// there is no way to send XP, gold or reward-ledger rows.
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cq', {
  desktop: true,
  // Only a label for wording ("Mac user account"), never used for security decisions.
  platform: process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'windows' : 'other',
  startup: () => ipcRenderer.invoke('app:startup'),
  quit: () => ipcRenderer.invoke('app:quit'),
  call: (method, args) => ipcRenderer.invoke('api:call', method, args),
  onChanged: (fn) => ipcRenderer.on('state:changed', () => fn()),
  migrationPreview: () => ipcRenderer.invoke('migration:preview'),
  migrationFinalize: (choices) => ipcRenderer.invoke('migration:finalize', choices),
  migrationStartFresh: () => ipcRenderer.invoke('migration:startFresh'),
  backupStatus: () => ipcRenderer.invoke('backup:status'),
  exportBackup: () => ipcRenderer.invoke('backup:export'),
  restoreFromFile: () => ipcRenderer.invoke('backup:restoreFile'),
  restoreLocal: (name) => ipcRenderer.invoke('backup:restoreLocal', name),
  openBackupFolder: () => ipcRenderer.invoke('backup:openFolder'),
  openDisplay: () => ipcRenderer.invoke('display:open'),
  exportPupils: (args) => ipcRenderer.invoke('csv:exportPupils', args),
  // Automatic updates: status, "Restart now", and live state changes.
  updateStatus: () => ipcRenderer.invoke('update:status'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  dismissUpdateNote: () => ipcRenderer.invoke('update:dismiss'),
  onUpdate: (fn) => ipcRenderer.on('app:update', (ev, state) => fn(state)),
});
