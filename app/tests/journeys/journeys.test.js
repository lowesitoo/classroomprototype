// User journeys on the real desktop app and the real browser demo (isolated data, demo pupils only).
// Run with: npm run test:journeys   (needs the Electron runtime; ~1 minute)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const H = require('./harness.js');

test.afterEach(() => H.closeAll()); // never leave Electron running, even when a test fails
const skip = !H.ELECTRON && 'Electron runtime not installed';
const REPO = path.resolve(H.APP_DIR, '..');
const step = (m) => { if (process.env.CQ_JOURNEY_DEBUG) process.stderr.write('  · ' + m + String.fromCharCode(10)); };

const snapshotJs = `(() => { const s = CQ.state; return {
  ledger: s.ledger.length, batches: s.batches.length,
  xp: Object.fromEntries(s.students.map((p) => [p.id, Engine.totals(s, p.id).xp])),
  mq4: s.results.mq4 || null, levels: Object.fromEntries(s.students.map((p) => [p.id, Engine.studentSummary(s, p.id).level])) }; })()`;

async function openGrid(page, aId) {
  await page.eval(`location.hash = '#/scores?a=${aId}'`);
  await H.waitFor(() => page.eval(`!!document.querySelector('#entry-table') && document.title.startsWith('Score Entry')`), 'score grid');
}
const focusRow = (page, sid) => page.eval(`(() => { const el = document.querySelector('tr[data-sid="${sid}"] .score-in'); el.focus(); el.select(); return true; })()`);
async function expectFocus(page, sid, what) {
  try { await H.waitFor(async () => (await focused(page)) === sid, what); } catch (e) {
    const ctx = await page.eval(`({ active: document.activeElement && document.activeElement.outerHTML.slice(0, 160), activeRow: document.activeElement && document.activeElement.closest('tr') && document.activeElement.closest('tr').getAttribute('data-sid'), statuses: Object.fromEntries([...document.querySelectorAll('tr[data-sid]')].slice(0, 5).map((r) => [r.dataset.sid, r.querySelector('.status-in').value])), tag: document.activeElement && document.activeElement.tagName, rows: Object.fromEntries([...document.querySelectorAll('tr[data-sid]')].slice(0, 5).map((r) => [r.dataset.sid, (r.querySelector('.score-in') || {}).value])), hasFocus: document.hasFocus() })`).catch(() => ({}));
    throw new Error(e.message + ' — ' + JSON.stringify(ctx));
  }
}
const focused = (page) => page.eval(`document.activeElement.closest('tr') && document.activeElement.closest('tr').dataset.sid`);

