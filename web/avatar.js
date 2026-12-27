/* =========================================================
   Agōn — avatar.js
   3D athlete (Three.js / WebGL). While 3D isn't available a
   picture of the same athlete stands in and 3D is retried.

   Rendering
   - A sculpted, articulated human built from ~90 anatomical
     volumes (deltoid heads, pectorals, serratus, six-pack,
     obliques, lats, traps, glutes, quads, hamstrings, calves…)
     merged per bone + muscle group, so the whole body is about
     40 draw calls.
   - Two passes per muscle mesh:
       core  – obsidian glass (opacity ≈ .35) that writes depth
       shell – additive Fresnel rim + scanlines + micro-grid
     The core occludes the shells behind it, so only the outer
     contour of each muscle glows, which reads as muscle separation.
   - Projector pad, light cone, rising particles: all animated
     on the GPU (no per-frame JS work).

   Physique morphing
   - Each muscle group's shell is inflated along its normals by
     the user's regional tier (push / pull / core / lower) plus
     total tonnage, and its rim sharpens with the tier, so the
     V-taper, deltoids, arms and quads visibly grow over time.
     Shoulder width also widens with upper-body tiers.

   Animation
   - Joint rotations come from biomechanical pose functions
     (analytic two-bone IK for presses, pulls and push-ups;
     planted-feet leg solver for squats, lunges and hinges).
     Reps are phase-locked to the player's tempo.
   - Muscles used in the current movement glow in an
     ember → cyan telemetry gradient.

   Public API (see `athlete` below)
     athlete.init()                 load the engine (call once)
     athlete.mount(el, opts)        render into a container
     athlete.update(opts)           new stats / look / level
     athlete.setPose(pose, {cycle, start})
     athlete.pause(bool)
     athlete.pulse(regions)         flash muscles that levelled up
   ========================================================= */

import {
  TIER_STEPS, TIER_NAMES, REGIONS, HOLO_COLORS, HI_COLORS, OUTFITS, LOOK_OPTIONS, DEFAULT_LOOK, skinColor, HAIR_COLORS, ACC_COLORS,
  tierOf, tierValue,
} from './avatar-svg.js';
import { moveFor, parsePose, poseMove, gearFor } from './moves.js';

export { skinColor, HAIR_COLORS, ACC_COLORS, TIER_STEPS, TIER_NAMES, REGIONS, HOLO_COLORS, HI_COLORS, OUTFITS, LOOK_OPTIONS, DEFAULT_LOOK, tierOf, tierValue };

const THREE_URL = './vendor/three.module.min.js';
const PI = Math.PI;
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = p => 0.5 - 0.5 * Math.cos(p * 2 * PI); // 0 → 1 → 0 over a rep

/** Movement pattern for an exercise name (adds lunges to the shared mapping). */
/** Any exercise name → the movement and equipment to show (see moves.js). */
export const poseForExercise = (name, timed) => moveFor(name, timed);
/** Camera angle, rhythm, grip and muscles for a pose id such as "bench:incline|dumbbell". */
const poseInfoCache = new Map();
function poseInfo(id) {
  let r = poseInfoCache.get(id); if (r) return r;
  const q = parsePose(id), k = String(id).split(/[:|]/)[0], g = q ? q.g : String(id).split('|')[1];
  r = q ? { yaw: q.mv.yaw, cyc: q.mv.cyc, floor: !!q.mv.floor, mus: q.mv.mus, grip: !!q.mv.bar || !!g && !/^(bodyweight|ball|plate)$/.test(g), move: true }
    : { yaw: POSE_YAW[k], cyc: FAST_CYCLE[k], floor: HORIZONTAL.has(k), mus: POSE_MUSCLES[k], grip: GRIP.has(k), move: false };
  poseInfoCache.set(id, r); return r;
}

/* ---------- muscle groups ---------- */

const GROUPS = ['chest', 'delts', 'triceps', 'biceps', 'forearms', 'traps', 'lats', 'abs', 'obliques',
  'glutes', 'quads', 'hams', 'calves', 'base', 'face', 'hair', 'tendon', 'shoe', 'sole'];

/** How far (m) each group's surface swells at tier 5, and which region drives it. */
const GROWTH = {
  chest: ['push', 0.016], delts: ['push', 0.018], triceps: ['push', 0.012],
  lats: ['pull', 0.016], traps: ['pull', 0.014], biceps: ['pull', 0.012], forearms: ['pull', 0.008],
  abs: ['core', 0.005], obliques: ['core', 0.006],
  glutes: ['lower', 0.014], quads: ['lower', 0.018], hams: ['lower', 0.014], calves: ['lower', 0.012],
};

/** Muscles that can be tapped and selected (everything before 'base' in GROUPS). */
const MUSCLE_GROUPS = GROUPS.slice(0, GROUPS.indexOf('base'));

/** Screen point → the muscle group under it (null for skin, clothes, hair or empty space). */
function pickMuscle(x, y) {
  if (!E) return null;
  const r = E.canvas.getBoundingClientRect();
  if (!r.width) return null;
  const ray = new T.Raycaster();
  ray.setFromCamera(new T.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1), E.camera);
  const meshes = (E.glb ? E.glb.skinned : E.meshes).filter(m => m && m.visible !== false && m.geometry.getAttribute('aGrp'));
  let hits = [];
  try { hits = ray.intersectObjects(meshes, false); } catch { return null; }
  for (const h of hits.slice(0, 3)) {
    const ga = h.object.geometry.getAttribute('aGrp');
    if (!h.face || !ga) continue;
    const votes = {};
    [h.face.a, h.face.b, h.face.c].forEach(v => { const g = GROUPS[ga.getX(v)]; if (g) votes[g] = (votes[g] || 0) + ga.getY(v) + 0.01; });
    const best = Object.entries(votes).sort((a, b) => b[1] - a[1])[0];
    if (best && MUSCLE_GROUPS.includes(best[0])) return best[0];
    // hit skin between bellies: fall back to the nearest muscle at this height
    if (best) return null;
  }
  return null;
}

/** Muscles that light up for each movement pattern. */
const POSE_MUSCLES = {
  hpress: ['chest', 'triceps', 'delts'],
  vpress: ['delts', 'triceps', 'traps'],
  vpull: ['lats', 'biceps', 'forearms'],
  row: ['lats', 'traps', 'biceps'],
  curl: ['biceps', 'forearms'],
  squat: ['quads', 'glutes'],
  lunge: ['quads', 'glutes', 'hams'],
  hinge: ['hams', 'glutes', 'lats'],
  crunch: ['abs', 'obliques'],
  twist: ['obliques', 'abs'],
  hold: ['abs', 'obliques', 'delts'],
  cardio: ['quads', 'calves', 'hams'],
  jack: ['delts', 'calves', 'quads'], march: ['quads', 'abs'], carry: ['forearms', 'traps', 'abs'],
  lraise: ['delts', 'traps'], fraise: ['delts'], pullapart: ['delts', 'traps'], triext: ['triceps'],
  calf: ['calves'], squathold: ['quads', 'glutes'], lungehold: ['quads', 'glutes', 'abs'], hang: ['lats', 'forearms'],
  kneeraise: ['abs', 'forearms'], dip: ['triceps', 'chest', 'delts'], climber: ['abs', 'quads', 'delts'],
  bridge: ['glutes', 'hams'], superman: ['traps', 'glutes', 'hams'], allfours: ['abs'], burpee: ['quads', 'chest', 'delts'],
};

const REGION_MUSCLES = {
  push: ['chest', 'delts', 'triceps'],
  pull: ['lats', 'traps', 'biceps', 'forearms'],
  core: ['abs', 'obliques'],
  lower: ['quads', 'glutes', 'hams', 'calves'],
};

/** Camera yaw that shows each movement best (radians; 0 = facing the viewer). */
const POSE_YAW = {
  hpress: -1.25, hold: -1.3, crunch: -1.3, squat: -0.7, lunge: -1.05, hinge: -1.15, row: -1.05,
  curl: -0.45, vpress: 0.3, vpull: PI - 0.45, twist: 0.25, cardio: -0.6, rest: 0.3, ready: 0.3,
  victory: 0, idle: 0.35,
  jack: 0.15, march: -0.55, carry: -0.55, lraise: 0.1, fraise: -0.9, pullapart: 0.15, triext: -0.9, calf: -1.1,
  squathold: -0.7, lungehold: -1.05, hang: PI - 0.45, kneeraise: -1.1, dip: -1.1, climber: -1.25, bridge: -1.3,
  superman: -1.3, allfours: -1.57, burpee: -1.1, broadjump: -1.1, olift: -0.9,
};

const HORIZONTAL = new Set(['hpress', 'hold', 'crunch', 'climber', 'bridge', 'superman', 'allfours']);
/** Poses that hold a bar or dumbbells (closed hands). */
const GRIP = new Set(['olift', 'row', 'curl', 'vpress', 'vpull', 'hinge', 'carry', 'lraise', 'fraise', 'triext', 'hang', 'kneeraise', 'pullapart']);
let FINGER_AXIS = null, FINGER_SIGN = -1, AXIS_Z = null, qClav = null; // set once THREE is loaded

/* ---------- body proportions ---------- */

const SEG = { thigh: 0.44, shin: 0.43, upper: 0.29, fore: 0.26, grip: 0.33 };

function frame(look) {
  const f = look.frame === 'f';
  return {
    f,
    sx: f ? 0.156 : 0.178,      // shoulder joint half-width
    hx: f ? 0.098 : 0.09,       // hip joint half-width
    limb: f ? 0.82 : 0.96,      // limb thickness
    delt: f ? 0.82 : 0.9,       // shoulder cap size
    torsoW: f ? 0.88 : 0.97,
    waist: f ? 0.8 : 0.98,
    hipW: f ? 1.06 : 1,
    head: f ? 1.06 : 1.1,
    height: f ? 0.96 : 1,
  };
}

/* =========================================================
   ENGINE
   ========================================================= */

let T = null;          // THREE namespace
let E = null;          // engine state
let retryT = 0, tries = 0; // 3D lost or not loaded yet: try again until it works (never swap in another figure)
let initPromise = null;

const state = {
  el: null, mode: 'home', pose: 'idle', cycle: 3, start: 0, paused: false, pausedAt: 0,
  stats: { push: 0, pull: 0, core: 0, lower: 0 }, level: 1, volume: 0, look: { ...DEFAULT_LOOK },
  callouts: null, id: 'av', interactive: true,
};

function webglAvailable() {
  try {
    const c = document.createElement('canvas');
    const g = c.getContext('webgl2'); // three.js r169 needs WebGL 2
    if (g) g.getExtension('WEBGL_lose_context')?.loseContext();   // phones allow only a few: hand this one straight back
    return !!g;
  } catch { return false; }
}

/* ---------- materials: procedural textures + PBR shader extensions ---------- */

/** Tileable grayscale height maps drawn on a canvas (no image files needed). */
function canvasTexture(size, draw, repeat = true) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  draw(g, size);
  const t = new T.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = T.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

/**
 * 1024×1024 anatomical muscle texture set, generated procedurally and packed into one map:
 *   R = fibre height (bump / normal detail), G = albedo variation, B = roughness variation.
 * Every pattern uses whole-number frequencies, so the map tiles seamlessly.
 */
function muscleTextureSet(N = 1024) {
  const G = 64;
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const grid = new Float32Array(G * G).map(() => rnd());
  const noise = (u, v, f) => { // tileable value noise, f = cells per tile (divides G)
    const x = u * f, y = v * f, x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
    const s = G / f, at = (i, k) => grid[(((k % f) + f) % f) * s * G + (((i % f) + f) % f) * s];
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    return (at(x0, y0) * (1 - sx) + at(x0 + 1, y0) * sx) * (1 - sy) + (at(x0, y0 + 1) * (1 - sx) + at(x0 + 1, y0 + 1) * sx) * sy;
  };
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(N, N), d = img.data;
  const TAU = 2 * PI;
  for (let y = 0; y < N; y++) {
    const v = y / N;
    for (let x = 0; x < N; x++) {
      const u = x / N;
      const warp = 0.35 * Math.sin(TAU * (v * 3 + u * 5)) + 0.6 * (noise(u, v, 8) - 0.5);
      const fib = Math.sin(TAU * (u * 128 + warp));
      const bundle = 0.6 + 0.4 * Math.sin(TAU * (u * 22 + 0.8 * Math.sin(TAU * v * 2)));
      const n1 = noise(u, v, 32), n2 = noise(u, v, 16);
      const h = 0.5 + 0.3 * fib * bundle + 0.15 * (n1 - 0.5);
      const alb = 0.5 + 0.5 * (n2 - 0.5) + 0.12 * fib * bundle;
      const rough = 0.5 + 0.4 * (noise(u, v, 64) - 0.5) - 0.12 * fib;
      const i = (y * N + x) * 4;
      d[i] = clamp(h * 255, 0, 255); d[i + 1] = clamp(alb * 255, 0, 255); d[i + 2] = clamp(rough * 255, 0, 255); d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const t = new T.CanvasTexture(c);
  t.wrapS = t.wrapT = T.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

/** Compression-fabric twill weave. */
function weaveTexture() {
  return canvasTexture(128, (g, n) => {
    g.fillStyle = '#5a5a5a';
    g.fillRect(0, 0, n, n);
    const s = 8;
    for (let y = 0; y < n; y += s) for (let x = 0; x < n; x += s) {
      const over = ((x / s + y / s) % 4) < 2;
      const grd = over ? g.createLinearGradient(x, y, x + s, y) : g.createLinearGradient(x, y, x, y + s);
      grd.addColorStop(0, '#3a3a3a'); grd.addColorStop(0.5, '#d8d8d8'); grd.addColorStop(1, '#3a3a3a');
      g.fillStyle = grd;
      g.beginPath();
      g.roundRect(x + 0.6, y + 0.6, s - 1.2, s - 1.2, 2.5);
      g.fill();
    }
  });
}

/** Carbon-fibre platform: colour and bump. */
function carbonTexture() {
  return canvasTexture(256, (g, n) => {
    g.fillStyle = '#0b0c10';
    g.fillRect(0, 0, n, n);
    const s = 16;
    for (let y = 0; y < n; y += s) for (let x = 0; x < n; x += s) {
      const over = ((x / s + y / s) % 4) < 2;
      const grd = over ? g.createLinearGradient(x, y, x + s, y) : g.createLinearGradient(x, y, x, y + s);
      grd.addColorStop(0, '#0d0e12'); grd.addColorStop(0.5, '#2a2d35'); grd.addColorStop(1, '#0d0e12');
      g.fillStyle = grd;
      g.fillRect(x + 0.5, y + 0.5, s - 1, s - 1);
    }
  });
}

const SHADER_COMMON_V = /* glsl */`
  attribute vec4 aReg;    // growth (m at tier 5) per region: push, pull, core, lower
  attribute vec2 aGrp;    // dominant muscle group id, membership weight
  attribute vec2 aGrp2;   // second group + weight (realistic model only; 0 elsewhere)
  attribute float aAO;    // occlusion baked from the distance field (muscle grooves)
  attribute float aCloth; // signed distance to the garment edge (m); > 0 = covered
  attribute float aTen;   // tendon / aponeurosis coverage (0–1)
  attribute vec3 aFib;    // muscle-fibre direction (geometry space)
  attribute float aTop;   // 1 = shirt, 0 = pants
  attribute float aDef;   // muscle separation (0 = belly, 1 = deepest groove); realistic model only
  attribute vec3 aDefG;   // surface gradient of aDef (geometry space), to shade the grooves
  attribute vec2 aHeadW;  // skin weight on the head (incl. face bones), and on head + jaw + front of neck
  uniform float uDefDepth; // groove depth (geometry units)
  uniform float uBoneHead, uBoneJaw, uBoneNeck; // realistic model: bones that carry hair / beard (-1 = none)
  centroid varying float vHeadW;
  centroid varying float vFaceW;
  uniform vec4 uTier;
  uniform float uActive[20];
  uniform float uUnit;    // metres per geometry unit
  centroid varying vec3 vL;
  centroid varying vec3 vLN;
  centroid varying float vAct;
  centroid varying float vAO2;
  centroid varying float vCloth;
  centroid varying float vTendon;
  centroid varying float vHair;
  centroid varying float vTen;
  centroid varying vec3 vFib;
  centroid varying float vTop;
  centroid varying float vShoe;
  centroid varying float vSole;
`;

const SHADER_COMMON_F = /* glsl */`
  uniform vec3 uSkin;
  uniform vec3 uSkinHi;
  uniform float uSkinFx; // 1 for fantasy skin colours (pushed more vivid), 0 for natural tones
  uniform vec3 uFabric;
  uniform vec3 uTrim;
  uniform vec3 uHi;
  uniform float uTime;
  uniform float uFiber;
  uniform float uAOAmt;
  uniform vec3 uTendon;
  uniform sampler2D tMuscle;
  uniform sampler2D tWeave;
  centroid varying vec3 vL;
  centroid varying vec3 vLN;
  centroid varying float vAct;
  centroid varying float vAO2;
  centroid varying float vCloth;
  centroid varying float vTendon;
  centroid varying float vHair;
  centroid varying float vTen;
  centroid varying vec3 vFib;
  centroid varying float vTop;
  uniform vec3 uShirt;
  uniform vec3 uHair;
  uniform vec3 uShoe;
  uniform vec3 uSoleC;
  uniform vec3 uStripe;
  uniform vec3 uLogo;
  centroid varying float vShoe;
  centroid varying float vSole;
  centroid varying float vHeadW;
  centroid varying float vFaceW;
  uniform float uUnit;
  uniform vec3 uHeadC;   // head centre x/z, eye height y (geometry space, metres)
  uniform vec3 uEyeL;
  uniform vec4 uHairP;   // x scalp paint (0/1), y hairline lift at the nape, z brows (0/1), w beard (0 none, 1 stubble, 2 full)
  float hairLine(float a) {
    float h = mix(0.06, 0.056, clamp(a / 0.17, 0.0, 1.0));
    h = mix(h, 0.036, clamp((a - 0.17) / 0.11, 0.0, 1.0));
    h = mix(h, 0.004, clamp((a - 0.28) / 0.09, 0.0, 1.0));
    h = mix(h, 0.024, clamp((a - 0.37) / 0.06, 0.0, 1.0));
    h = mix(h, 0.034, clamp((a - 0.43) / 0.07, 0.0, 1.0));
    h = mix(h, 0.028, clamp((a - 0.5) / 0.1, 0.0, 1.0));
    h = mix(h, -0.03, clamp((a - 0.6) / 0.1, 0.0, 1.0));
    h = mix(h, -0.068, clamp((a - 0.7) / 0.12, 0.0, 1.0));
    h = mix(h, -0.085, clamp((a - 0.82) / 0.18, 0.0, 1.0));
    return h;
  }
  float earMask(vec3 r, float a) {
    return step(0.4, a) * step(a, 0.68) * step(0.056, abs(r.x)) * step(r.y, 0.03) * step(-0.06, r.y);
  }
  // x: scalp hair, y: brows, z: beard
  float hairN = 0.5;
  vec3 headHair(vec3 p, vec3 n) {
    if (vFaceW < 0.05) return vec3(0.0);
    vec3 r = p - uHeadC;
    float a = abs(atan(r.x, r.z)) / PI;
    float h = hairLine(a) - uHairP.y * smoothstep(0.6, 1.0, a);
    float sc = step(0.5, uHairP.x) * smoothstep(h - 0.005, h + 0.008, r.y + (hairN - 0.5) * 0.012) * smoothstep(0.15, 0.4, vHeadW);
    // brows
    float ex = abs(uEyeL.x - uHeadC.x), dx = abs(r.x) - ex, dy = p.y - uEyeL.y;
    float yc = 0.0195 + 0.0035 * sin(clamp((dx + 0.016) / 0.036, 0.0, 1.0) * 2.6) - max(dx - 0.012, 0.0) * 0.25;
    float hw = mix(0.0026, 0.0009, smoothstep(-0.012, 0.02, dx)) * mix(0.75, 1.0, uHairP.z);
    float strand = 0.5 + 0.5 * sin((dx * 1.1 + dy * 0.9) * 4600.0 + hairN * 14.0);
    float br = (1.0 - smoothstep(hw - 0.0014, hw + 0.0014, abs(dy - yc))) * (0.68 + 0.32 * strand)
      * smoothstep(-0.017, -0.013, dx) * (1.0 - smoothstep(0.016, 0.021, dx)) * step(0.15, n.z) * step(uEyeL.z - 0.03, p.z);
    // beard
    float bd = 0.0;
    if (uHairP.w > 0.5 && a < 0.5) {
      float cheek = -0.012 - 0.05 * (1.0 - smoothstep(0.15, 0.42, a));
      bd = 1.0 - smoothstep(cheek - 0.006, cheek + 0.004, r.y);
      float lip = length(vec2(r.x / 0.03, (r.y + 0.068) / 0.011));
      bd *= smoothstep(0.85, 1.15, lip) * smoothstep(-0.19, -0.16, r.y);
      bd *= smoothstep(0.1, 0.3, vFaceW) * (1.0 - smoothstep(0.41, 0.48, a));
    }
    return vec3(sc, br, bd);
  }
  // fibre striations that follow each muscle's own direction (bone space, metres)
  // projected around the fibre axis on two planes (like triplanar), so stripes stay straight
  float stripe(float s, float k, float jit) {
    float ph = s * k + jit;
    return sin(ph) * clamp(1.0 - fwidth(ph) / 2.2, 0.0, 1.0);
  }
  vec2 fibres(vec3 p, vec3 n, vec3 fd, float jitter) {
    fd = normalize(fd + 1e-4);
    vec3 ref = abs(fd.z) < 0.9 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
    vec3 a1 = normalize(cross(fd, ref)), a2 = cross(fd, a1);
    float w1 = abs(dot(n, a2)), w2 = abs(dot(n, a1));
    float sw = w1 + w2 + 1e-4;
    w1 /= sw; w2 /= sw;
    float wav = sin(dot(p, fd) * 90.0) * 1.1 + jitter * 6.0;
    float fine = stripe(dot(p, a1), 2400.0, wav) * w1 + stripe(dot(p, a2), 2400.0, wav) * w2;
    float bundle = stripe(dot(p, a1), 430.0, jitter * 3.0) * w1 + stripe(dot(p, a2), 430.0, jitter * 3.0) * w2;
    return vec2(fine, bundle);
  }
  // triplanar height in bone space, so the texture moves with the muscle
  vec3 triS(sampler2D t, vec3 p, vec3 n, float s) {
    vec3 w = pow(abs(normalize(n)), vec3(4.0));
    w /= (w.x + w.y + w.z);
    return texture2D(t, p.zy * s).rgb * w.x + texture2D(t, p.xz * s).rgb * w.y + texture2D(t, p.xy * s).rgb * w.z;
  }
  // one lookup on the plane the skin faces most: plenty for pores and weave, a third of the cost
  vec3 oneS(sampler2D t, vec3 p, vec3 n, float s) {
    vec3 a = abs(n), dx = dFdx(p) * s, dy = dFdy(p) * s; p *= s;
    if (a.x > a.y && a.x > a.z) return textureGrad(t, p.zy, dx.zy, dy.zy).rgb;
    if (a.y > a.z) return textureGrad(t, p.xz, dx.xz, dy.xz).rgb;
    return textureGrad(t, p.xy, dx.xy, dy.xy).rgb;
  }
  float triH(sampler2D t, vec3 p, vec3 n, float s) {
    vec3 w = pow(abs(normalize(n)), vec3(4.0));
    w /= (w.x + w.y + w.z);
    return texture2D(t, p.zy * s).r * w.x + texture2D(t, p.xz * s).r * w.y + texture2D(t, p.xy * s).r * w.z;
  }
  // bump mapping from screen-space derivatives of a height value
  vec3 perturbAgon(vec3 surfPos, vec3 surfNorm, vec2 dHdxy, float faceDir) {
    vec3 sx = dFdx(surfPos), sy = dFdy(surfPos);
    vec3 r1 = cross(sy, surfNorm), r2 = cross(surfNorm, sx);
    float det = dot(sx, r1) * faceDir;
    vec3 grad = sign(det) * (dHdxy.x * r1 + dHdxy.y * r2);
    vec3 n = abs(det) * surfNorm - grad;
    // sliver triangles along the body's seams give det ≈ 0: keep the plain surface there (it was NaN → see-through dots)
    return (abs(det) > 1e-14 && dot(n, n) > 1e-28) ? normalize(n) : surfNorm;
  }
`;

/**
 * MeshPhysicalMaterial (roughness .42, clearcoat .15) extended with: per-region muscle growth,
 * fibre bump, compression garments with woven bump and trim, baked groove occlusion and a
 * thermal emissive glow on the working muscles.
 */
function makeBodyMaterial(U) {
  const m = new T.MeshPhysicalMaterial({
    color: 0xffffff, roughness: 0.5, metalness: 0, clearcoat: 0.12, clearcoatRoughness: 0.38,
    sheen: 0.25, sheenRoughness: 0.6, sheenColor: new T.Color('#ffffff'), // tinted to the skin in the shader
  });
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, U);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\n${SHADER_COMMON_V}`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
        float defK = uDefDepth * (1.0 - 0.75 * smoothstep(-0.0012, 0.0012, aCloth)); // fabric smooths the grooves
        vec3 dn = objectNormal + aDefG * defK;
        objectNormal = dot(dn, objectNormal) > 0.2 ? normalize(dn) : objectNormal;   // never let a groove flip the surface`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        transformed += normal * dot(aReg, uTier);
        transformed -= normal * aDef * defK;
        vL = position * uUnit; vLN = normal;
        int gid = int(aGrp.x + 0.5);
        float gw = smoothstep(0.05, 0.7, aGrp.y);
        int gid2 = int(aGrp2.x + 0.5);
        vAct = aGrp2.y > 0.0 ? (uActive[gid] * aGrp.y + uActive[gid2] * aGrp2.y) / (aGrp.y + aGrp2.y) : uActive[gid] * gw;
        vTendon = gid == ${GROUPS.indexOf('tendon')} ? gw : 0.0;
        vShoe = gid == ${GROUPS.indexOf('shoe')} ? 1.0 : 0.0;
        vSole = gid == ${GROUPS.indexOf('sole')} ? 1.0 : 0.0;
        vHair = gid == ${GROUPS.indexOf('hair')} ? smoothstep(0.36, 0.6, aGrp.y) : 0.0; // crisp hairline and brows
        vAO2 = aAO; vCloth = aCloth; vTen = aTen; vFib = aFib; vTop = aTop;
        vHeadW = aHeadW.x; vFaceW = aHeadW.y;`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${SHADER_COMMON_F}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float clothM = smoothstep(-0.0012, 0.0012, vCloth);
        float hairPx = 0.0;
        float trimM = clothM * (1.0 - smoothstep(0.009, 0.0115, vCloth));
        vec3 tex = triS(tMuscle, vL, vLN, 1.6);
        vec3 pore = oneS(tMuscle, vL, vLN, 7.0);
        vec3 fineT = oneS(tMuscle, vL, vLN, 31.0);
        float eyeM = step(5.0, length(vFib)), lipM = 0.0, lidM = 0.0, seamM = 0.0;
        float hW = oneS(tWeave, vL, vLN, 15.0).r;
        // skin: soft tone variation, warmer where blood is close to the surface (cheeks, knuckles, elbows)
        // flush in the skin's own hue (red for natural tones, deeper blue for blue skin, ...), never a muddy cast
        float warmth = clamp(vTendon * 0.5 + (1.0 - vAO2) * 0.2, 0.0, 1.0);
        vec3 skin = mix(uSkin, uSkinHi, clamp(0.32 + (tex.g - 0.5) * 0.16, 0.0, 1.0));
        float sl = dot(skin, vec3(0.2126, 0.7152, 0.0722));
        vec3 vivid = max(mix(vec3(sl), skin, mix(1.22, 1.45, uSkinFx)), 0.0);
        skin = mix(skin, vivid * mix(0.95, 0.9, uSkinFx), mix(0.08, 0.18, uSkinFx) + 0.3 * warmth);
        // blotches and pores: real skin is never one flat colour
        float mott = (tex.b - 0.5) * 0.7 + (tex.g - 0.5) * 0.5;
        skin *= 1.0 + mott * 0.16 + (fineT.g - 0.5) * 0.10;
        skin = mix(skin, skin * vec3(1.05, 0.88, 0.84), clamp(0.35 + mott * 1.4, 0.0, 1.0) * (1.0 - uSkinFx) * 0.5);
        if (vFaceW > 0.4) {
          vec3 q = vL / uUnit - uHeadC; q.x = abs(q.x);
          float front = smoothstep(0.02, 0.07, q.z);
          float flush = exp(-dot(vec2(q.x - 0.043, q.y + 0.036) / 0.019, vec2(q.x - 0.043, q.y + 0.036) / 0.019)) + 0.7 * exp(-dot(vec2(q.x, q.y + 0.038) / 0.012, vec2(q.x, q.y + 0.038) / 0.012));
          skin = mix(skin, skin * vec3(1.12, 0.78, 0.72), flush * front * 0.55 * (1.0 - uSkinFx));
          // lips
          float ly = q.y + 0.0716, lw = 1.0 - pow(q.x / 0.0255, 2.0);
          float up = 0.0072 * max(lw, 0.0) * (1.0 - 0.22 * exp(-pow(q.x / 0.0035, 2.0))), lo = 0.0092 * sqrt(max(lw, 0.0));
          lipM = smoothstep(0.0, 0.0016, ly > 0.0 ? up - ly : lo + ly) * front * step(q.x, 0.0255);
          skin = mix(skin, mix(skin * vec3(0.92, 0.55, 0.52), skin * vec3(1.0, 0.7, 0.8), uSkinFx), lipM * 0.72);
          seamM = exp(-pow(ly / 0.0013, 2.0)) * front * step(q.x, 0.0255);
          skin *= 1.0 - 0.78 * seamM;
          // lash line and the soft shade around the eyes
          vec3 ec = uEyeL; vec3 pe = vL / uUnit; pe.x = abs(pe.x - uHeadC.x) + uHeadC.x; ec.x = abs(ec.x - uHeadC.x) + uHeadC.x;
          float er = length(pe - ec), upper = smoothstep(-0.003, 0.002, pe.y - ec.y);
          lidM = (1.0 - smoothstep(0.0140, 0.0157, er)) * mix(0.35, 1.0, upper) * front;
          skin = mix(skin, skin * vec3(0.72, 0.6, 0.58), (1.0 - smoothstep(0.014, 0.024, er)) * front * 0.38);
          skin = mix(skin, vec3(0.018, 0.011, 0.008), lidM * 0.9);
        }
        skin = mix(skin, uHair, vHair);
        {
          hairN = fineT.g;
          vec3 hh = headHair(vL / uUnit, vLN);
          float speck = smoothstep(0.3, 0.8, fineT.g + fineT.r * 0.5);
          skin = mix(skin, uHair, hh.x * (uHairP.x > 1.5 ? mix(0.9, 1.0, speck) : mix(0.87, 0.97, speck)));
          skin = mix(skin, uHair, hh.y * mix(0.6, 1.0, speck));
          skin = mix(skin, uHair * 1.15, hh.z * mix(0.25, 0.55, speck) * (uHairP.w > 1.5 ? 1.6 : 1.0));
          hairPx = max(hh.x, max(hh.y, hh.z));
        }
        float hFib = pore.r;
        float shirt = step(0.5, vTop);
        vec3 base = mix(uFabric, uShirt, shirt);
        vec3 fabric = mix(base * (0.86 + 0.28 * hW), mix(base * 0.62, uStripe, 0.62), trimM);
        fabric = mix(fabric, uStripe, (1.0 - smoothstep(0.35, 0.5, abs(vTop - 0.5))) * 0.8); // hem where shirt meets pants
        float logoM = smoothstep(0.72, 0.95, vTen);
        float stripeM = smoothstep(0.2, 0.45, vTen) * (1.0 - logoM);
        fabric = mix(fabric, uStripe, stripeM);
        fabric = mix(fabric, uLogo, logoM);
        float shoeM = clamp(vShoe + vSole, 0.0, 1.0);
        vec3 shoeC = mix(uShoe * (0.94 + 0.12 * hW), uSoleC, step(vShoe, vSole));
        skin = mix(skin, shoeC, shoeM);
        fabric = max(fabric, vec3(0.017, 0.016, 0.017)) * (0.9 + 0.2 * tex.g);
        if (eyeM > 0.5) {
          vec3 ed = normalize(vFib); float an = acos(clamp(ed.z, -1.0, 1.0)), th = atan(ed.y, ed.x);
          float ir = clamp((an - 0.17) / 0.29, 0.0, 1.0);
          float ray = 0.5 + 0.5 * sin(th * 46.0 + sin(th * 17.0) * 2.0);
          vec3 iris = mix(vec3(0.20, 0.085, 0.028), vec3(0.075, 0.03, 0.012), ir) * (0.75 + 0.6 * ray * (1.0 - ir));
          iris = mix(iris, vec3(0.010, 0.006, 0.004), smoothstep(0.72, 1.0, ir));
          iris = mix(vec3(0.002), iris, smoothstep(0.155, 0.185, an));
          vec3 scl = mix(vec3(0.66, 0.60, 0.56), vec3(0.52, 0.30, 0.25), smoothstep(0.75, 1.25, an));
          skin = mix(iris, scl, smoothstep(0.455, 0.49, an)) * (1.0 - 0.62 * smoothstep(0.10, 0.42, ed.y));
          vivid = vec3(0.0);
        }
        diffuseColor.rgb = mix(skin, fabric, clothM) * mix(1.0, vAO2, 0.62 * uAOAmt * (1.0 - 0.7 * clothM));
        vec3 skinGlow = vivid * (1.0 - clothM) * (1.0 - max(vHair, hairPx)) * (1.0 - shoeM);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor + (tex.b - 0.5) * 0.06, 0.3, 1.0);
        roughnessFactor += (fineT.b - 0.5) * 0.22 + (0.5 - pore.r) * 0.10 - 0.03;
        roughnessFactor = mix(roughnessFactor, 0.36, lipM * 0.8);
        roughnessFactor = mix(roughnessFactor, 0.06, eyeM);
        roughnessFactor = mix(roughnessFactor, 0.74 - 0.06 * hW, clothM);
        roughnessFactor = mix(roughnessFactor, 0.5, trimM);
        roughnessFactor = mix(roughnessFactor, 0.85, max(vHair, hairPx));
        roughnessFactor = mix(roughnessFactor, mix(0.55, 0.9, step(vShoe, vSole)), shoeM);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          vec2 fb = fibres(vL, vLN, vFib, tex.g);
          float hSkin = (fb.y * 0.045 + (tex.r - 0.5) * 0.025) * uFiber * (1.0 - vTendon) * (1.0 - vHair) + (fineT.r - 0.5) * 0.055 + (pore.g - 0.5) * 0.05; // fine pores over faint fibre
          hSkin *= 1.0 - eyeM;
          float h = mix(hSkin + tex.r * 0.05 * vHair, hW * 0.08, max(clothM, shoeM * 0.4));
          normal = perturbAgon(-vViewPosition, normal, vec2(dFdx(h), dFdy(h)) * 0.0012, faceDirection); // h is unitless; ~1 mm relief
        }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float pulse = 0.85 + 0.15 * sin(uTime * 5.0);
        totalEmissiveRadiance += uHi * vAct * pulse * mix(1.15, 0.9, clothM); // glow carries through clothing so muscles read as one shape
        totalEmissiveRadiance += skinGlow * 0.045 + skin * eyeM * 0.10;   // lids shade the eyes completely: give them their own soft light
        diffuseColor.rgb = mix(diffuseColor.rgb, uHi * 0.6, vAct * mix(0.35, 0.32, clothM));`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
        #ifdef USE_CLEARCOAT
          material.clearcoat = mix(material.clearcoat, 1.0, eyeM); material.clearcoatRoughness = mix(material.clearcoatRoughness, 0.03, eyeM);
          material.clearcoat *= (1.0 - clothM) * (1.0 - max(vHair, hairPx)) * (1.0 - shoeM);
        #endif
        #ifdef USE_SHEEN
          material.sheenColor *= (1.0 - eyeM) * mix(vec3(1.0), normalize(vivid + 0.001) * 1.2, 0.7) * (1.0 - clothM * 0.9) * (1.0 - vHair * 0.7) * (1.0 - shoeM);
        #endif`)
      .replace('#include <aomap_fragment>', `{
        float ambientOcclusion = mix(1.0, vAO2 * vAO2, uAOAmt);
        reflectedLight.indirectDiffuse *= ambientOcclusion;
        reflectedLight.indirectSpecular *= ambientOcclusion;
        reflectedLight.directDiffuse *= mix(1.0, vAO2, 0.3 * uAOAmt);
        // wrap light: a little light bleeds past the shadow line, like real skin, keeping colours rich
        reflectedLight.indirectDiffuse += skinGlow * diffuseColor.rgb * 0.08;
        reflectedLight.directSpecular *= mix(1.0, vAO2, 0.8 * uAOAmt) * (1.0 - 0.95 * seamM);
        reflectedLight.indirectSpecular *= 1.0 - 0.95 * seamM; reflectedLight.directDiffuse *= 1.0 - 0.5 * seamM;
        #if NUM_DIR_LIGHTS > 0
        {
          float ndl = dot(normal, directionalLights[0].direction), ndv = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
          float term = smoothstep(-0.35, 0.05, ndl) * (1.0 - smoothstep(0.05, 0.5, ndl)), bare = (1.0 - clothM) * (1.0 - max(vHair, hairPx)) * (1.0 - shoeM) * (1.0 - eyeM);
          reflectedLight.directDiffuse += diffuseColor.rgb * vec3(0.17, 0.045, 0.018) * term * bare * (1.0 - uSkinFx * 0.8);
          reflectedLight.directDiffuse += vec3(0.05, 0.038, 0.03) * pow(1.0 - ndv, 3.0) * clothM;
        }
        #endif
      }`);
  };
  return m;
}

/** Shadow-caster that inflates like the body does. */
function makeDepthMaterial(U) {
  const m = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking });
  m.onBeforeCompile = s => {
    s.uniforms.uTier = U.uTier;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aReg;\nuniform vec4 uTier;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed += normal * dot(aReg, uTier);');
  };
  return m;
}

