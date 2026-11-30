// User journeys on the real desktop app (format 2) and the real browser demo.
// Isolated temporary data folders; fictional pupils only. Run with: npm run test:journeys
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const H = require('./harness.js');

test.afterEach(() => H.closeAll()); // never leave Electron running, even when a test fails
const skip = !H.ELECTRON && 'Electron runtime not installed';
const REPO = path.resolve(H.APP_DIR, '..');
const FIXTURE = path.join(H.APP_DIR, 'tests', 'fixtures', 'v0.1.0-demo.cqbackup');
const PACKAGED = H.PACKAGED_EXE;

const snapshotJs = `(() => { const s = CQ.state; return {
  ledger: s.ledger.length, reports: s.batches.length,
  xp: Object.fromEntries(s.students.map((p) => [p.id, Engine.totals(s, p.id).xp])),
  results: s.results }; })()`;

const focused = (page) => page.eval(`document.activeElement.closest('tr') && document.activeElement.closest('tr').dataset.sid`);
async function expectFocus(page, sid, what) {
  try { await H.waitFor(async () => (await focused(page)) === sid, what); } catch (e) {
    const ctx = await page.eval(`({ active: document.activeElement && document.activeElement.outerHTML.slice(0, 160) })`).catch(() => ({}));
    throw new Error(e.message + ' — ' + JSON.stringify(ctx));
  }
}
async function ready(page) {
  await H.waitFor(() => page.eval('!!(window.CQ && document.querySelector("#view").children.length)'), 'app ready');
}
async function route(page, hash, check) {
  await page.eval(`location.hash = '${hash}'`);
  await H.waitFor(() => page.eval(check), 'route ' + hash);
}
/** Complete first-run setup through the real form. */
async function setupThroughUi(page, pupils, section) {
  await H.waitFor(() => page.eval(`!!document.querySelector('#setup-form')`), 'setup screen');
  await page.eval(`(() => {
    const set = (id, v) => { const el = document.querySelector(id); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
    set('#su-teacher', 'Teacher Test'); set('#su-grade', 'Grade 4'); set('#su-class', ${JSON.stringify(section === undefined ? 'Archimedes' : section)});
    document.querySelector('[data-subject="Math"]').click(); document.querySelector('[data-subject="English"]').click();
    set('#su-pupils', ${JSON.stringify(pupils.join('\n'))});
    document.querySelector('#su-create').click(); return 1; })()`);
  await H.waitFor(() => page.eval(`!!(CQ.state && CQ.state.students.length === ${pupils.length})`), 'workspace created');
}
async function createQuiz(page, title) {
  await route(page, '#/scores?new=1', `!!document.querySelector('#quick-new')`);
  await page.eval(`(() => { document.querySelector('#qn-title').value = ${JSON.stringify(title)}; document.querySelector('#qn-max').value = '20';
    document.querySelector('#quick-new').requestSubmit(); return 1; })()`);
  await H.waitFor(() => page.eval(`!!document.querySelector('#entry-table') && CQ.state.assessments.some((a) => a.title === ${JSON.stringify(title)})`), 'assessment created');
  return page.eval(`CQ.state.assessments.find((a) => a.title === ${JSON.stringify(title)}).id`);
}
async function saveGrid(page) {
  const before = await page.eval('CQ.state.batches.length');
  await page.eval(`document.querySelector('#save-btn').click(), 1`);
  await H.waitFor(() => page.eval(`location.hash.startsWith('#/rewards/') && CQ.state.batches.length > ${before}`), 'saved');
  return page.eval('CQ.state.batches[CQ.state.batches.length - 1]');
}
const rowSid = (page, i) => page.eval(`document.querySelectorAll('#entry-table tbody tr')[${i}].dataset.sid`);
const focusRow = (page, sid) => page.eval(`(() => { const el = document.querySelector('tr[data-sid="${sid}"] .score-in'); el.focus(); el.select(); return true; })()`);
async function migrateFixture(page) {
  await H.waitFor(() => page.eval(`!!document.querySelector('#mg-go')`), 'migration review');
  await page.eval(`document.querySelector('#mg-go').click(), 1`);
  await H.waitFor(() => page.eval(`!!document.querySelector('#mg-continue')`), 'migration summary');
  await page.eval(`document.querySelector('#mg-continue').click(), 1`);
  await H.waitFor(() => page.eval('!!(CQ.state && CQ.state.students.length === 16)'), 'migrated workspace');
}

test('fresh install: empty workspace, setup, keyboard score entry, no duplicate rewards, persistence', { skip, timeout: 150000 }, async () => {
  const dir = H.tempDir('cq-journey-');
  let app = await H.launchApp(dir);
  let page = await app.page('index.html');
  await ready(page);
  assert.equal(await page.eval(`!!document.querySelector('#setup-form')`), true, 'first start shows setup, not data');
  assert.equal(await page.eval(`getComputedStyle(document.querySelector('.nav')).display`), 'none');
  assert.match(await page.eval(`document.querySelector('.setup').innerText`), /shares it/);
  await setupThroughUi(page, ['Ana Santos', 'Ben Cruz', 'Carla Reyes', 'Dan Lim', 'Eva Tan', 'Fe Ramos']);
  assert.equal(await page.eval('CQ.state.ledger.length'), 0, 'no demo rewards');
  assert.equal(await page.eval('CQ.state.classInfo.name'), 'Grade 4 · Archimedes');
  assert.deepEqual(await page.eval('CQ.state.context.subjects.map((s) => s.name)'), ['Math 4', 'English 4']);

  const qid = await createQuiz(page, 'Quiz 1');
  const sids = []; for (let i = 0; i < 6; i++) sids.push(await rowSid(page, i));
  await expectFocus(page, sids[0], 'first pupil focused');
  await page.type('18');
  await page.key('Enter');
  await expectFocus(page, sids[1], 'Enter moves to the next pupil');
  await page.type('25');
  await H.waitFor(() => page.eval(`document.querySelector('tr[data-sid="${sids[1]}"]').classList.contains('has-err')`), 'out-of-range error');
  assert.equal(await page.eval(`document.querySelector('#save-btn').disabled`), true, 'save blocked while invalid');
  await page.key('Backspace'); await page.key('Backspace');
  await page.type('16');
  await page.key('Enter');
  await expectFocus(page, sids[2], 'focus on third pupil');
  await page.key('a');
  await H.waitFor(() => page.eval(`document.querySelector('tr[data-sid="${sids[2]}"] .status-in').value === 'absent'`), 'A marks absent');
  await expectFocus(page, sids[3], 'marking absent moves on');
  await page.eval(`(() => { const dt = new DataTransfer(); dt.setData('text/plain', '15\\n14\\nE');
    document.querySelector('tr[data-sid="${sids[3]}"] .score-in').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); return 1; })()`);
  await H.waitFor(() => page.eval(`CQ.state.drafts['${qid}'] && CQ.state.drafts['${qid}'].rows['${sids[5]}'].status === 'excused'`), 'paste fills downward');
  const report = await saveGrid(page);
  assert.equal(report.mode, 'first');
  const afterSave = await page.eval(snapshotJs);
  assert.equal(afterSave.xp[sids[0]], 46 + 10, '18/20 → 46 XP + First Steps');
  assert.equal(afterSave.xp[sids[2]], 0, 'absent: no XP, no penalty');
  assert.equal(afterSave.xp[sids[5]], 0, 'excused: no XP');

  // Saving the same results again grants nothing.
  await page.eval(`document.querySelector('#resave').click(), 1`);
  await H.waitFor(() => page.eval(`CQ.state.batches.length === ${afterSave.reports + 1}`), 're-save');
  assert.equal(await page.eval(`CQ.state.batches[CQ.state.batches.length - 1].entries.length`), 0, 'no duplicate rewards');
  assert.equal(await page.eval('CQ.state.ledger.length'), afterSave.ledger);

  // A correction posts only the difference.
  await route(page, `#/scores?a=${qid}`, `!!document.querySelector('#entry-table')`);
  await focusRow(page, sids[0]);
  await page.type('20');
  const corr = await saveGrid(page);
  assert.equal(corr.mode, 'correction');
  assert.equal(await page.eval(`Engine.totals(CQ.state, '${sids[0]}').xp`), 50 + 10);
  const final = await page.eval(snapshotJs);
  await app.close();

  app = await H.launchApp(dir);
  page = await app.page('index.html');
  await ready(page);
  await H.waitFor(() => page.eval('!!CQ.state'), 'loaded');
  assert.deepEqual(await page.eval(snapshotJs), final, 'everything persisted across restart');
  assert.ok(fs.readdirSync(path.join(dir, 'backups')).some((f) => f.startsWith('auto-')), 'daily backup made');
  assert.deepEqual(page.errors(), []);
});

