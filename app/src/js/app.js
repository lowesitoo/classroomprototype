/*
 * Screens + hash router. Every screen is a pair of functions:
 *   html(route) -> string     mount(route) -> wires events (optional)
 * `state` is a read-only view of the current class, loaded from the main process
 * (db/workspace.js getClassView). Every change goes through host.call(...): the main
 * process validates it, writes it and calculates rewards. The screens never write data.
 */
(function () {
  'use strict';
  const E = window.Engine, A = window.Art;
  const ACH = Object.fromEntries(E.ACHIEVEMENTS.map((a) => [a.id, a]));
  const STAGE_LEVELS = E.STAGES.map((s) => s.minLevel);

  const IS_DISPLAY_WINDOW = new URLSearchParams(location.search).get('window') === 'display';

  let state = null;
  let dd = null; // projector window: the display payload (getDisplayData) instead of `state`
  let startup = null; // { state: 'setup' | 'migration' | 'ready' }
  let cleanups = [];

  // ---- main-process bridge (electron/preload.js) -------------------------------------
  const host = window.cq;
  // Wording that depends on the computer: "Mac user account" / "Windows account", and the full-screen key.
  const IS_MAC = !!(host && host.platform === 'mac');
  const ACCOUNT = IS_MAC ? 'Mac user account' : 'Windows account';
  const newRequestId = () => (window.crypto && crypto.randomUUID ? crypto.randomUUID() : 'r-' + Date.now().toString(36) + Math.random().toString(36).slice(2));

  /** Call the data layer; shows a message and rethrows if it refuses. */
  async function call(method, args) {
    try {
      return await host.call(method, args || {});
    } catch (e) {
      toast(cleanError(e));
      throw e;
    }
  }
  function cleanError(e) { return String((e && e.message) || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''); }

  async function exportBackup() {
    const r = await host.exportBackup();
    if (r.ok) { toast('Backup saved'); await refreshBackupInfo(); render({ keepScroll: true }); }
  }
  async function reloadFromHost() {
    if (IS_DISPLAY_WINDOW) { dd = await host.call('getDisplayData', {}); return; }
    state = await host.call('getClassView', {});
    structure = await host.call('getContext', {});
  }

  // ---- helpers ----------------------------------------------------------------
  const $ = (sel, el) => (el || document).querySelector(sel);
  const $$ = (sel, el) => Array.from((el || document).querySelectorAll(sel));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (n) => Number(n).toLocaleString('en-US');
  const signed = (n) => (n > 0 ? '+' : n < 0 ? '−' : '±') + fmt(Math.abs(n));
  // Pupils who moved class or left keep appearing in history; look them up too.
  const student = (id) => state.students.find((s) => s.id === id) || (state.otherPupils || []).find((s) => s.id === id);
  const assessment = (id) => state.assessments.find((a) => a.id === id);
  const summary = (sid) => E.studentSummary(state, sid);
  const isCarry = (e) => e.key.startsWith('carry:');
  function fmtDate(iso) { return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }); }
  function when(iso) {
    const diff = Date.now() - Date.parse(iso);
    if (diff >= 0 && diff < 60e3) return 'just now';
    if (diff >= 0 && diff < 3600e3) return Math.round(diff / 60e3) + ' min ago';
    return fmtDate(iso);
  }
  function displayName(s, mode) {
    mode = mode || 'full';
    if (mode === 'none') return '';
    return mode === 'short' ? s.displayName : s.name;
  }
  function charOf(s, size, extra) { return A.character(s, summary(s.id).appearanceLevel, Object.assign({ size }, extra || {})); }
  // ---- pets (engine.js PET; one pet per pupil per year) ----
  function petOf(sid) {
    const p = (state.pets || {})[sid] || { species: 'dragon', name: 'Pet' };
    const info = E.petInfo(state, sid, (state.petPeak || {})[sid]);
    return Object.assign({}, p, { stage: info.stage, accessories: info.accessories, charm: summary(sid).appearanceLevel >= 8, info });
  }
  const PET_STAGE_NAMES = E.PET.STAGES.map((x) => x.name);
  /** Gender (girl / boy, chosen by the teacher) and hair style pickers. Stored as the pupil's "look". */
  function lookSelect(p, attrs) {
    return `<select ${attrs}><option value="" ${p.look ? '' : 'selected'} disabled>Choose…</option>${['girl', 'boy'].map((l) => `<option value="${l}" ${p.look === l ? 'selected' : ''}>${l === 'girl' ? 'Girl' : 'Boy'}</option>`).join('')}</select>`;
  }
  function hairSelect(p, attrs) {
    return `<select ${attrs}>${A.HAIR_STYLES[A.lookOf(p)].map((n, i) => `<option value="${i}" ${(p.hairStyle || 0) === i ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>`;
  }

  /** "Aura upgraded" when a level-up crosses into a new aura tier (art.js auraTier). */
  function auraUp(from, to) {
    const a = A.auraTier(to);
    return from != null && A.auraTier(from).tier < a.tier ? a.name : null;
  }
  function goldTag(n) { return `<span class="gold-amt">${A.coin(16)}${fmt(n)}</span>`; }
  function xpTag(n) { return `<span class="xp-amt">${A.xpGem(16)}${fmt(n)} XP</span>`; }
  function subjectChip(subj) { return `<span class="chip subj-${esc(subj.toLowerCase())}">${esc(subj)}</span>`; }

  function xpBar(sum, opts) {
    opts = opts || {};
    const pct = Math.round(sum.progress * 100);
    const label = sum.next == null ? 'Max level reached!' : opts.compact ? `${fmt(sum.toNext)} XP to Lv ${sum.level + 1}` : `${fmt(sum.xp - sum.floor)} / ${fmt(sum.next - sum.floor)} XP · ${fmt(sum.toNext)} to Lv ${sum.level + 1}`;
    return `<div class="xpbar ${opts.big ? 'xpbar-big' : ''}" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="XP to next level">
      <div class="xpbar-fill" style="width:${pct}%"></div><span class="xpbar-label">${label}</span></div>`;
  }

  function ledgerFor(sid) { return state.ledger.filter((e) => e.sid === sid); }
  function periodStart() {
    let max = 0;
    for (const e of state.ledger) { const t = Date.parse(e.at); if (t > max) max = t; }
    return max - 14 * 864e5;
  }
  function recentXp(sid, since) {
    return state.ledger.reduce((n, e) => (e.sid === sid && !isCarry(e) && Date.parse(e.at) >= since ? n + e.xp : n), 0);
  }
  // ---- grading terms (three per year, DepEd three-term calendar) ----
  const terms = () => state.terms || [];
  const termName = (n) => { const t = terms()[n - 1]; return t ? t.name : 'Term ' + n; };
  const termRange = (t) => `${fmtDate(t.startsOn + 'T12:00:00')} – ${fmtDate(t.endsOn + 'T12:00:00')}`;
  /** The term picked on the dashboard (?term=1..3 or all), else the current one. */
  function pickedTerm(route) {
    const v = route && route.query.get('term');
    if (v === 'all') return 'all';
    const n = Number(v);
    return n >= 1 && n <= terms().length ? n : state.currentTerm || 1;
  }
  const inTerm = (term, n) => n === 'all' || term === n;
  // The class quest counts this class's pupils only (the ledger covers the whole year), per term.
  function termXp(n) {
    const on = new Set(state.students.map((s) => s.id));
    return state.ledger.reduce((sum, e) => (isCarry(e) || !on.has(e.sid) || !inTerm(e.term, n) ? sum : sum + e.xp), 0);
  }
  function termChip(n) { return n ? `<span class="term-chip" title="${esc(termRange(terms()[n - 1] || { startsOn: '', endsOn: '' }))}">${esc(termName(n))}</span>` : ''; }
  function scoredHistory(sid) {
    return state.assessments.filter((a) => a.finalized && a.kind === 'score').sort(E.byDate).map((a) => {
      const r = (state.results[a.id] || {})[sid];
      return r && E.SCORED.has(r.status) && r.score != null ? { a, r, pct: E.pct(r.score, a.max) } : null;
    }).filter(Boolean);
  }
  function avgRecent(sid, n) {
    const h = scoredHistory(sid).slice(-(n || 3));
    return h.length ? h.reduce((x, y) => x + y.pct, 0) / h.length : null;
  }
  function growthMoments(sid, since) {
    const set = new Set();
    for (const e of state.ledger) {
      if (e.sid !== sid || e.kind !== 'award' || Date.parse(e.at) < since) continue;
      if (e.label === 'Improvement bonus') set.add('Getting stronger');
      if (e.label === 'Personal best') set.add('Personal best!');
    }
    return Array.from(set);
  }
  function improvementGain(sid) {
    const h = scoredHistory(sid);
    if (h.length < 4) return 0;
    const avg = (arr) => arr.reduce((x, y) => x + y.pct, 0) / arr.length;
    return avg(h.slice(-2)) - avg(h.slice(0, 2));
  }

  function toast(msg) {
    const t = document.createElement('div');
    t.className = 'toast';
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.classList.add('show'), 10);
    setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, 2600);
  }

  function pageHead(title, sub, actions) {
    return `<header class="page-head"><div><h1>${title}</h1>${sub ? `<p class="sub">${sub}</p>` : ''}</div><div class="head-actions">${actions || ''}</div></header>`;
  }

  // =============================================================================
  // 1. Teacher Dashboard
  // =============================================================================
  const dashboard = {
    html(route) {
      const tsel = pickedTerm(route);
      const questTerm = tsel === 'all' ? state.currentTerm || 1 : tsel;
      const selLabel = tsel === 'all' ? 'this year' : 'in ' + termName(tsel);
      const ci = state.classInfo;
      const sums = state.students.map((s) => summary(s.id));
      const avgLevel = sums.length ? sums.reduce((n, x) => n + x.level, 0) / sums.length : 0; // empty class: 0, not NaN
      const since = periodStart();
      const badgeCount = Object.values(state.achievements).reduce((n, o) => n + Object.keys(o).length, 0);
      const qxp = termXp(questTerm);
      const txp = termXp(tsel);
      const questPct = Math.min(100, Math.round((qxp / ci.quest.goal) * 100));
      const pending = state.assessments.filter((a) => !a.finalized);
      const recent = state.assessments.filter((a) => a.finalized && inTerm(a.term, tsel)).sort(E.byDate).reverse().slice(0, 5);

      const excellence = state.students.map((s) => ({ s, avg: avgRecent(s.id) })).filter((x) => x.avg != null)
        .sort((a, b) => b.avg - a.avg).slice(0, 3);
      const improved = state.students.map((s) => ({ s, gain: improvementGain(s.id) })).filter((x) => x.gain >= 0.08)
        .sort((a, b) => b.gain - a.gain).slice(0, 3);
      const checkIn = [];
      for (const s of state.students) {
        const pendingMakeup = state.assessments.find((a) => a.finalized && ((state.results[a.id] || {})[s.id] || {}).status === 'makeup_pending');
        const avg = avgRecent(s.id);
        if (pendingMakeup) checkIn.push({ s, why: 'Make-up pending: ' + pendingMakeup.title });
        else if (avg != null && avg < 0.62) checkIn.push({ s, why: 'Recent average ' + E.fmtPct(avg) + ' — may need support' });
      }

      return `
      ${pageHead(`Good morning, ${esc(ci.teacher)}`, `${esc(ci.name)} · ${esc(ci.term)} · ${esc(termName(state.currentTerm || 1))} · ${state.students.length} pupils`,
        `<a class="btn btn-ghost" href="#/display">${icon('screen')} Classroom display</a><a class="btn btn-primary" href="#/scores">${icon('quill')} Enter scores</a>`)}
      ${backupDue() ? `<div class="notice warn">${icon('shield')}<div><strong>Back up your class.</strong> Last backup to a file: ${lastBackupText()}. <a class="link" href="#/data">Go to Data &amp; Backup →</a></div></div>` : ''}

      <nav class="term-tabs" aria-label="Grading term">
        ${terms().map((t) => `<a class="chip-btn ${tsel === t.n ? 'on' : ''}" href="#/dashboard?term=${t.n}" title="${esc(termRange(t))}">${esc(t.name)}${t.n === state.currentTerm ? ' <span>now</span>' : ''}</a>`).join('')}
        <a class="chip-btn ${tsel === 'all' ? 'on' : ''}" href="#/dashboard?term=all">Whole year</a>
        ${terms().length && tsel !== 'all' ? `<span class="muted small">${esc(termRange(terms()[tsel - 1]))}</span>` : ''}
      </nav>

      <section class="hero-banner">
        <div class="hero-text">
          <span class="eyebrow">Class Quest · ${esc(termName(questTerm))}</span>
          <h2>${esc(ci.quest.name)}</h2>
          <p>Every pupil's XP in ${esc(termName(questTerm))} powers the class goal. It starts fresh each term. Reward: <strong>${esc(ci.quest.reward)}</strong>.</p>
          <div class="quest-bar ${questPct < 45 ? 'low' : ''}" role="progressbar" aria-valuenow="${questPct}" aria-valuemin="0" aria-valuemax="100" aria-label="Class quest progress"><div style="width:${questPct}%"></div><span>${fmt(qxp)} / ${fmt(ci.quest.goal)} XP · ${questPct}%</span></div>
        </div>
        <div class="hero-party">${state.students.slice().sort((a, b) => summary(b.id).level - summary(a.id).level).slice(0, 5).map((s, i) => `<div class="party-${i}">${charOf(s, 120)}</div>`).join('')}</div>
      </section>

      <section class="stat-row">
        ${statCard('users', 'Pupils', state.students.length, 'in ' + esc(ci.name))}
        ${statCard('shield', 'Average level', avgLevel.toFixed(1), sums.filter((x) => x.level >= 5).length + ' pupils at Level 5+')}
        ${statCard('gem', 'XP earned ' + selLabel, fmt(txp), fmt(state.students.reduce((n, s) => n + recentXp(s.id, since), 0)) + ' in the last 14 days')}
        ${statCard('badge', 'Badges earned', badgeCount, 'across ' + E.ACHIEVEMENTS.length + ' achievement types')}
      </section>

      ${(() => { const r = (state.raids || [])[(state.currentTerm || 1) - 1]; if (!r) return '';
        const done = r.battles.length; const pct = Math.round((r.left / r.hp) * 100);
        return `<section class="card boss-card"><div class="boss-card-art">${A.boss(r.boss.id, { phase: r.phase, defeated: r.status === 'defeated', size: 150 })}</div>
          <div class="boss-card-body"><span class="eyebrow">⚔ ${esc(termName(r.termNo))} Boss</span><h3>${esc(r.boss.name)}</h3>
          <div class="r-hp small"><div class="r-hp-fill" style="width:${pct}%"></div><span>${fmt(r.left)} / ${fmt(r.hp)} HP</span></div>
          <p class="muted small">${r.status === 'defeated' ? 'Defeated! Every pet got the trophy and the loot.' : r.status === 'escaped' ? `Escaped. The class kept ${r.loot.snacks} snacks of loot.` : done ? `${done} battle${done === 1 ? '' : 's'} fought. ${r.phasesCleared ? `${r.phasesCleared} phase${r.phasesCleared === 1 ? '' : 's'} cleared. ` : ''}` : 'Waiting for the first battle. '}
          Every graded assessment is a battle; Performance Tasks and exams hit hardest. If the class averages about <strong>85%</strong> over the term, it defeats the boss near the end of the term.</p>
          <form class="row raid-plan" id="raid-plan" ${yearLocked() ? 'inert' : ''}><span class="muted small">Per subject this term I plan:</span>
            <label class="field"><span>Written Work</span><input type="number" name="ww" min="1" max="12" value="${state.raidPlan ? state.raidPlan.ww : 4}"></label>
            <label class="field"><span>Performance Tasks</span><input type="number" name="pt" min="1" max="12" value="${state.raidPlan ? state.raidPlan.pt : 2}"></label>
            <button class="btn btn-ghost btn-sm" type="submit">Save</button></form>
          <a class="btn btn-ghost btn-sm" href="#/display">${icon('screen')} Show the battle on the classroom display</a></div></section>`; })()}

      <div class="grid-2">
        <section class="card">
          <div class="card-head"><h3>${icon('quill')} Quick score entry</h3><a href="#/scores?new=1" class="link">+ Quick assessment</a></div>
          ${pending.length ? `<ul class="pending-list">${pending.map((a) => `
            <li><div><strong>${esc(a.title)}</strong><div class="muted small">${subjectChip(a.subject)} ${esc(a.category)} · ${a.kind === 'activity' ? 'completion' : 'out of ' + a.max} · ${fmtDate(a.date + 'T12:00:00')}</div></div>
            <a class="btn btn-primary btn-sm" href="#/scores?a=${a.id}">Enter ${a.kind === 'activity' ? 'completion' : 'scores'} →</a></li>`).join('')}</ul>`
            : state.assessments.length ? '<p class="muted">Everything is entered. Create a quick assessment to add more.</p>'
              : '<p class="muted">No assessments yet. <a class="link" href="#/scores?new=1">Create your first assessment</a>.</p>'}
        </section>
        <section class="card">
          <div class="card-head"><h3>${icon('spark')} Recent level-ups &amp; achievements</h3><a href="#/rewards" class="link">Reward log →</a></div>
          <ul class="feed">${feedItems(7).join('') || '<li class="muted">Nothing yet.</li>'}</ul>
        </section>
      </div>

      <section class="card">
        <div class="card-head"><h3>${icon('scroll')} Recent assessments ${tsel === 'all' ? '' : '· ' + esc(termName(tsel))}</h3><span class="muted small">Class averages are teacher-only and never shown on the display.</span></div>
        <table class="table"><thead><tr><th>Assessment</th><th>Subject</th><th>Date</th><th>Entered</th><th>Class avg</th><th></th></tr></thead><tbody>
        ${recent.map((a) => {
          const res = state.results[a.id] || {};
          const done = Object.values(res).filter((r) => (a.kind === 'activity' ? r.status === 'done' : E.SCORED.has(r.status))).length;
          const pcts = Object.values(res).filter((r) => E.SCORED.has(r.status) && r.score != null).map((r) => E.pct(r.score, a.max));
          const avg = pcts.length ? pcts.reduce((x, y) => x + y, 0) / pcts.length : null;
          return `<tr><td><strong>${esc(a.title)}</strong></td><td>${subjectChip(a.subject)}</td><td>${fmtDate(a.date + 'T12:00:00')} ${termChip(a.term)}</td>
            <td>${done}/${state.students.length}</td>
            <td>${a.kind === 'activity' ? '<span class="muted">completion</span>' : avg == null ? '—' : `<div class="mini-bar"><div style="width:${Math.round(avg * 100)}%"></div></div> ${E.fmtPct(avg)}`}</td>
            <td><a class="link" href="#/scores?a=${a.id}">Edit</a></td></tr>`;
        }).join('') || `<tr><td colspan="6" class="muted">No saved assessments ${esc(selLabel)} yet.</td></tr>`}
        </tbody></table>
      </section>

      <div class="grid-3">
        <section class="card">
          <h3>${icon('star')} Academic excellence</h3><p class="muted small">Highest average over each pupil's last 3 assessments.</p>
          <ul class="people">${excellence.map((x) => personRow(x.s, `<span class="pill pill-gold">${E.fmtPct(x.avg)}</span>`)).join('')}</ul>
        </section>
        <section class="card">
          <h3>${icon('up')} Most improved</h3><p class="muted small">Latest 2 results vs. first 2 this year.</p>
          <ul class="people">${improved.map((x) => personRow(x.s, `<span class="pill pill-green">+${Math.round(x.gain * 100)} pts</span>`)).join('') || '<li class="muted">No big jumps yet.</li>'}</ul>
        </section>
        <section class="card card-private">
          <h3>${icon('eye')} Check in with <span class="tag-private">Only visible to you</span></h3><p class="muted small">Make-ups and support flags. Never shown to the class.</p>
          <ul class="people">${checkIn.slice(0, 4).map((x) => personRow(x.s, '', x.why)).join('') || '<li class="muted">No flags right now.</li>'}</ul>
        </section>
      </div>`;
    },
    mount() {
      const f = $('#raid-plan');
      if (f) f.addEventListener('submit', (ev) => {
        ev.preventDefault();
        call('saveRaidPlan', { requestId: newRequestId(), classId: state.context.classId, ww: Number(f.elements.ww.value), pt: Number(f.elements.pt.value) })
          .then(() => reloadFromHost()).then(() => { render({ keepScroll: true }); toast('Boss plan saved'); }).catch(() => {});
      });
    },
  };

  function statCard(ic, label, value, foot) {
    return `<div class="stat-card"><div class="stat-ic">${icon(ic)}</div><div><div class="stat-label">${label}</div><div class="stat-value">${value}</div><div class="stat-foot">${foot}</div></div></div>`;
  }
  function personRow(s, right, sub) {
    const sm = summary(s.id);
    return `<li><a href="#/heroes/${s.id}" class="person"><span class="person-art">${charOf(s, 40)}</span>
      <span><strong>${esc(s.name)}</strong><span class="muted small block">${sub ? esc(sub) : 'Lv ' + sm.level + ' · ' + esc(sm.title)}</span></span></a>${right || ''}</li>`;
  }
  function feedItems(limit) {
    const out = [];
    const batches = state.batches.filter((b) => b.id !== 'b1').slice().reverse();
    for (const b of batches) {
      for (const l of b.levelUps) {
        const s = student(l.sid);
        out.push(`<li class="feed-item"><span class="person-art">${charOf(s, 36)}</span><div><strong>${esc(s.name)}</strong> reached <strong>Level ${l.to}</strong> · ${esc(l.title)}<div class="muted small">${esc(b.label)} · ${when(b.at)}</div></div>${A.levelShield(l.to, 26)}</li>`);
      }
      const byAch = {};
      b.achievements.forEach((x) => (byAch[x.id] = byAch[x.id] || []).push(x.sid));
      for (const id of Object.keys(byAch)) {
        if (id === 'century' || id === 'first_steps') continue;
        const who = byAch[id].map((sid) => student(sid).displayName);
        out.push(`<li class="feed-item">${A.badge(ACH[id], { size: 34 })}<div><strong>${esc(ACH[id].name)}</strong> unlocked by ${who.length > 3 ? who.length + ' pupils' : esc(who.join(', '))}<div class="muted small">${esc(b.label)} · ${when(b.at)}</div></div></li>`);
      }
      if (out.length >= limit) break;
    }
    return out.slice(0, limit);
  }

  // =============================================================================
  // 2. Quick Score Entry
  // =============================================================================
  function getDraft(a) {
    if (state.drafts[a.id]) return state.drafts[a.id];
    const res = state.results[a.id] || {};
    const rows = {};
    for (const s of state.students) {
      const r = res[s.id];
      rows[s.id] = a.kind === 'activity'
        ? { status: r ? r.status : 'not_done', raw: '' }
        : { status: r ? r.status : 'present', raw: r && r.score != null ? String(r.score) : '' };
    }
    return { max: a.max, rows, dirty: false };
  }
  function draftResults(a, draft) {
    const out = {};
    let blank = 0;
    for (const s of state.students) {
      const row = draft.rows[s.id];
      if (a.kind === 'activity') { out[s.id] = { status: row.status, score: null }; continue; }
      if (E.SCORED.has(row.status)) {
        const v = E.validateScore(row.raw, draft.max);
        if (v.ok && v.value != null) out[s.id] = { status: row.status, score: v.value };
        else blank++;
      } else out[s.id] = { status: row.status, score: null };
    }
    return { results: out, blank };
  }
  function previewTargets(a, draft) {
    const { results } = draftResults(a, draft);
    const shadow = Object.assign({}, state, {
      assessments: state.assessments.map((x) => (x.id === a.id ? Object.assign({}, x, { finalized: true, max: draft.max }) : x)),
      results: Object.assign({}, state.results, { [a.id]: results }),
    });
    const t = E.computeTargets(shadow, { sids: new Set(Object.keys(results)) }); // only pupils in this grid
    const per = {};
    for (const [k, v] of t) {
      if (v.aId !== a.id) continue;
      const p = per[v.sid] = per[v.sid] || { xp: 0, gold: 0, tags: [] };
      p.xp += v.xp; p.gold += v.gold;
      if (k.endsWith(':improve')) p.tags.push('improve');
      if (k.endsWith(':pb')) p.tags.push('pb');
    }
    return per;
  }
  function savedRewards(a) {
    const per = {};
    for (const e of state.ledger) {
      if (e.aId !== a.id || !e.key.startsWith('res:')) continue;
      const p = per[e.sid] = per[e.sid] || { xp: 0, gold: 0 };
      p.xp += e.xp; p.gold += e.gold;
    }
    return per;
  }
  function rowError(a, draft, sid) {
    if (a.kind === 'activity') return null;
    const row = draft.rows[sid];
    if (!E.SCORED.has(row.status)) return null;
    const v = E.validateScore(row.raw, draft.max);
    return v.ok ? null : v.error;
  }
  function maxError(draft) { return !(draft.max > 0) || !Number.isInteger(draft.max) ? 'Max score must be a whole number above 0' : null; }

  const yearLocked = () => !!(state && state.context && state.context.yearStatus === 'completed');
  const lockedNotice = () => `<div class="notice warn">${icon('shield')}<div><strong>${esc(state.context.yearName)} is completed and read-only.</strong> Scores can be viewed but not changed. <a class="link" href="#/year?id=${encodeURIComponent(state.context.yearId)}">Reopen the year</a> to make corrections.</div></div>`;
  const scores = {
    empty() {
      this.aId = null;
      return `${pageHead('Quick Score Entry', 'One grid for the whole class. Type a score, press <kbd>Enter</kbd> to move down.')}
      <section class="card"><h3>No assessments yet</h3><p class="muted">Create your first assessment for ${esc(state.classInfo.name)}.
      Each assessment belongs to one subject.</p></section>
      ${yearLocked() ? lockedNotice() : quickNewForm(true)}
      ${archivedList()}`;
    },
    html(route) {
      const pendingFirst = state.assessments.filter((x) => !x.finalized);
      const fallback = pendingFirst[0] || state.assessments[state.assessments.length - 1];
      const a = assessment(route.query.get('a')) || fallback;
      if (!a) return this.empty();
      this.aId = a.id;
      const draft = getDraft(a);
      const statuses = a.kind === 'activity' ? E.ACTIVITY_STATUSES : E.SCORE_STATUSES;
      const opts = (list) => list.map((x) => `<option value="${x.id}" ${x.id === a.id ? 'selected' : ''}>${esc(x.title)} · ${esc(termName(x.term))}${x.finalized ? '' : ' — new'}</option>`).join('');
      const saved = state.assessments.filter((x) => x.finalized).sort(E.byDate).reverse();
      const showNew = route.query.get('new') === '1';

      return `
      ${pageHead('Quick Score Entry', 'One grid for the whole class. Type a score, press <kbd>Enter</kbd> to move down. Rewards preview as you type.')}
      <section class="card entry-head">
        <div class="field grow"><label for="as-select">Assessment</label>
          <select id="as-select"><optgroup label="Waiting for scores">${opts(pendingFirst)}</optgroup><optgroup label="Saved — open to correct">${opts(saved)}</optgroup></select></div>
        <div class="field"><label>Subject</label><div class="static">${subjectChip(a.subject)} ${esc(a.category)}</div></div>
        <div class="field"><label>Term</label><div class="static">${termChip(a.term)}</div></div>
        <div class="field"><label>Date</label><div class="static">${fmtDate(a.date + 'T12:00:00')}</div></div>
        ${a.kind === 'activity' ? `<div class="field"><label>Type</label><div class="static">Completion · +${E.RULES.activityXp} XP each</div></div>`
          : `<div class="field"><label for="max-in">Max score</label><input id="max-in" type="number" min="1" step="1" value="${draft.max}" ${a.finalized ? 'disabled title="Locked after saving to keep past rewards comparable"' : ''}><div class="err" id="max-err"></div></div>`}
        <div class="field actions">
          <button class="btn btn-ghost btn-sm" id="new-toggle" type="button">+ Quick assessment</button>
        </div>
      </section>

      ${yearLocked() ? lockedNotice() : quickNewForm(showNew) + assessmentTools(a)}

      ${a.finalized ? `<div class="notice">${icon('shield')} <div><strong>Correction mode.</strong> These results were already rewarded. Saving recalculates and posts only the <em>difference</em> to the ledger — rewards are never granted twice.</div></div>` : ''}

      <section class="card no-pad">
        <table class="table entry-table" id="entry-table">
          <thead><tr><th class="num">#</th><th>Pupil</th><th>${a.kind === 'activity' ? 'Completed' : 'Score'}</th><th>Status</th>${a.kind === 'activity' ? '' : '<th class="r">%</th>'}<th class="r">XP preview</th><th class="r">Gold</th><th>Bonuses</th></tr></thead>
          <tbody>${state.students.map((s, i) => `
            <tr data-sid="${s.id}">
              <td class="num">${i + 1}</td>
              <td><span class="person"><span class="person-art">${charOf(s, 32)}</span><span>${esc(s.name)}</span></span></td>
              <td class="score-cell">${a.kind === 'activity'
                ? `<button type="button" class="check-btn" data-nav aria-pressed="false" aria-label="Completed: ${esc(s.name)}"></button>`
                : `<input class="score-in" data-nav inputmode="decimal" autocomplete="off" aria-label="Score for ${esc(s.name)}"><span class="of">/ <span class="maxv">${draft.max}</span></span><div class="err"></div>`}</td>
              <td><select class="status-in" aria-label="Status for ${esc(s.name)}">${statuses.map((x) => `<option value="${x.id}">${esc(x.label)}</option>`).join('')}</select></td>
              ${a.kind === 'activity' ? '' : '<td class="r pct"></td>'}
              <td class="r xp"></td><td class="r gold"></td><td class="tags"></td>
            </tr>`).join('')}</tbody>
        </table>
      </section>
      <div class="kbd-help muted small">Keys in a score cell: <kbd>Enter</kbd>/<kbd>↓</kbd> next · <kbd>↑</kbd> previous · <kbd>A</kbd> absent · <kbd>E</kbd> excused · <kbd>M</kbd> make-up pending · <kbd>P</kbd> present. Paste a column from a spreadsheet to fill downward.</div>

      <div class="save-bar">
        <div class="save-status" id="save-status"></div>
        <div class="save-totals" id="save-totals"></div>
        <button class="btn btn-primary btn-lg" id="save-btn" type="button">${a.finalized ? 'Save corrections' : 'Save results &amp; award rewards'}</button>
      </div>
      ${archivedList()}`;
    },

    mount() {
      bindArchived();
      if (!this.aId || !assessment(this.aId)) { bindQuickNew(); return; }
      const a = assessment(this.aId);
      let draft = getDraft(a);
      const saved = a.finalized ? savedRewards(a) : {};
      const table = $('#entry-table');
      const rows = $$('tbody tr', table);

      // The draft is written to disk once typing pauses (not on every key), and straight away when the
      // grid is left or saved: far fewer disk writes, and Save never waits behind a queue of draft writes.
      let draftTimer = null;
      function writeDraft() {
        if (!draftTimer) return;
        clearTimeout(draftTimer); draftTimer = null;
        host.call('saveDraft', { assessmentId: a.id, draft }).catch((e) => toast('Draft not saved: ' + cleanError(e)));
      }
      function store() {
        draft.dirty = true; state.drafts[a.id] = draft;
        clearTimeout(draftTimer);
        draftTimer = setTimeout(writeDraft, 600);
      }
      cleanups.push(writeDraft);
      window.addEventListener('beforeunload', writeDraft);
      cleanups.push(() => window.removeEventListener('beforeunload', writeDraft));

      function paint() {
        const per = previewTargets(a, draft);
        let errs = 0, entered = 0, txp = 0, tgold = 0;
        const mErr = a.kind === 'activity' ? null : maxError(draft);
        if ($('#max-err')) $('#max-err').textContent = mErr || '';
        for (const tr of rows) {
          const sid = tr.dataset.sid;
          const row = draft.rows[sid];
          const p = per[sid] || { xp: 0, gold: 0, tags: [] };
          const err = mErr ? null : rowError(a, draft, sid);
          if (err) errs++;
          const scoredStatus = a.kind === 'activity' ? row.status === 'done' : E.SCORED.has(row.status);
          if (a.kind === 'activity' ? row.status !== 'not_done' : (!scoredStatus || (row.raw !== '' && !err))) entered++;
          txp += p.xp; tgold += p.gold;
          tr.classList.toggle('has-err', !!err);
          tr.classList.toggle('is-muted', !scoredStatus);
          const sel = $('.status-in', tr); if (sel.value !== row.status) sel.value = row.status;
          if (a.kind === 'activity') {
            const b = $('.check-btn', tr);
            b.setAttribute('aria-pressed', row.status === 'done');
            b.innerHTML = row.status === 'done' ? '✓' : '';
          } else {
            const inp = $('.score-in', tr);
            if (document.activeElement !== inp && inp.value !== row.raw) inp.value = row.raw;
            inp.placeholder = scoredStatus ? '' : '—';
            inp.setAttribute('aria-invalid', !!err);
            $('.err', tr).textContent = err || '';
            $('.maxv', tr).textContent = draft.max;
            const v = E.validateScore(row.raw, draft.max);
            $('.pct', tr).textContent = scoredStatus && v.ok && v.value != null ? E.fmtPct(E.pct(v.value, draft.max)) : '';
          }
          const prev = saved[sid];
          const delta = prev ? p.xp - prev.xp : null;
          const reason = { absent: 'No XP — no penalty', excused: 'Excused', makeup_pending: 'Awaiting make-up', not_assessed: '—', not_done: '—' }[row.status];
          $('.xp', tr).innerHTML = p.xp ? `<strong>+${p.xp}</strong>${delta ? ` <span class="delta ${delta > 0 ? 'up' : 'down'}">${signed(delta)} vs saved</span>` : ''}`
            : `<span class="muted small">${reason || (err ? '' : 'enter score')}</span>${delta ? ` <span class="delta down">${signed(delta)} vs saved</span>` : ''}`;
          $('.gold', tr).innerHTML = p.gold ? goldTag(p.gold) : '';
          $('.tags', tr).innerHTML = p.tags.map((t) => t === 'improve'
            ? `<span class="tag tag-green" title="+${E.RULES.improveXp} XP, +${E.RULES.improveGold} gold">↑ Improved</span>`
            : `<span class="tag tag-gold" title="+${E.RULES.personalBestXp} XP">★ Personal best</span>`).join('');
        }
        const totalErrs = errs + (mErr ? 1 : 0);
        $('#save-status').innerHTML = `<strong>${entered}/${state.students.length}</strong> entered${totalErrs ? ` · <span class="bad">${totalErrs} to fix</span>` : ''} · <span class="muted">${draft.dirty ? 'Draft autosaved' : a.finalized ? 'Saved results loaded' : 'No changes yet'}</span>`;
        $('#save-totals').innerHTML = `Preview: ${xpTag(txp)} ${goldTag(tgold)}`;
        $('#save-btn').disabled = totalErrs > 0;
      }

      function focusRow(i) {
        const tr = rows[Math.max(0, Math.min(rows.length - 1, i))];
        const el = $('[data-nav]', tr);
        if (el && !el.disabled) { el.focus(); if (el.select) el.select(); } else $('.status-in', tr).focus();
      }
      const rowIndex = (el) => rows.indexOf(el.closest('tr'));
      const keyStatus = { a: 'absent', e: 'excused', m: 'makeup_pending', p: 'present', n: 'not_assessed', d: 'makeup_done' };

      table.addEventListener('input', (ev) => {
        if (!ev.target.classList.contains('score-in')) return;
        const row = draft.rows[ev.target.closest('tr').dataset.sid];
        row.raw = ev.target.value;
        // Typing a score into a non-scored row switches it back to a scored status.
        if (row.raw.trim() !== '' && !E.SCORED.has(row.status)) row.status = row.status === 'makeup_pending' ? 'makeup_done' : 'present';
        store(); paint();
      });
      table.addEventListener('change', (ev) => {
        if (!ev.target.classList.contains('status-in')) return;
        const row = draft.rows[ev.target.closest('tr').dataset.sid];
        row.status = ev.target.value;
        if (a.kind !== 'activity' && !E.SCORED.has(row.status)) row.raw = '';
        store(); paint();
      });
      table.addEventListener('click', (ev) => {
        const b = ev.target.closest('.check-btn');
        if (!b) return;
        const row = draft.rows[b.closest('tr').dataset.sid];
        row.status = row.status === 'done' ? 'not_done' : 'done';
        store(); paint();
      });
      table.addEventListener('keydown', (ev) => {
        const el = ev.target;
        if (!el.matches('[data-nav], .status-in')) return;
        const i = rowIndex(el);
        if ((ev.key === 'Enter' && !ev.shiftKey) || ev.key === 'ArrowDown') { ev.preventDefault(); focusRow(i + 1); return; }
        if ((ev.key === 'Enter' && ev.shiftKey) || ev.key === 'ArrowUp') { ev.preventDefault(); focusRow(i - 1); return; }
        if (el.classList.contains('score-in') && keyStatus[ev.key.toLowerCase()] && !ev.ctrlKey && !ev.metaKey) {
          ev.preventDefault();
          const row = draft.rows[el.closest('tr').dataset.sid];
          row.status = keyStatus[ev.key.toLowerCase()];
          if (!E.SCORED.has(row.status)) row.raw = '';
          store(); paint();
          if (!E.SCORED.has(row.status)) focusRow(i + 1);
        }
      });
      table.addEventListener('paste', (ev) => {
        if (!ev.target.classList.contains('score-in')) return;
        const text = (ev.clipboardData || window.clipboardData).getData('text');
        const vals = text.split(/\r?\n|\t/).map((x) => x.trim()).filter((x, idx, arr) => x !== '' || idx < arr.length - 1);
        if (vals.length < 2) return;
        ev.preventDefault();
        const start = rowIndex(ev.target);
        vals.forEach((v, k) => {
          const tr = rows[start + k];
          if (!tr) return;
          const row = draft.rows[tr.dataset.sid];
          const st = keyStatus[v.toLowerCase()];
          if (st) { row.status = st; row.raw = ''; } else { row.status = E.SCORED.has(row.status) ? row.status : 'present'; row.raw = v; }
        });
        store(); paint();
        toast(`Pasted ${Math.min(vals.length, rows.length - start)} values`);
      });

      const maxIn = $('#max-in');
      if (maxIn) maxIn.addEventListener('input', () => { draft.max = Number(maxIn.value); store(); paint(); });

      $('#as-select').addEventListener('change', (ev) => { location.hash = '#/scores?a=' + ev.target.value; });
      bindQuickNew();
      bindAssessmentTools(a);
      const saveBtn = $('#save-btn');
      saveBtn.addEventListener('click', async () => {
        saveBtn.disabled = true; // prevents double submission; the request id also makes repeats harmless
        clearTimeout(draftTimer); draftTimer = null; // saving replaces the draft; a late draft write must not bring it back
        try {
          const r = await saveResults(a, draft);
          location.hash = '#/rewards/' + r.reportId;
        } catch (e) { saveBtn.disabled = false; store(); }
      });

      paint();
      if (yearLocked()) { lockGrid(); return; }
      // Focus the first pupil now. (A delayed focus could fire after the teacher had already
      // moved down the grid and pull focus back to row 1 — the intermittent journey failure.)
      if (!a.finalized && !table.contains(document.activeElement)) focusRow(0);
    },
  };

  function lockGrid() {
    $$('#entry-table input, #entry-table select, #entry-table button, #max-in, #save-btn, #new-toggle, #archived-list [data-act="restore"]').forEach((el) => { el.disabled = true; });
    const btn = $('#save-btn'); if (btn) btn.textContent = 'Read-only (year completed)';
  }
  /** Send the grid to the main process, which validates it, saves it and calculates rewards. */
  async function saveResults(a, draft) {
    a = assessment(a.id); // state may have been reloaded since the screen opened
    const { results, blank } = draftResults(a, draft);
    const r = await call('saveResults', { requestId: newRequestId(), assessmentId: a.id, results, blank,
      max: a.kind === 'score' && !a.finalized ? draft.max : undefined });
    await reloadFromHost();
    return r;
  }
  /** Details, archive (saved) or delete (never saved) for the open assessment. */
  function assessmentTools(a) {
    const locked = a.finalized ? 'disabled title="Locked after saving, to keep past rewards comparable"' : '';
    return `
      <details class="card mini as-tools" id="as-tools">
        <summary>Assessment details &amp; actions</summary>
        <form id="as-edit" class="row">
          <div class="field grow"><label for="ae-title">Title</label><input id="ae-title" name="title" maxlength="120" required value="${esc(a.title)}"></div>
          <div class="field"><label for="ae-cat">Type</label><select id="ae-cat" name="category" ${locked}>${(E.typeOf(a) ? [] : [a.category]).concat(E.ASSESSMENT_TYPES.map((t) => t.name)).map((n) => `<option ${n === a.category ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div>
          <div class="field"><label for="ae-date">Date</label><input id="ae-date" name="date" type="date" required value="${esc(a.date)}" ${locked}></div>
          <div class="field actions"><button class="btn btn-ghost btn-sm" type="submit">Save details</button></div>
        </form>
        <div class="as-danger" id="as-danger">
          ${a.finalized
            ? `<p class="muted small">Archiving takes this assessment's rewards back out of the year (posted as reversals, never deleted). Its results stay visible to you and it can be restored.</p>
               <button class="btn btn-ghost btn-sm" type="button" data-act="ask-archive">Archive assessment…</button>`
            : `<p class="muted small">This assessment has no saved results yet, so it can be deleted.</p>
               <button class="btn btn-ghost btn-sm" type="button" data-act="ask-delete">Delete draft…</button>`}
        </div>
      </details>`;
  }
  function bindAssessmentTools(a) {
    const form = $('#as-edit');
    if (!form) return;
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const args = { requestId: newRequestId(), assessmentId: a.id, title: form.elements.title.value.trim() };
      if (!a.finalized) { args.category = form.elements.category.value.trim(); args.date = form.elements.date.value; }
      await call('updateAssessment', args);
      await reloadFromHost(); toast('Details saved'); render({ keepScroll: true });
    });
    const box = $('#as-danger');
    box.addEventListener('click', async (ev) => {
      const b = ev.target.closest('[data-act]');
      if (!b) return;
      const act = b.dataset.act;
      if (act === 'ask-archive' || act === 'ask-delete') {
        const archive = act === 'ask-archive';
        box.innerHTML = `<div class="notice warn"><div><strong>${archive ? 'Archive' : 'Delete'} “${esc(a.title)}”?</strong>
          ${archive ? 'Its XP and gold are reversed in the reward history; restoring awards them again.' : 'The draft is removed. This cannot be undone.'}
          <div class="row-actions left"><button class="btn btn-primary btn-sm" type="button" data-act="${archive ? 'do-archive' : 'do-delete'}">${archive ? 'Archive' : 'Delete draft'}</button>
          <button class="btn btn-ghost btn-sm" type="button" data-act="cancel">Cancel</button></div></div></div>`;
        return;
      }
      if (act === 'cancel') { render({ keepScroll: true }); return; }
      b.disabled = true;
      try {
        if (act === 'do-archive') await call('archiveAssessment', { requestId: newRequestId(), assessmentId: a.id });
        else await call('deleteDraftAssessment', { requestId: newRequestId(), assessmentId: a.id });
        await reloadFromHost();
        toast(act === 'do-archive' ? 'Assessment archived' : 'Draft deleted');
        if (location.hash === '#/scores') render(); else location.hash = '#/scores';
      } catch (e) { b.disabled = false; }
    });
  }
  /** Archived assessments stay visible to the teacher (D6), read-only, with a Restore button. */
  function archivedList() {
    const list = state.archived || [];
    if (!list.length) return '';
    const label = (st) => esc(String(st).replace(/_/g, ' '));
    const cell = (a, r) => (a.kind === 'activity' ? (r.status === 'done' ? '✓' : label(r.status))
      : r.score != null ? `${fmt(r.score)} / ${fmt(a.max)}` : label(r.status));
    const pupils = state.students.concat(state.otherPupils || []);
    return `
      <details class="card mini archived-list" id="archived-list">
        <summary>Archived assessments <span class="muted">(${list.length})</span> <span class="tag-private">Teacher view</span></summary>
        ${list.map((a) => `<div class="arch-item" data-aid="${esc(a.id)}">
          <div class="arch-head">${subjectChip(a.subject)} <strong>${esc(a.title)}</strong> <span class="muted small">${esc(a.category)} · ${fmtDate(a.date + 'T12:00:00')}</span>
            <button class="btn btn-ghost btn-sm" type="button" data-act="restore" data-id="${esc(a.id)}">Restore</button></div>
          <table class="table compact"><tbody>${pupils.filter((s) => a.results[s.id]).map((s) =>
            `<tr><td>${esc(s.name)}</td><td class="r">${cell(a, a.results[s.id])}</td></tr>`).join('') || '<tr><td class="muted">No results</td></tr>'}</tbody></table>
        </div>`).join('')}
      </details>`;
  }
  function bindArchived() {
    const box = $('#archived-list');
    if (!box) return;
    box.addEventListener('click', async (ev) => {
      const b = ev.target.closest('[data-act="restore"]');
      if (!b) return;
      b.disabled = true;
      try {
        await call('restoreAssessment', { requestId: newRequestId(), assessmentId: b.dataset.id });
        await reloadFromHost();
        toast('Assessment restored');
        location.hash = '#/scores?a=' + b.dataset.id;
      } catch (e) { b.disabled = false; }
    });
  }
  function quickNewForm(show) {
    if (!(state.context.subjects || []).length) {
      return `<section class="card"><p>This class has no subjects yet. <a class="link" href="#/manage">Add a subject in Classes &amp; Pupils</a> first.</p></section>`;
    }
    return `
      <form class="card quick-new ${show ? '' : 'hidden'}" id="quick-new">
        <h3>New quick assessment</h3>
        <div class="row">
          <div class="field grow"><label for="qn-title">Title</label><input id="qn-title" required placeholder="e.g. Filipino Quiz 2 · Pandiwa"></div>
          <div class="field"><label for="qn-subj">Subject</label><select id="qn-subj">${subjectOptions()}</select></div>
          <div class="field"><label for="qn-cat">Type</label><select id="qn-cat">${E.ASSESSMENT_TYPES.map((t) => `<option>${esc(t.name)}</option>`).join('')}</select></div>
          <div class="field"><label for="qn-kind">Type</label><select id="qn-kind"><option value="score">Scored</option><option value="activity">Completion</option></select></div>
          <div class="field"><label for="qn-max">Max</label><input id="qn-max" type="number" min="1" value="20"></div>
          <div class="field actions"><button class="btn btn-primary btn-sm" type="submit">Create</button></div>
        </div>
        <p class="muted small">Types follow DepEd Order No. 015, s. 2026 and count toward term grades in the Class Record. Bigger tasks earn bigger rewards: Performance Tasks and Summative Tests ×2, the Term Exam ×3.
        New assessments are dated today (${esc(termName(state.currentTerm || 1))}); to file one under another term, change its date in the assessment details before saving.</p>
      </form>`;
  }
  function subjectOptions() {
    return (state.context.subjects || []).map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('');
  }
  /** "+ Quick assessment" form (shared by the grid and the empty state). */
  function bindQuickNew() {
    const toggle = $('#new-toggle');
    if (toggle) toggle.addEventListener('click', () => { $('#quick-new').classList.toggle('hidden'); $('#qn-title').focus(); });
    const form = $('#quick-new');
    if (!form) return; // class has no subjects yet
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const kind = $('#qn-kind').value;
      const max = Number($('#qn-max').value);
      if (kind === 'score' && !(max > 0 && Number.isInteger(max))) { toast('Max score must be a whole number above 0'); return; }
      const r = await call('createAssessment', { requestId: newRequestId(), subjectId: $('#qn-subj').value, title: $('#qn-title').value.trim(),
        category: $('#qn-cat').value.trim() || 'Written Work', kind, max: kind === 'score' ? max : undefined });
      await reloadFromHost();
      location.hash = '#/scores?a=' + r.id;
    });
  }

  // =============================================================================
  // 3. Automatic Rewards
  // =============================================================================
  const rewards = {
    html(route) {
      const live = state.batches.filter((b) => b.live);
      const batch = state.batches.find((b) => b.id === route.arg) || live[live.length - 1];
      if (!batch) return this.empty();
      // The assessment may belong to another class of this year, or be archived.
      const a = assessment(batch.assessmentId) || { id: batch.assessmentId, kind: 'score', title: batch.label };
      const entries = state.ledger.filter((e) => e.batch === batch.id);
      const byStudent = {};
      entries.forEach((e) => (byStudent[e.sid] = byStudent[e.sid] || []).push(e));
      const improvements = entries.filter((e) => e.label === 'Improvement bonus' && e.kind === 'award').length;
      const pbs = entries.filter((e) => e.label === 'Personal best' && e.kind === 'award').length;
      const scored = Object.values(state.results[a.id] || {}).filter((r) => (a.kind === 'activity' ? r.status === 'done' : E.SCORED.has(r.status))).length;
      const modeText = {
        first: ['First save', 'Results were finalized and rewarded for the first time.'],
        correction: ['Correction', 'Only the difference between the old and new reward was posted. The original entries stay in the ledger for audit.'],
        resave: ['Saved again — nothing to add', 'Every result was already rewarded, so no XP or gold was granted twice.'],
      }[batch.mode] || ['Save', ''];

      return `
      ${pageHead('Automatic Rewards', `${esc(batch.label)} · saved ${when(batch.at)}`,
        `${live.length > 1 ? `<select id="batch-select" aria-label="Choose save">${live.slice().reverse().map((b) => `<option value="${b.id}" ${b.id === batch.id ? 'selected' : ''}>${esc(b.label)} · ${({ first: 'first save', correction: 'correction', resave: 're-save' })[b.mode]} · ${when(b.at)}</option>`).join('')}</select>` : ''}
         <a class="btn btn-ghost" href="#/scores?a=${a.id}">${icon('quill')} Correct a score</a>
         <button class="btn btn-ghost" id="resave" type="button">${icon('shield')} Save same results again</button>`)}

      <div class="mode-banner mode-${batch.mode}"><span class="pill">${modeText[0]}</span> ${modeText[1]}</div>

      <section class="pipeline">
        ${pipeStep(1, 'Scores recorded', scored, a.kind === 'activity' ? 'activities completed' : 'pupils scored', 'quill')}
        ${pipeStep(2, 'XP & gold', signed(batch.xp), `XP · ${signed(batch.gold)} gold`, 'gem')}
        ${pipeStep(3, 'Personal growth', improvements + pbs, `${improvements} improvements · ${pbs} personal bests`, 'up')}
        ${pipeStep(4, 'Achievements', batch.achievements.length, 'badges unlocked', 'badge')}
        ${pipeStep(5, 'Level-ups', batch.levelUps.length, batch.levelDowns.length ? batch.levelDowns.length + ' level(s) lowered by correction' : 'pupils levelled up', 'shield')}
        ${pipeStep(6, 'New looks', batch.unlocks.length, 'appearances unlocked', 'spark')}
      </section>

      <div class="grid-2">
        <section class="card">
          <h3>${icon('shield')} Level-ups &amp; new appearances</h3>
          ${batch.levelUps.length ? `<div class="levelups">${batch.levelUps.map((l) => {
            const s = student(l.sid);
            const un = batch.unlocks.filter((u) => u.sid === l.sid);
            return `<div class="levelup-card">
              <div class="lu-art"><div class="lu-before">${A.character(s, l.from, { size: 84 })}<span>Lv ${l.from}</span></div><span class="lu-arrow">➜</span><div class="lu-after">${A.character(s, l.to, { size: 120 })}<span>Lv ${l.to}</span></div></div>
              <div><strong>${esc(s.name)}</strong><div class="muted small">${esc(l.title)}</div>${un.map((u) => `<span class="tag ${u.item.major ? 'tag-violet' : 'tag-gold'}">✦ ${esc(u.item.name)}</span>`).join(' ')}
              ${auraUp(l.from, l.to) ? `<span class="tag tag-aura">✨ Aura upgraded: ${esc(auraUp(l.from, l.to))}</span>` : ''}</div></div>`;
          }).join('')}</div>` : '<p class="muted">No level changes in this save.</p>'}
          ${(batch.petUps || []).length ? `<h4>🐾 Pets that grew</h4><div class="levelups">${batch.petUps.map((x) => {
            const ps = student(x.sid); if (!ps) return '';
            const pt = petOf(x.sid);
            return `<div class="levelup-card"><div class="lu-art"><div class="lu-before">${A.pet(Object.assign({}, pt, { stage: x.from }), { size: 64 })}<span>${esc(PET_STAGE_NAMES[x.from])}</span></div><span class="lu-arrow">➜</span><div class="lu-after">${A.pet(Object.assign({}, pt, { stage: x.to }), { size: 92 })}<span>${esc(PET_STAGE_NAMES[x.to])}</span></div></div>
              <div><strong>${esc(ps.name)}</strong><div class="muted small">${esc(pt.name)} grew into a ${esc(x.name)}</div></div></div>`;
          }).join('')}</div>` : ''}
          ${batch.levelDowns.length ? `<p class="muted small">Lowered by correction: ${batch.levelDowns.map((l) => `${esc(student(l.sid).name)} (Lv ${l.from}→${l.to})`).join(', ')}. Earned appearances are kept.</p>` : ''}
        </section>
        <section class="card">
          <h3>${icon('badge')} Achievements unlocked</h3>
          ${batch.achievements.length ? `<div class="ach-groups">${Object.entries(batch.achievements.reduce((g, x) => ((g[x.id] = g[x.id] || []).push(x.sid), g), {})).map(([id, sids]) => `
            <div class="ach-group">${A.badge(ACH[id], { size: 52 })}<div><strong>${esc(ACH[id].name)}</strong> ${ACH[id].xp ? `<span class="tag tag-violet">+${ACH[id].xp} XP once</span>` : '<span class="tag">badge</span>'}
            <div class="muted small">${esc(ACH[id].desc)}</div><div class="avatars">${sids.map((sid) => `<span title="${esc(student(sid).name)}">${charOf(student(sid), 30)}</span>`).join('')}</div></div></div>`).join('')}</div>`
            : '<p class="muted">No new achievements in this save. Each achievement can only be earned once per pupil.</p>'}
        </section>
      </div>

      <section class="card">
        <h3>${icon('shield')} Duplicate protection</h3>
        <div class="dup-grid">
          <div class="dup-stat"><span class="big">${batch.awards}</span><span>new reward entries</span></div>
          <div class="dup-stat"><span class="big">${batch.adjustments}</span><span>adjustments / reversals</span></div>
          <div class="dup-stat"><span class="big">${batch.alreadyRewarded}</span><span>already rewarded — skipped</span></div>
          ${batch.blank ? `<div class="dup-stat"><span class="big">${batch.blank}</span><span>left blank — no reward yet</span></div>` : ''}
        </div>
        <p class="muted small">Each reward has a stable key (assessment + pupil + component). On every save the engine computes what each result <em>should</em> be worth, compares it with what the ledger already holds for that key, and posts only the difference. Absences never subtract XP; changing a scored result to excused posts a visible reversal instead of deleting history.</p>
      </section>

      <section class="card no-pad">
        <div class="card-head pad"><h3>${icon('scroll')} What each pupil received</h3><span class="muted small">${Object.keys(byStudent).length} pupils affected</span></div>
        <table class="table breakdown"><thead><tr><th>Pupil</th><th>Ledger entries (why)</th><th class="r">XP</th><th class="r">Gold</th><th>Level</th></tr></thead><tbody>
        ${Object.keys(byStudent).length ? Object.entries(byStudent).map(([sid, list]) => {
          const s = student(sid), sm = summary(sid);
          const lu = batch.levelUps.find((l) => l.sid === sid);
          return `<tr><td><a class="person" href="#/heroes/${sid}"><span class="person-art">${charOf(s, 32)}</span>${esc(s.name)}</a></td>
            <td><ul class="lines">${list.map((e) => `<li><span class="kind kind-${e.kind}">${e.kind}</span> <strong>${esc(e.label)}</strong> <span class="muted">${esc(e.detail)}</span></li>`).join('')}</ul></td>
            <td class="r"><strong>${signed(list.reduce((n, e) => n + e.xp, 0))}</strong></td>
            <td class="r">${signed(list.reduce((n, e) => n + e.gold, 0))}</td>
            <td>${lu ? `<span class="tag tag-violet">Lv ${lu.from} → ${lu.to}</span>` : 'Lv ' + sm.level}</td></tr>`;
        }).join('') : '<tr><td colspan="5" class="muted">No ledger changes — nothing was granted twice.</td></tr>'}
        </tbody></table>
      </section>
      ${rulesCard()}`;
    },

    empty() {
      return `
      ${pageHead('Automatic Rewards', 'See exactly what the system awards after a teacher saves results.')}
      <section class="empty-hero">
        <div class="pipeline mini">
          ${pipeStep(1, 'Scores', '✎', 'teacher saves', 'quill')}${pipeStep(2, 'XP & gold', '◆', 'formula', 'gem')}${pipeStep(3, 'Growth', '↑', 'bonuses', 'up')}
          ${pipeStep(4, 'Badges', '⬢', 'one-time', 'badge')}${pipeStep(5, 'Levels', 'Lv', 'thresholds', 'shield')}${pipeStep(6, 'New looks', '✦', 'unlocks', 'spark')}
        </div>
        <h2>No results saved yet</h2>
        <p class="muted">When you save an assessment's scores, this page shows exactly which XP, gold, badges and level-ups were awarded, and why.</p>
        <div class="row center">
          <a class="btn btn-primary btn-lg" href="#/scores">Enter scores</a>
        </div>
      </section>
      ${rulesCard()}`;
    },

    mount(route) {
      const resave = $('#resave');
      if (resave) resave.addEventListener('click', async () => {
        resave.disabled = true;
        const live = state.batches.filter((b) => b.live);
        const cur = state.batches.find((b) => b.id === route.arg) || live[live.length - 1];
        const a = assessment(cur.assessmentId);
        try {
          const r = await saveResults(a, getDraft(a));
          location.hash = '#/rewards/' + r.reportId;
          toast(r.mode === 'resave' ? 'No duplicate rewards granted' : 'Saved');
        } catch (e) { resave.disabled = false; }
      });
      const sel = $('#batch-select');
      if (sel) sel.addEventListener('change', () => { location.hash = '#/rewards/' + sel.value; });
    },
  };

  function pipeStep(n, title, value, foot, ic) {
    return `<div class="pipe-step"><div class="pipe-n">${n}</div><div class="pipe-ic">${icon(ic)}</div><div class="pipe-title">${title}</div><div class="pipe-val">${value}</div><div class="pipe-foot">${foot}</div></div>`;
  }
  function rulesCard() {
    const R = E.RULES;
    return `<section class="card rules">
      <div class="card-head"><h3>${icon('scroll')} Reward rules <span class="tag">prototype defaults</span></h3><span class="muted small">Configurable in <code>js/engine.js → RULES</code></span></div>
      <div class="rules-grid">
        <div><h4>Base XP</h4><p class="formula">${R.baseMin} + round(${R.baseRange} × score%)</p><p class="muted small">10–50 XP per completed assessment. 0% = 10 · 50% = 30 · 100% = 50.</p></div>
        <div><h4>Gold</h4><ul class="bands">${R.coinBands.map(([min, c], i) => `<li><span>${i === 0 ? '≥' : ''}${Math.round(min * 100)}%${i ? '–' + (Math.round(R.coinBands[i - 1][0] * 100) - 1) + '%' : ''}</span>${goldTag(c)}</li>`).join('')}</ul></div>
        <div><h4>Bonuses (once per assessment)</h4><ul class="plain">
          <li><strong>+${R.improveXp} XP, +${R.improveGold} gold</strong> for improving 10+ points vs the most recent comparable assessment (same subject and category)</li>
          <li><strong>+${R.personalBestXp} XP</strong> for a new personal best in that category</li>
          <li><strong>+${R.activityXp} XP</strong> per completed assigned activity</li></ul></div>
        <div><h4>Fairness safeguards</h4><ul class="plain">
          <li>Absent, excused, make-up pending: no reward and <strong>no penalty</strong>; not counted in comparisons</li>
          <li>Make-up results earn the normal reward once</li>
          <li>Edits post adjustments, never a second full reward</li>
          <li>Achievements pay once; growth badges are badge-only to avoid double rewards</li></ul></div>
      </div></section>`;
  }

  /** One level per pupil per year; this shows which subjects the XP came from (teacher view). */
  function subjectBreakdown(sid, total) {
    const rows = (state.subjectXp || {})[sid] || [];
    if (!rows.length) return '';
    const top = Math.max(1, ...rows.map((r) => r.xp));
    return `<h3>XP by subject <span class="tag-private">Teacher view</span></h3>
      <p class="muted small">All subjects add up to one level for ${esc(state.context.yearName)}: ${fmt(total)} XP in total.</p>
      <ul class="subj-xp">${rows.map((r) => `<li data-subject-id="${esc(r.subjectId || '')}"><span class="sx-name">${esc(r.name)}</span>
        <span class="sx-bar"><span style="width:${Math.max(2, Math.round((Math.max(0, r.xp) / top) * 100))}%"></span></span><span class="sx-xp">${fmt(r.xp)} XP</span></li>`).join('')}</ul>`;
  }

  /** XP per term for one pupil (teacher view): the level is still one per year. */
  function termBreakdown(sid) {
    if (!terms().length) return '';
    const rows = terms().map((t) => ({ t, xp: state.ledger.reduce((n, e) => (e.sid === sid && !isCarry(e) && e.term === t.n ? n + e.xp : n), 0) }));
    const top = Math.max(1, ...rows.map((r) => r.xp));
    return `<h3>XP by term <span class="tag-private">Teacher view</span></h3>
      <ul class="term-xp">${rows.map((r) => `<li data-term="${r.t.n}"><span class="sx-name">${esc(r.t.name)}${r.t.n === state.currentTerm ? ' · now' : ''}</span>
        <span class="sx-bar"><span style="width:${Math.max(2, Math.round((Math.max(0, r.xp) / top) * 100))}%"></span></span><span class="sx-xp">${fmt(r.xp)} XP</span></li>`).join('')}</ul>`;
  }

  // =============================================================================
  // 4. Character Progression
  // =============================================================================
  const SAMPLE_HERO = { archetype: 'mage', skin: 2, hair: '#2e1c12', hairStyle: 2 };
  const heroes = {
    filter: 'all',
    html(route) {
      const since = periodStart();
      const recentLevel = new Set(state.batches.filter((b) => Date.parse(b.at) >= since).flatMap((b) => b.levelUps.map((l) => l.sid)));
      const cards = state.students.map((s) => {
        const sm = summary(s.id);
        const avg = avgRecent(s.id);
        const tags = [];
        if (avg != null && avg >= 0.9) tags.push(['star', 'Academic star']);
        if (growthMoments(s.id, since).length || improvementGain(s.id) >= 0.12) tags.push(['rise', 'Rising star']);
        if (recentLevel.has(s.id)) tags.push(['lvl', 'Levelled up']);
        return { s, sm, tags };
      }).sort((a, b) => b.sm.xp - a.sm.xp);
      const f = this.filter;
      const shown = cards.filter((c) => f === 'all' || c.tags.some((t) => t[0] === f));
      const detail = route.arg ? student(route.arg) : null;

      return `
      ${pageHead('Character Progression', 'Every pupil is a hero whose look evolves at milestone levels. Click a hero for their full journey.')}
      ${(() => { const n = state.students.filter((x) => !x.look).length; return n && !yearLocked()
        ? `<div class="notice warn" id="gender-notice">${icon('users')}<div><strong>${n} pupil${n === 1 ? ' has' : 's have'} no gender chosen yet</strong>, so ${n === 1 ? 'that hero' : 'those heroes'} may look like a boy or a girl by chance.
          Choose girl or boy for each pupil: <a class="link" href="#/manage?class=${encodeURIComponent(state.context.classId)}">Classes &amp; Pupils → Gender column</a>, or open a hero.</div></div>` : ''; })()}
      <div class="evo-legend card">
        <span class="muted small">Evolution stages</span>
        ${E.STAGES.map((st) => `<div class="evo-mini">${A.character(state.students[2] || state.students[0] || SAMPLE_HERO, st.minLevel, { size: 46 })}<span>Lv ${st.minLevel}<br><strong>${esc(st.name)}</strong></span></div>`).join('<span class="evo-arrow">›</span>')}
      </div>
      <div class="chips" role="tablist">
        ${[['all', 'All heroes'], ['star', 'Academic stars'], ['rise', 'Rising stars'], ['lvl', 'Recently levelled up']].map(([k, l]) =>
          `<button type="button" class="chip-btn ${f === k ? 'on' : ''}" data-filter="${k}">${l} <span>${k === 'all' ? cards.length : cards.filter((c) => c.tags.some((t) => t[0] === k)).length}</span></button>`).join('')}
      </div>
      <section class="hero-grid">
        ${shown.map(({ s, sm, tags }) => {
          const owned = state.achievements[s.id] || {};
          const ids = E.ACHIEVEMENTS.filter((x) => owned[x.id]).map((x) => x.id);
          return `<a class="hero-card stage-${sm.stage}" href="#/heroes/${s.id}">
            <div class="hc-top">${A.levelShield(sm.level, 34)}<span class="hc-gold">${A.coin(16)} ${fmt(sm.gold)}</span></div>
            <div class="hc-art">${charOf(s, 150)}${(() => { const pt = petOf(s.id); return `<span class="hc-pet" title="${esc(pt.name)} · ${esc(pt.info.stageName)}">${A.pet(pt, { size: 58 })}</span>`; })()}</div>
            <div class="hc-name">${esc(s.name)}</div>
            <div class="hc-title">${esc(sm.title)} · ${A.ARCH[s.archetype].name}</div>
            ${xpBar(sm, { compact: true })}
            <div class="hc-badges">${ids.slice(-5).map((id) => A.badge(ACH[id], { size: 24 })).join('')}${ids.length > 5 ? `<span class="more">+${ids.length - 5}</span>` : ''}</div>
            <div class="hc-tags">${s.look ? '' : '<span class="tag tag-gold">Choose gender</span>'}${tags.map((t) => `<span class="tag tag-${t[0]}">${t[1]}</span>`).join('')}</div>
          </a>`;
        }).join('')}
      </section>
      ${detail ? this.detail(detail) : ''}`;
    },

    /** The pupil's pet: growth, how it grows, the gold shop and purchases (teacher operates it). */
    petPanel(s, sm) {
      const pt = petOf(s.id);
      const pi = pt.info;
      const R = E.PET.SNACKS;
      const locked = yearLocked();
      const bought = E.petPurchases(state, s.id);
      const rows = [
        ['Score 95% or more', R.top, pi.counts.top], ['Score 85–94%', R.great, pi.counts.great], ['Score 75–84% (passing)', R.pass, pi.counts.pass],
        ['Improved on a comparable quiz', R.improve, pi.counts.improve], ['Make-up completed', R.makeup, pi.counts.makeup], ['Activity completed', R.activity, pi.counts.activity],
        ['Star Snack treats', E.shopItem('treat').growth, pi.counts.treat],
      ];
      return `<section class="pet-panel" id="pet-panel">
        <div class="pet-head">
          <div class="pet-art">${A.pet(pt, { size: 132 })}</div>
          <div class="pet-info">
            <h3>🐾 ${esc(pt.name)} <span class="muted small">${esc(E.PET.SPECIES.find((x) => x.id === pt.species).name)} · ${esc(pi.stageName)}</span></h3>
            <div class="pet-stages">${PET_STAGE_NAMES.map((n, i) => `<span class="${i <= pi.stage ? 'on' : ''} ${i === pi.stage ? 'here' : ''}">${esc(n)}</span>`).join('<i>›</i>')}</div>
            ${pi.trophies && pi.trophies.length ? `<p class="pet-trophies">${pi.trophies.map((t) => `${A.trophy(t, 18)} ${esc((E.RAID.BOSSES.find((b) => b.id === t) || {}).name || t)}`).join(' · ')}</p>` : ''}
            <div class="xpbar pet-bar" role="progressbar" aria-valuenow="${pi.pct}" aria-valuemin="0" aria-valuemax="100" aria-label="Pet growth"><div class="xpbar-fill" style="width:${pi.pct}%"></div>
              <span class="xpbar-label">${pi.next ? `${fmt(pi.growth)} snacks · ${fmt(pi.next.toGo)} more to ${esc(pi.next.name)}` : `${fmt(pi.growth)} snacks · fully grown!`}</span></div>
            <form class="row pet-form" id="pet-form">
              <label class="field"><span class="muted small">Pet</span><select name="species" ${locked ? 'disabled' : ''}>${E.PET.SPECIES.map((x) => `<option value="${x.id}" ${x.id === pt.species ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
              <label class="field grow"><span class="muted small">Name</span><input name="name" maxlength="30" value="${esc(pt.name)}" ${locked ? 'disabled' : ''}></label>
              <button class="btn btn-ghost btn-sm" type="submit" ${locked ? 'disabled' : ''}>Save</button>
            </form>
          </div>
        </div>
        <details class="pet-rules"><summary>How ${esc(pt.name)} grows <span class="tag-private">Teacher view</span></summary>
          <table class="table compact"><tbody>${rows.map(([what, n, c]) => `<tr><td>${what}</td><td class="r">+${n} each</td><td class="r muted">${fmt(c)}×</td></tr>`).join('')}</tbody></table>
          <p class="muted small">Snacks come from saved results, so a corrected score corrects them. A stage, once reached, is kept.</p></details>
        <h4 class="pet-shop-h">${A.coin(16)} Pet shop <span class="muted small">${fmt(sm.gold)} gold to spend</span></h4>
        <div class="pet-shop">${E.PET.SHOP.map((it) => {
          const owned = it.kind === 'accessory' && pi.accessories.includes(it.id);
          const can = !locked && !owned && sm.gold >= it.price;
          return `<button type="button" class="shop-item ${owned ? 'owned' : ''}" data-buy="${it.id}" ${can ? '' : 'disabled'} title="${esc(it.desc || it.name)}">
            <span class="shop-art">${A.pet({ species: pt.species, stage: Math.max(2, pi.stage), accessories: it.kind === 'accessory' ? [it.id] : [] }, { size: 44 })}</span>
            <strong>${esc(it.name)}</strong><span>${owned ? 'Owned' : `${A.coin(13)} ${it.price}`}</span></button>`;
        }).join('')}</div>
        ${bought.length ? `<p class="muted small pet-bought">Bought: ${bought.slice(-6).reverse().map((b) => `${esc(E.shopItem(b.itemId).name)} <button type="button" class="link-btn" data-refund="${esc(b.id)}" ${locked ? 'disabled' : ''}>undo</button>`).join(' · ')}</p>` : ''}
      </section>`;
    },

    detail(s) {
      const sm = summary(s.id);
      const owned = state.achievements[s.id] || {};
      const recent = ledgerFor(s.id).slice(-8).reverse();
      return `
      <div class="modal-backdrop" id="modal"><div class="modal" role="dialog" aria-modal="true" aria-labelledby="m-title">
        <a class="modal-close" href="#/heroes" aria-label="Close">✕</a>
        <div class="m-grid">
          <div class="m-hero stage-${sm.stage}">
            ${charOf(s, 260, { title: s.name })}
            <h2 id="m-title">${esc(s.name)}</h2>
            <div class="m-title">${A.levelShield(sm.level, 30)} <span>Level ${sm.level} · ${esc(sm.title)}</span></div>
            ${(() => { const au = A.auraTier(sm.appearanceLevel); return `<div class="m-aura" style="--aura:${A.ARCH[s.archetype].aura}">✨ <strong>${esc(au.name)}</strong>${au.next ? ` <span class="muted small">· next: ${esc(au.next.name)} at Level ${au.next.level}</span>` : ' <span class="muted small">· the brightest aura!</span>'}</div>`; })()}
            ${xpBar(sm, { big: true })}
            <div class="m-stats"><span>${xpTag(sm.xp)}</span><span>${goldTag(sm.gold)} gold</span></div>
            <label class="field"><span class="muted small">Character (teacher-assigned)</span>
              <select id="arch-select">${Object.entries(A.ARCH).map(([k, v]) => `<option value="${k}" ${k === s.archetype ? 'selected' : ''}>${v.name}</option>`).join('')}</select></label>
            <div class="row look-row">
              <label class="field"><span class="muted small">Gender</span>${lookSelect(s, 'id="look-select"')}</label>
              <label class="field grow"><span class="muted small">Hair</span>${hairSelect(s, 'id="hair-select"')}</label>
            </div>
          </div>
          <div class="m-body">
            ${this.petPanel(s, sm)}
            ${subjectBreakdown(s.id, sm.xp)}
            ${termBreakdown(s.id)}
            <h3>Evolution</h3>
            <div class="evo-track">${STAGE_LEVELS.map((lv, i) => {
              const unlocked = sm.appearanceLevel >= lv;
              return `<div class="evo-step ${unlocked ? 'on' : ''} ${sm.stage === i ? 'current' : ''}">${A.character(s, lv, { size: 80, locked: !unlocked })}<span>Lv ${lv}</span><strong>${esc(E.STAGES[i].name)}</strong><em class="evo-aura">${esc(A.auraTier(lv).name)}</em>${unlocked ? '' : '<em>🔒 locked</em>'}</div>`;
            }).join('')}</div>
            <h3>Level road &amp; cosmetic unlocks</h3>
            <ol class="road">${E.LEVELS.map((l) => {
              const u = E.UNLOCKS[l.level];
              const got = sm.appearanceLevel >= l.level;
              return `<li class="${got ? 'got' : ''} ${sm.level === l.level ? 'here' : ''}"><span class="road-n">${l.level}</span><span class="road-t"><strong>${esc(l.title)}</strong><span class="muted small">${fmt(l.xp)} XP${u ? ' · ' + esc(u.name) : ' · starter look'}</span></span></li>`;
            }).join('')}</ol>
            <h3>Badges <span class="muted small">${Object.keys(owned).length} / ${E.ACHIEVEMENTS.length}</span></h3>
            <div class="badge-grid">${E.ACHIEVEMENTS.map((x) => `<div class="badge-cell ${owned[x.id] ? '' : 'locked'}" title="${esc(x.desc)}">${A.badge(x, { size: 44, locked: !owned[x.id] })}<span>${esc(x.name)}</span><em>${owned[x.id] ? fmtDate(owned[x.id].at) : esc(x.desc)}</em></div>`).join('')}</div>
            <h3>Recent rewards <span class="tag-private">Teacher view</span></h3>
            <ul class="lines">${recent.map((e) => `<li><span class="kind kind-${e.kind}">${signed(e.xp)} XP</span> <strong>${esc(e.label)}</strong> <span class="muted">${esc(e.detail)} · ${fmtDate(e.at)}</span></li>`).join('')}</ul>
          </div>
        </div>
      </div></div>`;
    },

    mount(route) {
      $$('[data-filter]').forEach((b) => b.addEventListener('click', () => { this.filter = b.dataset.filter; render(); }));
      const modal = $('#modal');
      if (modal) {
        modal.addEventListener('click', (ev) => { if (ev.target === modal) location.hash = '#/heroes'; });
        const onKey = (ev) => { if (ev.key === 'Escape') location.hash = '#/heroes'; };
        document.addEventListener('keydown', onKey);
        cleanups.push(() => document.removeEventListener('keydown', onKey));
        const afterPet = (r, msg) => reloadFromHost().then(() => { render({ keepScroll: true }); toast(msg); });
        const pf = $('#pet-form');
        if (pf) pf.addEventListener('submit', (ev) => {
          ev.preventDefault();
          call('savePet', { requestId: newRequestId(), yearId: state.context.yearId, pupilId: route.arg, species: pf.elements.species.value, name: pf.elements.name.value.trim() })
            .then((r) => afterPet(r, 'Pet saved')).catch(() => {});
        });
        $$('[data-buy]').forEach((b) => b.addEventListener('click', () => {
          b.disabled = true;
          call('buyPetItem', { requestId: newRequestId(), yearId: state.context.yearId, pupilId: route.arg, itemId: b.dataset.buy })
            .then((r) => afterPet(r, r.petUps && r.petUps.length ? `🎉 The pet grew into a ${r.petUps[0].name}!` : 'Bought!'))
            .catch(() => { b.disabled = false; });
        }));
        $$('[data-refund]').forEach((b) => b.addEventListener('click', () => {
          b.disabled = true;
          call('refundPetItem', { requestId: newRequestId(), ledgerId: b.dataset.refund }).then((r) => afterPet(r, 'Purchase undone; gold returned')).catch(() => { b.disabled = false; });
        }));
        const savePupilLook = (patch) => call('savePupil', { requestId: newRequestId(), pupil: Object.assign({ id: route.arg }, patch) })
          .then(reloadFromHost).then(() => render({ keepScroll: true })).catch(() => {});
        $('#look-select').addEventListener('change', (ev) => savePupilLook({ look: ev.target.value, hairStyle: 0 }));
        $('#hair-select').addEventListener('change', (ev) => savePupilLook({ hairStyle: Number(ev.target.value) }));
        $('#arch-select').addEventListener('change', (ev) => {
          student(route.arg).archetype = ev.target.value;
          call('savePupil', { requestId: newRequestId(), pupil: { id: route.arg, archetype: ev.target.value } })
            .then(reloadFromHost).then(() => render()).catch(() => {});
        });
        $('.modal-close').focus();
      }
    },
  };

  // =============================================================================
  // Class Record: DepEd term grades (teacher-only; DO 015, s. 2026, Annex D)
  // =============================================================================
  const COMP = { ww: 'Written Work', pt: 'Performance Tasks', ex: 'Exams' };
  const grades = {
    html(route) {
      const subjects = state.context.subjects || [];
      const g = state.grading || { mode: 'transmuted', weights: {} };
      const head = pageHead('Class Record', 'Term grades per subject, computed the DepEd way. For you only: never shown on the classroom display.');
      if (g.mode === 'descriptive') {
        return `${head}<section class="card"><h3>${icon('scroll')} ${esc(state.context.gradeName)} uses descriptive grading</h3>
          <p>Under DepEd Order No. 015, s. 2026, Kindergarten and the early grades are graded <strong>descriptively</strong> (Advancing, Benchmarking, Connecting, Developing, Emerging) through the Progress Report, with no numeric grades. This school year that is Grade 1; Grade 2 follows next school year and Grade 3 the year after.</p>
          <p class="muted">Keep entering scores as usual: they still power XP, pets and the class quest, and are your evidence for the descriptors.</p></section>`;
      }
      if (!subjects.length) return `${head}<section class="card"><p>This class has no subjects yet.</p></section>`;
      const subj = subjects.find((x) => x.id === route.query.get('subject')) || subjects[0];
      const tq = route.query.get('term');
      const view = tq === 'final' ? 'final' : (Number(tq) >= 1 && Number(tq) <= 3 ? Number(tq) : state.currentTerm || 1);
      const w = g.weights[subj.id] || E.defaultWeights(subj.name);
      const inSubj = state.assessments.filter((a) => a.subjectId === subj.id && a.finalized && a.kind === 'score');
      const grade = (sid, term) => E.termGrade(state, sid, inSubj.filter((a) => a.term === term), w, g.mode);
      const link = (q) => `#/grades?subject=${encodeURIComponent(subj.id)}&term=${q}`;
      const pctCell = (v) => (v == null ? '<span class="muted">—</span>' : E.fmtPct(v / 100));
      const tgCell = (r) => (r ? `<strong class="${r.tg < 75 ? 'tg-low' : ''}">${r.tg}</strong>${r.partial ? ' <span class="tag tag-gold" title="Not all components are in yet">so far</span>' : ''}` : '<span class="muted">—</span>');
      const notes = (r) => {
        if (!r) return '<span class="muted">No saved results</span>';
        const m = r.missing.map((c) => ({ ww: 'no Written Work', pt: 'no Performance Task', ex: 'no exams', st1: 'no Summative Test 1', st2: 'no Summative Test 2', te: 'no Term Exam' })[c]);
        if (r.pending) m.push(`${r.pending} make-up pending`);
        return m.length ? `<span class="muted small">${m.join(' · ')}</span>` : '';
      };
      const counts = (term) => {
        const list = inSubj.filter((a) => a.term === term);
        const n = (c) => list.filter((a) => ((E.typeOf(a) || E.ASSESSMENT_TYPES[0]).component === c)).length;
        const has = (id) => list.some((a) => (E.typeOf(a) || {}).id === id);
        return `${n('ww')} Written Work · ${n('pt')} Performance Task${n('pt') === 1 ? '' : 's'} · ST1 ${has('st1') ? '✓' : '—'} · ST2 ${has('st2') ? '✓' : '—'} · Term Exam ${has('te') ? '✓' : '—'}`;
      };
      const table = view === 'final'
        ? `<table class="table grades-table"><thead><tr><th>Pupil</th>${terms().map((t) => `<th class="r">${esc(t.name)}</th>`).join('')}<th class="r">Final grade</th><th></th></tr></thead><tbody>
          ${state.students.map((st) => { const rs = [1, 2, 3].map((n) => grade(st.id, n)); const done = rs.every((r) => r && !r.partial);
            const fg = done ? Math.round(rs.reduce((a, r) => a + r.tg, 0) / 3) : null;
            return `<tr><td>${esc(st.name)}</td>${rs.map((r) => `<td class="r">${tgCell(r)}</td>`).join('')}<td class="r">${fg == null ? '<span class="muted">after Term 3</span>' : `<strong class="${fg < 75 ? 'tg-low' : ''}">${fg}</strong>`}</td>
              <td>${fg != null && fg < 75 ? '<span class="tag tag-gold">Below 75</span>' : ''}</td></tr>`; }).join('')}</tbody></table>
          <p class="muted small">Final grade = the average of the three term grades, rounded to a whole number (DO 015, s. 2026).</p>`
        : `<p class="muted small">${termName(view)}: ${counts(view)}</p>
          <table class="table grades-table"><thead><tr><th>Pupil</th><th class="r">${COMP.ww}<br><span class="muted small">${w.ww}%</span></th><th class="r">${COMP.pt}<br><span class="muted small">${w.pt}%</span></th>
            <th class="r">${COMP.ex}<br><span class="muted small">${w.ex}%</span></th><th class="r">Initial grade</th><th class="r">Term grade</th><th>Notes</th></tr></thead><tbody>
          ${state.students.map((st) => { const r = grade(st.id, view);
            return `<tr><td>${esc(st.name)}</td><td class="r">${pctCell(r && r.ps.ww)}</td><td class="r">${pctCell(r && r.ps.pt)}</td><td class="r">${pctCell(r && r.ps.ex)}</td>
              <td class="r">${r ? r.ig.toFixed(2) : '<span class="muted">—</span>'}</td><td class="r">${tgCell(r)}</td><td>${notes(r)}</td></tr>`; }).join('')}</tbody></table>`;
      return `${head}
      <section class="card">
        <div class="chips">${subjects.map((x) => `<a class="chip-btn ${x.id === subj.id ? 'on' : ''}" href="#/grades?subject=${encodeURIComponent(x.id)}&term=${view}">${esc(x.name)}</a>`).join('')}</div>
        <nav class="term-tabs" aria-label="Term">${terms().map((t) => `<a class="chip-btn ${view === t.n ? 'on' : ''}" href="${link(t.n)}">${esc(t.name)}${t.n === state.currentTerm ? ' <span>now</span>' : ''}</a>`).join('')}
          <a class="chip-btn ${view === 'final' ? 'on' : ''}" href="${link('final')}">Final grades</a></nav>
        ${table}
        <p class="muted small">${g.mode === 'transmuted'
          ? 'SY 2026–2027: initial grades are converted with DepEd\'s adjusted transmutation table (initial grade 70.00 = 75, the passing grade).'
          : 'From SY 2027–2028 the term grade is the initial grade itself (zero-based grading, no transmutation); 75 is passing.'}
          Exams = Summative Test 1 (30%) + Summative Test 2 (30%) + Term Exam (40%). Absent or excused results are left out; "so far" means not all components are in yet.</p>
      </section>
      <section class="card">
        <div class="card-head"><h3>${icon('shield')} Weights for ${esc(subj.name)}</h3><span class="muted small">${w.custom ? 'Set by you' : 'DepEd default (DO 015, s. 2026)'}</span></div>
        <form class="row weights-form" id="weights-form" ${yearLocked() ? 'inert' : ''}>
          ${['ww', 'pt', 'ex'].map((c) => `<label class="field"><span>${COMP[c]} %</span><input type="number" name="${c}" min="0" max="100" step="1" value="${w[c]}" required></label>`).join('')}
          <div class="field actions"><button class="btn btn-primary btn-sm" type="submit">Save weights</button>
          ${w.custom ? '<button class="btn btn-ghost btn-sm" type="button" id="weights-reset">Use the DepEd default</button>' : ''}</div>
        </form>
        <p class="muted small">DepEd defaults: English, Filipino, Mathematics, Science, AP and GMRC 20 / 50 / 30; EPP/TLE and MAPEH 20 / 60 / 20. Change them only if your school's memo says so; the three must add up to 100.</p>
      </section>`;
    },
    mount(route) {
      const f = $('#weights-form');
      if (!f) return;
      const subj = (state.context.subjects || []).find((x) => x.id === route.query.get('subject')) || state.context.subjects[0];
      const after = (msg) => reloadFromHost().then(() => { render({ keepScroll: true }); toast(msg); });
      f.addEventListener('submit', (ev) => {
        ev.preventDefault();
        call('saveSubjectWeights', { requestId: newRequestId(), subjectId: subj.id, weights: { ww: Number(f.elements.ww.value), pt: Number(f.elements.pt.value), ex: Number(f.elements.ex.value) } })
          .then(() => after('Weights saved')).catch(() => {});
      });
      const r = $('#weights-reset');
      if (r) r.addEventListener('click', () => call('saveSubjectWeights', { requestId: newRequestId(), subjectId: subj.id, reset: true }).then(() => after('DepEd default restored')).catch(() => {}));
    },
  };

  // =============================================================================
  // 5. Classroom Display Mode
  // =============================================================================
  // The projector window renders only `dd`, the display payload from getDisplayData: it never
  // receives results, scores or ledger details (and the main process refuses other requests from it).
  const display = {
    html() {
      if (!dd) {
        return `${pageHead('Classroom Display', 'The display opens in its own window, ready for the projector.')}
        <section class="card"><button class="btn btn-primary" type="button" id="open-display">${icon('screen')} Open the classroom display</button></section>`;
      }
      const opt = dd.display;
      const nm = (s) => displayName(s, opt.names);
      const pupil = (sid) => dd.pupils.find((p) => p.id === sid);
      const art = (s, size) => A.character(s, s.appearanceLevel, { size });
      const questPct = Math.min(100, Math.round((dd.questXp / dd.quest.goal) * 100));
      const celebrations = dd.celebrations.filter((c) => pupil(c.sid));
      const rising = dd.rising.filter((x) => pupil(x.sid));
      const excellence = dd.excellence.map(pupil).filter(Boolean);
      const leaders = dd.leaders.filter((x) => pupil(x.sid));
      const topXp = Math.max(1, leaders[0] ? leaders[0].xp : 1);

      return `
      <div class="display">
        <div class="d-stars" aria-hidden="true"></div>
        <header class="d-head">
          <div class="d-crest">${A.star(20, 20, 18, '#f5c542').replace('<polygon', '<svg viewBox="0 0 40 40" width="46" height="46"><polygon') + '</svg>'}</div>
          <div><h1>${esc(dd.className)}</h1><p>Our adventure in ${esc(dd.termName ? dd.termName + ' · ' : '')}${esc(dd.yearName)}</p></div>
          <div class="d-quest">
            <div class="d-quest-top"><span>${esc(dd.termName || 'Class')} Quest · <strong>${esc(dd.quest.name)}</strong></span><span>${questPct}%</span></div>
            <div class="d-quest-bar"><div style="width:${questPct}%"></div></div>
            <div class="d-quest-foot">Together: ${fmt(dd.questXp)} / ${fmt(dd.quest.goal)} XP · Reward: ${esc(dd.quest.reward)}</div>
          </div>
          ${dd.raid ? `<button type="button" class="d-boss-pill" id="d-boss-pill" title="Open the Term Boss battle">${A.boss(dd.raid.boss.id, { phase: dd.raid.phase, defeated: dd.raid.status === 'defeated', size: 64 })}
            <span><strong>${esc(dd.raid.boss.name)}</strong><span class="d-boss-bar"><span style="width:${Math.round((dd.raid.left / dd.raid.hp) * 100)}%"></span></span>
            <em>${dd.raid.status === 'defeated' ? 'Defeated!' : dd.raid.status === 'escaped' ? 'Escaped' : `${fmt(dd.raid.left)} / ${fmt(dd.raid.hp)} HP`}</em></span></button>` : ''}
        </header>

        <main class="d-grid ${opt.leaderboard ? '' : 'no-lb'}">
          <section class="d-panel d-spot">
            <h2>${icon('spark')} Level-Up Celebrations</h2>
            ${celebrations.length ? `<div class="spot-stage">${celebrations.map((c, i) => {
              const s = pupil(c.sid);
              return `<div class="spot-slide ${i === 0 ? 'on' : ''}">
                <div class="spot-art">${A.character(s, c.to, { size: 290 })}${s.pet ? `<span class="spot-pet">${A.pet(s.pet, { size: 110 })}</span>` : ''}</div>
                <div class="spot-text"><div class="spot-name">${esc(nm(s)) || 'A hero'}</div>
                <div class="spot-level">${A.levelShield(c.to, 54)} Level ${c.to}</div><div class="spot-title">${esc(c.title)}</div>
                ${c.unlock ? `<div class="spot-unlock">✦ New look: ${esc(c.unlock)}</div>` : ''}
                ${auraUp(c.from, c.to) ? `<div class="spot-unlock spot-aura">✨ Aura upgraded: ${esc(auraUp(c.from, c.to))}</div>` : ''}</div></div>`;
            }).join('')}</div><div class="spot-dots">${celebrations.map((_, i) => `<span class="${i === 0 ? 'on' : ''}"></span>`).join('')}</div>`
              : '<p class="d-empty">Level-ups will appear here.</p>'}
          </section>

          <section class="d-panel d-rise">
            <h2>${icon('up')} Rising Stars</h2>
            <p class="d-sub">Personal growth this fortnight</p>
            <ul class="d-list">${rising.map((x) => { const s = pupil(x.sid); return `<li>${art(s, 64)}<span class="d-nm">${esc(nm(s)) || '&nbsp;'}</span>${x.moments.map((m) => `<span class="d-tag ${m.startsWith('P') ? 'gold' : 'green'}">${m.startsWith('P') ? '★' : '↑'} ${esc(m)}</span>`).join('')}</li>`; }).join('') || '<li class="d-empty">Keep going — growth shows up here!</li>'}</ul>
          </section>

          <section class="d-panel d-badges">
            <h2>${icon('badge')} New Badges</h2>
            <div class="d-badge-wall">${dd.badgeWall.filter((b) => ACH[b.id]).map((b) => `<div class="d-badge">${A.badge(ACH[b.id], { size: 64 })}<strong>${esc(ACH[b.id].name)}</strong><span>${b.count} hero${b.count > 1 ? 'es' : ''}</span></div>`).join('') || '<p class="d-empty">Badges appear here.</p>'}</div>
          </section>

          <section class="d-panel d-excel">
            <h2>${icon('star')} Hall of Excellence</h2>
            <p class="d-sub">Outstanding work on recent quests</p>
            <div class="d-excel-row">${excellence.map((s) => `<div class="d-ex">${art(s, 84)}<span>${esc(nm(s))}</span></div>`).join('')}</div>
          </section>

          ${opt.leaderboard ? `<section class="d-panel d-lb">
            <h2>${icon('crown')} Quest Leaders</h2>
            <p class="d-sub">XP earned in the last 14 days — everyone's XP counts toward the Class Quest</p>
            <ol class="d-lb-list">${leaders.map((x, i) => { const s = pupil(x.sid); return `<li><span class="d-rank r${i + 1}">${i + 1}</span>${art(s, 56)}<span class="d-nm">${esc(nm(s)) || 'Hero'}</span><span class="d-lb-bar"><span style="width:${Math.round((x.xp / topXp) * 100)}%"></span></span><span class="d-lb-xp">${fmt(x.xp)} XP</span></li>`; }).join('')}</ol>
          </section>` : ''}
        </main>

        <footer class="d-party" aria-label="Our guild">
          ${dd.pupils.slice().sort((a, b) => a.name.localeCompare(b.name)).map((s) => `<div class="d-member">${art(s, 72)}${s.pet ? `<span class="d-mpet">${A.pet(s.pet, { size: 34 })}</span>` : ''}<span class="d-mlvl">Lv ${s.level}</span><span class="d-mname">${esc(nm(s))}</span></div>`).join('')}
        </footer>

        <div class="d-controls" role="toolbar" aria-label="Teacher display controls">
          <button type="button" id="dc-lb" aria-pressed="${opt.leaderboard}">${icon('crown')} Leaderboard: ${opt.leaderboard ? 'On' : 'Off'}</button>
          <button type="button" id="dc-names">${icon('eye')} Names: ${({ full: 'Full', short: 'First + initial', none: 'Hidden' })[opt.names]}</button>
          <button type="button" id="dc-cele">${icon('spark')} Celebrate</button>
          ${dd.raid ? `<button type="button" id="dc-raid">⚔ Boss battle</button><button type="button" id="dc-dmg" aria-pressed="${opt.raidNumbers !== false}">Damage: ${opt.raidNumbers !== false ? 'Shown' : 'Hidden'}</button>` : ''}
          <button type="button" id="dc-fs">${icon('screen')} Full screen</button>
          <a href="#/dashboard" class="dc-exit">✕ Exit</a>
        </div>
        <div id="celebrate"></div>
        <div id="raid-box"></div>
      </div>`;
    },

    mount() {
      if (!dd) {
        const b = $('#open-display');
        if (b) b.addEventListener('click', () => host.openDisplay());
        return;
      }
      const opt = dd.display;
      const saveDisplay = () => call('saveDisplaySettings', { display: { leaderboard: opt.leaderboard, names: opt.names, raidNumbers: opt.raidNumbers !== false } }).catch(() => {});
      if ($('#dc-raid')) $('#dc-raid').addEventListener('click', () => this.raid(null));
      if ($('#d-boss-pill')) $('#d-boss-pill').addEventListener('click', () => this.raid(null));
      if ($('#dc-dmg')) $('#dc-dmg').addEventListener('click', () => { opt.raidNumbers = opt.raidNumbers === false; saveDisplay(); render(); });
      $('#dc-lb').addEventListener('click', () => { opt.leaderboard = !opt.leaderboard; saveDisplay(); render(); });
      $('#dc-names').addEventListener('click', () => { opt.names = { full: 'short', short: 'none', none: 'full' }[opt.names]; saveDisplay(); render(); });
      $('#dc-fs').addEventListener('click', () => {
        if (document.fullscreenElement) document.exitFullscreen();
        else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => toast(IS_MAC ? 'Full screen not available here — try Control-Command-F' : 'Full screen not available here — try F11'));
      });
      $('#dc-cele').addEventListener('click', () => this.celebrate(true));
      if (IS_DISPLAY_WINDOW) $('.dc-exit').addEventListener('click', (ev) => { ev.preventDefault(); window.close(); });

      // Rotate the spotlight gently (no flashing; paused with reduced motion).
      const slides = $$('.spot-slide'), dots = $$('.spot-dots span');
      if (slides.length > 1 && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        let i = 0;
        const t = setInterval(() => {
          slides[i].classList.remove('on'); dots[i].classList.remove('on');
          i = (i + 1) % slides.length;
          slides[i].classList.add('on'); dots[i].classList.add('on');
        }, 6000);
        cleanups.push(() => clearInterval(t));
      }

      const last = dd.lastBatch;
      const celebrateNext = () => {
        if (last && !dd.celebratedLast && (last.levelUps.length || last.achievements.length || (last.petUps || []).length)) {
          dd.celebratedLast = true;
          call('saveDisplaySettings', { celebratedReportId: last.id }).catch(() => {});
          setTimeout(() => this.celebrate(false), 400);
        }
      };
      const newest = dd.raid && dd.raid.battles[dd.raid.battles.length - 1];
      if (newest && !(dd.raidSeen || {})[newest.id]) {
        dd.raidSeen = Object.assign({}, dd.raidSeen, { [newest.id]: true });
        call('saveDisplaySettings', { raidSeenId: newest.id }).catch(() => {});
        setTimeout(() => this.raid(newest.id, celebrateNext), 400);
      } else celebrateNext();
    },

    /**
     * Term Boss battle on the projector, MMORPG-style. Every hero steps up and uses a move of their
     * character type (normal, critical at 95%+, or a Power Surge super move), with its name called
     * out; skills show on the field (Rally sparkles, Mark reticle, Guard shield); a combo counter
     * climbs; the boss flashes on every hit and its HP bar drains with a trail; then the boss strikes
     * back with its own attack, or falls. Weaker hits look just as heroic.
     * battleId: which battle (null = the latest, or the boss's entrance). onDone runs after closing.
     */
    raid(battleId, onDone) {
      const box = $('#raid-box');
      const r = dd && dd.raid;
      if (!box || !r) return;
      const opt = dd.display;
      const showNums = opt.raidNumbers !== false;
      const nm = (sid) => { const p = dd.pupils.find((x) => x.id === sid); return (p && displayName(p, opt.names)) || 'Hero'; };
      const pupil = (sid) => dd.pupils.find((x) => x.id === sid);
      const PH = E.RAID.PHASES;
      const phaseAt = (left) => (left > (r.hp * 2) / 3 ? 0 : left > r.hp / 3 ? 1 : 2);
      // [move name, how it travels, effect art]
      const MOVES = {
        knight: { normal: [['Sword Slash', 'melee', 'knight']], crit: [['Shield Bash', 'melee', 'bash']], surge: [['Guardian Strike', 'melee', 'knight']] },
        mage: { normal: [['Fireball', 'proj', 'mage'], ['Ice Shard', 'proj', 'ice']], crit: [['Meteor', 'meteor', 'meteor']], surge: [['Arcane Storm', 'multi', 'mage']] },
        ranger: { normal: [['Arrow Shot', 'proj', 'ranger']], crit: [['Triple Shot', 'multi', 'ranger']], surge: [['Rain of Arrows', 'rain', 'ranger']] },
        healer: { normal: [['Light Beam', 'beam', 'healer']], crit: [['Holy Beam', 'beam', 'nova']], surge: [['Holy Nova', 'nova', 'nova']] },
        brawler: { normal: [['Power Punch', 'melee', 'brawler']], crit: [['Uppercut', 'melee', 'uppercut']], surge: [['Earthquake', 'quake', 'brawler']] },
        inventor: { normal: [['Gear Toss', 'proj', 'inventor']], crit: [['Rocket', 'proj', 'rocket']], surge: [['Mega Laser', 'laser', 'inventor']] },
      };
      let bi = battleId ? r.battles.findIndex((b) => b.id === battleId) : r.battles.length - 1;
      let run = 0; // bumps on navigation/close so a running replay stops
      const wait = (ms, id) => new Promise((res) => setTimeout(() => res(id === run), ms));
      const close = () => { run++; box.innerHTML = ''; document.removeEventListener('keydown', onKey); if (onDone) { const f = onDone; onDone = null; f(); } };
      const onKey = (ev) => { if (ev.key === 'Escape') close(); };
      document.addEventListener('keydown', onKey);
      cleanups.push(() => { run++; document.removeEventListener('keydown', onKey); });
      const hpBar = (left) => { const w = Math.max(0, Math.round((left / r.hp) * 100)); return `<div class="r-hp"><div class="r-hp-trail" style="width:${w}%"></div><div class="r-hp-fill" style="width:${w}%"></div><span>${fmt(Math.max(0, left))} / ${fmt(r.hp)} HP</span></div>`; };
      const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

      const show = async () => {
        const id = ++run;
        const b = r.battles[bi];
        const head = `<div class="r-head"><div><span class="r-kicker">${esc(r.termName)} Boss</span><h2>${esc(r.boss.name)}</h2>
          <span class="r-phase">${b ? `Battle ${bi + 1} of ${r.battles.length}: ${esc(b.type)} · ${esc(b.subject)}` : 'A new boss appears!'}</span></div>
          <div class="r-nav">${bi > 0 ? '<button type="button" data-r="prev">‹ Previous battle</button>' : ''}${bi < r.battles.length - 1 ? '<button type="button" data-r="next">Next battle ›</button>' : ''}<button type="button" data-r="close">Close ✕</button></div></div>`;
        if (!b) {
          box.innerHTML = `<div class="raid">${head}<div class="r-intro">${A.boss(r.boss.id, { size: 380 })}
            <p class="r-big">The ${esc(r.boss.name)} has arrived!</p>
            <p>Every graded assessment is a battle, and <strong>Performance Tasks</strong> and <strong>exams</strong> hit hardest. Everyone's effort counts: when most of the class passes, the boss's shield breaks. Average about <strong>85%</strong> this term to defeat it!</p>${hpBar(r.hp)}</div></div>`;
          bind(); return;
        }
        const fighters = b.hits.map((h) => h.sid);
        const n = fighters.length + b.resting.length;
        const size = n <= 10 ? 116 : n <= 20 ? 86 : n <= 30 ? 68 : 56;
        const heroSlot = (sid, cls) => { const p = pupil(sid); return p ? `<div class="r-hero ${cls || ''}" data-sid="${esc(sid)}">${A.character(p, p.appearanceLevel, { size })}<span>${esc(nm(sid))}</span></div>` : ''; };
        box.innerHTML = `<div class="raid">${head}
          <div class="r-arena ${b.resting.length ? 'has-camp' : ''}" id="r-arena">
            <div class="r-party" style="--cols:${Math.ceil(Math.sqrt(Math.max(1, fighters.length) * 1.4))}">${fighters.map((sid) => heroSlot(sid)).join('')}</div>
            <div class="r-bossbox">${hpBar(b.hpBefore)}<div class="r-combo" id="r-combo"></div>
              <div class="r-boss shield-up" id="r-boss">${A.boss(r.boss.id, { phase: phaseAt(b.hpBefore), size: 380 })}<div class="r-shield"></div><div class="r-mark" hidden>◎</div></div></div>
            ${b.resting.length ? `<div class="r-camp"><span>⛺ Resting at camp</span>${b.resting.map((sid) => heroSlot(sid, 'resting')).join('')}</div>` : ''}
            <div class="r-fx" id="r-fx"></div>
          </div>
          <div class="r-banner" id="r-banner">Battle start!</div>
          <div class="r-ticker" id="r-log"></div></div>`;
        bind();
        const arena = $('#r-arena', box), fx = $('#r-fx', box), banner = $('#r-banner', box), log = $('#r-log', box), comboEl = $('#r-combo', box);
        const bossEl = () => $('#r-boss', box);
        const center = (el) => { const a = arena.getBoundingClientRect(), e = el.getBoundingClientRect(); return { x: e.left - a.left + e.width / 2, y: e.top - a.top + e.height / 2 }; };
        const spawn = (html, x, y, cls) => { const el = document.createElement('div'); el.className = 'r-fxel ' + (cls || ''); el.innerHTML = html; el.style.left = x + 'px'; el.style.top = y + 'px'; fx.appendChild(el); return el; };
        const gone = (el, ms) => setTimeout(() => el.remove(), ms);
        const say = (text, cls) => { banner.className = 'r-banner ' + (cls || ''); banner.textContent = text; };
        const setHp = (left) => {
          const w = Math.max(0, Math.round((left / r.hp) * 100)) + '%';
          const bar = $('.r-hp', box);
          bar.querySelector('.r-hp-fill').style.width = w;
          bar.querySelector('.r-hp-trail').style.width = w; // the trail follows after a delay (CSS)
          bar.querySelector('span').textContent = left <= 0 ? 'DEFEATED!' : `${fmt(left)} / ${fmt(r.hp)} HP`;
        };
        const speed = reduced ? 0.3 : Math.max(0.5, Math.min(1, 16 / Math.max(1, b.hits.length)));
        const fly = (art, from, to, ms, cls, rot) => {
          const el = spawn(`<div style="transform:rotate(${rot || 0}deg)">${art}</div>`, from.x, from.y, 'r-proj ' + (cls || ''));
          return el.animate([{ transform: 'translate(-50%,-50%) scale(.6)' }, { transform: `translate(calc(-50% + ${to.x - from.x}px), calc(-50% + ${to.y - from.y}px)) scale(1)` }],
            { duration: ms, easing: 'ease-in', fill: 'forwards' }).finished.then(() => el.remove());
        };
        const beam = (from, to, color, thick, hold) => {
          const len = Math.hypot(to.x - from.x, to.y - from.y), ang = Math.atan2(to.y - from.y, to.x - from.x) * 180 / Math.PI;
          const el = spawn('', from.x, from.y, 'r-beam');
          Object.assign(el.style, { width: len + 'px', height: thick + 'px', background: color, transform: `translate(0,-50%) rotate(${ang}deg)` });
          el.animate([{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0 0 0)' }], { duration: 180, fill: 'forwards' });
          return new Promise((res) => setTimeout(() => { el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 250, fill: 'forwards' }); gone(el, 260); res(); }, 180 + hold));
        };
        let combo = 0, guardSeen = false;
        if (!(await wait(700, id))) return;

        // Shield: breaks when most of the class passed; otherwise it holds, but every hit still counts.
        if (b.shieldBreak) {
          say('🛡 Most of the class passed: the SHIELD BREAKS! Everyone hits ×1.25', 'good');
          const bc = center(bossEl());
          for (let i = 0; i < 12; i++) {
            const shard = spawn('<i></i>', bc.x, bc.y, 'r-shard');
            const ang = (i / 12) * Math.PI * 2;
            shard.animate([{ transform: 'translate(-50%,-50%)', opacity: 1 }, { transform: `translate(${Math.cos(ang) * 240 - 50}%, ${Math.sin(ang) * 240 - 50}%) rotate(${i * 50}deg)`, opacity: 0 }], { duration: 900, easing: 'ease-out', fill: 'forwards' });
            gone(shard, 950);
          }
          bossEl().classList.replace('shield-up', 'shield-broken');
        } else say('The shield holds… but every hit still counts!');
        if (!(await wait(1300, id))) return;

        let left = b.hpBefore, curPhase = phaseAt(b.hpBefore), moveNo = 0;
        for (const h of b.hits) {
          const p = pupil(h.sid);
          const heroEl = box.querySelector(`.r-hero[data-sid="${CSS.escape(h.sid)}"]`);
          if (!heroEl) continue;
          const arch = MOVES[p && p.archetype] ? p.archetype : 'knight';
          const tier = h.surge ? 'surge' : h.crit ? 'crit' : 'normal';
          const opts = MOVES[arch][tier];
          const [moveName, kind, art] = opts[moveNo++ % opts.length];
          const big = h.surge;
          if (big) { say(`⚡ POWER SURGE! ${nm(h.sid)} beat their last result!`, 'surge'); heroEl.classList.add('surging'); if (!(await wait(650, id))) return; }
          else say(`${nm(h.sid)} uses ${moveName}!`, h.crit ? 'crit' : '');
          heroEl.classList.add('attacking');
          const from = center(heroEl), to = center(bossEl());
          const callout = spawn(`<b>${esc(moveName)}${big ? '!!' : '!'}</b>`, from.x, Math.max(48, from.y - size * 0.75), 'r-callout' + (big ? ' big' : h.crit ? ' crit' : ''));
          gone(callout, 1300);
          h.skills.forEach((k, i) => { const tag = spawn(`<b>${esc(k)}</b>`, from.x + 70, Math.max(18 + i * 26, from.y - size * 0.4 + i * 24), 'r-skilltag'); gone(tag, 1500); });
          const t = (ms) => ms * speed + 60;

          // The move itself.
          if (kind === 'melee') {
            await heroEl.animate([{ transform: 'translate(0,0)' }, { transform: `translate(${to.x - from.x - 130}px, ${to.y - from.y}px) scale(${big ? 1.4 : 1.25})` }], { duration: t(big ? 420 : 280), easing: 'ease-in', fill: 'forwards' }).finished;
            const sl = spawn(A.attackFx(art, big || h.crit), to.x - 40, to.y, art === 'uppercut' ? 'r-uppercut' : 'r-slash'); gone(sl, 500);
          } else if (kind === 'proj') {
            await fly(A.attackFx(art, big), from, to, t(art === 'rocket' ? 520 : 420), art);
          } else if (kind === 'multi') {
            const k = big ? 5 : 3;
            const shots = [];
            for (let i = 0; i < k; i++) { shots.push(fly(A.attackFx(art, false), { x: from.x, y: from.y + (i - (k - 1) / 2) * 26 }, { x: to.x + (i - (k - 1) / 2) * 24, y: to.y + (i - (k - 1) / 2) * 20 }, t(380), art)); await wait(110 * speed, id); }
            await Promise.all(shots);
          } else if (kind === 'rain') {
            const drops = [];
            for (let i = 0; i < 9; i++) { const x = to.x + (i - 4) * 34; drops.push(fly(A.attackFx(art, false), { x, y: -30 }, { x: x + 10, y: to.y + ((i % 3) - 1) * 30 }, t(460), art, 90)); await wait(70 * speed, id); }
            await Promise.all(drops);
          } else if (kind === 'meteor') {
            await fly(A.attackFx(art, true), { x: to.x - 320, y: -60 }, to, t(620), 'meteor');
          } else if (kind === 'beam') {
            await beam(from, to, art === 'nova' ? 'linear-gradient(90deg,#fff,#ffd166,#ff8fd0)' : 'linear-gradient(90deg,#fff3a8,#ff8fd0)', h.crit ? 26 : 16, t(260));
          } else if (kind === 'nova') {
            const ring = spawn(A.attackFx('nova', true), from.x, from.y, 'r-nova'); gone(ring, 700);
            await beam(from, to, 'linear-gradient(90deg,#fff,#fff3a8,#ff8fd0)', 34, t(420));
          } else if (kind === 'laser') {
            arena.classList.add('r-shake');
            await beam(from, to, 'linear-gradient(90deg,#7ff3ff,#fff,#3fe0d0)', 40, t(700));
            arena.classList.remove('r-shake');
          } else if (kind === 'quake') {
            await heroEl.animate([{ transform: 'translateY(0)' }, { transform: 'translateY(-60px) scale(1.3)' }, { transform: 'translateY(0) scale(1.3)' }], { duration: t(520), easing: 'ease-in', fill: 'forwards' }).finished;
            arena.classList.add('r-quake'); setTimeout(() => arena.classList.remove('r-quake'), 700);
            const crack = spawn('<svg viewBox="0 0 300 40" width="420" height="56"><path d="M0 20 L40 14 L70 26 L110 10 L150 28 L190 12 L230 26 L270 14 L300 20" stroke="#ffd166" stroke-width="5" fill="none"/></svg>', to.x, to.y + 150, 'r-crack'); gone(crack, 1200);
          }

          // Impact: burst, white flash, shake, damage number, HP drains with a trail.
          const boom = spawn(A.impactFx(big || h.crit), to.x, to.y, 'r-impact'); gone(boom, 520);
          const bel = bossEl(); bel.classList.remove('hit', 'flash'); void bel.offsetWidth; bel.classList.add('hit', 'flash'); setTimeout(() => bel.classList.remove('flash'), 140);
          const num = spawn(`${showNums ? `−${fmt(h.damage)}` : 'HIT!'}${h.crit ? '<small>CRITICAL!</small>' : ''}${big ? '<small>POWER SURGE!</small>' : ''}`, to.x + (Math.random() * 140 - 70), to.y - 70, 'r-num' + (big ? ' surge' : h.crit ? ' crit' : ''));
          gone(num, 1300);
          combo++;
          comboEl.innerHTML = combo >= 2 ? `Combo <b>×${combo}</b>` : '';
          comboEl.classList.remove('bump'); void comboEl.offsetWidth; comboEl.classList.add('bump');
          left -= h.damage;
          setHp(Math.max(b.hpAfter, left));

          // Skills on the field.
          if (h.skills.includes('Rally')) {
            b.hits.filter((x) => x.skills.includes('Rallied')).forEach((x) => {
              const el = box.querySelector(`.r-hero[data-sid="${CSS.escape(x.sid)}"]`);
              if (el) { const c = center(el); const sp = spawn('✚ ✦ ✚', c.x, c.y - 10, 'r-heal'); gone(sp, 1200); }
            });
            say(`💚 ${nm(h.sid)}'s Rally lifts classmates!`, 'good');
          }
          if (h.skills.includes('Mark')) { const m = bel.querySelector('.r-mark'); if (m && m.hidden) { m.hidden = false; m.classList.add('marking'); } }
          if (h.skills.includes('Guard') && !guardSeen) {
            guardSeen = true;
            const pc = center($('.r-party', box));
            const sh = spawn('<div class="r-bubble"></div>', pc.x, pc.y, 'r-guard'); gone(sh, 1100);
            say(`🛡 ${nm(h.sid)} raises a Guard for the whole party!`, 'good');
          }
          const ph = phaseAt(Math.max(b.hpAfter, left));
          if (ph !== curPhase && !(b.finalBlow && left <= 0)) {
            curPhase = ph;
            bel.querySelector('svg').outerHTML = A.boss(r.boss.id, { phase: ph, size: 380 });
            say(`The ${r.boss.name} is ${PH[ph].toLowerCase()}!`, 'crit');
          }
          const li = document.createElement('span');
          li.className = 'r-tick' + (big ? ' surge' : h.crit ? ' crit' : '');
          li.textContent = `${nm(h.sid)}: ${moveName} ${showNums ? '−' + fmt(h.damage) : ''}${h.skills.length ? ' · ' + h.skills.join(', ') : ''}`;
          log.prepend(li);
          if (kind === 'melee' || kind === 'quake') heroEl.animate([{ transform: kind === 'melee' ? `translate(${to.x - from.x - 130}px, ${to.y - from.y}px) scale(1.25)` : 'scale(1.3)' }, { transform: 'translate(0,0)' }], { duration: 260, easing: 'ease-out', fill: 'forwards' });
          if (b.finalBlow && left <= 0) {
            const fb = spawn(`<b>FINAL BLOW!</b>`, from.x, Math.max(48, from.y - size * 0.75 - 40), 'r-callout big'); gone(fb, 1800);
            say(`💥 FINAL BLOW by ${nm(h.sid)}!`, 'surge');
            if (!(await wait(1300, id))) return;
            heroEl.classList.remove('attacking', 'surging');
            box.querySelectorAll('.r-party .r-hero').forEach((el, i) => el.animate([{ transform: 'translateY(0)' }, { transform: 'translateY(-28px)' }, { transform: 'translateY(0)' }], { duration: 520, delay: i * 40, iterations: 3 }));
            break;
          }
          if (!(await wait((big ? 1200 : h.crit ? 600 : 300) * speed, id))) return;
          heroEl.classList.remove('attacking', 'surging');
        }

        // The end of the battle: the boss strikes back, or falls.
        if (b.finalBlow) {
          say(`🏆 VICTORY! The ${r.boss.name} is defeated!`, 'surge');
          const bel = bossEl(); bel.classList.add('falling');
          await wait(900, id);
          bel.innerHTML = A.boss(r.boss.id, { defeated: true, size: 380 });
          const bc = center(bel);
          for (let i = 0; i < 26; i++) {
            const loot = spawn(i % 6 === 0 ? A.trophy(r.boss.id, 34) : A.star(12, 12, 11, ['#ffd166', '#ff8fd0', '#7ff3ff', '#5fe08a'][i % 4]).replace('<polygon', '<svg viewBox="0 0 24 24" width="22" height="22"><polygon') + '</svg>', bc.x + (Math.random() * 520 - 260), -20, 'r-loot');
            loot.animate([{ transform: 'translateY(0)', opacity: 1 }, { transform: `translateY(${arena.clientHeight}px) rotate(${Math.random() * 360}deg)`, opacity: 0.2 }], { duration: 1800 + Math.random() * 1200, delay: Math.random() * 600, easing: 'ease-in', fill: 'forwards' });
          }
          log.insertAdjacentHTML('afterbegin', `<span class="r-tick surge">Every pet earns the ${esc(r.boss.name)} trophy and ${E.RAID.LOOT.defeat + 2 * E.RAID.LOOT.phase} snacks!</span>`);
        } else {
          say(`${showNums ? `Together: −${fmt(b.total)} damage!` : 'What a team attack!'} The ${r.boss.name} strikes back…`);
          comboEl.innerHTML = combo >= 2 ? `Combo <b>×${combo}</b> finished!` : '';
          await wait(800, id);
          const bel = bossEl(), party = $('.r-party', box);
          await bel.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-60px) scale(1.06)' }], { duration: 300, easing: 'ease-in' }).finished;
          const pc = center(party);
          await fly(A.bossAttackFx(r.boss.id), center(bel), pc, 520, 'boss-attack');
          bel.animate([{ transform: 'translateX(-60px) scale(1.06)' }, { transform: 'translateX(0)' }], { duration: 300 });
          if (guardSeen) {
            const sh = spawn('<div class="r-bubble"></div>', pc.x, pc.y, 'r-guard'); gone(sh, 1000);
            say(`🛡 Blocked by the Knights' Guard! ${b.hpAfter > 0 ? `${fmt(b.hpAfter)} HP left.` : ''}`, 'good');
          } else {
            party.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-12px)' }, { transform: 'translateX(12px)' }, { transform: 'translateX(0)' }], { duration: 420 });
            const splat = spawn(A.bossAttackFx(r.boss.id), pc.x, pc.y, 'r-splat'); gone(splat, 700);
          }
          await wait(1100, id);
          say(`${b.hpAfter > 0 ? `${fmt(b.hpAfter)} HP left: the ${r.boss.name} is ${PH[phaseAt(b.hpAfter)].toLowerCase()}. ` : ''}Keep it up for the next battle!${b.resting.length ? ' Resting heroes can still strike with a make-up.' : ''}`);
        }
      };
      function bind() {
        box.querySelectorAll('[data-r]').forEach((el) => el.addEventListener('click', () => {
          const k = el.dataset.r;
          if (k === 'close') close(); else { bi += k === 'next' ? 1 : -1; show(); }
        }));
      }
      show();
    },

    /** Brief, skippable celebration overlay for the latest save. */
    celebrate(manual) {
      const box = $('#celebrate');
      if (!box || !dd) return;
      // Auto-play covers the latest save; the button replays the latest save that had level-ups.
      const last = manual ? (dd.lastLevelUpBatch || dd.lastBatch) : dd.lastBatch;
      if (!last) { if (manual) toast('No recent level-ups to celebrate'); return; }
      const nm = (s) => displayName(s, dd.display.names);
      const pupil = (sid) => dd.pupils.find((p) => p.id === sid);
      const cards = last.levelUps.filter((l) => pupil(l.sid)).map((l) => {
        const s = pupil(l.sid);
        const u = last.unlocks.filter((x) => x.sid === l.sid).pop();
        return `<div class="cele-card"><div class="cele-burst" aria-hidden="true"></div>${A.character(s, l.to, { size: 300 })}
          <div class="cele-kicker">Level up!</div><div class="cele-name">${esc(nm(s)) || 'A hero'}</div>
          <div class="cele-sub">reached Level ${l.to} · ${esc(l.title)}</div>${u ? `<div class="cele-unlock">✦ New look: ${esc(u.item.name)}</div>` : ''}
          ${auraUp(l.from, l.to) ? `<div class="cele-unlock cele-aura">✨ Aura upgraded: ${esc(auraUp(l.from, l.to))}</div>` : ''}</div>`;
      });
      for (const x of (last.petUps || [])) {
        const s = pupil(x.sid);
        if (!s || !s.pet) continue;
        cards.push(`<div class="cele-card"><div class="cele-burst" aria-hidden="true"></div>${A.pet(Object.assign({}, s.pet, { stage: x.to }), { size: 260 })}
          <div class="cele-kicker">Pet evolved!</div><div class="cele-name">${esc(s.pet.name)}</div>
          <div class="cele-sub">${esc(nm(s)) ? esc(nm(s)) + "'s pet" : 'A pet'} grew into a ${esc(x.name)}</div></div>`);
      }
      const shownBadges = last.achievements.filter((x) => x.id !== 'century' && x.id !== 'first_steps' && ACH[x.id]);
      if (shownBadges.length) {
        const ids = Array.from(new Set(shownBadges.map((x) => x.id)));
        cards.push(`<div class="cele-card"><div class="cele-burst" aria-hidden="true"></div><div class="cele-badges">${ids.map((id) => A.badge(ACH[id], { size: 110 })).join('')}</div>
          <div class="cele-kicker">New badges!</div><div class="cele-name">${shownBadges.length} badge${shownBadges.length > 1 ? 's' : ''} earned</div><div class="cele-sub">${ids.map((id) => esc(ACH[id].name)).join(' · ')}</div></div>`);
      }
      if (!cards.length) { if (manual) toast('No recent level-ups to celebrate'); return; }
      let i = 0, timer;
      const close = () => { clearTimeout(timer); box.innerHTML = ''; document.removeEventListener('keydown', onKey); };
      const show = () => {
        if (i >= cards.length) return close();
        box.innerHTML = `<div class="cele" role="dialog" aria-label="Celebration">${cards[i]}<div class="cele-foot">${i + 1} / ${cards.length} · click or press any key to continue · <button type="button" class="cele-skip">Skip all</button></div></div>`;
        $('.cele-skip', box).addEventListener('click', (ev) => { ev.stopPropagation(); close(); });
        $('.cele', box).addEventListener('click', () => { i++; clearTimeout(timer); show(); });
        timer = setTimeout(() => { i++; show(); }, 4500);
      };
      const onKey = (ev) => { if (ev.key === 'Escape') close(); else { i++; clearTimeout(timer); show(); } };
      document.addEventListener('keydown', onKey);
      cleanups.push(close);
      show();
    },
  };

  // ---- Icons (UI glyphs) ----------------------------------------------------------
  function icon(name) {
    const p = {
      quill: 'M20 3c-6 1-11 6-13 13l-2 5 5-2c7-2 12-7 13-13l-3-3zM7 16l4-4',
      screen: 'M3 4h18v12H3zM8 20h8M12 16v4',
      users: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21v-1a7 7 0 0 1 14 0v1M17 11a3 3 0 1 0 0-6M22 21v-1a5 5 0 0 0-4-5',
      shield: 'M12 2l8 3v6c0 5-3.5 9-8 11-4.5-2-8-6-8-11V5z',
      gem: 'M12 2l9 7-9 13L3 9z',
      badge: 'M12 2l8 4.5v9L12 22l-8-6.5v-9z',
      spark: 'M12 2l2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5z',
      scroll: 'M6 3h12v15a3 3 0 0 1-3 3H6a3 3 0 0 1 0-6h9M9 7h6M9 11h6',
      star: 'M12 2l3 7h7l-5.5 4.5 2 7.5L12 17l-6.5 4 2-7.5L2 9h7z',
      up: 'M4 18l6-6 4 4 7-8M15 8h6v6',
      eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
      crown: 'M3 18h18M4 16L3 7l5 4 4-7 4 7 5-4-1 9z',
      home: 'M3 11l9-8 9 8v10h-6v-6H9v6H3z',
    }[name] || '';
    return `<svg class="ui-ic" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${p}"/></svg>`;
  }

  // =============================================================================
  // Data & Backup (desktop app)
  // =============================================================================
  let backupInfo = null;
  async function refreshBackupInfo() {
    if (!host || !host.backupStatus || !startup || startup.state !== 'ready') return;
    backupInfo = await host.backupStatus();
    paintBackupStatus();
  }
  function daysSince(iso) { return iso ? Math.floor((Date.now() - Date.parse(iso)) / 864e5) : null; }
  function ago(iso) {
    const d = daysSince(iso);
    return d == null ? 'never' : d === 0 ? 'today' : d === 1 ? 'yesterday' : d + ' days ago';
  }
  /** Backup warnings. Automatic backups live on this computer; only an external copy survives losing it. */
  function backupWarnings() {
    const b = backupInfo;
    if (!b) return [];
    const w = [];
    if (b.automatic.failures > 0) {
      w.push({ level: b.automatic.failures >= 2 ? 'bad' : 'warn',
        text: `The automatic backup failed${b.automatic.failures > 1 ? ' ' + b.automatic.failures + ' times in a row' : ''}: ${b.automatic.lastError || 'unknown error'}.` });
    }
    if (b.newestActivity && (!b.automatic.lastAt || daysSince(b.automatic.lastAt) >= 2)) w.push({ level: 'warn', text: 'There is no recent automatic backup on this computer.' });
    if (!b.external) w.push({ level: 'warn', text: 'There is no external backup yet. Automatic backups are on this computer only and do not protect against losing or breaking it.' });
    else if (b.newestActivity && b.newestActivity > b.external.at && daysSince(b.external.at) >= 7) w.push({ level: 'warn', text: `Your last external backup is from ${ago(b.external.at)} and there are newer changes.` });
    return w;
  }
  function backupDue() { return backupWarnings().length > 0; }
  function lastBackupText() { return backupInfo && backupInfo.external ? ago(backupInfo.external.at) : 'never'; }
  /** Red banner on every screen after two failed automatic backups in a row (§9). */
  // ---- Automatic updates: "ready to install", "postponed", and the first start after an update ----
  let updateInfo = null; // { state, version, justUpdated }
  async function refreshUpdateInfo() {
    if (!host || !host.updateStatus || IS_DISPLAY_WINDOW) return;
    try { updateInfo = await host.updateStatus(); } catch (e) { updateInfo = null; }
    paintGlobalBanner();
  }
  function updateBanner() {
    if (!updateInfo || IS_DISPLAY_WINDOW || !startup || startup.state !== 'ready') return '';
    const j = updateInfo.justUpdated, st = updateInfo.state || {};
    if (j) {
      return j.ok
        ? `<div class="notice good banner">${icon('spark')}<div><strong>Classroom Quest is updated to ${esc(j.to)}.</strong> Your classes were checked after the update: everything is in place. <button type="button" class="link-btn" id="upd-dismiss">OK</button></div></div>`
        : `<div class="notice bad banner">${icon('shield')}<div><strong>Updated to ${esc(j.to)}, but the data check found problems:</strong> ${j.issues.map(esc).join('; ')}.
          A backup from just before the update is in Data &amp; Backup. <a class="btn btn-sm btn-ghost" href="#/data">Data &amp; Backup</a></div></div>`;
    }
    if (st.status === 'ready') return `<div class="notice banner">${icon('spark')}<div><strong>An update (${esc(st.version)}) is ready.</strong> It installs when you close Classroom Quest, after a safety backup of your classes.
      <button type="button" class="btn btn-sm btn-primary" id="upd-now">Restart now</button></div></div>`;
    if (st.status === 'postponed') return `<div class="notice warn banner">${icon('shield')}<div><strong>Update postponed.</strong> ${esc(st.error)}</div></div>`;
    return '';
  }
  function paintGlobalBanner() {
    const el = $('#global-banner');
    if (!el) return;
    const f = backupInfo && backupInfo.automatic ? backupInfo.automatic.failures : 0;
    const showBackup = f >= 2 && !IS_DISPLAY_WINDOW && startup && startup.state === 'ready';
    const upd = updateBanner();
    el.hidden = !showBackup && !upd;
    const show = showBackup;
    el.innerHTML = upd + (show ? `<div class="notice bad banner">${icon('shield')}<div><strong>Automatic backups are failing</strong> (${f} times in a row: ${esc(backupInfo.automatic.lastError || 'unknown error')}).
      Save a backup to a USB drive or another location now. <span class="row-actions left"><button type="button" class="btn btn-sm btn-primary" id="banner-backup">Back up now</button>
      <a class="btn btn-sm btn-ghost" href="#/data">Data &amp; Backup</a></span></div></div>` : '');
    const b = $('#banner-backup');
    if (b) b.addEventListener('click', exportBackup);
    const now = $('#upd-now');
    if (now) now.addEventListener('click', async () => { now.disabled = true; now.textContent = 'Backing up and restarting…'; if (!(await host.installUpdate())) { now.disabled = false; await refreshUpdateInfo(); } });
    const dis = $('#upd-dismiss');
    if (dis) dis.addEventListener('click', async () => { await host.dismissUpdateNote(); await refreshUpdateInfo(); });
  }
  function paintBackupStatus() {
    paintGlobalBanner();
    const el = $('#backup-status');
    if (!el || !backupInfo) return;
    const w = backupWarnings();
    el.innerHTML = `<p>Automatic (this computer): <strong>${ago(backupInfo.automatic.lastAt)}</strong></p>
      <p class="${w.length ? 'warn' : ''}">External backup: <strong>${lastBackupText()}</strong></p>
      <button type="button" class="btn btn-sm btn-dark" id="side-backup">Back up now</button>`;
    $('#side-backup').addEventListener('click', exportBackup);
  }
  function fmtSize(n) { return n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB'; }
  function fmtWhen(iso) { return iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—'; }

  const data = {
    html() {
      const b = backupInfo || { auto: [], safety: [], automatic: {}, external: null };
      const restoreRow = (x, label) => `<li><span><strong>${esc(label)}</strong><span class="muted small block">${fmtWhen(x.at)} · ${fmtSize(x.size)}</span></span>
        <button type="button" class="btn btn-ghost btn-sm" data-restore="${esc(x.name)}">Restore</button></li>`;
      const ext = b.external;
      const extNote = ext ? (ext.confirmed ? 'File found at this location.' : "Drive or folder not available right now; can't confirm the file still exists.") : '';
      return `
      ${pageHead('Data &amp; Backup', 'Your classroom data is stored only on this computer. Nothing is sent to the internet.', `<a class="btn btn-ghost" href="#/history" id="open-history">${icon('scroll')} History</a>`)}
      ${backupWarnings().map((w) => `<div class="notice ${w.level === 'bad' ? 'bad' : 'warn'}">${icon('shield')}<div>${esc(w.text)}</div></div>`).join('')}
      <div class="grid-2">
        <section class="card">
          <h3>${icon('shield')} External backup (USB or another location)</h3>
          <p>A backup is a single <code>.cqbackup</code> file with your whole workspace: every year, class, pupil, score and reward. <strong>Keep it somewhere other than this computer.</strong></p>
          <p class="muted small">Last external backup: <strong>${ext ? fmtWhen(ext.at) : 'never'}</strong>${ext ? `<br>${esc(ext.path)}<br>${esc(extNote)}` : ''}</p>
          <div class="row"><button type="button" class="btn btn-primary" id="do-export">Back up now…</button>
          <button type="button" class="btn btn-ghost" id="do-restore">Restore from a backup file…</button></div>
          <p class="muted small">Restoring replaces all current data (it never merges). A safety copy of the current data is made first.</p>
        </section>
        <section class="card">
          <h3>${icon('scroll')} Where the data lives</h3>
          <p class="muted small">Database file</p><p class="path">${esc(b.dbFile || '')}</p>
          <p class="muted small">Automatic backups (this computer)</p><p class="path">${esc(b.backupDir || '')}</p>
          <div class="row"><button type="button" class="btn btn-ghost btn-sm" id="open-folder">Open backups folder</button>
          <button type="button" class="btn btn-ghost btn-sm" id="check-data">Check data</button></div>
          <p class="muted small">Not encrypted: anyone with access to this ${ACCOUNT}, the disk, or a backup file can read pupil names and scores.${IS_MAC ? ' FileVault (in System Settings) adds device-level protection if you or your school turn it on.' : ''}</p>
        </section>
      </div>
      <section class="card">
        <div class="card-head"><h3>${icon('scroll')} Automatic daily backups</h3><span class="muted small">Last ${b.automatic.kept || 14} kept · <strong>on this computer only</strong> · last: ${ago(b.automatic.lastAt)}</span></div>
        <ul class="backup-list">${b.auto.map((x) => restoreRow(x, 'Daily backup · ' + x.name.slice(5, 15))).join('') || '<li class="muted">The first automatic backup is made the next time the app starts.</li>'}</ul>
        ${b.safety.length ? `<h4 class="muted small">Safety copies made before a restore or migration</h4><ul class="backup-list">${b.safety.map((x) => restoreRow(x, x.name.startsWith('before-migration') ? 'Before migration (0.1 data)' : 'Before restore')).join('')}</ul>` : ''}
      </section>
      <div id="check-result"></div>`;
    },
    mount() {
      $('#do-export').addEventListener('click', exportBackup);
      $('#open-folder').addEventListener('click', () => host.openBackupFolder());
      $('#do-restore').addEventListener('click', async () => { const r = await host.restoreFromFile(); if (r.ok) afterRestore(); });
      $$('[data-restore]').forEach((btn) => btn.addEventListener('click', async () => {
        const r = await host.restoreLocal(btn.dataset.restore);
        if (r.ok) afterRestore();
      }));
      $('#check-data').addEventListener('click', async () => {
        const r = await call('checkData');
        const list = r.ok ? '<p>No problems found.</p>'
          : `<ul class="plain">${r.issues.map((i) => `<li>${esc(i)}</li>`).join('')}</ul><p class="muted small">Nothing was changed automatically.</p>`;
        $('#check-result').innerHTML = `<section class="card"><h3>${icon('shield')} Data check</h3>${list}
          <p class="muted small">${r.years.map((y) => `${esc(y.year)}: ${fmt(y.ledgerRows)} reward entries, ${fmt(y.xp)} XP, ${fmt(y.gold)} gold`).join(' · ')}</p></section>`;
      });
      if (!backupInfo) refreshBackupInfo().then(() => render({ keepScroll: true }));
    },
  };
  async function afterRestore() {
    startup = await host.startup();
    if (startup.state !== 'ready') { render(); return; }
    await reloadFromHost();
    await refreshBackupInfo();
    location.hash = '#/dashboard';
    render();
    toast('Backup restored');
  }
  // (Check data runs in the main process after every restore; problems are shown in a dialog.)

  // =============================================================================
  // First start: empty workspace setup (no demo data)
  // =============================================================================
  function defaultYearName() {
    const d = new Date();
    const y = d.getFullYear();
    const start = d.getMonth() >= 5 ? y : y - 1; // June–May school year
    return `AY ${start}–${start + 1}`;
  }
  const SUBJECT_SUGGESTIONS = ['Math', 'English', 'Science', 'Filipino', 'Araling Panlipunan', 'MAPEH', 'EsP'];
  const setup = {
    html() {
      return `
      <section class="setup">
        <div class="setup-head">${A.character({ archetype: 'mage', skin: 2, hair: '#2e1c12', hairStyle: 2 }, 3, { size: 96 })}
          <div><h1>Welcome to Classroom Quest</h1><p class="muted">Set up your classroom. You can add more grades, sections and subjects later.</p></div></div>
        <div class="notice">${icon('users')}<div><strong>This workspace belongs to this ${ACCOUNT}.</strong> Everyone who uses this ${ACCOUNT} shares it. Each teacher should use their own ${ACCOUNT}.</div></div>
        <form class="card" id="setup-form" novalidate>
          <div class="row">
            <div class="field grow"><label for="su-teacher">Your name</label><input id="su-teacher" required maxlength="80" placeholder="e.g. Ms. Reyes"></div>
            <div class="field grow"><label for="su-school">School (optional)</label><input id="su-school" maxlength="120"></div>
          </div>
          <div class="row">
            <div class="field grow"><label for="su-year">Academic year</label><input id="su-year" required maxlength="40" value="${esc(defaultYearName())}"></div>
            <div class="field grow"><label for="su-grade">Grade</label><input id="su-grade" required maxlength="40" placeholder="e.g. Grade 4"></div>
            <div class="field grow"><label for="su-class">Section name (optional)</label><input id="su-class" maxlength="60" placeholder="Leave blank if you have one class"></div>
          </div>
          <div class="field"><label for="su-subjects">Subjects you teach this class (one per line)</label>
            <textarea id="su-subjects" rows="4" placeholder="e.g. Math 4"></textarea>
            <div class="chips">${SUBJECT_SUGGESTIONS.map((n) => `<button type="button" class="chip-btn" data-subject="${esc(n)}">+ ${esc(n)}</button>`).join('')}</div></div>
          <div class="field"><label for="su-pupils">Pupils (optional; one name per line, you can add or import them later)</label>
            <textarea id="su-pupils" rows="6" placeholder="First and last name, for example&#10;Ana Santos&#10;Ben Cruz"></textarea></div>
          <div class="err" id="su-error"></div>
          <div class="row"><button class="btn btn-primary btn-lg" type="submit" id="su-create">Create my classroom</button>
          <button class="btn btn-ghost btn-lg" type="button" id="su-restore">Restore from a backup instead…</button></div>
        </form>
      </section>`;
    },
    mount() {
      const subj = $('#su-subjects');
      $$('[data-subject]').forEach((b) => b.addEventListener('click', () => {
        const m = /(\d+)\s*$/.exec($('#su-grade').value);
        const name = b.dataset.subject + (m ? ' ' + m[1] : '');
        const lines = subj.value.split('\n').map((x) => x.trim()).filter(Boolean);
        if (!lines.includes(name)) subj.value = lines.concat(name).join('\n');
      }));
      $('#su-restore').addEventListener('click', async () => { const r = await host.restoreFromFile(); if (r.ok) afterRestore(); });
      $('#setup-form').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const lines = (id) => $(id).value.split('\n').map((x) => x.trim()).filter(Boolean);
        const btn = $('#su-create');
        btn.disabled = true;
        try {
          await host.call('setupWorkspace', { requestId: newRequestId(), teacherName: $('#su-teacher').value, schoolName: $('#su-school').value,
            yearName: $('#su-year').value, gradeName: $('#su-grade').value, className: $('#su-class').value, subjects: lines('#su-subjects'), pupils: lines('#su-pupils') });
          startup = await host.startup();
          await reloadFromHost();
          await refreshBackupInfo();
          location.hash = '#/dashboard';
          render();
        } catch (e) { $('#su-error').textContent = cleanError(e); btn.disabled = false; }
      });
    },
  };

  // =============================================================================
  // Upgrade from 0.1: Migration Review (nothing changes until the teacher decides)
  // =============================================================================
  let migration = null;
  const migrate = {
    html() {
      if (!migration) return '<section class="setup"><p class="muted">Reading your existing data…</p></section>';
      if (migration.report) return this.done();
      const p = migration.proposal;
      const c = p.counts;
      return `
      <section class="setup">
        <h1>Update your Classroom Quest data</h1>
        <p class="muted">This computer has data from Classroom Quest 0.1. Review how it will be organised in the new version. <strong>Nothing has been changed yet</strong>, and the old file is kept either way.</p>
        ${p.isDemo ? `<div class="notice warn">${icon('users')}<div><strong>This data is the Classroom Quest sample class (fictional pupils).</strong> We recommend starting fresh with your real class. The sample data is kept as a backup file.</div></div>` : ''}
        <div class="grid-2">
          <form class="card" id="mig-form">
            <h3>${icon('scroll')} Proposed structure</h3>
            <div class="field"><label for="mg-teacher">Teacher</label><input id="mg-teacher" value="${esc(p.teacherName)}"></div>
            <div class="field"><label for="mg-year">Academic year</label><input id="mg-year" value="${esc(p.yearName)}"><span class="muted small">${esc(p.yearReason)}</span></div>
            <div class="field"><label for="mg-grade">Grade</label><input id="mg-grade" value="${esc(p.gradeName)}"><span class="muted small">From the old class name "${esc(p.legacyLabel)}".</span></div>
            <div class="field"><label for="mg-class">Section name (optional)</label><input id="mg-class" value="" placeholder="Blank">
              ${p.suggestedClassName ? `<button type="button" class="btn btn-ghost btn-sm" id="mg-use-label">Use "${esc(p.suggestedClassName)}" as the section name</button>` : ''}</div>
            <h4>Subjects</h4>
            ${p.subjects.map((s, i) => `<div class="field"><label for="mg-s${i}">"${esc(s.legacy)}" becomes</label><input id="mg-s${i}" data-legacy="${esc(s.legacy)}" value="${esc(s.name)}"></div>`).join('')}
          </form>
          <section class="card">
            <h3>${icon('gem')} What will be moved</h3>
            <ul class="plain">
              <li>${c.pupils} pupils · ${c.assessments} assessments · ${c.results} results</li>
              <li>${c.ledger} reward entries · ${fmt(p.totals.xp)} XP · ${fmt(p.totals.gold)} gold (kept exactly, never recalculated)</li>
              <li>${c.achievements} badges · ${c.drafts} unsaved score drafts</li>
            </ul>
            <h4>Please review</h4>
            <ul class="plain">${p.issues.map((i) => `<li>${esc(i)}</li>`).join('') || '<li>Nothing to review.</li>'}</ul>
            <div class="err" id="mg-error"></div>
            <div class="row">
              <button type="button" class="btn ${p.isDemo ? 'btn-primary' : 'btn-ghost'}" id="mg-fresh">Start fresh instead</button>
              <button type="button" class="btn ${p.isDemo ? 'btn-ghost' : 'btn-primary'}" id="mg-go">Migrate this data</button>
              <button type="button" class="btn btn-ghost" id="mg-later">Not now (quit)</button>
            </div>
            <p class="muted small">Either way, a backup of the old file is made first and the original file is kept.</p>
          </section>
        </div>
      </section>`;
    },
    done() {
      const r = migration.report;
      return `<section class="setup"><h1>Your data has been updated</h1>
        <section class="card"><h3>${icon('shield')} Migration summary</h3>
        <ul class="plain">${Object.entries(r.counts).map(([k, v]) => `<li>${esc(k)}: ${v.before} → ${v.after}</li>`).join('')}
        <li>XP ${fmt(r.totals.before.xp)} → ${fmt(r.totals.after.xp)} · gold ${fmt(r.totals.before.gold)} → ${fmt(r.totals.after.gold)}</li>
        <li>Unsaved drafts kept: ${r.drafts}</li></ul>
        <p class="muted small">The original file was kept. The summary is also stored in the workspace history.</p>
        <button type="button" class="btn btn-primary btn-lg" id="mg-continue">Continue</button></section></section>`;
    },
    mount() {
      if (!migration) {
        host.migrationPreview().then((p) => { migration = { proposal: p }; render(); },
          (e) => { $('#view').innerHTML = `<section class="setup"><p class="bad">${esc(cleanError(e))}</p></section>`; });
        return;
      }
      if (migration.report) {
        $('#mg-continue').addEventListener('click', async () => {
          startup = await host.startup(); await reloadFromHost(); await refreshBackupInfo(); location.hash = '#/dashboard'; render();
        });
        return;
      }
      const use = $('#mg-use-label');
      if (use) use.addEventListener('click', () => { $('#mg-class').value = migration.proposal.suggestedClassName; });
      $('#mg-later').addEventListener('click', () => host.quit());
      $('#mg-fresh').addEventListener('click', async () => {
        try { await host.migrationStartFresh(); startup = await host.startup(); render(); } catch (e) { $('#mg-error').textContent = cleanError(e); }
      });
      $('#mg-go').addEventListener('click', async (ev) => {
        const btn = ev.target;
        btn.disabled = true;
        const choices = {
          teacherName: $('#mg-teacher').value, yearName: $('#mg-year').value, gradeName: $('#mg-grade').value,
          className: $('#mg-class').value.trim() || null,
          subjects: $$('[data-legacy]').map((el) => ({ legacy: el.dataset.legacy, name: el.value })),
        };
        try {
          const r = await host.migrationFinalize(choices);
          if (!r.ok) { $('#mg-error').textContent = 'The update could not be verified, so nothing was changed: ' + r.report.problems.join('; '); btn.disabled = false; return; }
          migration.report = r.report;
          render();
        } catch (e) { $('#mg-error').textContent = cleanError(e) + ' Nothing was changed.'; btn.disabled = false; }
      });
    },
  };

  // =============================================================================
  // Context bar: which academic year and class is open (M2)
  // =============================================================================
  let structure = []; // getContext(): years → grades → classes → subjects
  function yearHue(id) { let h = 7; for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) % 360; return h; }
  const classLabelOf = (g, c) => g.name + (c.name ? ' · ' + c.name : '');
  function paintContextBar() {
    const bar = $('#context-bar');
    if (!bar) return;
    if (!state || !startup || startup.state !== 'ready' || IS_DISPLAY_WINDOW) { bar.innerHTML = ''; bar.hidden = true; return; }
    bar.hidden = false;
    const ctx = state.context;
    const yr = structure.find((y) => y.id === ctx.yearId);
    const classes = yr ? yr.grades.flatMap((g) => g.classes.map((c) => ({ id: c.id, label: classLabelOf(g, c) }))) : [];
    bar.style.setProperty('--year-hue', yearHue(ctx.yearId));
    bar.innerHTML = `
      <span class="ctx-dot" aria-hidden="true"></span>
      <label class="ctx-field"><span>Academic year</span><select id="ctx-year">${structure.map((y) =>
        `<option value="${esc(y.id)}" ${y.id === ctx.yearId ? 'selected' : ''}>${esc(y.name)}${y.status === 'completed' ? ' (completed)' : ''}</option>`).join('')}</select></label>
      <span class="ctx-sep" aria-hidden="true">›</span>
      <label class="ctx-field"><span>Class</span><select id="ctx-class">${classes.map((c) =>
        `<option value="${esc(c.id)}" ${c.id === ctx.classId ? 'selected' : ''}>${esc(c.label)}</option>`).join('')}</select></label>
      ${ctx.yearStatus === 'completed' ? '<span class="ctx-badge">Completed · read-only</span>' : ''}
      <span class="ctx-teacher">${icon('users')} ${esc(state.classInfo.teacher)}</span>`;
    $('#ctx-class').addEventListener('change', (ev) => switchClass(ev.target.value));
    $('#ctx-year').addEventListener('change', (ev) => {
      const y = structure.find((x) => x.id === ev.target.value);
      const first = y && y.grades.flatMap((g) => g.classes)[0];
      if (first) switchClass(first.id);
      else { location.hash = '#/manage?year=' + encodeURIComponent(ev.target.value); toast('This academic year has no grades yet. Add one below.'); }
    });
  }
  async function switchClass(classId, toHash) {
    await call('selectClass', { classId });
    await reloadFromHost();
    if (toHash) location.hash = toHash;
    render();
  }

  // =============================================================================
  /** The three grading terms of a year (DepEd three-term calendar by default). */
  function termsCard(ov) {
    const tv = ov.terms;
    if (!tv) return '';
    return `<section class="card" id="terms-card">
      <div class="card-head"><h3>${icon('scroll')} Grading terms · ${esc(ov.year.name)}</h3><span class="muted small">${tv.custom ? 'Dates set by you' : 'Default dates: ' + esc(tv.source)}</span></div>
      <form data-act="terms">
        <div class="terms-grid">${tv.terms.map((t) => `<div class="term-box ${t.n === tv.current ? 'current' : ''}">
          <strong>${esc(t.name)}${t.n === tv.current ? ' <span class="pill pill-gold">now</span>' : ''}</strong>
          <label class="field"><span>Starts</span><input type="date" name="t${t.n}s" value="${esc(t.startsOn)}" required></label>
          <label class="field"><span>Ends</span><input type="date" name="t${t.n}e" value="${esc(t.endsOn)}" required></label></div>`).join('')}</div>
        <div class="row-actions left"><button class="btn btn-primary btn-sm" type="submit">Save term dates</button>
          ${tv.custom ? '<button class="btn btn-ghost btn-sm" type="button" id="terms-reset">Use the DepEd dates</button>' : ''}</div>
      </form>
      <p class="muted small">Each assessment counts in the term its date falls in. Changing term dates only regroups assessments: XP, gold, levels and badges never change. The class quest starts fresh each term; levels carry on for the whole year.</p>
    </section>`;
  }

  // Classes & Pupils: years, grades, sections, subjects, pupils (M2)
  // =============================================================================
  let manageNote = null; // feedback after adding pupils (e.g. skipped duplicates)
  const manage = {
    ov: null,
    yearOf(route) { return route.query.get('year') || state.context.yearId; },
    html(route) {
      const yearId = this.yearOf(route);
      const ov = this.ov && this.ov.year.id === yearId ? this.ov : null;
      if (!ov) return `${pageHead('Classes &amp; Pupils', 'Loading…')}`;
      const locked = ov.year.status === 'completed';
      const allClasses = ov.grades.flatMap((g) => g.classes.filter((c) => !c.archived).map((c) => ({ g, c, label: classLabelOf(g, c) })));
      const selId = route.query.get('class') || (allClasses.some((x) => x.c.id === state.context.classId) ? state.context.classId : allClasses[0] && allClasses[0].c.id);
      const sel = allClasses.find((x) => x.c.id === selId);
      const p = profileCard();
      return `
      ${pageHead('Classes &amp; Pupils', 'Set up the grades, sections, subjects and pupils for each academic year. Renaming never changes recorded scores or rewards.')}
      <section class="card">
        <div class="card-head"><h3>${icon('scroll')} Academic years</h3></div>
        <div class="chips">${structure.map((y) => `<a class="chip-btn ${y.id === yearId ? 'on' : ''}" href="#/manage?year=${encodeURIComponent(y.id)}">${esc(y.name)}${y.status === 'completed' ? ' · completed' : ''}</a>`).join('')}</div>
        <div class="row">
          <a class="btn btn-primary btn-sm" href="#/newyear" id="new-year-btn">+ New academic year…</a>
          <button type="button" class="btn btn-ghost btn-sm" data-csvx="year" id="export-year">Export pupils (CSV)</button>
          <a class="btn btn-ghost btn-sm" href="#/year?id=${encodeURIComponent(ov.year.id)}" id="year-lifecycle">${locked ? 'Reopen ' + esc(ov.year.name) + '…' : 'Complete ' + esc(ov.year.name) + '…'}</a>
          ${locked ? '' : `<form class="inline-form" data-act="rename-year"><label class="field"><span>Rename ${esc(ov.year.name)}</span><input name="name" maxlength="40" value="${esc(ov.year.name)}" required></label><button class="btn btn-ghost btn-sm" type="submit">Rename</button></form>`}
        </div>
        <p class="muted small">Pupil lists (CSV) contain names in plain text: keep the file somewhere safe, and delete it when you no longer need it.</p>
        <p class="muted small">In a new academic year everyone begins at Level 1 with 0 XP and 0 gold. The wizard can copy the class structure and carry pupils over; nothing else is copied.</p>
      </section>
      ${locked ? `<div class="notice warn">${icon('shield')}<div><strong>${esc(ov.year.name)} is completed and read-only.</strong> <a class="link" href="#/year?id=${encodeURIComponent(ov.year.id)}">Reopen it</a> to make changes.</div></div>` : ''}
      <fieldset class="plain-fieldset" ${locked ? 'disabled' : ''}>
      ${termsCard(ov)}
      <div class="manage-grades">
        ${ov.grades.filter((g) => !g.archived).map((g) => gradeCard(g, ov)).join('')}
        <section class="card grade-card add-grade">
          <form class="inline-form" data-act="new-grade"><label class="field"><span>Add a grade to ${esc(ov.year.name)}</span><input name="name" maxlength="40" placeholder="e.g. Grade 5" required></label><button class="btn btn-primary btn-sm" type="submit">+ Grade</button></form>
          ${ov.grades.some((g) => g.archived) ? `<p class="muted small">Hidden grades: ${ov.grades.filter((g) => g.archived).map((g) => `${esc(g.name)} <button type="button" class="link-btn" data-act="unhide" data-kind="grade" data-id="${esc(g.id)}">show again</button>`).join(' · ')}</p>` : ''}
        </section>
      </div>
      ${sel ? pupilsPanel(sel, ov, allClasses) : ''}
      </fieldset>
      ${p}`;
    },
    mount(route) {
      const yearId = this.yearOf(route);
      if (!this.ov || this.ov.year.id !== yearId) {
        call('getYearOverview', { yearId }).then((ov) => { this.ov = ov; render({ keepScroll: true }); }).catch(() => {});
        return;
      }
      const view = $('#view');
      const done = async (msg, hash) => {
        this.ov = null;
        await reloadFromHost();
        if (hash) location.hash = hash;
        render({ keepScroll: !hash });
        if (msg) toast(msg);
      };
      const ov = this.ov;
      view.querySelectorAll('select[data-look]').forEach((sel) => sel.addEventListener('change', async () => {
        sel.disabled = true;
        try { await call('savePupil', { requestId: newRequestId(), pupil: { id: sel.dataset.look, look: sel.value } }); await done('Gender saved'); } catch (e) { sel.disabled = false; }
      }));
      const resetTerms = $('#terms-reset');
      if (resetTerms) resetTerms.addEventListener('click', async () => {
        try { await call('saveTerms', { requestId: newRequestId(), yearId: ov.year.id, reset: true }); await done('DepEd term dates restored'); } catch (e) { /* shown */ }
      });
      const selClass = () => (($('[data-pupils-class]') || {}).dataset || {}).pupilsClass;
      view.querySelectorAll('form[data-act]').forEach((form) => form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const f = Object.fromEntries(new FormData(form).entries());
        const id = form.dataset.id;
        const rq = { requestId: newRequestId() };
        try {
          switch (form.dataset.act) {
            case 'terms': await call('saveTerms', Object.assign(rq, { yearId: ov.year.id, terms: [1, 2, 3].map((n) => ({ startsOn: f['t' + n + 's'], endsOn: f['t' + n + 'e'] })) })); return done('Term dates saved');
            case 'rename-year': await call('renameYear', Object.assign(rq, { yearId: ov.year.id, name: f.name })); return done('Renamed');
            case 'profile': await call('updateProfile', Object.assign(rq, { displayName: f.displayName, schoolName: f.schoolName })); return done('Profile saved');
            case 'new-grade': await call('saveGrade', Object.assign(rq, { yearId: ov.year.id, name: f.name })); return done('Grade added');
            case 'rename-grade': await call('saveGrade', Object.assign(rq, { gradeId: id, name: f.name })); return done('Renamed');
            case 'new-class': await call('saveClass', Object.assign(rq, { gradeId: id, name: f.name, firstClassName: f.firstClassName })); return done('Section added');
            case 'rename-class': await call('saveClass', Object.assign(rq, { classId: id, name: f.name })); return done('Renamed');
            case 'new-subject': await call('saveSubject', Object.assign(rq, { classId: id, name: f.name })); return done('Subject added');
            case 'rename-subject': await call('saveSubject', Object.assign(rq, { subjectId: id, name: f.name })); return done('Renamed');
            case 'add-pupils': {
              const names = String(f.names || '').split('\n').map((x) => x.trim()).filter(Boolean);
              const r = await call('addPupils', Object.assign(rq, { classId: selClass(), pupils: names }));
              manageNote = r.skipped.length ? { classId: selClass(), skipped: r.skipped } : null;
              return done(`${r.added} pupil${r.added === 1 ? '' : 's'} added`);
            }
            case 'edit-pupil': await call('savePupil', Object.assign(rq, { pupil: { id, firstName: f.firstName, lastName: f.lastName, displayName: f.displayName, hairStyle: Number(f.hairStyle) } })); return done('Pupil saved');
            case 'move-pupil': await call('movePupil', Object.assign(rq, { pupilId: id, toClassId: f.toClassId })); return done('Pupil moved. Their earlier results stay with the assessments they were given in.');
            case 'enroll-existing': await call('enrollPupil', Object.assign(rq, { pupilId: f.pupilId, classId: selClass() })); return done('Pupil added to this section');
            default: return undefined;
          }
        } catch (e) { /* message already shown */ }
      }));
      view.querySelectorAll('button[data-act]').forEach((btn) => btn.addEventListener('click', async () => {
        const rq = { requestId: newRequestId() };
        const id = btn.dataset.id;
        try {
          switch (btn.dataset.act) {
            case 'hide': await call('setArchived', Object.assign(rq, { kind: btn.dataset.kind, id, archived: true })); return done('Hidden. Records are kept.');
            case 'unhide': await call('setArchived', Object.assign(rq, { kind: btn.dataset.kind, id, archived: false })); return done('Shown again');
            case 'open-class': return switchClass(id, '#/dashboard');
            case 'leave': await call('leaveClass', Object.assign(rq, { yearId: ov.year.id, pupilId: id })); return done('Removed from the section. Their records are kept; you can add them back.');
            case 'rejoin': await call('enrollPupil', Object.assign(rq, { pupilId: id, classId: selClass() })); return done('Pupil added back');
            case 'add-anyway': {
              const r = await call('addPupils', Object.assign(rq, { classId: manageNote.classId, pupils: manageNote.skipped, allowDuplicates: true }));
              manageNote = null;
              return done(`${r.added} added`);
            }
            case 'dismiss-note': manageNote = null; return render({ keepScroll: true });
            default: return undefined;
          }
        } catch (e) { /* message already shown */ }
      }));
      const csvRoot = $('[data-csv-root]');
      if (csvRoot) {
        const cid = csvRoot.dataset.csvRoot, st = csvStateFor(cid);
        csvRoot.addEventListener('toggle', () => { st.open = csvRoot.open; });
        bindCsvBox(csvRoot, st, cid, async () => {
          const r = await call('importPupils', { requestId: newRequestId(), classId: cid, text: st.text, decisions: st.decisions });
          Object.assign(st, { open: false, text: '', plan: null, decisions: {}, error: null });
          return done(`Imported ${r.added} new and ${r.reused} existing pupil${r.added + r.reused === 1 ? '' : 's'}${r.skipped ? `; ${r.skipped} skipped` : ''}`);
        });
      }
      $$('[data-csvx]').forEach((b) => b.addEventListener('click', async () => {
        try {
          const r = await host.exportPupils({ yearId: ov.year.id, classIds: b.dataset.csvx === 'class' ? [selClass()] : null });
          if (r && r.ok) toast(`Saved ${r.count} pupil${r.count === 1 ? '' : 's'} to ${r.file}`);
        } catch (e) { toast(cleanError(e)); }
      }));
    },
  };

  // =============================================================================
  // Academic years: complete, reopen (M4, §8.2)
  // =============================================================================
  const yearscreen = {
    sum: null,
    html(route) {
      const id = route.query.get('id') || state.context.yearId;
      const s = this.fresh && this.sum && this.sum.year.id === id ? this.sum : null;
      if (!s) return pageHead('Academic year', 'Loading…');
      const y = s.year, c = s.counts;
      const totals = `<ul class="year-totals">
        <li><strong>${fmt(c.pupils)}</strong> pupils</li><li><strong>${fmt(c.classes)}</strong> sections</li>
        <li><strong>${fmt(c.assessments)}</strong> saved assessments</li><li><strong>${fmt(c.results)}</strong> results</li>
        <li><strong>${fmt(c.xp)}</strong> XP awarded</li><li><strong>${fmt(c.badges)}</strong> badges</li></ul>`;
      const events = s.events.length ? `<h3>This year's history</h3><ul class="lines">${s.events.map((e) =>
        `<li><strong>${e.action === 'complete' ? 'Completed' : 'Reopened'}</strong> <span class="muted">${fmtWhen(e.at)}${e.reason ? ' · ' + esc(e.reason) : ''}</span></li>`).join('')}</ul>` : '';
      if (y.status === 'active') {
        return `
        ${pageHead(`Complete ${esc(y.name)}`, 'Finish the academic year. Nothing is deleted.')}
        <section class="card">
          <p>Everything in <strong>${esc(y.name)}</strong> is kept and becomes <strong>read-only</strong>: scores, rewards, levels and badges.
          Other academic years are not affected. You can reopen it later if something needs correcting.</p>
          ${totals}
          ${s.drafts.length ? `<div class="notice warn">${icon('shield')}<div><strong>${s.drafts.length} assessment${s.drafts.length === 1 ? ' has' : 's have'} no saved results yet:</strong>
            <ul>${s.drafts.map((d) => `<li>${esc(d.title)} <span class="muted small">${esc(d.className)}</span></li>`).join('')}</ul>
            Save ${s.drafts.length === 1 ? 'it' : 'them'} in Quick Score Entry first, or discard ${s.drafts.length === 1 ? 'it' : 'them'} when completing.
            <label class="check"><input type="checkbox" id="yc-discard"> Discard ${s.drafts.length === 1 ? 'this draft' : 'these drafts'}</label></div></div>` : ''}
          <form id="year-complete" class="stack">
            <label class="field"><span>Type <strong>${esc(y.name)}</strong> to confirm</span><input id="yc-name" autocomplete="off" required></label>
            <div class="row-actions left"><button class="btn btn-primary" type="submit" id="yc-go" disabled>Complete ${esc(y.name)}</button>
            <a class="btn btn-ghost" href="#/manage?year=${encodeURIComponent(y.id)}">Cancel</a></div>
          </form>
          ${events}
        </section>`;
      }
      return `
      ${pageHead(`Reopen ${esc(y.name)}`, 'Make corrections to a completed year.')}
      <section class="card">
        <p>Changes will affect <strong>${esc(y.name)} only</strong>. Rewards are recalculated with that year's own rules, so other years stay exactly as they are.
        Every change made while it is reopened is recorded in the history.</p>
        ${totals}
        <form id="year-reopen" class="stack">
          <label class="field"><span>Reason (optional)</span><input id="yr-reason" maxlength="300" placeholder="e.g. Late make-up quiz"></label>
          <div class="row-actions left"><button class="btn btn-primary" type="submit" id="yr-go">Reopen ${esc(y.name)}</button>
          <a class="btn btn-ghost" href="#/manage?year=${encodeURIComponent(y.id)}">Cancel</a></div>
        </form>
        ${events}
      </section>`;
    },
    mount(route) {
      const id = route.query.get('id') || state.context.yearId;
      if (!this.fresh || !this.sum || this.sum.year.id !== id) {
        call('getYearSummary', { yearId: id }).then((s) => { this.sum = s; this.fresh = true; render(); }).catch(() => {});
        return;
      }
      this.fresh = false;
      const y = this.sum.year;
      const finish = async (msg) => {
        this.sum = null; manage.ov = null;
        await reloadFromHost();
        toast(msg);
        location.hash = '#/manage?year=' + encodeURIComponent(y.id);
      };
      const fc = $('#year-complete');
      if (fc) {
        const nameIn = $('#yc-name'), go = $('#yc-go'), discard = $('#yc-discard');
        const check = () => { go.disabled = nameIn.value.trim() !== y.name || (discard && !discard.checked); };
        nameIn.addEventListener('input', check);
        if (discard) discard.addEventListener('change', check);
        fc.addEventListener('submit', async (ev) => {
          ev.preventDefault(); go.disabled = true;
          try {
            await call('completeYear', { requestId: newRequestId(), yearId: y.id, confirmName: nameIn.value, discardDrafts: !!(discard && discard.checked) });
            await finish(`${y.name} is completed and read-only`);
          } catch (e) { check(); }
        });
      }
      const fr = $('#year-reopen');
      if (fr) {
        fr.addEventListener('submit', async (ev) => {
          ev.preventDefault(); $('#yr-go').disabled = true;
          try {
            await call('reopenYear', { requestId: newRequestId(), yearId: y.id, reason: $('#yr-reason').value.trim() || undefined });
            await finish(`${y.name} is open for corrections`);
          } catch (e) { $('#yr-go').disabled = false; }
        });
      }
    },
  };

  // =============================================================================
  // New academic year wizard (M4, §8.2). Nothing is saved until the last step.
  // =============================================================================
  const STEPS = ['Name & dates', 'Classes', 'Pupils', 'Review'];
  let wiz = null; // { step, name, startsOn, endsOn, structFrom, grades, pupilMode, pupilFrom, pupilOv, ticked:Set, target:{srcClassId: key} }
  const nextNumber = (s) => String(s).replace(/(\d+)(?!.*\d)/, (n) => String(Number(n) + 1));
  function suggestYearName() {
    const last = structure[structure.length - 1];
    // "AY 2026–2027" → "AY 2027–2028": both years in one replace, so the second can't hit the first's result.
    return last && /\d{4}\D+\d{4}/.test(last.name) ? last.name.replace(/(\d{4})(\D+)(\d{4})/, (_, a, sep, b) => `${Number(a) + 1}${sep}${Number(b) + 1}`) : '';
  }
  function structureFrom(yearId) {
    const y = structure.find((x) => x.id === yearId);
    if (!y) return [];
    return y.grades.map((g) => ({ name: g.name, classes: g.classes.map((c) => ({ key: 'k-' + c.id, from: c.id, name: c.name || '', subjects: c.subjects.map((s) => s.name) })) }));
  }
  const wizClasses = () => wiz.grades.flatMap((g) => g.classes.map((c) => ({ key: c.key, from: c.from, label: g.name + (c.name ? ' · ' + c.name : '') })));
  function defaultTargets() {
    const list = wizClasses();
    const t = {};
    if (!wiz.pupilOv) return t;
    for (const g of wiz.pupilOv.grades) for (const c of g.classes) {
      const same = list.find((x) => x.from === c.id);
      t[c.id] = same ? same.key : (list[0] ? list[0].key : '');
    }
    return t;
  }

  const newyear = {
    html() {
      if (!wiz) {
        const from = (structure.find((y) => y.id === state.context.yearId) || structure[structure.length - 1] || {}).id || '';
        wiz = { step: 0, name: suggestYearName(), startsOn: '', endsOn: '', structMode: from ? 'copy' : 'empty', structFrom: from, grades: structureFrom(from),
          pupilMode: from ? 'carry' : 'fresh', pupilFrom: from, pupilOv: null, ticked: null, target: {} };
      }
      const w = wiz;
      const steps = `<ol class="wiz-steps">${STEPS.map((s, i) => `<li class="${i === w.step ? 'on' : i < w.step ? 'done' : ''}">${i + 1}. ${s}</li>`).join('')}</ol>`;
      const nav = (nextLabel) => `<div class="row-actions left wiz-nav">
        ${w.step > 0 ? '<button class="btn btn-ghost" type="button" data-wiz="back">← Back</button>' : ''}
        <button class="btn btn-primary" type="button" data-wiz="next" id="wiz-next">${nextLabel || 'Next →'}</button>
        <button class="btn btn-ghost" type="button" data-wiz="cancel" id="wiz-cancel">Cancel</button></div>`;
      let body = '';
      if (w.step === 0) {
        body = `<div class="row">
          <label class="field grow"><span>Name</span><input id="wz-name" maxlength="40" value="${esc(w.name)}" placeholder="e.g. AY 2027–2028"></label>
          <label class="field"><span>Starts (optional)</span><input id="wz-start" type="date" value="${esc(w.startsOn)}"></label>
          <label class="field"><span>Ends (optional)</span><input id="wz-end" type="date" value="${esc(w.endsOn)}"></label></div>${nav()}`;
      } else if (w.step === 1) {
        body = `
          <label class="check"><input type="radio" name="wz-struct" value="empty" ${w.structMode === 'empty' ? 'checked' : ''}> Start with no grades (set them up later in Classes &amp; Pupils)</label>
          <label class="check"><input type="radio" name="wz-struct" value="copy" ${w.structMode === 'copy' ? 'checked' : ''} ${structure.length ? '' : 'disabled'}> Copy the grades, sections and subjects of
            <select id="wz-struct-from">${structure.map((y) => `<option value="${esc(y.id)}" ${y.id === w.structFrom ? 'selected' : ''}>${esc(y.name)}</option>`).join('')}</select> (names only)</label>
          ${w.structMode === 'copy' ? `
            <div class="row-actions left"><button class="btn btn-ghost btn-sm" type="button" id="wz-next-grade">Suggest next grade names (e.g. Grade 4 → Grade 5)</button></div>
            <div class="wiz-grades">${w.grades.map((g, gi) => `<div class="card wiz-grade">
              <label class="field"><span>Grade</span><input data-g="${gi}" data-f="name" maxlength="40" value="${esc(g.name)}"></label>
              ${g.classes.map((c, ci) => `<div class="wiz-class">
                <label class="field"><span>Section${g.classes.length === 1 ? ' (optional)' : ''}</span><input data-g="${gi}" data-c="${ci}" data-f="name" maxlength="60" value="${esc(c.name)}"></label>
                <label class="field grow"><span>Subjects (comma-separated)</span><input data-g="${gi}" data-c="${ci}" data-f="subjects" value="${esc(c.subjects.join(', '))}"></label></div>`).join('')}
            </div>`).join('') || '<p class="muted">That year has no grades.</p>'}</div>` : ''}
          ${nav()}`;
      } else if (w.step === 2) {
        const ov = w.pupilOv;
        const targets = wizClasses();
        const carry = w.pupilMode === 'carry';
        if (!w.csv) w.csv = { text: '', plan: null, decisions: {}, error: null };
        if (!targets.some((x) => x.key === w.csvTo)) w.csvTo = targets[0] && targets[0].key;
        body = `
          <label class="check"><input type="radio" name="wz-pupils" value="carry" ${carry ? 'checked' : ''} ${targets.length ? '' : 'disabled'}> Carry pupils over from
            <select id="wz-pupil-from">${structure.map((y) => `<option value="${esc(y.id)}" ${y.id === w.pupilFrom ? 'selected' : ''}>${esc(y.name)}</option>`).join('')}</select></label>
          <label class="check"><input type="radio" name="wz-pupils" value="csv" ${w.pupilMode === 'csv' ? 'checked' : ''} ${targets.length ? '' : 'disabled'}> Import a pupil list (CSV) into
            <select id="wz-csv-to">${targets.map((x) => `<option value="${esc(x.key)}" ${w.csvTo === x.key ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</select></label>
          ${w.pupilMode === 'csv' && targets.length ? `<div data-wiz-csv>${csvBox(w.csv, { confirm: false })}</div>` : ''}
          <label class="check"><input type="radio" name="wz-pupils" value="fresh" ${carry ? '' : 'checked'}> Start with no pupils (add them later)</label>
          ${!targets.length ? '<p class="muted small">Add at least one grade in the previous step to carry pupils over.</p>' : ''}
          ${carry && !ov ? '<p class="muted">Loading pupils…</p>' : ''}
          ${carry && ov ? `<p class="muted small">Untick anyone who is leaving. Choose where each section goes; the suggestions are only a starting point.</p>
            <div class="wiz-carry">${ov.grades.flatMap((g) => g.classes.map((c) => ({ g, c }))).map(({ g, c }) => {
              const list = ov.pupils.filter((p) => p.classId === c.id && !p.left);
              if (!list.length) return '';
              return `<div class="card wiz-src" data-src="${esc(c.id)}">
                <div class="row"><strong class="grow">${esc(classLabelOf(g, c))}</strong>
                  <label class="field"><span>Goes to</span><select data-target="${esc(c.id)}">${targets.map((t) => `<option value="${esc(t.key)}" ${w.target[c.id] === t.key ? 'selected' : ''}>${esc(t.label)}</option>`).join('')}</select></label></div>
                <div class="wiz-pupils">${list.map((p) => `<label class="check"><input type="checkbox" data-pupil="${esc(p.id)}" ${w.ticked.has(p.id) ? 'checked' : ''}> ${esc(p.name)}</label>`).join('')}</div>
              </div>`;
            }).join('')}</div>` : ''}
          ${nav()}`;
      } else {
        const n = w.pupilMode === 'carry' && w.ticked ? w.ticked.size : w.pupilMode === 'csv' ? csvCount(w.csv) : 0;
        const nClasses = w.structMode === 'copy' ? w.grades.reduce((k, g) => k + g.classes.length, 0) : 0;
        body = `
          <ul class="lines">
            <li><strong>${esc(w.name)}</strong>${w.startsOn || w.endsOn ? ` <span class="muted">${esc(w.startsOn || '…')} to ${esc(w.endsOn || '…')}</span>` : ''}</li>
            <li>${w.structMode === 'copy' ? `${w.grades.length} grade${w.grades.length === 1 ? '' : 's'}, ${nClasses} section${nClasses === 1 ? '' : 's'}: ${w.grades.map((g) => esc(g.name)).join(', ')}` : 'No grades yet'}</li>
            <li>${n ? `${n} pupil${n === 1 ? '' : 's'} ${w.pupilMode === 'csv' ? 'from the pupil list' : 'carried over'}` : 'No pupils yet'}</li>
          </ul>
          <div class="notice">${icon('shield')}<div><strong>Nothing else is copied:</strong> no assessments, results, XP, gold, levels or badges.
            Everyone starts at <strong>Level 1 with 0 XP and 0 gold</strong>. Earlier years keep their own records and badges.</div></div>
          ${nav('Create ' + esc(w.name))}`;
      }
      return `${pageHead('New academic year', 'Set up the next school year. Nothing is saved until you confirm on the last step.')}
        <section class="card wizard">${steps}${body}</section>`;
    },
    mount() {
      const w = wiz;
      const view = $('#view');
      const loadPupils = () => {
        if (w.pupilMode !== 'carry' || !w.pupilFrom || (w.pupilOv && w.pupilOv.year.id === w.pupilFrom)) return;
        call('getYearOverview', { yearId: w.pupilFrom }).then((ov) => {
          w.pupilOv = ov;
          w.ticked = new Set(ov.pupils.filter((p) => !p.left && p.classId).map((p) => p.id));
          w.target = defaultTargets();
          render({ keepScroll: true });
        }).catch(() => {});
      };
      if (w.step === 2) loadPupils();
      if (w.step === 2 && w.pupilMode === 'csv') bindCsvBox($('[data-wiz-csv]'), w.csv, null, null);
      const onInput = (ev) => {
        const el = ev.target;
        if (el.id === 'wz-name') w.name = el.value;
        if (el.id === 'wz-start') w.startsOn = el.value;
        if (el.id === 'wz-end') w.endsOn = el.value;
        if (el.dataset.g !== undefined) {
          const g = w.grades[Number(el.dataset.g)];
          if (el.dataset.c === undefined) g.name = el.value;
          else if (el.dataset.f === 'name') g.classes[Number(el.dataset.c)].name = el.value;
          else g.classes[Number(el.dataset.c)].subjects = el.value.split(',').map((x) => x.trim()).filter(Boolean);
        }
      };
      const onChange = (ev) => {
        const el = ev.target;
        if (el.name === 'wz-struct') { w.structMode = el.value; w.grades = el.value === 'copy' ? structureFrom(w.structFrom) : []; w.target = defaultTargets(); render({ keepScroll: true }); }
        if (el.id === 'wz-struct-from') { w.structFrom = el.value; w.grades = structureFrom(el.value); w.target = defaultTargets(); render({ keepScroll: true }); }
        if (el.name === 'wz-pupils') { w.pupilMode = el.value; render({ keepScroll: true }); }
        if (el.id === 'wz-pupil-from') { w.pupilFrom = el.value; w.pupilOv = null; render({ keepScroll: true }); }
        if (el.dataset.target) w.target[el.dataset.target] = el.value;
        if (el.id === 'wz-csv-to') w.csvTo = el.value;
        if (el.dataset.pupil) { if (el.checked) w.ticked.add(el.dataset.pupil); else w.ticked.delete(el.dataset.pupil); }
      };
      // #view outlives each render: remove these listeners when the screen re-renders.
      view.addEventListener('input', onInput);
      view.addEventListener('change', onChange);
      cleanups.push(() => { view.removeEventListener('input', onInput); view.removeEventListener('change', onChange); });
      const ng = $('#wz-next-grade');
      if (ng) ng.addEventListener('click', () => {
        w.grades.forEach((g) => { g.name = nextNumber(g.name); g.classes.forEach((c) => { c.subjects = c.subjects.map(nextNumber); }); });
        render({ keepScroll: true });
      });
      view.querySelectorAll('[data-wiz]').forEach((b) => b.addEventListener('click', async () => {
        const act = b.dataset.wiz;
        if (act === 'cancel') { wiz = null; location.hash = '#/manage'; return; }
        if (act === 'back') { w.step--; render(); return; }
        // next
        if (w.step === 0) {
          w.name = w.name.trim();
          if (!w.name) { toast('Give the academic year a name'); return; }
          if (structure.some((y) => y.name === w.name)) { toast(`There is already an academic year called "${w.name}"`); return; }
          if (w.startsOn && w.endsOn && w.startsOn >= w.endsOn) { toast('The year must end after it starts'); return; }
        }
        if (w.step === 1) {
          if (w.structMode === 'empty') w.grades = [];
          if (w.grades.some((g) => !g.name.trim())) { toast('Every grade needs a name'); return; }
          if (w.grades.some((g) => g.classes.length > 1 && g.classes.some((c) => !c.name.trim()))) { toast('Every section needs a name when a grade has more than one'); return; }
          if (!wizClasses().length) w.pupilMode = 'fresh';
          const keys = new Set(wizClasses().map((c) => c.key));
          if (Object.values(w.target).some((k) => !keys.has(k))) w.target = defaultTargets();
        }
        if (w.step === 2 && w.pupilMode === 'csv') {
          if (!w.csv.plan) { toast('Preview the pupil list first'); return; }
          if (csvPending(w.csv)) { toast('Choose "same" or "new" for every possible duplicate'); return; }
        }
        if (w.step < STEPS.length - 1) { w.step++; render(); return; }
        b.disabled = true;
        const pupils = w.pupilMode === 'carry' && w.pupilOv ? w.pupilOv.pupils.filter((p) => w.ticked.has(p.id)).map((p) => ({ pupilId: p.id, toKey: w.target[p.classId] })) : [];
        try {
          const r = await call('startYear', { requestId: newRequestId(), name: w.name, startsOn: w.startsOn || undefined, endsOn: w.endsOn || undefined,
            grades: w.grades.map((g) => ({ name: g.name.trim(), classes: g.classes.map((c) => ({ key: c.key, name: c.name.trim(), subjects: c.subjects })) })),
            carryOver: pupils.length ? { fromYearId: w.pupilFrom, pupils } : null,
            csvImport: w.pupilMode === 'csv' && w.csv.plan ? { text: w.csv.text, toKey: w.csvTo, decisions: w.csv.decisions } : undefined });
          const name = w.name;
          wiz = null; manage.ov = null;
          await reloadFromHost();
          toast(`${name} created${r.pupils ? ` with ${r.pupils} pupils` : ''}`);
          if (r.classId) await switchClass(r.classId, '#/dashboard');
          else location.hash = '#/manage?year=' + encodeURIComponent(r.id);
        } catch (e) { b.disabled = false; }
      }));
    },
  };

  // =============================================================================
  // History (Data & Backup → History, §8.3)
  // =============================================================================
  const HISTORY_TEXT = {
    workspace_setup: (d) => `Workspace set up: ${esc(d.year)}, ${esc(d.grade)}${d.class ? ' · ' + esc(d.class) : ''}, ${d.pupils} pupils`,
    year_created: (d) => `Academic year ${esc(d.name)} created${d.pupilsCarriedOver ? `, ${d.pupilsCarriedOver} pupils carried over` : ''}`,
    year_renamed: (d) => `Academic year renamed${d.from ? ` from ${esc(d.from)}` : ''}${d.to ? ` to ${esc(d.to)}` : ''}`,
    year_completed: (d) => `Academic year ${esc(d.name)} completed (${d.assessments} assessments, ${fmt(d.xp)} XP)`,
    year_reopened: (d) => `Academic year ${esc(d.name)} reopened${d.reason ? ': ' + esc(d.reason) : ''}`,
    pupils_carried_over: (d) => `${d.pupils} pupils carried over from ${esc(d.from)} to ${esc(d.to)}`,
    drafts_discarded: (d) => `Unsaved drafts discarded: ${(d.drafts || []).map(esc).join(', ')}`,
    scores_saved: (d) => `Scores saved for ${esc(d.assessment)} (${d.changes} change${d.changes === 1 ? '' : 's'})`,
    edit_in_reopened_year: (d) => `Correction in a reopened year: ${esc(d.assessment)} (${d.changed} changes)`,
    assessment_archived: (d) => `Assessment archived: ${esc(d.assessment)}`,
    assessment_restored: (d) => `Assessment restored: ${esc(d.assessment)}`,
    assessment_deleted: (d) => `Draft deleted: ${esc(d.assessment)}`,
    assessment_renamed: (d) => `Assessment renamed from ${esc(d.from)} to ${esc(d.to)}`,
    pupils_added: (d) => `${d.added} pupil${d.added === 1 ? '' : 's'} added to ${esc(d.class)}${d.skipped ? ` (${d.skipped} possible duplicates held back)` : ''}`,
    pupil_edited: () => 'Pupil details edited',
    migration_from_v1: () => 'Data updated from Classroom Quest 0.1 (the original file was kept)',
  };
  const history = {
    rows: null,
    html() {
      if (!this.rows) return pageHead('History', 'Loading…');
      const text = (r) => (HISTORY_TEXT[r.action] ? HISTORY_TEXT[r.action](r.details || {}) : esc(r.action.replace(/_/g, ' ')));
      return `${pageHead('History', 'Everything that changed your records, newest first. History is append-only and can\'t be edited.',
        '<a class="btn btn-ghost" href="#/data">← Data &amp; Backup</a>')}
        <section class="card no-pad"><table class="table history-table"><thead><tr><th>When</th><th>Year</th><th>What happened</th></tr></thead>
        <tbody>${this.rows.map((r) => `<tr data-action="${esc(r.action)}"><td class="nowrap">${fmtWhen(r.at)}</td><td>${esc(r.year || '—')}</td><td>${text(r)}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">Nothing yet.</td></tr>'}</tbody></table></section>`;
    },
    mount() {
      // Each visit reloads once; the render that follows the load keeps it.
      if (this.fresh) { this.fresh = false; return; }
      call('getHistory', { limit: 300 }).then((rows) => { this.rows = rows; this.fresh = true; render(); }).catch(() => {});
    },
  };

  function profileCard() {
    return `<section class="card">
      <h3>${icon('users')} Your profile</h3>
      <form class="row" data-act="profile">
        <label class="field grow"><span>Your name</span><input name="displayName" maxlength="80" value="${esc(state.classInfo.teacher)}" required></label>
        <label class="field grow"><span>School (optional)</span><input name="schoolName" maxlength="120" value="${esc(state.classInfo.school || '')}"></label>
        <div class="field actions"><button class="btn btn-ghost btn-sm" type="submit">Save profile</button></div>
      </form>
      <p class="muted small">This workspace belongs to this ${ACCOUNT}. Everyone who uses this ${ACCOUNT} shares it.</p>
    </section>`;
  }

  function gradeCard(g, ov) {
    const visible = g.classes.filter((c) => !c.archived);
    const single = visible.length === 1 && !visible[0].name;
    return `<section class="card grade-card">
      <div class="card-head"><h3>${icon('shield')} ${esc(g.name)}</h3>
        <span class="row-actions">
          <details class="mini"><summary>Rename</summary><form class="inline-form" data-act="rename-grade" data-id="${esc(g.id)}"><input name="name" maxlength="40" value="${esc(g.name)}" required aria-label="Grade name"><button class="btn btn-ghost btn-sm" type="submit">Save</button></form></details>
          <button type="button" class="link-btn" data-act="hide" data-kind="grade" data-id="${esc(g.id)}">Hide</button>
        </span></div>
      ${visible.map((c) => classRow(g, c, visible.length, ov.year.id)).join('')}
      <details class="mini add-section"><summary>+ Add a section to ${esc(g.name)}</summary>
        <form class="row" data-act="new-class" data-id="${esc(g.id)}">
          <label class="field grow"><span>New section name</span><input name="name" maxlength="60" placeholder="e.g. Galileo" required></label>
          ${single ? `<label class="field grow"><span>Name for the existing section</span><input name="firstClassName" maxlength="60" placeholder="e.g. Archimedes" required></label>` : ''}
          <div class="field actions"><button class="btn btn-ghost btn-sm" type="submit">Add section</button></div>
        </form>
        ${single ? '<p class="muted small">A grade with more than one section needs a name for every section, so they can be told apart.</p>' : ''}
      </details>
      ${g.classes.some((c) => c.archived) ? `<p class="muted small">Hidden sections: ${g.classes.filter((c) => c.archived).map((c) => `${esc(c.name || 'unnamed')} <button type="button" class="link-btn" data-act="unhide" data-kind="class" data-id="${esc(c.id)}">show again</button>`).join(' · ')}</p>` : ''}
    </section>`;
  }

  function classRow(g, c, siblings, yearId) {
    const subjects = c.subjects.filter((s) => !s.archived);
    return `<div class="class-row">
      <div class="class-head">
        <strong>${c.name ? esc(c.name) : '<span class="muted">No section name</span>'}</strong>
        <span class="muted small">${c.pupils} pupil${c.pupils === 1 ? '' : 's'}</span>
        <span class="row-actions">
          <a class="link" href="#/manage?year=${encodeURIComponent(yearId)}&class=${encodeURIComponent(c.id)}">Pupils</a>
          <button type="button" class="link-btn" data-act="open-class" data-id="${esc(c.id)}">Open class</button>
          <details class="mini"><summary>Rename</summary><form class="inline-form" data-act="rename-class" data-id="${esc(c.id)}"><input name="name" maxlength="60" value="${esc(c.name || '')}" ${siblings > 1 ? 'required' : ''} placeholder="${siblings > 1 ? 'Section name' : 'Blank is fine for a single section'}" aria-label="Section name"><button class="btn btn-ghost btn-sm" type="submit">Save</button></form></details>
          ${c.pupils === 0 ? `<button type="button" class="link-btn" data-act="hide" data-kind="class" data-id="${esc(c.id)}">Hide</button>` : ''}
        </span>
      </div>
      <div class="subject-chips">
        ${subjects.map((s) => `<span class="subj-chip">${esc(s.name)}<span class="muted small"> · ${s.assessments}</span>
          <details class="mini"><summary aria-label="Edit ${esc(s.name)}">✎</summary><form class="inline-form" data-act="rename-subject" data-id="${esc(s.id)}"><input name="name" maxlength="60" value="${esc(s.name)}" required aria-label="Subject name"><button class="btn btn-ghost btn-sm" type="submit">Save</button>
          <button type="button" class="link-btn" data-act="hide" data-kind="subject" data-id="${esc(s.id)}">Hide subject</button></form></details></span>`).join('')}
        <form class="inline-form" data-act="new-subject" data-id="${esc(c.id)}"><input name="name" maxlength="60" placeholder="+ Subject, e.g. Science ${esc((/\d+$/.exec(g.name) || [''])[0])}" required aria-label="New subject"><button class="btn btn-ghost btn-sm" type="submit">Add</button></form>
      </div>
      ${c.subjects.some((s) => s.archived) ? `<p class="muted small">Hidden subjects: ${c.subjects.filter((s) => s.archived).map((s) => `${esc(s.name)} <button type="button" class="link-btn" data-act="unhide" data-kind="subject" data-id="${esc(s.id)}">show again</button>`).join(' · ')}</p>` : ''}
    </div>`;
  }

  // =============================================================================
  // CSV pupil lists (M5, §7.3): a file or a pasted list → preview → review → import
  // =============================================================================
  const CSV_STATUS = {
    new: ['New', 'tag-green'], existing: ['Already here', 'tag-lvl'], duplicate: ['Possible duplicate', 'tag-gold'],
    enrolled: ['Already enrolled', 'tag-muted'], invalid: ['Invalid', 'tag-bad'],
  };
  const csvPending = (st) => (st.plan ? st.plan.rows.filter((r) => r.status === 'duplicate' && !st.decisions[r.row]).length : 0);
  function csvCount(st) {
    if (!st.plan) return 0;
    return st.plan.rows.filter((r) => r.status === 'new' || r.status === 'existing' || (r.status === 'duplicate' && st.decisions[r.row] === 'new')
      || (r.status === 'duplicate' && st.decisions[r.row] === 'same' && r.matchId && !r.matchClass)).length;
  }
  /** File picker or paste box, then the row-by-row preview. `st` = { text, plan, decisions, error }. */
  function csvBox(st, opts) {
    const p = st.plan;
    const detail = (r) => {
      if (r.status === 'invalid') return esc(r.reason);
      if (r.status === 'enrolled') return `Already in ${esc(r.className)} this year: skipped`;
      if (r.status === 'existing') return r.differences.length ? `Re-uses the existing pupil. Not changed: ${r.differences.map(esc).join('; ')}` : 'Re-uses the existing pupil';
      if (r.status === 'duplicate') return `Same name as ${esc(r.matchName)}${r.matchClass ? ` (in ${esc(r.matchClass)})` : ''}.
        <select data-csv-decide="${r.row}" aria-label="Row ${r.row}: same or new pupil"><option value="">Choose…</option>
        <option value="same" ${st.decisions[r.row] === 'same' ? 'selected' : ''}>Same pupil${r.matchClass ? ' (skip: already enrolled)' : r.matchId ? '' : ' (skip this row)'}</option>
        <option value="new" ${st.decisions[r.row] === 'new' ? 'selected' : ''}>New pupil</option></select>`;
      return '';
    };
    return `<div class="csv-box">
      <div class="row">
        <label class="field"><span>Pupil list file (.csv)</span><input type="file" accept=".csv,text/csv,text/plain" data-csv="file"></label>
        <span class="muted small">or</span>
        <label class="field grow"><span>Paste the list (first name, last name per line)</span><textarea rows="3" data-csv="text" placeholder="Ana,Santos">${esc(st.text || '')}</textarea></label>
        <div class="field actions"><button class="btn btn-ghost btn-sm" type="button" data-csv="preview">Preview</button></div>
      </div>
      <p class="muted small">Accepted: a pupil list exported from Classroom Quest, or a simple two-column file (first name, last name) with or without a header.
      Only names are read: no scores, XP or badges are ever imported, and existing pupils are never changed.</p>
      ${st.error ? `<div class="notice bad">${icon('shield')}<div>${esc(st.error)}</div></div>` : ''}
      ${p ? `<div class="csv-summary">${Object.entries(CSV_STATUS).filter(([k]) => p.counts[k]).map(([k, [label, cls]]) => `<span class="tag ${cls}">${p.counts[k]} ${label.toLowerCase()}${k === 'duplicate' && p.counts[k] > 1 ? 's' : ''}</span>`).join(' ')}
          <span class="muted small">(${p.format === 'versioned' ? 'Classroom Quest pupil list' : 'two-column list'})</span></div>
        <div class="table-wrap"><table class="table compact csv-preview"><thead><tr><th>Row</th><th>Name</th><th>Status</th><th>Details</th></tr></thead><tbody>
        ${p.rows.map((r) => `<tr data-row="${r.row}" data-status="${r.status}"><td>${r.row}</td><td>${esc(((r.first || '') + ' ' + (r.last || '')).trim() || '—')}</td>
          <td><span class="tag ${CSV_STATUS[r.status][1]}">${CSV_STATUS[r.status][0]}</span></td><td>${detail(r)}</td></tr>`).join('')}</tbody></table></div>
        ${opts.confirm ? `<div class="row-actions left"><button class="btn btn-primary btn-sm" type="button" data-csv="import" ${csvPending(st) || !csvCount(st) ? 'disabled' : ''}>Import ${csvCount(st)} pupil${csvCount(st) === 1 ? '' : 's'}</button>
          <button class="btn btn-ghost btn-sm" type="button" data-csv="clear">Cancel</button>
          ${csvPending(st) ? `<span class="muted small">Choose “same” or “new” for ${csvPending(st)} possible duplicate${csvPending(st) === 1 ? '' : 's'} first.</span>` : ''}</div>` : ''}` : ''}
    </div>`;
  }
  /** Wire a csvBox. classId: preview against that class's year (null = a year that doesn't exist yet). */
  function bindCsvBox(root, st, classId, onImport) {
    if (!root) return;
    const preview = async () => {
      st.error = null;
      try {
        const plan = await call('previewPupilImport', { classId, text: st.text || '' });
        if (plan.error) { st.plan = null; st.error = plan.error; } else { st.plan = plan; st.decisions = {}; }
      } catch (e) { st.plan = null; }
      render({ keepScroll: true });
    };
    const file = $('[data-csv="file"]', root);
    if (file) file.addEventListener('change', () => {
      const f = file.files && file.files[0];
      if (!f) return;
      if (f.size > 1024 * 1024) { st.plan = null; st.error = 'The file is larger than 1 MB. Is it a pupil list?'; render({ keepScroll: true }); return; }
      const rd = new FileReader();
      rd.onload = () => { st.text = String(rd.result || ''); preview(); };
      rd.readAsText(f, 'utf-8');
    });
    const ta = $('[data-csv="text"]', root);
    if (ta) ta.addEventListener('input', () => { st.text = ta.value; });
    root.addEventListener('click', async (ev) => {
      const b = ev.target.closest('[data-csv]');
      if (!b || b.tagName === 'INPUT' || b.tagName === 'TEXTAREA') return;
      if (b.dataset.csv === 'preview') preview();
      if (b.dataset.csv === 'clear') { Object.assign(st, { text: '', plan: null, decisions: {}, error: null }); render({ keepScroll: true }); }
      if (b.dataset.csv === 'import' && onImport) { b.disabled = true; try { await onImport(); } catch (e) { b.disabled = false; } }
    });
    root.addEventListener('change', (ev) => {
      const s = ev.target.closest('[data-csv-decide]');
      if (!s) return;
      if (s.value) st.decisions[s.dataset.csvDecide] = s.value; else delete st.decisions[s.dataset.csvDecide];
      render({ keepScroll: true });
    });
  }
  const manageCsv = {}; // per class: { open, text, plan, decisions, error }
  const csvStateFor = (classId) => (manageCsv[classId] = manageCsv[classId] || { open: false, text: '', plan: null, decisions: {}, error: null });

  function pupilsPanel(sel, ov, allClasses) {
    const here = ov.pupils.filter((p) => p.classId === sel.c.id && !p.left);
    const left = ov.pupils.filter((p) => p.classId === sel.c.id && p.left);
    const others = allClasses.filter((x) => x.c.id !== sel.c.id);
    const note = manageNote && manageNote.classId === sel.c.id ? manageNote : null;
    return `<section class="card" data-pupils-class="${esc(sel.c.id)}">
      <div class="card-head"><h3>${icon('users')} Pupils in ${esc(sel.label)}</h3>
        <span class="muted small">${here.length} pupil${here.length === 1 ? '' : 's'} · one section per pupil per year</span>
        ${here.length ? '<button type="button" class="btn btn-ghost btn-sm" data-csvx="class">Export this section (CSV)</button>' : ''}</div>
      ${here.some((p) => !p.look) ? `<div class="notice">${icon('users')}<div><strong>Choose each pupil's gender (girl or boy)</strong> so their hero looks like them. ${here.filter((p) => !p.look).length} still to choose in the Gender column.</div></div>` : ''}
      ${here.length ? `<div class="table-wrap"><table class="table pupil-table"><thead><tr><th>Pupil</th><th>Gender</th><th>Shown as</th><th>Actions</th></tr></thead><tbody>
        ${here.map((p) => `<tr>
          <td><span class="person"><span class="person-art">${A.character(p, summary(p.id).appearanceLevel || 1, { size: 32 })}</span>${esc(p.name)}</span></td>
          <td>${lookSelect(p, `data-look="${esc(p.id)}" aria-label="Gender of ${esc(p.name)}" class="look-select"`)}</td>
          <td>${esc(p.displayName)}</td>
          <td><span class="row-actions left">
            <details class="mini"><summary>Edit</summary><form class="row" data-act="edit-pupil" data-id="${esc(p.id)}">
              <label class="field"><span>First name</span><input name="firstName" maxlength="60" value="${esc(p.firstName)}" required></label>
              <label class="field"><span>Last name</span><input name="lastName" maxlength="60" value="${esc(p.lastName)}"></label>
              <label class="field"><span>Shown on the projector as</span><input name="displayName" maxlength="60" value="${esc(p.displayName)}" required></label>
              <label class="field"><span>Hair</span>${hairSelect(p, 'name="hairStyle"')}</label>
              <div class="field actions"><button class="btn btn-ghost btn-sm" type="submit">Save</button></div></form></details>
            ${others.length ? `<details class="mini"><summary>Move</summary><form class="inline-form" data-act="move-pupil" data-id="${esc(p.id)}">
              <select name="toClassId" aria-label="Move to section">${others.map((x) => `<option value="${esc(x.c.id)}">${esc(x.label)}</option>`).join('')}</select>
              <button class="btn btn-ghost btn-sm" type="submit">Move</button></form></details>` : ''}
            <button type="button" class="link-btn" data-act="leave" data-id="${esc(p.id)}">Remove from section</button>
          </span></td></tr>`).join('')}
      </tbody></table></div>` : '<p class="muted">No pupils in this section yet.</p>'}
      <form class="add-pupils" data-act="add-pupils">
        <label class="field"><span>Add pupils (one name per line; paste from a spreadsheet is fine)</span>
          <textarea name="names" rows="4" placeholder="First and last name, for example&#10;Ana Santos"></textarea></label>
        <div class="row"><button class="btn btn-primary btn-sm" type="submit">Add pupils</button></div>
      </form>
      <details class="mini csv-import" data-csv-root="${esc(sel.c.id)}" ${csvStateFor(sel.c.id).open ? 'open' : ''}><summary>Import a pupil list (CSV)…</summary>
        ${csvBox(csvStateFor(sel.c.id), { confirm: true })}</details>
      ${note ? `<div class="notice warn">${icon('users')}<div><strong>Not added, because a pupil with the same name is already enrolled this year:</strong> ${note.skipped.map(esc).join(', ')}.
        If these are different pupils, add them anyway. <div class="row"><button type="button" class="btn btn-ghost btn-sm" data-act="add-anyway">Add them anyway</button>
        <button type="button" class="link-btn" data-act="dismiss-note">Dismiss</button></div></div></div>` : ''}
      ${ov.notEnrolled.length ? `<form class="inline-form" data-act="enroll-existing"><label class="field"><span>Add a pupil from another year</span>
        <select name="pupilId">${ov.notEnrolled.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select></label>
        <button class="btn btn-ghost btn-sm" type="submit">Add to ${esc(sel.label)}</button></form>` : ''}
      ${left.length ? `<h4 class="muted small">Removed from this section this year (records kept)</h4><ul class="backup-list">${left.map((p) =>
        `<li><span>${esc(p.name)}</span><button type="button" class="btn btn-ghost btn-sm" data-act="rejoin" data-id="${esc(p.id)}">Add back</button></li>`).join('')}</ul>` : ''}
    </section>`;
  }

  // ---- Router -------------------------------------------------------------------
  const routes = { dashboard, scores, rewards, heroes, grades, display, data, setup, migrate, manage, year: yearscreen, newyear, history };
  const NAV_OF = { year: 'manage', newyear: 'manage', history: 'data' }; // sub-screens highlight their parent
  function parseHash() {
    if (startup && startup.state === 'setup') return { name: 'setup', arg: null, query: new URLSearchParams() };
    if (startup && startup.state === 'migration') return { name: 'migrate', arg: null, query: new URLSearchParams() };
    const h = location.hash.replace(/^#\/?/, '');
    const [path, q] = h.split('?');
    const [name, arg] = path.split('/');
    if (IS_DISPLAY_WINDOW) return { name: 'display', arg: null, query: new URLSearchParams() };
    return { name: routes[name] ? name : 'dashboard', arg, query: new URLSearchParams(q || '') };
  }
  function render(opts) {
    cleanups.forEach((f) => f()); cleanups = [];
    const r = parseHash();
    const y = window.scrollY;
    document.body.classList.toggle('mode-display', r.name === 'display');
    document.body.classList.toggle('mode-setup', r.name === 'setup' || r.name === 'migrate');
    paintContext();
    paintContextBar();
    paintGlobalBanner();
    document.body.classList.toggle('year-completed', !!(state && state.context && state.context.yearStatus === 'completed'));
    $$('.nav a').forEach((a) => a.classList.toggle('active', a.dataset.route === (NAV_OF[r.name] || r.name)));
    const view = $('#view');
    view.innerHTML = routes[r.name].html(r);
    if (routes[r.name].mount) routes[r.name].mount(r);
    if (opts && opts.keepScroll) window.scrollTo(0, y);
    else if (!(r.name === 'heroes' && r.arg)) window.scrollTo(0, 0);
    document.title = { dashboard: 'Dashboard', scores: 'Score Entry', rewards: 'Automatic Rewards', heroes: 'Heroes', display: 'Classroom Display', data: 'Data & Backup', setup: 'Welcome', migrate: 'Update your data', manage: 'Classes & Pupils', year: 'Academic Year', newyear: 'New Academic Year', history: 'History' }[r.name] + ' · Classroom Quest';
  }

  window.addEventListener('hashchange', () => render());
  document.addEventListener('DOMContentLoaded', async () => {
    $('#nav-icons').querySelectorAll('[data-ic]').forEach((el) => { el.innerHTML = icon(el.dataset.ic); });
    $('#brand-art').innerHTML = A.character({ archetype: 'mage', skin: 2, hair: '#2e1c12', hairStyle: 2 }, 7, { size: 44 });
    if (!host) { $('#view').innerHTML = '<section class="setup"><h1>Classroom Quest</h1><p>Please open Classroom Quest from its desktop shortcut.</p></section>'; return; }
    // In the app, "Classroom Display" opens the separate projector window.
    if (host.openDisplay && !IS_DISPLAY_WINDOW) {
      document.addEventListener('click', (ev) => {
        const a = ev.target.closest('a[href="#/display"]');
        if (!a) return;
        ev.preventDefault();
        host.openDisplay();
      });
    }
    // Another window saved: reload. Don't re-render mid-typing in score entry.
    if (host.onChanged) {
      host.onChanged(async () => {
        startup = await host.startup();
        if (startup.state === 'ready') await reloadFromHost();
        if (parseHash().name !== 'scores') render({ keepScroll: true });
        if (!IS_DISPLAY_WINDOW) refreshBackupInfo();
      });
    }

    if (host.onUpdate && !IS_DISPLAY_WINDOW) host.onUpdate((st) => { updateInfo = Object.assign({}, updateInfo || {}, { state: st }); paintGlobalBanner(); });

    startup = await host.startup();
    if (startup.state === 'ready') { await reloadFromHost(); if (!IS_DISPLAY_WINDOW) await refreshBackupInfo(); }
    render();
    refreshUpdateInfo();
  });
  /** Sidebar: which year and class is open. */
  function paintContext() {
    const el = $('#brand-context');
    if (!el) return;
    el.textContent = state && startup && startup.state === 'ready'
      ? state.context.yearName + ' · ' + state.classInfo.name + (state.context.yearStatus === 'completed' ? ' (completed)' : '') : '';
  }
  // Exposed for debugging in the console.
  window.CQ = { get state() { return state; }, get display() { return dd; }, render };
})();
