/* Agōn — posture.js: checks your standing posture from a photo, on this device. The photo never leaves it.
   Body tracking: Google MediaPipe Pose (Apache-2.0, see pose/LICENSE), fetched the first time you use it. */
const FILES = { js: 'vision_wasm_internal.js', wasm: 'vision_wasm_internal.wasm', model: 'pose.task' }, STORE = 'agonpose-1';   // not "agon-…": updates clear those
let tracker = null;
async function grab(name, on) {
  const url = new URL(`pose/${name}`, import.meta.url).href;
  let store = null; try { store = await caches.open(STORE); } catch { /* private mode */ }
  let r = store && await store.match(url);
  if (!r) { on && on(); r = await fetch(url); if (!r.ok) throw new Error('net'); if (store) await store.put(url, r.clone()).catch(() => null); }
  return r.arrayBuffer();
}
async function getTracker(say) {
  if (tracker) return tracker;
  let js, wasm, model, lib;
  try {
    const first = () => say && say('Getting the body tracker ready (first time only, about 23 MB)');
    const code = await grab('vision_bundle.mjs', first);
    [js, wasm, model] = await Promise.all([FILES.js, FILES.wasm, FILES.model].map(f => grab(f, first)));
    lib = await import(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
  } catch (e) { console.warn('posture files', e); throw new Error('net'); }
  try {
    const u = (b, type) => URL.createObjectURL(new Blob([b], { type }));
    tracker = await lib.PoseLandmarker.createFromOptions({ wasmLoaderPath: u(js, 'text/javascript'), wasmBinaryPath: u(wasm, 'application/wasm') },
      { baseOptions: { modelAssetBuffer: new Uint8Array(model), delegate: 'CPU' }, runningMode: 'IMAGE', numPoses: 1 });
    return tracker;
  } catch (e) { console.warn('posture tracker', e); throw new Error('old'); }
}
/** Photo → { pts: 33 points in pixels, canvas }. */
export async function findBody(file, say) {
  const t = await getTracker(say), url = URL.createObjectURL(file), img = new Image();
  try { img.src = url; await img.decode(); } catch { throw new Error('open'); } finally { setTimeout(() => URL.revokeObjectURL(url), 2000); }
  const k = Math.min(1, 1100 / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
  c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  say && say('Finding your joints');
  const l = t.detect(c).landmarks[0]; if (!l) throw new Error('nobody');
  return { canvas: c, pts: l.map(p => ({ x: p.x * c.width, y: p.y * c.height, v: p.visibility ?? 1 })) };
}
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, v: Math.min(a.v, b.v) });
const DEG = 180 / Math.PI, grade = (v, a, b) => (v <= a ? 0 : v <= b ? 1 : 2);
const bend = (a, b, c) => { const u = Math.atan2(a.y - b.y, a.x - b.x) - Math.atan2(c.y - b.y, c.x - b.x); const d = Math.abs(u * DEG) % 360; return d > 180 ? 360 - d : d; };
/** Measure a standing photo. view: 'side' | 'front'. Throws a reason when the photo can't be used. */
export function measure(p, view, heightCm = 0) {
  const S = mid(p[11], p[12]), H = mid(p[23], p[24]), torso = Math.hypot(S.x - H.x, S.y - H.y) || 1, wide = Math.abs(p[11].x - p[12].x) / torso;
  if (Math.min(S.v, H.v) < 0.3 || Math.max(p[27].v, p[28].v) < 0.35) throw new Error('crop');
  if (S.y > H.y || Math.abs(S.x - H.x) > torso * 0.5) throw new Error('stand');
  if (view === 'side') {
    if (wide > 0.45) throw new Error('turn-side');
    const L = [7, 11, 23, 25, 27], R = [8, 12, 24, 26, 28], sum = a => a.reduce((s, i) => s + p[i].v, 0), [ear, sh, hip, knee, ank] = (sum(L) >= sum(R) ? L : R).map(i => p[i]);
    if (bend(sh, hip, knee) < 138 || bend(hip, knee, ank) < 145) throw new Error('stand');
    const f = Math.sign(p[0].x - ear.x) || 1, tall = ank.y - ear.y, cm = heightCm > 0 ? heightCm * 0.89 / tall : 0;
    const head = Math.atan2((ear.x - sh.x) * f, sh.y - ear.y) * DEG, lean = Math.atan2((sh.x - hip.x) * f, hip.y - sh.y) * DEG;
    const line = sh.x + (ank.x - sh.x) * (hip.y - sh.y) / (ank.y - sh.y), hips = (hip.x - line) * f / tall * 100;
    const ahead = cm ? `about ${Math.max(0, Math.round((ear.x - sh.x) * f * cm))} cm in front of your shoulder` : `${Math.max(0, Math.round(head))}° in front of your shoulder`;
    const gl = lean >= 0 ? grade(lean, 6, 12) : grade(-lean, 7, 13);
    return { view, line: [ear, sh, hip, knee, ank], items: [
      { key: 'head', label: 'Head position', grade: grade(head, 17, 27), good: 'Your ear sits over your shoulder.', bad: `Your head sits forward: your ear is ${ahead}.` },
      { key: lean >= 0 ? 'round' : 'back', label: 'Upper body', grade: gl, good: 'Your shoulders sit over your hips.', bad: lean >= 0 ? `Your upper body leans forward by about ${Math.round(lean)}°.` : `Your upper body leans back by about ${Math.round(-lean)}°.` },
      { key: 'hips', label: 'Hips', grade: grade(Math.abs(hips), 3.2, 5.5), good: 'Your hips are in line.', bad: hips > 0 ? 'Your hips are pushed forward of the line between your shoulders and ankles.' : 'Your hips sit behind the line between your shoulders and ankles.' },
    ] };
  }
  if (wide < 0.45) throw new Error('turn-front');
  const tilt = (a, b) => { const d = Math.atan2(a.y - b.y, Math.abs(a.x - b.x)) * DEG; return d; };        // + = left side of the body is lower
  const sT = tilt(p[11], p[12]), hT = tilt(p[23], p[24]), eT = tilt(p[7], p[8]), side = d => (d > 0 ? 'left' : 'right');
  return { view, front: true, line: [mid(p[7], p[8]), S, H, mid(p[25], p[26]), mid(p[27], p[28])], pairs: [[p[7], p[8]], [p[11], p[12]], [p[23], p[24]]], items: [
    { key: 'shoulders', label: 'Shoulder level', grade: grade(Math.abs(sT), 2.5, 5), good: 'Your shoulders are level.', bad: `Your ${side(sT)} shoulder is lower, by about ${Math.abs(sT).toFixed(0)}°.` },
    { key: 'pelvis', label: 'Hip level', grade: grade(Math.abs(hT), 2.5, 5), good: 'Your hips are level.', bad: `Your ${side(hT)} hip is lower, by about ${Math.abs(hT).toFixed(0)}°.` },
    { key: 'tilt', label: 'Head tilt', grade: grade(Math.abs(eT), 4, 8), good: 'Your head is straight.', bad: `Your head tips to your ${side(eT)}, by about ${Math.abs(eT).toFixed(0)}°.` },
  ] };
}
export function rate(results) {
  const items = results.flatMap(r => r.items), score = Math.max(20, 100 - items.reduce((a, x) => a + [0, 12, 26][x.grade], 0)), bad = items.filter(x => x.grade);
  return { score, items, bad, good: !bad.length, word: !bad.length ? 'Good posture' : score >= 76 ? 'Small things to fix' : score >= 50 ? 'Needs some work' : 'Needs work' };
}
const X = {
  tuck: ['Chin Tuck', 'reps', 10, 'Slide your chin straight back, hold for 3 seconds.'], neck: ['Side Neck Stretch', 'timed', 30, 'Ear towards your shoulder, half the time each side.'], chest: ['Doorway Chest Stretch', 'timed', 30, 'Forearms on the door frame, step through gently.'],
  yt: ['Prone Y-T Raise', 'reps', 10, 'Thumbs up, squeeze your shoulder blades.'], pull: ['Band Pull-Apart', 'reps', 12, 'Arms straight, pull the band to your chest.'], bird: ['Bird Dog', 'reps', 8, 'Reach long and keep your hips still.'],
  hip: ['Kneeling Hip Flexor Stretch', 'timed', 40, 'Tuck your hips under, half the time each side.'], bridge: ['Glute Bridge', 'reps', 12, 'Squeeze your glutes at the top.'], dead: ['Dead Bug', 'reps', 8, 'Lower back stays on the floor.'], plank: ['Plank', 'timed', 30, 'One straight line from head to heels.'],
  side: ['Side Plank', 'timed', 30, 'Half the time each side, hips high.'], one: ['Single-Leg Glute Bridge', 'reps', 8, 'Each side, keep your hips level.'], cat: ['Cat-Cow', 'reps', 8, 'Move slowly with your breath.'],
};
const FIX = { head: ['tuck', 'chest', 'yt', 'neck'], round: ['chest', 'yt', 'bird', 'pull'], back: ['dead', 'hip', 'plank'], hips: ['hip', 'bridge', 'dead'], shoulders: ['side', 'yt', 'neck'], pelvis: ['one', 'side', 'bridge'], tilt: ['neck', 'tuck'] };
/** Exercises for what was found, the biggest things first. ok(name) filters for health and equipment. */
export function plan(bad, ok = () => true) {
  const lists = [...bad].sort((a, b) => b.grade - a.grade).map(b => FIX[b.key]), ids = [];
  for (let i = 0; i < 4; i++) for (const l of lists) if (l[i] && !ids.includes(l[i]) && ok(X[l[i]][0])) ids.push(l[i]);
  return ids.slice(0, 6).map(id => { const [name, work_type, work_value, coaching_cue] = X[id]; return { name, sets: 2, work_type, work_value, suggested_weight: 'Bodyweight', difficulty_rpe: 4, coaching_cue, rest_sec: 20 }; });
}
/** Draw the joints, your line and the straight line on the photo. */
export function paint(body, r) {
  const c = body.canvas, g = c.getContext('2d'), L = r.line, s = Math.max(c.width, c.height) / 420, ys = L.map(q => q.y), top = Math.min(...ys), low = L[4];
  g.lineCap = g.lineJoin = 'round'; g.setLineDash([7 * s, 6 * s]); g.strokeStyle = 'rgba(255,255,255,.9)'; g.lineWidth = 1.8 * s; g.beginPath(); g.moveTo(low.x, top - 26 * s); g.lineTo(low.x, low.y); g.stroke(); g.setLineDash([]);
  const path = (pts, w, col) => { g.strokeStyle = col; g.lineWidth = w * s; g.beginPath(); pts.forEach((q, i) => (i ? g.lineTo(q.x, q.y) : g.moveTo(q.x, q.y))); g.stroke(); };
  [L, ...(r.pairs || [])].forEach(x => { path(x, 5, 'rgba(0,0,0,.55)'); path(x, 2.6, '#ff7a1a'); });
  [...L, ...(r.pairs || []).flat()].forEach(q => { g.fillStyle = '#120c09'; g.beginPath(); g.arc(q.x, q.y, 5.4 * s, 0, 7); g.fill(); g.fillStyle = '#ffb070'; g.beginPath(); g.arc(q.x, q.y, 3.4 * s, 0, 7); g.fill(); });
  const pad = 40 * s, xs = [...L, ...(r.pairs || []).flat()].map(q => q.x), w = Math.max(Math.max(...xs) - Math.min(...xs) + pad * 2, (low.y - top + pad * 2) * 0.6), cx = (Math.max(...xs) + Math.min(...xs)) / 2;
  const x0 = Math.max(0, cx - w / 2), y0 = Math.max(0, top - pad * 1.2), W = Math.min(c.width - x0, w), Hh = Math.min(c.height - y0, low.y - y0 + pad), o = document.createElement('canvas'), k = Math.min(1, 520 / Hh);
  o.width = W * k; o.height = Hh * k; o.getContext('2d').drawImage(c, x0, y0, W, Hh, 0, 0, o.width, o.height); return o.toDataURL('image/jpeg', 0.85);
}
export const WHY = {
  net: 'The posture checker needs internet the first time, to get its body tracker. After that it works offline.', old: 'This phone or browser is too old for the posture checker. iPhones need iOS 16.4 or newer.', open: "I couldn't open that picture. Try another one.",
  nobody: "I couldn't find a person in that photo. Stand in good light with your whole body showing.", crop: 'I need to see you from head to feet. Step back and try again.', stand: 'Stand up straight with your legs straight and your arms relaxed, then try again.',
  'turn-side': "That looks like a front photo. For this one, turn so the camera sees you from the side.", 'turn-front': 'That looks like a side photo. For this one, face the camera.',
};
const KEY = 'agon_posture';
export const history = () => { try { const l = JSON.parse(localStorage.getItem(KEY)); return Array.isArray(l) ? l : []; } catch { return []; } };
export function remember(r) { try { localStorage.setItem(KEY, JSON.stringify([...history(), { t: Date.now(), score: r.score }].slice(-40))); } catch { /* full */ } }