const wizNext = (page) => page.eval(`document.querySelector('#wiz-next').click(), 1`);
const setVal = (page, sel, v) => page.eval(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); el.value = ${JSON.stringify(v)};
  el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
/** New-year wizard with no grades and no pupils. */
async function wizardEmptyYear(page, name) {
  await route(page, '#/newyear', `!!document.querySelector('#wz-name')`);
  await setVal(page, '#wz-name', name);
  await wizNext(page);
  await H.waitFor(() => page.eval(`!!document.querySelector('input[name="wz-struct"]')`), 'structure step');
  await page.eval(`document.querySelector('input[name="wz-struct"][value="empty"]').click(), 1`);
  await wizNext(page);
  await H.waitFor(() => page.eval(`!!document.querySelector('input[name="wz-pupils"]')`), 'pupils step');
  await wizNext(page);
  await H.waitFor(() => page.eval(`document.querySelector('#wiz-next').textContent.startsWith('Create')`), 'review step');
  await wizNext(page);
}

test('M4: complete (typed name, drafts), read-only grid, wizard cancel and carry-over, fresh start, reopen, history', { skip, timeout: 180000 }, async () => {
  const dir = H.tempDir('cq-journey-');
  const app = await H.launchApp(dir);
  const page = await app.page('index.html');
  await ready(page);
  await setupThroughUi(page, ['Ana Santos', 'Ben Cruz', 'Carla Reyes']);
  const year1 = await page.eval('CQ.state.context.yearName');
  const year1Id = await page.eval('CQ.state.context.yearId');
  const ana = await page.eval(`CQ.state.students.find((p) => p.firstName === 'Ana').id`);
  const quiz = await createQuiz(page, 'Quiz Y1');
  await focusRow(page, ana); await page.type('17');
  await saveGrid(page);
  const y1Ledger = await page.eval('CQ.state.ledger.length');
  await createQuiz(page, 'Unfinished');

  // Complete: the button stays disabled until the exact name is typed and the draft is dealt with.
  await route(page, '#/manage', `!!document.querySelector('#year-lifecycle')`);
  await page.eval(`document.querySelector('#year-lifecycle').click(), 1`);
  await H.waitFor(() => page.eval(`!!document.querySelector('#year-complete')`), 'complete screen');
  assert.match(await page.eval(`document.querySelector('#view').innerText`), /Unfinished/, 'drafts are listed');
  await setVal(page, '#yc-name', year1.replace('–', '-'));
  assert.equal(await page.eval(`document.querySelector('#yc-go').disabled`), true, 'near-miss name');
  await setVal(page, '#yc-name', year1);
  assert.equal(await page.eval(`document.querySelector('#yc-go').disabled`), true, 'draft not yet discarded');
  await page.eval(`document.querySelector('#yc-discard').click(), 1`);
  assert.equal(await page.eval(`document.querySelector('#yc-go').disabled`), false);
  await page.eval(`document.querySelector('#year-complete').requestSubmit(), 1`);
  await H.waitFor(() => page.eval(`CQ.state.context.yearStatus === 'completed' && location.hash.startsWith('#/manage')`), 'completed');
  assert.equal(await page.eval(`CQ.state.assessments.some((a) => a.title === 'Unfinished')`), false, 'draft discarded');
  assert.equal(await page.eval('CQ.state.ledger.length'), y1Ledger, 'rewards kept');
  assert.match(await page.eval(`document.querySelector('#context-bar').innerText`), /read-only/i);

  // Score entry is read-only.
  await route(page, `#/scores?a=${quiz}`, `!!document.querySelector('#entry-table')`);
  assert.equal(await page.eval(`document.querySelector('#save-btn').disabled && [...document.querySelectorAll('#entry-table .score-in')].every((i) => i.disabled)`), true);
  assert.equal(await page.eval(`!document.querySelector('#quick-new') && !document.querySelector('#as-tools')`), true);
  assert.match(await page.eval(`document.querySelector('#view').innerText`), /completed and read-only/);

  // Wizard: cancel writes nothing.
  const years = await page.eval('window.cq.call("getContext", {}).then((c) => c.length)');
  await route(page, '#/newyear', `!!document.querySelector('#wz-name')`);
  await setVal(page, '#wz-name', 'AY 2098–2099');
  await wizNext(page);
  await H.waitFor(() => page.eval(`!!document.querySelector('input[name="wz-struct"]')`), 'structure step');
  await page.eval(`document.querySelector('#wiz-cancel').click(), 1`);
  await H.waitFor(() => page.eval(`location.hash.startsWith('#/manage')`), 'cancelled');
  assert.equal(await page.eval('window.cq.call("getContext", {}).then((c) => c.length)'), years, 'cancel changed nothing');

  // Wizard: copy the structure as Grade 5, carry Ana and Ben (Carla leaves).
  await route(page, '#/newyear', `!!document.querySelector('#wz-name')`);
  const [y1a, y1b] = year1.match(/\d{4}/g).map(Number);
  assert.equal(await page.eval(`document.querySelector('#wz-name').value`), year1.replace(/\d{4}(\D+)\d{4}/, (_, sep) => (y1a + 1) + sep + (y1b + 1)), 'next year name suggested');
  await setVal(page, '#wz-name', 'AY 2099–2100');
  await wizNext(page);
  await H.waitFor(() => page.eval(`!!document.querySelector('#wz-next-grade')`), 'copy structure');
  await page.eval(`document.querySelector('#wz-next-grade').click(), 1`);
  await H.waitFor(() => page.eval(`document.querySelector('input[data-g="0"][data-f="name"]').value === 'Grade 5'`), 'next grade suggested');
  await wizNext(page);
  await H.waitFor(() => page.eval(`document.querySelectorAll('input[data-pupil]').length === 3`), 'pupils to carry over');
  const carla = await page.eval(`[...document.querySelectorAll('input[data-pupil]')].find((i) => i.parentElement.textContent.includes('Carla')).dataset.pupil`);
  await page.eval(`document.querySelector('input[data-pupil="${carla}"]').click(), 1`);
  await wizNext(page);
  await H.waitFor(() => page.eval(`document.querySelector('#wiz-next').textContent.startsWith('Create')`), 'review');
  const review = await page.eval(`document.querySelector('#view').innerText`);
  assert.match(review, /2 pupils carried over/);
  assert.match(review, /Nothing else is copied/);
  await wizNext(page);
  await H.waitFor(() => page.eval(`CQ.state.context.yearName === 'AY 2099–2100' && location.hash.startsWith('#/dashboard')`), 'new year open');
  assert.deepEqual(await page.eval(`CQ.state.students.map((s) => s.firstName).sort()`), ['Ana', 'Ben']);
  assert.equal(await page.eval('CQ.state.context.gradeName'), 'Grade 5');
  assert.deepEqual(await page.eval('CQ.state.context.subjects.map((s) => s.name)'), ['Math 5', 'English 5']);
  assert.deepEqual(await page.eval(`CQ.state.students.map((s) => { const x = Engine.studentSummary(CQ.state, s.id); return [x.level, x.xp, x.gold]; })`), [[1, 0, 0], [1, 0, 0]]);
  assert.equal(await page.eval('CQ.state.ledger.length + CQ.state.assessments.length + Object.keys(CQ.state.achievements).length'), 0);

  // Reopen year 1 with a reason.
  await route(page, `#/year?id=${encodeURIComponent(year1Id)}`, `!!document.querySelector('#year-reopen')`);
  assert.match(await page.eval(`document.querySelector('#view').innerText`), /only/);
  await setVal(page, '#yr-reason', 'Late make-up quiz');
  await page.eval(`document.querySelector('#year-reopen').requestSubmit(), 1`);
  await H.waitFor(() => page.eval(`location.hash.startsWith('#/manage') && !document.querySelector('.notice.warn strong') || !/read-only/.test(document.querySelector('#view').innerText)`), 'reopened');
  const ctx = await page.eval('window.cq.call("getContext", {})');
  assert.equal(ctx.find((y) => y.id === year1Id).status, 'active');

  // History shows it all.
  await route(page, '#/data', `!!document.querySelector('#open-history')`);
  await page.eval(`document.querySelector('#open-history').click(), 1`);
  await H.waitFor(() => page.eval(`document.querySelectorAll('.history-table tr[data-action]').length > 3`), 'history');
  const actions = await page.eval(`[...document.querySelectorAll('.history-table tr[data-action]')].map((r) => r.dataset.action)`);
  for (const a of ['year_completed', 'year_reopened', 'pupils_carried_over', 'year_created', 'scores_saved', 'drafts_discarded']) assert.ok(actions.includes(a), a);
  assert.match(await page.eval(`document.querySelector('.history-table').innerText`), /Late make-up quiz/);
  assert.deepEqual(page.errors(), []);
});