/** Soft studio reflections: dark room, overhead softbox, cool fill card, bright rim strip. */
function studioEnvironment(renderer) {
  const env = new T.Scene();
  env.background = new T.Color(0.015, 0.017, 0.022);
  const box = (w, h, color, pos, look) => {
    const mesh = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ color, side: T.DoubleSide }));
    mesh.position.set(...pos);
    mesh.lookAt(...look);
    env.add(mesh);
  };
  box(6, 4, new T.Color(2.2, 2.15, 2.05), [0, 6, 1], [0, 0, 0]);          // overhead key softbox
  box(3, 5, new T.Color(0.45, 0.44, 0.46), [-6, 1.5, 2], [0, 1, 0]);     // neutral fill card
  box(0.8, 6, new T.Color(3.2, 3.2, 3.2), [3.5, 2, -5], [0, 1, 0]);      // rim strip
  box(0.8, 6, new T.Color(1.6, 1.7, 1.9), [-4, 2, -4], [0, 1, 0]);
  const pm = new T.PMREMGenerator(renderer);
  const tex = pm.fromScene(env, 0.05).texture;
  pm.dispose();
  return tex;
}

/* ---------- sculpting (signed distance fields → surface nets) ---------- */

const GROUP_ID = Object.fromEntries(GROUPS.map((g, i) => [g, i]));
const REGION_SLOT = { push: 0, pull: 1, core: 2, lower: 3 };

const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
const smax = (a, b, k) => -smin(-a, -b, k);

/** Ellipsoid distance (approx., exact on the surface). */
function sdEll(x, y, z, rx, ry, rz) {
  const k0 = Math.hypot(x / rx, y / ry, z / rz);
  const k1 = Math.hypot(x / (rx * rx), y / (ry * ry), z / (rz * rz));
  return k1 < 1e-9 ? -Math.min(rx, ry, rz) : (k0 * (k0 - 1)) / k1;
}

/** Round cone between a and b with radii r1, r2 (Inigo Quilez). */
function sdRC(px, py, pz, P) {
  const { ax, ay, az, bx, by, bz, r1, r2, l2, rr, a2, il2 } = P;
  const pax = px - ax, pay = py - ay, paz = pz - az;
  const bax = bx - ax, bay = by - ay, baz = bz - az;
  const yv = pax * bax + pay * bay + paz * baz, zv = yv - l2;
  const xx = pax * l2 - bax * yv, xy = pay * l2 - bay * yv, xz = paz * l2 - baz * yv;
  const x2 = xx * xx + xy * xy + xz * xz, y2 = yv * yv * l2, z2 = zv * zv * l2;
  const k = Math.sign(rr) * rr * rr * x2;
  if (Math.sign(zv) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - r2;
  if (Math.sign(yv) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - r1;
  return (Math.sqrt(x2 * a2 * il2) + yv * rr) * il2 - r1;
}

/** A sculpting primitive, expressed in its bone's local space. */
function primE(c, r, rot, group, k, op = 'add', M = null, bone = 0, fd = null) {
  const m = new T.Matrix4().compose(new T.Vector3(...c), new T.Quaternion().setFromEuler(new T.Euler(...(rot || [0, 0, 0]))), new T.Vector3(1, 1, 1));
  if (M) m.premultiply(M);
  const inv = m.clone().invert().elements;
  const R = Math.max(...r);
  const w = [m.elements[12], m.elements[13], m.elements[14]];
  // muscle fibres run along the volume's longest axis unless a direction is given (bone space)
  let f;
  if (fd) f = new T.Vector3(...fd).normalize().transformDirection(M || new T.Matrix4());
  else { const ax = r.indexOf(R), e = m.elements; f = new T.Vector3(e[ax * 4], e[ax * 4 + 1], e[ax * 4 + 2]).normalize(); }
  return { t: 0, inv, r, group, k, op, bone, fd: f.toArray(), cx: w[0], cy: w[1], cz: w[2], R, bmin: w.map(v => v - R), bmax: w.map(v => v + R) };
}
function primRC(a, b, r1, r2, group, k, op = 'add', M = null, bone = 0) {
  if (M) {
    a = new T.Vector3(...a).applyMatrix4(M).toArray();
    b = new T.Vector3(...b).applyMatrix4(M).toArray();
  }
  const ba = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const l2 = ba[0] ** 2 + ba[1] ** 2 + ba[2] ** 2, rr = r1 - r2;
  const R = Math.max(r1, r2);
  return {
    t: 1, group, k, op, bone, fd: (() => { const l = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l, (b[2] - a[2]) / l]; })(), ax: a[0], ay: a[1], az: a[2], bx: b[0], by: b[1], bz: b[2], r1, r2, l2, rr, a2: l2 - rr * rr, il2: 1 / l2,
    cx: (a[0] + b[0]) / 2, cy: (a[1] + b[1]) / 2, cz: (a[2] + b[2]) / 2, R: Math.sqrt(l2) / 2 + R,
    bmin: [0, 1, 2].map(i => Math.min(a[i], b[i]) - R), bmax: [0, 1, 2].map(i => Math.max(a[i], b[i]) + R),
  };
}

function primDist(P, x, y, z) {
  if (P.t === 1) return sdRC(x, y, z, P);
  const e = P.inv;
  const lx = e[0] * x + e[4] * y + e[8] * z + e[12];
  const ly = e[1] * x + e[5] * y + e[9] * z + e[13];
  const lz = e[2] * x + e[6] * y + e[10] * z + e[14];
  return sdEll(lx, ly, lz, P.r[0], P.r[1], P.r[2]);
}

/** Field of one segment: base forms blend softly, muscles blend tightly (crisp grooves). */
function fieldOf(prims) {
  // spatial index: 8 cm cells listing the primitives that can influence them (keeps prim order)
  const C = 0.08, M = 0.07;
  const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
  prims.forEach(P => { for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], P.bmin[i] - M); hi[i] = Math.max(hi[i], P.bmax[i] + M); } });
  const nx = Math.ceil((hi[0] - lo[0]) / C), ny = Math.ceil((hi[1] - lo[1]) / C), nz = Math.ceil((hi[2] - lo[2]) / C);
  const bins = Array.from({ length: nx * ny * nz }, () => []);
  prims.forEach((P, idx) => {
    const a = [0, 1, 2].map(i => Math.max(0, Math.floor((P.bmin[i] - M - lo[i]) / C)));
    const b = [0, 1, 2].map((i, k) => Math.min([nx, ny, nz][k] - 1, Math.floor((P.bmax[i] + M - lo[i]) / C)));
    for (let z = a[2]; z <= b[2]; z++) for (let y = a[1]; y <= b[1]; y++) for (let x = a[0]; x <= b[0]; x++) bins[x + nx * (y + ny * z)].push(idx);
  });
  const EMPTY = [];
  const near = (x, y, z) => {
    const ix = Math.floor((x - lo[0]) / C), iy = Math.floor((y - lo[1]) / C), iz = Math.floor((z - lo[2]) / C);
    if (ix < 0 || iy < 0 || iz < 0 || ix >= nx || iy >= ny || iz >= nz) return EMPTY;
    return bins[ix + nx * (iy + ny * iz)];
  };
  const f = (x, y, z) => {
    const list = near(x, y, z);
    if (!list.length) return 0.25; // far outside every volume
    let d = 1e9;
    for (let n = 0; n < list.length; n++) {
      const P = prims[list[n]];
      if (P.op === 'paint') continue;
      // (no early-out here: the spatial bins already keep this cheap, and skipping by bounding
      // sphere makes the field discontinuous for long, thin volumes, which shows as creases)
      const v = primDist(P, x, y, z);
      if (P.op === 'sub') d = smax(d, -v, P.k);
      else d = d > 1e8 ? v : smin(d, v, P.k);
    }
    return d > 1e8 ? 0.25 : d;
  };
  f.near = near;
  return f;
}

/** Surface nets: smooth, watertight mesh from a distance field on a regular grid. */
function polygonize(prims, cell, rules) {
  const f = fieldOf(prims);
  const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
  prims.forEach(P => { if (P.op !== 'add') return; for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], P.bmin[i] - 0.03); hi[i] = Math.max(hi[i], P.bmax[i] + 0.03); } });
  const nx = Math.ceil((hi[0] - lo[0]) / cell) + 1, ny = Math.ceil((hi[1] - lo[1]) / cell) + 1, nz = Math.ceil((hi[2] - lo[2]) / cell) + 1;
  const V = new Float32Array(nx * ny * nz).fill(NaN);
  const at = (x, y, z) => x + nx * (y + ny * z);
  const sample = (x, y, z) => {
    const i = at(x, y, z);
    if (Number.isNaN(V[i])) V[i] = f(lo[0] + x * cell, lo[1] + y * cell, lo[2] + z * cell);
    return V[i];
  };
  // coarse-to-fine: blocks far from the surface are filled without evaluating the field
  const BS = 4, far = BS * cell * 3.2; // generous margin: ellipsoid distances are estimates
  for (let bz = 0; bz < nz - 1; bz += BS) for (let by = 0; by < ny - 1; by += BS) for (let bx = 0; bx < nx - 1; bx += BS) {
    const ex = Math.min(bx + BS, nx - 1), ey = Math.min(by + BS, ny - 1), ez = Math.min(bz + BS, nz - 1);
    let mn = Infinity, pos = 0, neg = 0;
    for (const zz of [bz, ez]) for (const yy of [by, ey]) for (const xx of [bx, ex]) {
      const v = sample(xx, yy, zz);
      mn = Math.min(mn, Math.abs(v));
      if (v < 0) neg++; else pos++;
    }
    if (mn > far && (pos === 0 || neg === 0)) {
      const fillV = neg ? -mn : mn;
      for (let z = bz; z <= ez; z++) for (let y = by; y <= ey; y++) for (let x = bx; x <= ex; x++) {
        const i = at(x, y, z);
        if (Number.isNaN(V[i])) V[i] = fillV;
      }
    } else {
      for (let z = bz; z <= ez; z++) for (let y = by; y <= ey; y++) for (let x = bx; x <= ex; x++) sample(x, y, z);
    }
  }
  const cid = new Int32Array((nx - 1) * (ny - 1) * (nz - 1)).fill(-1);
  const cat = (x, y, z) => x + (nx - 1) * (y + (ny - 1) * z);
  const pos = [];
  const C = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
  const EDG = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  const cv = new Float32Array(8);
  for (let z = 0; z < nz - 1; z++) for (let y = 0; y < ny - 1; y++) for (let x = 0; x < nx - 1; x++) {
    let inside = 0;
    for (let c = 0; c < 8; c++) { cv[c] = V[at(x + C[c][0], y + C[c][1], z + C[c][2])]; if (cv[c] < 0) inside++; }
    if (inside === 0 || inside === 8) continue;
    let sx = 0, sy = 0, sz = 0, n = 0;
    for (const [a, b] of EDG) {
      if ((cv[a] < 0) === (cv[b] < 0)) continue;
      const t = cv[a] / (cv[a] - cv[b]);
      sx += C[a][0] + (C[b][0] - C[a][0]) * t; sy += C[a][1] + (C[b][1] - C[a][1]) * t; sz += C[a][2] + (C[b][2] - C[a][2]) * t; n++;
    }
    cid[cat(x, y, z)] = pos.length / 3;
    pos.push(lo[0] + (x + sx / n) * cell, lo[1] + (y + sy / n) * cell, lo[2] + (z + sz / n) * cell);
  }
  const idx = [];
  const quad = (a, b, c, d, flip) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; if (flip) idx.push(a, c, b, a, d, c); else idx.push(a, b, c, a, c, d); };
  for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
    const v0 = V[at(x, y, z)] < 0;
    if (x < nx - 1 && v0 !== (V[at(x + 1, y, z)] < 0)) quad(cid[cat(x, y - 1, z - 1)], cid[cat(x, y, z - 1)], cid[cat(x, y, z)], cid[cat(x, y - 1, z)], !v0);
    if (y < ny - 1 && v0 !== (V[at(x, y + 1, z)] < 0)) quad(cid[cat(x - 1, y, z - 1)], cid[cat(x - 1, y, z)], cid[cat(x, y, z)], cid[cat(x, y, z - 1)], !v0);
    if (z < nz - 1 && v0 !== (V[at(x, y, z + 1)] < 0)) quad(cid[cat(x - 1, y - 1, z)], cid[cat(x, y - 1, z)], cid[cat(x, y, z)], cid[cat(x - 1, y, z)], !v0);
  }
  // project onto the surface and take normals from the field gradient
  const nrm = new Float32Array(pos.length), h = cell * 0.35;
  for (let i = 0; i < pos.length; i += 3) {
    let x = pos[i], y = pos[i + 1], z = pos[i + 2];
    for (let it = 0; it < 2; it++) {
      const d = f(x, y, z);
      let gx = f(x + h, y, z) - f(x - h, y, z), gy = f(x, y + h, z) - f(x, y - h, z), gz = f(x, y, z + h) - f(x, y, z - h);
      const l = Math.hypot(gx, gy, gz) || 1;
      gx /= l; gy /= l; gz /= l;
      if (it === 0) { x -= d * gx; y -= d * gy; z -= d * gz; } else { nrm[i] = gx; nrm[i + 1] = gy; nrm[i + 2] = gz; }
    }
    pos[i] = x; pos[i + 1] = y; pos[i + 2] = z;
  }
  // ambient occlusion from the field: darkens the grooves between muscles
  const ao = new Float32Array(pos.length / 3);
  for (let i = 0, v = 0; i < pos.length; i += 3, v++) {
    let occ = 0;
    for (let s = 1; s <= 3; s++) {
      const step = 0.007 * s;
      occ += (step - f(pos[i] + nrm[i] * step, pos[i + 1] + nrm[i + 1] * step, pos[i + 2] + nrm[i + 2] * step)) / (step * s);
    }
    ao[v] = Math.min(1, Math.max(0, 1 - occ * 1.25));
  }
  // consistent winding: face normal should agree with the field gradient
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx;
    if (fx * nrm[a] + fy * nrm[a + 1] + fz * nrm[a + 2] < 0) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
  }
  // per-vertex muscle membership → growth per region + dominant group for highlights
  const nv = pos.length / 3;
  const reg = new Float32Array(nv * 4), grp = new Float32Array(nv * 2);
  const si = new Uint16Array(nv * 4), sw = new Float32Array(nv * 4), cl = new Float32Array(nv);
  const NB = BONES.length, bd = new Float32Array(NB);
  const ten = new Float32Array(nv), fib = new Float32Array(nv * 3), shirtV = new Float32Array(nv);
  const wAll = new Float32Array(nv * NB);
  for (let v = 0; v < nv; v++) {
    const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2];
    let wsum = 0, best = GROUP_ID.base, bw = 0, tv = 0, fx = 0, fy = 0, fz = 0;
    const acc = [0, 0, 0, 0];
    bd.fill(1e9);
    for (const pi of f.near(x, y, z)) {
      const P = prims[pi];
      if (P.op === 'sub') continue;
      const d = primDist(P, x, y, z);
      if (P.op === 'paint') { tv = Math.max(tv, Math.min(1, Math.max(0, (0.003 - d) / 0.006)) * (P.group === 'logo' ? 1 : 0.5)); continue; }
      // fibre direction: membership-weighted blend (orientation-free, so flip to agree)
      const fw = Math.max(0, 1 - Math.max(0, d) / 0.018) ** 2 * (P.group === 'base' ? 0.25 : 1);
      if (fw > 0) {
        let [a, b, c] = P.fd;
        if (a * fx + b * fy + c * fz < 0) { a = -a; b = -b; c = -c; }
        fx += a * fw; fy += b * fw; fz += c * fw;
      }
      if (d < bd[P.bone]) bd[P.bone] = d;
      const w = Math.max(0, 1 - Math.max(0, d) / 0.022) ** 2;
      if (!w) continue;
      wsum += w;
      const spec = GROWTH[P.group];
      if (spec) acc[REGION_SLOT[spec[0]]] += w * spec[1];
      if (P.group !== 'base' && w > bw) { bw = w; best = GROUP_ID[P.group]; }
    }
    if (wsum > 0) for (let r = 0; r < 4; r++) reg[v * 4 + r] = acc[r] / wsum;
    grp[v * 2] = best;
    grp[v * 2 + 1] = bw;
    const fl = Math.hypot(fx, fy, fz) || 1;
    fib[v * 3] = fx / fl; fib[v * 3 + 1] = fl > 1e-6 ? fy / fl : 1; fib[v * 3 + 2] = fz / fl;
    // aponeuroses: the grooves of the six-pack read as pale connective tissue
    ten[v] = tv;
    // raw skin weights: each bone whose volumes reach this point, fading to exactly zero at the cutoff
    const cut = Math.exp(-0.07 / 0.016);
    for (let b = 0; b < NB; b++) wAll[v * NB + b] = bd[b] < 0.07 ? Math.exp(-Math.max(0, bd[b]) / 0.016) - cut : 0;
  }
  // smooth the weights over the surface so joints bend without creases
  const nbr = Array.from({ length: nv }, () => []);
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i], b = idx[i + 1], c = idx[i + 2];
    nbr[a].push(b, c); nbr[b].push(a, c); nbr[c].push(a, b);
  }
  let wa = wAll, wb = new Float32Array(wAll.length);
  for (let it = 0; it < 6; it++) {
    for (let v = 0; v < nv; v++) {
      const ns = nbr[v], o = v * NB;
      for (let b = 0; b < NB; b++) {
        let s = 0;
        for (let k = 0; k < ns.length; k++) s += wa[ns[k] * NB + b];
        wb[o + b] = ns.length ? wa[o + b] * 0.5 + (s / ns.length) * 0.5 : wa[o + b];
      }
    }
    [wa, wb] = [wb, wa];
  }
  for (let v = 0; v < nv; v++) {
    const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2];
    const ws = [];
    for (let b = 0; b < NB; b++) if (wa[v * NB + b] > 0) ws.push([b, wa[v * NB + b]]);
    ws.sort((p, q) => q[1] - p[1]);
    const fifth = ws.length > 4 ? ws[4][1] : 0; // fade bones in/out of the top four continuously
    const top = ws.slice(0, 4).map(([b, w]) => [b, w - fifth]).filter(p => p[1] > 0);
    const tot = top.reduce((s, p) => s + p[1], 0) || 1;
    top.forEach(([b, w], i) => { si[v * 4 + i] = b; sw[v * 4 + i] = w / tot; });
    if (!top.length) sw[v * 4] = 1;
    if (top.length && BONES[top[0][0]] === 'head') ao[v] = 1 - (1 - ao[v]) * 0.35; // clean face shading
    // garments as one continuous signed distance (m) on the bind pose, so edges are always clean:
    // arm-ness comes from the smoothed skin weights, so sleeves and the arm/torso junction blend
    let armW = 0, headW = 0, all = 0;
    for (let b = 0; b < NB; b++) {
      const w = wa[v * NB + b];
      all += w;
      if (/^(sh|el|hd)/.test(BONES[b])) armW += w;
      if (BONES[b] === 'head' || BONES[b] === 'neck') headW += w;
    }
    armW = all > 0 ? Math.min(1, Math.max(0, (armW / all - 0.3) / 0.4)) : 0;
    headW = all > 0 ? Math.min(1, Math.max(0, (headW / all - 0.35) / 0.3)) : 0;
    const G = rules;
    const torsoShirt = Math.min(1.62 - y, Math.max(G.neckY - y, Math.hypot(x, z + 0.012) - G.neckR), y - G.waist + 0.002);
    const dShirt = G.tee ? (torsoShirt * (1 - armW) + (y - G.sleeve) * armW) * (1 - headW) - headW * 0.05 : -1;
    const dPants = (Math.min(G.waist - y, y - G.hem)) * (1 - armW) - armW * 0.05;
    cl[v] = Math.max(dShirt, dPants);
    shirtV[v] = dShirt > dPants ? 1 : 0; // shirt (vs. pants)
  }
  return { pos: new Float32Array(pos), nrm, reg, grp, ao, cl, si, sw, ten, fib, top: shirtV, idx: nv > 65535 ? new Uint32Array(idx) : new Uint16Array(idx) };
}

/** Mesh arrays → BufferGeometry. */
function toGeometry(raw) {
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.BufferAttribute(raw.pos, 3));
  g.setAttribute('normal', new T.BufferAttribute(raw.nrm, 3));
  g.setAttribute('aReg', new T.BufferAttribute(raw.reg, 4));
  g.setAttribute('aGrp', new T.BufferAttribute(raw.grp, 2));
  g.setAttribute('aAO', new T.BufferAttribute(raw.ao, 1));
  g.setAttribute('aCloth', new T.BufferAttribute(raw.cl, 1));
  g.setAttribute('aTen', new T.BufferAttribute(raw.ten, 1));
  g.setAttribute('aFib', new T.BufferAttribute(raw.fib, 3));
  g.setAttribute('aTop', new T.BufferAttribute(raw.top || new Float32Array(raw.pos.length / 3), 1));
  if (raw.si) {
    g.setAttribute('skinIndex', new T.Uint16BufferAttribute(raw.si, 4));
    g.setAttribute('skinWeight', new T.BufferAttribute(raw.sw, 4));
  }
  g.setIndex(new T.BufferAttribute(raw.idx, 1));
  g.computeBoundingSphere();
  return g;
}

/* ---------- background sculpting (Web Worker built from the functions above) ---------- */

let worker = null, jobId = 0;
const jobs = new Map();

function sculptWorker() {
  if (worker !== null) return worker;
  try {
    const src = [
      `const GROWTH = ${JSON.stringify(GROWTH)};`,
      `const REGION_SLOT = ${JSON.stringify(REGION_SLOT)};`,
      `const GROUP_ID = ${JSON.stringify(GROUP_ID)};`,
      `const BONES = ${JSON.stringify(BONES)};`,
      `const smin = ${smin.toString()};`,
      `const smax = ${smax.toString()};`,
      sdEll.toString(), sdRC.toString(), primDist.toString(), fieldOf.toString(), polygonize.toString(),
      `self.onmessage = e => {
        const { id, prims, cell, rules } = e.data;
        const r = polygonize(prims, cell, rules);
        self.postMessage({ id, out: r }, [r.pos.buffer, r.nrm.buffer, r.reg.buffer, r.grp.buffer, r.ao.buffer, r.cl.buffer, r.si.buffer, r.sw.buffer, r.ten.buffer, r.fib.buffer, r.top.buffer, r.idx.buffer]);
      };`,
    ].join('\n');
    worker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
    worker.onmessage = e => { const j = jobs.get(e.data.id); jobs.delete(e.data.id); if (j) j(e.data.out); };
    worker.onerror = () => { worker = false; jobs.forEach(fn => fn(null)); jobs.clear(); };
  } catch { worker = false; }
  return worker;
}

/** Sculpt every segment; in a worker when possible so the UI never stalls. */
function meshBody(prims, cell, rules) {
  const plain = prims.map(p => ({ ...p, inv: p.inv ? Array.from(p.inv) : undefined }));
  const local = () => polygonize(plain, cell, rules);
  const w = sculptWorker();
  if (!w) return Promise.resolve(local());
  return new Promise(res => {
    const id = ++jobId;
    jobs.set(id, out => res(out || local()));
    w.postMessage({ id, prims: plain, cell, rules });
  });
}

/* ---------- skeleton ---------- */

/** Closest zoom (share of the full-body distance): near enough for the face and accessories. */
const ZOOM_MIN = 0.12;
const BONES = ['pelvis', 'spine', 'chest', 'neck', 'head', 'shL', 'elL', 'hdL', 'shR', 'elR', 'hdR',
  'hipL', 'knL', 'anL', 'hipR', 'knR', 'anR'];

/**
 * Where the garments sit: per bone, a band of bind-pose heights (metres from the floor).
 * Compression shorts (waist → mid-thigh) or tapered joggers (waist → ankle);
 * the female frame also wears a compression crop top.
 */
function clothRules(F, look) {
  return {
    pants: true,
    hem: look.bottoms === 'shorts' ? 0.7 : 0.1,   // shorts end mid-thigh, pants at the ankle
    tee: F.f || look.top !== 'none',
    waist: 1.045, sleeve: 1.38, neckY: 1.5, neckR: 0.082,
  };
}

/** Relaxed A-pose the body is sculpted and skinned in (arms clear of the torso). */
function bindPose(B) {
  BONES.forEach(b => B[b].rotation.set(0, 0, 0));
  B.shL.rotation.set(0, 0, 0.62); B.shR.rotation.set(0, 0, -0.62);
  B.elL.rotation.set(-0.12, 0, 0); B.elR.rotation.set(-0.12, 0, 0);
  B.hipL.rotation.set(0, 0, 0.07); B.hipR.rotation.set(0, 0, -0.07);
  B.anL.rotation.set(0, 0, -0.07); B.anR.rotation.set(0, 0, 0.07);
  B.root.updateMatrixWorld(true);
}

/** Procedural rig: pelvis → spine → chest → neck → head, arms and legs. */
function makeSkeleton(F) {
  const B = {};
  const bone = (name, parent, x, y, z, order = 'XYZ') => {
    const o = new T.Bone();
    o.name = name;
    o.position.set(x, y, z);
    o.rotation.order = order;
    o.userData.rest = o.position.clone();
    parent.add(o);
    B[name] = o;
    return o;
  };
  const root = new T.Object3D();
  B.root = root;
  bone('pelvis', root, 0, 0.98, 0);
  bone('spine', B.pelvis, 0, 0.1, 0);
  bone('chest', B.spine, 0, 0.18, 0);
  bone('neck', B.chest, 0, 0.3, -0.01);
  bone('head', B.neck, 0, 0.1, 0.005);
  [['L', 1], ['R', -1]].forEach(([s, k]) => {
    bone(`sh${s}`, B.chest, k * F.sx, 0.25, -0.005, 'ZYX');
    bone(`el${s}`, B[`sh${s}`], 0, -SEG.upper, 0);
    bone(`hd${s}`, B[`el${s}`], 0, -SEG.fore, 0);
    bone(`hip${s}`, B.pelvis, k * F.hx, -0.04, 0, 'ZYX');
    bone(`kn${s}`, B[`hip${s}`], 0, -SEG.thigh, 0);
    bone(`an${s}`, B[`kn${s}`], 0, -SEG.shin, 0);
  });
  return B;
}

/* ---------- sculpt ---------- */

/**
 * Anatomy as sculpting primitives per bone (bone-local metres, +Z = front, limbs hang along −Y).
 * Base forms blend with a soft radius; muscles with a tight one so grooves show between them.
 */
