/*
 * Minimal harness for user-journey tests: launches Electron (the desktop app, or a
 * plain window for the browser demo) with a debugging port and drives pages through
 * the Chrome DevTools Protocol. No extra dependencies (uses Node's fetch/WebSocket).
 * Every launch uses its own temporary data folder; real user data is never touched.
 */
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');

const APP_DIR = path.resolve(__dirname, '..', '..');
const ELECTRON = (() => { try { return require('electron'); } catch (e) { return null; } })(); // path to electron.exe
/** The packaged app built by build:dir (Windows) or build:dir:mac (macOS, Apple Silicon). */
const PACKAGED_EXE = process.platform === 'darwin'
  ? path.join(__dirname, '..', '..', 'dist', 'mac-arm64', 'Classroom Quest.app', 'Contents', 'MacOS', 'Classroom Quest')
  : path.join(__dirname, '..', '..', 'dist', 'win-unpacked', 'Classroom Quest.exe');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function freePort() {
  return new Promise((res) => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => res(p)); }); });
}
function tempDir(prefix) { return fs.mkdtempSync(path.join(os.tmpdir(), prefix)); }

async function waitFor(fn, what, timeout) {
  const end = Date.now() + (timeout || 15000);
  let last;
  while (Date.now() < end) {
    try { last = await fn(); if (last) return last; } catch (e) { last = e; }
    await sleep(150);
  }
  throw new Error('Timed out waiting for ' + what + (last instanceof Error ? ': ' + last.message : ''));
}

class Page {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map(); this.console = []; this.closed = false;
    ws.onclose = () => { this.closed = true; for (const r of this.pending.values()) r({ error: { message: 'page closed' } }); this.pending.clear(); };
    ws.onmessage = (m) => {
      const d = JSON.parse(m.data);
      if (d.id && this.pending.has(d.id)) { this.pending.get(d.id)(d); this.pending.delete(d.id); }
      if (d.method === 'Runtime.exceptionThrown') this.console.push({ level: 'error', text: d.params.exceptionDetails.text + ' ' + ((d.params.exceptionDetails.exception || {}).description || '') });
      if (d.method === 'Runtime.consoleAPICalled') this.console.push({ level: d.params.type, text: d.params.args.map((a) => a.value || a.description).join(' ') });
      if (d.method === 'Log.entryAdded') this.console.push({ level: d.params.entry.level, text: d.params.entry.text });
    };
  }
  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    const p = new Page(ws);
    await p.send('Runtime.enable'); await p.send('Log.enable');
    return p;
  }
  send(method, params) {
    if (this.closed) return Promise.resolve({ error: { message: 'page closed' } });
    return new Promise((res) => {
      const id = ++this.id;
      const timer = setTimeout(() => { this.pending.delete(id); res({ error: { message: method + ' timed out' } }); }, 10000);
      this.pending.set(id, (d) => { clearTimeout(timer); res(d); });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  /** Evaluate an expression (awaited) and return its JSON value; throws on page exceptions. */
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.error) throw new Error(r.error.message);
    if (r.result.exceptionDetails) throw new Error('Page error: ' + (r.result.exceptionDetails.exception || {}).description);
    return r.result.result.value;
  }
  async key(key, opts) {
    const codes = { Enter: 13, ArrowDown: 40, ArrowUp: 38, Backspace: 8, Tab: 9, Escape: 27 };
    const keyCode = codes[key] || key.toUpperCase().charCodeAt(0);
    const base = { key, code: key.length === 1 ? 'Key' + key.toUpperCase() : key, windowsVirtualKeyCode: keyCode, modifiers: (opts && opts.shift) ? 8 : 0 };
    await this.send('Input.dispatchKeyEvent', Object.assign({ type: 'keyDown' }, base, key.length === 1 ? { text: key } : {}));
    await this.send('Input.dispatchKeyEvent', Object.assign({ type: 'keyUp' }, base));
  }
  type(text) { return this.send('Input.insertText', { text }); }
  errors() { return this.console.filter((c) => c.level === 'error'); }
  close() { try { this.ws.close(); } catch (e) { /* ignore */ } }
}