/** Fill and submit the first form matching selector on the Classes & Pupils screen. */
async function submitForm(page, selector, values) {
  await page.eval(`(() => { const f = document.querySelector(${JSON.stringify(selector)});
    if (!f) throw new Error('form not found: ' + ${JSON.stringify(selector)});
    const d = f.closest('details'); if (d) d.open = true;
    for (const [k, v] of Object.entries(${JSON.stringify(values)})) { f.elements[k].value = v; }
    f.requestSubmit(); return 1; })()`);
}
const ctxOptions = (page) => page.eval(`[...document.querySelectorAll('#ctx-class option')].map((o) => o.textContent)`);

test('M2: sections, class move, duplicate check, second year and switching through the Classes & Pupils screen', { skip, timeout: 150000 }, async () => {
  const dir = H.tempDir('cq-journey-');
  const app = await H.launchApp(dir);
  const page = await app.page('index.html');
  await ready(page);
  await setupThroughUi(page, ['Ana Santos', 'Ben Cruz', 'Carla Reyes'], '');
  assert.equal(await page.eval('CQ.state.classInfo.name'), 'Grade 4', 'blank section name allowed for a single class');
  assert.match(await page.eval(`document.querySelector('#context-bar').innerText`), /AY 20\d\d–20\d\d/);

  // A score for Ana, so a later move can be checked against her rewards.
  await createQuiz(page, 'Quiz M2');
  const ana = await page.eval(`CQ.state.students.find((p) => p.firstName === 'Ana').id`);
  await focusRow(page, ana); await page.type('15');
  await saveGrid(page);
  const ledger = await page.eval('CQ.state.ledger.length');
  const anaXp = await page.eval(`Engine.totals(CQ.state, '${ana}').xp`);

  // Second section: the existing (unnamed) one must be named too.
  await route(page, '#/manage', `!!document.querySelector('.grade-card form[data-act="new-class"]')`);
  assert.equal(await page.eval(`!!document.querySelector('form[data-act="new-class"] input[name="firstClassName"]')`), true, 'asks for the first section name');
  await submitForm(page, 'form[data-act="new-class"]', { name: 'Galileo', firstClassName: 'Archimedes' });
  await H.waitFor(async () => JSON.stringify(await ctxOptions(page)) === JSON.stringify(['Grade 4 · Archimedes', 'Grade 4 · Galileo']), 'two named sections in the context bar');

  // Move Ana to Galileo (D11): no reward rows.
  await route(page, '#/manage', `!!document.querySelector('form[data-act="move-pupil"]')`);
  await submitForm(page, `form[data-act="move-pupil"][data-id="${ana}"]`, {});
  await H.waitFor(() => page.eval(`!CQ.state.students.some((p) => p.id === '${ana}')`), 'Ana left the Archimedes roster');
  assert.equal(await page.eval('CQ.state.ledger.length'), ledger, 'moving posted no reward rows');
  const galileo = await page.eval(`[...document.querySelectorAll('#ctx-class option')].find((o) => o.textContent.endsWith('Galileo')).value`);
  await page.eval(`(() => { const s = document.querySelector('#ctx-class'); s.value = '${galileo}'; s.dispatchEvent(new Event('change')); return 1; })()`);
  await H.waitFor(() => page.eval(`CQ.state.context.className === 'Galileo'`), 'Galileo open');
  assert.equal(await page.eval(`Engine.totals(CQ.state, '${ana}').xp`), anaXp, 'her progression for the year is unchanged');

  // Duplicate names are held back until confirmed.
  await route(page, '#/manage', `!!document.querySelector('form[data-act="add-pupils"]')`);
  await submitForm(page, 'form[data-act="add-pupils"]', { names: 'Dan Lim\nBen Cruz' });
  await H.waitFor(() => page.eval(`!!document.querySelector('[data-act="add-anyway"]')`), 'duplicate held back');
  assert.match(await page.eval(`document.querySelector('[data-act="add-anyway"]').closest('.notice').innerText`), /Ben Cruz/);
  await page.eval(`document.querySelector('[data-act="add-anyway"]').click(), 1`);
  await H.waitFor(() => page.eval(`CQ.state.students.filter((p) => p.firstName === 'Ben').length === 1 && CQ.state.students.some((p) => p.firstName === 'Dan')`), 'added to Galileo');

  // Second academic year with the same names: independent.
  await wizardEmptyYear(page, 'AY 2099–2100');
  await H.waitFor(() => page.eval(`location.hash.includes('year=') && !!document.querySelector('form[data-act="new-grade"]') && !document.querySelector('.class-row')`), 'new year screen');
  await submitForm(page, 'form[data-act="new-grade"]', { name: 'Grade 4' });
  await H.waitFor(() => page.eval(`!!document.querySelector('form[data-act="new-subject"]')`), 'grade added');
  await submitForm(page, 'form[data-act="new-subject"]', { name: 'Math 4' });
  await H.waitFor(() => page.eval(`!!document.querySelector('.subj-chip') && document.querySelector('.subj-chip').innerText.includes('Math 4')`), 'subject added');
  await page.eval(`document.querySelector('button[data-act="open-class"]').click(), 1`);
  await H.waitFor(() => page.eval(`CQ.state.context.yearName === 'AY 2099–2100'`), 'switched to the new year');
  assert.equal(await page.eval('CQ.state.assessments.length + CQ.state.ledger.length + CQ.state.students.length'), 0, 'new year starts empty');
  assert.match(await page.eval(`document.querySelector('#ctx-year').selectedOptions[0].textContent`), /2099/);

  // Back to the first year through the context bar: everything is still there.
  await page.eval(`(() => { const s = document.querySelector('#ctx-year'); s.value = s.options[0].value; s.dispatchEvent(new Event('change')); return 1; })()`);
  await H.waitFor(() => page.eval(`CQ.state.context.yearName !== 'AY 2099–2100' && CQ.state.ledger.length === ${ledger}`), 'first year intact');

  // Renaming a section changes no records.
  await route(page, '#/manage', `!!document.querySelector('form[data-act="rename-class"]')`);
  await submitForm(page, 'form[data-act="rename-class"]', { name: 'Sampaguita' });
  await H.waitFor(async () => (await ctxOptions(page)).some((o) => o.endsWith('Sampaguita')), 'renamed');
  assert.equal(await page.eval('CQ.state.ledger.length'), ledger);
  assert.deepEqual(page.errors(), []);
});

const clickAct = (page, act) => page.eval(`(() => { const d = document.querySelector('#as-tools'); if (d) d.open = true;
  const b = document.querySelector('[data-act="${act}"]'); if (!b) throw new Error('no button ${act}'); b.click(); return 1; })()`);

