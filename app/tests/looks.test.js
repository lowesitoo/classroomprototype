// Girl / boy looks: teacher-set per pupil, validated, kept across screens and the projector.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const W = require('../db/workspace.js');

let rid = 0;
const req = () => 'looks-request-' + (++rid).toString().padStart(6, '0');

function setup() {
  const ws = W.open(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cq-looks-')), 'classroom-quest.db'));
  const r = ws.api.setupWorkspace({ requestId: req(), teacherName: 'Teacher A', yearName: 'SY 2026–2027', gradeName: 'Grade 4',
    subjects: ['Math 4'], pupils: ['Ana Santos', 'Ben Cruz'] });
  const view = () => ws.api.getClassView({ classId: r.classId });
  const pid = Object.fromEntries(view().students.map((s) => [s.firstName, s.id]));
  return { ws, api: ws.api, r, view, pid };
}

test('a new pupil has no look yet; the teacher sets girl or boy and a hair style', () => {
  const { api, view, pid } = setup();
  assert.equal(view().students.find((s) => s.id === pid.Ana).look, null);
  api.savePupil({ requestId: req(), pupil: { id: pid.Ana, look: 'girl', hairStyle: 2 } });
  api.savePupil({ requestId: req(), pupil: { id: pid.Ben, look: 'boy' } });
  const ana = view().students.find((s) => s.id === pid.Ana), ben = view().students.find((s) => s.id === pid.Ben);
  assert.deepEqual([ana.look, ana.hairStyle], ['girl', 2]);
  assert.equal(ben.look, 'boy');
  // Editing the name keeps the look and hair.
  api.savePupil({ requestId: req(), pupil: { id: pid.Ana, firstName: 'Anna' } });
  const again = view().students.find((s) => s.id === pid.Ana);
  assert.deepEqual([again.firstName, again.look, again.hairStyle], ['Anna', 'girl', 2]);
});

test('invalid looks and hair styles are refused and change nothing', () => {
  const { api, view, pid } = setup();
  assert.throws(() => api.savePupil({ requestId: req(), pupil: { id: pid.Ana, look: 'robot' } }), /girl or boy/);
  assert.throws(() => api.savePupil({ requestId: req(), pupil: { id: pid.Ana, hairStyle: 9 } }), /hair style/);
  assert.equal(view().students.find((s) => s.id === pid.Ana).look, null);
});

test('the projector gets the look, and the year overview lists it', () => {
  const { api, r, pid } = setup();
  api.savePupil({ requestId: req(), pupil: { id: pid.Ana, look: 'girl' } });
  assert.equal(api.getDisplayData({ classId: r.classId }).pupils.find((p) => p.id === pid.Ana).look, 'girl');
  assert.equal(api.getYearOverview({ yearId: r.yearId }).pupils.find((p) => p.id === pid.Ana).look, 'girl');
});

test('art: girls and boys are drawn differently for every character type and hair style', () => {
  global.window = global.window || {};
  require('../src/js/art.js');
  const A = global.window.Art;
  for (const arch of Object.keys(A.ARCH)) {
    for (let h = 0; h < 4; h++) {
      const g = A.character({ archetype: arch, skin: 1, hair: '#222', hairStyle: h, look: 'girl' }, 5, { size: 120 });
      const b = A.character({ archetype: arch, skin: 1, hair: '#222', hairStyle: h, look: 'boy' }, 5, { size: 120 });
      assert.notEqual(g.replace(/cq\d+/g, ''), b.replace(/cq\d+/g, ''), `${arch} style ${h}`);
      assert.match(g, /#e8587a/, 'girls have pink lips');
    }
  }
  assert.equal(A.lookOf({ hairStyle: 1 }), 'girl', 'unset look falls back to the old hair style');
  assert.equal(A.lookOf({ hairStyle: 3 }), 'boy');
});
