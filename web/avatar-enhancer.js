/* Agōn — avatar-enhancer.js
   Zero-conflict FX layer: physique scaling from stats + live muscle thermal glow.
   Wraps E.renderer.render once, so it runs after avatar.js has set its own per-frame state. */
const OBSIDIAN = '#090A0F', CYAN = '#FF7A1A', EMBER = '#FF5722'; // OBSIDIAN kept for palette parity
const MAX_SCALE = 1.18, MUSCLE_MAX = 1.9;
const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
const lerp = (a, b, t) => a + (b - a) * t;

const ALIAS = { shoulders: 'delts', shoulder: 'delts', delt: 'delts', pecs: 'chest', pec: 'chest', back: 'lats',
  arms: 'biceps,triceps,forearms', legs: 'quads,glutes,hams,calves', core: 'abs,obliques', hamstrings: 'hams',
  quad: 'quads', glute: 'glutes', calf: 'calves', tricep: 'triceps', bicep: 'biceps', trap: 'traps', lat: 'lats' };
const EXERCISES = [
  [/bench|push-?up|chest press|fly|dip/i, 'chest,delts,triceps'],
  [/overhead|shoulder press|ohp|lateral raise|military/i, 'delts,triceps,traps'],
  [/squat|leg press|lunge|step-?up|hack/i, 'quads,glutes'],
  [/deadlift|rdl|romanian|good ?morning|hip thrust/i, 'glutes,hams,lats'],
  [/pull-?up|chin-?up|lat pulldown|pulldown/i, 'lats,forearms,biceps'],
  [/row|face pull|shrug/i, 'lats,traps,biceps'],
  [/curl/i, 'biceps,forearms'], [/tricep|skull|pushdown/i, 'triceps'],
  [/calf/i, 'calves'], [/plank|crunch|sit-?up|ab |leg raise/i, 'abs,obliques'],
];
const REGION_OF = { chest: 'push', delts: 'push', triceps: 'push', lats: 'pull', traps: 'pull', biceps: 'pull', forearms: 'pull',
  abs: 'core', obliques: 'core', quads: 'lower', glutes: 'lower', hams: 'lower', calves: 'lower' };
const MORPH_RE = /muscle(?!down)|chest|pec|arm|bicep|tricep|shoulder|delt|leg|thigh|quad/i;
const MORPH_REGION = k => (/chest|pec|shoulder|delt/i.test(k) ? 'push' : /arm|bicep|tricep/i.test(k) ? 'pull' : /leg|thigh|quad/i.test(k) ? 'lower' : 'all');
const BONES = { chest: ['chest'], push: ['shL', 'shR'], lower: [/thigh|upleg|hipL|hipR|legL|legR|ul[LR]?$/i] };

const S = {
  E: null, athlete: null, prog: { all: 0, push: 0, pull: 0, core: 0, lower: 0 }, shown: { all: 0, push: 0, pull: 0, core: 0, lower: 0 },
  glow: {}, phase: 'WORK', phaseUntil: 0, levelUp: 0, written: new Map(), last: 0, cEmber: null, cCyan: null,
};
const readJSON = k => { try { const v = localStorage.getItem(k); return v == null ? null : JSON.parse(v); } catch { return null; } };

/* ---------------- scene hook ---------------- */
function findEngine(a) {
  const c = [a && a.engine, window.AgonAvatar && window.AgonAvatar.engine, window.AgonAvatar];
  return c.find(e => e && e.scene && e.renderer && e.groups) || null;
}
async function locate() {
  let ath = (window.AgonAvatar && window.AgonAvatar.athlete) || window.AgonAvatar || null;
  if (!ath || !ath.engine) { try { ath = (await import('./avatar.js')).athlete; } catch { /* module not co-located */ } }
  S.athlete = ath;
  return findEngine(ath);
}
function attach(E) {
  if (!E || S.E === E) return;
  S.E = E; S.written.clear();
  const T = E.shared && E.shared.uHi && E.shared.uHi.value.constructor;
  if (T) { S.cEmber = new T(EMBER); S.cCyan = new T(CYAN); }
  if (!E.renderer.__agonFX) {
    const render = E.renderer.render.bind(E.renderer);
    E.renderer.render = function (...a) {
      let restore = null;
      try { restore = preRender(); } catch (err) { console.warn('[AgonAvatarFX]', err); }
      render(...a);
      if (restore) restore();
    };
    E.renderer.__agonFX = true;
  }
  updatePhysiqueFromStats();
}
let tries = 0, timer = 0;
async function poll() {
  clearTimeout(timer);
  const E = findEngine(S.athlete) || await locate();
  if (E) return attach(E);
  timer = setTimeout(poll, Math.min(5000, 250 + tries++ * 250)); // safe, backing-off poll; never throws
}

