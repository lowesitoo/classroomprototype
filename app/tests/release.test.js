// M7: release checks that don't need a running app — hardening fuses on the built exe, roster order.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const W = require('../db/workspace.js');

const { PACKAGED_EXE: EXE } = require('./journeys/harness.js');

test('the packaged exe has the hardening fuses set as configured', { skip: !fs.existsSync(EXE) && 'no unpacked build (run npm run build:dir)' }, async () => {
  const { getCurrentFuseWire, FuseV1Options } = require('@electron/fuses');
  // macOS: the fuses live in the framework inside the .app bundle, which @electron/fuses finds from the bundle path.
  const wire = await getCurrentFuseWire(process.platform === 'darwin' ? EXE.replace(/\/Contents\/MacOS\/[^/]+$/, '') : EXE);
  const on = (opt) => wire[opt] === '1'.charCodeAt(0) || wire[opt] === 1 || wire[opt] === '1';
  assert.equal(on(FuseV1Options.RunAsNode), false, 'ELECTRON_RUN_AS_NODE cannot turn the app into Node');
  assert.equal(on(FuseV1Options.EnableNodeOptionsEnvironmentVariable), false, 'NODE_OPTIONS is ignored');
  assert.equal(on(FuseV1Options.EnableNodeCliInspectArguments), false, '--inspect is ignored');
  assert.equal(on(FuseV1Options.OnlyLoadAppFromAsar), true, 'only the packaged app.asar is loaded');
  assert.equal(on(FuseV1Options.EnableEmbeddedAsarIntegrityValidation), true, 'app.asar integrity is checked');
  assert.equal(on(FuseV1Options.EnableCookieEncryption), true);
});

test('pupils appear in the order they were entered (not in a random tie order)', () => {
  const ws = W.open(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cq-rel-')), 'classroom-quest.db'));
  const names = ['Zoe Uy', 'Ana Santos', 'Miguel Reyes', 'Ben Cruz', 'Lia Tan', 'Carlo Lim', 'Ivy Go', 'Ed Sy', 'Fe Ong', 'Gil Yap', 'Hana Co', 'Jo Ang'];
  const s = ws.api.setupWorkspace({ requestId: 'rel-000001', teacherName: 'T', yearName: 'AY 2026–2027', gradeName: 'Grade 4', subjects: ['Math 4'], pupils: names });
  assert.deepEqual(ws.api.getClassView({ classId: s.classId }).students.map((p) => p.name), names);
  ws.api.addPupils({ requestId: 'rel-000002', classId: s.classId, pupils: ['Kim Dy', 'Al Po'] });
  assert.deepEqual(ws.api.getClassView({ classId: s.classId }).students.map((p) => p.name).slice(-2), ['Kim Dy', 'Al Po']);
});
