/*
 * Parametric SVG art: characters that evolve by level, plus small icons.
 * One drawing per archetype, with layers switched on at each unlock level
 * (see Engine.UNLOCKS), so new archetypes only need a hat + gear.
 */
(function (root) {
  'use strict';

  const SKIN = ['#ffdfc4', '#f0c08f', '#d49a6a', '#a8693f', '#6e4127'];
  const ARCH = {
    // aura / aura2: the glow colours; mote: the shape that floats up (see mote()).
    knight:   { name: 'Knight',   main: '#3d6fd6', dark: '#24448f', accent: '#cfd8ea', pop: '#ff5d5d', aura: '#5cc8ff', aura2: '#fff3a8', mote: 'shield' },
    mage:     { name: 'Mage',     main: '#7b4fd6', dark: '#4b2b94', accent: '#ffd166', pop: '#5ce1e6', aura: '#b07cff', aura2: '#7ff3ff', mote: 'star' },
    ranger:   { name: 'Ranger',   main: '#2f9e5b', dark: '#1d6b3c', accent: '#b4834a', pop: '#ffd166', aura: '#5fe08a', aura2: '#e8ff8a', mote: 'leaf' },
    healer:   { name: 'Healer',   main: '#ff8fb1', dark: '#c2507a', accent: '#fff3b0', pop: '#7be0a5', aura: '#ff8fd0', aura2: '#fff0a8', mote: 'heart' },
    brawler:  { name: 'Brawler',  main: '#e4572e', dark: '#a83516', accent: '#ffd23f', pop: '#3d6fd6', aura: '#ff8a3d', aura2: '#ffe14d', mote: 'flame' },
    inventor: { name: 'Inventor', main: '#2bb3b1', dark: '#1a7674', accent: '#f4a259', pop: '#ff8fb1', aura: '#3fe0d0', aura2: '#ffc46b', mote: 'gear' },
  };
  const GOLD = '#f5c542';
  let uid = 0;

  function hairBack(style, color) {
    if (style === 1) return `<path d="M33 52 Q30 90 40 96 L80 96 Q90 90 87 52 Z" fill="${color}"/>`;
    return '';
  }
  function hairFront(style, color) {
    const cap = `<path d="M33 56 Q34 28 60 27 Q86 28 87 56 Q80 44 66 42 Q62 48 52 44 Q40 46 33 56 Z" fill="${color}"/>`;
    if (style === 2) return `<circle cx="34" cy="36" r="11" fill="${color}"/><circle cx="86" cy="36" r="11" fill="${color}"/>` + cap;
    if (style === 3) return `<path d="M33 56 L30 38 L40 42 L42 26 L52 36 L60 22 L68 36 L78 26 L80 42 L90 38 L87 56 Q76 44 60 44 Q44 44 33 56 Z" fill="${color}"/>`;
    return cap;
  }

  function hat(arch, c, level) {
    const lvl5 = level >= 5;
    switch (arch) {
      case 'knight':
        return `<path d="M33 50 Q34 22 60 22 Q86 22 87 50 L80 50 Q78 33 60 33 Q42 33 40 50 Z" fill="${c.accent}" stroke="${c.dark}" stroke-width="2"/>
          <rect x="57" y="22" width="6" height="14" fill="${c.dark}" opacity=".5"/>
          ${lvl5 ? `<path d="M60 22 Q56 6 70 2 Q64 12 72 18 Q66 18 62 23 Z" fill="${c.pop}"/>` : ''}`;
      case 'mage':
        return `<path d="M40 42 L64 2 Q69 -2 70 5 L80 42 Z" fill="${c.dark}"/>
          <path d="M26 44 Q60 32 94 44 Q92 50 86 50 Q60 42 34 50 Q28 50 26 44 Z" fill="${c.main}"/>
          ${level >= 10 ? `<path d="M41 40 Q60 34 79 40" stroke="${GOLD}" stroke-width="4" fill="none"/>` : ''}
          ${lvl5 ? star(66, 20, 6, c.accent) : ''}`;
      case 'ranger':
        return `<path d="M32 44 Q60 14 88 40 L92 46 Q60 34 30 48 Z" fill="${c.main}"/>
          <path d="M80 36 Q98 20 104 6 Q96 26 84 40 Z" fill="${lvl5 ? c.pop : c.accent}"/>`;
      case 'healer':
        return [40, 50, 60, 70, 80].map((x, i) =>
          `<circle cx="${x}" cy="${i === 2 ? 30 : 33 + Math.abs(i - 2)}" r="${i === 2 ? 6 : 4.5}" fill="${i % 2 ? c.accent : c.main}" stroke="${c.dark}" stroke-width="1.2"/>`).join('')
          + (lvl5 ? `<ellipse cx="60" cy="18" rx="16" ry="4" fill="none" stroke="${GOLD}" stroke-width="2.5"/>` : '');
      case 'brawler':
        return `<rect x="33" y="40" width="54" height="7" rx="3" fill="${c.main}"/>
          <path d="M86 42 Q98 40 102 50 Q94 46 88 48 Z M86 45 Q96 50 96 60 Q90 52 86 49 Z" fill="${c.main}"/>
          ${lvl5 ? `<circle cx="60" cy="43.5" r="3" fill="${c.accent}"/>` : ''}`;
      case 'inventor':
        return `<rect x="33" y="35" width="54" height="5" rx="2" fill="${c.dark}"/>
          <circle cx="50" cy="37" r="8" fill="${c.accent}" stroke="${c.dark}" stroke-width="2.5"/>
          <circle cx="70" cy="37" r="8" fill="${c.accent}" stroke="${c.dark}" stroke-width="2.5"/>
          <circle cx="50" cy="37" r="4" fill="${lvl5 ? c.pop : '#bfe9ff'}"/><circle cx="70" cy="37" r="4" fill="${lvl5 ? c.pop : '#bfe9ff'}"/>`;
    }
    return '';
  }

  function gear(arch, c, level, skin) {
    const up = level >= 5;
    const glow = up ? c.accent : '#cfd8ea';
    switch (arch) {
      case 'knight':
        return `<rect x="85" y="58" width="6" height="48" rx="2" fill="#e8eef8" stroke="#8a97ad" stroke-width="1.2"/>
          <rect x="78" y="104" width="20" height="5" rx="2" fill="${up ? GOLD : '#8a6a44'}"/>
          <rect x="85.5" y="108" width="5" height="10" fill="#6b4a2b"/>
          <path d="M18 92 L40 92 L40 108 Q40 122 29 128 Q18 122 18 108 Z" fill="${c.main}" stroke="${up ? GOLD : c.dark}" stroke-width="2.5"/>
          <path d="M29 98 L29 120 M22 106 L36 106" stroke="${c.accent}" stroke-width="3"/>`;
      case 'mage':
        return `<path d="M90 50 L86 132" stroke="#7a4f2a" stroke-width="4" stroke-linecap="round"/>
          <circle cx="90" cy="46" r="${up ? 9 : 6}" fill="${up ? c.pop : c.accent}" stroke="#fff" stroke-width="1.5"/>
          ${up ? '<circle cx="87" cy="43" r="2.5" fill="#fff"/>' : ''}`;
      case 'ranger':
        return `<path d="M88 64 Q110 98 88 132" stroke="${up ? GOLD : '#7a4f2a'}" stroke-width="4" fill="none" stroke-linecap="round"/>
          <path d="M88 64 L88 132" stroke="#eee" stroke-width="1"/>
          <rect x="22" y="84" width="9" height="30" rx="3" fill="${c.accent}" transform="rotate(-14 26 98)"/>
          <path d="M22 82 l2 -8 l3 8 M28 81 l2 -8 l3 8" stroke="${c.pop}" stroke-width="2.5"/>`;
      case 'healer':
        return `<path d="M88 66 L86 124" stroke="${up ? GOLD : '#b88a5a'}" stroke-width="3.5" stroke-linecap="round"/>
          <path d="M88 66 C80 54 70 64 88 76 C106 64 96 54 88 66 Z" fill="${up ? c.pop : c.main}" stroke="#fff" stroke-width="1.5"/>`;
      case 'brawler':
        return `<circle cx="34" cy="109" r="${up ? 9 : 7.5}" fill="${c.accent}" stroke="${c.dark}" stroke-width="2"/>
          <circle cx="86" cy="109" r="${up ? 9 : 7.5}" fill="${c.accent}" stroke="${c.dark}" stroke-width="2"/>
          ${up ? `<path d="M80 105 h12 M28 105 h12" stroke="${c.dark}" stroke-width="2"/>` : ''}`;
      case 'inventor':
        return `<path d="M88 112 L96 70" stroke="${up ? GOLD : '#9aa6b2'}" stroke-width="5" stroke-linecap="round"/>
          <path d="M90 66 a7 7 0 1 1 12 4 l-4 -1 l-1 -5 l-5 -1 z" fill="${up ? GOLD : '#9aa6b2'}"/>
          <rect x="18" y="104" width="16" height="13" rx="3" fill="${c.accent}" stroke="${c.dark}" stroke-width="2"/>
          <circle cx="26" cy="110" r="3" fill="${glow}"/>`;
    }
    return '';
  }

  function star(cx, cy, r, fill) {
    const pts = [];
    for (let i = 0; i < 10; i++) {
      const a = (Math.PI / 5) * i - Math.PI / 2;
      const rr = i % 2 ? r * 0.45 : r;
      pts.push((cx + Math.cos(a) * rr).toFixed(1) + ',' + (cy + Math.sin(a) * rr).toFixed(1));
    }
    return `<polygon points="${pts.join(' ')}" fill="${fill}"/>`;
  }
  function sparkle(cx, cy, r, cls) {
    return `<path class="${cls || ''}" d="M${cx} ${cy - r} Q${cx + r * 0.2} ${cy - r * 0.2} ${cx + r} ${cy} Q${cx + r * 0.2} ${cy + r * 0.2} ${cx} ${cy + r} Q${cx - r * 0.2} ${cy + r * 0.2} ${cx - r} ${cy} Q${cx - r * 0.2} ${cy - r * 0.2} ${cx} ${cy - r} Z" fill="#fff6c2"/>`;
  }

  // ---- Auras ------------------------------------------------------------------
  // Every hero has an aura from Level 1. It grows with each evolution stage (Engine.STAGES):
  // a soft glow, then floating particles, light rays, flames, and a golden legendary blaze.
  const AURA_TIERS = [
    { minLevel: 1, name: 'Spark' },
    { minLevel: 3, name: 'Glow' },
    { minLevel: 5, name: 'Radiance' },
    { minLevel: 7, name: 'Blaze' },
    { minLevel: 10, name: 'Legendary Aura' },
  ];
  function auraTier(level) {
    let i = 0;
    AURA_TIERS.forEach((t, k) => { if (level >= t.minLevel) i = k; });
    const next = AURA_TIERS[i + 1] || null;
    return { tier: i, name: AURA_TIERS[i].name, next: next && { name: next.name, level: next.minLevel } };
  }
  const n1 = (v) => Number(v.toFixed(1));
  function mote(kind, x, y, r, fill) {
    switch (kind) {
      case 'shield': return `<path d="M${n1(x - r)} ${n1(y - r)} H${n1(x + r)} V${y} Q${n1(x + r)} ${n1(y + r)} ${x} ${n1(y + r * 1.4)} Q${n1(x - r)} ${n1(y + r)} ${n1(x - r)} ${y} Z" fill="${fill}"/>`;
      case 'star': return star(x, y, r * 1.3, fill);
      case 'leaf': return `<path d="M${x} ${n1(y + r * 1.3)} Q${n1(x - r * 1.4)} ${y} ${x} ${n1(y - r * 1.3)} Q${n1(x + r * 1.4)} ${y} ${x} ${n1(y + r * 1.3)} Z" fill="${fill}"/>`;
      case 'heart': return `<path d="M${x} ${n1(y + r)} C${n1(x - r * 2)} ${n1(y - r * 0.2)} ${n1(x - r * 0.8)} ${n1(y - r * 1.6)} ${x} ${n1(y - r * 0.5)} C${n1(x + r * 0.8)} ${n1(y - r * 1.6)} ${n1(x + r * 2)} ${n1(y - r * 0.2)} ${x} ${n1(y + r)} Z" fill="${fill}"/>`;
      case 'flame': return `<path d="M${x} ${n1(y - r * 1.5)} Q${n1(x + r * 1.3)} ${y} ${n1(x + r * 0.6)} ${n1(y + r)} Q${x} ${n1(y + r * 1.4)} ${n1(x - r * 0.6)} ${n1(y + r)} Q${n1(x - r * 1.3)} ${y} ${x} ${n1(y - r * 1.5)} Z" fill="${fill}"/>`;
      case 'gear': return `<circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="${fill}" stroke-width="${n1(r * 0.7)}" stroke-dasharray="${n1(r * 0.8)} ${n1(r * 0.55)}"/>`;
    }
    return `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`;
  }
  /** Behind the hero: glow, rays, flames, ground ring. `rich` = room for details (larger sizes). */
  function auraBack(c, level, id, rich) {
    const t = auraTier(level).tier;
    const legend = t === 4;
    const out = [];
    out.push(`<ellipse class="cq-pulse" cx="60" cy="88" rx="${40 + t * 4}" ry="${52 + t * 4}" fill="url(#${id}g)" opacity="${Math.min(1, 0.8 + t * 0.06).toFixed(2)}"/>`);
    if (rich && t >= 2) {
      const n = legend ? 12 : 8;
      const rays = Array.from({ length: n }, (_, i) => `<path d="M60 84 L52 26 Q60 22 68 26 Z" transform="rotate(${(360 / n) * i + 22} 60 84)"/>`).join('');
      out.push(`<g class="cq-spin" fill="url(#${id}r)" opacity="${legend ? 0.95 : 0.75}">${rays}</g>`);
    }
    if (rich && t >= 3) {
      out.push(`<path class="cq-flicker" d="M22 138 Q10 104 26 72 Q32 90 40 80 Q38 52 50 38 Q52 58 60 20 Q68 58 70 38 Q82 52 80 80 Q88 90 94 72 Q110 104 98 138 Z" fill="${legend ? GOLD : c.aura}" opacity=".62"/>`
        + `<path class="cq-flicker cq-d2" d="M32 138 Q24 110 36 90 Q42 100 47 90 Q48 70 60 50 Q72 70 73 90 Q78 100 84 90 Q96 110 88 138 Z" fill="${legend ? '#fff3a8' : c.aura2}" opacity=".55"/>`);
    }
    out.push(`<ellipse class="cq-ring" cx="60" cy="141" rx="${24 + t * 3}" ry="${n1(5 + t * 0.6)}" fill="none" stroke="${legend ? GOLD : c.aura}" stroke-width="${t >= 2 ? 2.5 : 1.8}" opacity=".85"/>`);
    return out.join('');
  }
  /** In front of the hero: particles in the archetype's theme floating up, more at each stage. */
  function auraFront(c, level, rich) {
    const t = auraTier(level).tier;
    if (!rich || t < 1) return '';
    const spots = [[24, 118], [96, 112], [32, 86], [90, 78], [16, 98], [104, 94], [44, 124], [78, 128]];
    const n = [0, 3, 4, 6, 8][t];
    const cols = t === 4 ? [GOLD, '#fff3a8'] : [c.aura, c.aura2];
    return spots.slice(0, n).map(([x, y], i) => `<g class="cq-rise cq-r${i % 5}" opacity=".95">${mote(c.mote, x, y, 3.6 + (i % 3) * 0.9, cols[i % 2])}</g>`).join('');
  }

  function companion(arch, c) {
    return `<g class="cq-bob">
      <ellipse cx="18" cy="134" rx="12" ry="10" fill="${c.pop}" stroke="${c.dark}" stroke-width="1.5"/>
      <path d="M8 128 Q4 118 12 124 M28 128 Q32 118 24 124" stroke="${c.dark}" stroke-width="2" fill="${c.pop}"/>
      <circle cx="14" cy="133" r="1.8" fill="#2b2140"/><circle cx="22" cy="133" r="1.8" fill="#2b2140"/>
      <ellipse cx="14" cy="128" rx="3" ry="1.6" fill="#fff" opacity=".6"/></g>`;
  }

  /**
   * character({archetype, skin, hair, hairStyle}, level, {size, locked, title})
   * Layers by level: 2 scarf · 3 cape · 4 trim · 5 armor+gear · 6 pauldrons · 7 aura flames · 8 companion · 9 sparkles · 10 crown+wings.
   * The aura (auraTier) grows at every evolution stage; opts.aura === false leaves it out.
   */
  function character(s, level, opts) {
    opts = opts || {};
    const c = ARCH[s.archetype] || ARCH.knight;
    const skin = SKIN[s.skin] || SKIN[1];
    const id = 'cq' + (++uid);
    const scale = level >= 7 ? 1 : level >= 5 ? 0.96 : level >= 3 ? 0.91 : 0.86;
    const L = (n) => level >= n;
    const parts = [];

    parts.push(`<defs>
      <linearGradient id="${id}w" x1="0" x2="1"><stop offset="0" stop-color="#fffbe6"/><stop offset="1" stop-color="${GOLD}"/></linearGradient>
      <linearGradient id="${id}b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.main}"/><stop offset="1" stop-color="${c.dark}"/></linearGradient>
      <radialGradient id="${id}g"><stop offset="0" stop-color="${L(10) ? '#fff3a8' : c.aura2}" stop-opacity="1"/><stop offset=".5" stop-color="${L(10) ? GOLD : c.aura}" stop-opacity=".8"/><stop offset="1" stop-color="${L(10) ? GOLD : c.aura}" stop-opacity="0"/></radialGradient>
      <radialGradient id="${id}r" gradientUnits="userSpaceOnUse" cx="60" cy="84" r="60"><stop offset=".2" stop-color="${L(10) ? '#fff3a8' : c.aura2}" stop-opacity="1"/><stop offset="1" stop-color="${L(10) ? GOLD : c.aura}" stop-opacity="0"/></radialGradient>
    </defs>`);
    const withAura = opts.aura !== false;
    const rich = (opts.size || 120) >= 56;
    if (withAura) parts.push(auraBack(c, level, id, rich));
    parts.push('<ellipse cx="60" cy="141" rx="30" ry="6" fill="#000" opacity=".16"/>');
    parts.push(`<g transform="translate(60 140) scale(${scale}) translate(-60 -140)">`);
    if (L(10)) {
      const wing = `<path d="M50 78 C28 50 4 56 6 82 C16 78 22 90 32 86 C26 96 40 100 50 92 Z" fill="url(#${id}w)" stroke="${GOLD}" stroke-width="1.5"/>`;
      parts.push(wing + `<g transform="translate(120 0) scale(-1 1)">${wing}</g>`);
    }
    if (L(3)) parts.push(`<path d="M42 80 Q60 74 78 80 L88 134 Q60 140 32 134 Z" fill="${c.dark}"/>`);
    parts.push(hairBack(s.hairStyle, s.hair));
    // legs + boots
    parts.push(`<rect x="47" y="112" width="11" height="22" rx="4" fill="#3b3355"/><rect x="62" y="112" width="11" height="22" rx="4" fill="#3b3355"/>
      <ellipse cx="52" cy="134" rx="8" ry="5" fill="${L(5) ? c.dark : '#6b4a2b'}"/><ellipse cx="68" cy="134" rx="8" ry="5" fill="${L(5) ? c.dark : '#6b4a2b'}"/>`);
    // arms + body
    parts.push(`<ellipse cx="37" cy="98" rx="6.5" ry="13" fill="${c.main}" transform="rotate(12 37 98)"/><ellipse cx="83" cy="98" rx="6.5" ry="13" fill="${c.main}" transform="rotate(-12 83 98)"/>
      <path d="M40 84 Q60 75 80 84 L84 118 Q60 127 36 118 Z" fill="url(#${id}b)"/>`);
    if (L(5)) parts.push(`<path d="M46 86 Q60 80 74 86 L75 106 Q60 113 45 106 Z" fill="${c.accent}" stroke="${c.dark}" stroke-width="1.5"/><path d="M52 88 Q56 86 58 92" stroke="#fff" stroke-width="2" opacity=".7" fill="none"/>`);
    if (L(4)) parts.push(`<rect x="37" y="108" width="46" height="6" rx="2" fill="${GOLD}"/><rect x="56" y="106.5" width="8" height="9" rx="1.5" fill="#fff3c4" stroke="${GOLD}"/>`);
    if (L(6)) parts.push(`<ellipse cx="40" cy="85" rx="10" ry="7" fill="${c.accent}" stroke="${c.dark}" stroke-width="2"/><ellipse cx="80" cy="85" rx="10" ry="7" fill="${c.accent}" stroke="${c.dark}" stroke-width="2"/>`);
    if (L(2)) parts.push(`<path d="M44 79 Q60 89 76 79 L76 85 Q60 95 44 85 Z" fill="${c.pop}"/><path d="M70 86 L76 100 L68 98 Z" fill="${c.pop}"/>`);
    parts.push(`<circle cx="36" cy="110" r="5" fill="${skin}"/><circle cx="84" cy="110" r="5" fill="${skin}"/>`);
    // head
    parts.push(`<circle cx="60" cy="56" r="26" fill="${skin}"/>`);
    parts.push(hairFront(s.hairStyle, s.hair));
    parts.push(`<ellipse cx="50.5" cy="60" rx="3.3" ry="4.3" fill="#2b2140"/><ellipse cx="69.5" cy="60" rx="3.3" ry="4.3" fill="#2b2140"/>
      <circle cx="51.6" cy="58.4" r="1.3" fill="#fff"/><circle cx="70.6" cy="58.4" r="1.3" fill="#fff"/>
      <ellipse cx="44" cy="67" rx="4" ry="2.4" fill="#ff7a8a" opacity=".35"/><ellipse cx="76" cy="67" rx="4" ry="2.4" fill="#ff7a8a" opacity=".35"/>
      <path d="M55 68 Q60 73 65 68" stroke="#2b2140" stroke-width="2" fill="none" stroke-linecap="round"/>`);
    parts.push(hat(s.archetype, c, level));
    if (L(10) && s.archetype !== 'mage') {
      parts.push(`<path d="M44 22 L48 8 L54 17 L60 4 L66 17 L72 8 L76 22 Z" fill="${GOLD}" stroke="#b8860b" stroke-width="1.5"/><circle cx="60" cy="15" r="2.4" fill="${c.pop}"/>`);
    }
    parts.push(gear(s.archetype, c, level, skin));
    parts.push('</g>');
    if (L(8)) parts.push(companion(s.archetype, c));
    if (withAura) parts.push(auraFront(c, level, rich));
    if (L(9)) parts.push(sparkle(18, 46, 6, 'cq-tw') + sparkle(104, 28, 5, 'cq-tw cq-d2') + sparkle(100, 96, 4, 'cq-tw cq-d3') + sparkle(14, 96, 4, 'cq-tw cq-d1'));

    const cls = ['cq-char', opts.locked ? 'is-locked' : '', level >= 10 ? 'is-legend' : ''].join(' ');
    const size = opts.size || 120;
    const label = opts.title || `${c.name}, level ${level}`;
    return `<svg class="${cls}" viewBox="0 0 120 150" width="${size}" height="${Math.round(size * 1.25)}" role="img" aria-label="${label}">${parts.join('')}</svg>`;
  }

  // ---- Icons ----------------------------------------------------------------
  function coin(size) {
    size = size || 18;
    return `<svg class="ic" viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="#f5c542" stroke="#b8860b" stroke-width="1.5"/><circle cx="12" cy="12" r="6.5" fill="none" stroke="#fff3c4" stroke-width="1.5"/><path d="M12 8.5 L13 11 L15.5 12 L13 13 L12 15.5 L11 13 L8.5 12 L11 11 Z" fill="#b8860b"/></svg>`;
  }
  function xpGem(size) {
    size = size || 18;
    return `<svg class="ic" viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true"><path d="M12 2 L21 9 L12 22 L3 9 Z" fill="#8f6bff" stroke="#4b2b94" stroke-width="1.5"/><path d="M3 9 H21 M12 2 L8 9 L12 22 L16 9 Z" stroke="#c9b8ff" stroke-width="1" fill="none"/></svg>`;
  }
  function badge(ach, opts) {
    opts = opts || {};
    const size = opts.size || 48;
    const fs = ach.glyph.length > 2 ? 9 : ach.glyph.length > 1 ? 12 : 16;
    return `<svg class="cq-badge ${opts.locked ? 'is-locked' : ''}" viewBox="0 0 48 48" width="${size}" height="${size}" role="img" aria-label="${ach.name}${opts.locked ? ' (locked)' : ''}">
      <path d="M24 2 L42 12 L42 34 L24 46 L6 34 L6 12 Z" fill="${ach.color}" stroke="#fff" stroke-width="2"/>
      <path d="M24 7 L37.5 14.5 L37.5 31.5 L24 40.5 L10.5 31.5 L10.5 14.5 Z" fill="none" stroke="#fff" stroke-opacity=".45" stroke-width="1.5"/>
      <text x="24" y="25" text-anchor="middle" dominant-baseline="central" font-family="Fredoka, Nunito, sans-serif" font-weight="700" font-size="${fs}" fill="#fff">${ach.glyph}</text></svg>`;
  }
  function levelShield(level, size) {
    size = size || 34;
    const legend = level >= 10;
    return `<svg class="ic cq-lvl" viewBox="0 0 34 38" width="${size}" height="${Math.round(size * 1.12)}" role="img" aria-label="Level ${level}">
      <path d="M17 1 L32 7 L32 20 Q32 31 17 37 Q2 31 2 20 L2 7 Z" fill="${legend ? '#f5c542' : '#3b2f7a'}" stroke="${legend ? '#b8860b' : '#f5c542'}" stroke-width="2"/>
      <text x="17" y="20" text-anchor="middle" dominant-baseline="central" font-family="Fredoka, Nunito, sans-serif" font-weight="700" font-size="${level >= 10 ? 13 : 15}" fill="${legend ? '#3b2f7a' : '#fff'}">${level}</text></svg>`;
  }

  root.Art = { ARCH, SKIN, AURA_TIERS, auraTier, character, coin, xpGem, badge, levelShield, star };
})(window);
