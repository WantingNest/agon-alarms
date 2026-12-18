/* =========================================================
   Agōn — avatar-svg.js
   2D SVG fallback athlete + shared tier/look constants.
   avatar.js uses this only when WebGL is unavailable.

   Look (customizable, saved in the profile)
     frame : 'm' | 'f'                      body frame
     hair  : 'crop' | 'buzz' | 'tied' | 'long' | 'none'
     beard : 'none' | 'stubble' | 'full'
     color : key of HOLO_COLORS             projection colour
     depth : 0–1                            body fill density

   Physique mirroring
   - push / pull / core / lower are continuous tier values (0–5),
     so the body changes a little after every session:
       push  → pectorals, front deltoids, triceps, arm mass
       pull  → lats (V-taper), traps, biceps, neck
       core  → waist tightness, abdominal & oblique definition
       lower → quadriceps sweep, calves, hips
   - Definition lines brighten with tier; at tier 3+ extra
     contour lines appear.

   Articulation (CSS-animated groups; each rotates about its joint)
     .nk neck · .sh shoulder · .el elbow · .wr wrist
     .av-upper torso · .av-chest breathing
     .hp hip · .kn knee · .an ankle · .av-body whole body
   ========================================================= */

export const TIER_STEPS = [0, 120, 350, 800, 1600, 3000];
export const TIER_NAMES = ['Novice', 'Trained', 'Athletic', 'Strong', 'Elite', 'Legend'];
export const REGIONS = ['push', 'pull', 'core', 'lower'];

/** Body (muscle) colour options. */
/** Skin tones (c = base, hi = lighter undertone used for subtle variation). */
export const HOLO_COLORS = {
  // natural skin tones
  porcelain: { name: 'Porcelain', c: '#F1D3C0', hi: '#FBE7DA' },
  light:  { name: 'Light', c: '#E9C3A6', hi: '#F6DCC8' },
  fair:   { name: 'Fair', c: '#D9A887', hi: '#EDC4A8' },
  olive:  { name: 'Olive', c: '#C49A6C', hi: '#DBB78D' },
  medium: { name: 'Medium', c: '#BF8A64', hi: '#D9A985' },
  golden: { name: 'Golden', c: '#B57F4E', hi: '#CF9E71' },
  tan:    { name: 'Tan', c: '#A06D48', hi: '#BE8C66' },
  brown:  { name: 'Brown', c: '#7A4E32', hi: '#986A4C' },
  deep:   { name: 'Deep', c: '#53331F', hi: '#704A33' },
  ebony:  { name: 'Ebony', c: '#3A2418', hi: '#55382A' },
  // fantasy colours
  stone:  { name: 'Stone', c: '#8E8A85', hi: '#B3ADA5', fx: true },
  marble: { name: 'Marble', c: '#D8D6D3', hi: '#ECEAE7', fx: true },
  ice:    { name: 'Ice', c: '#CFE6F5', hi: '#F0F8FF', fx: true },
  azure:  { name: 'Azure', c: '#3F7FD9', hi: '#79A9EE', fx: true },
  teal:   { name: 'Teal', c: '#1FA5A0', hi: '#5CCBC4', fx: true },
  mint:   { name: 'Mint', c: '#7FD9B5', hi: '#B2EDD3', fx: true },
  alien:  { name: 'Alien', c: '#5FB648', hi: '#8FD776', fx: true },
  yellow: { name: 'Yellow', c: '#F2CF2E', hi: '#FBE57A', fx: true },
  gold:   { name: 'Gold', c: '#D3A43A', hi: '#F0CC6E', fx: true },
  lava:   { name: 'Lava', c: '#E05A2A', hi: '#F4925F', fx: true },
  crimson:{ name: 'Crimson', c: '#B8303A', hi: '#DA5E66', fx: true },
  pink:   { name: 'Bubblegum', c: '#EE86B4', hi: '#F8B4D3', fx: true },
  violet: { name: 'Violet', c: '#8458D2', hi: '#AE8AE8', fx: true },
  shadow: { name: 'Shadow', c: '#2B2C33', hi: '#4A4C57', fx: true },
};