// Every launched process is tracked so a failing test can never leave Electron running.
const running = new Set();
async function closeAll() {
  for (const h of Array.from(running)) { try { await h.close(); } catch (e) { try { h.proc.kill(); } catch (x) { /* gone */ } } }
}

/** Launch Electron with args; returns { proc, port, page(match), close() }. */
async function launch(args, env) {
  if (!ELECTRON) throw new Error('Electron is not installed (npm install)');
  const port = await freePort();
  const proc = spawn(ELECTRON, args.concat(['--remote-debugging-port=' + port]), {
    cwd: APP_DIR, env: Object.assign({}, process.env, env, { ELECTRON_ENABLE_LOGGING: '0' }), stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  proc.stdout.on('data', (d) => { output += d; });
  proc.stderr.on('data', (d) => { output += d; });
  const exited = new Promise((res) => proc.on('exit', res));
  const pages = new Map();
  const handle = {
    proc, port, get output() { return output; },
    async page(match) {
      const target = await waitFor(async () => {
        const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
        return list.find((t) => t.type === 'page' && t.url.includes(match));
      }, 'page ' + match);
      if (!pages.has(target.id)) pages.set(target.id, await Page.connect(target.webSocketDebuggerUrl));
      return pages.get(target.id);
    },
    async close() {
      running.delete(handle);
      for (const p of pages.values()) { if (!p.closed) { try { await p.eval('setTimeout(() => window.close(), 50), 1'); } catch (e) { /* window may be gone */ } } p.close(); }
      const done = await Promise.race([exited.then(() => true), sleep(8000).then(() => false)]);
      if (!done) { proc.kill(); await exited; }
    },
    exited,
  };
  running.add(handle);
  return handle;
}

/** Launch the desktop app on an isolated data folder (dialogs answered from a JSON file). */
async function launchApp(dataDir, opts) {
  const dialogFile = path.join(dataDir, 'test-dialogs.json');
  if (!fs.existsSync(dialogFile)) fs.writeFileSync(dialogFile, '{}');
  const exe = opts && opts.packagedExe;
  const env = { CQ_DATA_DIR: dataDir, CQ_TEST_AUTOMATION: '1', CQ_TEST_DIALOG_FILE: dialogFile };
  if (exe) {
    const port = await freePort();
    const proc = spawn(exe, ['--remote-debugging-port=' + port].concat((opts && opts.args) || []), { env: Object.assign({}, process.env, env), stdio: 'ignore' });
    const exited = new Promise((res) => proc.on('exit', res));
    const pages = new Map();
    const handle = {
      proc, exited,
      /** The main window, or the first window whose URL contains `match` (e.g. 'window=display'). */
      async page(match) {
        const t = await waitFor(async () => (await (await fetch(`http://127.0.0.1:${port}/json`)).json())
          .find((x) => x.type === 'page' && x.url.includes(match || 'index.html')), 'packaged app page ' + (match || ''), 30000);
        if (!pages.has(t.id)) pages.set(t.id, await Page.connect(t.webSocketDebuggerUrl));
        return pages.get(t.id);
      },
      async close() {
        running.delete(handle);
        for (const page of pages.values()) { if (!page.closed) { try { await page.eval('setTimeout(() => window.close(), 50), 1'); } catch (e) { /* gone */ } } page.close(); }
        if (!(await Promise.race([exited.then(() => true), sleep(8000).then(() => false)]))) { proc.kill(); await exited; }
      },
    };
    running.add(handle);
    return handle;
  }
  const h = await launch(['.'], env);
  h.answerDialogs = (answers) => fs.writeFileSync(dialogFile, JSON.stringify(answers));
  return h;
}

/** Wait until the app page has booted (state loaded and first screen rendered). */
async function ready(page) {
  await waitFor(() => page.eval('!!(window.CQ && window.CQ.state && document.querySelector("#view").children.length)'), 'app ready');
}

module.exports = { APP_DIR, ELECTRON, PACKAGED_EXE, launch, launchApp, ready, waitFor, sleep, tempDir, freePort, closeAll };