function sculpt(F, look, BW) {
  const S = [];
  const KB = 0.055, KM = 0.011, KT = 0.012; // wide blends where body parts join: no creases
  // an everyday physique: muscles melt into each other more softly than on a bodybuilder
  const SOFT = 2.4;
  const E = (bone, group, c, r, rot, k = KM, op, fd) => S.push(primE(c, r, rot, group, group === 'base' || group === 'face' || op ? k : k * SOFT, op, BW[bone], BONES.indexOf(bone), fd));
  const RC = (bone, group, p, q, r1, r2, k = KB, op) => S.push(primRC(p, q, r1, r2, group, k, op, BW[bone], BONES.indexOf(bone)));
  const mx = ([x, y, z]) => [-x, y, z];
  const mr = r => (r ? [r[0], -r[1], -r[2]] : r);
  /** Mirrored pair on a centre bone. */
  const symE = (bone, group, c, r, rot, k, op, fd) => { E(bone, group, c, r, rot, k, op, fd); E(bone, group, mx(c), r, mr(rot), k, op, fd && mx(fd)); };
  const symRC = (bone, group, p, q, r1, r2, k) => { RC(bone, group, p, q, r1, r2, k); RC(bone, group, mx(p), mx(q), r1, r2, k); };
  /** Same primitive on both limbs; x measured outward. */
  const lrE = (bone, group, c, r, rot, k, op, fd) => { E(`${bone}L`, group, c, r, rot, k, op, fd); E(`${bone}R`, group, mx(c), r, mr(rot), k, op, fd && mx(fd)); };
  const lrRC = (bone, group, p, q, r1, r2, k) => { RC(`${bone}L`, group, p, q, r1, r2, k); RC(`${bone}R`, group, mx(p), mx(q), r1, r2, k); };
  const L = F.limb, W = F.torsoW, Wa = F.waist, Hp = F.hipW, h = F.head;

  // ---- pelvis & glutes
  E('pelvis', 'base', [0, -0.005, -0.005], [0.148 * Hp, 0.112, 0.098], null, KB);
  E('pelvis', 'base', [0, 0.085, -0.004], [0.134 * Wa, 0.095, 0.09], null, 0.04);
  symE('pelvis', 'base', [0.088 * Hp, -0.055, 0.005], [0.074, 0.07, 0.074], null, KB);
  symE('pelvis', 'glutes', [0.064 * Hp, -0.062, -0.045], [0.08 * Hp, 0.095, 0.072], [0, 0, 0.12], 0.024);
  E('pelvis', 'abs', [0, 0.06, 0.062], [0.07 * Wa, 0.09, 0.034], null, 0.02);

  // ---- waist: rectus abdominis, obliques, erectors
  E('spine', 'base', [0, 0.09, -0.006], [0.132 * Wa, 0.175, 0.088], null, 0.04);
  if (F.f) E('spine', 'abs', [0, 0.1, 0.058], [0.058, 0.13, 0.03], null, 0.03);
  else [0.035, 0.11, 0.18].forEach((y, i) => symE('spine', 'abs', [0.033, y, 0.063 - i * 0.004], [0.032, 0.037, 0.02], [0, 0.12, 0], 0.016));
  symE('spine', 'obliques', [0.09 * Wa, 0.045, 0.012], [0.038, 0.1, 0.06], [0, 0.3, -0.12], 0.03, undefined, [-0.5, -0.8, 0.3]);
  symE('spine', 'lats', [0.04, 0.07, -0.066], [0.033, 0.13, 0.03], null, 0.012);

  // ---- thorax: ribcage, pectorals, serratus, lats, traps
  E('chest', 'base', [0, 0.14, -0.008], [0.146 * W, 0.155, 0.098], null, 0.04);
  E('chest', 'base', [0, 0.025, -0.006], [0.13 * W, 0.085, 0.09], null, 0.05);       // lower ribcage taper
  if (F.f) {
    symE('chest', 'chest', [0.064, 0.125, 0.06], [0.06, 0.056, 0.048], [0.15, 0.3, 0], 0.022);
    symE('chest', 'chest', [0.07, 0.175, 0.058], [0.072, 0.045, 0.036], [0.1, 0.3, -0.25], KM);
  } else {
    symE('chest', 'chest', [0.066, 0.166, 0.05], [0.088 * W, 0.07, 0.04], [0.08, 0.32, -0.16], 0.022);
    symE('chest', 'chest', [0.105 * W, 0.205, 0.04], [0.05, 0.035, 0.03], [0, 0.4, -0.5], 0.016);
  }
  [0, 1, 2, 3].forEach(i => symE('chest', 'obliques', [0.118 * W, 0.01 + i * 0.03, 0.032 - i * 0.006], [0.022, 0.011, 0.018], [0, 0.6, -0.45], 0.016, undefined, [-0.45, -0.35, 0.8]));
  symE('chest', 'lats', [0.112 * W, 0.085, -0.028], [0.064 * W, 0.15, 0.055], [0.05, 0.22, -0.3], 0.018);
  E('chest', 'lats', [0, 0.14, -0.078], [0.098 * W, 0.1, 0.03], null, 0.014);
  symE('chest', 'traps', [0.075, 0.262, -0.02], [0.09 * W, 0.045, 0.06], [0, 0, 0.36], 0.03);
  E('chest', 'traps', [0, 0.2, -0.078], [0.08 * W, 0.12, 0.034], null, 0.014);

  // ---- neck
  RC('neck', 'base', [0, -0.04, -0.004], [0, 0.125, 0.012], 0.052, 0.044, KB);
  symRC('neck', 'traps', [0.045, -0.02, 0.035], [0.012, 0.09, 0.038], 0.014, 0.012, 0.014);      // sternocleidomastoid

  // ---- head
  E('head', 'base', [0, 0.058, -0.01], [0.087 * h, 0.106 * h, 0.101 * h], null, KB);           // cranium
  E('head', 'base', [0, 0.0, 0.026], [0.072 * h, 0.085 * h, 0.078 * h], null, 0.04);             // face (smooth)
  E('head', 'base', [0, -0.045, 0.035], [(F.f ? 0.05 : 0.056) * h, 0.04, 0.058], null, 0.035);   // jaw (soft)

  // hair & facial hair (part of the head surface)
  const hair = look.hair === 'curls' ? 'crop' : look.hair === 'bun' ? 'tied' : look.hair;
  if (hair === 'crop') {
    E('head', 'hair', [0, 0.074, -0.018], [0.093 * h, 0.1 * h, 0.106 * h], null, 0.01);
  } else if (hair === 'buzz') {
    E('head', 'hair', [0, 0.066, -0.014], [0.0895 * h, 0.104 * h, 0.103 * h], null, 0.006);
  } else if (hair === 'tied') {
    E('head', 'hair', [0, 0.08, -0.014], [0.091 * h, 0.092 * h, 0.105 * h], null, 0.008);
    E('head', 'hair', [0, 0.11, -0.118], [0.044, 0.042, 0.044], null, 0.012);
  } else if (hair === 'long') {
    E('head', 'hair', [0, 0.078, -0.016], [0.093 * h, 0.096 * h, 0.107 * h], null, 0.008);
    E('head', 'hair', [0, -0.03, -0.07], [0.094 * h, 0.15, 0.05], [0.12, 0, 0], 0.016);
  }
  if (!F.f && look.beard === 'stubble') E('head', 'hair', [0, -0.042, 0.032], [0.07, 0.046, 0.07], null, 0.006);
  if (!F.f && look.beard === 'full') E('head', 'hair', [0, -0.055, 0.04], [0.074, 0.06, 0.074], null, 0.012);

  // ---- arms
  // long, tapering base forms carry the silhouette; muscles are shallow and elongated
  lrRC('sh', 'base', [0, 0.01, 0], [0, -0.29, -0.008], 0.043 * L, 0.035 * L, KB);
  lrE('sh', 'delts', [0.01, -0.02, 0], [0.05 * F.delt, 0.07 * F.delt, 0.05 * F.delt], null, 0.024);           // deltoid
  lrE('sh', 'delts', [0.024, -0.05, 0], [0.032 * F.delt, 0.075 * F.delt, 0.042 * F.delt], null, 0.022);       // lateral head
  lrE('sh', 'biceps', [0, -0.155, 0.017], [0.03 * L, 0.105, 0.03 * L], null, 0.02);
  lrE('sh', 'triceps', [0.003, -0.13, -0.019], [0.034 * L, 0.12, 0.03 * L], null, 0.02);
  lrE('sh', 'base', [0, -0.29, -0.01], [0.034 * L, 0.035, 0.034 * L], null, 0.03);                // elbow
  lrRC('el', 'base', [0, 0, 0], [0, -0.25, 0], 0.036 * L, 0.02 * L, KB);
  lrE('el', 'forearms', [0.008, -0.07, 0.006], [0.036 * L, 0.1, 0.031 * L], null, 0.025);
  lrE('el', 'base', [0, -0.245, 0], [0.022 * L, 0.02, 0.017 * L], null, 0.015);                    // wrist
  // hand: palm faces the body (−x), fingers spread along z, relaxed curl toward the palm
  const hs = F.f ? 0.92 : 1;
  lrE('hd', 'base', [0, -0.05, 0], [0.017 * hs, 0.05 * hs, 0.036 * hs], null, 0.01);                       // palm
  lrE('hd', 'base', [-0.003, -0.115 * hs, 0.004], [0.015 * hs, 0.05 * hs, 0.034 * hs], [0, 0, 0.12], 0.012);  // fingers (as one)
  lrRC('hd', 'base', [-0.006, -0.022, 0.03], [-0.014, -0.058, 0.047], 0.011 * hs, 0.0095 * hs, 0.008); // thumb
  lrRC('hd', 'base', [-0.014, -0.058, 0.047], [-0.024, -0.083, 0.05], 0.0095 * hs, 0.0078 * hs, 0.005);

  // ---- legs
  lrRC('hip', 'base', [0, 0.02, 0], [0, -0.44, 0.01], 0.085 * L, 0.05 * L, KB);
  lrE('hip', 'quads', [0.01, -0.2, 0.028], [0.058 * L, 0.2, 0.05 * L], null, 0.025);           // quadriceps
  lrE('hip', 'quads', [-0.03, -0.34, 0.028], [0.038 * L, 0.07, 0.036 * L], null, 0.02);        // vastus medialis
  lrE('hip', 'quads', [-0.04, -0.12, 0], [0.04 * L, 0.13, 0.05 * L], [0, 0, -0.1], 0.025);     // adductors
  lrE('hip', 'hams', [0, -0.2, -0.033], [0.055 * L, 0.19, 0.045 * L], null, 0.025);
  lrE('hip', 'base', [0, -0.44, 0.012], [0.05 * L, 0.05, 0.05 * L], null, 0.03);               // knee
  lrRC('kn', 'base', [0, 0, 0.005], [0, -0.42, 0], 0.05 * L, 0.028 * L, KB);
  lrE('kn', 'calves', [0, -0.13, -0.022], [0.045 * L, 0.12, 0.043 * L], null, 0.025);
  lrE('kn', 'calves', [-0.012, -0.14, -0.022], [0.035 * L, 0.1, 0.038 * L], null, 0.02);
  // sneakers
  lrE('an', 'shoe', [0, -0.028, 0.04], [0.05, 0.045, 0.118], null, 0.012);                        // upper
  lrE('an', 'sole', [0, -0.061, 0.04], [0.054, 0.012, 0.128], null, 0.008);                     // sole
  lrRC('kn', 'tendon', [0, -0.01, 0.034], [0, -0.075, 0.03], 0.013, 0.011, KT);                  // patellar tendon
  lrRC('kn', 'tendon', [0, -0.3, -0.03], [0, -0.42, -0.026], 0.012, 0.014, 0.016);               // achilles

  // ---- everyday anatomy details
  symE('chest', 'base', [0.07, 0.15, -0.084], [0.05, 0.07, 0.02], [0, 0, 0.15], 0.02);           // shoulder blades

  // ---- garment details (only where the garment is worn)
  const pants = look.bottoms !== 'shorts', tee = F.f || look.top !== 'none';
  if (pants) {
    lrE('hip', 'stripe', [0.074, -0.2, 0], [0.006, 0.26, 0.04], null, 0.01, 'paint');           // side stripes
    lrE('kn', 'stripe', [0.05, -0.18, 0], [0.006, 0.26, 0.04], null, 0.01, 'paint');
  } else {
    lrE('hip', 'stripe', [0.074, -0.1, 0], [0.006, 0.16, 0.04], null, 0.01, 'paint');
  }
  if (tee) {
    E('chest', 'logo', [0.075, 0.205, 0.094], [0.013, 0.013, 0.04], null, 0.01, 'paint');        // chest logo
  }
  return S;
}

/* ---------- engine setup ---------- */

function makeEngine() {
  const mobile = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
  const canvas = document.createElement('canvas');
  canvas.className = 'holo3d';
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.NeutralToneMapping; // keeps saturated skin and outfit colours true (ACES washes them out)
  renderer.toneMappingExposure = 0.95;
  renderer.shadowMap.enabled = true;
  // phones: plain PCF (one lookup pattern instead of the soft kernel), refreshed every other frame
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;

  const scene = new T.Scene();
  scene.environment = studioEnvironment(renderer);
  scene.environmentIntensity = 0.46;
  const camera = new T.PerspectiveCamera(26, 1, 0.1, 30);

  // ---- 3-point studio rig (fixed to the camera's world, so the model turns through the light)
  const key = new T.DirectionalLight(0xfff1e2, 2.7);          // soft overhead key
  key.position.set(-1.7, 3.6, 2.7);
  key.castShadow = true;
  key.shadow.mapSize.set(mobile ? 1024 : 2048, mobile ? 1024 : 2048);
  Object.assign(key.shadow.camera, { left: -1.4, right: 1.4, top: 1.4, bottom: -1.4, near: 1, far: 9 });
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.02;
  key.shadow.radius = 4;
  key.target.position.set(0, 0.9, 0);
  const fill = new T.DirectionalLight(0xffd9bd, 0.38);         // soft neutral-warm fill
  fill.position.set(3.2, 1.2, 1.9);
  const rim = new T.DirectionalLight(0xffc08a, 1.1);           // faint warm edge rim (strong orange read as cracks at the shoulders)
  rim.position.set(-1.3, 2.1, -3.6);
  const rim2 = new T.DirectionalLight(0xff9a55, 2.9);         // soft neutral back light
  rim2.position.set(2.1, 1.7, -3.0);
  scene.add(key, key.target, fill, rim, rim2);

  const shared = {
    uTime: { value: 0 },
    uSkin: { value: new T.Color(HOLO_COLORS.medium.c) },
    uSkinHi: { value: new T.Color(HOLO_COLORS.medium.hi) },
    uSkinFx: { value: 0 },
    uFabric: { value: new T.Color('#1C1E23') },
    uTrim: { value: new T.Color('#3A3E47') },
    uShirt: { value: new T.Color('#4A505E') },
    uHair: { value: new T.Color('#2A1C14') },
    uShoe: { value: new T.Color('#D8DBE1') },
    uSoleC: { value: new T.Color('#F3F2EE') },
    uStripe: { value: new T.Color('#8E95A3') },
    uLogo: { value: new T.Color('#FFD23F') },
    uHi: { value: new T.Color(HI_COLORS.ember.c) },
    uFiber: { value: 1 },
    uAOAmt: { value: 0.8 },
    uDefDepth: { value: 0 },
    uBoneHead: { value: -1 }, uBoneJaw: { value: -1 }, uBoneNeck: { value: -1 },
    uHeadC: { value: new T.Vector3() }, uEyeL: { value: new T.Vector3() }, uHairP: { value: new T.Vector4() },
    tMuscle: { value: muscleTextureSet(1024) },
    uTendon: { value: new T.Color('#EDE8DE') },
    tWeave: { value: weaveTexture() },
  };

  const stage = new T.Group();
  scene.add(stage);
  const fx = new T.Group();
  scene.add(fx);

  // ---- carbon platform with an accent edge and grounded shadow
  const carbon = carbonTexture();
  carbon.colorSpace = T.SRGBColorSpace;
  carbon.repeat.set(5, 5);
  const pad = new T.Group();
  // no visible platform: an invisible floor that only catches the athlete's soft shadow
  const disc = new T.Mesh(new T.CircleGeometry(1.2, 48), new T.ShadowMaterial({ opacity: 0.32 }));
  disc.rotation.x = -PI / 2;
  disc.position.y = 0;
  disc.receiveShadow = true;
  const edge = new T.Mesh(new T.TorusGeometry(0.745, 0.0035, 8, 160), new T.MeshBasicMaterial({ color: shared.uHi.value, toneMapped: false }));
  edge.rotation.x = PI / 2;
  edge.position.y = 0.001;
  edge.visible = false;
  pad.add(disc, edge);
  fx.add(pad);

  // ---- one physical material for skin + garments; muscles are told apart per vertex
  const body = { uTier: { value: new T.Vector4() }, uActive: { value: new Array(20).fill(0) } };
  const U = { ...shared, ...body };
  const bodyMat = makeBodyMaterial({ ...U, uUnit: { value: 1 } });
  const depthMat = makeDepthMaterial(U);

  // pull-up bar (shown only for vertical pulls)
  const bar = new T.Mesh(new T.CylinderGeometry(0.014, 0.014, 1.15, 16), new T.MeshPhysicalMaterial({ color: 0x9aa1ad, metalness: 1, roughness: 0.25 }));
  bar.rotation.z = PI / 2;
  bar.castShadow = true;
  bar.visible = false;
  stage.add(bar);

  const groups = {};
  GROUPS.forEach(g => { groups[g] = { active: 0, flash: 0 }; });
  const cell = mobile ? 0.008 : 0.0068;

  const e = {
    renderer, scene, camera, canvas, shared, body, U, bodyMat, depthMat, cell, tier: [0, 0, 0, 0], tierT: [0, 0, 0, 0], defT: 0.3,
    stage, fx, pad, edge, bar, groups, key,
    B: null, F: null, meshes: [], lookKey: '', anchors: {},
    J: null, yaw: 0.35, yawVel: 0, dragging: false, lastDrag: 0, camDist: 6, camY: 0.95, padScale: 1, zoom: 1, detail: 1,
    visible: true, w: 0, h: 0, dpr: Math.min(window.devicePixelRatio || 1, mobile ? 2.5 : 2), slow: 0, frames: 0, mobile, lastDraw: 0, qTier: 0,
    clock: performance.now(), raf: 0, cycleRegion: 0, layerRects: null, layerAt: 0,
  };

  e.dprMax = e.dpr; e.dprMin = Math.min(1.5, e.dpr); e.shadowMax = mobile ? 1024 : 2048;
  // Resize / visibility
  e.ro = new ResizeObserver(() => { resize(); e.layerRects = null; });
  e.io = new IntersectionObserver(entries => { e.visible = entries.some(x => x.isIntersecting); if (e.visible) loop(); });

  // Drag-to-rotate (horizontal drags only; vertical scrolling still works)
  let px = 0, py = 0, lastT = 0, decided = false;
  const touches = new Map();
  let pinch = null;
  /** Zoom towards the point under the cursor (or between two fingers): that point stays put on screen. */
  const zoomAt = (cx0, cy0, z1) => {
    const r = canvas.getBoundingClientRect(), z0 = e.zoom;
    if (!r.width || z1 === z0) return;
    const nx = ((cx0 - r.left) / r.width) * 2 - 1, ny = 1 - ((cy0 - r.top) / r.height) * 2;
    const tanH = Math.tan((e.camera.fov * PI) / 360), halfH = e.camDist * tanH, halfW = halfH * e.camera.aspect;
    e.panX = (e.panX || 0) + nx * halfW * (1 - z1 / z0);
    e.panY = (e.panY || 0) + ny * halfH * (1 - z1 / z0);
    e.zoom = z1; syncTouch();
  };
  // zoomed in: one finger moves the view, so the page must not scroll under it
  const syncTouch = () => { canvas.style.touchAction = e.zoom < 0.97 ? 'none' : ''; };
  let panMode = false, lastTap = null;
  const panBy = dy => {
    const r = canvas.getBoundingClientRect(); if (!r.height) return;
    const halfH = e.camDist * Math.tan((e.camera.fov * PI) / 360);
    e.panY = (e.panY || 0) + dy * (2 * halfH / r.height);
  };
  const spread = () => { const [a, b] = [...touches.values()]; return Math.hypot(a.x - b.x, a.y - b.y) || 1; };
  canvas.addEventListener('pointerdown', ev => {
    wake(2500);
    if (!state.interactive) return;
    touches.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (touches.size === 2) { pinch = { d: spread(), z: e.zoom }; e.dragging = false; return; }
    e.dragging = true; decided = false; panMode = false; px = ev.clientX; py = ev.clientY; lastT = performance.now(); e.yawVel = 0;
    e.tap = { x: ev.clientX, y: ev.clientY, t: performance.now(), id: ev.pointerId };
  });
  // Pinch (touch) or wheel / trackpad (desktop) to zoom
  canvas.addEventListener('wheel', ev => {
    if (!state.interactive) return;
    ev.preventDefault();
    zoomAt(ev.clientX, ev.clientY, clamp(e.zoom * Math.exp(ev.deltaY * 0.0012), ZOOM_MIN, 1.5));
    e.lastDrag = performance.now();
  }, { passive: false });
  e.off = new AbortController();
  window.addEventListener('pointermove', ev => {
    if (touches.has(ev.pointerId)) touches.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (pinch && touches.size === 2) {
      const [a, b] = [...touches.values()];
      zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, clamp(pinch.z * pinch.d / spread(), ZOOM_MIN, 1.5));
      e.lastDrag = performance.now(); return;
    }
    if (!e.dragging) return;
    const dx = ev.clientX - px, dy = ev.clientY - py;
    if (!decided) {
      if (Math.abs(dx) + Math.abs(dy) < 6) return;
      decided = true;
      if (Math.abs(dy) > Math.abs(dx)) {
        if (e.zoom >= 0.97) { e.dragging = false; return; }   // full view: let the page scroll
        panMode = true;                                       // zoomed in: up / down moves the view
      }
      try { canvas.setPointerCapture(ev.pointerId); } catch { /* ignore */ }
    }
    if (panMode) { panBy(ev.clientY - py); px = ev.clientX; py = ev.clientY; e.lastDrag = performance.now(); return; }
    const now = performance.now(), dt = Math.max(1, now - lastT);
    const d = dx * 0.011;
    e.yaw += d;
    e.yawVel = (d / dt) * 1000;
    px = ev.clientX; py = ev.clientY; lastT = now; e.lastDrag = now;
  }, { signal: e.off.signal });
  const end = ev => {
    const tp = e.tap; e.tap = null;
    // a quick, still tap on the body selects the muscle under the finger
    if (tp && ev.type === 'pointerup' && tp.id === ev.pointerId && touches.size === 1 && !pinch
      && performance.now() - tp.t < 450 && Math.hypot(ev.clientX - tp.x, ev.clientY - tp.y) < 9) {
      const now = performance.now();
      if (lastTap && now - lastTap.t < 320 && Math.hypot(ev.clientX - lastTap.x, ev.clientY - lastTap.y) < 40) {
        // double-tap: zoom in on that spot, or back out to the whole body
        if (e.zoom > 0.6) zoomAt(ev.clientX, ev.clientY, 0.42); else { e.zoom = 1; e.panX = 0; e.panY = 0; syncTouch(); }
        e.lastDrag = now; lastTap = null;
      } else {
        lastTap = { t: now, x: ev.clientX, y: ev.clientY };
        if (athlete.onPick) athlete.onPick(pickMuscle(ev.clientX, ev.clientY));
      }
    }
    touches.delete(ev.pointerId); if (touches.size < 2) pinch = null; e.dragging = false;
  };
  window.addEventListener('pointerup', end, { signal: e.off.signal });
  window.addEventListener('pointercancel', end, { signal: e.off.signal });
  // two fingers on the character always zoom it, never scroll or zoom the page
  canvas.addEventListener('touchstart', ev => { if (state.interactive && ev.touches.length > 1) ev.preventDefault(); }, { passive: false });
  canvas.addEventListener('touchmove', ev => { if (state.interactive && (ev.touches.length > 1 || panMode)) ev.preventDefault(); }, { passive: false });
  canvas.addEventListener('dblclick', ev => ev.preventDefault());

  canvas.addEventListener('webglcontextlost', ev => {
    ev.preventDefault();
    if (E === e) lose3D('the phone took the graphics memory back');
  });
  return e;
}

const meshCache = new Map();
const SCULPT_VERSION = 22; // bump when the anatomy changes, to invalidate cached meshes

/** Tiny IndexedDB store so the sculpted body is built once per look, then loads instantly. */
const idb = {
  db: null,
  open() {
    if (this.db) return this.db;
    this.db = new Promise(res => {
      try {
        const r = indexedDB.open('agon-athlete', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('mesh');
        r.onsuccess = () => res(r.result);
        r.onerror = () => res(null);
      } catch { res(null); }
    });
    return this.db;
  },
  async get(key) {
    const db = await this.open();
    if (!db) return null;
    return new Promise(res => {
      try {
        const q = db.transaction('mesh').objectStore('mesh').get(key);
        q.onsuccess = () => res(q.result || null);
        q.onerror = () => res(null);
      } catch { res(null); }
    });
  },
  async put(key, val) {
    const db = await this.open();
    if (!db) return;
    try { db.transaction('mesh', 'readwrite').objectStore('mesh').put(val, key); } catch { /* storage full: rebuild next time */ }
  },
};

/**
 * (Re)build the athlete for the current look.
 * - With ./athlete.glb: the artist's mesh, driven by the procedural rig through retargeting.
 * - Without it: one seamless sculpted surface, skinned to the rig (no joints or seams).
 */
/* Draw-on-demand: the showcase athlete (home, studio) is only drawn while something changes —
   a drag, a new look or level, a resize. When it is still, the last frame stays on screen and
   the phone does no 3D work at all. */
function wake(ms = 1800) { if (E) E.wakeUntil = Math.max(E.wakeUntil || 0, performance.now() + ms); }

async function buildBody() {
  const look = state.look;
  const key = `${look.frame}|${look.hair}|${look.beard}|${look.bottoms}|${look.top}|${Object.values(accessoryLook(look)).join(',')}`;
  if (E.lookKey === key && E.B) return;
  E.lookKey = key;
  const mine = E, glb = await modelFor(look);
  if (E !== mine || E.lookKey !== key) return;
  if (!glb) { E.lookKey = ''; if (!E.B) showStill(); retry3D(); bootReady(); return; }      // the model didn't arrive: keep what's on screen and try again
  if (glb !== E.glb) {
    if (E.glb) E.stage.remove(E.glb.model);
    if (glb) glb.added = false;
    E.glb = glb;
  }
  const F = frame(look);
  const B = makeSkeleton(F);
  bindPose(B);
  const t0 = performance.now();
  let mesh = null;
  if (glb) {
    glbCloth(glb, look);
    glbHair(glb, look);
  } else {
    const BW = {};
    BONES.forEach(b => { BW[b] = B[b].matrixWorld.clone(); });
    const dbKey = `v${SCULPT_VERSION}|${E.cell}|${key}`;
    let raw = meshCache.get(key) || await idb.get(dbKey);
    if (!raw) {
      raw = await meshBody(sculpt(F, look, BW), E.cell, clothRules(F, look));
      idb.put(dbKey, raw);
    }
    meshCache.set(key, raw);
    if (E.lookKey !== key) return; // a newer look was requested meanwhile
    mesh = new T.SkinnedMesh(toGeometry({ ...raw }), E.bodyMat);
    mesh.customDepthMaterial = E.depthMat;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    B.root.add(mesh);
    B.root.updateMatrixWorld(true);
    mesh.bind(new T.Skeleton(BONES.map(b => B[b])), mesh.matrixWorld);
  }
  E.buildMs = Math.round(performance.now() - t0);
  if (E.B) {
    E.stage.remove(E.B.root);
    E.meshes.forEach(m => m.geometry.dispose());
  }
  BONES.forEach(b => B[b].rotation.set(0, 0, 0));
  E.F = F;
  E.B = B;
  B.root.scale.setScalar(glb ? 1 : F.height);
  E.meshes = mesh ? [mesh] : [];
  const anchor = (name, bone, x, y, z) => {
    const o = new T.Object3D();
    o.position.set(x, y, z);
    B[bone].add(o);
    E.anchors[name] = o;
  };
  anchor('push', 'chest', -0.08, 0.17, 0.11);
  anchor('pull', 'chest', -0.165, 0.05, -0.02);
  anchor('core', 'spine', 0.03, 0.05, 0.1);
  anchor('lower', 'hipL', 0.03, -0.2, 0.07);
  E.J = null; // snap to the new skeleton's pose
  E.stage.add(B.root);
  if (glb && !glb.added) { E.stage.add(glb.model); glb.added = true; }
  E.layerRects = null;
  applyStats();
  wake(2500);
  requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(bootReady, 60))); // after its first drawn frame
}

/* =========================================================
   athlete.glb — rigged character support
   ========================================================= */

const GLB_URL = './athlete.glb';
/** Bundled, rigged human models built from the CC0 MakeHuman base mesh. */
const MODEL_URL = { m: new URL('./models/athlete-male.glb', import.meta.url).href, f: new URL('./models/athlete-female.glb', import.meta.url).href };
let glbCache = {};

/** The model for this look: the user's own ./athlete.glb if present, else the bundled one for the frame. */
async function modelFor(look) {
  if (!('user' in glbCache)) glbCache.user = await loadGLB(GLB_URL);
  if (glbCache.user) return glbCache.user;
  const k = look.frame === 'f' ? 'f' : 'm';
  if (!glbCache[k]) {                                                          // share one download; a failed one is never remembered
    const cache = glbCache, job = cache[k] = loadGLB(MODEL_URL[k]);
    const m = await job;
    if (cache[k] === job) { if (m) cache[k] = m; else delete cache[k]; }
    return m;
  }
  return glbCache[k];
}

/** Read a response fully, reporting bytes as they arrive (drives the loading screen). */
async function readAll(res, onBytes) {
  if (!onBytes || !res.body || !res.body.getReader) { const b = await res.arrayBuffer(); if (onBytes) onBytes(b.byteLength); return b; }
  const reader = res.body.getReader(), parts = [];
  let n = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); n += value.length; onBytes(n); }
  const out = new Uint8Array(n);
  let at = 0; for (const p of parts) { out.set(p, at); at += p.length; }
  return out.buffer;
}
/** The athlete is on screen (or never will be): let the loading screen finish. */
const bootReady = () => window.__boot && window.__boot.done('athlete');

document.addEventListener('agon:loaded', () => { wake(2500); loop(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) { wake(1200); loop(); if (retryT) retry3D(150); } });
window.addEventListener('online', () => { if (retryT) retry3D(150); });

/** Load a rigged .glb (Draco-compressed or not); null when absent or unusable. */
async function loadGLB(url) {
  try {
    const res = await fetch(url);
    if (!res.ok || /text\/html/.test(res.headers.get('content-type') || '')) return null;
    const buf = await readAll(res, url !== GLB_URL && window.__boot ? n => window.__boot.model(n) : null);
    if (buf.byteLength < 64 || new Uint32Array(buf, 0, 1)[0] !== 0x46546C67) return null; // 'glTF' magic
    const [{ GLTFLoader }, { DRACOLoader }] = await Promise.all([import('./vendor/GLTFLoader.js'), import('./vendor/DRACOLoader.js')]);
    const loader = new GLTFLoader();
    const draco = new DRACOLoader();
    draco.setDecoderPath(new URL('./vendor/draco/', import.meta.url).href);
    loader.setDRACOLoader(draco);
    const gltf = await loader.parseAsync(buf, './');
    draco.dispose();
    return setupGLB(gltf.scene);
  } catch (err) {
    console.warn('athlete.glb could not be used; showing the built-in athlete.', err);
    return null;
  }
}

/** Which part of the body a bone drives, from common rig naming (Mixamo, Unreal, Blender, Unity). */
function classifyBone(name) {
  const n = name.replace(/^mixamorig\d*[:_]?/i, '').replace(/^(armature|rig|def|bip0?1)[_:. ]/i, '').toLowerCase();
  const side = /left|(^|[^a-z])l$|^l[_. ]|[_. ]l$/.test(n) ? 'L' : /right|(^|[^a-z])r$|^r[_. ]|[_. ]r$/.test(n) ? 'R' : '';
  if (/thumb|index|middle|ring|pinky|finger/.test(n)) return null;
  if (n === 'root') return { seg: 'pelvis' };            // MakeHuman: root bone is the hips
  if (/^pelvis[._ ]?[lr]$/.test(n)) return null;          // MakeHuman hip helpers follow the hips
  if (/toe/.test(n)) return side && { seg: `an${side}`, toe: true };
  if (/forearm|lowerarm|elbow/.test(n)) return side && { seg: `el${side}` };
  if (/upperarm|(^|left|right|[lr][_. ]?)arm([_. ]?[lr])?$/.test(n)) return side && { seg: `sh${side}` };
  if (/hand|wrist/.test(n)) return side && { seg: `hd${side}` };
  if (/upleg|thigh|upperleg/.test(n)) return side && { seg: `hip${side}` };
  if (/foot|ankle/.test(n)) return side && { seg: `an${side}` };
  if (/calf|shin|lowerleg|knee|(^|left|right|[lr][_. ]?)leg([_. ]?[lr])?$/.test(n)) return side && { seg: `kn${side}` };
  if (/breast|pectoral/.test(n)) return { seg: 'chest' };   // chest soft tissue moves with the ribcage
  if (/shoulder|clavicle/.test(n)) return side && { seg: 'chest', clav: true, side };
  if (/hips|pelvis/.test(n)) return { seg: 'pelvis' };
  if (/spine|chest/.test(n)) return { seg: 'spineChain' };
  if (/neck/.test(n)) return { seg: 'neck' };
  if (/head/.test(n) && !/end|top|nub/.test(n)) return { seg: 'head' };
  return null;
}