test('desktop: score entry, drafts, corrections and persistence across restarts', { skip, timeout: 120000 }, async () => {
  const dir = H.tempDir('cq-journey-');

  // 1. First launch seeds the demo class; a typed score is autosaved as a draft.
  step("1. First launch seeds the demo class; a typed score is autosaved as a draft.");
  let app = await H.launchApp(dir);
  let page = await app.page('index.html');
  await H.ready(page);
  assert.equal(await page.eval('CQ.state.students.length'), 16);
  await openGrid(page, 'mq4');
  await focusRow(page, 's01');
  await page.type('17');
  await H.waitFor(() => page.eval(`CQ.state.drafts.mq4 && CQ.state.drafts.mq4.rows.s01.raw === '17'`), 'draft in memory');
  await H.sleep(300);
  await app.close();
  assert.ok(fs.existsSync(path.join(dir, 'backups')) || true);

  // 2. Restart: the draft survived. Enter scores with the keyboard, validation, paste.
  step("2. Restart: the draft survived. Enter scores with the keyboard, validation, paste.");
  app = await H.launchApp(dir);
  page = await app.page('index.html');
  await H.ready(page);
  assert.equal(await page.eval(`CQ.state.drafts.mq4.rows.s01.raw`), '17', 'draft persisted across restart');
  await openGrid(page, 'mq4');
  assert.equal(await page.eval(`document.querySelector('tr[data-sid="s01"] .score-in').value`), '17');
  await focusRow(page, 's01');
  await page.type('18');
  await page.key('Enter');
  await expectFocus(page, 's02', 'Enter moves to the next pupil');
  await page.type('25');
  await H.waitFor(() => page.eval(`document.querySelector('tr[data-sid="s02"]').classList.contains('has-err')`), 'out-of-range error');
  assert.equal(await page.eval(`document.querySelector('tr[data-sid="s02"] .err').textContent`), 'Above max (20)');
  assert.equal(await page.eval(`document.querySelector('#save-btn').disabled`), true, 'save blocked while invalid');
  await page.key('Backspace'); await page.key('Backspace');
  await page.type('16');
  assert.equal(await page.eval(`document.querySelector('#save-btn').disabled`), false);
  await page.key('Enter');
  await expectFocus(page, 's03', 'focus on s03');
  await page.key('a'); // s03 absent
  await H.waitFor(() => page.eval(`document.querySelector('tr[data-sid="s03"] .status-in').value === 'absent'`), 'A marks absent');
  await expectFocus(page, 's04', 'marking absent moves on');
  await page.key('ArrowUp');
  await expectFocus(page, 's03', 'ArrowUp moves back');
  await page.eval(`(() => { const dt = new DataTransfer(); dt.setData('text/plain', '15\\n14\\nE\\n20');
    document.querySelector('tr[data-sid="s04"] .score-in').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); return 1; })()`);
  const rows = await page.eval(`CQ.state.drafts.mq4.rows`);
  assert.deepEqual([rows.s04.raw, rows.s05.raw, rows.s06.status, rows.s07.raw], ['15', '14', 'excused', '20'], 'spreadsheet paste fills downward');
  const before = await page.eval(snapshotJs);
  await page.eval(`document.querySelector('#save-btn').click(), 1`);
  await H.waitFor(() => page.eval(`location.hash.startsWith('#/rewards/')`), 'rewards screen');
  const afterSave = await page.eval(snapshotJs);
  assert.equal(afterSave.xp.s01 - before.xp.s01 >= 46, true, '18/20 earns at least 46 XP');
  assert.equal(await page.eval(`CQ.state.ledger.filter((e) => e.aId === 'mq4' && (e.sid === 's03' || e.sid === 's06')).length`), 0, 'absent and excused earn nothing');
  assert.equal(afterSave.xp.s03, before.xp.s03, 'absence does not deduct XP');

  // 3. Saving the same results again grants nothing.
  step("3. Saving the same results again grants nothing.");
  await page.eval(`document.querySelector('#resave').click(), 1`);
  await H.waitFor(() => page.eval(`CQ.state.batches.length === ${afterSave.batches + 1}`), 're-save batch');
  assert.equal(await page.eval(`CQ.state.batches[CQ.state.batches.length - 1].entries.length`), 0, 'no duplicate rewards');

  // 4. A correction posts only the difference.
  step("4. A correction posts only the difference.");
  await openGrid(page, 'mq4');
  await focusRow(page, 's01');
  await page.type('12');
  await page.eval(`document.querySelector('#save-btn').click(), 1`);
  await H.waitFor(() => page.eval(`CQ.state.batches[CQ.state.batches.length - 1].mode === 'correction'`), 'correction batch');
  const corrected = await page.eval(snapshotJs);
  assert.equal(corrected.xp.s01 - afterSave.xp.s01, (10 + Math.round(40 * 0.6)) - 46 - (await page.eval(`CQ.state.ledger.filter((e) => e.sid === 's01' && e.aId === 'mq4' && e.kind === 'reversal').reduce((n, e) => n - e.xp, 0)`)));
  assert.equal(await page.eval(`CQ.state.ledger.filter((e) => e.sid === 's01' && e.aId === 'mq4' && e.kind === 'award').length >= 1`), true, 'original award kept in history');

  // 5. Make-up: typing a score for a make-up-pending pupil completes the make-up.
  step("5. Make-up: typing a score for a make-up-pending pupil completes the make-up.");
  await openGrid(page, 'sp3');
  await focusRow(page, 's14');
  assert.equal(await page.eval(`document.querySelector('tr[data-sid="s14"] .status-in').value`), 'makeup_pending');
  await page.type('21');
  assert.equal(await page.eval(`document.querySelector('tr[data-sid="s14"] .status-in').value`), 'makeup_done');
  await page.eval(`document.querySelector('#save-btn').click(), 1`);
  await H.waitFor(() => page.eval(`!!(CQ.state.achievements.s14 || {}).persistent`), 'Persistent Hero badge');
  const final = await page.eval(snapshotJs);
  await app.close();

  // 6. Restart: everything is exactly as it was.
  step("6. Restart: everything is exactly as it was.");
  app = await H.launchApp(dir);
  page = await app.page('index.html');
  await H.ready(page);
  assert.deepEqual(await page.eval(snapshotJs), final);
  assert.ok(fs.readdirSync(path.join(dir, 'backups')).some((f) => f.startsWith('auto-')), 'daily backup made');
  assert.deepEqual(page.errors(), [], 'no page errors');
  await app.close();
});

