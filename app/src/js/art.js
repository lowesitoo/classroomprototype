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

  // ---- Looks: girl / boy (teacher-set per pupil), four hair styles each -------------
  // Girls: longer hair that stays visible under every hat (it frames the face), lashes, pink lips,
  // a hair clip and a skirt. Boys: short hair styles and trousers. Pupils without a saved look fall
  // back to their old hair style (long hair / buns read as a girl), so nothing changes until set.
  const HAIR_STYLES = {
    girl: ['Long hair', 'Pigtails', 'Ponytail', 'Long hair with bow'],
    boy: ['Short hair', 'Side part', 'Curly', 'Spiky'],
  };
  function lookOf(s) {
    if (s.look === 'girl' || s.look === 'boy') return s.look;
    return s.hairStyle === 1 || s.hairStyle === 2 ? 'girl' : 'boy';
  }
  function hairBack(look, style, color) {
    if (look !== 'girl') return '';
    switch (style % 4) {
      case 1: // pigtails, with ties
        return `<path d="M34 50 Q18 64 20 96 Q26 100 30 92 Q30 72 38 60 Z M86 50 Q102 64 100 96 Q94 100 90 92 Q90 72 82 60 Z" fill="${color}"/>`
          + `<circle cx="31" cy="60" r="3.2" fill="#ff5d8f"/><circle cx="89" cy="60" r="3.2" fill="#ff5d8f"/>`;
      case 2: // high ponytail
        return `<path d="M30 52 Q28 76 36 88 L84 88 Q92 76 90 52 Z" fill="${color}"/>`
          + `<path d="M78 30 Q104 34 100 70 Q98 92 90 100 Q92 78 86 58 Q84 44 76 38 Z" fill="${color}"/><circle cx="79" cy="33" r="3" fill="#ff5d8f"/>`;
      default: // long hair to the shoulders (0), long hair with bow (3)
        return `<path d="M30 50 Q24 92 32 106 Q60 114 88 106 Q96 92 90 50 Z" fill="${color}"/>`;
    }
  }
  function hairFront(look, style, color) {
    if (look === 'girl') {
      // Fringe + side locks in front of the face: visible even under helmets and hoods.
      const fringe = `<path d="M33 56 Q34 28 60 27 Q86 28 87 56 Q84 45 76 41 Q71 49 62 43 Q55 50 46 42 Q37 46 33 56 Z" fill="${color}"/>`;
      const locks = `<path d="M33 50 Q28 68 34 84 Q38 72 39 58 Z M87 50 Q92 68 86 84 Q82 72 81 58 Z" fill="${color}"/>`;
      return fringe + locks;
    }
    const cap = `<path d="M33 56 Q34 28 60 27 Q86 28 87 56 Q80 44 66 42 Q62 48 52 44 Q40 46 33 56 Z" fill="${color}"/>`;
    switch (style % 4) {
      case 1: return `<path d="M33 54 Q33 28 60 27 Q87 28 87 54 Q82 42 68 40 Q56 40 46 36 Q38 42 33 54 Z" fill="${color}"/><path d="M46 36 Q52 32 60 31" stroke="#fff" stroke-opacity=".25" stroke-width="1.5" fill="none"/>`;
      case 2: return [36, 44, 52, 60, 68, 76, 84].map((x, i) => `<circle cx="${x}" cy="${i % 2 ? 31 : 35}" r="7" fill="${color}"/>`).join('') + `<path d="M33 50 Q34 36 44 36 L76 36 Q86 36 87 50 Q80 42 60 42 Q40 42 33 50 Z" fill="${color}"/>`;
      case 3: return `<path d="M33 56 L30 38 L40 42 L42 26 L52 36 L60 22 L68 36 L78 26 L80 42 L90 38 L87 56 Q76 44 60 44 Q44 44 33 56 Z" fill="${color}"/>`;
      default: return cap;
    }
  }
  function girlFace() {
    return `<path d="M47.4 57 l-3.2 -2.2 M48.3 55.9 l-2 -3.1 M72.6 57 l3.2 -2.2 M71.7 55.9 l2 -3.1" stroke="#2b2140" stroke-width="1.4" stroke-linecap="round"/>`
      + `<path d="M55.5 68 Q60 73.5 64.5 68 Q60 70 55.5 68 Z" fill="#e8587a" stroke="#c23d62" stroke-width=".8"/>`;
  }
  function hairClip(style, c) {
    if (style % 4 === 3) return `<path d="M86 58 l-7 -5 v10 z M86 58 l7 -5 v10 z" fill="${c.pop}"/><circle cx="86" cy="58" r="2.6" fill="#fff" opacity=".8"/>`;
    return `<g transform="translate(84 60)">${[0, 72, 144, 216, 288].map((a) => `<circle cx="${(Math.cos(a * Math.PI / 180) * 3).toFixed(1)}" cy="${(Math.sin(a * Math.PI / 180) * 3).toFixed(1)}" r="2.4" fill="${c.pop}"/>`).join('')}<circle r="1.8" fill="#fff3a8"/></g>`;
  }

  function hat(arch, c, level, girl) {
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
        if (!girl) { // boys: a medic headband with a green cross instead of the flower crown
          return `<path d="M33 46 Q60 36 87 46 L87 53 Q60 43 33 53 Z" fill="#fff" stroke="${c.dark}" stroke-width="1.5"/>`
            + `<rect x="56.5" y="39" width="7" height="13" rx="1.5" fill="${c.pop}"/><rect x="53.5" y="42" width="13" height="7" rx="1.5" fill="${c.pop}"/>`
            + (lvl5 ? `<ellipse cx="60" cy="24" rx="16" ry="4" fill="none" stroke="${GOLD}" stroke-width="2.5"/>` : '');
        }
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

  // ---- Pets -------------------------------------------------------------------
  // Six original species, drawn at five growth stages (Engine.PET.STAGES):
  // 0 egg · 1 hatchling (shell cap) · 2 buddy · 3 hero pet (star mark, bigger wings/tail) · 4 mythic (golden glow).
  const PETS = {
    dragon:  { body: '#5cc98a', dark: '#2f8a5a', belly: '#d9f7c4', spot: '#ffd166' },
    fox:     { body: '#ff9a4d', dark: '#c8612a', belly: '#fff4e6', spot: '#fff4e6' },
    owl:     { body: '#9b7be0', dark: '#5f45a8', belly: '#efe6ff', spot: '#ffd166' },
    turtle:  { body: '#7ed0b5', dark: '#3f8f78', belly: '#eafff6', spot: '#c8894d' },
    bunny:   { body: '#f6eef8', dark: '#c9a6d6', belly: '#ffffff', spot: '#ff9ac2' },
    axolotl: { body: '#ffa6c9', dark: '#d9578d', belly: '#ffe3ef', spot: '#ff6fa8' },
  };
  function petExtrasBack(sp, c, st) {
    const big = st >= 3;
    switch (sp) {
      case 'dragon': return `<path d="M22 46 Q6 30 10 ${big ? 18 : 26} Q18 34 26 38 Z M58 46 Q74 30 70 ${big ? 18 : 26} Q62 34 54 38 Z" fill="${c.dark}" opacity=".9"/>`;
      case 'fox': return `<path d="M54 60 Q76 ${big ? 40 : 50} 70 ${big ? 24 : 34} Q64 48 52 54 Z" fill="${c.body}" stroke="${c.dark}" stroke-width="1.5"/><path d="M70 ${big ? 24 : 34} Q72 ${big ? 32 : 40} 66 ${big ? 36 : 44}" stroke="#fff" stroke-width="4" fill="none" stroke-linecap="round"/>`;
      case 'owl': return `<path d="M20 44 Q8 54 16 ${big ? 70 : 64} Q22 58 26 50 Z M60 44 Q72 54 64 ${big ? 70 : 64} Q58 58 54 50 Z" fill="${c.dark}"/>`;
      case 'turtle': return `<ellipse cx="40" cy="50" rx="${big ? 26 : 23}" ry="${big ? 20 : 18}" fill="${c.spot}" stroke="#8a5a2b" stroke-width="2"/><path d="M28 44 L40 38 L52 44 L50 56 L30 56 Z" fill="none" stroke="#8a5a2b" stroke-width="1.6" opacity=".7"/>`;
      case 'axolotl': return [-1, 1].map((d) => [0, 1, 2].map((k) => `<path d="M${40 + d * 15} ${30 + k * 6} q${d * 12} -6 ${d * 16} -2" stroke="${c.dark}" stroke-width="3.2" fill="none" stroke-linecap="round"/>`).join('')).join('');
    }
    return '';
  }
  function petExtrasHead(sp, c) {
    switch (sp) {
      case 'dragon': return `<path d="M29 22 L26 10 L34 19 Z M51 22 L54 10 L46 19 Z" fill="${c.spot}"/>`;
      case 'fox': return `<path d="M24 26 L22 8 L36 20 Z M56 26 L58 8 L44 20 Z" fill="${c.body}" stroke="${c.dark}" stroke-width="1.5"/><path d="M25 22 L24 13 L31 19 Z M55 22 L56 13 L49 19 Z" fill="#3b2a35"/>`;
      case 'owl': return `<path d="M24 24 L22 12 L32 20 Z M56 24 L58 12 L48 20 Z" fill="${c.dark}"/>`;
      case 'bunny': return `<ellipse cx="31" cy="8" rx="5" ry="15" fill="${c.body}" stroke="${c.dark}" stroke-width="1.5" transform="rotate(-10 31 8)"/><ellipse cx="49" cy="8" rx="5" ry="15" fill="${c.body}" stroke="${c.dark}" stroke-width="1.5" transform="rotate(10 49 8)"/><ellipse cx="31" cy="9" rx="2.2" ry="10" fill="${c.spot}" transform="rotate(-10 31 9)"/><ellipse cx="49" cy="9" rx="2.2" ry="10" fill="${c.spot}" transform="rotate(10 49 9)"/>`;
    }
    return '';
  }
  function petAccessory(id, c) {
    switch (id) {
      case 'cape': return '';
      case 'bow': return `<path d="M50 20 l-7 -5 v10 z M50 20 l7 -5 v10 z" fill="#ff5d8f"/><circle cx="50" cy="20" r="2.6" fill="#ff2f6d"/>`;
      case 'scarf': return `<path d="M24 50 Q40 58 56 50 L56 55 Q40 63 24 55 Z" fill="#ff5d5d"/><path d="M50 55 l5 10 l-7 -2 z" fill="#ff5d5d"/>`;
      case 'hat': return `<path d="M32 18 L40 0 L48 18 Z" fill="#5cc8ff" stroke="#fff" stroke-width="1"/><circle cx="40" cy="1" r="3" fill="#ffd166"/><path d="M35 12 h10" stroke="#ffd166" stroke-width="2"/>`;
      case 'shades': return `<rect x="26" y="31" width="12" height="7" rx="3" fill="#1d1640"/><rect x="42" y="31" width="12" height="7" rx="3" fill="#1d1640"/><path d="M38 33 h4" stroke="#1d1640" stroke-width="2"/><path d="M28 33 l3 -1" stroke="#fff" stroke-width="1.2" opacity=".7"/>`;
    }
    return '';
  }
  /**
   * pet({ species, stage, accessories: [ids], charm }, { size, title })
   * charm: the hero's Level 8 unlock (a glowing charm on the pet).
   */
  function pet(p, opts) {
    opts = opts || {};
    const sp = PETS[p.species] ? p.species : 'dragon';
    const c = PETS[sp];
    const st = Math.max(0, Math.min(4, p.stage || 0));
    const acc = new Set(p.accessories || []);
    const id = 'pt' + (++uid);
    const size = opts.size || 80;
    const parts = [`<defs><radialGradient id="${id}m"><stop offset="0" stop-color="#fff3a8"/><stop offset=".6" stop-color="${GOLD}" stop-opacity=".55"/><stop offset="1" stop-color="${GOLD}" stop-opacity="0"/></radialGradient></defs>`];
    parts.push('<ellipse cx="40" cy="76" rx="20" ry="3.5" fill="#000" opacity=".16"/>');
    if (st === 0) {
      parts.push(`<g class="cq-wobble"><ellipse cx="40" cy="48" rx="21" ry="27" fill="${c.belly}" stroke="${c.dark}" stroke-width="2"/>
        <circle cx="31" cy="40" r="5" fill="${c.body}"/><circle cx="49" cy="52" r="6.5" fill="${c.body}"/><circle cx="36" cy="64" r="4" fill="${c.body}"/><circle cx="50" cy="34" r="3" fill="${c.spot}"/>
        <ellipse cx="32" cy="32" rx="4" ry="7" fill="#fff" opacity=".55" transform="rotate(20 32 32)"/></g>`);
    } else {
      if (st === 4) parts.push(`<circle class="cq-pulse" cx="40" cy="44" r="38" fill="url(#${id}m)" style="transform-origin:40px 44px"/>`);
      const scale = [0, 0.78, 0.9, 1, 1.04][st];
      parts.push(`<g transform="translate(40 76) scale(${scale}) translate(-40 -76)"><g class="cq-bob">`);
      if (acc.has('cape')) parts.push(`<path d="M24 46 Q40 40 56 46 L62 74 Q40 80 18 74 Z" fill="#7b4fd6"/>`);
      parts.push(petExtrasBack(sp, c, st));
      // feet + body
      parts.push(`<ellipse cx="31" cy="73" rx="7" ry="4" fill="${c.dark}"/><ellipse cx="49" cy="73" rx="7" ry="4" fill="${c.dark}"/>
        <ellipse cx="40" cy="55" rx="20" ry="19" fill="${c.body}" stroke="${c.dark}" stroke-width="1.5"/>
        <ellipse cx="40" cy="60" rx="12" ry="11" fill="${c.belly}"/>`);
      parts.push(petExtrasHead(sp, c));
      // head
      parts.push(`<circle cx="40" cy="33" r="17" fill="${c.body}" stroke="${c.dark}" stroke-width="1.5"/>`);
      if (sp === 'fox' || sp === 'owl') parts.push(`<ellipse cx="40" cy="39" rx="${sp === 'owl' ? 12 : 9}" ry="7" fill="${c.belly}"/>`);
      parts.push(`<ellipse cx="33" cy="33" rx="3.6" ry="4.4" fill="#2b2140"/><ellipse cx="47" cy="33" rx="3.6" ry="4.4" fill="#2b2140"/>
        <circle cx="34.2" cy="31.4" r="1.4" fill="#fff"/><circle cx="48.2" cy="31.4" r="1.4" fill="#fff"/>
        <ellipse cx="28" cy="39" rx="3" ry="1.8" fill="#ff7a8a" opacity=".45"/><ellipse cx="52" cy="39" rx="3" ry="1.8" fill="#ff7a8a" opacity=".45"/>`);
      parts.push(sp === 'owl' ? '<path d="M37 37 L43 37 L40 42 Z" fill="#ffb347"/>' : '<path d="M37 40 Q40 43 43 40" stroke="#2b2140" stroke-width="1.6" fill="none" stroke-linecap="round"/>');
      if (st === 1) parts.push(`<path d="M24 24 L28 16 L32 22 L36 14 L40 21 L44 14 L48 22 L52 16 L56 24 Q40 18 24 24 Z" fill="${c.belly}" stroke="${c.dark}" stroke-width="1.2"/>`);
      if (st >= 3) parts.push(star(40, 58, 4.5, st === 4 ? GOLD : c.spot));
      if (acc.has('scarf')) parts.push(petAccessory('scarf', c));
      if (acc.has('shades')) parts.push(petAccessory('shades', c));
      if (acc.has('bow')) parts.push(petAccessory('bow', c));
      if (acc.has('hat')) parts.push(petAccessory('hat', c));
      if (st === 4 && !acc.has('hat')) parts.push(`<ellipse cx="40" cy="12" rx="11" ry="3" fill="none" stroke="${GOLD}" stroke-width="2.4"/>`);
      if (p.charm) parts.push(`<circle cx="40" cy="51" r="3.2" fill="#7ff3ff" stroke="#fff" stroke-width="1.2" class="cq-tw"/>`);
      (p.trophies || []).slice(0, 3).forEach((t, i) => { const col = (BOSS_COLORS[t] || {}).body || GOLD;
        parts.push(`<g transform="translate(${26 + i * 7} 60)"><path d="M-2 -6 L0 -1 L2 -6" stroke="${col}" stroke-width="2" fill="none"/><circle r="3.4" fill="${GOLD}" stroke="#b8860b" stroke-width="1"/></g>`); });
      parts.push('</g></g>');
      if (st >= 3) parts.push(sparkle(10, 22, 4, 'cq-tw') + sparkle(70, 30, 3.5, 'cq-tw cq-d2'));
    }
    const label = opts.title || `${p.name || 'Pet'}, ${['egg', 'hatchling', 'buddy', 'hero pet', 'mythic pet'][st]}`;
    return `<svg class="cq-pet ${st === 4 ? 'is-mythic' : ''}" viewBox="0 0 80 80" width="${size}" height="${size}" role="img" aria-label="${label.replace(/"/g, '&quot;')}">${parts.join('')}</svg>`;
  }

  /**
   * character({archetype, skin, hair, hairStyle}, level, {size, locked, title})
   * Layers by level: 2 scarf · 3 cape · 4 trim · 5 armor+gear · 6 pauldrons · 7 aura flames · 9 sparkles · 10 crown+wings.
   * (Level 8 is the Pet Charm, drawn on the pupil's pet by pet().)
   * The aura (auraTier) grows at every evolution stage; opts.aura === false leaves it out.
   */
  function character(s, level, opts) {
    opts = opts || {};
    const c = ARCH[s.archetype] || ARCH.knight;
    const skin = SKIN[s.skin] || SKIN[1];
    const id = 'cq' + (++uid);
    const scale = level >= 7 ? 1 : level >= 5 ? 0.96 : level >= 3 ? 0.91 : 0.86;
    const L = (n) => level >= n;
    const look = lookOf(s);
    const girl = look === 'girl';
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
    parts.push(hairBack(look, s.hairStyle || 0, s.hair));
    // legs + boots (girls: slimmer legs under a skirt)
    parts.push(girl
      ? `<rect x="48.5" y="116" width="9" height="18" rx="4" fill="${skin}"/><rect x="62.5" y="116" width="9" height="18" rx="4" fill="${skin}"/>`
      : `<rect x="47" y="112" width="11" height="22" rx="4" fill="#3b3355"/><rect x="62" y="112" width="11" height="22" rx="4" fill="#3b3355"/>`);
    parts.push(`<ellipse cx="52" cy="134" rx="8" ry="5" fill="${L(5) ? c.dark : '#6b4a2b'}"/><ellipse cx="68" cy="134" rx="8" ry="5" fill="${L(5) ? c.dark : '#6b4a2b'}"/>`);
    // arms + body
    parts.push(`<ellipse cx="37" cy="98" rx="6.5" ry="13" fill="${c.main}" transform="rotate(12 37 98)"/><ellipse cx="83" cy="98" rx="6.5" ry="13" fill="${c.main}" transform="rotate(-12 83 98)"/>
      <path d="M40 84 Q60 75 80 84 L84 118 Q60 127 36 118 Z" fill="url(#${id}b)"/>`);
    if (girl) parts.push(`<path d="M39 104 L81 104 L92 127 Q60 136 28 127 Z" fill="url(#${id}b)"/><path d="M29 126.5 Q60 135 91 126.5" stroke="${c.accent}" stroke-width="2.6" fill="none"/>`);
    if (L(5)) parts.push(`<path d="M46 86 Q60 80 74 86 L75 106 Q60 113 45 106 Z" fill="${c.accent}" stroke="${c.dark}" stroke-width="1.5"/><path d="M52 88 Q56 86 58 92" stroke="#fff" stroke-width="2" opacity=".7" fill="none"/>`);
    if (L(4)) parts.push(`<rect x="37" y="108" width="46" height="6" rx="2" fill="${GOLD}"/><rect x="56" y="106.5" width="8" height="9" rx="1.5" fill="#fff3c4" stroke="${GOLD}"/>`);
    if (L(6)) parts.push(`<ellipse cx="40" cy="85" rx="10" ry="7" fill="${c.accent}" stroke="${c.dark}" stroke-width="2"/><ellipse cx="80" cy="85" rx="10" ry="7" fill="${c.accent}" stroke="${c.dark}" stroke-width="2"/>`);
    if (L(2)) parts.push(`<path d="M44 79 Q60 89 76 79 L76 85 Q60 95 44 85 Z" fill="${c.pop}"/><path d="M70 86 L76 100 L68 98 Z" fill="${c.pop}"/>`);
    parts.push(`<circle cx="36" cy="110" r="5" fill="${skin}"/><circle cx="84" cy="110" r="5" fill="${skin}"/>`);
    // head
    parts.push(`<circle cx="60" cy="56" r="26" fill="${skin}"/>`);
    parts.push(hairFront(look, s.hairStyle || 0, s.hair));
    parts.push(`<ellipse cx="50.5" cy="60" rx="3.3" ry="4.3" fill="#2b2140"/><ellipse cx="69.5" cy="60" rx="3.3" ry="4.3" fill="#2b2140"/>
      <circle cx="51.6" cy="58.4" r="1.3" fill="#fff"/><circle cx="70.6" cy="58.4" r="1.3" fill="#fff"/>
      <ellipse cx="44" cy="67" rx="4" ry="2.4" fill="#ff7a8a" opacity=".35"/><ellipse cx="76" cy="67" rx="4" ry="2.4" fill="#ff7a8a" opacity=".35"/>
      ${girl ? '' : '<path d="M55 68 Q60 73 65 68" stroke="#2b2140" stroke-width="2" fill="none" stroke-linecap="round"/>'}`);
    if (girl) parts.push(girlFace());
    parts.push(hat(s.archetype, c, level, girl));
    if (girl) parts.push(hairClip(s.hairStyle || 0, c));
    if (L(10) && s.archetype !== 'mage') {
      parts.push(`<path d="M44 22 L48 8 L54 17 L60 4 L66 17 L72 8 L76 22 Z" fill="${GOLD}" stroke="#b8860b" stroke-width="1.5"/><circle cx="60" cy="15" r="2.4" fill="${c.pop}"/>`);
    }
    parts.push(gear(s.archetype, c, level, skin));
    parts.push('</g>');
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

  // ---- Term Bosses (original designs) ------------------------------------------------
  // boss(id, { phase: 0 arrives · 1 enraged · 2 final stand, defeated, size }). Each phase looks
  // more battered and angrier; defeated bosses are greyed with X eyes.
  const BOSS_COLORS = {
    kraken: { body: '#6d4bd8', dark: '#3b2585', belly: '#b9a6ff', eye: '#fff36b', accent: '#3fe0d0' },
    wyrm: { body: '#e4572e', dark: '#8f2a12', belly: '#ffcf8a', eye: '#fff36b', accent: '#ffb000' },
    colossus: { body: '#7b8597', dark: '#3f4656', belly: '#a9b2c3', eye: '#7ff3ff', accent: '#9b6bff' },
    yeti: { body: '#e9f4ff', dark: '#5f86b8', belly: '#bfe0ff', eye: '#4fc3ff', accent: '#9fe8ff' },
    slime: { body: '#5fd38a', dark: '#23804a', belly: '#b6f5c9', eye: '#fff36b', accent: '#ffd166' },
    roc: { body: '#3f6fd8', dark: '#1f3a7a', belly: '#ffe08a', eye: '#fff36b', accent: '#7ff3ff' },
    thorn: { body: '#4f8f3a', dark: '#24521a', belly: '#c7e59a', eye: '#ffb000', accent: '#e8459a' },
  };
  function bossEyes(c, phase, defeated, cx1, cx2, cy, r) {
    if (defeated) return [cx1, cx2].map((x) => `<path d="M${x - r} ${cy - r} L${x + r} ${cy + r} M${x + r} ${cy - r} L${x - r} ${cy + r}" stroke="#2b2140" stroke-width="4" stroke-linecap="round"/>`).join('');
    const col = phase >= 1 ? '#ff3b3b' : c.eye;
    const brow = phase >= 1 ? `<path d="M${cx1 - r - 4} ${cy - r - 8} L${cx1 + r} ${cy - r + 2} M${cx2 + r + 4} ${cy - r - 8} L${cx2 - r} ${cy - r + 2}" stroke="#2b2140" stroke-width="5" stroke-linecap="round"/>` : '';
    return [cx1, cx2].map((x) => `<circle cx="${x}" cy="${cy}" r="${r}" fill="${col}" stroke="#2b2140" stroke-width="3"/><circle cx="${x}" cy="${cy + 1}" r="${r * 0.45}" fill="#2b2140"/>`).join('') + brow;
  }
  function boss(id, opts) {
    opts = opts || {};
    const c = BOSS_COLORS[id] || BOSS_COLORS.kraken;
    const phase = opts.phase || 0, dead = !!opts.defeated;
    const size = opts.size || 240;
    const cracks = phase >= 2 && !dead ? `<path d="M88 52 l8 12 l-6 8 l10 10 M120 70 l-8 10 l6 8" stroke="#1b1230" stroke-width="3" fill="none" opacity=".7"/>` : '';
    const parts = [`<ellipse cx="100" cy="152" rx="78" ry="7" fill="#000" opacity=".25"/>`];
    if (id === 'wyrm') {
      const fire = phase >= 1 && !dead;
      const wing = `<path d="M70 70 C40 30 6 40 4 76 C20 70 26 86 40 82 C32 98 54 100 70 92 Z" fill="${c.dark}"/>`;
      parts.push(wing + `<g transform="translate(200 0) scale(-1 1)">${wing}</g>`);
      if (fire) parts.push(`<g class="cq-flicker"><path d="M10 74 Q2 52 18 40 Q16 58 28 54 Q22 70 10 74 Z M190 74 Q198 52 182 40 Q184 58 172 54 Q178 70 190 74 Z" fill="${c.accent}" opacity=".9"/></g>`);
      parts.push(`<path d="M150 120 Q190 128 186 100 Q176 116 150 108 Z" fill="${c.body}"/>`);
      parts.push(`<ellipse cx="100" cy="110" rx="52" ry="40" fill="${c.body}" stroke="${c.dark}" stroke-width="3"/><ellipse cx="100" cy="118" rx="32" ry="26" fill="${c.belly}"/>`);
      parts.push(`<path d="M76 60 L68 30 L86 52 Z M124 60 L132 30 L114 52 Z" fill="${c.accent}"/>`);
      parts.push(`<ellipse cx="100" cy="66" rx="38" ry="30" fill="${c.body}" stroke="${c.dark}" stroke-width="3"/>`);
      parts.push(`<path d="M80 82 Q100 94 120 82" stroke="#2b2140" stroke-width="4" fill="none"/><path d="M86 83 l3 6 l3 -5 M108 83 l3 6 l3 -5" fill="#fff"/>`);
      parts.push(bossEyes(c, phase, dead, 86, 114, 62, 8));
      if (phase >= 2 && !dead) parts.push(`<g class="cq-rise cq-r1"><circle cx="70" cy="44" r="5" fill="#9aa" opacity=".6"/></g><g class="cq-rise cq-r3"><circle cx="132" cy="40" r="4" fill="#9aa" opacity=".6"/></g>`);
    } else if (id === 'colossus') {
      parts.push(`<rect x="38" y="70" width="26" height="62" rx="8" fill="${c.dark}"/><rect x="136" y="70" width="26" height="62" rx="8" fill="${c.dark}"/>`);
      parts.push(`<rect x="62" y="64" width="76" height="80" rx="12" fill="${c.body}" stroke="${c.dark}" stroke-width="3"/>`);
      parts.push(`<rect x="72" y="20" width="56" height="48" rx="10" fill="${c.body}" stroke="${c.dark}" stroke-width="3"/>`);
      const core = dead ? '#555' : phase >= 1 ? '#ff3b3b' : c.eye;
      parts.push(`<circle class="${dead ? '' : 'cq-pulse'}" cx="100" cy="102" r="14" fill="${core}" stroke="${c.dark}" stroke-width="3" style="transform-origin:100px 102px"/>`);
      parts.push(bossEyes(c, phase, dead, 88, 112, 42, 6));
      parts.push(`<path d="M86 58 h28" stroke="#2b2140" stroke-width="4" stroke-linecap="round"/>`);
      if (phase >= 2 && !dead) parts.push(`<ellipse class="cq-pulse" cx="100" cy="90" rx="90" ry="70" fill="${c.accent}" opacity=".18" style="transform-origin:100px 90px"/>`);
      parts.push(cracks.replace(/M88 52/, 'M78 76').replace(/M120 70/, 'M124 90'));
    } else if (id === 'yeti') {
      const angry = phase >= 1 && !dead;
      parts.push(`<path d="M40 150 Q30 96 52 70 Q70 48 100 46 Q130 48 148 70 Q170 96 160 150 Z" fill="${c.body}" stroke="${c.dark}" stroke-width="3"/>`);
      parts.push(`<path d="M44 96 Q18 110 22 140 Q36 140 46 120 Z M156 96 Q182 110 178 140 Q164 140 154 120 Z" fill="${c.body}" stroke="${c.dark}" stroke-width="3"/>`);
      parts.push(`<ellipse cx="100" cy="112" rx="34" ry="30" fill="${c.belly}"/>`);
      parts.push(`<path d="M70 58 Q60 36 74 30 Q76 44 84 50 Z M130 58 Q140 36 126 30 Q124 44 116 50 Z" fill="${c.accent}" stroke="${c.dark}" stroke-width="2"/>`);
      parts.push(`<ellipse cx="100" cy="80" rx="30" ry="22" fill="${c.belly}"/>`);
      parts.push(bossEyes(c, phase, dead, 88, 112, 74, 7));
      parts.push(`<path d="M86 92 Q100 ${angry ? 84 : 100} 114 92" stroke="#2b2140" stroke-width="4" fill="none"/><path d="M90 92 l3 6 l3 -5 M104 92 l3 6 l3 -5" fill="#fff"/>`);
      if (angry) parts.push(`<g class="cq-rise cq-r1"><path d="M30 40 l4 8 l-8 0 z" fill="${c.accent}"/></g><g class="cq-rise cq-r3"><path d="M170 34 l4 8 l-8 0 z" fill="${c.accent}"/></g>`);
      if (phase >= 2 && !dead) parts.push(`<path d="M70 110 l10 8 l-6 10 M124 100 l-8 12" stroke="${c.dark}" stroke-width="3" fill="none"/>`);
    } else if (id === 'slime') {
      const squash = phase >= 1 && !dead ? 0.94 : 1;
      parts.push(`<g transform="translate(100 150) scale(1 ${squash}) translate(-100 -150)">`
        + `<path d="M24 150 Q14 92 60 66 Q100 44 140 66 Q186 92 176 150 Z" fill="${c.body}" stroke="${c.dark}" stroke-width="3" opacity=".95"/>`
        + `<ellipse cx="74" cy="80" rx="14" ry="8" fill="#fff" opacity=".35"/>`
        + `<circle cx="140" cy="120" r="7" fill="${c.belly}" opacity=".7"/><circle cx="56" cy="128" r="5" fill="${c.belly}" opacity=".7"/></g>`);
      parts.push(`<path d="M72 54 L78 28 L90 46 L100 22 L110 46 L122 28 L128 54 Z" fill="${dead ? '#999' : c.accent}" stroke="#b8860b" stroke-width="2"/><circle cx="100" cy="40" r="4" fill="#e8459a"/>`);
      parts.push(bossEyes(c, phase, dead, 82, 118, 96, 10));
      parts.push(`<path d="M80 122 Q100 ${phase >= 1 ? 112 : 132} 120 122" stroke="#2b2140" stroke-width="4" fill="none" stroke-linecap="round"/>`);
      if (phase >= 2 && !dead) parts.push(`<g class="cq-rise cq-r2"><circle cx="30" cy="96" r="6" fill="${c.body}" opacity=".8"/></g><g class="cq-rise cq-r4"><circle cx="172" cy="90" r="5" fill="${c.body}" opacity=".8"/></g>`);
    } else if (id === 'roc') {
      const storm = phase >= 1 && !dead;
      const wing = `<path d="M84 80 C60 40 18 30 6 50 C24 54 22 70 36 70 C26 82 40 92 60 90 C52 102 70 106 86 98 Z" fill="${c.dark}"/>`;
      parts.push(wing + `<g transform="translate(200 0) scale(-1 1)">${wing}</g>`);
      if (storm) parts.push(`<g class="cq-flicker"><path d="M24 30 l10 14 l-6 2 l10 14" stroke="${c.accent}" stroke-width="4" fill="none"/><path d="M176 26 l-10 14 l6 2 l-10 14" stroke="${c.accent}" stroke-width="4" fill="none"/></g>`);
      parts.push(`<ellipse cx="100" cy="104" rx="40" ry="44" fill="${c.body}" stroke="${c.dark}" stroke-width="3"/><ellipse cx="100" cy="114" rx="24" ry="30" fill="${c.belly}"/>`);
      parts.push(`<path d="M82 146 l-6 8 M90 148 l0 8 M118 146 l6 8 M110 148 l0 8" stroke="#ffb000" stroke-width="4" stroke-linecap="round"/>`);
      parts.push(`<circle cx="100" cy="62" r="28" fill="${c.body}" stroke="${c.dark}" stroke-width="3"/><path d="M84 38 Q90 18 100 34 Q110 18 116 38" fill="${c.accent}"/>`);
      parts.push(`<path d="M92 72 L100 90 L108 72 Z" fill="#ffb000" stroke="#a0620a" stroke-width="2"/>`);
      parts.push(bossEyes(c, phase, dead, 89, 111, 60, 7));
      if (phase >= 2 && !dead) parts.push(`<path d="M76 100 l8 -6 M124 108 l-8 -4" stroke="${c.dark}" stroke-width="3"/>`);
    } else if (id === 'thorn') {
      const bloom = phase >= 1 && !dead;
      parts.push(`<path d="M30 150 Q40 120 60 118 M170 150 Q160 120 140 118 M70 150 Q74 132 84 128 M130 150 Q126 132 116 128" stroke="${c.dark}" stroke-width="8" fill="none" stroke-linecap="round"/>`);
      parts.push(`<ellipse cx="100" cy="104" rx="50" ry="40" fill="${c.body}" stroke="${c.dark}" stroke-width="3"/>`);
      parts.push([[56, 82], [144, 82], [70, 66], [130, 66], [100, 60]].map(([x, y]) => `<path d="M${x} ${y} l-4 -12 l9 7 z" fill="${c.dark}"/>`).join(''));
      const petals = [0, 60, 120, 180, 240, 300].map((a) => `<ellipse cx="100" cy="30" rx="10" ry="18" fill="${bloom ? c.accent : c.belly}" transform="rotate(${a} 100 52)"/>`).join('');
      parts.push(`<g class="${bloom ? 'cq-spin' : ''}" style="transform-origin:100px 52px">${petals}</g><circle cx="100" cy="52" r="18" fill="#ffd166" stroke="#a0620a" stroke-width="2"/>`);
      parts.push(bossEyes(c, phase, dead, 84, 116, 104, 9));
      parts.push(`<path d="M84 124 Q100 ${phase >= 1 ? 116 : 132} 116 124" stroke="#2b2140" stroke-width="4" fill="none" stroke-linecap="round"/><path d="M88 124 l3 6 l3 -5 M106 124 l3 6 l3 -5" fill="#fff"/>`);
      if (phase >= 2 && !dead) parts.push(`<g class="cq-rise cq-r1"><ellipse cx="40" cy="70" rx="5" ry="8" fill="${c.accent}"/></g><g class="cq-rise cq-r3"><ellipse cx="166" cy="62" rx="5" ry="8" fill="${c.accent}"/></g>`);
    } else { // kraken
      const broken = phase >= 2 && !dead;
      const arms = [[46, 120], [66, 132], [88, 140], [112, 140], [134, 132], [154, 120]];
      parts.push(arms.map(([x, y], i) => {
        const short = broken && (i === 1 || i === 4);
        const d = i < 3 ? -1 : 1;
        const len = short ? 14 : 34;
        return `<path d="M${x} ${y - 16} Q${x + d * 14} ${y + len * 0.4} ${x + d * 6} ${y + len - 16}" stroke="${c.body}" stroke-width="13" fill="none" stroke-linecap="round"/>`
          + (short ? `<circle cx="${x + d * 6}" cy="${y + len - 16}" r="5" fill="${c.dark}"/>` : `<circle cx="${x + d * 9}" cy="${y + 4}" r="2.4" fill="${c.belly}"/>`);
      }).join(''));
      parts.push(`<ellipse cx="100" cy="74" rx="62" ry="58" fill="${c.body}" stroke="${c.dark}" stroke-width="3"/>`);
      parts.push(`<ellipse cx="78" cy="40" rx="10" ry="6" fill="#fff" opacity=".25"/><circle cx="130" cy="58" r="6" fill="${c.dark}" opacity=".4"/><circle cx="66" cy="70" r="4" fill="${c.dark}" opacity=".4"/>`);
      parts.push(bossEyes(c, phase, dead, 80, 120, 80, 12));
      parts.push(`<path d="M86 108 Q100 ${phase >= 1 ? 100 : 116} 114 108" stroke="#2b2140" stroke-width="4" fill="none" stroke-linecap="round"/>`);
      if (phase >= 1 && !dead) parts.push(`<g class="cq-rise cq-r2"><circle cx="40" cy="40" r="5" fill="${c.accent}" opacity=".7"/></g><g class="cq-rise cq-r4"><circle cx="164" cy="34" r="4" fill="${c.accent}" opacity=".7"/></g>`);
      parts.push(cracks);
    }
    const cls = `cq-boss ${dead ? 'is-defeated' : ''} phase-${phase}`;
    return `<svg class="${cls}" viewBox="0 0 200 160" width="${size}" height="${Math.round(size * 0.8)}" role="img" aria-label="${(opts.title || id).replace(/"/g, '&quot;')}">${parts.join('')}</svg>`;
  }
  /** Battle effect for an attack (projector raid). kind: archetype; big: a Power Surge version. */
  function attackFx(kind, big) {
    const s = big ? 2.5 : 1.6;
    const svg = (w, body) => `<svg viewBox="0 0 60 60" width="${Math.round(w * s)}" height="${Math.round(w * s)}" aria-hidden="true">${body}</svg>`;
    switch (kind) {
      case 'mage': return svg(70, `<defs><radialGradient id="fxo"><stop offset="0" stop-color="#fff"/><stop offset=".4" stop-color="#ffd166"/><stop offset="1" stop-color="#ff5d2e" stop-opacity="0"/></radialGradient></defs><circle cx="30" cy="30" r="28" fill="url(#fxo)"/><circle cx="30" cy="30" r="9" fill="#fff"/>`);
      case 'ranger': return svg(80, `<path d="M4 30 H48" stroke="#8a5a2b" stroke-width="4"/><path d="M44 22 L58 30 L44 38 Z" fill="#cfd8ea" stroke="#5f6b80"/><path d="M4 24 L12 30 L4 36" stroke="#5fe08a" stroke-width="4" fill="none"/>`);
      case 'healer': return svg(64, `<path d="M30 52 C6 36 10 12 30 22 C50 12 54 36 30 52 Z" fill="#ff8fd0" stroke="#fff" stroke-width="3"/><circle cx="30" cy="30" r="29" fill="none" stroke="#fff3a8" stroke-width="3" opacity=".7"/>`);
      case 'inventor': return svg(60, `<circle cx="30" cy="30" r="16" fill="none" stroke="#ffc46b" stroke-width="10" stroke-dasharray="7 5"/><circle cx="30" cy="30" r="6" fill="#3fe0d0"/>`);
      case 'brawler': return svg(80, `<circle cx="30" cy="30" r="24" fill="none" stroke="#ff8a3d" stroke-width="6"/><circle cx="30" cy="30" r="14" fill="none" stroke="#ffe14d" stroke-width="4"/>`);
      case 'ice': return svg(70, `<path d="M30 2 L38 22 L58 30 L38 38 L30 58 L22 38 L2 30 L22 22 Z" fill="#bff7ff" stroke="#4fc3ff" stroke-width="2"/><circle cx="30" cy="30" r="6" fill="#fff"/>`);
      case 'meteor': return svg(110, `<defs><radialGradient id="fxm"><stop offset="0" stop-color="#fff3a8"/><stop offset=".5" stop-color="#ff8a3d"/><stop offset="1" stop-color="#b3261e"/></radialGradient></defs><path d="M2 2 L34 22 L22 34 Z" fill="#ffb000" opacity=".7"/><circle cx="38" cy="38" r="18" fill="url(#fxm)" stroke="#5a1a0a" stroke-width="2"/>`);
      case 'rocket': return svg(90, `<path d="M6 30 Q2 24 8 22 L14 26 Z M6 30 Q2 36 8 38 L14 34 Z" fill="#ff8a3d"/><rect x="12" y="24" width="32" height="12" rx="6" fill="#cfd8ea" stroke="#5f6b80" stroke-width="2"/><path d="M44 24 L56 30 L44 36 Z" fill="#ff5d5d"/><circle cx="26" cy="30" r="3" fill="#3fe0d0"/>`);
      case 'nova': return svg(120, `<circle cx="30" cy="30" r="26" fill="none" stroke="#fff3a8" stroke-width="5"/><circle cx="30" cy="30" r="17" fill="none" stroke="#ff8fd0" stroke-width="4"/><circle cx="30" cy="30" r="8" fill="#fff"/>`);
      case 'bash': return svg(90, `<path d="M14 8 H46 V30 Q46 48 30 56 Q14 48 14 30 Z" fill="#3d6fd6" stroke="#fff" stroke-width="3"/><path d="M30 16 V44 M20 26 H40" stroke="#ffd166" stroke-width="5"/>`);
      case 'uppercut': return svg(90, `<path d="M22 58 Q18 30 30 6 Q42 30 38 58 Z" fill="#ff8a3d" opacity=".85"/><circle cx="30" cy="14" r="10" fill="#ffe14d" stroke="#a83516" stroke-width="2"/>`);
      default: return svg(90, `<path d="M8 50 Q30 4 54 12 Q34 18 14 54 Z" fill="#fff" opacity=".95"/><path d="M14 46 Q32 12 50 16" stroke="#9fe8ff" stroke-width="3" fill="none"/>`); // knight slash
    }
  }
  /** A boss's own counterattack, flying at the heroes. */
  function bossAttackFx(id) {
    const c = BOSS_COLORS[id] || BOSS_COLORS.kraken;
    const svg = (body) => `<svg viewBox="0 0 80 80" width="150" height="150" aria-hidden="true">${body}</svg>`;
    switch (id) {
      case 'wyrm': return svg(`<path d="M76 40 Q50 18 6 26 Q20 40 6 54 Q50 62 76 40 Z" fill="#ff8a3d" opacity=".9"/><path d="M70 40 Q50 30 22 34 Q30 40 22 46 Q50 50 70 40 Z" fill="#ffe14d"/>`);
      case 'yeti': return svg(`<circle cx="40" cy="40" r="24" fill="#f4fbff" stroke="#9fc6ee" stroke-width="3"/><circle cx="32" cy="34" r="5" fill="#d9ecff"/>`);
      case 'roc': return svg(`<path d="M46 4 L22 42 L38 42 L30 76 L60 30 L42 30 Z" fill="#7ff3ff" stroke="#fff" stroke-width="2"/>`);
      case 'thorn': return svg(`<path d="M76 40 Q50 20 28 40 Q50 60 76 40" stroke="#4f8f3a" stroke-width="9" fill="none"/><path d="M50 30 l-5 -8 M40 47 l-6 7 M60 46 l3 8" stroke="#24521a" stroke-width="4"/><circle cx="24" cy="40" r="8" fill="#e8459a"/>`);
      case 'colossus': return svg(`<path d="M18 30 L40 14 L64 24 L66 50 L44 66 L20 56 Z" fill="#7b8597" stroke="#3f4656" stroke-width="3"/><path d="M34 32 l10 8 l-6 10" stroke="#3f4656" stroke-width="2" fill="none"/>`);
      case 'slime': return svg(`<path d="M10 50 Q14 22 40 20 Q66 22 70 50 Q56 62 40 56 Q24 62 10 50 Z" fill="${c.body}" stroke="${c.dark}" stroke-width="3" opacity=".95"/><circle cx="30" cy="34" r="5" fill="#fff" opacity=".5"/>`);
      default: return svg(`<circle cx="40" cy="40" r="22" fill="#2b1a5c"/><circle cx="26" cy="54" r="10" fill="#2b1a5c"/><circle cx="56" cy="28" r="8" fill="#2b1a5c"/><circle cx="34" cy="34" r="5" fill="#6d4bd8"/>`); // kraken ink
    }
  }
  function impactFx(big) {
    const n = big ? 12 : 8;
    const rays = Array.from({ length: n }, (_, i) => `<path d="M50 50 L${(50 + Math.cos((i / n) * 6.283) * 46).toFixed(1)} ${(50 + Math.sin((i / n) * 6.283) * 46).toFixed(1)}" stroke="${big ? '#ffd166' : '#fff'}" stroke-width="${big ? 6 : 4}" stroke-linecap="round"/>`).join('');
    return `<svg viewBox="0 0 100 100" width="${big ? 260 : 160}" height="${big ? 260 : 160}" aria-hidden="true"><circle cx="50" cy="50" r="22" fill="${big ? '#ffd166' : '#fff'}" opacity=".85"/>${rays}</svg>`;
  }

  function trophy(id, size) {
    const c = BOSS_COLORS[id] || BOSS_COLORS.kraken;
    return `<svg class="ic" viewBox="0 0 24 24" width="${size || 18}" height="${size || 18}" aria-hidden="true"><path d="M7 3h10v4a5 5 0 0 1-10 0z" fill="${GOLD}" stroke="#b8860b"/><path d="M7 5H4a3 3 0 0 0 3 4M17 5h3a3 3 0 0 1-3 4" fill="none" stroke="#b8860b" stroke-width="1.5"/><rect x="10.5" y="12" width="3" height="5" fill="#b8860b"/><rect x="7" y="17" width="10" height="3" rx="1" fill="${c.body}"/></svg>`;
  }

  root.Art = { ARCH, SKIN, AURA_TIERS, auraTier, HAIR_STYLES, lookOf, character, pet, PETS, boss, trophy, attackFx, bossAttackFx, impactFx, BOSS_COLORS, coin, xpGem, badge, levelShield, star };
})(window);