/* ---------------- physique ---------------- */
function levelOf(xp) { let l = 1, need = 100, r = Math.max(0, xp | 0); while (r >= need) { r -= need; l++; need = 100 + 40 * (l - 1); } return l; }
function updatePhysiqueFromStats() {
  const st = readJSON('ic.stats') || {}, prof = readJSON('agon_profile') || readJSON('ic.profile') || {};
  const logs = readJSON('agon_logs'), xpRaw = readJSON('agon_xp');
  const xp = Math.max(+st.xp || 0, typeof xpRaw === 'number' ? xpRaw : +(xpRaw && xpRaw.xp) || 0, +prof.xp || 0);
  const lvl = Math.max(levelOf(xp), +prof.level || 1, +prof.strengthLevel || 1);
  const tier = r => clamp(+st[r] || +(prof.tiers && prof.tiers[r]) || 0, 0, 5) / 5;
  const logBonus = clamp(((Array.isArray(logs) ? logs.length : +st.workouts || 0)) / 400, 0, 0.15);
  const base = clamp((lvl - 1) / 30, 0, 1);
  const avg = (tier('push') + tier('pull') + tier('core') + tier('lower')) / 4;
  S.target = { all: clamp(base * 0.5 + avg * 0.5 + logBonus, 0, 1) };
  ['push', 'pull', 'core', 'lower'].forEach(r => { S.target[r] = clamp(tier(r) * 0.7 + base * 0.3 + logBonus, 0, 1); });
  if (S.E && S.athlete && S.athlete.pulse) S.athlete.pulse([]); // wake the render loop
  return { xp, level: lvl, progress: { ...S.target } };
}
function applyPhysique(E, k) {
  const sh = S.shown, tg = S.target || sh;
  for (const r in sh) sh[r] = lerp(sh[r], tg[r], k);
  const skinned = (E.glb && E.glb.skinned) || E.meshes || [];
  skinned.forEach(m => {
    const d = m && m.morphTargetDictionary, inf = m && m.morphTargetInfluences;
    if (!d || !inf) return;
    Object.keys(d).forEach(name => {
      if (!MORPH_RE.test(name)) return;
      const i = d[name], id = m.uuid + i, w = S.written.get(id);
      const base = w && Math.abs(inf[i] - w.out) < 1e-6 ? w.base : inf[i]; // avatar.js rewrote it → re-base
      const cap = /^muscleup$/i.test(name) ? MUSCLE_MAX : 1;
      const out = clamp(base + sh[MORPH_REGION(name)] * 0.45 * cap, 0, cap);
      inf[i] = out; S.written.set(id, { base, out });
    });
  });
  const mult = r => 1 + (MAX_SCALE - 1) * sh[r];
  const B = E.B || {};
  if (B.chest) { B.chest.scale.x *= mult('push'); B.chest.scale.z *= mult('push'); } // avatar.js resets this every frame
  BONES.push.forEach(n => { if (B[n]) B[n].scale.setScalar(1 + (MAX_SCALE - 1) * sh.pull * 0.6); });
  Object.keys(B).filter(n => BONES.lower[0].test(n)).forEach(n => B[n].scale.set(mult('lower'), 1, mult('lower')));
}

/* ---------------- thermal highlight ---------------- */
function resolve(spec) {
  const list = Array.isArray(spec) ? spec : String(spec || '').split(',');
  const out = [];
  list.forEach(s => {
    s = String(s).trim().toLowerCase(); if (!s) return;
    const hit = EXERCISES.find(([re]) => re.test(s));
    (ALIAS[s] || (S.E && s in S.E.groups ? s : hit ? hit[1] : s)).split(',').forEach(g => out.push(g));
  });
  return out;
}
function highlightMuscleGroup(muscleGroup, intensity = 1.0, mode, holdMs = 6000) {
  if (mode) S.phase = mode === 'REST' ? 'REST' : 'WORK';
  const until = holdMs === Infinity ? Infinity : performance.now() + holdMs;
  resolve(muscleGroup).forEach(g => { (S.glow[g] = S.glow[g] || { v: 0, t: 0, until: 0 }); S.glow[g].t = clamp(intensity, 0, 1); S.glow[g].until = until; });
  if (S.athlete && S.athlete.pulse) S.athlete.pulse([]);
}
function clearGlow() { Object.values(S.glow).forEach(g => { g.t = 0; }); }
function pulseLevelUp() {
  S.levelUp = performance.now() + 2800;
  if (S.E) Object.keys(S.E.groups).forEach(g => { if (REGION_OF[g]) S.E.groups[g].flash = 2.5; });
  if (S.athlete && S.athlete.pulse) S.athlete.pulse([]);
}

