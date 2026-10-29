// Electron entry used by journey tests to open the browser demo in a plain, isolated window
// (no preload, no Node), exactly like a normal web browser would.
'use strict';
const { app, BrowserWindow } = require('electron');
app.setPath('userData', process.env.CQ_TEST_PROFILE);
app.whenReady().then(() => {
  const win = new BrowserWindow({ width: 1440, height: 900, webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false } });
  win.loadURL(process.env.CQ_TEST_URL);
});
app.on('window-all-closed', () => app.quit());