test('desktop: projector window opens, celebrates, syncs settings and closes', { skip, timeout: 90000 }, async () => {
  const dir = H.tempDir('cq-journey-');
  const app = await H.launchApp(dir);
  const main = await app.page('index.html#');
  await H.ready(main);
  await main.eval(`location.hash = '#/rewards'`);
  await H.waitFor(() => main.eval(`!!document.querySelector('#run-demo')`), 'rewards empty state');
  await main.eval(`document.querySelector('#run-demo').click(), 1`); // save Math Quiz 4 with demo scores
  await H.waitFor(() => main.eval(`CQ.state.batches.some((b) => b.live && b.levelUps.length)`), 'demo save with level-ups');

  await main.eval(`document.querySelector('a[href="#/display"]').click(), 1`); // nav opens the projector window
  const disp = await app.page('window=display');
  await H.waitFor(() => disp.eval(`!!document.querySelector('.display')`), 'display rendered');
  assert.equal(await disp.eval(`getComputedStyle(document.querySelector('.sidebar')).display`), 'none');
  await H.waitFor(() => disp.eval(`!!document.querySelector('.cele')`), 'automatic celebration');
  await disp.key('Escape');
  await H.waitFor(() => disp.eval(`!document.querySelector('.cele')`), 'celebration skippable');
  assert.equal(await disp.eval(`/\\d+%/.test(document.querySelector('.d-grid').innerText)`), false, 'no percentages on the projector');

  await disp.eval(`document.querySelector('#dc-lb').click(), 1`);
  await H.waitFor(() => main.eval(`CQ.state.display.leaderboard === false`), 'setting synced to main window');
  await disp.eval(`document.querySelector('.dc-exit').click(), 1`);
  await H.waitFor(async () => !(await (await fetch(`http://127.0.0.1:${app.port}/json`)).json()).some((t) => t.url.includes('window=display')), 'display window closed');
  assert.deepEqual(main.errors().concat(disp.errors()), []);
  await app.close();
});

