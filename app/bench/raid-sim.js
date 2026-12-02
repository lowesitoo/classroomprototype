// Monte Carlo balance check for the Term Boss: random classes at different term averages fight one boss.
// Usage (in app/): node bench/raid-sim.js [TARGET] [classesPerPoint] [pupils] [full|light]   env: SUBJ, SPREAD, NOISE
const E = require('../src/js/engine.js');
if (process.argv[2]) E.RAID.TARGET = Number(process.argv[2]);
const PER = Number(process.argv[3] || 40);

let seed = 12345;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const normal = (m, sd) => { let u = 0, v = 0; while (!u) u = rnd(); while (!v) v = rnd(); return m + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const ARCH = ['knight', 'mage', 'ranger', 'healer', 'brawler', 'inventor'];
const SUBJECTS = ['English', 'Filipino', 'Math', 'Science', 'MAPEH'].slice(0, Number(process.env.SUBJ || 5));
// One term: per subject 4 WW, 2 PT, ST1, ST2, TE spread over ~12 weeks.
const PLAN = [['Written Work', 20, 1], ['Written Work', 20, 2], ['Performance Task', 50, 3], ['Summative Test 1', 30, 4], ['Written Work', 20, 6],
  ['Written Work', 20, 7], ['Performance Task', 50, 8], ['Summative Test 2', 30, 9], ['Term Exam', 40, 11]];

function simulate(classMean, pupils) {
  const students = Array.from({ length: pupils }, (_, i) => ({ id: 'p' + i, archetype: ARCH[i % 6] }));
  const SPREAD = Number(process.env.SPREAD || 6), NOISE = Number(process.env.NOISE || 8);
  const ability = students.map(() => clamp(normal(classMean, SPREAD), 35, 99));
  const st = { students, assessments: [], results: {}, ledger: [], achievements: {}, batches: [], peak: {}, raidLoot: null };
  let n = 0;
  const plan = process.argv[5] === 'light' ? PLAN.filter((x, i) => ![1, 4, 6].includes(i)) : PLAN;
  for (const subj of SUBJECTS) for (const [type, max, week] of plan) {
    const id = 'a' + (n++);
    const day = String(1 + week * 7 + SUBJECTS.indexOf(subj)).padStart(3, '0');
    st.assessments.push({ id, title: id, subject: subj, subjectId: subj, category: type, kind: 'score', max, date: '2026-' + day, term: 1, finalized: true });
    st.results[id] = {};
    students.forEach((s, i) => {
      if (rnd() < 0.03) { st.results[id][s.id] = { status: 'absent' }; return; }
      st.results[id][s.id] = { status: 'present', score: Math.round((clamp(normal(ability[i], NOISE), 0, 100) / 100) * max) };
    });
  }
  st.assessments.sort(E.byDate);
  E.reconcile(st, { at: '2026-12-01T00:00:00Z' }); // real XP → levels, real pet growth
  const r = E.raidFor(st, { pupils: students.map((s) => s.id), subjectIds: SUBJECTS, termNo: 1, termEndsOn: '2026-12-31', today: '2026-12-01', plan: process.argv[5] === 'light' ? { ww: 2, pt: 1 } : undefined });
  const raw = r.battles.reduce((x, b) => x + b.total, 0);
  // Actual class average over all scored results (what "the class averaged X%" means).
  let sum = 0, cnt = 0;
  for (const a of st.assessments) for (const v of Object.values(st.results[a.id])) if (v.status === 'present') { sum += v.score / a.max; cnt++; }
  const at = r.battles.findIndex((b) => b.finalBlow);
  return { avg: (sum / cnt) * 100, ratio: raw / r.hp, defeated: r.status === 'defeated', when: at < 0 ? null : (at + 1) / r.battles.length, shield: r.battles.filter((b) => b.shieldBreak).length / r.battles.length };
}

console.log(`TARGET ${E.RAID.TARGET} · ${PER} classes of ${process.argv[4] || 30} · plan ${process.argv[5] || 'full'} · spread ${process.env.SPREAD || 6} noise ${process.env.NOISE || 8}`);
console.log('class avg | damage ÷ HP | defeated | defeated at (share of term) | shield broken');
for (const m of [70, 75, 78, 80, 82, 84, 85, 86, 88, 90, 95]) {
  const runs = Array.from({ length: PER }, () => simulate(m, Number(process.argv[4] || 30)));
  const avg = runs.reduce((x, r) => x + r.avg, 0) / PER;
  const ratio = runs.reduce((x, r) => x + r.ratio, 0) / PER;
  const won = runs.filter((r) => r.defeated);
  const when = won.length ? won.map((r) => r.when).sort((a, b) => a - b)[Math.floor(won.length / 2)] : null;
  const shield = runs.reduce((x, r) => x + r.shield, 0) / PER;
  console.log(`${avg.toFixed(1).padStart(8)}% | ${ratio.toFixed(2).padStart(10)} | ${String(Math.round((won.length / PER) * 100)).padStart(6)}% | ${when == null ? '—'.padStart(10) : (Math.round(when * 100) + '%').padStart(10)} | ${Math.round(shield * 100)}%`);
}
