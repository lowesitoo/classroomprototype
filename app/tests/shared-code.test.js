// The browser demo (repo root) and the desktop app share the reward engine, demo data
// and character art. app/src/js is the canonical copy; `npm run sync-demo` copies it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const SHARED = ['engine.js', 'data.js', 'art.js'];
for (const f of SHARED) {
  test(`browser demo js/${f} is identical to app/src/js/${f}`, () => {
    const app = fs.readFileSync(path.join(__dirname, '..', 'src', 'js', f), 'utf8');
    const demo = fs.readFileSync(path.join(__dirname, '..', '..', 'js', f), 'utf8');
    assert.ok(app === demo, `js/${f} has drifted from app/src/js/${f} — run: npm run sync-demo`);
  });
}

test('shared modules use no Electron or Node-only APIs (they must run in the browser demo)', () => {
  for (const f of SHARED) {
    const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'js', f), 'utf8');
    assert.doesNotMatch(src, /window\.cq\b|require\(['"](electron|fs|path|node:)/, f);
  }
});
