/* ============================================================
 * 言值擂台 · 点将图
 * 主流模型家族直接使用厂商品牌图标（assets/avatars/*.svg）；
 * 尚未收录图标的家族与“主审/无名奇士”沿用原创 SVG 拟人面具。
 * ============================================================ */

/* 家族 → 本地图标文件（相对 index.html）。新增家族把同款 SVG 放进 assets/avatars/ 即可。 */
const FAMILY_LOGOS = {
  qwen: 'assets/avatars/qwen.svg',
  deepseek: 'assets/avatars/deepseek.svg',
  kimi: 'assets/avatars/kimi.svg',
  glm: 'assets/avatars/glm.svg',
  doubao: 'assets/avatars/doubao.svg',
  minimax: 'assets/avatars/minimax.svg',
  wenxin: 'assets/avatars/wenxin.svg',
  hunyuan: 'assets/avatars/hunyuan.svg',
  gpt: 'assets/avatars/gpt.svg',
  claude: 'assets/avatars/claude.svg',
  gemini: 'assets/avatars/gemini.svg',
  llama: 'assets/avatars/llama.svg',
  mistral: 'assets/avatars/mistral.svg',
  grok: 'assets/avatars/grok.svg',
};

function hashString(input) {
  let h = 2166136261;
  const s = String(input || '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function detectFamily(id, ownedBy = '') {
  const hay = `${id || ''} ${ownedBy || ''}`;
  for (const [family, re] of FAMILY_RULES) {
    if (re.test(hay)) return family;
  }
  return 'other';
}

function familyName(family) {
  return (FAMILY_META[family] || FAMILY_META.other).name;
}

const A_EYES = (cx1 = 52, cx2 = 68, cy = 61, r = 2.7, fill = '#fffaf0') =>
  `<g class="a-eyes" fill="${fill}"><ellipse cx="${cx1}" cy="${cy}" rx="${r}" ry="${r * 1.15}"/><ellipse cx="${cx2}" cy="${cy}" rx="${r}" ry="${r * 1.15}"/></g>`;

const A_MOUTH = (d, stroke = '#fffaf0', width = 2.3) =>
  `<path class="a-mouth" d="${d}" fill="none" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;

function avatarSvg(family, seed = '') {
  const f = FAMILY_META[family] ? family : 'other';
  const m = FAMILY_META[f];
  const cream = '#fff7e8';
  const gold = '#e5b865';
  const seedHash = hashString(seed || f);
  const ring = `
    <circle cx="60" cy="60" r="56.5" fill="${m.soft}"/>
    <circle cx="60" cy="60" r="55" fill="none" stroke="${m.primary}" stroke-width="2.2" opacity=".45"/>
    <circle cx="60" cy="60" r="49.5" fill="none" stroke="${m.primary}" stroke-width=".8" stroke-dasharray="1.2 5" opacity=".65"/>
    <circle cx="60" cy="4.5" r="1.8" fill="${gold}"/>
    <circle cx="108" cy="76" r="1.4" fill="${m.primary}" opacity=".6"/>
    <circle cx="15" cy="36" r="1.3" fill="${m.primary}" opacity=".5"/>
  `;

  let art = '';

  if (f === 'qwen') {
    art = `
      <path d="M60 35V25" stroke="${m.primary}" stroke-width="3" stroke-linecap="round"/>
      <circle cx="60" cy="22" r="4.3" fill="${gold}" stroke="${m.deep}" stroke-width="1.2"/>
      <circle cx="60" cy="64" r="30" fill="${m.primary}"/>
      <path d="M37 68c0-13 9-23 23-23 13 0 22 9 22 19 0 12-11 20-23 20-12 0-22-7-22-16" fill="none" stroke="${cream}" stroke-width="3.6" stroke-linecap="round" opacity=".92"/>
      <path d="M84 84l9 7" stroke="${m.primary}" stroke-width="4.5" stroke-linecap="round"/>
      ${A_EYES(51.5, 68.5, 60, 2.8)}
      ${A_MOUTH('M54.5 72.5c4.2 4.2 7.5 4.2 11.5 0', cream, 2.4)}
      <path d="M43 47c4-5 9-8 15-8" fill="none" stroke="${cream}" stroke-width="2.4" stroke-linecap="round" opacity=".3"/>
    `;
  } else if (f === 'deepseek') {
    art = `
      <g fill="none" stroke="${m.primary}" stroke-width="2.6" stroke-linecap="round">
        <path d="M47 35c0-6 4-8 4-13"/><path d="M54 36c4-5 10-4 12-10"/>
      </g>
      <circle cx="44" cy="27" r="2.3" fill="${m.primary}"/><circle cx="69" cy="24" r="1.6" fill="${m.primary}" opacity=".7"/>
      <path d="M20 64c7-16 23-26 44-22 11 2 18 7 25 4-1 8-6 14-13 17 6 5 14 7 22 7-9 9-22 9-32 5-12 7-30 5-40-3-4-3-6-2-6-8z" fill="${m.primary}"/>
      <path d="M31 73c10 9 26 9 38 2" fill="none" stroke="${cream}" stroke-width="3" stroke-linecap="round" opacity=".72"/>
      <path d="M87 55c7-6 10-1 17-7-1 8-5 13-10 16" fill="none" stroke="${m.primary}" stroke-width="5" stroke-linecap="round"/>
      ${A_EYES(48.5, 64.5, 58, 2.7)}
      ${A_MOUTH('M53 67.5c3 2.8 6 2.8 9 0', cream, 2.1)}
      <path d="M36 50c5-5 12-8 20-8" fill="none" stroke="${cream}" stroke-width="2.4" stroke-linecap="round" opacity=".3"/>
    `;
  } else if (f === 'kimi') {
    art = `
      <circle cx="60" cy="61" r="41" fill="${m.ink}"/>
      <g fill="${gold}">
        <path d="M31 35l1.8 4.8 4.8 1.8-4.8 1.8L31 48l-1.8-4.6-4.8-1.8 4.8-1.8z"/>
        <circle cx="89" cy="36" r="1.7"/><circle cx="82" cy="80" r="1.5"/><circle cx="34" cy="82" r="1.2"/>
        <path d="M90 48l1.2 3.1 3.1 1.2-3.1 1.2L90 56.6l-1.2-3.1-3.1-1.2 3.1-1.2z" opacity=".8"/>
      </g>
      <circle cx="59" cy="62" r="29" fill="#f3d187"/>
      <circle cx="48" cy="51" r="6" fill="${m.primary}" opacity=".16"/>
      <circle cx="70" cy="75" r="4" fill="${m.primary}" opacity=".16"/>
      <circle cx="70" cy="49" r="3" fill="${m.primary}" opacity=".12"/>
      ${A_EYES(50, 68, 61, 3, m.ink)}
      ${A_MOUTH('M54 71c4 4 8 4 12 0', m.ink, 2.4)}
      <path d="M40 88c5 2 12 3 19 3s14-1 19-3" fill="none" stroke="${gold}" stroke-width="1.4" opacity=".6"/>
    `;
  } else if (f === 'glm') {
    art = `
      <path d="M60 23c3.5 18 11.5 26 31 30-19.5 4-27.5 12-31 32-3.5-20-11.5-28-31-32 19.5-4 27.5-12 31-30z" fill="${m.primary}"/>
      <path d="M84 25c1.4 7 4.4 10 12 12-7.6 2-10.6 5-12 12-1.4-7-4.4-10-12-12 7.6-2 10.6-5 12-12z" fill="${gold}" opacity=".95"/>
      <path d="M30 75c1 5 3 7 8 8-5 1-7 3-8 8-1-5-3-7-8-8 5-1 7-3 8-8z" fill="${m.primary}" opacity=".55"/>
      ${A_EYES(52.5, 67.5, 60.5, 2.6)}
      ${A_MOUTH('M54.5 68.5q5.5 4.5 11 0', cream, 2.3)}
    `;
  } else if (f === 'doubao') {
    art = `
      <path d="M36 41c10-17 35-21 48-7 15 15 11 42-4 52-17 11-39 5-47-12-5-10-4-23 3-33z" fill="${m.primary}"/>
      <path d="M42 47c7-10 20-14 32-11" fill="none" stroke="${cream}" stroke-width="3.2" stroke-linecap="round" opacity=".28"/>
      <ellipse cx="46" cy="73" rx="7" ry="4.5" fill="${gold}" opacity=".85"/>
      <ellipse cx="76" cy="42" rx="5" ry="3.3" fill="${gold}" opacity=".65"/>
      ${A_EYES(51.5, 69, 58, 2.8)}
      ${A_MOUTH('M53.5 68c4.2 5.2 9 5.2 13 0', cream, 2.5)}
      <circle cx="43" cy="64" r="3.4" fill="#ffb198" opacity=".6"/>
      <circle cx="80" cy="64" r="3.4" fill="#ffb198" opacity=".55"/>
    `;
  } else if (f === 'minimax') {
    art = `
      <path d="M29 61c0-19 13-33 31-33s31 14 31 33" fill="none" stroke="${m.primary}" stroke-width="5.5" stroke-linecap="round" opacity=".85"/>
      <rect x="22" y="55" width="10" height="23" rx="5" fill="${m.primary}"/>
      <rect x="88" y="55" width="10" height="23" rx="5" fill="${m.primary}"/>
      <circle cx="60" cy="64" r="28" fill="${m.primary}"/>
      <g fill="${cream}" opacity=".95">
        <rect x="32" y="68" width="3" height="12" rx="1.5"/><rect x="38" y="63" width="3" height="19" rx="1.5"/>
        <rect x="80" y="63" width="3" height="19" rx="1.5"/><rect x="86" y="68" width="3" height="12" rx="1.5"/>
      </g>
      ${A_EYES(51.5, 68.5, 60, 2.7)}
      ${A_MOUTH('M53 70c4 4 10 4 14 0', cream, 2.4)}
      ${A_MOUTH('M45 83c5 3 10 4 15 4s11-1 15-4', gold, 1.8)}
    `;
  } else if (f === 'wenxin') {
    art = `
      <path d="M60 23c9 15 22 32 22 47 0 15-9 26-22 26s-22-11-22-26c0-15 13-32 22-47z" fill="${m.primary}"/>
      <path d="M60 33v19" stroke="${cream}" stroke-width="2.6" stroke-linecap="round" opacity=".8"/>
      <circle cx="60" cy="58" r="2.8" fill="${cream}"/>
      ${A_EYES(51.5, 68.5, 64, 2.6)}
      ${A_MOUTH('M54 73c4 3.5 8 3.5 12 0', cream, 2.3)}
      <circle cx="60" cy="86" r="3.2" fill="${m.deep}" opacity=".75"/>
      <path d="M94 78c-2 6-6 10-12 12 6 1 10 4 12 9 1-5 5-8 10-9-5-2-8-6-10-12z" fill="${gold}" opacity=".9"/>
      <path d="M26 48c1.3 4.3 3.7 6.7 8 8-4.3 1.3-6.7 3.7-8 8-1.3-4.3-3.7-6.7-8-8 4.3-1.3 6.7-3.7 8-8z" fill="${m.primary}" opacity=".45"/>
    `;
  } else if (f === 'hunyuan') {
    art = `
      <g fill="none" stroke="${m.primary}" stroke-width="2.3">
        <ellipse cx="60" cy="61" rx="42" ry="14" transform="rotate(-28 60 61)" opacity=".65"/>
        <ellipse cx="60" cy="61" rx="37" ry="12" transform="rotate(38 60 61)" stroke-dasharray="3 5" opacity=".5"/>
      </g>
      <circle cx="60" cy="61" r="27" fill="${m.primary}"/>
      <circle cx="60" cy="61" r="21" fill="none" stroke="${cream}" stroke-width="1.1" opacity=".4"/>
      ${A_EYES(52, 68, 58, 2.7)}
      ${A_MOUTH('M54 67.5c4 4 8 4 12 0', cream, 2.4)}
      <circle cx="84" cy="33" r="3.4" fill="${gold}"/>
      <circle cx="31" cy="87" r="2" fill="${gold}" opacity=".8"/>
    `;
  } else if (f === 'gpt') {
    let petals = '';
    for (let i = 0; i < 6; i++) {
      petals += `<circle cx="60" cy="43" r="16.5" transform="rotate(${i * 60} 60 61)"/>`;
    }
    art = `
      <g fill="none" stroke="${m.primary}" stroke-width="4.6" stroke-linecap="round" opacity=".95">${petals}</g>
      <circle cx="60" cy="61" r="19" fill="${cream}" stroke="${m.primary}" stroke-width="1.5"/>
      ${A_EYES(53, 67, 59.5, 2.4, m.ink)}
      ${A_MOUTH('M54.5 67c3.5 3.3 7.5 3.3 11 0', m.ink, 2.2)}
      <circle cx="90" cy="28" r="2.2" fill="${gold}"/>
    `;
  } else if (f === 'claude') {
    const rays = [];
    for (let i = 0; i < 12; i++) {
      const a = (i * 30 * Math.PI) / 180;
      const r1 = 31;
      const r2 = i % 2 === 0 ? 49 : 43;
      rays.push(`<path d="M${(60 + Math.cos(a) * r1).toFixed(1)} ${(60 + Math.sin(a) * r1).toFixed(1)}L${(60 + Math.cos(a) * r2).toFixed(1)} ${(60 + Math.sin(a) * r2).toFixed(1)}" stroke-linecap="round"/>`);
    }
    art = `
      <g stroke="${m.primary}" stroke-width="4" opacity=".92">${rays.join('')}</g>
      <circle cx="60" cy="60" r="25" fill="${m.primary}"/>
      ${A_EYES(52.5, 67.5, 57, 2.7)}
      ${A_MOUTH('M54 66c4 4.5 8 4.5 12 0', cream, 2.4)}
      <circle cx="92" cy="79" r="5" fill="${gold}" opacity=".75"/>
    `;
  } else if (f === 'gemini') {
    art = `
      <path d="M60 22c4 20 16 32 36 37-20 4-32 16-36 38-4-22-16-34-36-38 20-5 32-17 36-37z" fill="${m.primary}"/>
      <path d="M86 23c1.7 8.5 5.5 12.3 14 14-8.5 1.7-12.3 5.5-14 14-1.7-8.5-5.5-12.3-14-14 8.5-1.7 12.3-5.5 14-14z" fill="${gold}"/>
      <path d="M34 73c1 4.8 3.2 7 8 8-4.8 1-7 3.2-8 8-1-4.8-3.2-7-8-8 4.8-1 7-3.2 8-8z" fill="${cream}" opacity=".7"/>
      ${A_EYES(52.5, 67.5, 60, 2.6)}
      ${A_MOUTH('M54.5 68c4 4 7.5 4 11 0', cream, 2.3)}
    `;
  } else if (f === 'llama') {
    art = `
      <ellipse cx="38" cy="41" rx="6" ry="13" transform="rotate(-19 38 41)" fill="${m.primary}"/>
      <ellipse cx="52" cy="37" rx="5.5" ry="12" transform="rotate(-4 52 37)" fill="${m.primary}"/>
      <ellipse cx="42" cy="44" rx="2.2" ry="7" transform="rotate(-19 42 44)" fill="${m.soft}"/>
      <ellipse cx="52" cy="41" rx="2" ry="6" transform="rotate(-4 52 41)" fill="${m.soft}"/>
      <rect x="35" y="42" width="32" height="50" rx="15" fill="${m.primary}"/>
      <rect x="55" y="68" width="41" height="28" rx="14" fill="${m.primary}"/>
      <rect x="61" y="88" width="7" height="16" rx="3.5" fill="${m.deep}"/>
      <rect x="80" y="88" width="7" height="16" rx="3.5" fill="${m.deep}"/>
      <circle cx="89" cy="82" r="7" fill="${m.soft}"/>
      <circle cx="90" cy="77" r="3" fill="${gold}"/>
      ${A_EYES(44.5, 57.5, 56, 2.6)}
      <ellipse cx="51" cy="67" rx="9.5" ry="6.2" fill="${m.soft}"/>
      ${A_MOUTH('M47.5 66.5c2.2 2 4.8 2 7 0', m.ink, 2)}
      <path d="M69 76c6-3 11-2 15 2" fill="none" stroke="${m.soft}" stroke-width="2.2" stroke-linecap="round" opacity=".55"/>
    `;
  } else if (f === 'mistral') {
    art = `
      <circle cx="60" cy="62" r="29" fill="${m.primary}"/>
      <g fill="none" stroke="${cream}" stroke-width="3" stroke-linecap="round" opacity=".88">
        <path d="M31 50c10-8 20-8 30-2s20 6 30-2"/>
        <path d="M26 63c12-7 22-6 32 0s20 6 32-1"/>
        <path d="M32 79c10-6 21-6 31-1s18 4 25 0" opacity=".55"/>
      </g>
      <path d="M85 27l11-8-5 11 11-3-12 11z" fill="${gold}" opacity=".85"/>
      ${A_EYES(51.5, 68.5, 59, 2.7)}
      ${A_MOUTH('M54 68c4 4 8 4 12 0', cream, 2.4)}
    `;
  } else if (f === 'grok') {
    art = `
      <circle cx="60" cy="61" r="31" fill="${m.primary}"/>
      <path d="M37 84L82 37" stroke="${gold}" stroke-width="4" stroke-linecap="round"/>
      <path d="M39 40l16 12M68 70l15 11" stroke="${m.soft}" stroke-width="2.2" stroke-linecap="round" opacity=".55"/>
      ${A_EYES(51.5, 68.5, 60, 2.6)}
      ${A_MOUTH('M54 70c3 3.5 9 3.5 12 0', cream, 2.3)}
      <circle cx="87" cy="31" r="2.4" fill="${m.primary}"/>
    `;
  } else if (f === 'judge') {
    art = `
      <path d="M22 97c3-19 19-28 38-28s35 9 38 28z" fill="${m.primary}"/>
      <path d="M49 72l11 14 11-14" fill="none" stroke="${gold}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="60" cy="58" r="22" fill="#f6dfbf" stroke="${m.primary}" stroke-width="2.5"/>
      <path d="M38 46c4-15 39-15 44 0" fill="${m.primary}"/>
      <rect x="34" y="43" width="52" height="8" rx="4" fill="${m.primary}"/>
      <circle cx="60" cy="34" r="7" fill="${gold}" stroke="${m.deep}" stroke-width="1.5"/>
      ${A_EYES(51, 69, 59, 2.7, m.ink)}
      ${A_MOUTH('M53 67c4 5 10 5 14 0', m.ink, 2.4)}
      <path d="M50 76c6 2 14 2 20 0" fill="none" stroke="${m.primary}" stroke-width="1.8" stroke-linecap="round" opacity=".55"/>
    `;
  } else {
    const variants = [
      { eye: 'round', pattern: 'dots' },
      { eye: 'sleepy', pattern: 'stripes' },
      { eye: 'sharp', pattern: 'rings' },
      { eye: 'star', pattern: 'dots' },
    ];
    const v = variants[seedHash % variants.length];
    const palette = ['#7c5a35', '#385e74', '#8a4d52', '#566b3f', '#6c4e84'];
    const primary = palette[seedHash % palette.length];
    let eyes = A_EYES(51.5, 68.5, 60, 2.7);
    if (v.eye === 'sleepy') eyes = `<g class="a-eyes" fill="none" stroke="${cream}" stroke-width="2.6" stroke-linecap="round"><path d="M46 61q5 4 10 0"/><path d="M64 61q5 4 10 0"/></g>`;
    if (v.eye === 'sharp') eyes = `<g class="a-eyes" fill="${cream}"><path d="M46 57l11 4-11 4z"/><path d="M74 57l-11 4 11 4z"/></g>`;
    if (v.eye === 'star') eyes = `<g class="a-eyes" fill="${cream}"><path d="M51 55l1.7 3.6 3.9.4-2.9 2.6.8 3.9-3.5-2-3.5 2 .8-3.9-2.9-2.6 3.9-.4z"/><path d="M69 55l1.7 3.6 3.9.4-2.9 2.6.8 3.9-3.5-2-3.5 2 .8-3.9-2.9-2.6 3.9-.4z"/></g>`;
    let decoration = '';
    if (v.pattern === 'dots') decoration = `<g fill="${cream}" opacity=".25"><circle cx="36" cy="40" r="2"/><circle cx="84" cy="42" r="2"/><circle cx="88" cy="82" r="1.6"/><circle cx="34" cy="82" r="1.6"/></g>`;
    if (v.pattern === 'stripes') decoration = `<g stroke="${cream}" stroke-width="1.2" opacity=".25"><path d="M35 82l8-8M44 86l9-9M79 43l9-9M76 37l8-8"/></g>`;
    if (v.pattern === 'rings') decoration = `<g fill="none" stroke="${cream}" stroke-width="1.2" opacity=".3"><circle cx="60" cy="60" r="37"/><circle cx="60" cy="60" r="41"/></g>`;
    art = `
      <path d="M60 26c24 0 38 16 38 36 0 14-8 20-16 25-8 6-13 12-22 12s-14-6-22-12c-8-5-16-11-16-25 0-20 14-36 38-36z" fill="${primary}"/>
      <path d="M36 47c7-10 17-15 28-15s22 5 28 15" fill="none" stroke="${cream}" stroke-width="2.5" opacity=".28"/>
      ${decoration}
      ${eyes}
      ${A_MOUTH('M53 68c4.5 4.5 9.5 4.5 14 0', cream, 2.4)}
      <path d="M60 30v9" stroke="${gold}" stroke-width="3" stroke-linecap="round"/>
      <circle cx="60" cy="28" r="4" fill="${gold}" stroke="${primary}" stroke-width="1.2"/>
    `;
  }

  return `<svg class="avatar-svg" viewBox="0 0 120 120" aria-hidden="true" focusable="false" style="--blink-delay:${((seedHash % 37) / 10 + 3.2).toFixed(1)}s">${ring}${art}</svg>`;
}

function avatarMarkup(family, seed = '', extraClass = '') {
  const f = FAMILY_META[family] ? family : 'other';
  const m = FAMILY_META[f];
  const vars = `--fam:${m.primary};--fam-deep:${m.deep};--fam-soft:${m.soft};--fam-ink:${m.ink}`;
  const logo = FAMILY_LOGOS[f];
  if (logo) {
    return `<span class="avatar avatar-logo ${extraClass}" data-family="${f}" style="${vars}"><img class="avatar-logo-img" src="${logo}" alt="${escapeHtml(m.name)} 图标" draggable="false"></span>`;
  }
  return `<span class="avatar ${extraClass}" data-family="${f}" style="${vars}">${avatarSvg(f, seed)}</span>`;
}

function avatarDataForModel(model) {
  return {
    family: model && model.family ? model.family : 'other',
    seed: model && model.id ? model.id : '',
  };
}
