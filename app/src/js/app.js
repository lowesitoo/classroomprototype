/*
 * Screens + hash router. Every screen is a pair of functions:
 *   html(route) -> string     mount(route) -> wires events (optional)
 * All data lives in `state` (in memory, mirrored to localStorage).
 */
(function () {
  'use strict';
  const E = window.Engine, A = window.Art, D = window.Data;
  const STORE_KEY = 'classroom-quest-demo-v1';
  const ACH = Object.fromEntries(E.ACHIEVEMENTS.map((a) => [a.id, a]));
  const STAGE_LEVELS = E.STAGES.map((s) => s.minLevel);

  const IS_DISPLAY_WINDOW = new URLSearchParams(location.search).get('window') === 'display';

  let state = null;
  let cleanups = [];

  // ---- persistence ------------------------------------------------------------
  // In the desktop app, window.cq (electron/preload.js) saves to the local SQLite file.
  // Opened in a plain browser (for development), it falls back to localStorage.
  const browserHost = {
    desktop: false,
    load: async () => {
      try { const s = JSON.parse(localStorage.getItem(STORE_KEY)); return s && s.version === 1 ? s : null; } catch (e) { return null; }
    },
    save: async (s) => { try { localStorage.setItem(STORE_KEY, JSON.stringify(s)); } catch (e) { /* in-memory only */ } return true; },
    resetDemo: async () => confirm('Reset the demo? All saved scores and rewards will be discarded.'),
  };
  const host = window.cq || browserHost;

  // Routine saves send only what changed (js/persistence.js); new ledger rows and
  // save reports are appended automatically.
  const tracker = window.Persistence.createTracker();
  function markSaved() { tracker.markSaved(state); }

  /**
   * Save changes. spec: { students:[…], assessments:[…], results:[assessmentId…], kv:[key…], quiet }
   * quiet = don't make other windows reload (draft autosave).
   */
  function persist(spec) {
    if (!host.savePatch) return host.save(state).catch((e) => toast('Could not save to this computer: ' + e.message));
    const { patch, previous } = tracker.build(state, spec);
    return host.savePatch(patch).catch((e) => {
      tracker.rewind(previous); // re-sent next time; ledger and achievement inserts are idempotent
      toast('Could not save to this computer: ' + e.message);
    });
  }
  async function resetDemo() {
    if (!(await host.resetDemo())) return;
    state = D.buildSeedState();
    await host.save(state);
    markSaved();
    location.hash = '#/dashboard';
    render();
    toast('Demo data reset');
  }
  async function exportBackup() {
    const r = await host.exportBackup();
    if (r.ok) { toast('Backup saved'); render({ keepScroll: true }); }
  }
  async function reloadFromHost() {
    state = await host.load();
    if (!state) { state = D.buildSeedState(); await host.save(state); }
    markSaved();
  }

  // ---- helpers ----------------------------------------------------------------
  const $ = (sel, el) => (el || document).querySelector(sel);
  const $$ = (sel, el) => Array.from((el || document).querySelectorAll(sel));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (n) => Number(n).toLocaleString('en-US');
  const signed = (n) => (n > 0 ? '+' : n < 0 ? '−' : '±') + fmt(Math.abs(n));
  const student = (id) => state.students.find((s) => s.id === id);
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
  function termXp() { return state.ledger.reduce((n, e) => (isCarry(e) ? n : n + e.xp), 0); }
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
    html() {
      const ci = state.classInfo;
      const sums = state.students.map((s) => summary(s.id));
      const avgLevel = sums.reduce((n, x) => n + x.level, 0) / sums.length;
      const since = periodStart();
      const badgeCount = Object.values(state.achievements).reduce((n, o) => n + Object.keys(o).length, 0);
      const txp = termXp();
      const questPct = Math.min(100, Math.round((txp / ci.quest.goal) * 100));
      const pending = state.assessments.filter((a) => !a.finalized);
      const recent = state.assessments.filter((a) => a.finalized).sort(E.byDate).reverse().slice(0, 5);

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
      ${pageHead(`Good morning, ${esc(ci.teacher)}`, `${esc(ci.name)} · ${esc(ci.term)} · ${state.students.length} pupils`,
        `<a class="btn btn-ghost" href="#/display">${icon('screen')} Classroom display</a><a class="btn btn-primary" href="#/scores">${icon('quill')} Enter scores</a>`)}
      ${backupDue() ? `<div class="notice warn">${icon('shield')}<div><strong>Back up your class.</strong> Last backup to a file: ${lastBackupText()}. <a class="link" href="#/data">Go to Data &amp; Backup →</a></div></div>` : ''}

      <section class="hero-banner">
        <div class="hero-text">
          <span class="eyebrow">Class Quest</span>
          <h2>${esc(ci.quest.name)}</h2>
          <p>Every pupil's XP this quarter powers the class goal. Reward: <strong>${esc(ci.quest.reward)}</strong>.</p>
          <div class="quest-bar" role="progressbar" aria-valuenow="${questPct}" aria-valuemin="0" aria-valuemax="100" aria-label="Class quest progress"><div style="width:${questPct}%"></div><span>${fmt(txp)} / ${fmt(ci.quest.goal)} XP · ${questPct}%</span></div>
        </div>
        <div class="hero-party">${state.students.slice().sort((a, b) => summary(b.id).level - summary(a.id).level).slice(0, 5).map((s, i) => `<div class="party-${i}">${charOf(s, 96)}</div>`).join('')}</div>
      </section>

      <section class="stat-row">
        ${statCard('users', 'Pupils', state.students.length, 'in ' + esc(ci.name))}
        ${statCard('shield', 'Average level', avgLevel.toFixed(1), sums.filter((x) => x.level >= 5).length + ' pupils at Level 5+')}
        ${statCard('gem', 'XP earned this quarter', fmt(txp), fmt(state.students.reduce((n, s) => n + recentXp(s.id, since), 0)) + ' in the last 14 days')}
        ${statCard('badge', 'Badges earned', badgeCount, 'across ' + E.ACHIEVEMENTS.length + ' achievement types')}
      </section>

      <div class="grid-2">
        <section class="card">
          <div class="card-head"><h3>${icon('quill')} Quick score entry</h3><a href="#/scores?new=1" class="link">+ Quick assessment</a></div>
          ${pending.length ? `<ul class="pending-list">${pending.map((a) => `
            <li><div><strong>${esc(a.title)}</strong><div class="muted small">${subjectChip(a.subject)} ${esc(a.category)} · ${a.kind === 'activity' ? 'completion' : 'out of ' + a.max} · ${fmtDate(a.date + 'T12:00:00')}</div></div>
            <a class="btn btn-primary btn-sm" href="#/scores?a=${a.id}">Enter ${a.kind === 'activity' ? 'completion' : 'scores'} →</a></li>`).join('')}</ul>`
            : '<p class="muted">Everything is entered. Create a quick assessment to add more.</p>'}
        </section>
        <section class="card">
          <div class="card-head"><h3>${icon('spark')} Recent level-ups &amp; achievements</h3><a href="#/rewards" class="link">Reward log →</a></div>
          <ul class="feed">${feedItems(7).join('') || '<li class="muted">Nothing yet.</li>'}</ul>
        </section>
      </div>

      <section class="card">
        <div class="card-head"><h3>${icon('scroll')} Recent assessments</h3><span class="muted small">Class averages are teacher-only and never shown on the display.</span></div>
        <table class="table"><thead><tr><th>Assessment</th><th>Subject</th><th>Date</th><th>Entered</th><th>Class avg</th><th></th></tr></thead><tbody>
        ${recent.map((a) => {
          const res = state.results[a.id] || {};
          const done = Object.values(res).filter((r) => (a.kind === 'activity' ? r.status === 'done' : E.SCORED.has(r.status))).length;
          const pcts = Object.values(res).filter((r) => E.SCORED.has(r.status) && r.score != null).map((r) => E.pct(r.score, a.max));
          const avg = pcts.length ? pcts.reduce((x, y) => x + y, 0) / pcts.length : null;
          return `<tr><td><strong>${esc(a.title)}</strong></td><td>${subjectChip(a.subject)}</td><td>${fmtDate(a.date + 'T12:00:00')}</td>
            <td>${done}/${state.students.length}</td>
            <td>${a.kind === 'activity' ? '<span class="muted">completion</span>' : avg == null ? '—' : `<div class="mini-bar"><div style="width:${Math.round(avg * 100)}%"></div></div> ${E.fmtPct(avg)}`}</td>
            <td><a class="link" href="#/scores?a=${a.id}">Edit</a></td></tr>`;
        }).join('')}
        </tbody></table>
      </section>

      <div class="grid-3">
        <section class="card">
          <h3>${icon('star')} Academic excellence</h3><p class="muted small">Highest average over each pupil's last 3 assessments.</p>
          <ul class="people">${excellence.map((x) => personRow(x.s, `<span class="pill pill-gold">${E.fmtPct(x.avg)}</span>`)).join('')}</ul>
        </section>
        <section class="card">
          <h3>${icon('up')} Most improved</h3><p class="muted small">Latest 2 results vs. first 2 this quarter.</p>
          <ul class="people">${improved.map((x) => personRow(x.s, `<span class="pill pill-green">+${Math.round(x.gain * 100)} pts</span>`)).join('') || '<li class="muted">No big jumps yet.</li>'}</ul>
        </section>
        <section class="card card-private">
          <h3>${icon('eye')} Check in with <span class="tag-private">Only visible to you</span></h3><p class="muted small">Make-ups and support flags. Never shown to the class.</p>
          <ul class="people">${checkIn.slice(0, 4).map((x) => personRow(x.s, '', x.why)).join('') || '<li class="muted">No flags right now.</li>'}</ul>
        </section>
      </div>`;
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

  const scores = {
    html(route) {
      const pendingFirst = state.assessments.filter((x) => !x.finalized);
      const aId = route.query.get('a') || (pendingFirst[0] || state.assessments[state.assessments.length - 1]).id;
      const a = assessment(aId) || pendingFirst[0];
      this.aId = a.id;
      const draft = getDraft(a);
      const statuses = a.kind === 'activity' ? E.ACTIVITY_STATUSES : E.SCORE_STATUSES;
      const opts = (list) => list.map((x) => `<option value="${x.id}" ${x.id === a.id ? 'selected' : ''}>${esc(x.title)}${x.finalized ? '' : ' — new'}</option>`).join('');
      const saved = state.assessments.filter((x) => x.finalized).sort(E.byDate).reverse();
      const hasDemo = !!state.demoScores[a.id] && !a.finalized;
      const showNew = route.query.get('new') === '1';

      return `
      ${pageHead('Quick Score Entry', 'One grid for the whole class. Type a score, press <kbd>Enter</kbd> to move down. Rewards preview as you type.')}
      <section class="card entry-head">
        <div class="field grow"><label for="as-select">Assessment</label>
          <select id="as-select"><optgroup label="Waiting for scores">${opts(pendingFirst)}</optgroup><optgroup label="Saved — open to correct">${opts(saved)}</optgroup></select></div>
        <div class="field"><label>Subject</label><div class="static">${subjectChip(a.subject)} ${esc(a.category)}</div></div>
        <div class="field"><label>Date</label><div class="static">${fmtDate(a.date + 'T12:00:00')}</div></div>
        ${a.kind === 'activity' ? `<div class="field"><label>Type</label><div class="static">Completion · +${E.RULES.activityXp} XP each</div></div>`
          : `<div class="field"><label for="max-in">Max score</label><input id="max-in" type="number" min="1" step="1" value="${draft.max}" ${a.finalized ? 'disabled title="Locked after saving to keep past rewards comparable"' : ''}><div class="err" id="max-err"></div></div>`}
        <div class="field actions">
          ${hasDemo ? '<button class="btn btn-ghost btn-sm" id="fill-demo" type="button">Fill demo scores</button>' : ''}
          <button class="btn btn-ghost btn-sm" id="new-toggle" type="button">+ Quick assessment</button>
        </div>
      </section>

      <form class="card quick-new ${showNew ? '' : 'hidden'}" id="quick-new">
        <h3>New quick assessment</h3>
        <div class="row">
          <div class="field grow"><label for="qn-title">Title</label><input id="qn-title" required placeholder="e.g. Filipino Quiz 2 · Pandiwa"></div>
          <div class="field"><label for="qn-subj">Subject</label><select id="qn-subj"><option>Math</option><option>English</option><option>Science</option><option>Filipino</option></select></div>
          <div class="field"><label for="qn-cat">Category</label><input id="qn-cat" value="Quiz" required></div>
          <div class="field"><label for="qn-kind">Type</label><select id="qn-kind"><option value="score">Scored</option><option value="activity">Completion</option></select></div>
          <div class="field"><label for="qn-max">Max</label><input id="qn-max" type="number" min="1" value="20"></div>
          <div class="field actions"><button class="btn btn-primary btn-sm" type="submit">Create</button></div>
        </div>
        <p class="muted small">Assessments with the same subject and category are treated as comparable for improvement bonuses.</p>
      </form>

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
      </div>`;
    },

    mount() {
      const a = assessment(this.aId);
      let draft = getDraft(a);
      const saved = a.finalized ? savedRewards(a) : {};
      const table = $('#entry-table');
      const rows = $$('tbody tr', table);

      function store() { draft.dirty = true; state.drafts[a.id] = draft; persist({ kv: ['drafts'], quiet: true }); }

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
      $('#new-toggle').addEventListener('click', () => { $('#quick-new').classList.toggle('hidden'); $('#qn-title').focus(); });
      $('#quick-new').addEventListener('submit', (ev) => {
        ev.preventDefault();
        const kind = $('#qn-kind').value;
        const max = Number($('#qn-max').value);
        if (kind === 'score' && !(max > 0 && Number.isInteger(max))) { toast('Max score must be a whole number above 0'); return; }
        const id = 'q' + Date.now().toString(36);
        const created = { id, title: $('#qn-title').value.trim(), subject: $('#qn-subj').value, category: $('#qn-cat').value.trim() || 'Quiz',
          kind, max: kind === 'score' ? max : undefined, date: new Date().toISOString().slice(0, 10), finalized: false, pending: true };
        state.assessments.push(created);
        persist({ assessments: [created] });
        location.hash = '#/scores?a=' + id;
      });
      const fill = $('#fill-demo');
      if (fill) fill.addEventListener('click', () => {
        const demo = state.demoScores[a.id];
        for (const sid of Object.keys(demo)) draft.rows[sid] = { status: demo[sid].status, raw: demo[sid].score != null ? String(demo[sid].score) : '' };
        store(); paint();
        toast('Demo scores filled — review, then save');
      });
      $('#save-btn').addEventListener('click', () => {
        const batch = saveResults(a, draft);
        location.hash = '#/rewards/' + batch.id;
      });

      paint();
      // Focus the first pupil now. (A delayed focus could fire after the teacher had already
      // moved down the grid and pull focus back to row 1 — the intermittent journey failure.)
      if (!a.finalized && !table.contains(document.activeElement)) focusRow(0);
    },
  };

  /** Commit a draft to results and run the reward engine. */
  function saveResults(a, draft) {
    a = assessment(a.id); // state may have been reloaded since the screen opened
    const wasFinal = a.finalized;
    const { results, blank } = draftResults(a, draft);
    const previousSids = Object.keys(state.results[a.id] || {});
    state.results[a.id] = results;
    a.finalized = true;
    a.pending = false;
    if (a.kind === 'score') a.max = draft.max;
    // Only pupils with a result in this assessment (now or before) can be affected.
    const batch = E.reconcile(state, { label: a.title, assessmentId: a.id }, E.scopeFor(state, a.id, previousSids));
    batch.live = true;
    batch.mode = !wasFinal ? 'first' : batch.entries.length ? 'correction' : 'resave';
    batch.blank = blank;
    state.lastBatchId = batch.id;
    delete state.drafts[a.id];
    persist({ assessments: [a], results: [a.id], kv: ['peak', 'lastBatchId', 'drafts'] });
    return batch;
  }

  // =============================================================================
  // 3. Automatic Rewards
  // =============================================================================
  const rewards = {
    html(route) {
      const live = state.batches.filter((b) => b.live);
      const batch = state.batches.find((b) => b.id === route.arg) || live[live.length - 1];
      if (!batch) return this.empty();
      const a = assessment(batch.assessmentId);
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
              <div class="lu-art"><div class="lu-before">${A.character(s, l.from, { size: 70 })}<span>Lv ${l.from}</span></div><span class="lu-arrow">➜</span><div class="lu-after">${A.character(s, l.to, { size: 92 })}<span>Lv ${l.to}</span></div></div>
              <div><strong>${esc(s.name)}</strong><div class="muted small">${esc(l.title)}</div>${un.map((u) => `<span class="tag ${u.item.major ? 'tag-violet' : 'tag-gold'}">✦ ${esc(u.item.name)}</span>`).join(' ')}</div></div>`;
          }).join('')}</div>` : '<p class="muted">No level changes in this save.</p>'}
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
        <h2>No results saved in this session yet</h2>
        <p class="muted">Save Math Quiz 4 to watch the engine award XP, detect improvements, unlock badges, and level pupils up.</p>
        <div class="row center">
          <button class="btn btn-primary btn-lg" id="run-demo" type="button">Run the demo save</button>
          <a class="btn btn-ghost btn-lg" href="#/scores?a=mq4">Enter the scores myself</a>
        </div>
      </section>
      ${rulesCard()}`;
    },

    mount(route) {
      const run = $('#run-demo');
      if (run) run.addEventListener('click', () => {
        const a = assessment('mq4');
        const draft = getDraft(a);
        const demo = state.demoScores.mq4;
        for (const sid of Object.keys(demo)) draft.rows[sid] = { status: demo[sid].status, raw: String(demo[sid].score) };
        const b = saveResults(a, draft);
        location.hash = '#/rewards/' + b.id;
      });
      const resave = $('#resave');
      if (resave) resave.addEventListener('click', () => {
        const live = state.batches.filter((b) => b.live);
        const cur = state.batches.find((b) => b.id === route.arg) || live[live.length - 1];
        const a = assessment(cur.assessmentId);
        const draft = getDraft(a);
        const b = saveResults(a, draft);
        location.hash = '#/rewards/' + b.id;
        toast(b.entries.length ? 'Saved' : 'No duplicate rewards granted');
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

  // =============================================================================
  // 4. Character Progression
  // =============================================================================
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
      <div class="evo-legend card">
        <span class="muted small">Evolution stages</span>
        ${E.STAGES.map((st) => `<div class="evo-mini">${A.character(state.students[2], st.minLevel, { size: 46 })}<span>Lv ${st.minLevel}<br><strong>${esc(st.name)}</strong></span></div>`).join('<span class="evo-arrow">›</span>')}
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
            <div class="hc-art">${charOf(s, 118)}</div>
            <div class="hc-name">${esc(s.name)}</div>
            <div class="hc-title">${esc(sm.title)} · ${A.ARCH[s.archetype].name}</div>
            ${xpBar(sm, { compact: true })}
            <div class="hc-badges">${ids.slice(-5).map((id) => A.badge(ACH[id], { size: 24 })).join('')}${ids.length > 5 ? `<span class="more">+${ids.length - 5}</span>` : ''}</div>
            <div class="hc-tags">${tags.map((t) => `<span class="tag tag-${t[0]}">${t[1]}</span>`).join('')}</div>
          </a>`;
        }).join('')}
      </section>
      ${detail ? this.detail(detail) : ''}`;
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
            ${charOf(s, 210, { title: s.name })}
            <h2 id="m-title">${esc(s.name)}</h2>
            <div class="m-title">${A.levelShield(sm.level, 30)} <span>Level ${sm.level} · ${esc(sm.title)}</span></div>
            ${xpBar(sm, { big: true })}
            <div class="m-stats"><span>${xpTag(sm.xp)}</span><span>${goldTag(sm.gold)} gold</span></div>
            <label class="field"><span class="muted small">Character (teacher-assigned)</span>
              <select id="arch-select">${Object.entries(A.ARCH).map(([k, v]) => `<option value="${k}" ${k === s.archetype ? 'selected' : ''}>${v.name}</option>`).join('')}</select></label>
          </div>
          <div class="m-body">
            <h3>Evolution</h3>
            <div class="evo-track">${STAGE_LEVELS.map((lv, i) => {
              const unlocked = sm.appearanceLevel >= lv;
              return `<div class="evo-step ${unlocked ? 'on' : ''} ${sm.stage === i ? 'current' : ''}">${A.character(s, lv, { size: 66, locked: !unlocked })}<span>Lv ${lv}</span><strong>${esc(E.STAGES[i].name)}</strong>${unlocked ? '' : '<em>🔒 locked</em>'}</div>`;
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
        $('#arch-select').addEventListener('change', (ev) => {
          student(route.arg).archetype = ev.target.value;
          persist({ students: [student(route.arg)] }); render();
        });
        $('.modal-close').focus();
      }
    },
  };

  // =============================================================================
  // 5. Classroom Display Mode
  // =============================================================================
  const display = {
    html() {
      const ci = state.classInfo;
      const opt = state.display;
      const nm = (s) => displayName(s, opt.names);
      const since = periodStart();
      const txp = termXp();
      const questPct = Math.min(100, Math.round((txp / ci.quest.goal) * 100));

      const celebrations = this.celebrations();
      const rising = state.students.map((s) => ({ s, m: growthMoments(s.id, since) })).filter((x) => x.m.length).slice(0, 5);
      const badgeWall = {};
      state.batches.filter((b) => Date.parse(b.at) >= since).forEach((b) => b.achievements.forEach((x) => {
        if (x.id === 'century' || x.id === 'first_steps') return;
        (badgeWall[x.id] = badgeWall[x.id] || new Set()).add(x.sid);
      }));
      const excellence = state.students.filter((s) => { const v = avgRecent(s.id); return v != null && v >= 0.9; });
      const leaders = state.students.map((s) => ({ s, xp: recentXp(s.id, since) })).sort((a, b) => b.xp - a.xp).slice(0, 5);
      const topXp = Math.max(1, leaders[0] ? leaders[0].xp : 1);

      return `
      <div class="display">
        <div class="d-stars" aria-hidden="true"></div>
        <header class="d-head">
          <div class="d-crest">${A.star(20, 20, 18, '#f5c542').replace('<polygon', '<svg viewBox="0 0 40 40" width="46" height="46"><polygon') + '</svg>'}</div>
          <div><h1>${esc(ci.name)}</h1><p>Our adventure this quarter</p></div>
          <div class="d-quest">
            <div class="d-quest-top"><span>Class Quest · <strong>${esc(ci.quest.name)}</strong></span><span>${questPct}%</span></div>
            <div class="d-quest-bar"><div style="width:${questPct}%"></div></div>
            <div class="d-quest-foot">Together: ${fmt(txp)} / ${fmt(ci.quest.goal)} XP · Reward: ${esc(ci.quest.reward)}</div>
          </div>
        </header>

        <main class="d-grid ${opt.leaderboard ? '' : 'no-lb'}">
          <section class="d-panel d-spot">
            <h2>${icon('spark')} Level-Up Celebrations</h2>
            ${celebrations.length ? `<div class="spot-stage">${celebrations.map((c, i) => {
              const s = student(c.sid);
              return `<div class="spot-slide ${i === 0 ? 'on' : ''}">
                <div class="spot-art">${A.character(s, c.to, { size: 250 })}</div>
                <div class="spot-text"><div class="spot-name">${esc(nm(s)) || 'A hero'}</div>
                <div class="spot-level">${A.levelShield(c.to, 54)} Level ${c.to}</div><div class="spot-title">${esc(c.title)}</div>
                ${c.unlock ? `<div class="spot-unlock">✦ New look: ${esc(c.unlock)}</div>` : ''}</div></div>`;
            }).join('')}</div><div class="spot-dots">${celebrations.map((_, i) => `<span class="${i === 0 ? 'on' : ''}"></span>`).join('')}</div>`
              : '<p class="d-empty">Level-ups will appear here.</p>'}
          </section>

          <section class="d-panel d-rise">
            <h2>${icon('up')} Rising Stars</h2>
            <p class="d-sub">Personal growth this fortnight</p>
            <ul class="d-list">${rising.map((x) => `<li>${charOf(x.s, 54)}<span class="d-nm">${esc(nm(x.s)) || '&nbsp;'}</span>${x.m.map((m) => `<span class="d-tag ${m.startsWith('P') ? 'gold' : 'green'}">${m.startsWith('P') ? '★' : '↑'} ${esc(m)}</span>`).join('')}</li>`).join('') || '<li class="d-empty">Keep going — growth shows up here!</li>'}</ul>
          </section>

          <section class="d-panel d-badges">
            <h2>${icon('badge')} New Badges</h2>
            <div class="d-badge-wall">${Object.entries(badgeWall).map(([id, set]) => `<div class="d-badge">${A.badge(ACH[id], { size: 64 })}<strong>${esc(ACH[id].name)}</strong><span>${set.size} hero${set.size > 1 ? 'es' : ''}</span></div>`).join('') || '<p class="d-empty">Badges appear here.</p>'}</div>
          </section>

          <section class="d-panel d-excel">
            <h2>${icon('star')} Hall of Excellence</h2>
            <p class="d-sub">Outstanding work on recent quests</p>
            <div class="d-excel-row">${excellence.map((s) => `<div class="d-ex">${charOf(s, 64)}<span>${esc(nm(s))}</span></div>`).join('')}</div>
          </section>

          ${opt.leaderboard ? `<section class="d-panel d-lb">
            <h2>${icon('crown')} Quest Leaders</h2>
            <p class="d-sub">XP earned in the last 14 days — everyone's XP counts toward the Class Quest</p>
            <ol class="d-lb-list">${leaders.map((x, i) => `<li><span class="d-rank r${i + 1}">${i + 1}</span>${charOf(x.s, 46)}<span class="d-nm">${esc(nm(x.s)) || 'Hero'}</span><span class="d-lb-bar"><span style="width:${Math.round((x.xp / topXp) * 100)}%"></span></span><span class="d-lb-xp">${fmt(x.xp)} XP</span></li>`).join('')}</ol>
          </section>` : ''}
        </main>

        <footer class="d-party" aria-label="Our guild">
          ${state.students.slice().sort((a, b) => a.name.localeCompare(b.name)).map((s) => `<div class="d-member">${charOf(s, 64)}<span class="d-mlvl">Lv ${summary(s.id).level}</span><span class="d-mname">${esc(nm(s))}</span></div>`).join('')}
        </footer>

        <div class="d-controls" role="toolbar" aria-label="Teacher display controls">
          <button type="button" id="dc-lb" aria-pressed="${opt.leaderboard}">${icon('crown')} Leaderboard: ${opt.leaderboard ? 'On' : 'Off'}</button>
          <button type="button" id="dc-names">${icon('eye')} Names: ${({ full: 'Full', short: 'First + initial', none: 'Hidden' })[opt.names]}</button>
          <button type="button" id="dc-cele">${icon('spark')} Celebrate</button>
          <button type="button" id="dc-fs">${icon('screen')} Full screen</button>
          <a href="#/dashboard" class="dc-exit">✕ Exit</a>
        </div>
        <div id="celebrate"></div>
      </div>`;
    },

    // Latest level-ups first: from the newest saves, falling back to recent history.
    celebrations() {
      const out = [];
      for (const b of state.batches.slice().reverse()) {
        if (b.id === 'b1') continue;
        for (const l of b.levelUps) {
          if (out.some((x) => x.sid === l.sid)) continue;
          const u = b.unlocks.filter((x) => x.sid === l.sid).pop();
          out.push({ sid: l.sid, to: l.to, title: l.title, unlock: u ? u.item.name : null, batch: b.id });
        }
        if (out.length >= 6) break;
      }
      return out;
    },

    mount() {
      const opt = state.display;
      $('#dc-lb').addEventListener('click', () => { opt.leaderboard = !opt.leaderboard; persist({ kv: ['display'] }); render(); });
      $('#dc-names').addEventListener('click', () => { opt.names = { full: 'short', short: 'none', none: 'full' }[opt.names]; persist({ kv: ['display'] }); render(); });
      $('#dc-fs').addEventListener('click', () => {
        if (document.fullscreenElement) document.exitFullscreen();
        else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => toast('Full screen not available here — try F11'));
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

      const last = state.batches.find((b) => b.id === state.lastBatchId);
      state.celebrated = state.celebrated || {};
      if (last && !state.celebrated[last.id] && (last.levelUps.length || last.achievements.length)) {
        state.celebrated[last.id] = true;
        persist({ kv: ['celebrated'] });
        setTimeout(() => this.celebrate(false), 400);
      }
    },

    /** Brief, skippable celebration overlay for the latest save. */
    celebrate(manual) {
      const host = $('#celebrate');
      if (!host) return;
      // Auto-play covers the latest save; the button replays the latest save that had level-ups.
      const latest = state.batches.find((b) => b.id === state.lastBatchId);
      const last = manual ? (state.batches.filter((b) => b.levelUps.length).pop() || latest) : latest;
      if (!last) { if (manual) toast('No recent level-ups to celebrate'); return; }
      const nm = (s) => displayName(s, state.display.names);
      const cards = last.levelUps.map((l) => {
        const s = student(l.sid);
        const u = last.unlocks.filter((x) => x.sid === l.sid).pop();
        return `<div class="cele-card"><div class="cele-burst" aria-hidden="true"></div>${A.character(s, l.to, { size: 240 })}
          <div class="cele-kicker">Level up!</div><div class="cele-name">${esc(nm(s)) || 'A hero'}</div>
          <div class="cele-sub">reached Level ${l.to} · ${esc(l.title)}</div>${u ? `<div class="cele-unlock">✦ New look: ${esc(u.item.name)}</div>` : ''}</div>`;
      });
      const achCount = last.achievements.filter((x) => x.id !== 'century' && x.id !== 'first_steps').length;
      if (achCount) {
        const ids = Array.from(new Set(last.achievements.map((x) => x.id))).filter((id) => id !== 'century' && id !== 'first_steps');
        cards.push(`<div class="cele-card"><div class="cele-burst" aria-hidden="true"></div><div class="cele-badges">${ids.map((id) => A.badge(ACH[id], { size: 110 })).join('')}</div>
          <div class="cele-kicker">New badges!</div><div class="cele-name">${achCount} badge${achCount > 1 ? 's' : ''} earned</div><div class="cele-sub">${ids.map((id) => esc(ACH[id].name)).join(' · ')}</div></div>`);
      }
      if (!cards.length) { if (manual) toast('No recent level-ups to celebrate'); return; }
      let i = 0, timer;
      const close = () => { clearTimeout(timer); host.innerHTML = ''; document.removeEventListener('keydown', onKey); };
      const show = () => {
        if (i >= cards.length) return close();
        host.innerHTML = `<div class="cele" role="dialog" aria-label="Celebration">${cards[i]}<div class="cele-foot">${i + 1} / ${cards.length} · click or press any key to continue · <button type="button" class="cele-skip">Skip all</button></div></div>`;
        $('.cele-skip', host).addEventListener('click', (ev) => { ev.stopPropagation(); close(); });
        $('.cele', host).addEventListener('click', () => { i++; clearTimeout(timer); show(); });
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
    if (!host.backupInfo) return;
    backupInfo = await host.backupInfo();
    paintBackupStatus();
  }
  function daysSince(iso) { return iso ? Math.floor((Date.now() - Date.parse(iso)) / 864e5) : null; }
  function backupDue() { return host.desktop && backupInfo && (backupInfo.lastExportAt == null || daysSince(backupInfo.lastExportAt) >= 7); }
  function lastBackupText() {
    if (!backupInfo) return '';
    const d = daysSince(backupInfo.lastExportAt);
    return d == null ? 'never' : d === 0 ? 'today' : d === 1 ? 'yesterday' : d + ' days ago';
  }
  function paintBackupStatus() {
    const el = $('#backup-status');
    if (!el || !host.desktop) return;
    el.innerHTML = `<p class="${backupDue() ? 'warn' : ''}">Last backup: <strong>${lastBackupText()}</strong></p>
      <button type="button" class="btn btn-sm btn-dark" id="side-backup">Back up now</button>`;
    $('#side-backup').addEventListener('click', exportBackup);
  }
  function fmtSize(n) { return n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB'; }
  function fmtWhen(iso) { return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); }

  const data = {
    html() {
      if (!host.desktop) {
        return `${pageHead('Data &amp; Backup', 'Available in the Windows app.')}
          <section class="card"><p>This copy is running in a web browser, so data is kept in browser storage only.</p>
          <button type="button" class="btn btn-ghost" id="reset-demo">Reset demo data</button></section>`;
      }
      const b = backupInfo || { auto: [], safety: [] };
      const restoreRow = (x, label) => `<li><span><strong>${esc(label)}</strong><span class="muted small block">${fmtWhen(x.at)} · ${fmtSize(x.size)}</span></span>
        <button type="button" class="btn btn-ghost btn-sm" data-restore="${esc(x.name)}">Restore</button></li>`;
      return `
      ${pageHead('Data &amp; Backup', 'Your class data is stored only on this computer. Nothing is sent to the internet.')}
      ${backupDue() ? `<div class="notice warn">${icon('shield')}<div><strong>Time for a backup.</strong> Last backup to a file: ${lastBackupText()}. Save one to a USB stick or a synced folder (OneDrive / Google Drive) so a lost or broken laptop doesn't lose your class.</div></div>` : ''}
      <div class="grid-2">
        <section class="card">
          <h3>${icon('shield')} Back up your class</h3>
          <p>A backup is a single <code>.cqbackup</code> file containing every pupil, score and reward. Keep it somewhere other than this laptop.</p>
          <p class="muted small">Last backup to a file: <strong>${lastBackupText()}</strong>${b.lastExportPath ? `<br>${esc(b.lastExportPath)}` : ''}</p>
          <div class="row"><button type="button" class="btn btn-primary" id="do-export">Back up now…</button>
          <button type="button" class="btn btn-ghost" id="do-restore">Restore from a backup file…</button></div>
          <p class="muted small">Restoring replaces the current data. A safety copy of the current data is made first, so a restore can be undone.</p>
        </section>
        <section class="card">
          <h3>${icon('scroll')} Where the data lives</h3>
          <p class="muted small">Database file</p><p class="path">${esc(b.dbFile || '')}</p>
          <p class="muted small">Automatic backups</p><p class="path">${esc(b.backupDir || '')}</p>
          <button type="button" class="btn btn-ghost btn-sm" id="open-folder">Open backups folder</button>
        </section>
      </div>
      <section class="card">
        <div class="card-head"><h3>${icon('scroll')} Automatic daily backups</h3><span class="muted small">One per day the app is used · last ${14} kept · stored on this computer</span></div>
        <ul class="backup-list">${b.auto.map((x) => restoreRow(x, 'Daily backup · ' + x.name.slice(5, 15))).join('') || '<li class="muted">The first automatic backup is made the next time the app starts.</li>'}</ul>
        ${b.safety.length ? `<h4 class="muted small">Safety copies made before a restore or reset</h4><ul class="backup-list">${b.safety.map((x) => restoreRow(x, x.name.startsWith('before-reset') ? 'Before demo reset' : 'Before restore')).join('')}</ul>` : ''}
      </section>
      <section class="card">
        <h3>${icon('users')} Demo class</h3>
        <p class="muted">This Phase 1 build starts with the fictional demo class. Setting up a real class comes in Phase 2.</p>
        <button type="button" class="btn btn-ghost" id="reset-demo">Reset to demo class…</button>
      </section>`;
    },
    mount() {
      $('#reset-demo').addEventListener('click', resetDemo);
      if (!host.desktop) return;
      $('#do-export').addEventListener('click', exportBackup);
      $('#open-folder').addEventListener('click', () => host.openBackupFolder());
      $('#do-restore').addEventListener('click', async () => { if ((await host.restoreFromFile()).ok) afterRestore(); });
      $$('[data-restore]').forEach((btn) => btn.addEventListener('click', async () => {
        if ((await host.restoreLocal(btn.dataset.restore)).ok) afterRestore();
      }));
      if (!backupInfo) refreshBackupInfo().then(() => render({ keepScroll: true }));
    },
  };
  async function afterRestore() {
    await reloadFromHost();
    await refreshBackupInfo();
    location.hash = '#/dashboard';
    render();
    toast('Backup restored');
  }

  // ---- Router -------------------------------------------------------------------
  const routes = { dashboard, scores, rewards, heroes, display, data };
  function parseHash() {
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
    $$('.nav a').forEach((a) => a.classList.toggle('active', a.dataset.route === r.name));
    const view = $('#view');
    view.innerHTML = routes[r.name].html(r);
    if (routes[r.name].mount) routes[r.name].mount(r);
    if (opts && opts.keepScroll) window.scrollTo(0, y);
    else if (!(r.name === 'heroes' && r.arg)) window.scrollTo(0, 0);
    document.title = { dashboard: 'Dashboard', scores: 'Score Entry', rewards: 'Automatic Rewards', heroes: 'Heroes', display: 'Classroom Display', data: 'Data & Backup' }[r.name] + ' · Classroom Quest';
  }

  window.addEventListener('hashchange', () => render());
  document.addEventListener('DOMContentLoaded', async () => {
    $('#nav-icons').querySelectorAll('[data-ic]').forEach((el) => { el.innerHTML = icon(el.dataset.ic); });
    $('#brand-art').innerHTML = A.character({ archetype: 'mage', skin: 2, hair: '#2e1c12', hairStyle: 2 }, 7, { size: 44 });
    if (!host.desktop) $('#backup-status').innerHTML = '<p>Running in a browser: data is kept in this browser only.</p>';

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
        await reloadFromHost();
        if (parseHash().name !== 'scores') render({ keepScroll: true });
        refreshBackupInfo();
      });
    }

    await reloadFromHost();
    await refreshBackupInfo();
    render();
  });
  // Exposed for debugging in the console.
  window.CQ = { get state() { return state; }, render };
})();
