// Bridge between the screens (renderer) and the main process. Only these calls are exposed.
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cq', {
  desktop: true,
  load: () => ipcRenderer.invoke('state:load'),
  save: (state) => ipcRenderer.invoke('state:save', state),
  savePatch: (patch) => ipcRenderer.invoke('state:patch', patch),
  onChanged: (fn) => ipcRenderer.on('state:changed', () => fn()),
  backupInfo: () => ipcRenderer.invoke('backup:info'),
  exportBackup: () => ipcRenderer.invoke('backup:export'),
  restoreFromFile: () => ipcRenderer.invoke('backup:restoreFile'),
  restoreLocal: (name) => ipcRenderer.invoke('backup:restoreLocal', name),
  openBackupFolder: () => ipcRenderer.invoke('backup:openFolder'),
  resetDemo: () => ipcRenderer.invoke('demo:reset'),
  openDisplay: () => ipcRenderer.invoke('display:open'),
});
