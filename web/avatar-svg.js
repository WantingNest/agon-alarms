/* Agōn — avatar-svg.js: shared strength tiers, skin/hair/colour options and movement names. (The old drawn figure is gone.) */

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