/** Rest direction of each procedural segment (zero pose). */
const SEG_DIR = { pelvis: [0, 1, 0], spine: [0, 1, 0], chest: [0, 1, 0], neck: [0, 1, 0], head: [0, 1, 0] };
['L', 'R'].forEach(s => {
  ['sh', 'el', 'hd', 'hip', 'kn'].forEach(p => { SEG_DIR[`${p}${s}`] = [0, -1, 0]; });
  SEG_DIR[`an${s}`] = [0, 0, 1];
});

/** Normalise the model, map its skeleton and bake per-vertex muscle / tendon / garment data. */
function setupGLB(scene) {
  const model = new T.Group();
  model.add(scene);
  model.updateMatrixWorld(true);
  const box = new T.Box3().setFromObject(scene, true);
  const size = box.getSize(new T.Vector3());
  if (size.y < 1e-6) return null;
  const s = 1.8 / size.y;
  scene.scale.multiplyScalar(s);
  model.updateMatrixWorld(true);
  box.setFromObject(scene, true);
  const c = box.getCenter(new T.Vector3());
  scene.position.x -= c.x; scene.position.z -= c.z; scene.position.y -= box.min.y;
  model.updateMatrixWorld(true);

  const skinned = [];
  scene.traverse(o => {
    if (o.isSkinnedMesh) skinned.push(o);
    if (o.isMesh) { o.castShadow = true; o.receiveShadow = false; o.frustumCulled = false; } // floor shadow only: no self-shadow artifacts
  });
  if (!skinned.length) { console.warn('athlete.glb has no rigged (skinned) mesh; using the built-in athlete.'); return null; }

  // ---- map bones
  const bones = [];
  scene.traverse(o => { if (o.isBone) { bones.push(o); o.userData.restQ = o.quaternion.clone(); o.userData.restP = o.position.clone(); } });
  const info = new Map();
  const chain = [];
  bones.forEach(b => {
    const c2 = classifyBone(b.name);
    if (!c2) return;
    if (c2.seg === 'spineChain') chain.push(b);
    info.set(b, { ...c2 });
  });
  chain.forEach((b, i) => { info.get(b).seg = i === chain.length - 1 ? 'chest' : 'spine'; });
  const v = new T.Vector3(), w2 = new T.Vector3();
  const map = [];
  const alignOf = new Map();
  bones.forEach(b => {
    const it = info.get(b);
    if (!it) return;
    const qRest = b.getWorldQuaternion(new T.Quaternion());
    let A = new T.Quaternion();
    // torso, neck and head keep the model's own natural curves (S-shaped spine, pelvis tilt): only
    // the limbs are re-aimed, because their rest pose (A-pose) differs from the rig's.
    if (!it.clav && SEG_DIR[it.seg] && /^(sh|el|hd|hip|kn|an)[LR]$/.test(it.seg)) {
      // aim along the whole limb segment: from this bone to the next joint (first descendant in another segment)
      const kids = b.children.filter(k => k.isBone);
      let pick = null;
      const queue = [...kids];
      while (queue.length && !pick) {
        const k = queue.shift(), ik = info.get(k);
        if (ik && !ik.clav && ik.seg !== it.seg && !ik.toe) pick = k;
        else queue.push(...k.children.filter(c => c.isBone && !/finger|thumb|toe/i.test(c.name)));
      }
      if (!pick) pick = kids.find(k => info.get(k) && !info.get(k).clav) || kids[0];
      if (pick) {
        b.getWorldPosition(v);
        pick.getWorldPosition(w2);
        const d = w2.sub(v);
        if (d.lengthSq() > 1e-10 && !(it.seg === 'head')) A.setFromUnitVectors(d.normalize(), new T.Vector3(...SEG_DIR[it.seg]));
      } else if (alignOf.has(b.parent)) {
        A = alignOf.get(b.parent).clone(); // end bone (e.g. a hand without fingers): continue the parent's line
      }
    }
    alignOf.set(b, A);
    map.push({ bone: b, seg: it.seg, A, qRest, restPos: b.position.clone(), clav: !!it.clav, side: it.side });
  });
  const hips = map.find(m => m.seg === 'pelvis');
  const armBones = map.filter(m => /^sh[LR]$/.test(m.seg) && m.bone.parent && info.get(m.bone.parent)?.clav);
  if (!map.some(m => m.seg.startsWith('sh')) || !hips) { console.warn('athlete.glb skeleton not recognised; using the built-in athlete.'); return null; }

  // landmarks for garments: neck axis, shoulders and elbows
  const first = seg => map.find(m => m.seg === seg)?.bone.getWorldPosition(new T.Vector3());
  // finger joints (thumb = digit 1): curled procedurally for relaxed hands and grips
  const fingers = bones.filter(b => /finger|thumb|index|middle|ring|pinky/i.test(b.name)).map(b => {
    const n = b.name.toLowerCase(), thumb = /thumb|finger1/.test(n);
    const seg = +(n.match(/-(\d)/)?.[1] || n.match(/(\d)(?!.*\d)/)?.[1] || 1);
    return { bone: b, rest: b.quaternion.clone(), thumb, seg };
  });
  const glb = {
    fingers,
    model, skinned, map, hips, armBones, hipsRestModel: hips.bone.getWorldPosition(new T.Vector3()), mats: [],
    neck: first('neck') || first('head'),
    shoulder: { L: first('shL'), R: first('shR') }, elbow: { L: first('elL'), R: first('elR') },
    hip: { L: first('hipL'), R: first('hipR') }, knee: { L: first('knL'), R: first('knR') },
    wrist: { L: first('hdL'), R: first('hdR') },
  };
  skinned.forEach(mesh => bakeGLBMesh(glb, mesh, info));
  return glb;
}

/** The base mesh has undersized eyeballs deep in the sockets: grow them to meet the lids. Returns vertex → direction from the eye's centre. */
function fullSizeEyes(mesh) {
  const g = mesh.geometry, bones = mesh.skeleton.bones, out = new Map();
  const ids = ['eyel', 'eyer'].map(k => bones.findIndex(b => b.name.toLowerCase().replace(/[^a-z]/g, '') === k));
  if (ids.some(i => i < 0)) return out;
  const C = ids.map(i => new T.Vector3().setFromMatrixPosition(mesh.skeleton.boneInverses[i].clone().invert()));
  const P = floatArray(g.attributes.position).slice(), N = floatArray(g.attributes.normal).slice(), SI = g.attributes.skinIndex, SW = g.attributes.skinWeight;
  for (let i = 0; i < g.attributes.position.count; i++) {
    let b = 0, w = -1;
    for (let k = 0; k < 4; k++) if (SW.getComponent(i, k) > w) { w = SW.getComponent(i, k); b = SI.getComponent(i, k); }
    const e = ids.indexOf(b); if (e < 0) continue;
    const c = C[e], d = new T.Vector3(P[i * 3] - c.x, P[i * 3 + 1] - c.y, P[i * 3 + 2] - c.z), len = d.length();
    if (len > 0.011 || len < 1e-5) continue;                 // already full size
    d.divideScalar(len); out.set(i, d);
    for (let k = 0; k < 3; k++) { P[i * 3 + k] = c.getComponent(k) + d.getComponent(k) * 0.0129; N[i * 3 + k] = d.getComponent(k); }
  }
  // the eyeballs' faces point inwards in the base mesh (you saw the inside of the far wall): turn them outwards
  if (g.index) {
    const ix = g.index.array, a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3(), at = (v, i) => v.set(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]);
    for (let t = 0; t < ix.length; t += 3) {
      const d = out.get(ix[t]); if (!d || !out.has(ix[t + 1]) || !out.has(ix[t + 2])) continue;
      at(a, ix[t]); at(b, ix[t + 1]).sub(a); at(c, ix[t + 2]).sub(a);
      const m = out.get(ix[t + 1]).clone().add(d).add(out.get(ix[t + 2]));
      if (b.cross(c).dot(m) < 0) { const k = ix[t + 1]; ix[t + 1] = ix[t + 2]; ix[t + 2] = k; }
    }
    g.index.needsUpdate = true;
  }
  if (out.size) { g.setAttribute('position', new T.BufferAttribute(P, 3)); g.setAttribute('normal', new T.BufferAttribute(N, 3)); }
  return out;
}

/** Per-vertex muscle group, growth, tendon and garment data for one skinned mesh of the model. */
function bakeGLBMesh(glb, mesh, info) {
  const g = mesh.geometry;
  const eyeDir = fullSizeEyes(mesh);
  const n = g.attributes.position.count;
  const si = g.attributes.skinIndex, sw = g.attributes.skinWeight, nrmA = g.attributes.normal;
  const bones = mesh.skeleton.bones;
  const cat = bones.map(b => {
    const it = info.get(b);
    if (!it) { // fingers / end bones: inherit from the nearest classified ancestor
      let p = b.parent;
      while (p && !info.get(p)) p = p.parent;
      const pi = p && info.get(p);
      return pi ? { ...pi, extra: true } : { seg: 'other' };
    }
    return it;
  });
  const p = new T.Vector3(), nn = new T.Vector3(), nm = new T.Matrix3().getNormalMatrix(mesh.matrixWorld);
  const lbox = new T.Box3(), wbox = new T.Box3();
  const Y = new Float32Array(n), X = new Float32Array(n), Z = new Float32Array(n), NX = new Float32Array(n), NZ = new Float32Array(n);
  const part = new Uint8Array(n), tArm = new Float32Array(n); // 1 torso, 2 legs, 3 arms, 4 neck, 5 head, 6 feet
  const reg = new Float32Array(n * 4), grp = new Float32Array(n * 2), ao = new Float32Array(n).fill(1);
  const joint = {};
  bones.forEach(b => { joint[b.uuid] = b.getWorldPosition(new T.Vector3()); });
  // fibre direction per bone (along the bone, in geometry space)
  const invW = new T.Matrix4().copy(mesh.matrixWorld).invert();
  const boneDir = bones.map(b => {
    const kid = b.children.find(k => k.isBone);
    const d = kid ? kid.getWorldPosition(new T.Vector3()).sub(joint[b.uuid]) : new T.Vector3(0, 1, 0);
    return (d.lengthSq() > 1e-12 ? d : new T.Vector3(0, 1, 0)).transformDirection(invW);
  });
  const fib = new Float32Array(n * 3);
  // anatomical landmarks (world space, +Z faces the viewer): torso muscles are mapped from these, not from bones
  const shL = glb.shoulder.L, shR = glb.shoulder.R, hpL = glb.hip && glb.hip.L, hpR = glb.hip && glb.hip.R;
  const LM = shL && shR && hpL && hpR ? (() => {
    const cx = (shL.x + shR.x) / 2, shY = (shL.y + shR.y) / 2, hipY = (hpL.y + hpR.y) / 2;
    return { cx, shY, hipY, xSh: Math.max(1e-4, Math.abs(shL.x - shR.x) / 2), TL: Math.max(1e-4, shY - hipY) };
  })() : null;
  /** 0 at a's joint, 1 at b's joint: how far a point lies along a whole limb segment (both sides). */
  const along = (pt, A, B) => {
    if (!A || !B || !A.L || !A.R || !B.L || !B.R) return null;
    const side = Math.abs(pt.x - A.L.x) < Math.abs(pt.x - A.R.x) ? 'L' : 'R';
    const a = A[side], d = B[side].clone().sub(a);
    return d.lengthSq() > 1e-10 ? pt.clone().sub(a).dot(d) / d.lengthSq() : null;
  };
  /** Muscle under a torso / hip point, from its height and width relative to the shoulders and hips. */
  const torsoMuscle = (x, y, nz, nx, clav) => {
    const rx = Math.abs(x - LM.cx) / LM.xSh, ry = (y - LM.hipY) / LM.TL;
    const front = nz > 0.3, back = nz < -0.3;
    if (front) {
      if (rx > 0.86 && ry > 0.72) return 'delts';                       // front delt cap
      if (ry > 0.62 + 0.08 * rx && ry < 1.12) return 'chest';            // pecs: clavicle to the lower pec line (lower at the sternum)
      if (clav) return ry > 0.95 ? 'base' : 'chest';
      if (ry >= 0.66) return 'base';                                     // throat / collarbone notch
      if (rx < 0.34 && ry > 0.04) return 'abs';                          // rectus abdominis: lower pec line to just above the pubis
      if (ry > 0.16 && ry < 0.66) return 'obliques';                     // external obliques: ribs to the hip bone
      return 'base';
    }
    if (back) {
      if (rx > 0.88 && ry > 0.72) return 'delts';                        // rear delt cap
      if (ry > 0.9 && rx < 0.9) return 'traps';                          // upper traps: neck to shoulder
      if (ry > 0.42 && rx < 0.1 + 0.78 * (ry - 0.42) / 0.58) return 'traps'; // middle / lower traps diamond
      if (ry > 0.22 && ry <= 0.92 && rx > 0.16) return 'lats';           // lats: armpit down to the lower back
      if (ry <= 0.12 && ry > -0.45) return 'glutes';
      return 'base';                                                     // spinal erectors / lower back
    }
    // sides
    if (rx > 0.74 && ry > 0.72) return 'delts';                          // side delt: the outside of the shoulder cap
    if (ry > 0.52 && ry < 0.92) return 'lats';                          // under the armpit: lats / serratus
    if (ry > 0.14 && ry <= 0.52) return 'obliques';
    if (ry <= 0.14 && ry > -0.4) return 'glutes';                        // glute medius on the side of the hip
    return 'base';
  };
  for (let i = 0; i < n; i++) {
    p.fromBufferAttribute(g.attributes.position, i);
    lbox.expandByPoint(p);
    mesh.getVertexPosition(i, p);
    mesh.localToWorld(p);
    wbox.expandByPoint(p);
    Y[i] = p.y; X[i] = p.x; Z[i] = p.z;
    nn.fromBufferAttribute(nrmA, i).applyMatrix3(nm).normalize();
    // dominant and second bone
    let b1 = 0, w1 = -1, b2 = 0, wv2 = -1;
    for (let k = 0; k < 4; k++) {
      const bi = si.getComponent(i, k), wv = sw.getComponent(i, k);
      if (wv > w1) { b2 = b1; wv2 = w1; b1 = bi; w1 = wv; } else if (wv > wv2) { b2 = bi; wv2 = wv; }
    }
    const c1 = cat[b1] || { seg: 'other' }, c2 = cat[b2] || { seg: 'other' };
    const seg = c1.seg.replace(/[LR]$/, '');
    const front = nn.z > 0.25, back = nn.z < -0.2, side = !front && !back;
    let group = 'base', gw = Math.max(0.3, w1);
    if (c1.clav) group = back ? 'traps' : (Math.abs(p.x) > 0.15 ? 'delts' : 'chest');
    else if (seg === 'chest') group = front ? 'chest' : 'lats';
    else if (seg === 'spine') group = front ? 'abs' : side ? 'obliques' : 'lats';
    else if (seg === 'pelvis') group = back || side ? 'glutes' : 'abs';
    else if (seg === 'neck') group = back ? 'traps' : 'base';
    else if (seg === 'sh') {
      const bj = joint[bones[b1].uuid], kid = bones[b1].children.find(k => k.isBone);
      let t = 0.5;
      if (kid) { const kj = joint[kid.uuid], d = kj.clone().sub(bj); t = p.clone().sub(bj).dot(d) / d.lengthSq(); }
      group = t < 0.3 ? 'delts' : front ? 'biceps' : 'triceps';
    } else if (seg === 'el') group = 'forearms';
    else if (seg === 'hip') group = back ? 'hams' : 'quads';
    else if (seg === 'kn') group = 'calves';
    if (LM) {
      if (c1.clav || seg === 'chest' || seg === 'spine' || seg === 'pelvis') group = torsoMuscle(p.x, p.y, nn.z, nn.x, c1.clav);
      else if (seg === 'neck') group = nn.z < -0.3 && p.y < LM.shY + 0.16 * LM.TL ? 'traps' : 'base';
      else if (seg === 'hip') {
        const ry = (p.y - LM.hipY) / LM.TL;
        group = nn.z < -0.15 && ry > -0.24 ? 'glutes' : nn.z < -0.15 ? 'hams' : 'quads'; // glutes above the gluteal fold
      } else if (seg === 'kn') group = nn.z > 0.2 ? 'base' : 'calves';   // shins are not calves
      // arms: measured along the whole upper arm / forearm (the rig splits each into two bones)
      if (seg === 'sh' && !c1.clav) {
        const t = along(p, glb.shoulder, glb.elbow);
        if (t != null) group = t < 0.32 ? 'delts' : nn.z > 0 ? 'biceps' : 'triceps';
      }
      if (seg === 'el') {
        const t = along(p, glb.elbow, glb.wrist);
        group = t != null && t > 0.97 ? 'tendon' : 'forearms';            // wrist and beyond is the hand
      }
      if (c1.extra && (seg === 'el' || seg === 'hd')) group = 'tendon';   // hands and fingers are not forearm muscle
    }
    // tendon insertions: blended zones at elbow, wrist, knee, ankle; pale hands and feet
    const s2 = c2.seg.replace(/[LR]$/, '');
    const pair = (seg === 'el' && s2 === 'sh') || (seg === 'sh' && s2 === 'el') || (seg === 'kn' && s2 === 'hip') || (seg === 'hip' && s2 === 'kn')
      || (seg === 'hd' && s2 === 'el') || (seg === 'el' && s2 === 'hd') || (seg === 'an' && s2 === 'kn') || (seg === 'kn' && s2 === 'an');
    if (pair && wv2 > 0.44 && !(seg === 'el' || s2 === 'el') && !(seg === 'kn' || s2 === 'kn')) { group = 'tendon'; gw = Math.min(0.85, (wv2 - 0.44) * 4); }
    if (seg === 'hd' || seg === 'an' || c1.toe) { group = 'tendon'; gw = 0.3; }
    if (seg === 'kn' && back && Y[i] < 0.2) { group = 'tendon'; gw = 0.7; } // achilles
    grp[i * 2] = GROUP_ID[group];
    grp[i * 2 + 1] = gw;
    const bd2 = boneDir[b1] || boneDir[0];
    fib[i * 3] = bd2.x; fib[i * 3 + 1] = bd2.y; fib[i * 3 + 2] = bd2.z;
    const ed = eyeDir.get(i); if (ed) { fib[i * 3] = ed.x * 10; fib[i * 3 + 1] = ed.y * 10; fib[i * 3 + 2] = ed.z * 10; }
    const spec = GROWTH[group];
    if (spec) reg[i * 4 + REGION_SLOT[spec[0]]] = spec[1];
    NX[i] = nn.x; NZ[i] = nn.z;
    const sd = c1.seg.slice(-1);
    part[i] = ['pelvis', 'spine', 'chest'].includes(seg) ? 1 : ['hip', 'kn'].includes(seg) ? 2 : ['sh', 'el', 'hd'].includes(seg) ? 3
      : seg === 'neck' ? 4 : seg === 'head' ? 5 : seg === 'an' || c1.toe ? 6 : 1;
    if (seg === 'sh' && glb.shoulder[sd] && glb.elbow[sd]) {
      const s0 = glb.shoulder[sd], d = glb.elbow[sd].clone().sub(s0);
      tArm[i] = p.clone().sub(s0).dot(d.normalize());
    } else tArm[i] = seg === 'el' || seg === 'hd' ? 1 : 0;
    if (ed) { part[i] = 5; reg[i * 4] = reg[i * 4 + 1] = reg[i * 4 + 2] = reg[i * 4 + 3] = 0; grp[i * 2] = GROUP_ID.base; grp[i * 2 + 1] = 0; } // eyes never grow, dent or wear clothes
  }
  const grp2 = new Float32Array(n * 2);
  // soften muscle-group borders: diffuse each group over the surface, so the workout glow fades in smoothly
  if (g.index) {
    const NG = GROUPS.length, idxA = g.index.array, nbr = Array.from({ length: n }, () => []);
    for (let t = 0; t < idxA.length; t += 3) {
      const a = idxA[t], b = idxA[t + 1], c = idxA[t + 2];
      nbr[a].push(b, c); nbr[b].push(a, c); nbr[c].push(a, b);
    }
    let A = new Float32Array(n * NG), Bf = new Float32Array(n * NG);
    for (let i = 0; i < n; i++) A[i * NG + grp[i * 2]] = 1;
    for (let it = 0; it < 4; it++) {
      for (let i = 0; i < n; i++) {
        const ns = nbr[i], o = i * NG;
        for (let k = 0; k < NG; k++) {
          let s = 0;
          for (let q = 0; q < ns.length; q++) s += A[ns[q] * NG + k];
          Bf[o + k] = ns.length ? A[o + k] * 0.4 + (s / ns.length) * 0.6 : A[o + k];
        }
      }
      [A, Bf] = [Bf, A];
    }
    for (let i = 0; i < n; i++) {
      let best = grp[i * 2], bw = -1, sec = 0, sw2 = 0;
      for (let k = 0; k < NG; k++) {
        const w = A[i * NG + k];
        if (w > bw) { sec = best; sw2 = bw; best = k; bw = w; } else if (w > sw2) { sec = k; sw2 = w; }
      }
      grp2[i * 2] = sec; grp2[i * 2 + 1] = Math.max(0, sw2);
      if (GROUPS[grp[i * 2]] === 'tendon') { grp2[i * 2 + 1] = 0; continue; } // keep tendon/hand/foot tagging crisp
      grp[i * 2] = best;
      grp[i * 2 + 1] = Math.max(0, bw);
    }
  }
  // muscle definition: separations between muscle bellies, baked from how the surface grows with the
  // "muscular" shape target (grooves grow less than the bellies around them) plus the surface's own concavity
  const def = new Float32Array(n), defG = new Float32Array(n * 3);
  if (g.index) bakeDefinition(mesh, g, n, part, def, defG, ao);
  g.setAttribute('aDef', new T.BufferAttribute(def, 1));
  g.setAttribute('aDefG', new T.BufferAttribute(defG, 3));
  // weld seams: copies of one point (UV / material seams) must grow and dent identically, or the skin cracks open
  {
    const P = floatArray(g.attributes.position), N = floatArray(g.attributes.normal).slice();
    const q = 1e-4 * Math.max(...lbox.getSize(new T.Vector3()).toArray(), 1e-6), seen = new Map();
    for (let i = 0; i < n; i++) {
      const k = Math.round(P[i * 3] / q) + ',' + Math.round(P[i * 3 + 1] / q) + ',' + Math.round(P[i * 3 + 2] / q);
      const l = seen.get(k); if (l) l.push(i); else seen.set(k, [i]);
    }
    seen.forEach(l => {
      if (l.length < 2) return;
      let nx = 0, ny = 0, nz = 0, d = 0; const r = [0, 0, 0, 0];
      l.forEach(i => { nx += N[i * 3]; ny += N[i * 3 + 1]; nz += N[i * 3 + 2]; d += def[i]; for (let c = 0; c < 4; c++) r[c] += reg[i * 4 + c]; });
      const len = Math.hypot(nx, ny, nz) || 1, m = l.length;
      l.forEach(i => { N[i * 3] = nx / len; N[i * 3 + 1] = ny / len; N[i * 3 + 2] = nz / len; def[i] = d / m; for (let c = 0; c < 4; c++) reg[i * 4 + c] = r[c] / m; });
    });
    g.setAttribute('normal', new T.BufferAttribute(N, 3));
  }
  // metres per geometry unit (growth and textures are authored in metres)
  const ls = lbox.getSize(new T.Vector3()), ws = wbox.getSize(new T.Vector3());
  const unit = Math.max(ws.x, ws.y, ws.z) / Math.max(ls.x, ls.y, ls.z, 1e-6);
  for (let i = 0; i < reg.length; i++) reg[i] /= unit;
  g.setAttribute('aReg', new T.BufferAttribute(reg, 4));
  g.setAttribute('aGrp', new T.BufferAttribute(grp, 2));
  g.setAttribute('aAO', new T.BufferAttribute(ao, 1));
  g.setAttribute('aCloth', new T.BufferAttribute(new Float32Array(n), 1));
  g.setAttribute('aTen', new T.BufferAttribute(new Float32Array(n), 1));
  g.setAttribute('aGrp2', new T.BufferAttribute(grp2, 2));
  g.setAttribute('aFib', new T.BufferAttribute(fib, 3));
  g.setAttribute('aTop', new T.BufferAttribute(new Float32Array(n), 1));
  const U = { ...E.U, uUnit: { value: unit }, uBoneHead: { value: -1 }, uBoneJaw: { value: -1 }, uBoneNeck: { value: -1 },
    uHeadC: { value: new T.Vector3() }, uEyeL: { value: new T.Vector3() }, uHairP: { value: new T.Vector4() } };
  mesh.userData.headU = U;
  mesh.material = makeBodyMaterial(U);
  mesh.customDepthMaterial = makeDepthMaterial(U);
  glb.mats.push({ mesh, Y, X, Z, NX, NZ, part, tArm, H: wbox.max.y });
}

/** Plain float copy of a (possibly quantized / normalized) vertex attribute. */
function floatArray(attr) {
  if (attr.array instanceof Float32Array && !attr.normalized && attr.itemSize * attr.count === attr.array.length) return attr.array;
  const out = new Float32Array(attr.count * attr.itemSize);
  for (let i = 0; i < attr.count; i++) for (let k = 0; k < attr.itemSize; k++) out[i * attr.itemSize + k] = attr.getComponent(i, k);
  return out;
}

/** Per-vertex muscle-separation depth (0–1), its surface gradient, and matching occlusion. */
function bakeDefinition(mesh, g, n, part, def, defG, ao) {
  const P = floatArray(g.attributes.position), N = floatArray(g.attributes.normal), idx = g.index.array;
  const nbr = Array.from({ length: n }, () => new Set());
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t], b = idx[t + 1], c = idx[t + 2];
    nbr[a].add(b).add(c); nbr[b].add(a).add(c); nbr[c].add(a).add(b);
  }
  const NB = nbr.map(s => Int32Array.from(s));
  const smooth = (src, iters) => {
    let A = Float32Array.from(src), B = new Float32Array(n);
    for (let it = 0; it < iters; it++) {
      for (let i = 0; i < n; i++) { const ns = NB[i]; let s = 0; for (let q = 0; q < ns.length; q++) s += A[ns[q]]; B[i] = ns.length ? (A[i] + s) / (ns.length + 1) : A[i]; }
      [A, B] = [B, A];
    }
    return A;
  };
  const p95 = arr => { const s = Float32Array.from(arr, Math.abs).sort(); return s[Math.floor(s.length * 0.95)] || 1; };
  // 1) growth along the normal under the muscular target
  const dict = mesh.morphTargetDictionary || {}, mt = g.morphAttributes.position && g.morphAttributes.position[dict.muscleUp];
  const groove = new Float32Array(n);
  if (mt) {
    const dn = new Float32Array(n), D = floatArray(mt);
    for (let i = 0; i < n; i++) dn[i] = D[i * 3] * N[i * 3] + D[i * 3 + 1] * N[i * 3 + 1] + D[i * 3 + 2] * N[i * 3 + 2];
    const S = smooth(dn, 8);
    for (let i = 0; i < n; i++) groove[i] = S[i] - dn[i];
    const k = p95(groove);
    for (let i = 0; i < n; i++) groove[i] = Math.max(0, groove[i] / k);
  }
  // 2) concavity of the surface itself (umbrella operator along the normal)
  const conc = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const ns = NB[i]; if (!ns.length) continue;
    let x = 0, y = 0, z = 0;
    for (let q = 0; q < ns.length; q++) { const j = ns[q] * 3; x += P[j]; y += P[j + 1]; z += P[j + 2]; }
    const m = ns.length, o = i * 3;
    conc[i] = (x / m - P[o]) * N[o] + (y / m - P[o + 1]) * N[o + 1] + (z / m - P[o + 2]) * N[o + 2];
  }
  const cs = smooth(conc, 2), kc = p95(cs);
  // muscle parts only: torso, legs, arms (not head, hands, feet); a touch on the neck
  const partW = [0, 1, 1, 1, 0.5, 0, 0];
  for (let i = 0; i < n; i++) def[i] = Math.min(1, 0.8 * groove[i] + 0.3 * Math.min(1, Math.max(0, cs[i] / kc))) * (partW[part[i]] ?? 0);
  const D2 = smooth(def, 1);
  for (let i = 0; i < n; i++) { def[i] = Math.min(1, D2[i] * 1.1); ao[i] = 1 - 0.5 * def[i]; }
  // gradient on the surface, so the vertex shader can tilt normals into the grooves
  for (let i = 0; i < n; i++) {
    const ns = NB[i], o = i * 3; let gx = 0, gy = 0, gz = 0;
    for (let q = 0; q < ns.length; q++) {
      const j = ns[q] * 3, dx = P[j] - P[o], dy = P[j + 1] - P[o + 1], dz = P[j + 2] - P[o + 2], l2 = dx * dx + dy * dy + dz * dz + 1e-12;
      const dd = (def[ns[q]] - def[i]) / l2;
      gx += dd * dx; gy += dd * dy; gz += dd * dz;
    }
    const m = Math.max(1, ns.length) / 3; gx /= m; gy /= m; gz /= m;
    const dot = gx * N[o] + gy * N[o + 1] + gz * N[o + 2];
    defG[o] = gx - dot * N[o]; defG[o + 1] = gy - dot * N[o + 1]; defG[o + 2] = gz - dot * N[o + 2];
  }
  // points almost on top of each other (the body's seams at the neck, shoulders and armpits) make the
  // slope above explode, which turned the normal inside out and drew dark dots that looked like holes:
  // cap every slope at what normal grooves reach
  const mag = new Float32Array(n);
  for (let i = 0; i < n; i++) { const o = i * 3; mag[i] = Math.hypot(defG[o], defG[o + 1], defG[o + 2]); }
  const cap = Math.max(1e-6, p95(mag));
  for (let i = 0; i < n; i++) if (mag[i] > cap) { const k = cap / mag[i], o = i * 3; defG[o] *= k; defG[o + 1] *= k; defG[o + 2] *= k; }
}

/* ---------- hair, brows and beard for the realistic model ----------
   Built at runtime on the model's own head: the scalp (or jaw) surface is copied, pushed out along its
   normals by a style-dependent thickness and skinned to the same bones (morph targets included, so the
   hair follows head-shape changes). Ponytail, bun and long hair add their own lofted pieces. */
/** The muscular shape target can be pushed past 100% for very high levels (an extrapolated, bigger physique). */
const MUSCLE_MAX = 1.9;
const HAIR_LINE = [[0, 0.06], [0.17, 0.056], [0.28, 0.036], [0.37, 0.004], [0.43, 0.024], [0.5, 0.034], [0.6, 0.028], [0.7, -0.03], [0.82, -0.068], [1, -0.085]];
const lerpTable = (tb, a) => {
  for (let i = 1; i < tb.length; i++) if (a <= tb[i][0]) { const [a0, v0] = tb[i - 1], [a1, v1] = tb[i]; return v0 + (v1 - v0) * (a - a0) / (a1 - a0); }
  return tb[tb.length - 1][1];
};
const smooth01 = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };

function strandTexture(kind) {
  return canvasTexture(256, (c, s) => {
    c.fillStyle = '#808080'; c.fillRect(0, 0, s, s);
    if (kind === 'curl') {
      for (let i = 0; i < 900; i++) {
        const x = Math.random() * s, y = Math.random() * s, r = 3 + Math.random() * 7, v = 90 + Math.random() * 120;
        c.strokeStyle = `rgb(${v},${v},${v})`; c.lineWidth = 1.2 + Math.random();
        c.beginPath(); c.arc(x, y, r, Math.random() * 6, Math.random() * 6 + 3); c.stroke();
      }
      return;
    }
    for (let i = 0; i < 1400; i++) { // strands run along v
      const x = Math.random() * s, v = 40 + Math.random() * 190, w = 0.6 + Math.random() * 1.4;
      c.strokeStyle = `rgb(${v},${v},${v})`; c.lineWidth = w;
      const y0 = Math.random() * s, len = s * (0.3 + Math.random() * 0.7);
      c.beginPath(); c.moveTo(x, y0); c.bezierCurveTo(x + (Math.random() - 0.5) * 6, y0 + len / 3, x + (Math.random() - 0.5) * 6, y0 + len * 2 / 3, x + (Math.random() - 0.5) * 4, y0 + len); c.stroke();
    }
  });
}