/** Skin colour for a look: a named swatch, or look.skinHex when color is 'custom'. */
export function skinColor(look) {
  if (look && look.color === 'custom' && /^#[0-9a-f]{6}$/i.test(look.skinHex || '')) {
    const n = parseInt(look.skinHex.slice(1), 16), mix = v => Math.round(v + (255 - v) * 0.3);
    const hi = '#' + [n >> 16, (n >> 8) & 255, n & 255].map(v => mix(v).toString(16).padStart(2, '0')).join('');
    return { name: 'Custom', c: look.skinHex, hi };
  }
  return HOLO_COLORS[look && look.color] || HOLO_COLORS.medium;
}
/** Hair colours: natural, then fantasy (fx). */
export const HAIR_COLORS = {
  black:    { name: 'Black', c: '#151313' },
  espresso: { name: 'Espresso', c: '#2E1F17' },
  brown:    { name: 'Brown', c: '#5A3B26' },
  auburn:   { name: 'Auburn', c: '#7A3420' },
  ginger:   { name: 'Ginger', c: '#B5562A' },
  blonde:   { name: 'Blonde', c: '#C9A56A' },
  platinum: { name: 'Platinum', c: '#E6DDCB' },
  grey:     { name: 'Grey', c: '#9A9792' },
  red:      { name: 'Red', c: '#C4232C', fx: true },
  pink:     { name: 'Pink', c: '#F07AB8', fx: true },
  purple:   { name: 'Purple', c: '#7B4BD1', fx: true },
  blue:     { name: 'Blue', c: '#2F6FE0', fx: true },
  teal:     { name: 'Teal', c: '#16A6A0', fx: true },
  green:    { name: 'Green', c: '#3FAE5A', fx: true },
  yellow:   { name: 'Yellow', c: '#F2CF2E', fx: true },
  white:    { name: 'White', c: '#F4F6FA', fx: true },
};
/** Accessory colours. */
export const ACC_COLORS = {
  black:  { name: 'Black', c: '#1B1D23' },
  white:  { name: 'White', c: '#EEF0F3' },
  grey:   { name: 'Grey', c: '#7D8391' },
  cyan:   { name: 'Cyan', c: '#00E5FF' },
  ember:  { name: 'Ember', c: '#FF5722' },
  red:    { name: 'Red', c: '#D7263D' },
  blue:   { name: 'Blue', c: '#2F6FE0' },
  green:  { name: 'Green', c: '#2BB673' },
  purple: { name: 'Purple', c: '#7B4BD1' },
  pink:   { name: 'Pink', c: '#F07AB8' },
  yellow: { name: 'Yellow', c: '#F2CF2E' },
  tan:    { name: 'Tan', c: '#B98A5A' },
};
/** Outfit colour sets: shirt, pants, shoes, stripe / logo accent. */
export const OUTFITS = {
  studio: { name: 'Studio', shirt: '#3A3F4B', pants: '#14171F', shoes: '#D8DBE1', accent: '#2A2F3A' },
  sunset: { name: 'Sunset', shirt: '#FF6B5A', pants: '#25306B', shoes: '#FFD23F', accent: '#FFD23F' },
  ocean:  { name: 'Ocean', shirt: '#1EC8D6', pants: '#16407A', shoes: '#FFFFFF', accent: '#FFFFFF' },
  citrus: { name: 'Citrus', shirt: '#B6E83A', pants: '#2B2F38', shoes: '#FF8A1F', accent: '#FF8A1F' },
  berry:  { name: 'Berry', shirt: '#FF4FA3', pants: '#4B2A86', shoes: '#F4F0FF', accent: '#7FE7FF' },
  sky:    { name: 'Sky', shirt: '#7CB8FF', pants: '#F2F3F7', shoes: '#3D7BFF', accent: '#3D7BFF' },
  classic:{ name: 'Classic', shirt: '#4A505E', pants: '#1C1E23', shoes: '#D8DBE1', accent: '#8E95A3' },
};

/** Colour working muscles turn during a set. */
export const HI_COLORS = {
  cyan:    { name: 'Cyan', c: '#00E5FF' },
  volt:    { name: 'Volt', c: '#C6FF3D' },
  ember:   { name: 'Ember', c: '#FF6D00' },
  gold:    { name: 'Gold', c: '#FFC94D' },
  magenta: { name: 'Magenta', c: '#FF3DAA' },
};
export const LOOK_OPTIONS = {
  frame: [['m', 'Male'], ['f', 'Female']],
  accHead: [['none', 'None'], ['cap', 'Cap'], ['capback', 'Cap backwards'], ['beanie', 'Beanie'], ['headband', 'Headband']],
  accEyes: [['none', 'None'], ['glasses', 'Glasses'], ['shades', 'Sunglasses'], ['sport', 'Sport shades']],
  accEars: [['none', 'None'], ['headphones', 'Headphones'], ['buds', 'Earbuds']],
  accNeck: [['none', 'None'], ['chain', 'Gold chain']],
  accWrist: [['none', 'None'], ['watch', 'Smartwatch'], ['bands', 'Sweatbands'], ['both', 'Watch + band']],
  accHands: [['none', 'None'], ['gloves', 'Lifting gloves']],
  accWaist: [['none', 'None'], ['belt', 'Lifting belt']],
  accKnees: [['none', 'None'], ['sleeves', 'Knee sleeves']],
  hair: [['buzz', 'Buzz'], ['crop', 'Crop'], ['curls', 'Curls'], ['tied', 'Ponytail'], ['bun', 'Bun'], ['long', 'Long'], ['none', 'Bald']],
  beard: [['none', 'None'], ['stubble', 'Stubble'], ['full', 'Beard']],
  bottoms: [['joggers', 'Training pants'], ['shorts', 'Training shorts']],
  top: [['tee', 'T-shirt'], ['none', 'No shirt']],
};
export const DEFAULT_LOOK = { frame: 'm', hair: 'buzz', hairColor: 'espresso', accHead: 'none', accEyes: 'none', accEars: 'none', accNeck: 'none', accWrist: 'none', accHands: 'none', accWaist: 'none', accKnees: 'none', accColor: 'black', beard: 'none', color: 'medium', hi: 'ember', depth: 0.5, bottoms: 'shorts', top: 'none', outfit: 'studio' };

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const r1 = n => Math.round(n * 10) / 10;
const a2 = n => Math.round(clamp(n, 0, 1) * 100) / 100;