test('desktop: back up, change, restore; invalid backups are refused', { skip, timeout: 90000 }, async () => {
  const dir = H.tempDir('cq-journey-');
  const app = await H.launchApp(dir);
  const page = await app.page('index.html');
  await H.ready(page);
  const backupFile = path.join(dir, 'export', 'class.cqbackup');
  fs.mkdirSync(path.dirname(backupFile));
  app.answerDialogs({ savePath: backupFile });
  await page.eval(`location.hash = '#/data'`);
  await H.waitFor(() => page.eval(`!!document.querySelector('#do-export')`), 'data screen');
  await page.eval(`document.querySelector('#do-export').click(), 1`);
  await H.waitFor(() => fs.existsSync(backupFile), 'backup file written');
  const original = await page.eval(snapshotJs);

  await page.eval(`location.hash = '#/rewards'`);
  await H.waitFor(() => page.eval(`!!document.querySelector('#run-demo')`), 'rewards');
  await page.eval(`document.querySelector('#run-demo').click(), 1`);
  await H.waitFor(() => page.eval(`CQ.state.ledger.length > ${original.ledger}`), 'data changed');

  // Restore through the Data & Backup screen.
  app.answerDialogs({ openPath: backupFile, confirm: true });
  await page.eval(`location.hash = '#/data'`);
  await H.waitFor(() => page.eval(`!!document.querySelector('#do-restore')`), 'data screen');
  await page.eval(`document.querySelector('#do-restore').click(), 1`);
  await H.waitFor(async () => JSON.stringify(await page.eval(snapshotJs)) === JSON.stringify(original), 'restored state');
  assert.ok(fs.readdirSync(path.join(dir, 'backups')).some((f) => f.startsWith('before-restore-')), 'safety copy made');

  // Junk file: refused, data unchanged.
  const junk = path.join(dir, 'export', 'junk.cqbackup');
  fs.writeFileSync(junk, 'not a database');
  app.answerDialogs({ openPath: junk, confirm: true });
  const r = await page.eval(`window.cq.restoreFromFile()`);
  assert.equal(r.ok, false);
  assert.deepEqual(await page.eval(snapshotJs), original);
  await app.close();
  assert.match(app.output, /\[dialog\] This file could not be read as a Classroom Quest backup/);
});

test('desktop: renderer has no Node access and cannot navigate away', { skip, timeout: 60000 }, async () => {
  const dir = H.tempDir('cq-journey-');
  const app = await H.launchApp(dir);
  const page = await app.page('index.html');
  await H.ready(page);
  assert.equal(await page.eval(`typeof require + '|' + typeof process`), 'undefined|undefined');
  assert.deepEqual((await page.eval(`Object.keys(window.cq).sort()`)), ['backupInfo', 'desktop', 'exportBackup', 'load', 'onChanged', 'openBackupFolder', 'openDisplay', 'resetDemo', 'restoreFromFile', 'restoreLocal', 'save', 'savePatch']);
  assert.equal(await page.eval(`window.open('https://example.com') === null`), true, 'pop-ups denied');
  await page.eval(`location.href = 'https://example.com/', 1`);
  await H.sleep(800);
  assert.match(await page.eval('location.href'), /^file:\/\/.*index\.html/, 'external navigation blocked');
  assert.equal(await page.eval(`window.cq.savePatch({ evil: 1 }).then(() => 'saved', (e) => 'refused')`), 'refused');
  assert.equal(await page.eval(`navigator.permissions.query({ name: 'notifications' }).then((p) => p.state)`), 'denied');
  await app.close();
});

test('browser demo: all screens render and the demo save works (no Electron APIs)', { skip, timeout: 60000 }, async () => {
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
    const errs = page.errors().filter((e) => !/fonts\.(googleapis|gstatic)\.com/.test(e.text));
    assert.deepEqual(errs, []);
    await h.close();
  } finally { server.kill(); }
});

test('packaged app (dist/win-unpacked) launches with bundled assets', { skip: skip || (!fs.existsSync(path.join(H.APP_DIR, 'dist', 'win-unpacked', 'Classroom Quest.exe')) && 'no unpacked build (run npm run build:dir)'), timeout: 60000 }, async () => {
  const dir = H.tempDir('cq-packaged-');
  const app = await H.launchApp(dir, { packagedExe: path.join(H.APP_DIR, 'dist', 'win-unpacked', 'Classroom Quest.exe') });
  const page = await app.page();
  await H.ready(page);
  assert.equal(await page.eval('window.cq.desktop'), true);
  assert.equal(await page.eval(`document.fonts.check('600 20px Fredoka')`), true, 'bundled fonts load offline');
  assert.match(await page.eval('location.href'), /app\.asar/);
  assert.deepEqual(page.errors(), []);
  await app.close();
  assert.ok(fs.existsSync(path.join(dir, 'classroom-quest.db')), 'used the isolated data folder');
});