test('M3: rename, archive (results stay visible), restore, delete a draft, per-subject XP, projector payload', { skip, timeout: 150000 }, async () => {
  const dir = H.tempDir('cq-journey-');
  const app = await H.launchApp(dir);
  const page = await app.page('index.html');
  await ready(page);
  await setupThroughUi(page, ['Ana Santos', 'Ben Cruz', 'Carla Reyes']);
  const ana = await page.eval(`CQ.state.students.find((p) => p.firstName === 'Ana').id`);
  const xp = () => page.eval(`Engine.totals(CQ.state, '${ana}').xp`);

  // Two subjects, one level.
  const math = await createQuiz(page, 'Math Quiz 1');
  await focusRow(page, ana); await page.type('18');
  await saveGrid(page);
  await route(page, '#/scores?new=1', `!!document.querySelector('#quick-new')`);
  await page.eval(`(() => { const s = document.querySelector('#qn-subj'); s.value = [...s.options].find((o) => o.textContent === 'English 4').value;
    document.querySelector('#qn-title').value = 'Reading 1'; document.querySelector('#qn-max').value = '10'; document.querySelector('#quick-new').requestSubmit(); return 1; })()`);
  await H.waitFor(() => page.eval(`CQ.state.assessments.some((a) => a.title === 'Reading 1') && !!document.querySelector('#entry-table')`), 'English quiz');
  await focusRow(page, ana); await page.type('9');
  await saveGrid(page);
  const total = await xp();

  await route(page, `#/heroes/${ana}`, `!!document.querySelector('.subj-xp')`);
  const breakdown = await page.eval(`[...document.querySelectorAll('.subj-xp li')].map((li) => [li.querySelector('.sx-name').textContent, li.querySelector('.sx-xp').textContent])`);
  const names = breakdown.map((r) => r[0]);
  assert.ok(names.includes('Math 4') && names.includes('English 4'), 'both subjects listed: ' + JSON.stringify(breakdown));
  assert.equal(breakdown.reduce((n, r) => n + Number(r[1].replace(/[^\d-]/g, '')), 0), total, 'the breakdown adds up to the one total');
  assert.equal(await page.eval(`document.querySelectorAll('.m-title .lvl, .m-title').length`), 1, 'one level shown');

  // Rename a saved assessment: title changes, category/date are locked.
  await route(page, `#/scores?a=${math}`, `!!document.querySelector('#as-edit')`);
  assert.equal(await page.eval(`document.querySelector('#ae-cat').disabled && document.querySelector('#ae-date').disabled`), true);
  await page.eval(`(() => { document.querySelector('#as-tools').open = true; document.querySelector('#ae-title').value = 'Math Quiz 1 · Fractions';
    document.querySelector('#as-edit').requestSubmit(); return 1; })()`);
  await H.waitFor(() => page.eval(`CQ.state.assessments.some((a) => a.id === '${math}' && a.title === 'Math Quiz 1 · Fractions')`), 'renamed');
  assert.equal(await xp(), total, 'renaming changes no rewards');

  // Archive: confirm inline; rewards reversed; results still visible to the teacher.
  await clickAct(page, 'ask-archive');
  await H.waitFor(() => page.eval(`!!document.querySelector('[data-act="do-archive"]')`), 'archive confirmation');
  await clickAct(page, 'cancel');
  await H.waitFor(() => page.eval(`!!document.querySelector('[data-act="ask-archive"]')`), 'cancel keeps it');
  assert.equal(await page.eval('CQ.state.archived.length'), 0);
  await clickAct(page, 'ask-archive');
  await H.waitFor(() => page.eval(`!!document.querySelector('[data-act="do-archive"]')`), 'archive confirmation');
  await clickAct(page, 'do-archive');
  await H.waitFor(() => page.eval(`CQ.state.archived.length === 1 && !CQ.state.assessments.some((a) => a.id === '${math}') && !!document.querySelector('#archived-list')`), 'archived');
  assert.ok((await xp()) < total, 'its rewards were reversed');
  const archivedText = await page.eval(`(() => { const d = document.querySelector('#archived-list'); d.open = true; return d.innerText; })()`);
  assert.match(archivedText, /Math Quiz 1 · Fractions/);
  assert.match(archivedText, /Ana Santos\s+18 \/ 20/, 'archived results stay visible to the teacher');

  // Restore: rewards back exactly once.
  await page.eval(`document.querySelector('[data-act="restore"]').click(), 1`);
  await H.waitFor(() => page.eval(`CQ.state.archived.length === 0 && location.hash.includes('${math}')`), 'restored');
  assert.equal(await xp(), total, 'restored to the same total');

  // A draft (never saved) can be deleted.
  const draft = await createQuiz(page, 'Spare quiz');
  await clickAct(page, 'ask-delete');
  await H.waitFor(() => page.eval(`!!document.querySelector('[data-act="do-delete"]')`), 'delete confirmation');
  await clickAct(page, 'do-delete');
  await H.waitFor(() => page.eval(`!CQ.state.assessments.some((a) => a.id === '${draft}')`), 'draft deleted');

  // Projector: its own payload, no score fields, and no access to other data.
  await route(page, '#/dashboard', `!!document.querySelector('a[href="#/display"]')`);
  await page.eval(`document.querySelector('a[href="#/display"]').click(), 1`);
  const disp = await app.page('window=display');
  await H.waitFor(() => disp.eval(`!!document.querySelector('.display') && !!CQ.display`), 'display rendered');
  assert.equal(await disp.eval('CQ.state'), null, 'the projector never loads the teacher view');
  const keys = await disp.eval(`(() => { const out = new Set(); (function walk(o) { if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { out.add(k); walk(v); } })(CQ.display); return [...out]; })()`);
  for (const k of ['score', 'max', 'results', 'detail', 'ledger', 'entries']) assert.equal(keys.includes(k), false, 'no "' + k + '" in the display payload');
  const refused = await disp.eval(`window.cq.call('getClassView', {}).then(() => 'allowed', (e) => String(e.message))`);
  assert.match(refused, /not available in the classroom display/);
  assert.match(await disp.eval(`window.cq.backupStatus().then(() => 'allowed', (e) => String(e.message))`), /not available in the classroom display/);
  assert.deepEqual(page.errors().concat(disp.errors()), []);
});

/** Choose a real file in an <input type="file"> (what the Open dialog does), through the DevTools protocol. */
async function chooseFile(page, selector, file) {
  const doc = await page.send('DOM.getDocument', { depth: 1 });
  const node = await page.send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector });
  assert.ok(node.result && node.result.nodeId, 'file input ' + selector);
  const r = await page.send('DOM.setFileInputFiles', { nodeId: node.result.nodeId, files: [file] });
  assert.equal(r.error, undefined, r.error && r.error.message);
}

