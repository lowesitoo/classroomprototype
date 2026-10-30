// Electron script: records player.html to an MP4 in real time. Usage: electron record.js <out.mp4>
const { app, BrowserWindow } = require('electron');
const path = require('path');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.whenReady().then(async () => {
  const out = process.argv[process.argv.length - 1];
  const w = new BrowserWindow({ show: true, width: 980, height: 600, useContentSize: true,
    webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false } });
  await w.loadFile(path.join(__dirname, 'player.html'), { query: Object.assign({ dir: __dirname, out }, process.env.FRAMES ? { frames: process.env.FRAMES } : {}) });
  let last = '';
  const timer = setInterval(() => {
    const t = w.getTitle();
    if (t !== last && /^(DONE|ERROR)/.test(t)) { console.log(t); clearInterval(timer); setTimeout(() => app.quit(), 500); }
    if (t !== last && /0s$/.test(t)) console.log(t);
    last = t;
  }, 1000);
});