const HAIR_CUT_GLSL = /* glsl */`
  uniform vec3 uHeadC;
  uniform vec3 uCut; // x mode (0 none, 1 scalp, 2 beard, 3 band between two lines), y nape lift, z inset (m)
  uniform float uLo[9];
  uniform float uHi[9];
  varying vec3 vSrc;
  float lineAt(float lo[9], float a) { float f = clamp(a, 0.0, 1.0) * 8.0; int i = int(min(floor(f), 7.0)); return mix(lo[i], lo[i + 1], f - float(i)); }
  float hairLineC(float a) {
    float h = mix(0.06, 0.056, clamp(a / 0.17, 0.0, 1.0));
    h = mix(h, 0.036, clamp((a - 0.17) / 0.11, 0.0, 1.0));
    h = mix(h, 0.004, clamp((a - 0.28) / 0.09, 0.0, 1.0));
    h = mix(h, 0.024, clamp((a - 0.37) / 0.06, 0.0, 1.0));
    h = mix(h, 0.034, clamp((a - 0.43) / 0.07, 0.0, 1.0));
    h = mix(h, 0.028, clamp((a - 0.5) / 0.1, 0.0, 1.0));
    h = mix(h, -0.03, clamp((a - 0.6) / 0.1, 0.0, 1.0));
    h = mix(h, -0.068, clamp((a - 0.7) / 0.12, 0.0, 1.0));
    h = mix(h, -0.085, clamp((a - 0.82) / 0.18, 0.0, 1.0));
    return h;
  }
`;