test('M5: export a pupil list, import it into another section with review, CSV in the new-year wizard', { skip, timeout: 180000 }, async () => {
  const dir = H.tempDir('cq-journey-');
  const app = await H.launchApp(dir);
  const page = await app.page('index.html');
  await ready(page);
  await setupThroughUi(page, ['Ana Santos', 'Ben Cruz']);
  const quiz = await createQuiz(page, 'Quiz CSV');
  const ana = await page.eval(`CQ.state.students.find((p) => p.firstName === 'Ana').id`);
  await focusRow(page, ana); await page.type('19');
  await saveGrid(page);
  const ledger = await page.eval('CQ.state.ledger.length');
  assert.ok(quiz);

  // Export through the Save dialog.
  const csvFile = path.join(dir, 'usb', 'pupils.csv');
  fs.mkdirSync(path.dirname(csvFile));
  app.answerDialogs({ savePath: csvFile });
  await route(page, '#/manage', `!!document.querySelector('[data-csvx="class"]')`);
  assert.match(await page.eval(`document.querySelector('#view').innerText`), /names in plain text/);
  await page.eval(`document.querySelector('[data-csvx="class"]').click(), 1`);
  await H.waitFor(() => fs.existsSync(csvFile), 'pupil list written');
  const csv = fs.readFileSync(csvFile, 'utf8');
  assert.ok(csv.startsWith('﻿cq_pupil_list_version,pupil_id,first_name,last_name,display_name,character,source_class'));
  assert.match(csv, /Ana,Santos/);
  assert.doesNotMatch(csv, /\b19\b|XP|gold/i, 'no scores or rewards in the file');

  // A teacher adds two rows in Excel: a new pupil and a possible duplicate.
  const edited = path.join(dir, 'usb', 'pupils-edited.csv');
  fs.writeFileSync(edited, csv.trimEnd() + '\r\n1,,Dan,Lim,,,\r\n1,,ben,cruz,,,\r\n');

  // Second section; import the file there through the file picker.
  await submitForm(page, 'form[data-act="new-class"]', { name: 'Galileo' });
  await H.waitFor(async () => (await ctxOptions(page)).length === 2, 'second section');
  const galileo = await page.eval(`[...document.querySelectorAll('#ctx-class option')].find((o) => o.textContent.endsWith('Galileo')).value`);
  await route(page, `#/manage?class=${galileo}`, `document.querySelector('[data-csv-root]') && document.querySelector('[data-csv-root]').dataset.csvRoot === '${galileo}'`);
  await page.eval(`document.querySelector('[data-csv-root]').open = true, 1`);
  await chooseFile(page, '[data-csv-root] input[type=file]', edited);
  await H.waitFor(() => page.eval(`document.querySelectorAll('.csv-preview tr[data-row]').length === 4`), 'preview');
  const statuses = await page.eval(`[...document.querySelectorAll('.csv-preview tr[data-row]')].map((r) => r.dataset.status)`);
  assert.deepEqual(statuses, ['enrolled', 'enrolled', 'new', 'duplicate'], 'Ana and Ben are already in Archimedes; Dan is new; "ben cruz" needs a decision');
  assert.equal(await page.eval(`document.querySelector('[data-csv="import"]').disabled`), true, 'blocked until the duplicate is decided');
  await page.eval(`(() => { const s = document.querySelector('[data-csv-decide]'); s.value = 'new'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
  await H.waitFor(() => page.eval(`!document.querySelector('[data-csv="import"]').disabled`), 'decided');
  assert.match(await page.eval(`document.querySelector('[data-csv="import"]').textContent`), /Import 2 pupils/);
  await page.eval(`document.querySelector('[data-csv="import"]').click(), 1`);
  await H.waitFor(() => page.eval(`!document.querySelector('.csv-preview') && [...document.querySelectorAll('.pupil-table td')].some((td) => td.textContent.includes('Dan Lim'))`), 'imported');
  const ov = await page.eval(`window.cq.call('getYearOverview', { yearId: CQ.state.context.yearId })`);
  const inGalileo = ov.pupils.filter((p) => p.classId === galileo && !p.left).map((p) => p.name).sort();
  assert.deepEqual(inGalileo, ['Dan Lim', 'ben cruz'], 'kept apart from the existing Ben, as chosen');
  assert.equal(await page.eval('CQ.state.ledger.length'), ledger, 'no reward rows');

  // New-year wizard with a pasted list.
  await route(page, '#/newyear', `!!document.querySelector('#wz-name')`);
  await wizNext(page);
  await H.waitFor(() => page.eval(`!!document.querySelector('#wz-next-grade')`), 'structure');
  await wizNext(page);
  await H.waitFor(() => page.eval(`!!document.querySelector('input[name="wz-pupils"][value="csv"]')`), 'pupils step');
  await page.eval(`document.querySelector('input[name="wz-pupils"][value="csv"]').click(), 1`);
  await H.waitFor(() => page.eval(`!!document.querySelector('[data-wiz-csv] textarea')`), 'csv box');
  await setVal(page, '[data-wiz-csv] textarea', 'first_name,last_name\nEva,Tan\nFe,Go\n');
  await wizNext(page);
  assert.equal(await page.eval(`!!document.querySelector('[data-wiz-csv]')`), true, 'must preview first');
  await page.eval(`document.querySelector('[data-csv="preview"]').click(), 1`);
  await H.waitFor(() => page.eval(`document.querySelectorAll('.csv-preview tr[data-status="new"]').length === 2`), 'wizard preview');
  await wizNext(page);
  await H.waitFor(() => page.eval(`document.querySelector('#wiz-next').textContent.startsWith('Create')`), 'review');
  assert.match(await page.eval(`document.querySelector('#view').innerText`), /2 pupils from the pupil list/);
  await wizNext(page);
  await H.waitFor(() => page.eval(`location.hash.startsWith('#/dashboard') && CQ.state.students.length === 2`), 'new year with imported pupils');
  assert.deepEqual(await page.eval('CQ.state.students.map((s) => s.name).sort()'), ['Eva Tan', 'Fe Go']);
  assert.equal(await page.eval('CQ.state.ledger.length + CQ.state.assessments.length'), 0);
  assert.deepEqual(page.errors(), []);
});

test('M6: a red banner on every screen after two failed automatic backups; "Back up now" from the banner', { skip, timeout: 120000 }, async () => {
  const dir = H.tempDir('cq-journey-');
  const app = await H.launchApp(dir);
  const page = await app.page('index.html');
  await ready(page);
  await setupThroughUi(page, ['Ana Santos']);
  const settingsFile = path.join(dir, 'settings.json');
  const patch = (p) => fs.writeFileSync(settingsFile, JSON.stringify(Object.assign(JSON.parse(fs.readFileSync(settingsFile, 'utf8')), p)));
  const bannerShown = () => page.eval(`!document.querySelector('#global-banner').hidden && /Automatic backups are failing/.test(document.querySelector('#global-banner').innerText)`);
  assert.equal(await bannerShown(), false, 'no banner while backups work');

  patch({ autoFailures: 1, lastAutoError: 'disk full (test)' });
  await page.eval('location.reload(), 1');
  await H.waitFor(() => page.eval(`!!(window.CQ && CQ.state && document.querySelector('.hero-banner'))`), 'reloaded');
  await H.sleep(300);
  assert.equal(await bannerShown(), false, 'one failure: a warning on Data & Backup, no banner yet');
  await route(page, '#/data', `!!document.querySelector('#open-history')`);
  assert.match(await page.eval(`document.querySelector('#view').innerText`), /automatic backup failed: disk full \(test\)/i);

  patch({ autoFailures: 2 });
  await page.eval('location.reload(), 1');
  await H.waitFor(() => page.eval(`!!(window.CQ && CQ.state)`), 'reloaded');
  await H.waitFor(bannerShown, 'banner after two failures');
  for (const r of ['#/dashboard', '#/scores', '#/manage', '#/heroes']) {
    await page.eval(`location.hash = '${r}'`); await H.sleep(250);
    assert.equal(await bannerShown(), true, 'banner on ' + r);
  }
  assert.match(await page.eval(`document.querySelector('#global-banner').innerText`), /2 times in a row: disk full \(test\)/);
  const usb = path.join(dir, 'usb', 'rescue.cqbackup');
  fs.mkdirSync(path.dirname(usb));
  app.answerDialogs({ savePath: usb });
  await page.eval(`document.querySelector('#banner-backup').click(), 1`);
  await H.waitFor(() => fs.existsSync(usb), 'backup saved from the banner');

  patch({ autoFailures: 0, lastAutoError: null });
  await page.eval('location.reload(), 1');
  await H.waitFor(() => page.eval(`!!(window.CQ && CQ.state)`), 'reloaded');
  await H.sleep(400);
  assert.equal(await bannerShown(), false, 'gone once automatic backups work again');
  assert.deepEqual(page.errors(), []);
});

test('M6: clean install → "Restore from a backup" on the welcome screen reproduces years, classes, pupils and totals', { skip, timeout: 150000 }, async () => {
  // Computer A: two years, two sections, scores.
  const dirA = H.tempDir('cq-journey-');
  const appA = await H.launchApp(dirA);
  const a = await appA.page('index.html');
  await ready(a);
  await setupThroughUi(a, ['Ana Santos', 'Ben Cruz']);
  const ana = await a.eval(`CQ.state.students.find((p) => p.firstName === 'Ana').id`);
  await createQuiz(a, 'Quiz A');
  await focusRow(a, ana); await a.type('20');
  await saveGrid(a);
  await route(a, '#/manage', `!!document.querySelector('form[data-act="new-class"]')`);
  await submitForm(a, 'form[data-act="new-class"]', { name: 'Galileo' });
  await H.waitFor(async () => (await ctxOptions(a)).length === 2, 'second section');
  await wizardEmptyYear(a, 'AY 2099–2100');
  const snapshot = (p) => p.eval(`(async () => { const ctx = await window.cq.call('getContext', {});
    const h = await window.cq.call('getYearSummary', { yearId: ctx[0].id });
    return { ctx: ctx.map((y) => [y.name, y.status, y.grades.map((g) => [g.name, g.classes.map((c) => [c.name, c.subjects.map((s) => s.name)])])]), counts: h.counts }; })()`);
  const before = await snapshot(a);
  const file = path.join(dirA, 'usb', 'class.cqbackup');
  fs.mkdirSync(path.dirname(file));
  appA.answerDialogs({ savePath: file });
  await route(a, '#/data', `!!document.querySelector('#do-export')`);
  await a.eval(`document.querySelector('#do-export').click(), 1`);
  await H.waitFor(() => fs.existsSync(file), 'backup written');
  await H.closeAll();

  // Computer B: a clean install.
  const dirB = H.tempDir('cq-journey-');
  const appB = await H.launchApp(dirB);
  const b = await appB.page('index.html');
  await ready(b);
  await H.waitFor(() => b.eval(`!!document.querySelector('#su-restore')`), 'welcome screen');
  appB.answerDialogs({ openPath: file, confirm: true });
  await b.eval(`document.querySelector('#su-restore').click(), 1`);
  await H.waitFor(() => b.eval(`!!(window.CQ && CQ.state && location.hash.startsWith('#/dashboard'))`), 'restored and open');
  assert.deepEqual(await snapshot(b), before, 'same years, grades, sections, subjects, pupils, results and XP');
  assert.equal(await b.eval(`Engine.totals(CQ.state, '${ana}').xp > 0 || CQ.state.context.yearName === 'AY 2099–2100'`), true);
  assert.deepEqual(b.errors(), []);
});

// MacBook Neo: 2408×1506 at the default 2× scale ≈ 1204×753 points; "larger text" ≈ 1024×640.
// Window content is a little smaller (menu bar + title bar), so test 1204×700, 1024×580 and the 900×560 minimum.
const NEO_VIEWPORTS = [[1204, 700], [1024, 580], [900, 560]];

test('MacBook Neo screen sizes: no sideways scrolling, the save button and dialogs stay reachable', { skip, timeout: 180000 }, async () => {
  const dir = H.tempDir('cq-journey-');
  fs.copyFileSync(FIXTURE, path.join(dir, 'classroom-quest.db'));
  const app = await H.launchApp(dir);
  const page = await app.page('index.html#');
  await ready(page);
  await migrateFixture(page);
  const quiz = await page.eval(`CQ.state.assessments.find((a) => a.finalized).id`);
  const results = {};
  for (const [w, h] of NEO_VIEWPORTS) {
    await page.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: false });
    for (const r of ['#/dashboard', `#/scores?a=${quiz}`, '#/rewards', '#/heroes', '#/manage', '#/data', '#/newyear', '#/history']) {
      await page.eval(`location.hash = ${JSON.stringify(r)}`);
      await H.sleep(450);
      const m = await page.eval(`(() => {
        const de = document.documentElement;
        const save = document.querySelector('#save-btn');
        const sb = save && save.getBoundingClientRect();
        return { overflowX: de.scrollWidth - de.clientWidth,
          saveVisible: !save || (sb.bottom <= innerHeight + 1 && sb.top >= 0 && sb.right <= innerWidth + 1),
          contextBar: !!document.querySelector('#context-bar') && document.querySelector('#context-bar').getBoundingClientRect().height < 140 };
      })()`);
      results[`${w}x${h} ${r.split('?')[0]}`] = m;
      assert.equal(m.overflowX, 0, `no sideways scrolling at ${w}×${h} on ${r}`);
      assert.equal(m.saveVisible, true, `save button reachable at ${w}×${h} on ${r}`);
    }
    // The new-year wizard and the complete-year screen fit (their main action is reachable by scrolling, not cut off).
    await page.eval(`location.hash = '#/newyear'`); await H.sleep(400);
    assert.equal(await page.eval(`(() => { const b = document.querySelector('#wiz-next'); b.scrollIntoView({ block: 'nearest' }); const r = b.getBoundingClientRect(); return r.bottom <= innerHeight && r.right <= innerWidth; })()`), true, `wizard button at ${w}×${h}`);
  }
  // Keyboard flow on the smallest size: Enter moves down, A marks absent and moves on, focus never jumps back.
  await page.send('Emulation.setDeviceMetricsOverride', { width: 900, height: 560, deviceScaleFactor: 2, mobile: false });
  await page.eval(`location.hash = '#/scores?a=${quiz}'`); await H.sleep(400);
  const sids = await page.eval(`[...document.querySelectorAll('#entry-table tbody tr')].map((r) => r.dataset.sid)`);
  await focusRow(page, sids[0]);
  for (let i = 0; i < sids.length - 1; i++) {
    if (i % 3 === 1) await page.key('a'); else { await page.type(String(10 + (i % 10))); await page.key('Enter'); }
    await expectFocus(page, sids[i + 1], `row ${i + 2} after ${i % 3 === 1 ? 'A (absent)' : 'Enter'}`);
  }
  assert.deepEqual(page.errors(), []);
});

