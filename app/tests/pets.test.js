// Pets: grow from good work (scores most), stages are kept, the gold shop never breaks the ledger rules.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const W = require('../db/workspace.js');
const E = require('../src/js/engine.js');

let rid = 0;
const req = () => 'pets-request-' + (++rid).toString().padStart(6, '0');
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cq-pets-')), 'classroom-quest.db');

function setup() {
  const ws = W.open(tmp());
  const r = ws.api.setupWorkspace({ requestId: req(), teacherName: 'Teacher A', yearName: 'SY 2026–2027', gradeName: 'Grade 4',
    subjects: ['Math 4'], pupils: ['Ana Santos', 'Ben Cruz'] });
  const view = ws.api.getClassView({ classId: r.classId });
  const pid = Object.fromEntries(view.students.map((s) => [s.firstName, s.id]));
  const subjectId = view.context.subjects[0].id;
  const quiz = (scores, opts) => {
    const id = ws.api.createAssessment({ requestId: req(), subjectId, title: 'Quiz ' + rid, category: (opts && opts.category) || 'Quiz', kind: 'score', max: 20, date: '2026-10-01' }).id;
    const results = {};
    for (const [name, sc] of Object.entries(scores)) results[pid[name]] = typeof sc === 'object' ? sc : { status: 'present', score: sc };
    ws.api.saveResults({ requestId: req(), assessmentId: id, results });
    return id;
  };
  const view2 = () => ws.api.getClassView({ classId: r.classId });
  return { ws, api: ws.api, yearId: r.yearId, classId: r.classId, pid, quiz, view: view2 };
}
const info = (v, sid) => E.petInfo(v, sid, (v.petPeak || {})[sid]);

test('snacks follow the score bands, with improvement and make-ups also counting', () => {
  const { quiz, view, pid } = setup();
  quiz({ Ana: 20, Ben: 12 }); // 100% → top (3); 60% → nothing
  quiz({ Ana: 17, Ben: 16 }); // 85% → great (2); 80% → pass (1) and Ben improved 20 points → improve (2)
  quiz({ Ana: 15, Ben: { status: 'makeup_done', score: 10 } }); // 75% → pass (1); 50% make-up → makeup (1)
  const v = view();
  const a = info(v, pid.Ana), b = info(v, pid.Ben);
  assert.deepEqual([a.counts.top, a.counts.great, a.counts.pass], [1, 1, 1]);
  assert.equal(a.growth, 3 + 2 + 1);
  assert.equal(b.counts.improve, 1, 'improvement feeds the pet');
  assert.equal(b.counts.makeup, 1);
  assert.equal(b.growth, 1 + 2 + 1);
  assert.ok(a.growth > b.growth, 'higher scores grow the pet faster');
});

test('every pupil has a pet from day one; teachers can choose species and name', () => {
  const { api, yearId, view, pid } = setup();
  const v = view();
  for (const sid of Object.values(pid)) {
    assert.ok(E.PET.SPECIES.some((x) => x.id === v.pets[sid].species), 'a species for everyone');
    assert.equal(info(v, sid).stageName, 'Egg');
  }
  api.savePet({ requestId: req(), yearId, pupilId: pid.Ana, species: 'owl', name: 'Hootie' });
  assert.deepEqual([view().pets[pid.Ana].species, view().pets[pid.Ana].name], ['owl', 'Hootie']);
  assert.throws(() => api.savePet({ requestId: req(), yearId, pupilId: pid.Ana, species: 'unicorn-pony' }), /Unknown pet/);
});

test('a pet that reaches a stage keeps it after a correction lowers its snacks', () => {
  const { api, quiz, view, pid } = setup();
  const ids = [quiz({ Ana: 20 }), quiz({ Ana: 20 }), quiz({ Ana: 20 }), quiz({ Ana: 20 })]; // 12 snacks → Hatchling
  let v = view();
  assert.equal(info(v, pid.Ana).stageName, 'Hatchling');
  const report = v.batches[v.batches.length - 1];
  assert.ok(v.batches.some((b) => (b.petUps || []).some((x) => x.sid === pid.Ana && x.name === 'Hatchling')), 'the save that hatched it records it');
  assert.ok(report);
  api.saveResults({ requestId: req(), assessmentId: ids[0], results: { [pid.Ana]: { status: 'present', score: 0 } } });
  v = view();
  // 0 on quiz 1 removes its 3 snacks, and quiz 2 now counts as an improvement (+2): 12 − 3 + 2.
  assert.equal(info(v, pid.Ana).growth, 11, 'snacks follow the corrected score');
  assert.equal(info(v, pid.Ana).stageName, 'Hatchling', 'but the stage is kept');
});