/** Tier details for a region's point total. */
export function tierOf(points) {
  let tier = 0;
  while (tier < TIER_STEPS.length - 1 && points >= TIER_STEPS[tier + 1]) tier++;
  const next = TIER_STEPS[tier + 1];
  const progress = next ? (points - TIER_STEPS[tier]) / (next - TIER_STEPS[tier]) : 1;
  return { tier, name: TIER_NAMES[tier], progress: clamp(progress, 0, 1), next: next ?? null };
}

/** Continuous 0–5 value used for smooth physique changes. */
export function tierValue(points) {
  const t = tierOf(points || 0);
  return t.next ? t.tier + t.progress : t.tier;
}

/** Movement pattern for an exercise → animation name. */
export function poseForExercise(name, timed) {
  const n = String(name).toLowerCase();
  if (/burpee|jumping|jack|high knee|climber|jump|skip|run|sprint|bike|cardio/.test(n)) return 'cardio';
  if (/plank|hold|hollow|wall sit|dead hang|carry|farmer|superman|stretch|pose|cat-cow|mobility/.test(n)) return 'hold';
  if (/twist|woodchop|halo|rotation|pallof/.test(n)) return 'twist';
  if (/crunch|sit-?up|leg raise|knee raise|dead bug|v-up|toes/.test(n)) return 'crunch';
  if (/deadlift|rdl|romanian|swing|good morning|hinge|bridge|hip thrust|clean/.test(n)) return 'hinge';
  if (/squat|lunge|leg press|step|split|pistol/.test(n)) return 'squat';
  if (/pull-?up|chin|pulldown|lat /.test(n)) return 'vpull';
  if (/curl/.test(n)) return 'curl';
  if (/row|face pull|rear delt|reverse fly|pull-?apart|y-t|snow angel|band pull/.test(n)) return 'row';
  if (/overhead|shoulder press|military|pike|landmine|lateral raise|front raise|arnold|handstand/.test(n)) return 'vpress';
  if (/push-?up|press|bench|dip|fly|chest/.test(n)) return 'hpress';
  return timed ? 'hold' : 'hpress';
}

/**
 * Build the hologram athlete.
 * @param {object} o { push, pull, core, lower (0–5), look, pose, id, platform }
 */