test('marking pupils absent never loses keyboard focus (20 rounds, fast keys)', { skip, timeout: 240000 }, async () => {
  const dir = H.tempDir('cq-journey-');
  const app = await H.launchApp(dir);
  const page = await app.page('index.html');
  await ready(page);
  await setupThroughUi(page, ['Ana Santos', 'Ben Cruz', 'Carla Reyes', 'Dan Lim', 'Eva Tan', 'Fe Go']);
  for (let round = 0; round < 20; round++) {
    await createQuiz(page, 'Focus ' + round);
    const sids = await page.eval(`[...document.querySelectorAll('#entry-table tbody tr')].map((r) => r.dataset.sid)`);
    await focusRow(page, sids[0]);
    // A, A, score+Enter, A, M — with no pauses between keys.
    for (const [i, k] of [[0, 'a'], [1, 'a'], [2, '15'], [3, 'a'], [4, 'm']]) {
      if (k.length === 1) await page.key(k); else { await page.type(k); await page.key('Enter'); }
      await expectFocus(page, sids[i + 1], `round ${round + 1}: row ${i + 2}`);
    }
    await page.type('12');
    await saveGrid(page);
    const r = await page.eval(`Object.values(CQ.state.results[CQ.state.batches[CQ.state.batches.length - 1].assessmentId]).map((x) => x.status)`);
    assert.deepEqual(r.slice().sort(), ['absent', 'absent', 'absent', 'makeup_pending', 'present', 'present'].sort(), `round ${round + 1} statuses`);
  }
  assert.deepEqual(page.errors(), []);
});

test('an unsaved score grid survives closing the app right after typing (draft written on close)', { skip, timeout: 120000 }, async () => {
  const dir = H.tempDir('cq-journey-');
  let app = await H.launchApp(dir);
  let page = await app.page('index.html');
  await ready(page);
  await setupThroughUi(page, ['Ana Santos', 'Ben Cruz', 'Carla Reyes']);
  const qid = await createQuiz(page, 'Draft quiz');
  const sids = await page.eval(`[...document.querySelectorAll('#entry-table tbody tr')].map((r) => r.dataset.sid)`);
  await focusRow(page, sids[0]); await page.type('17'); await page.key('Enter'); await page.type('9'); await page.key('Enter'); await page.key('a');
  await app.close(); // immediately: no pause for the batched draft write
  app = await H.launchApp(dir);
  page = await app.page('index.html');
  await ready(page);
  await route(page, `#/scores?a=${qid}`, `!!document.querySelector('#entry-table')`);
  const shown = await page.eval(`[...document.querySelectorAll('#entry-table tbody tr')].map((r) => [r.querySelector('.score-in').value, r.querySelector('.status-in').value])`);
  assert.deepEqual(shown, [['17', 'present'], ['9', 'present'], ['', 'absent']]);
  assert.deepEqual(page.errors(), []);
});

test('upgrade from 0.1: migration review, legacy label offered, history preserved, make-up journey', { skip, timeout: 120000 }, async () => {
  const dir = H.tempDir('cq-journey-');
  fs.copyFileSync(FIXTURE, path.join(dir, 'classroom-quest.db'));
  const app = await H.launchApp(dir);
  const page = await app.page('index.html');
  await ready(page);
  await H.waitFor(() => page.eval(`!!document.querySelector('#mg-go')`), 'migration review');
  const text = await page.eval(`document.querySelector('.setup').innerText`);
  assert.match(text, /sample class/);
  assert.match(text, /Nothing has been changed yet/);
  assert.equal(await page.eval(`document.querySelector('#mg-class').value`), '', 'section not inferred silently');
  await page.eval(`document.querySelector('#mg-use-label').click(), 1`);
  assert.equal(await page.eval(`document.querySelector('#mg-class').value`), 'Sunflower Guild');
  await page.eval(`document.querySelector('#mg-go').click(), 1`);
  await H.waitFor(() => page.eval(`!!document.querySelector('#mg-continue')`), 'migration summary');
  assert.match(await page.eval(`document.querySelector('.setup').innerText`), /ledger: 310 → 310/);
  await page.eval(`document.querySelector('#mg-continue').click(), 1`);
  await H.waitFor(() => page.eval(`!!(CQ.state && CQ.state.students.length === 16)`), 'migrated workspace');
  assert.equal(await page.eval('CQ.state.classInfo.name'), 'Grade 4 · Sunflower Guild');
  assert.equal(await page.eval(`Engine.totals(CQ.state, 's16').xp`), 726, 'historical XP exactly preserved');
  assert.ok(fs.readdirSync(dir).some((f) => /v1-original/.test(f)), 'original 0.1 file kept');

  // Make-up: typing a score for a make-up-pending pupil completes the make-up.
  await route(page, '#/scores?a=sp3', `!!document.querySelector('tr[data-sid="s14"]')`);
  await focusRow(page, 's14');
  assert.equal(await page.eval(`document.querySelector('tr[data-sid="s14"] .status-in').value`), 'makeup_pending');
  await page.type('21');
  assert.equal(await page.eval(`document.querySelector('tr[data-sid="s14"] .status-in').value`), 'makeup_done');
  await saveGrid(page);
  assert.equal(await page.eval(`!!(CQ.state.achievements.s14 || {}).persistent`), true, 'Persistent Hero badge');
  assert.deepEqual(page.errors(), []);
});

test('upgrade from 0.1: "Start fresh" keeps the old file and opens an empty setup', { skip, timeout: 60000 }, async () => {
  const dir = H.tempDir('cq-journey-');
  fs.copyFileSync(FIXTURE, path.join(dir, 'classroom-quest.db'));
  const app = await H.launchApp(dir);
  const page = await app.page('index.html');
  await ready(page);
  await H.waitFor(() => page.eval(`!!document.querySelector('#mg-fresh')`), 'migration review');
  await page.eval(`document.querySelector('#mg-fresh').click(), 1`);
  await H.waitFor(() => page.eval(`!!document.querySelector('#setup-form')`), 'empty setup');
  assert.ok(fs.readdirSync(dir).some((f) => /v1-original/.test(f)));
  assert.ok(fs.readdirSync(path.join(dir, 'backups')).some((f) => f.startsWith('before-migration')));
});