/* ---------------- per-frame (runs inside renderer.render) ---------------- */
function preRender() {
  const E = S.E; if (!E || !E.shared || !E.body) return null;
  const now = performance.now(), dt = Math.min(0.1, (now - (S.last || now)) / 1000); S.last = now;
  applyPhysique(E, 1 - Math.exp(-dt * 1.5));
  const names = Object.keys(E.groups), act = E.body.uActive.value, t = now / 1000;
  const work = S.phase === 'WORK', k = 1 - Math.exp(-dt * (work ? 6 : 3));
  const lvl = now < S.levelUp ? Math.sin(((S.levelUp - now) / 2800) * Math.PI) : 0;
  let hot = false;
  names.forEach((g, i) => {
    const G = S.glow[g]; if (!G) return;
    if (now > G.until) G.t = 0;
    G.v += (G.t - G.v) * k;
    if (G.v < 0.01) return;
    hot = true;
    const pulse = work ? 0.72 + 0.28 * Math.sin(t * 7) : 0.6 + 0.4 * Math.sin(t * 2.2);
    act[i] = Math.max(act[i], G.v * pulse);
  });
  if (lvl > 0) { hot = true; names.forEach((g, i) => { if (REGION_OF[g]) act[i] = Math.max(act[i], lvl * (0.7 + 0.3 * Math.sin(t * 14))); }); }
  if (!hot || !S.cEmber) return null;
  const hi = E.shared.uHi.value, prev = hi.clone();
  hi.copy(lvl > 0 ? S.cCyan : work ? S.cEmber : S.cCyan);
  if (E.edge && E.edge.material && E.edge.material.color !== hi) E.edge.material.color.copy(hi);
  if (S.athlete && S.athlete.pulse) S.athlete.pulse([]); // keep the demand-driven loop awake while glowing
  return () => { hi.copy(prev); if (E.edge && E.edge.material && E.edge.material.color !== hi) E.edge.material.color.copy(prev); };
}

/* ---------------- events + API ---------------- */
const seen = new WeakSet(); // app dispatches on document, others on window: listen on both, handle once
const on = (n, f) => [document, window].forEach(t => t.addEventListener(n, e => {
  if (seen.has(e)) return; seen.add(e);
  if (!S.E) poll();
  try { f(e.detail || {}); } catch (err) { console.warn('[AgonAvatarFX]', n, err); }
}));
const exName = d => (d.exercise && d.exercise.name) || d.exercise || d.name || d.exerciseName || '';
on('agon:exercise-change', d => { S.phase = 'WORK'; clearGlow(); highlightMuscleGroup(d.muscles || d.muscleGroups || exName(d), 1, 'WORK', Infinity); });
on('agon:set-complete', d => {
  updatePhysiqueFromStats();
  highlightMuscleGroup(d.muscles || exName(d) || Object.keys(S.glow).filter(g => S.glow[g].t), 0.8, 'REST', 60000);
  if (d.levelUp) pulseLevelUp();
});
on('agon:set-logged', d => { updatePhysiqueFromStats(); highlightMuscleGroup(exName(d.log || {}), 0.8, 'REST', 60000); });
on('agon:xp-earned', d => { updatePhysiqueFromStats(); if (d.levelUp || d.leveledUp || d.newLevel) pulseLevelUp(); });
on('agon:avatar-ready', d => { const E = findEngine(d.athlete || d.avatar || d) || findEngine(S.athlete); if (E) { S.athlete = d.athlete || S.athlete; attach(E); } else poll(); });
window.addEventListener('storage', e => { if (/^(ic\.|agon_)/.test(e.key || '')) updatePhysiqueFromStats(); });

window.AgonAvatarFX = { updatePhysiqueFromStats, highlightMuscleGroup, pulseLevelUp };
updatePhysiqueFromStats();
poll();