export function avatarSVG(o = {}) {
  const P = clamp(o.push || 0, 0, 5);
  const L = clamp(o.pull || 0, 0, 5);
  const C = clamp(o.core || 0, 0, 5);
  const G = clamp(o.lower || 0, 0, 5);
  const look = { ...DEFAULT_LOOK, ...(o.look || {}) };
  const H = skinColor(look);
  const col = H.c, hi = H.hi;
  const fem = look.frame === 'f';
  const pose = o.pose || 'idle';
  const id = o.id || 'av';
  const platform = o.platform === true; // no podium under the athlete
  const depth = clamp(look.depth ?? 0.5, 0, 1);

  // ---------- Proportions (real human ratios, driven by strength) ----------
  const cx = 120;
  const shY = 93;
  const sh = r1(fem ? 26 + P * 1.2 + L * 1.0 : 31 + P * 1.6 + L * 1.4);
  const nw = r1(fem ? 7.2 + L * 0.3 : 8.8 + L * 0.55);
  const lat = r1(sh - 2 + L * (fem ? 0.5 : 0.9));
  const waist = r1(fem ? 20 - C * 0.4 + G * 0.2 : 23 + L * 0.3 - C * 0.5 + G * 0.2);
  const waistY = 172;
  const hip = r1(fem ? 30 + G * 1.1 : 26 + G * 1.1);
  const hipY = 190;
  const armW = r1(fem ? 9.5 + P * 1.0 + L * 0.9 : 11.5 + P * 1.4 + L * 1.2);
  const foreW = r1(fem ? 8.4 + (P + L) * 0.4 : 9.8 + (P + L) * 0.55);
  const delt = r1(fem ? 8 + P * 1.0 : 9 + P * 1.3);
  const thighW = r1(fem ? 21 + G * 2.2 : 20 + G * 2.6);
  const calfW = r1(fem ? 12.5 + G * 1.5 : 13.5 + G * 1.8);
  const pw = r1(fem ? 18 : 20 + P * 2.2);
  const pb = r1(shY + (fem ? 34 : 30 + P * 0.8));

  // ---------- Hologram materials ----------
  const fillTop = a2(0.24 + depth * 0.3), fillBot = a2(0.07 + depth * 0.14);
  const line = (a, w = 1) => `stroke="${col}" stroke-opacity="${a2(a)}" stroke-width="${w}" fill="none" stroke-linecap="round" stroke-linejoin="round"`;
  const body = `fill="url(#${id}-fill)" stroke="${hi}" stroke-opacity=".9" stroke-width=".9"`;
  /** Scanline texture layered over a surface (drawn into the hologram, so no box around it). */
  const scan = d => `<path d="${d}" fill="url(#${id}-lines)"/>`;
  const def = t => 0.16 + t * 0.13;                // definition line strength by tier
  const mesh = t => (t >= 3 ? 0.12 + (t - 3) * 0.08 : 0);
  const pt = (s, dx, y) => `${r1(cx + s * dx)} ${r1(y)}`;
  /** Seamless limb segment: translucent fill + side outlines only (no seams at joints). */
  const seg = (p0, p1, p2, p3) => {
    const R = p => `${r1(p[0])} ${r1(p[1])}`, M = p => `${r1(-p[0])} ${r1(p[1])}`;
    const d = `M${R(p0)}C${R(p1)} ${R(p2)} ${R(p3)}L${M(p3)}C${M(p2)} ${M(p1)} ${M(p0)}Z`;
    return `<path d="${d}" fill="url(#${id}-fill)"/><path d="${d}" fill="url(#${id}-lines)"/>`
      + `<path d="M${R(p0)}C${R(p1)} ${R(p2)} ${R(p3)}M${M(p0)}C${M(p1)} ${M(p2)} ${M(p3)}" fill="none" stroke="${hi}" stroke-opacity=".9" stroke-width=".9" stroke-linecap="round"/>`;
  };
  const jointFill = r => `<circle r="${r1(r)}" fill="url(#${id}-fill)"/>`;

  // ---------- Torso ----------
  const torso = `M${pt(-1, nw, 76)}
    C${pt(-1, nw + 6, 82)} ${pt(-1, sh - 6, shY - 10)} ${pt(-1, sh + 2, shY - 4)}
    C${pt(-1, sh + 6, shY + 4)} ${pt(-1, sh + 2, shY + 16)} ${pt(-1, sh - 2, shY + 22)}
    C${pt(-1, lat, shY + 32)} ${pt(-1, lat - 2, shY + 46)} ${pt(-1, waist, waistY)}
    C${pt(-1, waist + 1, waistY + 8)} ${pt(-1, hip, hipY - 8)} ${pt(-1, hip, hipY)}
    L${pt(1, hip, hipY)}
    C${pt(1, hip, hipY - 8)} ${pt(1, waist + 1, waistY + 8)} ${pt(1, waist, waistY)}
    C${pt(1, lat - 2, shY + 46)} ${pt(1, lat, shY + 32)} ${pt(1, sh - 2, shY + 22)}
    C${pt(1, sh + 2, shY + 16)} ${pt(1, sh + 6, shY + 4)} ${pt(1, sh + 2, shY - 4)}
    C${pt(1, sh - 6, shY - 10)} ${pt(1, nw + 6, 82)} ${pt(1, nw, 76)}Z`;

  const chest = fem
    ? `<path d="M${pt(-1, sh - 7, shY + 4)} C${pt(-1, sh - 4, shY + 16)} ${pt(-1, sh - 6, pb)} ${pt(-1, 3, pb - 1)} Q${cx} ${pb - 4} ${pt(1, 3, pb - 1)} C${pt(1, sh - 6, pb)} ${pt(1, sh - 4, shY + 16)} ${pt(1, sh - 7, shY + 4)}" fill="url(#${id}-cloth)" ${line(0.85, 0.9)}/>
       <path d="M${pt(-1, sh - 8, shY + 2)} L${pt(-1, nw + 3, 80)}M${pt(1, sh - 8, shY + 2)} L${pt(1, nw + 3, 80)}" ${line(0.7, 1.4)}/>
       <path d="M${pt(-1, pw, shY + 22)} Q${pt(-1, pw * 0.45, pb + 2)} ${pt(-1, 2, pb - 6)}M${pt(1, pw, shY + 22)} Q${pt(1, pw * 0.45, pb + 2)} ${pt(1, 2, pb - 6)}" ${line(0.5, 0.9)}/>`
    : [-1, 1].map(s => `<path d="M${pt(s, 1.5, shY + 4)} C${pt(s, pw * 0.4, shY - 1)} ${pt(s, pw, shY + 1)} ${pt(s, pw + 3, shY + 12)} C${pt(s, pw + 2, shY + 26)} ${pt(s, pw * 0.5, pb)} ${pt(s, 1.5, pb - 4)}" ${line(def(P), 1)}/>
       <path d="M${pt(s, 5, shY + 10)} Q${pt(s, pw * 0.55, shY + 9)} ${pt(s, pw - 2, shY + 17)}" ${line(mesh(P), 0.7)}/>`).join('');

  const absTop = pb + 4;
  const absRows = 3;
  const absH = (waistY - 8 - absTop) / absRows;
  const abs = Array.from({ length: absRows }, (_, r) => {
    const y = r1(absTop + (r + 1) * absH);
    const w = r1(fem ? 8 : 10 + C * 0.6);
    return `<path d="M${pt(-1, w, y)} Q${cx} ${r1(y + 1.6)} ${pt(1, w, y)}" ${line(def(C) * 0.85, 0.9)}/>`;
  }).join('');

  const torsoDetail = `
    <path d="M${cx} ${shY + 8}V${waistY - 4}" ${line(def(C) * 0.8, 0.9)}/>
    ${[-1, 1].map(s => `<path d="M${pt(s, lat - 6, shY + 40)} C${pt(s, lat - 7, shY + 56)} ${pt(s, waist + 1, waistY - 18)} ${pt(s, waist - 2, waistY - 2)}" ${line(def(C) * 0.8, 0.9)}/>
      <path d="M${pt(s, sh - 3, shY + 22)} C${pt(s, lat - 1, shY + 34)} ${pt(s, lat - 3, shY + 46)} ${pt(s, waist + 1, waistY - 6)}" ${line(def(L), 0.9)}/>
      <path d="M${pt(s, nw - 1, 78)} C${pt(s, nw + 8, 83)} ${pt(s, sh - 8, shY - 8)} ${pt(s, sh - 2, shY - 4)}" ${line(def(L) * 0.9, 0.9)}/>`).join('')}
    <path d="M${pt(-1, waist + 2, waistY - 30)} Q${cx} ${waistY - 24} ${pt(1, waist + 2, waistY - 30)}" ${line(0.14, 0.7)}/>
    <path d="M${pt(-1, sh - 2, shY + 6)} Q${cx} ${shY + 14} ${pt(1, sh - 2, shY + 6)}" ${line(0.12, 0.7)}/>`;

  // ---------- Arm (local coords; joints rotate in CSS) ----------
  const arm = s => {
    const k = s < 0 ? 'l' : 'r';
    const ua = 52, fa = 46, w = armW, f = foreW, d = delt;
    return `<g transform="translate(${r1(cx + s * (sh - 1))} ${shY})"><g class="sh sh-${k}">
      ${seg([-w * 0.45, -2], [-w * 0.64, 10], [-w * 0.56, 30], [-w * 0.34, ua])}
      <path d="M${r1(s * w * 0.06)} 12Q${r1(s * w * 0.26)} 26 ${r1(s * w * 0.05)} 40" ${line(def(L), 0.9)}/>
      <path d="M${r1(-s * w * 0.46)} 9Q${r1(-s * w * 0.58)} 25 ${r1(-s * w * 0.34)} 44" ${line(def(P), 0.9)}/>
      <path d="M${r1(-w * 0.5)} 30Q0 ${r1(33)} ${r1(w * 0.5)} 30" ${line(0.14, 0.6)}/>
      <g transform="translate(0 ${ua})"><g class="el el-${k}">
        ${jointFill(f * 0.5)}
        ${seg([-f * 0.5, 0], [-f * 0.64, 10], [-f * 0.45, 32], [-f * 0.28, fa])}
        <path d="M${r1(-s * f * 0.32)} 4Q${r1(-s * f * 0.44)} 16 ${r1(-s * f * 0.18)} 32" ${line(def((P + L) / 2) * 0.9, 0.8)}/>
        <path d="M${r1(-f * 0.48)} 18Q0 21 ${r1(f * 0.48)} 18" ${line(0.12, 0.6)}/>
        <g transform="translate(0 ${fa})"><g class="wr wr-${k}">
          <path d="M-4.8 0C-6.4 5-6.5 11-5.3 15C-4.5 18.6-1.6 20.2.6 19.7C3.3 19.1 5 17 5.6 13.6C6.2 10 6.2 5 4.9 0Z" ${body}/>
          <path d="M${r1(s * 4.6)} 3.5C${r1(s * 7.8)} 6 ${r1(s * 8.2)} 10.5 ${r1(s * 6)} 12.4" ${line(0.85, 0.9)}/>
          <path d="M-2.6 14.5v3.6M0 15v4M2.6 14.6v3.4" ${line(0.45, 0.6)}/>
        </g></g>
      </g></g>
      <path d="M${-d} 6C${-d} -8 ${d} -8 ${d} 6C${r1(d * 0.6)} 17 ${r1(-d * 0.6)} 17 ${-d} 6Z" ${body}/>
      <path d="M${r1(-d * 0.45)} -1v9M0 -3v11M${r1(d * 0.45)} -1v9" ${line(def(P) * 0.7, 0.6)}/>
    </g></g>`;
  };

  // ---------- Leg ----------
  const leg = s => {
    const k = s < 0 ? 'l' : 'r';
    const th = 66, sn = 62, t = thighW, c = calfW;
    return `<g transform="translate(${r1(cx + s * (hip - 11))} ${hipY + 4})"><g class="hp hp-${k}">
      ${seg([-t * 0.5, -6], [-t * 0.64, 16], [-t * 0.5, 44], [-t * 0.29, th])}
      <path d="M${r1(-s * t * 0.34)} 12Q${r1(-s * t * 0.44)} 36 ${r1(-s * t * 0.18)} 60" ${line(def(G), 0.9)}/>
      <path d="M${r1(s * 1)} 10Q${r1(s * 3)} 32 ${r1(s * t * 0.22)} 52Q${r1(s * t * 0.12)} 60 0 62" ${line(def(G) * 0.85, 0.9)}/>
      <path d="M${r1(-t * 0.52)} 22Q0 26 ${r1(t * 0.52)} 22M${r1(-t * 0.44)} 44Q0 47 ${r1(t * 0.44)} 44" ${line(0.12 + mesh(G), 0.6)}/>
      <g transform="translate(0 ${th})"><g class="kn kn-${k}">
        ${jointFill(t * 0.3)}
        ${seg([-c * 0.42, 0], [-c * 0.64, 12], [-c * 0.56, 28], [-c * 0.28, sn])}
        <path d="M${r1(-s * c * 0.4)} 6Q${r1(-s * c * 0.6)} 18 ${r1(-s * c * 0.22)} 34" ${line(def(G), 0.9)}/>
        <path d="M${r1(-c * 0.5)} 20Q0 23 ${r1(c * 0.5)} 20" ${line(0.12, 0.6)}/>
        <ellipse cx="0" cy="1" rx="${r1(c * 0.32)}" ry="4" ${line(0.45, 0.7)}/>
        <g transform="translate(0 ${sn})"><g class="an an-${k}">
          <path d="M${-7 + s * 2} -1.5h14c3 0 4.2 3 5.2 6l1.6 4c.6 1.6-.4 2.6-2 2.6H${-17 + s * 2}c-1.6 0-2.6-1-2-2.6l1.6-4c1-3 2.2-6 5.2-6z" fill="url(#${id}-cloth)" ${line(0.9, 0.9)}/>
          <path d="M${-18 + s * 2} 10.4H${18 + s * 2}" ${line(1, 1.3)}/>
        </g></g>
      </g></g>
    </g></g>`;
  };

  const shorts = `M${pt(-1, waist + 1, waistY + 1)} L${pt(1, waist + 1, waistY + 1)}
    C${pt(1, hip + 1, hipY - 8)} ${pt(1, hip + 3, hipY + 10)} ${pt(1, hip + 2, hipY + (fem ? 20 : 28))}
    L${pt(1, 3, hipY + (fem ? 22 : 30))} L${cx} ${hipY + 14} L${pt(-1, 3, hipY + (fem ? 22 : 30))} L${pt(-1, hip + 2, hipY + (fem ? 20 : 28))}
    C${pt(-1, hip + 3, hipY + 10)} ${pt(-1, hip + 1, hipY - 8)} ${pt(-1, waist + 1, waistY + 1)}Z`;

  // ---------- Head & face ----------
  const jaw = fem ? 11.5 : 13.5;
  const head = `M${cx} 22C${cx + 13} 22 ${cx + 21} 31 ${cx + 21} 42C${cx + 21} 48 ${cx + 20} 52 ${cx + 18} 56C${cx + 16} 61 ${cx + jaw - 3} 66 ${cx + 4} 69C${cx + 2} 70 ${cx - 2} 70 ${cx - 4} 69C${cx - jaw + 3} 66 ${cx - 16} 61 ${cx - 18} 56C${cx - 20} 52 ${cx - 21} 48 ${cx - 21} 42C${cx - 21} 31 ${cx - 13} 22 ${cx} 22Z`;
  const eye = s => {
    const ex = cx + s * 8.5;
    return `<path d="M${r1(ex - 4.6)} 44.2Q${ex} ${fem ? 40.2 : 40.8} ${r1(ex + 4.6)} 44.2Q${ex} 46.6 ${r1(ex - 4.6)} 44.2Z" ${line(0.95, 0.8)}/>
      <circle cx="${ex}" cy="44.1" r="1.6" fill="${hi}"/>
      <path d="M${r1(ex - s * 5.5)} ${fem ? 39.4 : 39.6}Q${r1(ex - s * 1)} ${fem ? 36.2 : 37.2} ${r1(ex + s * 5)} ${fem ? 38.2 : 38.8}" ${line(0.9, fem ? 0.9 : 1.5)}/>
      ${fem ? `<path d="M${r1(ex + s * 4.6)} 44l${s * 1.4}-1.2" ${line(0.8, 0.7)}/>` : ''}`;
  };
  const face = `
    ${eye(-1)}${eye(1)}
    <path d="M${cx} 43.5L${cx - 1.6} 52.6Q${cx} 54.4 ${cx + 1.8} 53" ${line(0.8, 0.8)}/>
    <path d="M${cx - 3.6} 53.2q1 .9 2.1.4M${cx + 3.6} 53.2q-1 .9-2.1.4" ${line(0.55, 0.7)}/>
    <path d="M${cx - 5.2} 58.6Q${cx - 2.4} ${fem ? 56.6 : 57.3} ${cx} 58.1Q${cx + 2.4} ${fem ? 56.6 : 57.3} ${cx + 5.2} 58.6" ${line(0.85, 0.8)}/>
    <path d="M${cx - 5} 58.8Q${cx} ${fem ? 62.6 : 61.6} ${cx + 5} 58.8" ${line(fem ? 0.8 : 0.55, 0.8)}/>
    <path d="M${cx - 16} 49Q${cx - 12.5} 53.6 ${cx - 8} 54.6M${cx + 16} 49Q${cx + 12.5} 53.6 ${cx + 8} 54.6" ${line(0.28, 0.7)}/>
    <path d="M${cx - 21} 44C${cx - 24} 45 ${cx - 24} 51 ${cx - 20.4} 53M${cx + 21} 44C${cx + 24} 45 ${cx + 24} 51 ${cx + 20.4} 53" ${line(0.8, 0.9)}/>`;

  const hairPaths = {
    crop: `<path d="M${cx - 21} 42C${cx - 23} 27 ${cx - 12} 17.5 ${cx} 17.5C${cx + 12} 17.5 ${cx + 23} 27 ${cx + 21} 42C${cx + 19.5} 35 ${cx + 15} 29.6 ${cx + 8} 28.4C${cx + 2} 27.4 ${cx - 6} 27.6 ${cx - 11} 29C${cx - 16} 30.6 ${cx - 19.6} 35.6 ${cx - 21} 42Z" fill="url(#${id}-hair)" ${line(0.9, 0.8)}/>
      <path d="M${cx - 14} 23.5l4 5M${cx - 7} 20.5l3 6.5M${cx} 19.5l1.5 7.5M${cx + 7} 20.5l0 7M${cx + 13} 23.5l-2 5.5" ${line(0.45, 0.6)}/>`,
    buzz: `<path d="M${cx - 21} 40C${cx - 22} 27 ${cx - 12} 20 ${cx} 20C${cx + 12} 20 ${cx + 22} 27 ${cx + 21} 40C${cx + 18} 33 ${cx + 12} 30.4 ${cx} 30.4C${cx - 12} 30.4 ${cx - 18} 33 ${cx - 21} 40Z" fill="url(#${id}-scan)" ${line(0.6, 0.7)}/>`,
    tied: `<ellipse cx="${cx}" cy="15" rx="8.5" ry="6" fill="url(#${id}-hair)" ${line(0.9, 0.8)}/>
      <path d="M${cx - 21} 43C${cx - 23} 27 ${cx - 12} 18.5 ${cx} 18.5C${cx + 12} 18.5 ${cx + 23} 27 ${cx + 21} 43C${cx + 19} 34 ${cx + 13} 29.5 ${cx + 6} 29C${cx} 28.6 ${cx - 9} 29.5 ${cx - 14} 31.5C${cx - 18} 33.6 ${cx - 20} 37.6 ${cx - 21} 43Z" fill="url(#${id}-hair)" ${line(0.9, 0.8)}/>
      <path d="M${cx - 5} 12.5q5 2 10 0M${cx - 10} 24q8-3 18 1" ${line(0.45, 0.6)}/>`,
    long: `<path d="M${cx - 21} 43C${cx - 23} 27 ${cx - 12} 18 ${cx} 18C${cx + 12} 18 ${cx + 23} 27 ${cx + 21} 43C${cx + 19} 34 ${cx + 12} 29 ${cx + 2} 28.6C${cx - 6} 28.8 ${cx - 13} 31 ${cx - 17} 35C${cx - 19.4} 37.4 ${cx - 20.6} 40 ${cx - 21} 43Z" fill="url(#${id}-hair)" ${line(0.9, 0.8)}/>`,
    none: `<path d="M${cx - 9} 26Q${cx} 22.5 ${cx + 9} 26" ${line(0.35, 0.8)}/>`,
  };
  const hairBack = look.hair === 'long'
    ? `<path d="M${cx - 21} 40C${cx - 25} 54 ${cx - 25} 70 ${cx - 22} 86C${cx - 16} 90 ${cx - 10} 88 ${cx - 8} 84L${cx + 8} 84C${cx + 10} 88 ${cx + 16} 90 ${cx + 22} 86C${cx + 25} 70 ${cx + 25} 54 ${cx + 21} 40Z" fill="url(#${id}-hair)" ${line(0.75, 0.8)}/>
       <path d="M${cx - 22} 56q-1 14 1 26M${cx + 22} 56q1 14-1 26" ${line(0.4, 0.6)}/>`
    : '';
  const beard = !fem && look.beard !== 'none'
    ? look.beard === 'full'
      ? `<path d="M${cx - 18.5} 52C${cx - 18} 60 ${cx - 12} 70 ${cx} 73C${cx + 12} 70 ${cx + 18} 60 ${cx + 18.5} 52C${cx + 14} 58 ${cx + 9} 60.5 ${cx + 6} 60.5Q${cx} 63.5 ${cx - 6} 60.5C${cx - 9} 60.5 ${cx - 14} 58 ${cx - 18.5} 52Z" fill="url(#${id}-hair)" ${line(0.75, 0.8)}/>
         <path d="M${cx - 6.4} 56.6Q${cx} 55 ${cx + 6.4} 56.6" ${line(0.8, 1.1)}/>`
      : `<path d="M${cx - 18} 53C${cx - 17} 61 ${cx - 11} 68.5 ${cx} 70.5C${cx + 11} 68.5 ${cx + 17} 61 ${cx + 18} 53" fill="none" stroke="url(#${id}-scan)" stroke-width="5" stroke-opacity=".9"/>`
    : '';

  const neck = `M${cx - nw} 78C${cx - nw + 1} 70 ${cx - nw + 2} 66 ${cx - nw + 3} 62L${cx + nw - 3} 62C${cx + nw - 2} 66 ${cx + nw - 1} 70 ${cx + nw} 78Z`;

  // ---------- Assemble ----------
  return `<svg class="av holo pose-${pose}" viewBox="0 0 240 360" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Your athlete hologram" style="--holo:${col}">
  <defs>
    <linearGradient id="${id}-fill" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${col}" stop-opacity="${fillTop}"/><stop offset="1" stop-color="${col}" stop-opacity="${fillBot}"/>
    </linearGradient>
    <linearGradient id="${id}-cloth" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${col}" stop-opacity="${a2(fillTop + 0.12)}"/><stop offset="1" stop-color="${col}" stop-opacity="${a2(fillBot + 0.1)}"/>
    </linearGradient>
    <linearGradient id="${id}-hair" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${hi}" stop-opacity=".55"/><stop offset="1" stop-color="${col}" stop-opacity=".25"/>
    </linearGradient>
    <pattern id="${id}-scan" width="2" height="2" patternUnits="userSpaceOnUse"><rect width="1" height="1" fill="${col}" fill-opacity=".75"/></pattern>
    <pattern id="${id}-lines" width="3" height="3" patternUnits="userSpaceOnUse"><rect width="3" height="1.1" fill="#000" fill-opacity=".38"/></pattern>
    <linearGradient id="${id}-band" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${hi}" stop-opacity="0"/><stop offset=".85" stop-color="${hi}" stop-opacity=".22"/><stop offset=".9" stop-color="${hi}" stop-opacity=".7"/><stop offset="1" stop-color="${hi}" stop-opacity="0"/></linearGradient>
    <radialGradient id="${id}-pad" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="${col}" stop-opacity=".55"/><stop offset=".55" stop-color="${col}" stop-opacity=".14"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></radialGradient>
    <linearGradient id="${id}-cone" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="${col}" stop-opacity=".13"/><stop offset=".6" stop-color="${col}" stop-opacity=".025"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></linearGradient>
  </defs>
  ${platform ? `
  <path class="av-cone" d="M${cx - 62} 340L${cx - 34} 60H${cx + 34}L${cx + 62} 340Z" fill="url(#${id}-cone)"/>
  <ellipse cx="${cx}" cy="340" rx="86" ry="13" fill="url(#${id}-pad)"/>
  <ellipse class="av-ring" cx="${cx}" cy="340" rx="68" ry="10" ${line(0.7, 1)}/>
  <ellipse cx="${cx}" cy="340" rx="48" ry="7" ${line(0.35, 1)} stroke-dasharray="3 4"/>
  <path d="M${cx - 84} 340h12M${cx + 72} 340h12" ${line(0.6, 1)}/>
  <g class="av-scan"><ellipse cx="${cx}" cy="9" rx="46" ry="8" fill="url(#${id}-band)"/></g>
  <g class="av-particles">${[-46, -22, 6, 30, 52].map((x, i) => `<circle cx="${cx + x}" cy="330" r="${i % 2 ? 1.1 : 1.5}" fill="${hi}" style="animation-delay:${(i * 0.7).toFixed(1)}s"/>`).join('')}</g>` : ''}
  <g class="av-body">
    ${leg(-1)}${leg(1)}
    <path d="${shorts}" fill="url(#${id}-cloth)" ${line(0.9, 0.9)}/>
    <path d="M${pt(-1, hip + 1.5, hipY + (fem ? 16 : 24))} L${pt(-1, waist + 0.5, waistY + 3)}M${pt(1, hip + 1.5, hipY + (fem ? 16 : 24))} L${pt(1, waist + 0.5, waistY + 3)}M${pt(-1, waist + 1, waistY + 4)} L${pt(1, waist + 1, waistY + 4)}" ${line(1, 1.1)}/>
    <g class="av-upper">
      ${hairBack}
      <g class="av-chest">
        <path d="${torso}" ${body}/>${scan(torso)}
        ${torsoDetail}${chest}${abs}
      </g>
      ${arm(-1)}${arm(1)}
      <g transform="translate(${cx} 78)"><g class="nk"><g transform="translate(${-cx} -78)">
        <path d="${neck}" ${body}/>
        <path d="M${cx - nw + 3} 64L${cx - 2} 77M${cx + nw - 3} 64L${cx + 2} 77" ${line(def(L) * 0.8, 0.8)}/>
        <path d="${head}" ${body}/>${scan(head)}
        ${face}${beard}${hairPaths[look.hair === 'curls' ? 'crop' : look.hair === 'bun' ? 'tied' : look.hair] || ''}
      </g></g></g>
    </g>
  </g>
</svg>`;
}