test('projector window: celebrates, no raw scores, settings sync, closes', { skip, timeout: 90000 }, async () => {
  const dir = H.tempDir('cq-journey-');
  fs.copyFileSync(FIXTURE, path.join(dir, 'classroom-quest.db'));
  const app = await H.launchApp(dir);
  const main = await app.page('index.html#');
  await ready(main);
  await migrateFixture(main);
  await main.eval(`document.querySelector('a[href="#/display"]').click(), 1`);
  const disp = await app.page('window=display');
  await H.waitFor(() => disp.eval(`!!document.querySelector('.display')`), 'display rendered');
  assert.equal(await disp.eval(`getComputedStyle(document.querySelector('.sidebar')).display`), 'none');
  await disp.eval(`document.querySelector('#dc-cele').click(), 1`);
  await H.waitFor(() => disp.eval(`!!document.querySelector('.cele')`), 'celebration');
  await disp.key('Escape');
  await H.waitFor(() => disp.eval(`!document.querySelector('.cele')`), 'celebration skippable');
  // Pupil panels and the class strip must show no assessment scores or percentages. (The header's
  // class-quest bar shows the whole class's shared XP progress; that is allowed.)
  const shown = await disp.eval(`[...document.querySelectorAll('.d-grid, .d-party')].map((e) => e.innerText).join(' ')`);
  assert.doesNotMatch(shown, /\d+\s*%|\b\d+\s*\/\s*(10|20|25|50)\b/, 'no percentages or raw scores on the projector');
  assert.equal(await disp.eval('CQ.state'), null, 'the projector has only its display payload');
  const raw = await main.eval(`(() => { const s = CQ.state; const out = [];
    for (const a of s.assessments) for (const [pid, r] of Object.entries(s.results[a.id] || {})) if (r.score != null) out.push(r.score + '/' + a.max);
    return out; })()`);
  for (const r of new Set(raw)) assert.equal(shown.includes(r), false, 'raw score ' + r + ' shown');
  await disp.eval(`document.querySelector('#dc-lb').click(), 1`);
  await H.waitFor(() => main.eval(`CQ.state.display.leaderboard === false`), 'setting synced to the main window');
  // Click after this call returns: the window closes at once, which could drop the reply (flaky "page closed").
  await disp.eval(`setTimeout(() => document.querySelector('.dc-exit').click(), 50), 1`);
  await H.waitFor(async () => !(await (await fetch(`http://127.0.0.1:${app.port}/json`)).json()).some((t) => t.url.includes('window=display')), 'display closed');
  assert.deepEqual(main.errors().concat(disp.errors()), []);
});

test('backup → change → restore through the UI; older backup confirmed; invalid file refused', { skip, timeout: 120000 }, async () => {
  const dir = H.tempDir('cq-journey-');
  const app = await H.launchApp(dir);
  const page = await app.page('index.html');
  await ready(page);
  await setupThroughUi(page, ['Ana Santos', 'Ben Cruz']);
  const qid = await createQuiz(page, 'Quiz A');
  const sid = await rowSid(page, 0);
  await focusRow(page, sid); await page.type('10');
  await saveGrid(page);
  const backupFile = path.join(dir, 'usb', 'class.cqbackup');
  fs.mkdirSync(path.dirname(backupFile));
  app.answerDialogs({ savePath: backupFile });
  await route(page, '#/data', `!!document.querySelector('#do-export')`);
  await page.eval(`document.querySelector('#do-export').click(), 1`);
  await H.waitFor(() => fs.existsSync(backupFile), 'backup file written');
  await H.waitFor(() => page.eval(`document.querySelector('#view').innerText.includes('File found at this location')`), 'external backup confirmed');
  const original = await page.eval(snapshotJs);

  await route(page, `#/scores?a=${qid}`, `!!document.querySelector('#entry-table')`);
  await focusRow(page, sid); await page.type('20');
  await saveGrid(page);
  assert.notDeepEqual(await page.eval(snapshotJs), original);

  app.answerDialogs({ openPath: backupFile, confirm: true });
  await route(page, '#/data', `!!document.querySelector('#do-restore')`);
  await page.eval(`document.querySelector('#do-restore').click(), 1`);
  await H.waitFor(async () => JSON.stringify(await page.eval(snapshotJs)) === JSON.stringify(original), 'restored state');
  assert.ok(fs.readdirSync(path.join(dir, 'backups')).some((f) => f.startsWith('before-restore-')), 'safety copy made');

  const junk = path.join(dir, 'usb', 'junk.cqbackup');
  fs.writeFileSync(junk, 'not a database');
  app.answerDialogs({ openPath: junk, confirm: true });
  assert.equal((await page.eval(`window.cq.restoreFromFile()`)).ok, false);
  assert.deepEqual(await page.eval(snapshotJs), original);
  await app.close();
  assert.match(app.output, /\[dialog\] This backup is older than your current data/);
  assert.match(app.output, /\[dialog\] This file could not be read as a Classroom Quest backup/);
});

test('security: no Node in the renderer, no navigation away, only allow-listed data calls', { skip, timeout: 60000 }, async () => {
  const dir = H.tempDir('cq-journey-');
  const app = await H.launchApp(dir);
  const page = await app.page('index.html');
  await ready(page);
  await setupThroughUi(page, ['Ana Santos']);
  assert.equal(await page.eval(`typeof require + '|' + typeof process`), 'undefined|undefined');
  assert.deepEqual(await page.eval(`Object.keys(window.cq).sort()`), ['backupStatus', 'call', 'desktop', 'exportBackup', 'exportPupils', 'migrationFinalize', 'migrationPreview',
    'migrationStartFresh', 'onChanged', 'openBackupFolder', 'openDisplay', 'platform', 'quit', 'restoreFromFile', 'restoreLocal', 'startup',
    'dismissUpdateNote', 'installUpdate', 'onUpdate', 'updateStatus'].sort());
  for (const m of ['addLedger', 'awardXp', 'save', 'savePatch', '__proto__', 'constructor']) {
    assert.equal(await page.eval(`window.cq.call(${JSON.stringify(m)}, { xp: 9999 }).then(() => 'accepted', () => 'refused')`), 'refused', m);
  }
  const ledgerBefore = await page.eval('CQ.state.ledger.length');
  assert.equal(await page.eval(`window.open('https://example.com') === null`), true, 'pop-ups denied');
  await page.eval(`location.href = 'https://example.com/', 1`);
  await H.sleep(800);
  assert.match(await page.eval('location.href'), /^file:\/\/.*index\.html/, 'external navigation blocked');
  assert.equal(await page.eval(`navigator.permissions.query({ name: 'notifications' }).then((p) => p.state)`), 'denied');
  assert.equal(await page.eval('CQ.state.ledger.length'), ledgerBefore);
});

test('browser demo: unchanged, all screens render, demo save works (no Electron APIs)', { skip, timeout: 60000 }, async () => {
  const port = await H.freePort();
  const server = spawn(process.execPath, [path.join(REPO, 'serve.js')], { env: Object.assign({}, process.env, { PORT: String(port) }), stdio: 'ignore' });
  try {
    await H.waitFor(() => fetch(`http://127.0.0.1:${port}/`).then((r) => r.ok), 'demo server');
    const h = await H.launch([path.join(__dirname, 'browser-main.js')], { CQ_TEST_URL: `http://127.0.0.1:${port}/#/dashboard`, CQ_TEST_PROFILE: H.tempDir('cq-demo-') });
    const page = await h.page(`127.0.0.1:${port}`);
    await H.waitFor(() => page.eval(`document.querySelector('#view') && document.querySelector('#view').children.length > 0`), 'demo rendered');
    assert.equal(await page.eval('typeof window.cq'), 'undefined', 'demo runs without the desktop bridge');
    for (const r of ['dashboard', 'scores?a=mq4', 'rewards', 'heroes', 'display']) {
      await page.eval(`location.hash = '#/${r}'`);
      await H.waitFor(() => page.eval(`document.querySelector('#view').innerText.length > 100`), 'route ' + r);
    }
    await page.eval(`location.hash = '#/rewards'`);
    await H.waitFor(() => page.eval(`!!document.querySelector('#run-demo')`), 'rewards empty state');
    await page.eval(`document.querySelector('#run-demo').click(), 1`);
    await H.waitFor(() => page.eval(`(document.querySelector('.pipeline') || {}).innerText.includes('+889')`), 'demo rewards');
    assert.deepEqual(page.errors().filter((e) => !/fonts\.(googleapis|gstatic)\.com/.test(e.text)), []);
    await h.close();
  } finally { server.kill(); }
});

