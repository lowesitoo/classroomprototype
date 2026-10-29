// The browser demo (repo root, deployed to Vercel) is frozen at its Phase A version (Phase B, D8).
// The desktop engine now evolves separately, so instead of "demo == app" these tests pin the demo
// files to their exact contents. If one of these fails, the demo was changed: that needs approval.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..', '..');
const PINNED = {
  'index.html': '93ed819bb212be5c77c0893a0a3373689e8f7a6d82c1f1a288fa62d656b65e94',
  'js/app.js': '676eebd65f28e98f547d9ce09bda19d4ceb311412ed91de8477bba010c3ebfa6',
  'js/engine.js': 'ddfbae73d5b9b535bb7daa28ef64bcd322c1fde645c2405874344fa2d9e23ecb',
  'js/data.js': '11f565d6269b9485e772d5f00f2aa3fa5a841b0d860543179ec44a0a251e9d83',
  'js/art.js': '8c6282cecc3153e208cd632f1f868c276e8cd0b85bc37cf6d5581880c5f1ba49',
  'css/styles.css': '4781d5f6e3fec9f7c1b43b9a2161a6bf5549be43b060cbb33147bcc8b54c627f',
};

for (const [file, sha] of Object.entries(PINNED)) {
  test(`browser demo ${file} is unchanged`, () => {
    const actual = crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, file))).digest('hex');
    assert.equal(actual, sha, `${file} changed. The browser demo is frozen (D8); changes need approval.`);
  });
}

test('the desktop app does not load or bundle the demo seed (fresh installs start empty)', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'index.html'), 'utf8');
  assert.doesNotMatch(html, /data\.js/, 'src/index.html must not load the demo data');
  assert.equal(fs.existsSync(path.join(__dirname, '..', 'src', 'js', 'data.js')), false, 'demo seed must not be in src/');
});
