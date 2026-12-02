// Drives the real app (fictional teacher and pupils) and captures one screenshot per guide step,
// plus the rectangle to highlight. Output: OUT/shots/*.png and OUT/shots.json
const test = require('node:test');
const fs = require('fs');
const path = require('path');
const H = require('../../app/tests/journeys/harness.js');
const OUT = process.env.TOUR_OUT;
const SCALE = 1.5; // 1280×720 CSS px → 1920×1080 images
test.afterEach(() => H.closeAll());

test('tour', { timeout: 300000 }, async () => {
  fs.mkdirSync(path.join(OUT, 'shots'), { recursive: true });
  const meta = {};
  const dir = H.tempDir('cq-tour-');
  const app = await H.launchApp(dir);
  const page = await app.page('index.html');
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: SCALE, mobile: false });
  const ev = (js) => page.eval(js);
  const go = async (hash, check) => { await ev(`location.hash = ${JSON.stringify(hash)}`); await H.waitFor(() => ev(check), hash); await H.sleep(350); };
  const clean = () => ev(`document.querySelectorAll('.toast').forEach((t) => t.remove()), 1`);
  /** Screenshot; `hl` = CSS selector (or array) whose union box is highlighted; `scroll` = selector to scroll into view first. */
  async function snap(name, hl, scroll) {
    if (scroll) { await ev(`(() => { const e = document.querySelector(${JSON.stringify(scroll)}); if (e) e.scrollIntoView({ block: 'center' }); return 1; })()`); await H.sleep(250); }
    await clean(); await H.sleep(120);
    const sels = hl ? [].concat(hl) : [];
    const box = sels.length ? await ev(`(() => { const rs = ${JSON.stringify(sels)}.flatMap((s) => [...document.querySelectorAll(s)]).map((e) => e.getBoundingClientRect()).filter((r) => r.width && r.height);
      if (!rs.length) return null; const x = Math.min(...rs.map((r) => r.left)), y = Math.min(...rs.map((r) => r.top));
      return { x, y, w: Math.max(...rs.map((r) => r.right)) - x, h: Math.max(...rs.map((r) => r.bottom)) - y }; })()`) : null;
    const r = await page.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT, 'shots', name + '.png'), Buffer.from(r.result.data, 'base64'));
    meta[name] = box ? { x: box.x * SCALE, y: box.y * SCALE, w: box.w * SCALE, h: box.h * SCALE } : null;
  }
  const set = (sel, v) => ev(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); el.value = ${JSON.stringify(v)}; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
  const rq = () => 'tour-' + Math.random().toString(36).slice(2, 12);

  // 1. First start
  await H.waitFor(() => ev(`!!document.querySelector('#setup-form')`), 'setup');
  await snap('01-welcome', '#setup-form');
  await set('#su-teacher', 'Ms. Reyes'); await set('#su-school', 'Sampaguita Elementary School');
  await set('#su-grade', 'Grade 4'); await set('#su-class', '');
  await ev(`document.querySelector('[data-subject="Math"]').click(), document.querySelector('[data-subject="English"]').click(), document.querySelector('[data-subject="Science"]').click(), 1`);
  const pupils = ['Andrea Bautista', 'Carlos Mendoza', 'Bea Villanueva', 'Daniel Ramos', 'Ella Navarro', 'Franco Aquino', 'Gia Torres', 'Hiro Tanaka', 'Isa Domingo', 'Jose Garcia', 'Kaye Lim', 'Luis Fernandez'];
  await set('#su-pupils', pupils.join('\n'));
  await snap('02-setup-filled', ['#su-teacher', '#su-pupils'], '#su-pupils');
  await ev(`document.querySelector('#su-create').click(), 1`);
  await H.waitFor(() => ev(`!!(window.CQ && CQ.state && CQ.state.students.length === 12 && document.querySelector('.hero-banner'))`), 'workspace');
  await H.sleep(500);
  await snap('03-dashboard-empty', '#context-bar');
  // Looks: girls and boys (two left unset, so the reminder shows in Classes & Pupils).
  const ids0 = await ev(`CQ.state.students.map((s) => s.id)`);
  const looks = ['girl', 'boy', 'girl', 'boy', 'girl', 'boy', 'girl', 'boy', 'girl', 'boy'];
  for (let i = 0; i < looks.length; i++) await ev(`window.cq.call('savePupil', { requestId: '${'look-' + i + '-' + Date.now()}', pupil: { id: '${ids0[i]}', look: '${looks[i]}', hairStyle: ${i % 4} } })`);
  await ev(`location.reload(), 1`);
  await H.waitFor(() => ev(`!!(window.CQ && CQ.state && document.querySelector('.term-tabs'))`), 'terms');
  await H.sleep(400);
  await snap('26-terms', '.term-tabs');

  // 2. A first quiz through the screen
  await go('#/scores?new=1', `!!document.querySelector('#quick-new')`);
  await set('#qn-title', 'Math Quiz 1 · Fractions'); await set('#qn-max', '20');
  await snap('04-new-assessment', '#quick-new');
  await ev(`document.querySelector('#quick-new').requestSubmit(), 1`);
  await H.waitFor(() => ev(`!!document.querySelector('#entry-table') && CQ.state.assessments.length === 1`), 'grid');
  await H.sleep(300);
  const scores = [18, 15, 20, 12, 17, 'a', 19, 14, 16, 11, 'e', 13];
  const sids = await ev(`[...document.querySelectorAll('#entry-table tbody tr')].map((r) => r.dataset.sid)`);
  for (let i = 0; i < 7; i++) {
    await ev(`(() => { const el = document.querySelector('tr[data-sid="${sids[i]}"] .score-in'); el.focus(); el.select(); return 1; })()`);
    if (typeof scores[i] === 'number') await page.type(String(scores[i])); else await page.key(scores[i]);
  }
  await H.sleep(300);
  await snap('05-score-entry', '#entry-table');
  for (let i = 7; i < 12; i++) {
    await ev(`(() => { const el = document.querySelector('tr[data-sid="${sids[i]}"] .score-in'); el.focus(); el.select(); return 1; })()`);
    if (typeof scores[i] === 'number') await page.type(String(scores[i])); else await page.key(scores[i]);
  }
  await ev(`document.activeElement.blur(), 1`);
  await H.sleep(300);
  await snap('06-score-statuses', ['#entry-table tbody tr:nth-child(6) .status-in', '#entry-table tbody tr:nth-child(11) .status-in'], '#entry-table tbody tr:nth-child(9)');
  await snap('07-save-bar', '.save-bar');
  await ev(`document.querySelector('#save-btn').click(), 1`);
  await H.waitFor(() => ev(`location.hash.startsWith('#/rewards/')`), 'rewards');
  await H.sleep(500);
  await snap('08-rewards', '.page-head');

  // Some history so the other screens have something to show (same rules, through the data layer).
  const sub = await ev(`JSON.stringify(CQ.state.context.subjects)`).then(JSON.parse);
  const days = ['2026-09-15', '2026-09-22', '2026-09-29', '2026-10-06', '2026-10-13'];
  let k = 0;
  for (const d of days) for (const s of sub) {
    k++;
    const di = days.indexOf(d);
    const type = ['Written Work', 'Summative Test 1', 'Performance Task', 'Written Work', 'Summative Test 2'][di];
    const a = await ev(`window.cq.call('createAssessment', { requestId: '${rq()}', subjectId: '${s.id}', title: '${s.name} ${type} ${k}', category: '${type}', kind: 'score', max: 20, date: '${d}' }).then((r) => r.id)`);
    const res = {};
    sids.forEach((sid, i) => { res[sid] = { status: 'present', score: Math.max(6, Math.min(20, 10 + ((i * 7 + k * 5) % 11))) }; });
    await ev(`window.cq.call('saveResults', { requestId: '${rq()}', assessmentId: '${a}', results: ${JSON.stringify(res)} })`);
  }
  await ev(`location.hash = '#/dashboard'`); await ev(`location.reload(), 1`);
  await H.waitFor(() => ev(`!!(window.CQ && CQ.state && document.querySelector('.hero-banner'))`), 'reload');
  await H.sleep(600);
  await snap('09-dashboard', '.hero-banner');

  // 3. Heroes
  await go('#/heroes', `!!document.querySelector('.hero-grid')`);
  await snap('10-heroes', '.hero-grid');
  await go(`#/heroes/${sids[2]}`, `!!document.querySelector('.modal')`);
  await snap('11-hero-detail', '.subj-xp', '.subj-xp');
  // Pets: name one, buy a bow and a treat (through the data layer), then show the pet panel and shop.
  const yId = await ev('CQ.state.context.yearId');
  await ev(`window.cq.call('savePet', { requestId: '${rq()}', yearId: '${yId}', pupilId: '${sids[2]}', species: 'fox', name: 'Kitsu' })`);
  await ev(`window.cq.call('buyPetItem', { requestId: '${rq()}', yearId: '${yId}', pupilId: '${sids[2]}', itemId: 'bow' })`);
  await ev(`window.cq.call('buyPetItem', { requestId: '${rq()}', yearId: '${yId}', pupilId: '${sids[2]}', itemId: 'treat' })`);
  await ev(`location.reload(), 1`);
  await H.waitFor(() => ev(`!!(window.CQ && CQ.state)`), 'reload');
  await go(`#/heroes/${sids[2]}`, `!!document.querySelector('#pet-panel')`);
  await snap('28-hero-aura', '.m-aura');
  await snap('29-pet-panel', '.pet-head', '.pet-head');
  await snap('30-pet-shop', ['.pet-shop', '.pet-bought'], '.pet-shop');

  // 4. Classroom display (projector window)
  await go('#/dashboard', `!!document.querySelector('.boss-card')`);
  await snap('34-boss-card', '.boss-card', '.boss-card');
  await go('#/grades', `!!document.querySelector('.grades-table')`);
  await snap('33-class-record', '.grades-table');
  await go('#/dashboard', `!!document.querySelector('a[href="#/display"]')`);
  await ev(`document.querySelector('a[href="#/display"]').click(), 1`);
  const disp = await app.page('window=display');
  await disp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: SCALE, mobile: false });
  await H.waitFor(() => disp.eval(`!!document.querySelector('.display')`), 'display');
  await H.waitFor(() => disp.eval(`!!document.querySelector('.raid')`), 'raid', 20000);
  await H.waitFor(() => disp.eval(`!!document.querySelector('.r-proj, .r-slash, .r-beam, .r-uppercut, .r-nova, .r-crack')`), 'attack', 60000);
  await H.sleep(80);
  const rr = await disp.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, 'shots', '35-raid.png'), Buffer.from(rr.result.data, 'base64'));
  const rb = await disp.eval(`(() => { const r = document.querySelector('#r-arena').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`);
  meta['35-raid'] = { x: rb.x * SCALE, y: rb.y * SCALE, w: rb.w * SCALE, h: rb.h * SCALE };
  await disp.key('Escape'); await H.sleep(900); await disp.key('Escape'); await H.sleep(500);
  const dr = await disp.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, 'shots', '12-display.png'), Buffer.from(dr.result.data, 'base64'));
  const dbox = await disp.eval(`(() => { const r = document.querySelector('.d-controls').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`);
  meta['12-display'] = { x: dbox.x * SCALE, y: dbox.y * SCALE, w: dbox.w * SCALE, h: dbox.h * SCALE };
  await disp.eval(`document.querySelector('.dc-exit').click(), 1`);
  await H.sleep(500);

  // 5. Correct, edit, archive
  const first = await ev(`CQ.state.assessments.find((a) => a.title.startsWith('Math Quiz 1')).id`);
  await go(`#/scores?a=${first}`, `!!document.querySelector('#entry-table')`);
  await snap('13-correction', '.notice');
  await ev(`document.querySelector('#as-tools').open = true, 1`);
  await snap('14-assessment-actions', '#as-tools', '#as-tools');

  // 6. Classes & Pupils
  await go('#/manage', `!!document.querySelector('.grade-card')`);
  await snap('15-manage', ['.grade-card']);
  await snap('16-manage-pupils', '[data-pupils-class] .card-head', '[data-pupils-class]');
  await snap('31-looks', '.look-select', '[data-pupils-class] > .notice');
  await ev(`(() => { const d = document.querySelector('[data-csv-root]'); d.open = true; const t = d.querySelector('textarea');
    t.value = 'First name,Last name\\nMara,Santiago\\nNico,Reyes\\nAndrea,Bautista\\n,Cruz'; t.dispatchEvent(new Event('input', { bubbles: true })); d.querySelector('[data-csv="preview"]').click(); return 1; })()`);
  await H.waitFor(() => ev(`!!document.querySelector('.csv-preview')`), 'csv');
  await H.sleep(300);
  await snap('17-csv-preview', '.csv-preview', '.csv-box');
  await go('#/dashboard', `!!document.querySelector('.hero-banner')`);
  await go('#/manage', `!!document.querySelector('#terms-card')`);
  await snap('27-term-dates', '#terms-card', '#terms-card');

  // 7. Data & Backup
  await go('#/data', `!!document.querySelector('#do-export')`);
  await snap('18-data-backup', ['#do-export', '#do-restore']);
  await snap('19-sidebar-backup', '#backup-status');

  // 8. New year and completing a year
  const yearName = await ev('CQ.state.context.yearName');
  const yearId = await ev('CQ.state.context.yearId');
  await go('#/newyear', `!!document.querySelector('#wz-name')`);
  await snap('20-wizard-name', '.wizard');
  await ev(`document.querySelector('#wiz-next').click(), 1`);
  await H.waitFor(() => ev(`!!document.querySelector('#wz-next-grade')`), 'structure');
  await ev(`document.querySelector('#wz-next-grade').click(), 1`); await H.sleep(300);
  await snap('21-wizard-classes', '.wiz-grades');
  await ev(`document.querySelector('#wiz-next').click(), 1`);
  await H.waitFor(() => ev(`document.querySelectorAll('input[data-pupil]').length === 12`), 'pupils');
  await H.sleep(300);
  await snap('22-wizard-pupils', '.wiz-carry');
  await ev(`document.querySelector('#wiz-next').click(), 1`); await H.sleep(300);
  await snap('23-wizard-review', '.wizard .notice');
  await ev(`document.querySelector('#wiz-cancel').click(), 1`); await H.sleep(300);
  await go(`#/year?id=${encodeURIComponent(yearId)}`, `!!document.querySelector('#year-complete')`);
  await set('#yc-name', yearName);
  await snap('24-complete-year', ['#yc-name', '#yc-go']);
  await go('#/history', `!!document.querySelector('.history-table')`);
  await H.sleep(300);
  await snap('25-history', '.history-table');
  const errs = page.errors();

  // 9. First start after an update: reopen as if the previous version had been 0.3.0.
  await app.close();
  fs.writeFileSync(path.join(dir, 'app-version.json'), JSON.stringify({ version: '0.3.0' }));
  const app2 = await H.launchApp(dir);
  const page2 = await app2.page('index.html');
  await page2.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: SCALE, mobile: false });
  await H.waitFor(() => page2.eval(`!!document.querySelector('#global-banner .notice.good')`), 'updated banner');
  await H.sleep(600);
  const ub = await page2.eval(`(() => { const r = document.querySelector('#global-banner .notice').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`);
  const ur = await page2.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, 'shots', '32-updated.png'), Buffer.from(ur.result.data, 'base64'));
  meta['32-updated'] = { x: ub.x * SCALE, y: ub.y * SCALE, w: ub.w * SCALE, h: ub.h * SCALE };
  fs.writeFileSync(path.join(OUT, 'shots.json'), JSON.stringify(meta, null, 2));
  console.log('ERR', JSON.stringify(errs.concat(page2.errors())));
});