test('M7: the packaged app — full teacher workflow, projector lock-down, offline, path checks, restart persistence', { skip: skip || (!fs.existsSync(PACKAGED) && 'no unpacked build (run npm run build:dir)'), timeout: 240000 }, async () => {
  const dir = H.tempDir('cq-packaged-');
  let app = await H.launchApp(dir, { packagedExe: PACKAGED });
  let page = await app.page();
  await setupThroughUi(page, ['Ana Santos', 'Ben Cruz', 'Carla Reyes']);
  assert.match(await page.eval('location.href'), /app\.asar/);
  const year1 = await page.eval('CQ.state.context.yearName');
  const year1Id = await page.eval('CQ.state.context.yearId');

  // Score entry with the keyboard; a re-save grants nothing.
  const quiz = await createQuiz(page, 'Packaged Quiz');
  const ana = await page.eval(`CQ.state.students.find((p) => p.firstName === 'Ana').id`);
  // Pupils appear in the order they were entered (Ana first), so Enter moves to Ben.
  assert.equal(await rowSid(page, 0), ana);
  await focusRow(page, ana); await page.type('18'); await page.key('Enter');
  await page.key('a');
  await saveGrid(page);
  const ledger = await page.eval('CQ.state.ledger.length');
  assert.ok(ledger > 0);
  await route(page, `#/scores?a=${quiz}`, `!!document.querySelector('#save-btn')`);
  await page.eval(`document.querySelector('#save-btn').click(), 1`);
  await H.waitFor(() => page.eval(`location.hash.startsWith('#/rewards/')`), 'resaved');
  assert.equal(await page.eval('CQ.state.ledger.length'), ledger, 'no duplicate rewards');

  // CSV pasted into the section.
  await route(page, '#/manage', `!!document.querySelector('[data-csv-root]')`);
  await page.eval(`(() => { const d = document.querySelector('[data-csv-root]'); d.open = true; const t = d.querySelector('textarea');
    t.value = 'first_name,last_name\\nDan,Lim\\n'; t.dispatchEvent(new Event('input', { bubbles: true })); d.querySelector('[data-csv="preview"]').click(); return 1; })()`);
  await H.waitFor(() => page.eval(`!!document.querySelector('[data-csv="import"]:not([disabled])')`), 'csv preview');
  await page.eval(`document.querySelector('[data-csv="import"]').click(), 1`);
  await H.waitFor(() => page.eval('CQ.state.students.length === 4'), 'csv imported');

  // Projector: its own payload; everything else refused.
  await route(page, '#/dashboard', `!!document.querySelector('a[href="#/display"]')`);
  await page.eval(`document.querySelector('a[href="#/display"]').click(), 1`);
  const disp = await app.page('window=display');
  await H.waitFor(() => disp.eval(`!!document.querySelector('.display') && !!CQ.display`), 'projector');
  assert.equal(await disp.eval('CQ.state'), null);
  assert.doesNotMatch(await disp.eval('JSON.stringify(CQ.display)'), /"(score|max|results|detail|ledger)"/);
  assert.match(await disp.eval(`window.cq.call('getClassView', {}).then(() => 'allowed', (e) => e.message)`), /not available in the classroom display/);
  // Click after this call returns: the window closes at once, which could drop the reply (flaky "page closed").
  await disp.eval(`setTimeout(() => document.querySelector('.dc-exit').click(), 50), 1`);

  // File paths from the screens can't escape the backups folder; unknown requests are refused.
  assert.match(JSON.stringify(await page.eval(`window.cq.restoreLocal('..\\\\..\\\\classroom-quest.db')`)), /Backup not found/);
  assert.match(await page.eval(`window.cq.call('backupTo', { dest: 'C:\\\\x.db' }).then(() => 'allowed', (e) => e.message)`), /Unknown request/);
  assert.match(await page.eval(`window.cq.call('constructor', {}).then(() => 'allowed', (e) => e.message)`), /Unknown request/);

  // Year lifecycle in the packaged app: wizard (carry-over), then complete year 1.
  await route(page, '#/newyear', `!!document.querySelector('#wz-name')`);
  await setVal(page, '#wz-name', 'AY 2099–2100');
  await wizNext(page);
  await H.waitFor(() => page.eval(`!!document.querySelector('#wz-next-grade')`), 'structure');
  await wizNext(page);
  await H.waitFor(() => page.eval(`document.querySelectorAll('input[data-pupil]').length === 4`), 'carry-over list');
  await wizNext(page);
  await H.waitFor(() => page.eval(`document.querySelector('#wiz-next').textContent.startsWith('Create')`), 'review');
  await wizNext(page);
  await H.waitFor(() => page.eval(`CQ.state.context.yearName === 'AY 2099–2100' && CQ.state.students.length === 4 && location.hash.startsWith('#/dashboard')`), 'year 2');
  await route(page, `#/year?id=${encodeURIComponent(year1Id)}`, `!!document.querySelector('#year-complete')`);
  await setVal(page, '#yc-name', year1);
  await page.eval(`document.querySelector('#year-complete').requestSubmit(), 1`);
  await H.waitFor(async () => (await page.eval(`window.cq.call('getContext', {})`)).find((y) => y.id === year1Id).status === 'completed', 'year 1 completed');

  assert.deepEqual(page.errors(), []);
  // Offline: requests to anywhere but the app's own files are refused (page CSP connect-src 'none', plus a main-process block).
  assert.equal(await page.eval(`fetch('https://example.com/').then(() => 'reached', () => 'blocked')`), 'blocked');
  assert.equal(await page.eval(`fetch('http://127.0.0.1:1/').then(() => 'reached', () => 'blocked')`), 'blocked');
  assert.equal(await page.eval(`[...document.querySelectorAll('script[src], link[href]')].every((e) => (e.src || e.href).startsWith('file:'))`), true, 'all assets are packaged');

  // Restart: everything persisted.
  await app.close();
  app = await H.launchApp(dir, { packagedExe: PACKAGED });
  page = await app.page();
  await ready(page);
  const ctx = await page.eval(`window.cq.call('getContext', {})`);
  assert.deepEqual(ctx.map((y) => [y.name, y.status]), [[year1, 'completed'], ['AY 2099–2100', 'active']]);
  const sum = await page.eval(`window.cq.call('getYearSummary', { yearId: '${year1Id}' })`);
  assert.equal(sum.counts.pupils, 4);
  assert.ok(sum.counts.xp > 0);
  assert.ok(fs.readdirSync(path.join(dir, 'backups')).some((f) => /^auto-.*\.cqbackup$/.test(f)), 'a daily backup was made');
  await app.close();
});

test('packaged app starts with an empty workspace and bundled assets', { skip: skip || (!fs.existsSync(PACKAGED) && 'no unpacked build (run npm run build:dir or build:dir:mac)'), timeout: 60000 }, async () => {
  const dir = H.tempDir('cq-packaged-');
  const app = await H.launchApp(dir, { packagedExe: PACKAGED });
  const page = await app.page();
  await H.waitFor(() => page.eval('!!document.querySelector("#setup-form")'), 'setup screen in the packaged app');
  assert.equal(await page.eval('window.cq.desktop'), true);
  assert.equal(await page.eval(`typeof window.Data`), 'undefined', 'no demo seed loaded');
  assert.equal(await page.eval(`document.fonts.check('600 20px Fredoka')`), true, 'bundled fonts load offline');
  assert.match(await page.eval('location.href'), /app\.asar/);
  assert.deepEqual(page.errors(), []);
  await app.close();
  assert.ok(fs.existsSync(path.join(dir, 'classroom-quest.db')), 'used the isolated data folder');
});

test('first start after an update: data checked, teacher told, update recorded', { skip, timeout: 90000 }, async () => {
  const W = require('../../db/workspace.js');
  const dir = H.tempDir('cq-journey-');
  const ws = W.open(path.join(dir, 'classroom-quest.db'));
  ws.api.setupWorkspace({ requestId: 'upd-journey-0001', teacherName: 'Teacher U', yearName: 'SY 2026–2027', gradeName: 'Grade 4', subjects: ['Math'], pupils: ['Ana Santos'] });
  ws.db.close();
  fs.writeFileSync(path.join(dir, 'app-version.json'), JSON.stringify({ version: '0.2.0' }));
  const version = JSON.parse(fs.readFileSync(path.join(H.APP_DIR, 'package.json'), 'utf8')).version;

  const app = await H.launchApp(dir);
  const main = await app.page('index.html#');
  await ready(main);
  await H.waitFor(() => main.eval(`!!document.querySelector('#global-banner .notice.good')`), 'updated banner');
  const note = await main.eval(`document.querySelector('#global-banner').innerText`);
  assert.ok(note.includes('updated to ' + version) && note.includes('everything is in place'), note);
  await main.eval(`document.querySelector('#upd-dismiss').click(), 1`);
  await H.waitFor(() => main.eval(`!document.querySelector('#global-banner .notice.good')`), 'banner dismissed');
  assert.equal((await main.eval(`window.cq.updateStatus()`)).state.status, 'disabled', 'no update checks in tests / custom data folders');
  assert.deepEqual(main.errors(), []);
  await app.close();

  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'app-version.json'), 'utf8')).version, version, 'new version recorded');
  const ws2 = W.open(path.join(dir, 'classroom-quest.db'));
  const ev = ws2.db.prepare("SELECT details_json FROM audit_events WHERE action = 'app_updated'").get();
  ws2.db.close();
  assert.ok(ev, 'app_updated audit event');
  assert.deepEqual(Object.assign({}, JSON.parse(ev.details_json)), { from: '0.2.0', to: version, issues: 0 });
});
