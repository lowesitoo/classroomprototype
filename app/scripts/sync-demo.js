// Copies the shared, framework-free modules from the desktop app (canonical source)
// to the browser demo at the repo root. Run after editing any of them:
//   npm run sync-demo        (tests/shared-code.test.js fails if they drift)
'use strict';
const fs = require('fs');
const path = require('path');

const SHARED = ['engine.js', 'data.js', 'art.js'];
const from = path.join(__dirname, '..', 'src', 'js');
const to = path.join(__dirname, '..', '..', 'js');

for (const f of SHARED) {
  const src = fs.readFileSync(path.join(from, f));
  const dest = path.join(to, f);
  const same = fs.existsSync(dest) && Buffer.compare(fs.readFileSync(dest), src) === 0;
  if (!same) fs.writeFileSync(dest, src);
  console.log(`${same ? 'unchanged' : 'updated  '}  js/${f}`);
}

module.exports = { SHARED };