function hairCutShader(s) {
  s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${HAIR_CUT_GLSL}\nattribute vec3 aSrc;`)
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n vSrc = aSrc;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${HAIR_CUT_GLSL}`)
        .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
          {
            vec3 r = vSrc - uHeadC;
            float a = abs(atan(r.x, r.z)) / PI;
            if (uCut.x > 2.5) {
              if (r.y < lineAt(uLo, a) || r.y > lineAt(uHi, a)) discard;
            } else if (uCut.x < 1.5) {
              float h = hairLineC(a) - uCut.y * smoothstep(0.6, 1.0, a) + uCut.z;
              if (r.y < h) discard;
            } else {
              float cheek = -0.012 - 0.05 * (1.0 - smoothstep(0.15, 0.42, a)) - uCut.z;
              float lip = length(vec2(r.x / 0.03, (r.y + 0.068) / 0.011));
              if (r.y > cheek || lip < 1.1 || a > 0.46) discard;
            }
          }`);
}

/** Shell materials grow with the body's muscle-growth push (so the body never pokes through), optionally cut per pixel. */
function withCut(m, cut) {
  m.onBeforeCompile = s => {
    s.uniforms.uTier = E.U.uTier;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aReg;\nuniform vec4 uTier;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed += normal * dot(aReg, uTier);');
    if (cut) {
      s.uniforms.uHeadC = cut.uHeadC; s.uniforms.uCut = cut.uCut;
      s.uniforms.uLo = cut.uLo || { value: new Array(9).fill(-9) }; s.uniforms.uHi = cut.uHi || { value: new Array(9).fill(9) };
      hairCutShader(s);
    }
  };
  m.customProgramCacheKey = () => (cut ? 'shellCut' : 'shell') + m.type;
  return m;
}

const ACC_TEX = {};
function accTexture(kind) {
  if (ACC_TEX[kind]) return ACC_TEX[kind];
  ACC_TEX[kind] = canvasTexture(256, (c, s) => {
    c.fillStyle = '#808080'; c.fillRect(0, 0, s, s);
    const rnd = (k, a, b) => { for (let i = 0; i < k; i++) b(Math.random() * s, Math.random() * s, a); };
    if (kind === 'knit' || kind === 'rib') {
      const cols = kind === 'rib' ? 24 : 32;
      for (let x = 0; x < cols; x++) for (let y = 0; y < 32; y++) {
        const px = x * s / cols, py = y * s / 32, v = 150 + Math.random() * 40;
        c.fillStyle = `rgb(${v},${v},${v})`; c.beginPath(); c.ellipse(px + s / cols / 2, py + s / 64, s / cols * 0.42, s / 64 * 0.95, 0, 0, 2 * PI); c.fill();
      }
    } else if (kind === 'links') {
      for (let y = 0; y < 16; y++) { c.strokeStyle = '#e8e8e8'; c.lineWidth = 5; c.beginPath(); c.ellipse(s / 2, y * s / 16 + s / 32, s * 0.4, s / 40, (y % 2 ? 0.5 : -0.5), 0, 2 * PI); c.stroke(); }
    } else {
      const amt = { terry: 2600, twill: 1800, grip: 1200, leather: 900, neoprene: 700 }[kind] || 800;
      rnd(amt, 0, (x, y) => { const v = 60 + Math.random() * 150; c.fillStyle = `rgb(${v},${v},${v})`; const r = kind === 'terry' ? 1.6 : kind === 'grip' ? 2.4 : 1.2; c.fillRect(x, y, r, kind === 'twill' ? r * 3 : r); });
    }
  });
  return ACC_TEX[kind];
}

/** Accessory choices from a look (missing = none). */
function accessoryLook(look) {
  return { head: look.accHead || 'none', eyes: look.accEyes || 'none', ears: look.accEars || 'none', neck: look.accNeck || 'none',
    wrist: look.accWrist || 'none', hands: look.accHands || 'none', waist: look.accWaist || 'none', knees: look.accKnees || 'none', color: look.accColor || 'black' };
}

function hairMaterial(kind, opacity = 1, cut = null) {
  const tex = strandTexture(kind);
  const m = new T.MeshPhysicalMaterial({
    color: E.shared.uHair.value, roughness: 0.78, metalness: 0, bumpMap: tex, bumpScale: kind === 'curl' ? 1.6 : 0.9,
    sheen: 0.35, sheenRoughness: 0.5, sheenColor: new T.Color('#8a8a8a'), side: T.DoubleSide, envMapIntensity: 0.5,
    transparent: opacity < 1, opacity, depthWrite: opacity >= 1,
  });
  m.userData.hair = true;
  if (cut) withCut(m, cut);
  return m;
}

function glbHair(glb, look) {
  (glb.hair || []).forEach(o => { o.parent && o.parent.remove(o); o.geometry.dispose(); o.material.dispose && o.material.dispose(); });
  glb.hair = [];
  const mesh = glb.skinned[0];
  if (!mesh) return;
  const bones = mesh.skeleton.bones, bi = name => bones.findIndex(b => b.name.toLowerCase() === name);
  const hB = bi('head'), eL = Math.max(bi('eye.l'), bi('eyel')), eR = Math.max(bi('eye.r'), bi('eyer')), jB = bi('jaw');
  if (hB < 0 || eL < 0 || eR < 0) return;
  const nkB = ['neck03', 'neck02', 'neck01'].map(bi).filter(i => i >= 0), chB = bi('spine01');
  const bpos = i => new T.Vector3().setFromMatrixPosition(mesh.skeleton.boneInverses[i].clone().invert());
  const g = mesh.geometry, P = floatArray(g.attributes.position), N = floatArray(g.attributes.normal), n = g.attributes.position.count;
  const MORPH = (g.morphAttributes.position || []).map(floatArray);
  const REG = g.attributes.aReg ? floatArray(g.attributes.aReg) : null;
  const SI = g.attributes.skinIndex, SW = g.attributes.skinWeight;
  const eye = bpos(eL).add(bpos(eR)).multiplyScalar(0.5);
  // head vertices and their centre
  // the head and every face bone under it (MakeHuman has a full face rig); eyes excluded
  const headSet = new Set();
  const walk = b => { const k = bones.indexOf(b); if (k >= 0 && k !== eL && k !== eR) headSet.add(k); b.children.forEach(c => c.isBone && walk(c)); };
  walk(bones[hB]);
  const owner = new Int32Array(n), wHead = new Float32Array(n), hw2 = new Float32Array(n * 2);
  let cx = 0, cz = 0, cn = 0, top = -1e9;
  for (let i = 0; i < n; i++) {
    let best = 0, bw = -1, wh = 0;
    for (let k = 0; k < 4; k++) {
      const b = SI.getComponent(i, k), w = SW.getComponent(i, k);
      if (w > bw) { bw = w; best = b; }
      if (headSet.has(b)) wh += w;
    }
    owner[i] = headSet.has(best) ? hB : best; wHead[i] = wh;
    let wn = 0;
    for (let k = 0; k < 4; k++) if (nkB.includes(SI.getComponent(i, k))) wn += SW.getComponent(i, k);
    hw2[i * 2] = wh; hw2[i * 2 + 1] = Math.min(1, wh + (N[i * 3 + 2] > 0.2 ? wn : 0));
    if (best === hB && P[i * 3 + 1] > eye.y) { cx += P[i * 3]; cz += P[i * 3 + 2]; cn++; top = Math.max(top, P[i * 3 + 1]); }
  }
  if (!cn) return;
  cx /= cn; cz /= cn;
  const rel = i => { const x = P[i * 3] - cx, z = P[i * 3 + 2] - cz; return { x, y: P[i * 3 + 1] - eye.y, z, a: Math.abs(Math.atan2(x, z)) / PI }; };
  // ears: thin flaps that stand off the skull. Smooth the head surface hard; whatever moves far is ear
  const earV = new Uint8Array(n);
  {
    const idx = g.index.array, nb = Array.from({ length: n }, () => []);
    for (let t = 0; t < idx.length; t += 3) { const a = idx[t], b = idx[t + 1], c = idx[t + 2]; nb[a].push(b, c); nb[b].push(a, c); nb[c].push(a, b); }
    const hv = []; for (let i = 0; i < n; i++) if (wHead[i] > 0.3) hv.push(i);
    // Taubin smoothing (alternating shrink / inflate), so the skull keeps its size while the ears flatten away
    let S = Float32Array.from(P), S2 = Float32Array.from(P);
    for (let it = 0; it < 60; it++) {
      const lam = it % 2 ? -0.53 : 0.5;
      for (const i of hv) {
        const ns = nb[i]; if (!ns.length) continue;
        let x = 0, y = 0, z = 0; for (const q of ns) { x += S[q * 3]; y += S[q * 3 + 1]; z += S[q * 3 + 2]; }
        const o = i * 3;
        S2[o] = S[o] + lam * (x / ns.length - S[o]); S2[o + 1] = S[o + 1] + lam * (y / ns.length - S[o + 1]); S2[o + 2] = S[o + 2] + lam * (z / ns.length - S[o + 2]);
      }
      [S, S2] = [S2, S];
    }
    for (const i of hv) {
      const r = rel(i);
      if (r.a < 0.42 || r.a > 0.78 || r.y > 0.045 || r.y < -0.08) continue;
      if (Math.hypot(P[i * 3] - S[i * 3], P[i * 3 + 1] - S[i * 3 + 1], P[i * 3 + 2] - S[i * 3 + 2]) > 0.005) earV[i] = 1;
    }
    // grow by one ring so the ear's rim is included
    const grow = Uint8Array.from(earV);
    for (let i = 0; i < n; i++) if (earV[i]) for (const q of nb[i]) if (wHead[q] > 0.3) grow[q] = 1;
    earV.set(grow);
  }
  for (let i = 0; i < n; i++) if (earV[i]) { hw2[i * 2] = 0; hw2[i * 2 + 1] = 0; }
  /** Where each ear is (for earbuds, headphones and glasses): its centre, outer edge and top. */
  const EARS = {};
  [1, -1].forEach(sd => {
    let sx = 0, sy = 0, sz = 0, c = 0;
    for (let i = 0; i < n; i++) {
      if (owner[i] !== hB || Math.sign(P[i * 3] - cx) !== sd) continue;
      const r = rel(i); if (r.a < 0.4 || r.a > 0.85 || r.y > 0.05 || r.y < -0.07) continue;
      const len = Math.hypot(r.x, r.z) || 1;
      if ((N[i * 3] * r.x + N[i * 3 + 2] * r.z) / len < -0.25) { sx += P[i * 3]; sy += P[i * 3 + 1]; sz += P[i * 3 + 2]; c++; }
    }
    if (!c) return;
    const C = new T.Vector3(sx / c, sy / c, sz / c);
    let x = 0, y = 0, z = 0, k = 0, xm = 0, yt = -9, yb = 9;
    for (let i = 0; i < n; i++) {
      if (owner[i] !== hB || Math.sign(P[i * 3] - cx) !== sd) continue;
      const px = P[i * 3], py = P[i * 3 + 1], pz = P[i * 3 + 2];
      if (Math.hypot(px - C.x, py - C.y, pz - C.z) > 0.04 || Math.abs(px - cx) < Math.abs(C.x - cx) - 0.004) continue;
      x += px; y += py; z += pz; k++; xm = Math.max(xm, Math.abs(px - cx)); yt = Math.max(yt, py); yb = Math.min(yb, py);
    }
    if (k) EARS[sd] = { p: new T.Vector3(x / k, y / k, z / k), back: C, xm, top: yt, bottom: yb, n: k, seeds: c };
  });

  g.setAttribute('aHeadW', new T.BufferAttribute(hw2, 2));
  const style = look.hair || 'none', male = look.frame !== 'f';
  // painted layer on the skin (crisp hairline, brows, stubble), per pixel in the body shader
  const U = mesh.userData.headU;
  if (U) {
    U.uBoneHead.value = hB; U.uBoneJaw.value = jB; U.uBoneNeck.value = nkB[0] ?? -1;
    U.uHeadC.value.set(cx, eye.y, cz); U.uEyeL.value.copy(bpos(eL));
    const beard = male && look.beard === 'stubble' ? 1 : male && look.beard === 'full' ? 2 : 0;
    U.uHairP.value.set(style === 'none' ? 0 : style === 'buzz' ? 1 : 2, style === 'long' ? 0.012 : 0, male ? 1 : 0.6, beard);
  }

  /** Copy a masked part of the body surface, offset outward by thick(i, mask). */
  const cutU = { uHeadC: { value: new T.Vector3(cx, eye.y, cz) } };
  let squash = null; // set when headwear is worn: hair under it is pressed flat
  const shell = (maskOf, thick, kind, opacity = 1, cut = null, mat = null, srcFn = null) => {
    const mask = new Float32Array(n), keep = new Int32Array(n).fill(-1);
    let m = 0;
    for (let i = 0; i < n; i++) { mask[i] = maskOf(i); if (mask[i] > 0) keep[i] = m++; }
    if (!m) return;
    const idx = g.index.array, tri = [];
    for (let t = 0; t < idx.length; t += 3) {
      const a = keep[idx[t]], b = keep[idx[t + 1]], c = keep[idx[t + 2]];
      if (a >= 0 && b >= 0 && c >= 0) tri.push(a, b, c);
    }
    if (!tri.length) return;
    const reg = new Float32Array(m * 4), pos = new Float32Array(m * 3), src = new Float32Array(m * 3), si = new Uint16Array(m * 4), sw = new Float32Array(m * 4), uv = new Float32Array(m * 2);
    const morphs = (g.morphAttributes.position || []).map(() => new Float32Array(m * 3));
    const crown = new T.Vector3(cx, top, cz - 0.01);
    for (let i = 0; i < n; i++) {
      const o = keep[i]; if (o < 0) continue;
      let th = thick(i, mask[i]);
      if (squash && !mat && squash(i)) th = Math.min(th, 0.0022);
      for (let k = 0; k < 3; k++) pos[o * 3 + k] = P[i * 3 + k] + N[i * 3 + k] * th;
      if (REG) for (let k = 0; k < 4; k++) reg[o * 4 + k] = REG[i * 4 + k];
      if (srcFn) { const v = srcFn(i); src[o * 3] = v[0]; src[o * 3 + 1] = v[1]; src[o * 3 + 2] = v[2]; }
      else for (let k = 0; k < 3; k++) src[o * 3 + k] = P[i * 3 + k];
      for (let k = 0; k < 4; k++) { si[o * 4 + k] = SI.getComponent(i, k); sw[o * 4 + k] = SW.getComponent(i, k); }
      MORPH.forEach((ma, q) => { for (let k = 0; k < 3; k++) morphs[q][o * 3 + k] = ma[i * 3 + k]; });
      // strands flow away from the crown: u around it, v along it
      const dx = P[i * 3] - crown.x, dy = P[i * 3 + 1] - crown.y, dz = P[i * 3 + 2] - crown.z;
      const ang = Math.atan2(dx, dz), dist = Math.hypot(dx, dy, dz);
      uv[o * 2] = ang * Math.min(dist, 0.09) * 22; uv[o * 2 + 1] = dist * 6;
    }
    const hg = new T.BufferGeometry();
    hg.setAttribute('position', new T.BufferAttribute(pos, 3));
    hg.setAttribute('uv', new T.BufferAttribute(uv, 2));
    hg.setAttribute('aSrc', new T.BufferAttribute(src, 3));
    hg.setAttribute('aReg', new T.BufferAttribute(reg, 4));
    hg.setAttribute('skinIndex', new T.BufferAttribute(si, 4));
    hg.setAttribute('skinWeight', new T.BufferAttribute(sw, 4));
    hg.setIndex(tri);
    hg.computeVertexNormals();
    if (morphs.length) { hg.morphAttributes.position = morphs.map(a => new T.BufferAttribute(a, 3)); hg.morphTargetsRelative = true; }
    if (mat) { withCut(mat, cut); add(hg, mat); return; }
    add(hg, hairMaterial(kind, opacity, cut && { ...cutU, uCut: { value: new T.Vector3(...cut) } }));
  };
  const add = (hg, mat) => {
    const hm = new T.SkinnedMesh(hg, mat);
    hm.castShadow = true; hm.frustumCulled = false;
    if (hg.morphAttributes.position) { hm.morphTargetInfluences = mesh.morphTargetInfluences; hm.morphTargetDictionary = mesh.morphTargetDictionary; }
    mesh.parent.add(hm);
    hm.bind(mesh.skeleton, mesh.bindMatrix);
    glb.hair.push(hm);
  };
  const isHead = i => wHead[i] > 0.04 && (owner[i] === hB || nkB.includes(owner[i]));
  // the 3-D layer starts a few millimetres inside the painted hairline, so its edge never shows
  const scalp = (lift = 0) => i => {
    if (!isHead(i)) return 0;
    if (earV[i]) return 0;
    const r = rel(i);
    const h = lerpTable(HAIR_LINE, r.a) - lift * smooth01(0.6, 1, r.a) + 0.002;
    return r.y < h - 0.012 ? 0 : Math.max(1e-3, smooth01(h, h + 0.018, r.y));
  };

  // ---- headwear lines (relative to eye height, around the head's axis); hair under a hat is pressed flat
  const acc = accessoryLook(look);
  const HAT_LINES = {
    cap: [[0, 0.05], [0.25, 0.047], [0.45, 0.04], [0.6, 0.03], [0.8, 0.018], [1, 0.012]],
    capback: [[0, 0.05], [0.25, 0.047], [0.45, 0.04], [0.6, 0.03], [0.8, 0.018], [1, 0.012]],
    beanie: [[0, 0.046], [0.3, 0.041], [0.5, 0.03], [0.75, 0.006], [1, -0.004]],
    headband: [[0, 0.046], [0.35, 0.039], [0.5, 0.035], [1, 0.03]],
  };
  const hatLo = HAT_LINES[acc.head];
  if (hatLo) {
    const band = acc.head === 'headband';
    squash = i => { const r = rel(i), lo = lerpTable(hatLo, r.a); return r.y > lo - 0.004 && (!band || r.y < lo + 0.03); };
  }
  // ---- scalp hair
  const T0 = 0.0012;
  if (style === 'buzz') { /* painted only: a buzz cut is flat */ } else if (style === 'crop') shell(scalp(), (i, m) => {
    const r = rel(i), up = smooth01(0.03, 0.11, r.y);
    return T0 + m * m * (0.004 + 0.02 * up * (1 - 0.35 * r.a));
  }, 'strand', 1, [1, 0, 0.002]);
  else if (style === 'curls') shell(scalp(), (i, m) => {
    const r = rel(i), up = smooth01(0.0, 0.1, r.y), nz = 0.004 * Math.sin(P[i * 3] * 310) * Math.sin(P[i * 3 + 1] * 290 + P[i * 3 + 2] * 270);
    return T0 + m * m * (0.012 + 0.024 * up + nz);
  }, 'curl', 1, [1, 0, 0.002]);
  else if (['tied', 'bun', 'long'].includes(style)) shell(scalp(style === 'long' ? 0.012 : 0), (i, m) => {
    const r = rel(i);
    return T0 + m * m * (style === 'long' ? 0.007 + 0.006 * smooth01(0.02, 0.1, r.y) : 0.0045 + 0.003 * smooth01(0.04, 0.1, r.y));
  }, 'strand', 1, [1, style === 'long' ? 0.012 : 0, 0.002]);

  // ---- extra pieces in head space: ponytail, bun, long fall
  const backOfHead = (y) => { // furthest point of the head straight behind, at height y (relative to the eyes)
    let zmin = 0;
    for (let i = 0; i < n; i++) if (owner[i] === hB) { const r = rel(i); if (Math.abs(r.y - y) < 0.01 && Math.abs(r.x) < 0.02) zmin = Math.min(zmin, r.z); }
    return zmin;
  };
  const loft = (rings, segs, ringAt, weightsAt, kind, mat = null) => { // tube / sheet from a list of ring centres
    const verts = [], uvs = [], si = [], sw = [], tri = [];
    for (let r = 0; r <= rings; r++) {
      const t = r / rings, ring = ringAt(t), w = weightsAt(t);
      for (let s = 0; s <= segs; s++) {
        const p = ring(s / segs);
        verts.push(p.x, p.y, p.z); uvs.push(s / segs * 3, t * 4);
        si.push(...w.map(q => q[0]), ...Array(4 - w.length).fill(0)); sw.push(...w.map(q => q[1]), ...Array(4 - w.length).fill(0));
      }
    }
    for (let r = 0; r < rings; r++) for (let s = 0; s < segs; s++) {
      const a = r * (segs + 1) + s, b = a + segs + 1;
      tri.push(a, b, a + 1, a + 1, b, b + 1);
    }
    const hg = new T.BufferGeometry();
    hg.setAttribute('position', new T.Float32BufferAttribute(verts, 3));
    hg.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
    hg.setAttribute('skinIndex', new T.Uint16BufferAttribute(si, 4));
    hg.setAttribute('skinWeight', new T.Float32BufferAttribute(sw, 4));
    hg.setIndex(tri); hg.computeVertexNormals();
    add(hg, mat || hairMaterial(kind));
  };
  const nk = nkB[0] ?? hB, nk2 = nkB[nkB.length - 1] ?? hB;
  const blendW = (t, t0, t1, a, b) => { const k = smooth01(t0, t1, t); return k <= 0 ? [[a, 1]] : k >= 1 ? [[b, 1]] : [[a, 1 - k], [b, k]]; };
  if (style === 'tied') {
    const zb = backOfHead(0.055), base = new T.Vector3(cx, eye.y + 0.055, cz + zb - 0.004);
    loft(14, 14, t => {
      const c = base.clone().add(new T.Vector3(0, -0.21 * t * t - 0.03 * t, -0.045 * Math.sin(t * 2.4) - 0.01));
      const r = t < 0.07 ? 0.011 : (0.008 + 0.016 * Math.sin(Math.min(1, (t - 0.07) * 2.2) * PI * 0.5) * (1 - t * 0.85)) * (1 + 0.05 * Math.sin(t * 13));
      return u => c.clone().add(new T.Vector3(Math.cos(u * 2 * PI) * r, 0, Math.sin(u * 2 * PI) * r * 0.9));
    }, t => blendW(t, 0.35, 0.9, hB, nk), 'strand');
  }
  if (style === 'bun' && !['cap', 'capback', 'beanie'].includes(acc.head)) {
    const zb = backOfHead(0.1), c = new T.Vector3(cx, eye.y + 0.105, cz + zb - 0.012);
    loft(12, 16, t => {
      const ph = t * PI, r = Math.sin(ph) * 0.03 + 0.0005, y = Math.cos(ph) * 0.026;
      return u => c.clone().add(new T.Vector3(Math.cos(u * 2 * PI) * r, y, Math.sin(u * 2 * PI) * r * 0.85));
    }, () => [[hB, 1]], 'curl');
  }
  if (style === 'long') {
    // a hanging sheet from ear to ear around the back of the head, draping clear of neck and shoulders
    const bins = 48, Rskull = new Float32Array(bins), Rbody = [];
    const rows = 18, yTop = 0.035, yBot = -0.27;
    for (let r = 0; r <= rows; r++) Rbody.push(new Float32Array(bins));
    for (let i = 0; i < n; i++) {
      const r = rel(i), ang = Math.atan2(r.x, r.z), b = Math.min(bins - 1, Math.floor((ang + PI) / (2 * PI) * bins)), d = Math.hypot(r.x, r.z);
      if (owner[i] === hB && r.y > -0.02 && r.y < 0.06) Rskull[b] = Math.max(Rskull[b], d);
      if (r.y < yTop && r.y > yBot - 0.03) { const row = Math.round((yTop - r.y) / (yTop - yBot) * rows); for (let q = Math.max(0, row - 1); q <= Math.min(rows, row + 1); q++) Rbody[q][b] = Math.max(Rbody[q][b], d); }
    }
    const span = 0.62; // fraction of the circle covered, centred on the back
    const segs = 30, R = Array.from({ length: rows + 1 }, () => new Float32Array(segs + 1));
    for (let s = 0; s <= segs; s++) {
      const ang = PI + (s / segs - 0.5) * span * 2 * PI, b = Math.min(bins - 1, Math.floor(((ang > PI ? ang - 2 * PI : ang) + PI) / (2 * PI) * bins));
      let prev = Rskull[b] + 0.005;
      for (let r = 0; r <= rows; r++) {
        const need = Math.max(r === 0 ? Rskull[b] + 0.005 : 0, Rbody[r][b] + 0.012);
        prev = Math.min(Rskull[b] + 0.055, Math.max(prev, Math.min(need, prev + 0.02)));
        R[r][s] = prev;
      }
    }
    const side = s => Math.abs(s / segs - 0.5) * 2; // 0 at the back, 1 at the ears
    // closed crescent cross-section: outer surface, then back along an inner surface, so the
    // hair has real thickness that thins out to rounded edges at the sides
    const ringPts = 2 * segs + 2;
    loft(rows, ringPts, t => u => {
      let q = u * (2 * segs + 2), inner = false;
      if (q > segs + 1) { q = 2 * segs + 2 - q; inner = true; }
      const s = Math.min(segs, Math.max(0, Math.round(q - 0.5)));
      const sf = s / segs, ang = PI + (sf - 0.5) * span * (1 - 0.22 * t) * 2 * PI;
      const len = (1 - 0.45 * side(s) ** 2) * (0.93 + 0.07 * Math.sin(s * 2.7) * Math.sin(s * 1.3)); // shorter at the sides, uneven ends
      const tt = t * len, row = Math.min(rows, Math.round(tt * rows));
      const thick = (0.004 + 0.016 * Math.sin(Math.min(1, tt * 2.5) * PI * 0.5) * (1 - 0.5 * tt)) * (1 - side(s) ** 3);
      const clump = (0.006 * Math.sin(s * 2.1 + 1.3) + 0.004 * Math.sin(s * 3.7)) * smooth01(0.1, 0.6, tt);
      const rr = R[row][s] - 0.006 * (1 - smooth01(0, 0.15, tt)) + (inner ? 0 : thick + clump) + 0.004 * Math.sin(s * 1.7 + tt * 5) * tt;
      const y = yTop + (yBot - yTop) * tt;
      return new T.Vector3(cx + Math.sin(ang) * rr, eye.y + y, cz + Math.cos(ang) * rr);
    }, t => t < 0.3 ? [[hB, 1]] : t < 0.65 ? blendW(t, 0.3, 0.65, hB, nk2) : blendW(t, 0.65, 1, nk2, chB >= 0 ? chB : nk2), 'strand');
  }

  // ---- beard
  if (male && look.beard === 'full') {
    const mouthY = -0.068, jaw = i => owner[i] === hB || owner[i] === jB || (nkB.includes(owner[i]) && P[i * 3 + 1] > eye.y - 0.14 && N[i * 3 + 2] > 0.2);
    const beardMask = i => {
      if (!jaw(i)) return 0;
      const r = rel(i); if (r.a > 0.47) return 0;
      const cheek = -0.012 - 0.05 * smooth01(0.42, 0.15, r.a);
      let m = smooth01(cheek + 0.004, cheek - 0.006, r.y);
      const lip = Math.hypot(r.x / 0.03, (r.y - mouthY) / 0.011);
      m *= smooth01(0.85, 1.15, lip);
      if (r.y < -0.16) m *= smooth01(-0.19, -0.16, r.y);
      return m;
    };
    shell(i => { const m = beardMask(i); return m > 0.02 ? m : 0; }, (i, m) => 0.0008 + m * m * 0.01, 'curl', 1, [2, 0, 0.004]);
  }

  // =================== accessories ===================
  const AC = new T.Color((ACC_COLORS[acc.color] || ACC_COLORS.black).c);
  const toLine = tb => { const out = []; for (let k = 0; k <= 8; k++) out.push(Array.isArray(tb) ? lerpTable(tb, k / 8) : tb); return out; };
  const bandCut = (centre, lo, hi) => ({ uHeadC: { value: centre.clone() }, uCut: { value: new T.Vector3(3, 0, 0) }, uLo: { value: toLine(lo) }, uHi: { value: toLine(hi) } });
  const headC = new T.Vector3(cx, eye.y, cz);
  /** max distance from (ox, oz) per angle bin of the vertices passing ok(i) within tol of height y */
  const radii = (ok, y, tol, ox = cx, oz = cz, bins = 72) => {
    const R = new Float32Array(bins);
    for (let i = 0; i < n; i++) {
      if (Math.abs(P[i * 3 + 1] - y) > tol || !ok(i)) continue;
      const x = P[i * 3] - ox, z = P[i * 3 + 2] - oz, b = Math.min(bins - 1, Math.floor((Math.atan2(x, z) + PI) / (2 * PI) * bins));
      R[b] = Math.max(R[b], Math.hypot(x, z));
    }
    for (let pass = 0; pass < 3; pass++) for (let b = 0; b < bins; b++) if (!R[b]) R[b] = Math.max(R[(b + bins - 1) % bins], R[(b + 1) % bins]);
    return ang => { const f = ((ang + PI) / (2 * PI)) * bins - 0.5, b0 = Math.floor(f), t = f - b0; return R[(b0 + bins) % bins] * (1 - t) + R[(b0 + 1) % bins] * t; };
  };
  const rigid = (positions, index, bone, mat) => {
    const hg = new T.BufferGeometry(), m = positions.length / 3;
    hg.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
    hg.setAttribute('skinIndex', new T.Uint16BufferAttribute(new Array(m * 4).fill(0).map((_, k) => (k % 4 === 0 ? bone : 0)), 4));
    hg.setAttribute('skinWeight', new T.Float32BufferAttribute(new Array(m * 4).fill(0).map((_, k) => (k % 4 === 0 ? 1 : 0)), 4));
    hg.setIndex(index); hg.computeVertexNormals();
    add(hg, mat);
  };
  /** tube along a path; ref is a vector roughly normal to the path's plane */
  const tube = (path, radius, steps, ref, weightsAt, mat, around = 10) => {
    const pts = [], fr = [];
    for (let s = 0; s <= steps; s++) pts.push(path(s / steps));
    for (let s = 0; s <= steps; s++) {
      const tg = pts[Math.min(steps, s + 1)].clone().sub(pts[Math.max(0, s - 1)]).normalize();
      const nn = new T.Vector3().crossVectors(tg, ref); if (nn.lengthSq() < 1e-8) nn.set(1, 0, 0);
      nn.normalize(); fr.push([nn, new T.Vector3().crossVectors(tg, nn).normalize()]);
    }
    const rad = typeof radius === 'function' ? radius : () => radius;
    loft(steps, around, t => {
      const s = Math.round(t * steps), [nn, bb] = fr[s], c = pts[s], r = rad(t);
      return u => c.clone().addScaledVector(nn, Math.cos(u * 2 * PI) * r).addScaledVector(bb, Math.sin(u * 2 * PI) * r);
    }, weightsAt, null, mat);
  };
  const H1 = () => [[hB, 1]];
  const accM = (color, o = {}) => {
    const m = new T.MeshPhysicalMaterial({ color, roughness: o.r ?? 0.55, metalness: o.m ?? 0, clearcoat: o.cc ?? 0, clearcoatRoughness: 0.3,
      side: T.DoubleSide, transparent: (o.op ?? 1) < 1, opacity: o.op ?? 1, depthWrite: (o.op ?? 1) >= 1, envMapIntensity: o.env ?? 1 });
    if (o.tex) { m.bumpMap = accTexture(o.tex); m.bumpScale = o.bump ?? 1.2; }
    if (o.irid) { m.iridescence = 1; m.iridescenceIOR = 1.6; m.iridescenceThicknessRange = [220, 620]; }
    if (o.em) { m.emissive = new T.Color(o.em); m.emissiveIntensity = o.emi ?? 0.5; }
    return m;
  };
  const GOLD = 0xD4AF37, METAL = 0xC9CDD4, DARK = 0x16181E;
  const headOk = i => owner[i] === hB && !earV[i];

  // ---- headwear: shells cut along smooth lines, plus brim / cuff / pompom
  if (hatLo) {
    const isCap = acc.head === 'cap' || acc.head === 'capback', beanie = acc.head === 'beanie', band = acc.head === 'headband';
    const hairT = { none: 0, buzz: 0, crop: 0.0022, curls: 0.0022, tied: 0.0022, bun: 0.0022, long: 0.0022 }[style] ?? 0.0022;
    const hi = band ? hatLo.map(([a, v]) => [a, v + 0.026]) : 9;
    const capCand = i => { if (!(wHead[i] > 0.04 && (owner[i] === hB || nkB.includes(owner[i]))) || earV[i]) return 0; const r = rel(i); return r.y > lerpTable(hatLo, r.a) - 0.012 && (!band || r.y < lerpTable(hatLo, r.a) + 0.04) ? 1 : 0; };
    const mat = accM(AC, beanie ? { r: 0.9, tex: 'knit', bump: 2.2 } : band ? { r: 0.95, tex: 'terry', bump: 1.4 } : { r: 0.7, tex: 'twill', bump: 0.6 });
    shell(capCand, i => {
      const r = rel(i);
      return hairT + (beanie ? 0.0075 + 0.012 * smooth01(0.07, 0.13, r.y) : band ? 0.0035 : 0.0052 + 0.003 * smooth01(0.06, 0.12, r.y));
    }, null, 1, bandCut(headC, hatLo, hi), mat);
    if (beanie) { // folded cuff
      const cuffHi = hatLo.map(([a, v]) => [a, v + 0.03]);
      shell(i => { if (!capCand(i)) return 0; const r = rel(i); return r.y < lerpTable(cuffHi, r.a) + 0.01 ? 1 : 0; }, () => hairT + 0.0125,
        null, 1, bandCut(headC, hatLo, cuffHi), accM(AC, { r: 0.92, tex: 'rib', bump: 2.5 }));
      const pc = new T.Vector3(cx, top + 0.035, cz - 0.008);
      loft(10, 14, t => { const ph = t * PI, r = Math.sin(ph) * 0.026 + 0.0004, y = Math.cos(ph) * 0.024; return u => pc.clone().add(new T.Vector3(Math.cos(u * 2 * PI) * r, y, Math.sin(u * 2 * PI) * r)); },
        H1, null, accM(AC.clone().offsetHSL(0, 0, 0.06), { r: 1, tex: 'knit', bump: 4 }));
    }
    if (isCap) {
      const back = acc.head === 'capback', th0 = back ? PI : 0, span = 0.95;
      const yb = eye.y + lerpTable(hatLo, back ? 1 : 0) + 0.004, Rb = radii(headOk, yb, 0.006);
      const L = 0.072, T2 = 0.0032;
      loft(16, 24, t => {
        const th = th0 + (t - 0.5) * 2 * span, e = Math.abs(t - 0.5) * 2, len = 0.006 + L * Math.pow(Math.cos((t - 0.5) * PI), 0.7);
        const dir = new T.Vector3(Math.sin(th), 0, Math.cos(th)), r0 = Rb(th > PI ? th - 2 * PI : th) + hairT + 0.0015;   // tucked under the crown
        const base = new T.Vector3(cx, yb, cz).addScaledVector(dir, r0);
        return u => {
          const q = u * 4, seg = Math.min(3, Math.floor(q)), f = q - seg;
          const v = seg === 0 ? f : seg === 1 ? 1 : seg === 2 ? 1 - f : 0, low = seg === 0 ? 0 : seg === 1 ? f : seg === 2 ? 1 : 1 - f;
          return base.clone().addScaledVector(dir, v * len).add(new T.Vector3(0, (-0.013 * v * len / L - 0.004 * v * v - 0.014 * e * e * v) * (back ? -0.4 : 1) - low * T2, 0));
        };
      }, H1, null, accM(AC, { r: 0.65, tex: 'twill', bump: 0.6 }));
      const bc = new T.Vector3(cx, top + hairT + 0.003, cz - 0.004); // top button, seated on the crown
      loft(6, 10, t => { const ph = t * PI * 0.5, r = Math.sin(ph) * 0.006 + 0.0003; return u => bc.clone().add(new T.Vector3(Math.cos(u * 2 * PI) * r, Math.cos(ph) * 0.004, Math.sin(u * 2 * PI) * r)); }, H1, null, accM(AC, { r: 0.6 }));
    }
  }

  // ---- eyewear
  const eLp = bpos(eL), eRp = bpos(eR), ex = Math.abs(eLp.x - cx);
  const maxZ = (fx, fy, dx, dy) => { let z = -9; for (let i = 0; i < n; i++) if (owner[i] === hB && Math.abs(P[i * 3] - fx) < dx && Math.abs(P[i * 3 + 1] - fy) < dy) z = Math.max(z, P[i * 3 + 2]); return z; };
  const earSide = s => EARS[s] || { p: new T.Vector3(cx + s * 0.072, eye.y - 0.026, cz - 0.045), xm: 0.08, top: eye.y };
  if (acc.eyes !== 'none') {
    const zf = Math.max(maxZ(eLp.x, eye.y, 0.016, 0.012), maxZ(eRp.x, eye.y, 0.016, 0.012));
    const zb = maxZ(cx, eye.y, 0.007, 0.008);
    const zl = zf + 0.013, sideR = radii(headOk, eye.y + 0.004, 0.006);
    const frameMat = accM(acc.eyes === 'glasses' ? AC : DARK, { r: 0.35, cc: 0.6 });
    const arm = s => { // temple arm from the hinge back over the ear
      const E = earSide(s), hingeX = cx + s * (ex + 0.03);
      tube(t => {
        const z = zl - 0.006 + (E.p.z - 0.012 - (zl - 0.006)) * Math.min(1, t / 0.82);
        const side = sideR(s * PI / 2) + 0.004;
        const x = cx + s * Math.max(Math.abs(hingeX - cx) * (1 - t) + side * t, side * smooth01(0, 0.4, t));
        const yEar = Math.min(eye.y + 0.006, E.top + 0.003), y = (t < 0.82 ? eye.y + 0.006 + (yEar - eye.y - 0.006) * smooth01(0.3, 0.82, t) : yEar - (t - 0.82) / 0.18 * 0.022);
        return new T.Vector3(x, y, t > 0.82 ? E.p.z - 0.012 - (t - 0.82) / 0.18 * 0.012 : z);
      }, 0.0015, 24, new T.Vector3(0, 1, 0), H1, frameMat, 6);
    };
    if (acc.eyes === 'sport') { // one wraparound mirrored lens
      const faceR = radii(i => owner[i] === hB && rel(i).z > -0.03, eye.y - 0.002, 0.02);
      const lensMat = accM(AC, { r: 0.08, m: 0.75, irid: true, op: 0.9, env: 1.6 });
      loft(10, 30, t => u => {
        const th = (u - 0.5) * 2.5, y0 = eye.y - 0.021 + 0.012 * Math.exp(-((th / 0.2) ** 2)) + 0.006 * th * th, y1 = eye.y + 0.021 - 0.005 * th * th;
        let r = 0; for (let k = -2; k <= 2; k++) r = Math.max(r, faceR(th + k * 0.05));
        r += 0.0075;
        return new T.Vector3(cx + Math.sin(th) * r, y0 + (y1 - y0) * t, cz + Math.cos(th) * r);
      }, H1, null, lensMat);
      arm(1); arm(-1);
    } else {
      const shades = acc.eyes === 'shades', w = shades ? 0.0255 : 0.0225, h = shades ? 0.0185 : 0.0145;
      const lensMat = shades ? accM(0x0d0f14, { r: 0.05, m: 0.6, op: 0.88, env: 1.5 }) : accM(0xffffff, { r: 0.02, op: 0.14, env: 1.4 });
      const outline = (s, t) => { // rounded rectangle (superellipse) around the eye
        const ang = t * 2 * PI, c = Math.cos(ang), sn = Math.sin(ang), p = shades ? 0.45 : 0.6;
        const x = cx + s * (ex + 0.002) + w * Math.sign(c) * Math.abs(c) ** p, y = eye.y - 0.002 + h * Math.sign(sn) * Math.abs(sn) ** p - (shades ? 0.004 * Math.max(0, -sn) * Math.abs(c) : 0);
        const out = Math.max(0, s * (x - cx) - ex);
        return new T.Vector3(x, y, zl - 6 * out * out);
      };
      [1, -1].forEach(s => {
        tube(t => outline(s, t), shades ? 0.0019 : 0.0012, 48, new T.Vector3(0, 0, 1), H1, frameMat, 8);
        const ring = [], idx = [], c = new T.Vector3(cx + s * (ex + 0.002), eye.y - 0.002, zl);
        ring.push(c.x, c.y, c.z);
        for (let k = 0; k < 40; k++) { const q = outline(s, k / 40); ring.push(q.x, q.y, q.z); idx.push(0, 1 + k, 1 + ((k + 1) % 40)); }
        rigid(ring, idx, hB, lensMat);
        arm(s);
      });
      const zBr = Math.max(zl, zb + 0.004); // bridge over the nose
      tube(t => new T.Vector3(cx + (t - 0.5) * 2 * (ex + 0.002 - w * 0.92), eye.y + 0.006 + 0.003 * Math.sin(t * PI), zl + (zBr - zl) * Math.sin(t * PI)), shades ? 0.0018 : 0.0012, 12, new T.Vector3(0, 0, 1), H1, frameMat, 6);
    }
  }

  // ---- headphones / earbuds
  if (acc.ears === 'headphones') {
    const cupMat = accM(AC, { r: 0.4, cc: 0.5 }), padMat = accM(DARK, { r: 0.85 });
    const hairTop = { none: 0.002, buzz: 0.002, crop: 0.016, curls: 0.03, tied: 0.008, bun: 0.008, long: 0.012 }[style] ?? 0.01;
    const yTop = top + hairTop + (hatLo && acc.head !== 'headband' ? 0.002 : 0) - 0.002;
    const sides = [1, -1].map(s => ({ s, E: earSide(s) }));
    sides.forEach(({ s, E }) => {
      const xin = cx + s * (E.xm + 0.006), c = new T.Vector3(xin, E.p.y, E.p.z);
      loft(10, 24, t => { // cushion ring
        const ang = t * 2 * PI, cc = c.clone().add(new T.Vector3(0, Math.sin(ang) * 0.034, Math.cos(ang) * 0.026));
        return u => cc.clone().add(new T.Vector3(s * (0.007 + Math.cos(u * 2 * PI) * 0.0075), 0, 0)).addScaledVector(new T.Vector3(0, Math.sin(ang), Math.cos(ang)), Math.sin(u * 2 * PI) * 0.0075);
      }, H1, null, padMat);
      loft(12, 28, t => { // cup: cylinder with a domed outer face
        const x = 0.012 + 0.02 * Math.min(1, t * 1.4), r = t < 0.7 ? 1 : Math.cos((t - 0.7) / 0.3 * PI * 0.5) + 0.012;
        return u => c.clone().add(new T.Vector3(s * x, Math.sin(u * 2 * PI) * r * 0.042, Math.cos(u * 2 * PI) * r * 0.033));
      }, H1, null, cupMat);
    });
    const zc = (sides[0].E.p.z + sides[1].E.p.z) / 2, yc = (sides[0].E.p.y + sides[1].E.p.y) / 2 + 0.04;
    const ax = Math.max(sides[0].E.xm, sides[1].E.xm) + 0.024, by = yTop - yc;
    tube(t => { const ph = PI * (0.04 + 0.92 * t); return new T.Vector3(cx - Math.cos(ph) * ax, yc + Math.sin(ph) * by, zc); },
      t => 0.0055 + 0.002 * Math.sin(t * PI), 40, new T.Vector3(0, 0, 1), H1, cupMat, 10);
  } else if (acc.ears === 'buds') {
    const budMat = accM(AC, { r: 0.25, cc: 0.8 });
    [1, -1].forEach(s => {
      const E = earSide(s), c = new T.Vector3(cx + s * (E.xm - 0.01), E.p.y + 0.003, E.p.z + 0.011);
      loft(8, 12, t => { const ph = t * PI, r = Math.sin(ph) * 0.0068 + 0.0003; return u => c.clone().add(new T.Vector3(Math.cos(ph) * 0.0065 * s, Math.sin(u * 2 * PI) * r, Math.cos(u * 2 * PI) * r)); }, H1, null, budMat);
      tube(t => c.clone().add(new T.Vector3(s * 0.005, -0.003 - 0.014 * t, 0.003 * t)), 0.0022, 6, new T.Vector3(1, 0, 0), H1, budMat, 8);
    });
  }

  // ---- neck chain
  if (acc.neck === 'chain') {
    const n1 = bi('neck01'), nb = bpos(n1), body = new Set([n1, ...nkB, chB, bi('clavicleL'), bi('clavicler'), bi('clavicleR'), bi('breastL'), bi('breastR'), bi('spine02')].filter(k => k >= 0));
    const ok = i => body.has(owner[i]);
    const ny = nb.y - 0.012, samples = 48, pts = [];
    for (let s = 0; s <= samples; s++) {
      const ph = s / samples * 2 * PI, drop = Math.pow((1 + Math.cos(ph)) / 2, 1.6), y = ny - 0.075 * drop;
      const R = radii(ok, y, 0.006, nb.x, nb.z - 0.005);
      pts.push(new T.Vector3(nb.x + Math.sin(ph) * (R(ph) + 0.004), y, nb.z - 0.005 + Math.cos(ph) * (R(ph) + 0.004)));
    }
    tube(t => pts[Math.round(t * samples)], 0.003, samples, new T.Vector3(0, 1, 0), t => { const d = Math.pow((1 + Math.cos(t * 2 * PI)) / 2, 1.6); return d > 0.5 ? [[chB, 1]] : [[n1, 1 - d], [chB, d]]; },
      accM(GOLD, { r: 0.22, m: 1, tex: 'links', bump: 3 }), 8);
    // pendant: a small gold tag on a ring, resting on the chest
    const low = pts[0], pc = low.clone().add(new T.Vector3(0, -0.017, 0.003)), gm = accM(GOLD, { r: 0.18, m: 1, cc: 0.5 });
    tube(t => low.clone().add(new T.Vector3(0, -0.0035 - Math.sin(t * 2 * PI) * 0.0035, Math.cos(t * 2 * PI) * 0.0035 + 0.002)), 0.0011, 16, new T.Vector3(1, 0, 0), () => [[chB, 1]], gm, 6);
    const plate = (t, k = 1) => { const a2 = t * 2 * PI, c = Math.cos(a2), sn = Math.sin(a2); return pc.clone().add(new T.Vector3(0.0075 * k * Math.sign(c) * Math.abs(c) ** 0.5, 0.0115 * k * Math.sign(sn) * Math.abs(sn) ** 0.5, 0)); };
    tube(t => plate(t), 0.0013, 32, new T.Vector3(0, 0, 1), () => [[chB, 1]], gm, 6);
    const ring = [pc.x, pc.y, pc.z + 0.0012], idx = [];
    for (let k = 0; k < 32; k++) { const q = plate(k / 32); ring.push(q.x, q.y, q.z + 0.0012); idx.push(0, 1 + k, 1 + ((k + 1) % 32)); }
    rigid(ring, idx, chB, gm);
  }

  // ---- limbs: bands in each limb's own frame (y = along the limb), cut per pixel
  const limbFrame = (o, d) => {
    const e1 = new T.Vector3().crossVectors(d, Math.abs(d.y) > 0.9 ? new T.Vector3(1, 0, 0) : new T.Vector3(0, 1, 0)).normalize(), e2 = new T.Vector3().crossVectors(e1, d).normalize();
    return { o, d, e1, e2, at: i => { const v = new T.Vector3(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]).sub(o); return [v.dot(e1), v.dot(d), v.dot(e2)]; } };
  };
  const zero = new T.Vector3();
  const side = s => (s > 0 ? 'l' : 'r');
  const wristOf = s => {
    const w = bi('wrist' + side(s)), la = bi('lowerarm02' + side(s)), la1 = bi('lowerarm01' + side(s));
    if (w < 0 || la < 0) return null;
    const o = bpos(w), d = o.clone().sub(bpos(la)).normalize();
    // back of the hand faces away from the body in the rest pose
    const sp = bpos(bi('finger5-1' + side(s))).sub(bpos(bi('finger2-1' + side(s))));
    let dorsal = new T.Vector3().crossVectors(d, sp).normalize(); if (dorsal.x * s < 0) dorsal.negate();
    const F = limbFrame(o, d), e2 = dorsal.sub(d.clone().multiplyScalar(dorsal.dot(d))).normalize(), e1 = new T.Vector3().crossVectors(d, e2).normalize();
    F.e1 = e1; F.e2 = e2;
    return { F, set: new Set([w, la, la1]), w };
  };
  const wristBand = (s, t0, t1, th, mat, faceOnly = false) => {
    const W = wristOf(s); if (!W) return;
    const lo = faceOnly ? [[0, t0 - 0.003], [0.18, t0 - 0.003], [0.26, 9], [1, 9]] : t0, hi = faceOnly ? [[0, t1 + 0.003], [0.18, t1 + 0.003], [0.26, -9], [1, -9]] : t1;
    shell(i => { if (!W.set.has(owner[i])) return 0; const v = W.F.at(i); return v[1] > t0 - 0.008 && v[1] < t1 + 0.008 ? 1 : 0; }, () => th, null, 1, bandCut(zero, lo, hi), mat, W.F.at);
  };
  if (acc.wrist === 'watch' || acc.wrist === 'both') {
    wristBand(1, -0.04, -0.02, 0.0026, accM(acc.color === 'black' ? DARK : AC, { r: 0.6 }));
    wristBand(1, -0.044, -0.016, 0.0058, accM(METAL, { r: 0.3, m: 1 }), true);                                       // case
    wristBand(1, -0.0415, -0.0185, 0.0076, accM(0x07080b, { r: 0.05, cc: 1, em: 0xFF7A1A, emi: 0.07 }), true);       // screen
  }
  if (acc.wrist === 'bands' || acc.wrist === 'both') {
    const bm = accM(AC, { r: 0.95, tex: 'terry', bump: 1.6 });
    if (acc.wrist === 'bands') wristBand(1, -0.06, -0.014, 0.0055, bm);
    wristBand(-1, -0.06, -0.014, 0.0055, bm);
  }
  if (acc.hands === 'gloves') {
    [1, -1].forEach(s => {
      const W = wristOf(s); if (!W) return;
      const hand = new Set([W.w, ...[1, 2, 3, 4].map(k => bi('metacarpal' + k + side(s))), ...[2, 3, 4, 5].map(k => bi('finger' + k + '-1' + side(s))), bi('finger1-1' + side(s)), bi('finger1-2' + side(s))].filter(k => k >= 0));
      const gm = accM(AC, { r: 0.6, tex: 'grip', bump: 1.2 });
      shell(i => ((hand.has(owner[i]) || W.set.has(owner[i])) && W.F.at(i)[1] > -0.026 ? 1 : 0), () => 0.0024, null, 1, bandCut(zero, -0.022, 0.098), gm, W.F.at);
      shell(i => { if (!W.set.has(owner[i]) && !hand.has(owner[i])) return 0; const v = W.F.at(i); return v[1] > -0.04 && v[1] < 0.004 ? 1 : 0; }, () => 0.0042, null, 1,
        bandCut(zero, -0.032, -0.004), accM(DARK, { r: 0.7, tex: 'terry', bump: 0.8 }), W.F.at);
    });
  }
  if (acc.waist === 'belt') {
    const tb = new Set(['spine05', 'spine04', 'spine03', 'spine02'].map(bi).filter(k => k >= 0));
    const s4 = bpos(bi('spine04')), s3 = bpos(bi('spine03')), yMid = (s4.y + s3.y) / 2 + (male ? 0.008 : 0.028);
    let tx = 0, tz = 0, tc = 0;
    for (let i = 0; i < n; i++) if (tb.has(owner[i]) && Math.abs(P[i * 3 + 1] - yMid) < 0.01) { tx += P[i * 3]; tz += P[i * 3 + 2]; tc++; }
    const tC = new T.Vector3(tc ? tx / tc : 0, 0, tc ? tz / tc : s4.z);
    const lo = [[0, yMid - 0.032], [0.35, yMid - 0.04], [1, yMid - 0.05]], hi = [[0, yMid + 0.032], [0.35, yMid + 0.045], [1, yMid + 0.052]];
    shell(i => (tb.has(owner[i]) && P[i * 3 + 1] > yMid - 0.065 && P[i * 3 + 1] < yMid + 0.065 ? 1 : 0), () => 0.0085, null, 1,
      bandCut(tC, lo, hi), accM(AC, { r: 0.42, cc: 0.35, tex: 'leather', bump: 0.8 }), i => [P[i * 3] - tC.x, P[i * 3 + 1], P[i * 3 + 2] - tC.z].map((v, k) => v + [tC.x, 0, tC.z][k]));
    let zf = -9; for (let i = 0; i < n; i++) if (tb.has(owner[i]) && Math.abs(P[i * 3] - tC.x) < 0.012 && Math.abs(P[i * 3 + 1] - yMid) < 0.012) zf = Math.max(zf, P[i * 3 + 2]);
    const bc = new T.Vector3(tC.x, yMid, zf + 0.012), bw = 0.026, bh = 0.03;
    tube(t => { const a2 = t * 2 * PI, c = Math.cos(a2), sn = Math.sin(a2); return bc.clone().add(new T.Vector3(bw * Math.sign(c) * Math.abs(c) ** 0.35, bh * Math.sign(sn) * Math.abs(sn) ** 0.35, 0)); },
      0.0032, 40, new T.Vector3(0, 0, 1), () => [[bi('spine04'), 1]], accM(METAL, { r: 0.25, m: 1 }), 8);
  }
  if (acc.knees === 'sleeves') {
    [1, -1].forEach(s => {
      const k = bi('lowerleg01' + side(s)), u2 = bi('upperleg02' + side(s)), l2 = bi('lowerleg02' + side(s)), u1 = bi('upperleg01' + side(s));
      if (k < 0 || u2 < 0) return;
      const o = bpos(k), d = bpos(u2).sub(bpos(l2)).normalize(), F = limbFrame(o, d), set = new Set([k, u2, l2, u1]);
      shell(i => { if (!set.has(owner[i])) return 0; const v = F.at(i); return Math.abs(v[1]) < 0.11 ? 1 : 0; }, () => 0.0045, null, 1,
        bandCut(zero, -0.085, 0.08), accM(AC, { r: 0.75, tex: 'neoprene', bump: 0.7 }), F.at);
      const cuff = accM(AC.clone().offsetHSL(0, 0, 0.04), { r: 0.9, tex: 'rib', bump: 1.6 });
      [[-0.085, -0.072], [0.067, 0.08]].forEach(([a, b]) => shell(i => { if (!set.has(owner[i])) return 0; const v = F.at(i); return v[1] > a - 0.01 && v[1] < b + 0.01 ? 1 : 0; }, () => 0.006, null, 1, bandCut(zero, a, b), cuff, F.at));
    });
  }
}

/** Garment mask on the model for the chosen training wear (heights relative to the model). */
function glbCloth(glb, look) {
  const pants = look.bottoms !== 'shorts';
  const tee = look.frame === 'f' || look.top !== 'none';
  glb.mats.forEach(({ mesh, Y, X, Z, NX, NZ, part, tArm, H }) => {
    const cl = mesh.geometry.attributes.aCloth, top = mesh.geometry.attributes.aTop, ten = mesh.geometry.attributes.aTen;
    const waist = H * 0.595, hem = pants ? H * 0.055 : H * 0.39;
    const nk = glb.neck || new T.Vector3(0, H * 0.85, 0);
    const neckLow = nk.y - 0.035, sleeve = 0.15;
    for (let i = 0; i < Y.length; i++) {
      const y = Y[i], c = part[i];
      const crew = Math.max(neckLow - y, Math.min(Math.hypot(X[i] - nk.x, Z[i] - nk.z) - (Z[i] < nk.z ? 0.058 : 0.085), neckLow + 0.04 - y)); // crew neck, higher at the back so the traps are covered
      let dShirt = -1, dPants = -0.05;
      if (c === 1) { dShirt = tee ? Math.min(y - waist, crew) : -1; dPants = Math.min(waist - y, y - hem); }
      else if (c === 2) dPants = Math.min(waist - y, y - hem);
      else if (c === 3) dShirt = tee ? sleeve - tArm[i] : -1;
      else if (c === 4) dShirt = tee ? Math.min(y - waist, crew) : -1;
      cl.array[i] = Math.max(dShirt, dPants);
      top.array[i] = dShirt > dPants ? 1 : 0;
      // side stripes on the legs, logo on the left chest
      let t = 0;
      if (c === 2 && pants) { const o = NX[i] * Math.sign(X[i]); t = 0.5 * Math.min(1, Math.max(0, (o - 0.86) / 0.08)); }
      if (tee && c === 1 && NZ[i] > 0.3 && Math.hypot(X[i] - 0.085, y - (nk.y - 0.15)) < 0.014) t = 1;
      ten.array[i] = t;
    }
    cl.needsUpdate = top.needsUpdate = ten.needsUpdate = true;
  });
}

let scratchObj = null;
const scratch = () => scratchObj || (scratchObj = { q: new T.Quaternion(), qp: new T.Quaternion(), v: new T.Vector3(), v2: new T.Vector3() });

let flatS = null;
const flatScratch = () => flatS || (flatS = { o: new T.Vector3(), i: new T.Vector3(), p: new T.Vector3(), a: new T.Vector3(), b: new T.Vector3(), c: new T.Vector3(), m: new T.Matrix4(), q0: new T.Quaternion(), q1: new T.Quaternion(), q2: new T.Quaternion() });
/** Drive the model's bones from the procedural rig (world-space rotation retargeting). */
function retargetGLB() {
  const glb = E.glb;
  if (!glb || !E.B) return;
  const { q, qp, v, v2 } = scratch();
  E.B.root.updateMatrixWorld(true);
  glb.model.updateMatrixWorld(true);
  // hips follow the rig's pelvis (squat depth, push-up plank, pull-up lift), scaled to the model's leg length
  const k = glb.hipsRestModel.y / 0.98;
  E.B.pelvis.getWorldPosition(v);
  E.stage.worldToLocal(v);
  v.sub(v2.set(0, 0.98, 0)).multiplyScalar(k).add(glb.hipsRestModel);
  E.stage.localToWorld(v);
  const hb = glb.hips.bone;
  hb.position.copy(hb.parent.worldToLocal(v));
  glb.map.forEach(m => {
    const b = m.bone;
    E.B[m.seg].getWorldQuaternion(q);       // rig segment, world
    q.multiply(m.A).multiply(m.qRest);       // → model bone target, world
    if (m.clav) { // collarbones drop when the arms hang down (and rise with them overhead)
      const sd = m.side || 'L', abd = E.J.elev ? E.J.elev[sd === 'L' ? 0 : 1] : Math.abs(E.J[`sh${sd}`][2]);
      const drop = (abd <= 1.3 ? 0.24 * (1 - abd / 1.3) : 0) - (E.J.shrug || 0); // overhead: shrug the collarbones so the shoulder doesn't fold
      q.premultiply(qClav.setFromAxisAngle(AXIS_Z, sd === 'L' ? -drop : drop));
    }
    b.parent.getWorldQuaternion(qp);
    b.quaternion.copy(qp.invert().multiply(q));
    b.updateMatrixWorld(true);
  });
  findPalms(glb);
  // wrist curls: the hand bends at the wrist, round the line of the knuckles
  if (glb.palmBones) glb.palmBones.forEach((h, k) => {
    const a = E.J[k ? 'hdR' : 'hdL'][0], b = h.hd; if (!b || !b.userData.restQ || (Math.abs(a) < 0.01 && !h.bent)) return;
    h.bent = Math.abs(a) >= 0.01; b.quaternion.copy(b.userData.restQ); b.updateMatrixWorld(true);
    if (!h.bent || !h.p1) return;
    h.i1.getWorldPosition(v); h.p1.getWorldPosition(v2); v.sub(v2).normalize(); b.parent.getWorldQuaternion(qp).invert(); v.applyQuaternion(qp);
    b.quaternion.premultiply(q.setFromAxisAngle(v, k ? a : -a)); b.updateMatrixWorld(true);
  });
  // hands flat on the floor: fingers forward, palm down
  const fk = E.J.flatK || 0;
  if (glb.palmBones && fk > 0.02 && E.J.flatDir) glb.palmBones.forEach((h, k) => {
    const b = h.hd; if (!b || !h.i1 || !h.p1 || !b.userData.restQ) return;
    b.quaternion.copy(b.userData.restQ); b.updateMatrixWorld(true);
    const S = flatScratch(); b.getWorldPosition(S.o); h.i1.getWorldPosition(S.i); h.p1.getWorldPosition(S.p);
    const along = S.a.copy(S.i).add(S.p).multiplyScalar(0.5).sub(S.o).normalize(), across = S.b.copy(S.p).sub(S.i).normalize(), n = S.c.crossVectors(along, across).normalize(); across.crossVectors(n, along);
    S.m.makeBasis(along, across, n); S.q0.setFromRotationMatrix(S.m);
    const d = E.J.flatDir, to = S.a.set(k ? -d[0] : d[0], d[1], d[2]).normalize(), side = S.b.set(k ? -1 : 1, 0, 0); if (d[2] < 0) side.negate();
    const up = S.c.crossVectors(to, side).normalize(); side.crossVectors(up, to); S.m.makeBasis(to, side, up); S.q1.setFromRotationMatrix(S.m); E.stage.getWorldQuaternion(S.q2); S.q1.premultiply(S.q2);
    S.q1.multiply(S.q0.invert());                                            // turn, in the world
    b.getWorldQuaternion(S.q0); S.q1.multiply(S.q0); b.parent.getWorldQuaternion(S.q2); S.q1.premultiply(S.q2.invert());
    b.quaternion.slerp(S.q1, fk); b.updateMatrixWorld(true); h.bent = true;
  });
  // hands: relaxed curl at rest, closed grip when holding a bar or dumbbell
  const want = poseInfo(state.pose).grip ? 1 : E.J.flat ? 0.04 : 0.32;
  glb.grip = (glb.grip ?? want) + (want - (glb.grip ?? want)) * (E.snap ? 1 : 0.12);
  const fq = scratch().qp;
  glb.fingers.forEach(f => {
    const amt = glb.grip * (f.thumb ? 0.5 : [0, 0.5, 1.15, 0.9][Math.min(3, f.seg)] || 0.8);
    fq.setFromAxisAngle(FINGER_AXIS, FINGER_SIGN * amt);
    f.bone.quaternion.copy(f.rest).multiply(fq);
  });
  glb.model.updateMatrixWorld(true);
}

/* =========================================================
   BIOMECHANICS
   ========================================================= */

/** Two-bone IK: bend at the middle joint and the upper bone's offset from the target line. */
function ik2(a, b, d) {
  d = clamp(d, Math.abs(a - b) + 1e-3, a + b - 1e-4);
  const c = Math.acos(clamp((a * a + b * b - d * d) / (2 * a * b), -1, 1));
  const u = Math.asin(clamp((b * Math.sin(c)) / d, -1, 1));
  return { bend: PI - c, u };
}

function blankPose() {
  const J = { root: [0, 0, 0], rootR: [0, 0, 0], breath: 0, bar: 0 };
  BONES.forEach(b => { J[b] = [0, 0, 0]; });
  return J;
}

/**
 * Legs with planted feet. hf = thigh angle forward of vertical (world), kb = knee bend,
 * tilt = pelvis pitch. Moves the root so the ankles stay put.
 */
function plantLegs(J, hf, kb, abd = 0.05, tilt = 0, side = 'both') {
  ['L', 'R'].forEach(s => {
    if (side !== 'both' && side !== s) return;
    const k = s === 'L' ? 1 : -1;
    J[`hip${s}`] = [-hf - tilt, 0, k * abd];
    J[`kn${s}`] = [kb, 0, 0];
    J[`an${s}`] = [hf - kb, 0, -k * abd];
  });
  const { thigh: Tl, shin: Sl } = SEG;
  const vert = (Tl * Math.cos(hf) + Sl * Math.cos(hf - kb)) * Math.cos(abd);
  const fwd = Tl * Math.sin(hf) + Sl * Math.sin(hf - kb);
  J.root[1] += vert - (Tl + Sl);
  J.root[2] -= fwd;
}

/** Arm in the frontal plane reaching a point (dx outward, dy up) from the shoulder. */
function frontalReach(J, side, dx, dy) {
  const k = side === 'L' ? 1 : -1;
  const d = Math.hypot(dx, dy);
  const { bend, u } = ik2(SEG.upper, SEG.grip, d);
  const abd = Math.atan2(dx, -dy) - u;
  J[`sh${side}`] = [0, k * PI / 2, k * abd];
  J[`el${side}`] = [-bend, 0, 0];
}

/** Compute the target joint state for a pose at rep phase p (0–1) and time t (s). */
function computePose(name, p, t, F, rep = 0) {
  const J = blankPose();
  const m = smooth(p);
  const s = Math.sin(p * 2 * PI);
  const br = Math.sin(t * 1.7);
  const shY = 0.98 + 0.1 + 0.18 + 0.25; // shoulder joint height at rest
  const relaxed = (abd = 0.15, bend = 0.2) => {
    J.shL = [0.03, 0, abd]; J.shR = [0.03, 0, -abd];
    J.elL = [-bend, 0, 0]; J.elR = [-bend, 0, 0];
  };
  J.breath = br;
  if (poseMove(J, name, p, t, F, rep, SEG)) return J;
  name = String(name).split(/[:|]/)[0];

  switch (name) {
    case 'idle': {
      relaxed(0.2 + br * 0.012, 0.2);
      plantLegs(J, 0.02, 0.04, 0.06);
      J.chest = [-0.04 + br * 0.015, 0, 0];
      J.head = [0.02, Math.sin(t * 0.4) * 0.08, 0];
      J.pelvis = [0, Math.sin(t * 0.35) * 0.03, Math.sin(t * 0.5) * 0.012];
      break;
    }
    case 'ready': {
      relaxed(0.2, 0.5);
      plantLegs(J, 0.28, 0.5, 0.1);
      J.spine = [0.12, 0, 0];
      J.chest = [br * 0.015, 0, 0];
      break;
    }
    case 'rest': {
      relaxed(0.13, 0.12);
      plantLegs(J, 0.02, 0.05, 0.06);
      J.spine = [0.05, 0, 0];
      J.chest = [-0.02 + br * 0.05, 0, 0];
      J.neck = [0.12, 0, 0];
      J.breath = br * 2.2;
      break;
    }
    case 'victory': {
      // power stance: arms out and down with fists clenched, chest proud. Keeping the arms below shoulder
      // height stops the shoulders creasing (raised arms folded the 3D model's shoulder skin)
      J.shL = [-0.12, 0, 0.62 + br * 0.03]; J.shR = [-0.12, 0, -0.62 - br * 0.03];
      J.elL = [-0.75, 0, 0]; J.elR = [-0.75, 0, 0];
      plantLegs(J, 0.03, 0.06, 0.2);
      J.chest = [-0.12, 0, 0];
      J.neck = [-0.15, 0, 0];
      J.root[1] += Math.abs(Math.sin(t * 2.2)) * 0.015;
      break;
    }
    case 'squat': {
      plantLegs(J, 0.12 + 1.38 * m, 0.18 + 1.85 * m, 0.1 + 0.08 * m);
      J.spine = [0.12 + 0.42 * m, 0, 0];
      J.shL = [-0.62, -0.42, 0.05]; J.shR = [-0.62, 0.42, -0.05];
      J.elL = [-2.05, 0, 0]; J.elR = [-2.05, 0, 0];
      J.neck = [-0.3 * m, 0, 0];
      break;
    }
    case 'lunge': {
      const lead = rep % 2 === 0 ? 'L' : 'R';
      const back = lead === 'L' ? 'R' : 'L';
      // front leg carries the body; the rear leg reaches back so its toes stay on the floor
      plantLegs(J, 0.18 + 1.0 * m, 0.2 + 1.35 * m, 0.06, 0, lead);
      const kb = lead === 'L' ? 1 : -1;
      const hipY = 0.98 - 0.04 + J.root[1];
      const dz = 0.32 + 0.3 * m, dy = Math.max(0.2, hipY - 0.07);   // toes behind and on the floor
      const { bend, u } = ik2(SEG.thigh, SEG.shin, Math.hypot(dz, dy));
      const th = Math.atan2(dz, dy) - u;                              // thigh angle back from vertical
      J[`hip${back}`] = [th, 0, -kb * 0.05];
      J[`kn${back}`] = [bend, 0, 0];
      J[`an${back}`] = [-0.9 - 0.3 * m, 0, 0];                         // up on the toes
      relaxed(0.12, 0.12);
      J.spine = [-0.04, 0, 0];
      break;
    }
    case 'hinge': {
      const tilt = 0.12 + 1.08 * m;
      plantLegs(J, 0.06 + 0.1 * m, 0.16 + 0.18 * m, 0.08, tilt);
      J.pelvis = [tilt, 0, 0];
      J.spine = [-0.06, 0, 0];
      J.chest = [-0.14, 0, 0];                                  // flat back: chest up, no rounding
      const total = tilt - 0.2;
      J.shL = [-total, 0, 0.12]; J.shR = [-total, 0, -0.12];
      J.elL = [-0.05, 0, 0]; J.elR = [-0.05, 0, 0];
      J.neck = [-0.25 * m, 0, 0];
      J.root[2] -= 0.12 * m;
      break;
    }
    case 'row': {
      const tilt = 0.95;
      plantLegs(J, 0.18, 0.4, 0.09, tilt);
      J.pelvis = [tilt, 0, 0];
      J.spine = [-0.06, 0, 0];
      J.chest = [-0.14, 0, 0];                                  // flat back: chest up, no rounding
      const total = tilt - 0.2;
      const pull = 1.25 * m;
      J.shL = [-total + pull, 0, 0.18]; J.shR = [-total + pull, 0, -0.18];
      J.elL = [-pull, 0, 0]; J.elR = [-pull, 0, 0];
      J.neck = [-0.3, 0, 0];
      J.root[2] -= 0.12;
      break;
    }
    case 'curl': {
      plantLegs(J, 0.03, 0.06, 0.08);
      J.shL = [-0.12 * m, 0, 0.09]; J.shR = [-0.12 * m, 0, -0.09];
      J.elL = [-(0.18 + 2.15 * m), 0, 0]; J.elR = [-(0.18 + 2.15 * m), 0, 0];
      J.chest = [-0.04, 0, 0];
      break;
    }
    case 'vpress': {
      plantLegs(J, 0.04, 0.08, 0.1);
      const dy = lerp(0.03, 0.54, m);
      frontalReach(J, 'L', 0.13, dy);
      frontalReach(J, 'R', 0.13, dy);
      J.chest = [-0.06, 0, 0];
      break;
    }
    case 'vpull': {
      const lift = 0.1 + 0.36 * m;
      J.root[1] += lift;
      J.bar = 1;
      const barDy = 0.68 - lift;
      frontalReach(J, 'L', 0.4 - F.sx, barDy);
      frontalReach(J, 'R', 0.4 - F.sx, barDy);
      J.hipL = [-0.25, 0, 0.03]; J.hipR = [-0.25, 0, -0.03];
      J.knL = [0.75, 0, 0]; J.knR = [0.75, 0, 0];
      J.anL = [0.35, 0, 0]; J.anR = [0.35, 0, 0];
      J.chest = [-0.12 * m, 0, 0];
      J.neck = [-0.15 * m, 0, 0];
      break;
    }
    case 'hpress': { // push-up: pivot on the toes, two-bone IK arms to the floor
      const reach = SEG.upper + SEG.grip;
      const hs = lerp(reach + 0.02, 0.27, m);       // shoulder height over the floor
      const Ls = shY - 0.02;                       // toes → shoulder along the body
      const alpha = Math.asin(clamp((hs - 0.08) / Ls, 0, 1));
      const beta = PI / 2 - alpha;
      J.rootR = [beta, 0, 0];
      J.root = [0, 0.08, -0.82];
      const { bend, u } = ik2(SEG.upper, SEG.grip, hs - 0.02);
      J.shL = [-(beta - u * 0.85), 0, 0.32]; J.shR = [-(beta - u * 0.85), 0, -0.32];
      J.elL = [-bend, 0, 0]; J.elR = [-bend, 0, 0];
      J.neck = [-0.1, 0, 0];
      break;
    }
    case 'hold': { // forearm plank with a breathing pulse
      const hs = SEG.upper + 0.05;
      const alpha = Math.asin((hs - 0.08) / (shY - 0.02));
      const beta = PI / 2 - alpha;
      J.rootR = [beta, 0, 0];
      J.root = [0, 0.08, -0.82];
      J.shL = [-beta, 0, 0.1]; J.shR = [-beta, 0, -0.1];
      J.elL = [-1.5, 0, 0]; J.elR = [-1.5, 0, 0];
      J.neck = [-0.12, 0, 0];
      J.breath = br * 1.6;
      break;
    }
    case 'crunch': { // lying on the back, knees bent, arms crossed
      J.rootR = [-PI / 2, 0, 0];
      J.root = [0, 0.11, 0.78];
      J.hipL = [-1.05, 0, 0.06]; J.hipR = [-1.05, 0, -0.06];
      J.knL = [1.9, 0, 0]; J.knR = [1.9, 0, 0];
      J.anL = [-0.75, 0, 0]; J.anR = [-0.75, 0, 0];
      J.spine = [0.08 + 0.36 * m, 0, 0];
      J.chest = [0.05 + 0.22 * m, 0, 0];
      J.neck = [0.15 + 0.2 * m, 0, 0];
      J.shL = [-0.6, -0.55, 0.1]; J.shR = [-0.6, 0.55, -0.1];
      J.elL = [-2.3, 0, 0]; J.elR = [-2.3, 0, 0];
      break;
    }
    case 'twist': { // standing rotation (wood-chop / Russian-twist pattern)
      plantLegs(J, 0.2, 0.36, 0.14);
      J.spine = [0.08, s * 0.4, 0];
      J.chest = [0, s * 0.3, s * 0.04];
      J.pelvis = [0, s * 0.12, 0];
      J.shL = [-1.2, -0.42, 0]; J.shR = [-1.2, 0.42, 0];
      J.elL = [-0.25, 0, 0]; J.elR = [-0.25, 0, 0];
      J.neck = [0, -s * 0.2, 0];
      break;
    }
    case 'cardio': { // running in place
      const sl = Math.max(0, s), sr = Math.max(0, -s);
      J.hipL = [-(0.1 + 0.85 * sl), 0, 0.05]; J.hipR = [-(0.1 + 0.85 * sr), 0, -0.05];
      J.knL = [0.2 + 1.4 * sl, 0, 0]; J.knR = [0.2 + 1.4 * sr, 0, 0];
      J.anL = [-0.3 * sl, 0, -0.05]; J.anR = [-0.3 * sr, 0, 0.05];
      J.shL = [0.55 * s, 0, 0.1]; J.shR = [-0.55 * s, 0, -0.1];
      J.elL = [-1.5, 0, 0]; J.elR = [-1.5, 0, 0];
      J.spine = [0.08, 0, 0];
      J.root[1] = -0.04 + Math.abs(s) * 0.05;
      break;
    }
    /* ---- poses that match the exercise in the session ---- */
    case 'jack': { // jumping jacks: feet jump out while the arms sweep overhead
      const a = m, hop = Math.max(0, Math.sin(p * 4 * PI));
      J.hipL = [0, 0, 0.06 + 0.3 * a]; J.hipR = [0, 0, -(0.06 + 0.3 * a)];
      J.knL = [0.1 + 0.12 * hop, 0, 0]; J.knR = [0.1 + 0.12 * hop, 0, 0];
      J.anL = [-0.05, 0, -(0.06 + 0.3 * a)]; J.anR = [-0.05, 0, 0.06 + 0.3 * a];
      J.shL = [0, 0, 0.2 + 2.6 * a]; J.shR = [0, 0, -(0.2 + 2.6 * a)];
      J.elL = [-0.12, 0, 0]; J.elR = [-0.12, 0, 0];
      J.root[1] = -0.012 - 0.06 * a + hop * 0.035;
      break;
    }
    case 'march':
    case 'carry': { // tall marching steps; a carry keeps the weights at the sides
      const sl = Math.max(0, s), sr = Math.max(0, -s), big = name === 'march' ? 1 : 0.55;
      J.hipL = [-(0.04 + 0.75 * big * sl), 0, 0.05]; J.hipR = [-(0.04 + 0.75 * big * sr), 0, -0.05];
      J.knL = [0.06 + 1.15 * big * sl, 0, 0]; J.knR = [0.06 + 1.15 * big * sr, 0, 0];
      J.anL = [-0.15 * sl, 0, -0.05]; J.anR = [-0.15 * sr, 0, 0.05];
      if (name === 'march') { J.shL = [0.45 * s, 0, 0.12]; J.shR = [-0.45 * s, 0, -0.12]; J.elL = [-0.9, 0, 0]; J.elR = [-0.9, 0, 0]; }
      else { J.shL = [0.02, 0, 0.17]; J.shR = [0.02, 0, -0.17]; J.elL = [-0.04, 0, 0]; J.elR = [-0.04, 0, 0]; J.chest = [-0.06, 0, 0]; }
      J.root[1] = -0.01 - 0.02 * Math.max(sl, sr);
      break;
    }
    case 'lraise': { // lateral raise
      plantLegs(J, 0.04, 0.08, 0.09);
      J.shL = [-0.08, 0, 0.14 + 1.36 * m]; J.shR = [-0.08, 0, -(0.14 + 1.36 * m)];
      J.elL = [-0.2, 0, 0]; J.elR = [-0.2, 0, 0];
      break;
    }
    case 'fraise': { // front raise
      plantLegs(J, 0.04, 0.08, 0.09);
      J.shL = [-(0.08 + 1.5 * m), 0, 0.1]; J.shR = [-(0.08 + 1.5 * m), 0, -0.1];
      J.elL = [-0.12, 0, 0]; J.elR = [-0.12, 0, 0];
      break;
    }
    case 'pullapart': { // band pull-apart: arms straight in front, pulled wide to the sides
      plantLegs(J, 0.04, 0.08, 0.09);
      J.shL = [-1.5 * (1 - m), 0, 0.12 + 1.35 * m]; J.shR = [-1.5 * (1 - m), 0, -(0.12 + 1.35 * m)];
      J.elL = [-0.08, 0, 0]; J.elR = [-0.08, 0, 0];
      J.chest = [-0.05 - 0.06 * m, 0, 0];
      break;
    }
    case 'triext': { // overhead triceps extension
      plantLegs(J, 0.04, 0.08, 0.09);
      J.shL = [-2.85, 0, 0.18]; J.shR = [-2.85, 0, -0.18];
      J.elL = [-(0.2 + 1.9 * m), 0, 0]; J.elR = [-(0.2 + 1.9 * m), 0, 0];
      J.chest = [-0.06, 0, 0];
      break;
    }
    case 'calf': { // calf raise: up onto the toes
      plantLegs(J, 0.03, 0.05, 0.09);
      J.anL[0] += 0.9 * m; J.anR[0] += 0.9 * m;
      J.root[1] += 0.1 * m;
      relaxed(0.14, 0.12);
      break;
    }
    case 'squathold': { // wall sit / deep squat hold: stay at the bottom and breathe
      const B = computePose('squat', 0.5, t, F, rep);
      Object.assign(J, B);
      J.breath = br * 1.6;
      break;
    }
    case 'lungehold': { // long stretch in a lunge, one arm reaching up
      Object.assign(J, computePose('lunge', 0.5, t, F, 0));
      J.shR = [-2.7, 0, -0.25 - 0.1 * br]; J.elR = [-0.1, 0, 0];
      J.spine = [-0.1, 0.25, 0];
      J.breath = br * 1.6;
      break;
    }
    case 'hang': { // dead hang from the bar
      Object.assign(J, computePose('vpull', 0, t, F, rep));
      J.root[1] -= 0.01 * br;
      break;
    }
    case 'kneeraise': { // hanging knee raise
      Object.assign(J, computePose('vpull', 0, t, F, rep));
      J.hipL = [-(0.2 + 1.55 * m), 0, 0.04]; J.hipR = [-(0.2 + 1.55 * m), 0, -0.04];
      J.knL = [0.35 + 1.5 * m, 0, 0]; J.knR = [0.35 + 1.5 * m, 0, 0];
      J.anL = [0.3, 0, 0]; J.anR = [0.3, 0, 0];
      J.spine = [0.25 * m, 0, 0];
      break;
    }
    case 'dip': { // dip: body upright, elbows bend straight back as the body lowers
      J.root[1] = 0.16 - 0.24 * m;
      J.shL = [0.12 + 0.95 * m, 0, 0.16]; J.shR = [0.12 + 0.95 * m, 0, -0.16];
      J.elL = [-(0.1 + 1.55 * m), 0, 0]; J.elR = [-(0.1 + 1.55 * m), 0, 0];
      J.hipL = [-0.3, 0, 0.04]; J.hipR = [-0.3, 0, -0.04];
      J.knL = [1.1, 0, 0]; J.knR = [1.1, 0, 0];
      J.anL = [0.35, 0, 0]; J.anR = [0.35, 0, 0];
      J.spine = [0.12 + 0.1 * m, 0, 0];
      break;
    }
    case 'climber': { // mountain climber: straight-arm plank, knees drive in turn
      Object.assign(J, computePose('hpress', 0, t, F, rep));
      const sl = Math.max(0, s), sr = Math.max(0, -s);
      J.hipL = [-(0.05 + 1.35 * sl), 0, 0.04]; J.hipR = [-(0.05 + 1.35 * sr), 0, -0.04];
      J.knL = [0.1 + 1.75 * sl, 0, 0]; J.knR = [0.1 + 1.75 * sr, 0, 0];
      break;
    }
    case 'bridge': { // glute bridge / hip thrust: on the back, hips drive up
      J.rootR = [-PI / 2, 0, 0];
      J.root = [0, 0.11 + 0.17 * m, 0.78];
      J.hipL = [-(1.05 - 0.85 * m), 0, 0.07]; J.hipR = [-(1.05 - 0.85 * m), 0, -0.07];
      J.knL = [1.9 - 0.25 * m, 0, 0]; J.knR = [1.9 - 0.25 * m, 0, 0];
      J.anL = [-0.75 + 0.55 * m, 0, 0]; J.anR = [-0.75 + 0.55 * m, 0, 0];
      J.spine = [-0.42 * m, 0, 0]; J.chest = [-0.12 * m, 0, 0]; J.neck = [0.35 * m, 0, 0];
      J.shL = [0.15 * m, 0, 0.18]; J.shR = [0.15 * m, 0, -0.18];
      J.elL = [-0.05, 0, 0]; J.elR = [-0.05, 0, 0];
      break;
    }
    case 'superman': { // face down, arms overhead; chest, arms and legs lift together
      J.rootR = [PI / 2 - 0.04, 0, 0];
      J.root = [0, 0.12, -0.86];
      J.spine = [-0.2 * m, 0, 0]; J.chest = [-0.18 * m, 0, 0]; J.neck = [-0.25 - 0.15 * m, 0, 0];
      J.shL = [-2.85 - 0.25 * m, 0, 0.3]; J.shR = [-2.85 - 0.25 * m, 0, -0.3];
      J.elL = [-0.05, 0, 0]; J.elR = [-0.05, 0, 0];
      J.hipL = [0.28 * m, 0, 0.05]; J.hipR = [0.28 * m, 0, -0.05];
      J.anL = [-0.6, 0, 0]; J.anR = [-0.6, 0, 0];
      break;
    }
    case 'allfours': { // cat-cow / child's pose: hands and knees, the spine rounds and arches
      const tb = PI / 2 - 0.75;                     // shoulders sit a little higher than hips
      J.rootR = [tb, 0, 0];
      J.root = [0, 0.1, -0.35];
      J.shL = [-(tb + 0.45), 0, 0.12]; J.shR = [-(tb + 0.45), 0, -0.12];
      J.elL = [-0.04, 0, 0]; J.elR = [-0.04, 0, 0];
      J.hipL = [-(tb - 0.05), 0, 0.08]; J.hipR = [-(tb - 0.05), 0, -0.08];
      J.knL = [1.55, 0, 0]; J.knR = [1.55, 0, 0];
      J.anL = [-0.6, 0, 0]; J.anR = [-0.6, 0, 0];
      J.spine = [0.2 * s, 0, 0]; J.chest = [0.16 * s, 0, 0]; J.neck = [-0.3 * s, 0, 0];
      break;
    }
    case 'burpee': { // stand → squat → plank → squat → jump with arms up
      const P = (n, q) => computePose(n, q, t, F, rep);
      const seq = [P('ready', 0), P('squat', 0.5), P('pushup|bodyweight', 0), P('squat', 0.5), P('jack', 0.5)];
      const x = p * 4, i = Math.min(3, Math.floor(x)), f = 0.5 - 0.5 * Math.cos((x - i) * PI);
      Object.assign(J, blendPose(seq[i], seq[i + 1], f));
      if (i === 3) J.root[1] += Math.sin(f * PI) * 0.12;
      break;
    }
    case 'broadjump': { // load the hips with arms swung back → explode up and forward, arms reach → soft landing
      const P = (n, q) => computePose(n, q, t, F, rep);
      const load = P('squat', 0.55); load.shL = [0.55, 0, 0.12]; load.shR = [0.55, 0, -0.12]; load.elL = [-0.15, 0, 0]; load.elR = [-0.15, 0, 0];
      const fly = P('ready', 0); fly.shL = [-2.4, 0, 0.15]; fly.shR = [-2.4, 0, -0.15]; fly.elL = [-0.1, 0, 0]; fly.elR = [-0.1, 0, 0];
      fly.hipL = [0.15, 0, 0.05]; fly.hipR = [0.15, 0, -0.05]; fly.anL = [0.35, 0, 0]; fly.anR = [0.35, 0, 0];
      const land = P('squat', 0.4); land.shL = [-1.1, 0, 0.15]; land.shR = [-1.1, 0, -0.15];
      const seq = [P('ready', 0), load, fly, land, P('ready', 0)], w = [0.3, 0.18, 0.22, 0.3];
      let x = p, i = 0; while (i < 3 && x > w[i]) { x -= w[i]; i++; }
      const f = 0.5 - 0.5 * Math.cos(Math.min(1, x / w[i]) * PI);
      Object.assign(J, blendPose(seq[i], seq[i + 1], f));
      if (i === 1) J.root[1] += f * 0.16; else if (i === 2) J.root[1] += (1 - f) * 0.16;   // airborne
      break;
    }
    case 'olift': { // snatch / clean & jerk: hinge → triple extension → catch → weight locked out overhead
      const P = (n, q) => computePose(n, q, t, F, rep);
      const seq = [P('hinge', 0.5), P('ready', 0), P('squat', 0.25), P('vpress', 0.5), P('hinge', 0.5)], w = [0.2, 0.15, 0.25, 0.4];   // q 0.5 = the bottom / top of each move
      seq[1].anL = [0.3, 0, 0]; seq[1].anR = [0.3, 0, 0];   // up on the toes at full extension
      let x = p, i = 0; while (i < 3 && x > w[i]) { x -= w[i]; i++; }
      const f = 0.5 - 0.5 * Math.cos(Math.min(1, x / w[i]) * PI);
      Object.assign(J, blendPose(seq[i], seq[i + 1], f));
      break;
    }
    default: relaxed();
  }
  return J;
}
/** Mix two poses (w = 0 → a, 1 → b). */
function blendPose(a, b, w) {
  const J = blankPose();
  if (w < 0.35 ? a.flat : w > 0.65 && b.flat) J.flat = a.flat || b.flat;
  ['shL', 'shR', 'hipL', 'hipR'].forEach(k => { b[k] = [...b[k]]; nearTurn(b[k], a[k]); });
  for (const k of Object.keys(J)) {
    if (k === 'flat') continue;
    if (Array.isArray(J[k])) J[k] = J[k].map((_, i) => lerp(a[k][i], b[k][i], w));
    else J[k] = lerp(a[k] || 0, b[k] || 0, w);
  }
  return J;
}

/* =========================================================
   FRAME LOOP
   ========================================================= */

function resize() {
  if (!E || !state.el) return;
  wake(600);
  const w = state.el.clientWidth, h = state.el.clientHeight;
  if (!w || !h) return;
  const dpr = E.mobile && state.mode === 'train' ? Math.min(E.dpr, 1.75) : E.dpr;
  if (w === E.w && h === E.h && dpr === E.sizedDpr) return;   // nothing changed: skip the costly buffer re-allocation
  E.w = w; E.h = h; E.sizedDpr = dpr;
  E.renderer.setPixelRatio(dpr);
  E.renderer.setSize(w, h, false);
  E.camera.aspect = w / h;
  E.camera.updateProjectionMatrix();
}


/* ---------- equipment: benches, boxes and machines in the room, and what's in the hands ---------- */
function makeGear() {
  const M = (c, o = {}) => new T.MeshStandardMaterial({ color: c, roughness: 0.6, metalness: 0, ...o });
  const mats = { pad: M(0x2a2830, { roughness: 0.55 }), steel: M(0x9aa1ad, { metalness: 0.85, roughness: 0.34 }), wood: M(0x7a5638, { roughness: 0.8 }), wall: M(0x3a3038, { roughness: 0.95 }), foam: M(0xff7a1a, { roughness: 0.8 }), plate: M(0x1b1c20, { roughness: 0.5, metalness: 0.25 }), band: M(0xff7a1a, { roughness: 0.7 }), accent: M(0xff7a1a, { roughness: 0.5 }) };
  const root = new T.Group(); E.stage.add(root);
  const cyl = new T.CylinderGeometry(1, 1, 1, 24), cube = new T.BoxGeometry(1, 1, 1), ball = new T.SphereGeometry(1, 24, 16);
  const mesh = (g, m, parent = root) => { const o = new T.Mesh(g, m); o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; parent.add(o); return o; };
  const part = (parent, g, m, sx, sy, sz, x = 0, y = 0, z = 0, rz = 0) => { const o = mesh(g, m, parent); o.scale.set(sx, sy, sz); o.position.set(x, y, z); o.rotation.z = rz; return o; };
  // bars and dumbbells lie along x
  const barbell = new T.Group(); root.add(barbell);
  part(barbell, cyl, mats.steel, 0.014, 1.75, 0.014, 0, 0, 0, PI / 2);
  [1, -1].forEach(k => { part(barbell, cyl, mats.plate, 0.17, 0.035, 0.17, k * 0.68, 0, 0, PI / 2); part(barbell, cyl, mats.accent, 0.1, 0.03, 0.1, k * 0.715, 0, 0, PI / 2); part(barbell, cyl, mats.steel, 0.026, 0.05, 0.026, k * 0.75, 0, 0, PI / 2); });
  const db = () => { const g = new T.Group(); root.add(g); part(g, cyl, mats.steel, 0.013, 0.15, 0.013, 0, 0, 0, PI / 2); [1, -1].forEach(k => { part(g, cyl, mats.plate, 0.05, 0.06, 0.05, k * 0.095, 0, 0, PI / 2); part(g, cyl, mats.accent, 0.03, 0.004, 0.03, k * 0.127, 0, 0, PI / 2); }); return g; };
  const kb = () => { const g = new T.Group(); root.add(g); part(g, ball, mats.plate, 0.088, 0.088, 0.088, 0, -0.135, 0); part(g, cyl, mats.accent, 0.06, 0.01, 0.06, 0, -0.216, 0); part(g, cyl, mats.steel, 0.013, 0.11, 0.013, 0, 0, 0, PI / 2); [1, -1].forEach(k => part(g, cyl, mats.steel, 0.012, 0.09, 0.012, k * 0.052, -0.042, 0, k * 0.12)); return g; };
  const disc = new T.Group(); root.add(disc); { const d = part(disc, cyl, mats.plate, 0.16, 0.035, 0.16); d.rotation.x = PI / 2; const e2 = part(disc, cyl, mats.accent, 0.05, 0.04, 0.05); e2.rotation.x = PI / 2; }
  const wheel = new T.Group(); root.add(wheel); part(wheel, cyl, mats.plate, 0.09, 0.05, 0.09, 0, 0, 0, PI / 2); part(wheel, cyl, mats.steel, 0.012, 0.42, 0.012, 0, 0, 0, PI / 2); part(wheel, cyl, mats.accent, 0.04, 0.056, 0.04, 0, 0, 0, PI / 2);
  const grip = new T.Group(); root.add(grip); part(grip, cyl, mats.steel, 0.013, 1, 0.013, 0, 0, 0, PI / 2);
  const rope = new T.Mesh(new T.TorusGeometry(1, 0.006, 6, 40, PI), mats.accent); rope.frustumCulled = false; root.add(rope);
  return { root, mats, cyl, cube, boxes: Array.from({ length: 9 }, () => mesh(cube, mats.pad)), lines: Array.from({ length: 2 }, () => mesh(cyl, mats.steel)), post: mesh(cube, mats.steel), bar: E.bar, barbell, dbs: [db(), db()], kbs: [kb(), kb()], ball: mesh(ball, mats.plate), disc, wheel, grip, rope,
    P: [0, 1].map(() => ({ at: new T.Vector3(), axis: new T.Vector3(1, 0, 0) })), a: new T.Vector3(), b: new T.Vector3(), c: new T.Vector3(), q: new T.Quaternion(), X: new T.Vector3(1, 0, 0), Y: new T.Vector3(0, 1, 0) };
}
/** Where each palm is, and which way a handle runs through it (from the model's own knuckles). */
function findPalms(glb) {
  if (!glb.palmBones) {
    const f = n => glb.fingers.find(x => x.bone.name.toLowerCase().replace(/[^a-z0-9]/g, '') === n)?.bone;
    glb.palmBones = ['l', 'r'].map(s => {
      const i1 = f(`finger21${s}`); let hd = i1; while (hd && !/^(wrist|hand)/i.test(hd.name)) hd = hd.parent && hd.parent.isBone ? hd.parent : null;
      return { hd: hd || i1, i1, i2: f(`finger22${s}`), p1: f(`finger51${s}`), p2: f(`finger52${s}`) };
    });
  }
}
function readPalms(G) {
  const glb = E.glb; findPalms(glb);
  glb.palmBones.forEach((h, k) => {
    const P = G.P[k]; if (!h.hd) return;
    if (h.i1 && h.p1 && h.i2 && h.p2) {
      h.i1.getWorldPosition(G.a); h.p1.getWorldPosition(G.b); P.axis.copy(G.a).sub(G.b);
      P.at.copy(G.a).add(G.b); h.i2.getWorldPosition(G.c); P.at.add(G.c); h.p2.getWorldPosition(G.c); P.at.add(G.c).multiplyScalar(0.25);
      h.hd.getWorldPosition(G.c); P.at.lerp(G.c, 0.12);
    } else { h.hd.getWorldPosition(P.at); P.axis.set(1, 0, 0); }
    G.c.copy(P.at).add(P.axis); E.stage.worldToLocal(P.at); E.stage.worldToLocal(G.c); P.axis.copy(G.c).sub(P.at).normalize();
  });
}
function updateGear(p, rep, time) {
  const info = state.mode === 'train' || E.forceGear ? gearFor(state.pose, state.paused ? p : p, rep) : null;
  const G = E.gear; if (!G && !info) { E.bar.visible = false; return; }
  const g = G || (E.gear = makeGear());
  const show = (o, on) => { o.visible = !!on; return on; };
  const held = info && E.glb ? info.held : null;
  if (info && E.glb) readPalms(g);
  const [L, R] = g.P, mid = g.a.copy(L.at).add(R.at).multiplyScalar(0.5).clone(), along = L.at.clone().sub(R.at), wide = along.length();
  if (wide > 0.05) along.multiplyScalar(1 / wide); else along.set(1, 0, 0);
  const lay = (o, at, axis) => { o.position.copy(at); o.quaternion.setFromUnitVectors(g.X, axis); };
  g.boxes.forEach((m, i) => { const b = info && info.boxes[i]; if (!show(m, b)) return; m.material = g.mats[b.m] || g.mats.pad; m.position.set(...b.c); m.scale.set(...b.s); m.rotation.set(b.rx || 0, 0, 0); if (m.geometry !== (b.sh ? g.cyl : g.cube)) m.geometry = b.sh ? g.cyl : g.cube; if (b.sh === 'x') { m.scale.set(b.s[1] / 2, b.s[0], b.s[2] / 2); m.rotation.z = PI / 2; } else if (b.sh === 'y') m.scale.set(b.s[0] / 2, b.s[1], b.s[2] / 2); });
  // hold a barbell level: hands lag a little, the bar should not see-saw
  if (show(g.barbell, held === 'barbell')) { along.y *= 0.5; along.z *= 0.6; if (info.mid && wide < 0.2) along.set(1, 0, 0); lay(g.barbell, info.one ? (info.right ? R.at : L.at) : mid, info.one ? g.X : along.normalize()); }
  [L, R].forEach((h, i) => {
    const mine = !(info && info.one) || (info.right ? i === 1 : i === 0);
    if (show(g.dbs[i], held === 'dumbbell' && (info.mid ? i === 0 : mine))) { if (info.mid) { g.dbs[0].position.copy(mid); g.dbs[0].quaternion.setFromUnitVectors(g.X, g.Y); } else lay(g.dbs[i], h.at, h.axis); }
    if (show(g.kbs[i], held === 'kettlebell' && (info.mid ? i === 0 : mine) && !(state.pose.startsWith('swing') && i === 1))) { g.kbs[i].position.copy(info.mid || state.pose.startsWith('swing|') || /goblet/.test(state.pose) ? mid : h.at); g.kbs[i].rotation.set(0, 0, 0); if (!info.mid && !/goblet|swing/.test(state.pose)) { E.B[i ? 'elR' : 'elL'].getWorldPosition(g.b); E.stage.worldToLocal(g.b); const rise = clamp((h.at.y - g.b.y) * 6, 0, 1); g.kbs[i].rotation.set(0.5 * rise, 0, (i ? -1 : 1) * 1.0 * rise); } if (state.pose.startsWith('swing')) { const s = Math.atan2(g.kbs[i].position.z + 0.05, g.kbs[i].position.y - 0.3 > 0 ? 1.4 - Math.min(1.3, g.kbs[i].position.y) + 0.15 : 0.2); g.kbs[i].rotation.x = -clamp(s, -0.9, 1.35); } }
  });
  if (/goblet/.test(state.pose)) { g.kbs[1].visible = false; g.dbs[1].visible = false; if (held === 'dumbbell') { g.dbs[0].position.copy(mid); g.dbs[0].quaternion.setFromUnitVectors(g.X, g.Y); } }
  if (show(g.ball, held === 'ball')) { g.ball.scale.setScalar(0.12); g.ball.position.copy(mid); }
  if (show(g.disc, held === 'plate')) g.disc.position.copy(mid);
  if (show(g.wheel, held === 'wheel')) lay(g.wheel, mid, along);
  if (show(g.rope, info && info.rope)) { g.rope.position.copy(mid); g.rope.scale.set(wide / 2 || 0.4, 1.02, 1.02); g.rope.rotation.set(time * 2 * PI / 0.5, 0, 0); }
  // cables and bands
  const cable = held === 'cable' || held === 'band', ends = info && info.cables ? info.cables : cable && info.anchor ? (info.mid || info.barry || info.one ? [info.anchor] : [info.anchor, info.anchor]) : [];
  if (show(g.grip, cable && info.barry)) { lay(g.grip, mid, along); g.grip.scale.x = wide + 0.16; }
  g.lines.forEach((m, i) => {
    if (!show(m, ends[i])) return;
    const from = g.b.set(...ends[i]), to = info.mid || info.barry ? mid : (i || info.right ? R.at : L.at);
    if (!info.cables && !info.mid && !info.barry && !info.one && Math.abs(from.x) > 0.3) from.x = Math.abs(from.x) * (i ? -1 : 1);
    m.material = held === 'cable' ? g.mats.steel : g.mats.band;
    const d = g.c.copy(to).sub(from), n = d.length(), th = held === 'cable' ? 0.005 : info.cables ? 0.02 : 0.009;
    m.position.copy(from).addScaledVector(d, 0.5); m.scale.set(th, n, th); m.quaternion.setFromUnitVectors(g.Y, d.multiplyScalar(1 / (n || 1)));
  });
  if (show(g.post, held === 'cable' && info.anchor)) { const [x, y, z] = info.anchor, h = Math.max(1.0, y + 0.08), out = Math.hypot(x, z) || 1; g.post.scale.set(0.09, h, 0.09); if (Math.abs(x) < 0.3 && Math.abs(z) < 0.3) g.post.position.set(0, h / 2, -0.62); else g.post.position.set(x + x / out * 0.06, h / 2, z + z / out * 0.06); }   // straight overhead: the tower stands behind the seat
  if (held === 'band' && !info.anchor && wide > 0.03) { const m = g.lines[0]; m.visible = true; m.material = g.mats.band; m.position.copy(mid); m.scale.set(0.009, wide, 0.009); m.quaternion.setFromUnitVectors(g.Y, along); }   // a band held between the hands
  // pull-up bar: exactly where the hands are
  if (show(g.bar, info && (info.bar || E.J.bar > 0.05) && E.glb)) { g.bar.position.set(0, mid.y, mid.z); if (/:one/.test(state.pose)) g.bar.position.set(0, L.at.y, L.at.z); g.bar.scale.set(1, 1.25, 1); }
}

/** Quick, rhythmic moves keep their own pace (seconds per rep). */
const FAST_CYCLE = { cardio: 0.62, jack: 1.1, march: 1.2, carry: 1.2, climber: 0.75, burpee: 3.2, broadjump: 1.8, olift: 2.6 };
function currentPhase(now) {
  const t = (state.paused ? state.pausedAt : now) - state.start;
  const cyc = poseInfo(state.pose).cyc || state.cycle;
  const r = Math.max(0, t / 1000 / cyc);
  if (E && E.fixPhase != null) return { p: E.fixPhase, t: 0, rep: 0 };
  return { p: r % 1, t: t / 1000, rep: Math.floor(r) };
}

/** The same rotation can be written several ways: use the one closest to where the joint is now, so limbs never spin round. */
function nearTurn(a, c) {
  const wrap = v => v.map((x, i) => x + 2 * PI * Math.round((c[i] - x) / (2 * PI))), far = v => Math.abs(v[0] - c[0]) + Math.abs(v[1] - c[1]) + Math.abs(v[2] - c[2]);
  const p = wrap(a), q = wrap([a[0] + PI, PI - a[1], a[2] + PI]), best = far(q) < far(p) - 1e-6 ? q : p;
  a[0] = best[0]; a[1] = best[1]; a[2] = best[2];
}
function applyJoints(J, k) {
  const C = E.J;
  const mix = (a, b) => { for (let i = 0; i < 3; i++) a[i] += (b[i] - a[i]) * k; };
  BONES.forEach(b => { if (/^(sh|hip|pelvis)/.test(b)) nearTurn(J[b], C[b]); mix(C[b], J[b]); E.B[b].rotation.set(C[b][0], C[b][1], C[b][2]); });
  mix(C.root, J.root); mix(C.rootR, J.rootR);
  C.breath += (J.breath - C.breath) * k;
  C.bar += (J.bar - C.bar) * k;
  C.shrug = (C.shrug || 0) + ((J.shrug || 0) - (C.shrug || 0)) * k;
  C.flat = J.flat || null; C.flatK = (C.flatK || 0) + ((J.flat ? 1 : 0) - (C.flatK || 0)) * k; if (J.flat) C.flatDir = J.flat;
  C.elev = J.elev ? (C.elev ? C.elev.map((v, i) => v + (J.elev[i] - v) * k) : [...J.elev]) : null;
  E.B.root.position.set(C.root[0], C.root[1], C.root[2]);
  E.B.root.rotation.set(C.rootR[0], C.rootR[1], C.rootR[2]);
}

function frameTick() {
  if (!E || !state.el || !E.visible || document.hidden || (window.__boot && window.__boot.quiet)) { E && (E.raf = 0); return; }
  E.raf = requestAnimationFrame(frameTick);
  const now = performance.now();
  // Frame budget: 30 fps for the turning showcase (home, studio) and on phones; 60 fps while you drag
  // or train on a desktop. Skipped frames cost nothing.
  const fast = E.dragging || (now - E.lastDrag < 600) || (state.mode === 'train' && !E.mobile && E.qTier === 0);
  const showcase = state.mode === 'home' || state.mode === 'preview';
  if (showcase && !fast && now > (E.wakeUntil || 0) && Math.abs(E.yawVel) < 0.02 && E.lastDraw) { E.clock = now; return; }
  if (!fast && now - E.lastDraw < 31) return;
  E.lastDraw = now;
  const dt = Math.min(0.05, (now - E.clock) / 1000);
  E.clock = now;
  const time = now / 1000;
  E.shared.uTime.value = time;

  const { p, t, rep } = currentPhase(now);
  if (!E.B) return;                                    // still loading: the picture stands in
  const target = computePose(state.pose, p, state.paused ? t : time, E.F, rep);
  if (!E.J || E.snap) { E.J = E.J || blankPose(); applyJoints(target, 1); } else applyJoints(target, 1 - Math.exp(-dt * (state.mode === 'train' ? 11 : 6)));
  retargetGLB();
  updateGear(p, rep, time);

  // yaw: auto-rotate on home, face the movement in training, inertia after drags
  if (!E.dragging) {
    E.yaw += E.yawVel * dt;
    E.yawVel *= Math.exp(-dt * 3.5);
    const sinceDrag = now - E.lastDrag;
    if (state.mode === 'home' || state.mode === 'preview') {
      // no auto-spin: a still athlete costs nothing to show (drag to turn it)
    } else if (sinceDrag > 3500) {
      const want = poseInfo(state.pose).yaw ?? 0.3;
      let d = ((want - E.yaw) % (2 * PI) + 3 * PI) % (2 * PI) - PI;
      E.yaw += E.snap ? d : d * (1 - Math.exp(-dt * 3));
    }
  }
  E.stage.rotation.y = E.yaw;

  // camera framing: fit the athlete's real extent (joints in world space). Bounds grow at once
  // and relax slowly, so the shot covers the whole rep without bobbing.
  const S = scratch(), pt = S.v2;
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, zc = 0, nz = 0;
  ['head', 'hdL', 'hdR', 'anL', 'anR', 'pelvis', 'shL', 'shR', 'knL', 'knR'].forEach(n => {
    E.B[n].getWorldPosition(pt);
    x0 = Math.min(x0, pt.x); x1 = Math.max(x1, pt.x); y0 = Math.min(y0, pt.y); y1 = Math.max(y1, pt.y); zc += pt.z; nz++;
  });
  E.B.head.getWorldPosition(pt);
  y1 = Math.max(y1, pt.y + 0.17); y0 = Math.max(0, Math.min(y0 - 0.1, y0)); x0 -= 0.16; x1 += 0.16;
  const F2 = E.frameB || (E.frameB = { x0, x1, y0, y1 });
  const rel = 1 - Math.exp(-dt * 0.5);
  F2.x0 = x0 < F2.x0 ? x0 : F2.x0 + (x0 - F2.x0) * rel; F2.x1 = x1 > F2.x1 ? x1 : F2.x1 + (x1 - F2.x1) * rel;
  F2.y0 = y0 < F2.y0 ? y0 : F2.y0 + (y0 - F2.y0) * rel; F2.y1 = y1 > F2.y1 ? y1 : F2.y1 + (y1 - F2.y1) * rel;
  const ww = Math.max(0.9, F2.x1 - F2.x0) * 1.12, hh = Math.max(1.1, F2.y1 - F2.y0) * 1.12;
  const tanH = Math.tan((E.camera.fov * PI) / 360);
  const dist = Math.max(hh / 2 / tanH, ww / 2 / (tanH * E.camera.aspect));
  const kc = E.snap ? 1 : 1 - Math.exp(-dt * 3);       // snap: straight to the final view (used for checking pictures)
  // zoomed in: look where the user zoomed; zoomed back out: drift back to the whole body
  const room = Math.max(0, 1 - E.zoom) / (1 - ZOOM_MIN);
  E.panX = clamp(E.panX || 0, -ww * 0.5 * room, ww * 0.5 * room); E.panY = clamp(E.panY || 0, -hh * 0.5 * Math.min(1, room * 1.6), hh * 0.5 * Math.min(1, room * 1.6));   // zoomed in: can travel head to feet
  const tx = (F2.x0 + F2.x1) / 2 + E.panX, ty = (F2.y0 + F2.y1) / 2 + E.panY, tz = zc / nz;
  E.camX = (E.camX ?? tx) + (tx - (E.camX ?? tx)) * kc;
  E.camY += (ty - E.camY) * kc;
  E.camZ = (E.camZ ?? tz) + (tz - (E.camZ ?? tz)) * kc;
  E.camDist += (dist * E.zoom - E.camDist) * kc;
  E.camera.position.set(E.camX, E.camY + 0.1, E.camZ + E.camDist);
  E.camera.lookAt(E.camX, E.camY, E.camZ);
  if (E.debugCam) { const d = E.debugCam; E.camera.position.set(d.x, d.y, d.z + d.dist); E.camera.lookAt(d.x, d.y, d.z); }
  const ps = poseInfo(state.pose).floor ? 1.45 : 1;
  E.padScale += (ps - E.padScale) * kc;
  E.pad.scale.set(E.padScale, 1, E.padScale);

  // muscles: growth, definition, activation
  const work = state.mode === 'train' && poseInfo(state.pose).mus;
  const m = smooth(p);
  let homeHi = null;
  if (state.mode === 'home' && state.callouts && !state.sel) {
    const r = REGIONS[Math.floor(time / 3.2) % 4];
    homeHi = REGION_MUSCLES[r];
    if (E.cycleRegion !== r) { E.cycleRegion = r; markCallout(r); }
  }
  const k = 1 - Math.exp(-dt * 5);
  const act = E.body.uActive.value;
  GROUPS.forEach((g, i) => {
    const G = E.groups[g];
    let a = 0;
    if (work && work.includes(g)) a = state.paused ? 0.6 : 0.55 + 0.45 * m;
    if (homeHi && homeHi.includes(g)) a = 0.4;
    if (state.sel && (state.mode === 'home' || state.mode === 'preview') && g === state.sel) a = 0.85 + 0.15 * Math.sin(time * 3.2) * Math.max(0, 1 - (performance.now() - (state.selAt || 0)) / 5000);
    if (G.flash > 0) { G.flash -= dt; a = Math.max(a, 0.6 + 0.4 * Math.sin(time * 9)); }
    G.active += (a - G.active) * k;
    act[i] = G.active;
  });
  const kg = 1 - Math.exp(-dt * 1.6);
  for (let r = 0; r < 4; r++) E.tier[r] += (E.tierT[r] - E.tier[r]) * kg;
  E.body.uTier.value.set(E.tier[0], E.tier[1], E.tier[2], E.tier[3]);
  E.def = (E.def ?? E.defT) + (E.defT - (E.def ?? E.defT)) * kg;
  // striation depth and groove contrast sharpen with strength level / tiers
  E.shared.uFiber.value = (0.35 + 0.75 * E.def) * E.detail;
  E.shared.uAOAmt.value = clamp((0.5 + 0.35 * E.def) * E.detail, 0, 1);
  // visible muscle separation: deeper with strength, shallower with body fat
  const ph = state.physique || {};
  const lean = clamp(1 - 0.75 * (ph.weightUp || 0) + 0.25 * (ph.weightDown || 0), 0.2, 1.2);
  E.shared.uDefDepth.value = (0.0030 + 0.0036 * Math.min(1.45, Math.max(E.def, ph.muscleUp || 0))) * lean * E.detail; // model units are metres
  const bs = 1 + E.J.breath * 0.006;
  E.B.chest.scale.set(bs, 1 + E.J.breath * 0.003, bs);

  E.frames++;
  if (E.frames % 2 === 0 || E.frames < 3) E.renderer.shadowMap.needsUpdate = true;
  const t0 = performance.now();
  E.renderer.render(E.scene, E.camera);
  afterDraw(now);
  drawCallouts();

  // adaptive quality: if frames still take too long, step down (resolution, then shadow detail)
  const cost = performance.now() - t0;
  E.slow = E.slow * 0.95 + (dt > (fast ? 0.021 : 0.045) || cost > 14 ? 0.05 : 0);
  if (window.__agonAI) E.slow = 0;                     // the AI is using the chip for a moment: that says nothing about the athlete
  if (E.frames > 60 && E.slow > 0.5) {
    E.slow = 0; E.frames = 0;
    if (E.dpr > E.dprMin) { E.dpr = Math.max(E.dprMin, E.dpr - 0.25); resize(); }
    else if (E.qTier === 0) { E.qTier = 1; E.key.shadow.mapSize.set(256, 256); if (E.key.shadow.map) { E.key.shadow.map.dispose(); E.key.shadow.map = null; } }
  }
}

function loop() {
  if (E && !E.raf && state.el && E.visible && !document.hidden && !(window.__boot && window.__boot.quiet)) {
    E.clock = performance.now();
    E.raf = requestAnimationFrame(frameTick);
  }
}

/* ---------- physique from stats ---------- */

function applyStats() {
  if (!E) return;
  const S = state.stats;
  const mass = clamp(Math.log10(1 + (state.volume || 0) / 1000) / 2.2, 0, 1); // tonnage
  const lvl = clamp((state.level - 1) / 30, 0, 1);
  const grow = clamp((state.physique && state.physique.growth) || 0, 0, 1.4); // extra mass from a high fitness level
  REGIONS.forEach((r, i) => { E.tierT[i] = Math.max((clamp(S[r] || 0, 0, 5) / 5) * 0.85 + mass * 0.15, grow * [1, 1, 0.55, 0.7][i]); });
  const avg = REGIONS.reduce((s, r) => s + clamp(S[r] || 0, 0, 5), 0) / 20;
  E.defT = clamp(0.15 + avg * 0.7 + lvl * 0.15, 0, 1);
  // V-taper: shoulders widen with upper-body tiers
  const upper = (clamp(S.push, 0, 5) + clamp(S.pull, 0, 5)) / 10;
  if (E.glb) E.glb.armBones.forEach(m => m.bone.position.copy(m.restPos).multiplyScalar(1 + upper * 0.12));
  // body shape from the athlete's profile (muscle, body fat, age), on models that carry shape targets
  if (E.glb) {
    const ph = state.physique || { muscleUp: 1, weightDown: 0.4 }; // default: lean, athletic
    E.glb.skinned.forEach(m => {
      const dict = m.morphTargetDictionary;
      if (!dict || !m.morphTargetInfluences) return;
      ['muscleUp', 'muscleDown', 'weightUp', 'weightDown', 'age'].forEach(k => {
        if (k in dict) m.morphTargetInfluences[dict[k]] = clamp(ph[k] || 0, 0, k === 'muscleUp' ? MUSCLE_MAX : 1);
      });
    });
  }
  if (E.B) {
    const k = E.F.sx + upper * 0.022;
    E.B.shL.position.x = k;
    E.B.shR.position.x = -k;
  }
  E.detail = 0.4 + clamp(state.look.depth ?? 0.5, 0, 1) * 1.2;
  const col = skinColor(state.look);
  E.shared.uSkin.value.set(col.c);
  E.shared.uSkinHi.value.set(col.hi);
  E.shared.uSkinFx.value = col.fx || col.name === 'Custom' ? 1 : 0;
  E.shared.uHair.value.set((HAIR_COLORS[state.look.hairColor] || HAIR_COLORS.espresso).c);
  if (E.glb && E.glb.hair) E.glb.hair.forEach(h => { if (h.material.userData.hair) h.material.color.copy(E.shared.uHair.value); });
  E.shared.uHi.value.set((HI_COLORS[state.look.hi] || HI_COLORS.ember).c);
  E.edge.material.color.copy(E.shared.uHi.value);
  const fit = OUTFITS[state.look.outfit] || OUTFITS.sunset;
  E.shared.uShirt.value.set(fit.shirt);
  E.shared.uFabric.value.set(fit.pants);
  E.shared.uShoe.value.set(fit.shoes);
  E.shared.uStripe.value.set(fit.accent);
  E.shared.uLogo.value.set(fit.accent);
}

/* ---------- HUD callouts ---------- */

const projV = { x: 0, y: 0, z: 0 };

function measureLayer() {
  const c = state.callouts;
  if (!c) return null;
  const L = c.layer.getBoundingClientRect();
  const R = state.el.getBoundingClientRect();
  E.layerRects = {
    w: L.width, h: L.height, ox: R.left - L.left, oy: R.top - L.top,
    items: c.items.map(it => {
      const r = it.el.getBoundingClientRect();
      const left = r.left + r.width / 2 < L.left + L.width / 2;
      return { x: (left ? r.right : r.left) - L.left, y: r.top + r.height / 2 - L.top, left };
    }),
  };
  c.svg.setAttribute('viewBox', `0 0 ${L.width} ${L.height}`);
  E.layerAt = performance.now();
  return E.layerRects;
}

function drawCallouts() {
  const c = state.callouts;
  if (!c || !E.B) return;
  const R = (!E.layerRects || performance.now() - E.layerAt > 1500) ? measureLayer() : E.layerRects;
  if (!R) return;
  const v = new T.Vector3(), center = new T.Vector3();
  E.B.spine.getWorldPosition(center);
  center.project(E.camera);
  c.items.forEach((it, i) => {
    const a = E.anchors[it.anchor];
    if (!a) return;
    a.getWorldPosition(v);
    v.project(E.camera);
    projV.x = R.ox + (v.x * 0.5 + 0.5) * E.w;
    projV.y = R.oy + (-v.y * 0.5 + 0.5) * E.h;
    const front = v.z <= center.z + 0.0008;
    const S = R.items[i];
    const elbowX = S.x + (S.left ? 12 : -12);
    it.path.setAttribute('d', `M${S.x.toFixed(1)} ${S.y.toFixed(1)}H${elbowX.toFixed(1)}L${projV.x.toFixed(1)} ${projV.y.toFixed(1)}`);
    it.dot.setAttribute('cx', projV.x.toFixed(1));
    it.dot.setAttribute('cy', projV.y.toFixed(1));
    const o = front ? 1 : 0.28;
    if (it.o !== o) { it.o = o; it.path.style.opacity = o; it.dot.style.opacity = o; }
  });
}

function markCallout(region) {
  const c = state.callouts;
  if (!c) return;
  c.items.forEach(it => {
    const on = it.region === region;
    it.el.classList.toggle('live', on);
    it.path.classList.toggle('live', on);
    it.dot.classList.toggle('live', on);
  });
}

function setupCallouts(o) {
  if (state.callouts) state.callouts.svg.remove();
  state.callouts = null;
  if (!o) return;
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'callout-lines');
  svg.setAttribute('aria-hidden', 'true');
  o.layer.appendChild(svg);
  const items = o.items.map(it => {
    const path = document.createElementNS(NS, 'path');
    const dot = document.createElementNS(NS, 'circle');
    dot.setAttribute('r', '3');
    svg.append(path, dot);
    return { ...it, path, dot, o: -1 };
  });
  state.callouts = { layer: o.layer, svg, items };
  if (E) E.layerRects = null;
}

/* ---------- when 3D isn't there (loading, memory taken back, no graphics) ----------
   A picture of the real athlete stands in, and 3D is rebuilt as soon as it can be. */

let snap = null, snapKey = '';                          // the athlete's own last look, photographed on Home
function showStill() {
  const el = state.el; if (!el) return;
  let im = el.querySelector('img.av-still');
  if (!im) { im = document.createElement('img'); im.className = 'av-still'; im.alt = ''; im.draggable = false; el.appendChild(im); }
  const src = snap || new URL(`./art/athlete-${state.look.frame === 'f' ? 'f' : 'm'}.webp`, import.meta.url).href;
  if (im.src !== src) im.src = src;
  el.classList.add('is-3d');
}
function hideStill() { document.querySelectorAll('img.av-still').forEach(i => i.remove()); }
/** Called right after a drawn frame (the only moment the canvas can be read). */
function afterDraw(now) {
  if (E.drawn !== E.lookKey) { E.drawn = E.lookKey; E.drawnAt = now; hideStill(); }
  if (now - E.drawnAt > 8000) tries = 0;                // it has been fine for a while
  if (state.mode === 'home' && snapKey !== E.lookKey && now - E.drawnAt > 1200 && E.zoom > 0.97) {
    snapKey = E.lookKey;
    try { E.canvas.toBlob(b => { if (!b) return; if (snap) URL.revokeObjectURL(snap); snap = URL.createObjectURL(b); }, 'image/webp', 0.8); } catch { /* keep the bundled picture */ }
  }
}
function lose3D(why) {
  console.warn('3D athlete paused:', why);
  const old = E;
  E = null; initPromise = null; glbCache = {};
  if (old) {
    cancelAnimationFrame(old.raf);
    old.io.disconnect(); old.ro.disconnect(); if (old.off) old.off.abort();
    old.canvas.remove();
    try { old.renderer.dispose(); } catch { /* already gone */ }
  }
  showStill(); retry3D();
}
/** Try again: quickly at first, then less often. Waits while Agōn is in the background. */
function retry3D(ms) {
  clearTimeout(retryT);
  retryT = setTimeout(() => {
    if (document.hidden) { retryT = -1; return; }        // picked up again when Agōn is back on screen
    retryT = 0; tries++;
    if (E) buildBody().catch(() => retry3D()); else athlete.init();
  }, ms ?? Math.min(20000, 500 * 2 ** tries));
}

/* =========================================================
   PUBLIC API
   ========================================================= */

export const athlete = {
  /** Load Three.js (precached by the service worker) and create the renderer. */
  init() {
    if (initPromise) return initPromise;
    initPromise = (async () => {
      try {
        if (!webglAvailable()) throw new Error('no WebGL 2 right now');
        T = await import(THREE_URL);
        FINGER_AXIS = new T.Vector3(0, 0, 1);
        AXIS_Z = new T.Vector3(0, 0, 1); qClav = new T.Quaternion();
        E = makeEngine();
        document.dispatchEvent(new CustomEvent('agon:avatar-ready', { detail: { athlete } }));
        buildBody().catch(err => { console.warn('Athlete build failed', err); if (E) E.lookKey = ''; showStill(); bootReady(); retry3D(); });
        applyStats();
        if (state.el) athlete.mount(state.el, {});
        return true;
      } catch (err) {
        console.warn('3D athlete not available yet', err);
        showStill(); bootReady(); retry3D();
        return false;
      }
    })();
    { const p = initPromise; p.then(ok => { if (!ok && initPromise === p) initPromise = null; }); }   // a failed start can be tried again
    return initPromise;
  },

  get is3D() { return !!E; },

  /** Diagnostics / tooling: the live engine (scene, rig, meshes). */
  get engine() { return E; },

  /** Diagnostics: sculpt time and triangle count. */
  stats() {
    if (!E) return null;
    const ms = E.glb ? E.glb.skinned : E.meshes;
    return { buildMs: E.buildMs, tris: ms.reduce((s, m) => s + m.geometry.index.count / 3, 0), source: E.glb ? (E.glb === glbCache.user ? 'athlete.glb' : 'MakeHuman model') : 'built-in' };
  },

  /** True when a real 3D model (bundled or the user's) is shown rather than the sculpted fallback. */
  get usesModel() { return !!(E && E.glb); },

  /**
   * Show the athlete in a container.
   * opts: { push, pull, core, lower (tier values 0–5), level, volume, look, pose,
   *         mode: 'home' | 'train' | 'preview' | 'reward', id,
   *         callouts: { layer, items: [{ region, anchor, el }] } }
   */
  mount(el, opts = {}) {
    if (!el) return;
    state.el = el;
    athlete.update(opts, true);
    if ('mode' in opts) state.mode = opts.mode;
    if ('pose' in opts) { state.pose = opts.pose; state.start = performance.now(); state.paused = false; }
    if ('id' in opts) state.id = opts.id;
    state.interactive = opts.interactive ?? true;
    if (!E || !E.B) showStill();
    if ('callouts' in opts) setupCallouts(opts.callouts);
    if (!E) { if (retryT) retry3D(400); else athlete.init(); return; }
    if (E.canvas.parentNode !== el || state.mode !== 'train') {                   // a slow moment earlier never lowers the quality for good
      E.slow = 0; E.frames = 0; E.dpr = E.dprMax;
      if (E.qTier) { E.qTier = 0; E.key.shadow.mapSize.set(E.shadowMax, E.shadowMax); if (E.key.shadow.map) { E.key.shadow.map.dispose(); E.key.shadow.map = null; } }
    }
    if (E.canvas.parentNode !== el) {
      el.appendChild(E.canvas);
    }
    el.classList.add('is-3d');
    if (E.observed !== el) {
      if (E.observed) { E.io.unobserve(E.observed); E.ro.unobserve(E.observed); }
      E.observed = el;
      E.io.observe(el);
      E.ro.observe(el);
      if (state.mode !== 'home' && state.mode !== 'preview') E.yaw = poseInfo(state.pose).yaw ?? 0.3;
    }
    E.visible = true;
    E.layerRects = null;
    resize();
    wake(2500);
    loop();
  },

  /** New stats / look / level / volume for the current athlete. */
  update(opts = {}, quiet = false) {
    REGIONS.forEach(r => { if (r in opts) state.stats[r] = opts[r]; });
    if ('level' in opts) state.level = opts.level;
    if ('volume' in opts) state.volume = opts.volume;
    if ('physique' in opts) state.physique = opts.physique;
    let rebuild = false;
    if (opts.look) {
      const next = { ...DEFAULT_LOOK, ...opts.look };
      rebuild = ['frame', 'hair', 'beard', 'bottoms', 'top', 'accHead', 'accEyes', 'accEars', 'accNeck', 'accWrist', 'accHands', 'accWaist', 'accKnees', 'accColor'].some(k => next[k] !== state.look[k]);
      state.look = next;
    }
    if (!E) return;
    if (rebuild) buildBody().catch(() => { if (E) E.lookKey = ''; retry3D(); });
    applyStats();
    wake(2500);
  },

  /** Movement pattern; cycle = seconds per rep, start = performance.now() of rep 1. */
  setPose(pose, { cycle, start } = {}) {
    if (E && pose !== state.pose) E.frameB = null;
    wake(2000);
    state.pose = pose;
    if (cycle) state.cycle = cycle;
    state.start = start ?? performance.now();
    if (state.paused) state.pausedAt = state.start;
  },

  pause(on) {
    const now = performance.now();
    if (on && !state.paused) { state.paused = true; state.pausedAt = now; }
    if (!on && state.paused) { state.start += now - state.pausedAt; state.paused = false; }
  },

  /**
   * Drive the athlete from a workout step.
   * state: { exercise?: name, pose?: pattern, timed?: bool, tempo?: seconds per rep, paused?: bool }
   */
  setExerciseState(state = {}) {
    const pose = state.pose || (state.exercise ? poseForExercise(state.exercise, !!state.timed) : 'idle');
    athlete.setPose(pose, { cycle: state.tempo || (pose === 'hold' || pose === 'rest' ? 4 : 3.5) });
    if ('paused' in state) athlete.pause(!!state.paused);
    return pose;
  },

  /** Re-read strength from saved stats: { push, pull, core, lower (tier values 0–5), level, volume, look }. */
  refreshStats(stats = {}) { athlete.update(stats); },

  /** Select a muscle group (or null): it glows in the workout colour until cleared. */
  select(group = null) {
    state.sel = MUSCLE_GROUPS.includes(group) ? group : null;
    state.selAt = performance.now();
    wake(state.sel ? 5600 : 1500); // pulse for a few seconds, then hold a steady glow without redrawing
  },
  get selected() { return state.sel || null; },
  /** Tap handler: called with the tapped muscle group, or null. */
  onPick: null,
  muscles: MUSCLE_GROUPS,

  /** Flash the muscles of regions that just levelled up. */
  /** Internal engine, for visual tests only. */
  _engine: () => E,

  pulse(regions = []) {
    if (!E) return;
    regions.forEach(r => (REGION_MUSCLES[r] || []).forEach(g => { E.groups[g].flash = 3; }));
    wake(3500);
  },

  /** Stop drawing (e.g. view hidden). */
  release(el) {
    if (state.el === el && E) { E.visible = false; }
  },
};
