// Electron script: builds guide.html (app fonts, colours and icon) and prints it to PDF.
// Usage: electron build-guide.js <outPdf>
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const HERE = __dirname;
const APP = path.join(__dirname, '..', '..', 'app');
const scenes = require('./content.js');
const boxes = JSON.parse(fs.readFileSync(path.join(HERE, 'shots.json'), 'utf8'));
const url = (p) => pathToFileURL(p).href;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const md = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
const font = (pkg, w) => url(path.join(APP, 'node_modules/@fontsource', pkg, w + '.css'));

function figure(shot) {
  const b = boxes[shot];
  const hl = b ? `<span class="hl" style="left:${(b.x / 1920) * 100}%;top:${(b.y / 1080) * 100}%;width:${(b.w / 1920) * 100}%;height:${(b.h / 1080) * 100}%"></span>` : '';
  return `<div class="shot"><img src="${url(path.join(HERE, 'shots', shot + '.png'))}" alt="">${hl}</div>`;
}

function build() {
  const parts = [];
  for (const s of scenes) { const last = parts[parts.length - 1]; if (!last || last.name !== s.part) parts.push({ name: s.part, items: [s] }); else last.items.push(s); }
  const body = parts.filter((p) => !['Welcome', 'Thank you'].includes(p.name)).map((p, i) => `
    <section class="part"><h2><span class="num">${i + 1}</span>${esc(p.name)}</h2>
    ${p.items.map((s) => `<article class="step">
      <h3>${esc(s.title)}</h3>
      ${s.shot ? figure(s.shot) : ''}
      <p>${md(s.say)}</p>
      ${s.steps ? `<ol>${s.steps.map((x) => `<li>${md(x)}</li>`).join('')}</ol>` : ''}
    </article>`).join('')}</section>`).join('');
  const toc = parts.filter((p) => !['Welcome', 'Thank you'].includes(p.name)).map((p, i) => `<li><span class="num">${i + 1}</span>${esc(p.name)}</li>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>Classroom Quest — Teacher Guide</title>
  ${['500', '600', '700'].map((w) => `<link rel="stylesheet" href="${font('fredoka', w)}">`).join('')}
  ${['400', '600', '700', '800'].map((w) => `<link rel="stylesheet" href="${font('nunito', w)}">`).join('')}
  <style>
    @page { size: A4; margin: 16mm 15mm 18mm; }
    :root { --ink:#2b2140; --muted:#6d6488; --bg:#f5efe2; --card:#fffdf8; --line:#eadfca; --royal:#3b2a85; --royal-2:#241a5c; --violet:#7b4fd6; --violet-soft:#efe8ff; --gold:#f5c542; --gold-soft:#fff4d1; --green:#22a565; --red:#d64045; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: 'Nunito', 'Segoe UI', sans-serif; color: var(--ink); font-size: 11pt; line-height: 1.5; }
    h1, h2, h3 { font-family: 'Fredoka', 'Nunito', sans-serif; font-weight: 600; color: var(--royal); margin: 0; }
    .cover { height: 262mm; display: flex; flex-direction: column; justify-content: center; align-items: center; text-align: center; page-break-after: always;
      background: linear-gradient(160deg, var(--royal) 0%, var(--royal-2) 100%); color: #fff; border-radius: 18px; padding: 24mm; }
    .cover img { width: 46mm; height: 46mm; }
    .cover h1 { color: #fff; font-size: 40pt; margin-top: 10mm; }
    .cover .sub { font-size: 16pt; color: var(--gold); font-family: 'Fredoka'; margin-top: 3mm; }
    .cover .meta { margin-top: 16mm; font-size: 11pt; opacity: .85; }
    .cover .pill { display: inline-block; margin-top: 8mm; padding: 2mm 6mm; border-radius: 99px; background: rgba(255,255,255,.12); font-size: 10pt; }
    .intro { page-break-after: always; }
    .intro h2 { font-size: 20pt; margin-bottom: 4mm; }
    .box { background: var(--violet-soft); border-radius: 12px; padding: 4mm 6mm; margin: 4mm 0; }
    .box.gold { background: var(--gold-soft); }
    .toc { list-style: none; padding: 0; display: grid; grid-template-columns: 1fr 1fr; gap: 0 8mm; }
    .toc li { margin: 2mm 0; font-weight: 700; }
    .num { display: inline-flex; width: 7mm; height: 7mm; border-radius: 50%; background: var(--violet); color: #fff; font-family: 'Fredoka'; font-size: 10pt;
      align-items: center; justify-content: center; margin-right: 3mm; vertical-align: middle; }
    .part { page-break-before: always; }
    .part h2 { font-size: 20pt; margin-bottom: 5mm; border-bottom: 2px solid var(--line); padding-bottom: 3mm; }
    .step { page-break-inside: avoid; margin-bottom: 6mm; }
    .step h3 { font-size: 14pt; margin-bottom: 2.5mm; }
    .step p { margin: 3mm 0; }
    .step ol { margin: 2mm 0 0 5mm; padding: 0; }
    .step li { margin: 1mm 0; }
    .shot { position: relative; width: 82%; margin: 0 auto; border-radius: 10px; overflow: hidden; border: 1px solid var(--line); box-shadow: 0 2px 8px rgba(59,42,133,.12); }
    .shot img { display: block; width: 100%; }
    .hl { position: absolute; border: 2.5px solid var(--gold); border-radius: 8px; box-shadow: 0 0 0 3px rgba(245,197,66,.35); margin: -4px; padding: 4px; box-sizing: content-box; }
    table { border-collapse: collapse; width: 100%; margin: 3mm 0; }
    td, th { border-bottom: 1px solid var(--line); padding: 2mm 3mm; text-align: left; vertical-align: top; }
    th { font-family: 'Fredoka'; font-weight: 600; color: var(--royal); }
    kbd { font-family: inherit; background: #fff; border: 1px solid var(--line); border-bottom-width: 2px; border-radius: 4px; padding: 0 1.5mm; font-weight: 700; }
    .appendix { page-break-before: always; }
    .appendix h2 { font-size: 18pt; margin: 6mm 0 3mm; }
    .feedback td:first-child { width: 55%; }
    .line { border-bottom: 1px solid #b9b0cc; height: 8mm; }
  </style></head><body>
  <div class="cover">
    <img src="${url(path.join(APP, 'build', 'icon.png'))}" alt="Classroom Quest">
    <h1>Classroom Quest</h1>
    <div class="sub">Teacher guide</div>
    <div class="pill">Version 0.4.0 · Windows</div>
    <div class="meta">Turn class records into an adventure: every pupil is a hero who earns XP, gold and badges from their schoolwork.</div>
  </div>
  <section class="intro">
    <h2>Before you start</h2>
    <p>Classroom Quest helps you record scores and turn them into rewards your pupils can see: XP, gold, levels, badges and a class quest the whole class works towards together.</p>
    <div class="box"><strong>Your data stays on your computer.</strong> Classroom Quest works without internet and sends nothing anywhere. Everything is stored in your Windows account on this computer.</div>
    <div class="box gold"><strong>Back up every week.</strong> Use <em>Data &amp; Backup → Back up now</em> and save the file to a USB drive. The automatic daily backups stay on this computer, so they can't help if the computer is lost or broken.</div>
    <h2 style="margin-top:8mm">In this guide</h2>
    <ul class="toc">${toc}<li><span class="num">★</span>Shortcuts, privacy &amp; pilot notes</li></ul>
    <p style="margin-top:6mm;color:var(--muted)">All names in the pictures are made up. A short narrated video of the same steps comes with this guide.</p>
  </section>
  ${body}
  <section class="appendix">
    <h2>Keyboard shortcuts in Quick Score Entry</h2>
    <table><tr><th>Key</th><th>What it does</th></tr>
      <tr><td><kbd>Enter</kbd> or <kbd>↓</kbd></td><td>Next pupil</td></tr>
      <tr><td><kbd>↑</kbd></td><td>Previous pupil</td></tr>
      <tr><td><kbd>A</kbd></td><td>Absent (no XP, no penalty)</td></tr>
      <tr><td><kbd>E</kbd></td><td>Excused</td></tr>
      <tr><td><kbd>M</kbd></td><td>Make-up pending (enter the score later)</td></tr>
      <tr><td><kbd>P</kbd></td><td>Present</td></tr>
      <tr><td>Paste</td><td>Paste a column of scores from Excel to fill downwards</td></tr></table>
    <h2>How rewards work</h2>
    <p>Each saved score gives <strong>10 to 50 XP</strong> (10 XP even for 0%, 50 XP for a perfect score) and some gold. Pupils also earn bonuses for <strong>improving</strong> on a similar quiz and for a <strong>personal best</strong>, and badges for milestones. All subjects add up to <strong>one level</strong> per school year. The highest level in this version is <strong>Level 10</strong>.</p>
    <h2>How pets grow</h2>
    <table><tr><th>Result</th><th>Snacks</th></tr>
      <tr><td>Score 95% or more</td><td>3</td></tr>
      <tr><td>Score 85–94%</td><td>2</td></tr>
      <tr><td>Score 75–84% (passing)</td><td>1</td></tr>
      <tr><td>Improved on a similar quiz</td><td>2</td></tr>
      <tr><td>Make-up test completed · activity completed</td><td>1 each</td></tr>
      <tr><td>Star Snack from the pet shop (6 gold)</td><td>2</td></tr></table>
    <p>Stages: <strong>Egg</strong> (0) → <strong>Hatchling</strong> (10 snacks) → <strong>Buddy</strong> (35) → <strong>Hero Pet</strong> (80) → <strong>Mythic Pet</strong> (150). A stage, once reached, is kept even if a score is corrected. Pets start again as an egg each school year.</p>
    <h2>Term grades (DepEd Order No. 015, s. 2026)</h2>
    <p>For each component, the percentage score is the total raw score ÷ the highest possible score × 100. The Exams component is Summative Test 1 (30%) + Summative Test 2 (30%) + Term Exam (40%). The initial grade is the weighted sum (English, Filipino, Math, Science, AP, GMRC: Written Work 20%, Performance Tasks 50%, Exams 30%; EPP/TLE and MAPEH: 20 / 60 / 20). For SY 2026–2027 it is converted with DepEd's adjusted transmutation table (70.00 → 75); from SY 2027–2028 the initial grade is the term grade (zero-based). The final grade is the average of the three term grades. Grade 1 is descriptive this school year, Grade 2 from next school year.</p>
    <h2>The Term Boss</h2>
    <p>Every graded assessment is a battle. A pupil's hit is 1.2 × their score (never below 20; 95%+ is a critical hit), multiplied by the assessment's <strong>power</strong>, its share of the subject's term grade (a Performance Task about 5× a quiz). Beating your own last result by 5 points is a <strong>Power Surge</strong> (+20). When 80% of the class passes, the shield breaks and every hit does ×1.25. Character skills and level/pet strength add a little more.</p>
    <p>The boss's HP is set so that a class averaging about <strong>85%</strong> over the term defeats it near the end of the term (checked by simulating hundreds of classes). Set how many Written Works and Performance Tasks you give per subject on the dashboard boss card. Defeating the boss gives every pet a trophy and 25 snacks; each phase cleared gives 5 snacks. No XP or gold is ever lost.</p>
    <h2>Terms</h2>
    <p>The year has <strong>three terms</strong> (DepEd three-term calendar, SY 2026–2027: Term 1 Jun 8 – Sep 15, Term 2 Sep 16 – Dec 18, Term 3 Jan 4 – Apr 8). Each assessment counts in the term its date falls in. Change the dates in <strong>Classes &amp; Pupils → Grading terms</strong> if your school differs.</p>
    <h2>Privacy and your data</h2>
    <ul>
      <li>Records are stored in your Windows account on this computer only. <strong>No class data is ever sent to the internet.</strong></li>
      <li>When the computer is online, the app checks <strong>github.com</strong> for a new version (it sends only the app's version number) and downloads updates. Updates install when you close the app, after a safety backup of your classes.</li>
      <li>The app does <strong>not encrypt</strong> its files. Anyone who can sign in to your Windows account, or who has a backup file or a pupil list, can read pupil names and scores. Use a Windows password, and keep USB backups somewhere safe.</li>
      <li>Uninstalling the app <strong>keeps your data</strong>, so reinstalling brings everything back. Updates keep your data too.</li>
    </ul>
    <h2>Pilot notes</h2>
    <p>Thank you for trying Classroom Quest. Please use it with your real class for two weeks, and note anything that is confusing, slow or wrong. Your notes decide what we fix first.</p>
    <table class="feedback"><tr><th>Question</th><th>Your answer</th></tr>
      <tr><td>Was setting up your class easy? What was unclear?</td><td class="line"></td></tr>
      <tr><td>How long does entering one quiz take you?</td><td class="line"></td></tr>
      <tr><td>Did anything show a wrong number, or an error message? (What were you doing?)</td><td class="line"></td></tr>
      <tr><td>How did your pupils react to the classroom display?</td><td class="line"></td></tr>
      <tr><td>Which do your pupils like most: auras, pets, or the pet shop? Does anyone seem left out?</td><td class="line"></td></tr>
      <tr><td>Did the backup to a USB drive work?</td><td class="line"></td></tr>
      <tr><td>What would you change or add first?</td><td class="line"></td></tr></table>
  </section>
  </body></html>`;
}

app.whenReady().then(async () => {
  const html = path.join(HERE, 'guide.html');
  fs.writeFileSync(html, build());
  const w = new BrowserWindow({ show: false, width: 900, height: 1200 });
  await w.loadFile(html);
  await w.webContents.executeJavaScript('document.fonts.ready.then(() => Promise.all([...document.images].map((i) => i.complete ? 1 : new Promise((r) => { i.onload = i.onerror = r; }))))');
  const pdf = await w.webContents.printToPDF({ pageSize: 'A4', printBackground: true, preferCSSPageSize: true,
    displayHeaderFooter: true, headerTemplate: '<span></span>',
    footerTemplate: '<div style="width:100%;font-size:8pt;color:#6d6488;font-family:Segoe UI,sans-serif;padding:0 15mm;display:flex;justify-content:space-between"><span>Classroom Quest · Teacher guide · 0.4.0</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>' });
  fs.writeFileSync(process.argv[process.argv.length - 1], pdf);
  console.log('PDF bytes', pdf.length);
  app.quit();
});