test('the shop spends gold through new ledger rows; undo returns it; rules are enforced', () => {
  const { ws, api, yearId, quiz, view, pid } = setup();
  for (let i = 0; i < 6; i++) quiz({ Ana: 20 });
  const gold0 = E.totals(view(), pid.Ana).gold;
  assert.ok(gold0 >= 24, 'enough gold for the test: ' + gold0);
  const growth0 = info(view(), pid.Ana).growth;

  const t = api.buyPetItem({ requestId: req(), yearId, pupilId: pid.Ana, itemId: 'treat' });
  assert.equal(E.totals(view(), pid.Ana).gold, gold0 - 6);
  assert.equal(info(view(), pid.Ana).growth, growth0 + 2, 'a treat adds growth');
  api.buyPetItem({ requestId: req(), yearId, pupilId: pid.Ana, itemId: 'bow' });
  assert.deepEqual(info(view(), pid.Ana).accessories, ['bow']);
  assert.throws(() => api.buyPetItem({ requestId: req(), yearId, pupilId: pid.Ana, itemId: 'bow' }), /Already has/);
  assert.throws(() => api.buyPetItem({ requestId: req(), yearId, pupilId: pid.Ben, itemId: 'cape' }), /Not enough gold/);
  assert.throws(() => api.buyPetItem({ requestId: req(), yearId, pupilId: pid.Ana, itemId: 'rocket' }), /Unknown shop item/);
  // Idempotent: the same request id buys once.
  const rq = req();
  api.buyPetItem({ requestId: rq, yearId, pupilId: pid.Ana, itemId: 'treat' });
  const g = E.totals(view(), pid.Ana).gold;
  api.buyPetItem({ requestId: rq, yearId, pupilId: pid.Ana, itemId: 'treat' });
  assert.equal(E.totals(view(), pid.Ana).gold, g, 'a repeated request does not buy twice');

  api.refundPetItem({ requestId: req(), ledgerId: t.ledgerId });
  assert.equal(info(view(), pid.Ana).counts.treat, 1, 'the undone treat no longer counts');
  assert.throws(() => api.refundPetItem({ requestId: req(), ledgerId: t.ledgerId }), /already undone/);
  assert.equal(ws.db.prepare("SELECT COUNT(*) AS n FROM ledger WHERE kind IN ('purchase', 'refund')").get().n, 4, 'purchases and undo are rows, nothing edited');

  // Purchases never disturb reward integrity: re-saving changes nothing and Check data stays clean.
  const before = ws.db.prepare('SELECT COUNT(*) AS n FROM ledger').get().n;
  const v = view();
  const aId = v.assessments[0].id;
  api.saveResults({ requestId: req(), assessmentId: aId, results: { [pid.Ana]: { status: 'present', score: 20 } } });
  assert.equal(ws.db.prepare('SELECT COUNT(*) AS n FROM ledger').get().n, before, 'reconcile leaves shop rows alone');
  const check = api.checkData();
  assert.equal(check.years.reduce((n, y) => n + y.mismatches, 0), 0);
});

test('a completed year refuses pet changes', () => {
  const { api, yearId, pid } = setup();
  api.completeYear({ requestId: req(), yearId, confirmName: 'SY 2026–2027' });
  assert.throws(() => api.buyPetItem({ requestId: req(), yearId, pupilId: pid.Ana, itemId: 'treat' }), /read-only/);
  assert.throws(() => api.savePet({ requestId: req(), yearId, pupilId: pid.Ana, species: 'fox' }), /read-only/);
});

test('the projector gets each pet and pet evolutions, still without scores', () => {
  const { api, classId, quiz, pid } = setup();
  quiz({ Ana: 20, Ben: 20 }); quiz({ Ana: 20, Ben: 20 }); quiz({ Ana: 20, Ben: 20 }); quiz({ Ana: 20, Ben: 20 });
  const d = api.getDisplayData({ classId });
  const ana = d.pupils.find((p) => p.id === pid.Ana);
  assert.equal(ana.pet.stage, 1);
  assert.ok(ana.pet.species && ana.pet.name);
  assert.equal('growth' in ana.pet, false, 'no snack counts (derived from scores) on the projector');
  assert.ok(d.lastBatch.petUps.some((x) => x.sid === pid.Ana && x.name === 'Hatchling'));
  assert.equal(JSON.stringify(d).includes('"score"'), false);
});
