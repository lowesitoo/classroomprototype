// Redraws the app icon at 1024×1024 for macOS (which needs at least 512 px) from the same artwork as
// build/icon.png: the mage from src/js/art.js on the purple, gold-framed tile.
// Usage (from app/): ./node_modules/.bin/electron build/make-mac-icon.js [level] [out.png]
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const level = Number(process.argv[2]) || 6;
const out = path.resolve(process.argv[3] || path.join(__dirname, 'icon-mac.png'));
const SIZE = 1024;

app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false, width: SIZE, height: SIZE, useContentSize: true, transparent: true, frame: false, backgroundColor: '#00000000',
    webPreferences: { offscreen: true } });
  const html = `<!doctype html><html><head><style>html,body{margin:0;background:transparent;width:${SIZE}px;height:${SIZE}px;overflow:hidden}</style>
    <script src="${path.join(__dirname, '..', 'src', 'js', 'art.js').replace(/\\/g, '/')}"></script></head><body>
    <svg id="tile" width="${SIZE}" height="${SIZE}" viewBox="0 0 256 256" xmlns="http://www.w3.org/2000/svg">
      <defs><radialGradient id="bg" cx="50%" cy="42%" r="70%"><stop offset="0" stop-color="#5a3cc4"/><stop offset="1" stop-color="#2a1d6b"/></radialGradient></defs>
      <rect x="7" y="7" width="242" height="242" rx="46" fill="url(#bg)" stroke="#f5c542" stroke-width="8"/>
      <g id="hero"></g>
    </svg>
    <script>
      const svg = Art.character({ archetype: 'mage', skin: 2, hair: '#2e1c12', hairStyle: 2 }, ${level}, { size: 176 });
      const holder = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      holder.innerHTML = svg;
      const inner = holder.querySelector('svg');
      inner.setAttribute('x', 40); inner.setAttribute('y', 34); inner.setAttribute('width', 176); inner.setAttribute('height', 176);
      document.getElementById('hero').appendChild(inner);
    </script></body></html>`;
  const file = path.join(app.getPath('temp'), 'cq-mac-icon.html');
  fs.writeFileSync(file, html);
  await w.loadFile(file);
  await new Promise((r) => setTimeout(r, 400));
  const img = await w.webContents.capturePage({ x: 0, y: 0, width: SIZE, height: SIZE });
  fs.writeFileSync(out, img.resize({ width: SIZE, height: SIZE }).toPNG());
  console.log('wrote', out, img.getSize());
  app.quit();
});
