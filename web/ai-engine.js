/* =========================================================
   Agōn — ai-engine.js
   On-device language model (WebLLM on WebGPU). No server.

   Responsibilities (no DOM access here):
   - Detect WebGPU support and 16-bit shader capability
   - Load / reload a model with live progress (downloads once,
     then loads from the browser's Cache Storage, offline)
   - Generate a workout as strict JSON, enforced by a JSON schema
     grammar, streamed so the UI can show progress
   - Report storage usage and whether storage is protected
   ========================================================= */

// Pinned to the version this app was verified against.
const WEBLLM_URL = 'https://esm.run/@mlc-ai/web-llm@0.2.89';

/** f16 builds are smaller/faster; f32 builds run on GPUs without "shader-f16". */
export const MODELS = {
  llama: { name: 'Llama 3.2 3B', size: '~2.3 GB', f16: 'Llama-3.2-3B-Instruct-q4f16_1-MLC', f32: 'Llama-3.2-3B-Instruct-q4f32_1-MLC' },
  qwen:  { name: 'Qwen 2.5 1.5B', size: '~1.6 GB', f16: 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC', f32: 'Qwen2.5-1.5B-Instruct-q4f32_1-MLC' },
  mini:  { name: 'Llama 3.2 1B', size: '~0.9 GB', f16: 'Llama-3.2-1B-Instruct-q4f16_1-MLC', f32: 'Llama-3.2-1B-Instruct-q4f32_1-MLC' },
};
/** Phones get a smaller working memory for the model, so it fits next to everything else. */
const PHONE = typeof navigator !== 'undefined' && (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent)));
const CHAT_OPTS = PHONE ? { context_window_size: 2560 } : undefined;

/** Output contract the model must follow, token by token. */
export const WORKOUT_SCHEMA = {
  type: 'object',
  properties: {
    session_title: { type: 'string' },
    estimated_minutes: { type: 'integer' },
    exercises: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          sets: { type: 'integer' },
          work_type: { type: 'string', enum: ['reps', 'timed'] },
          work_value: { type: 'integer' },
          suggested_weight: { type: 'string' },
          difficulty_rpe: { type: 'integer' },
          coaching_cue: { type: 'string' },
          rest_sec: { type: 'integer' },
        },
        required: ['name', 'sets', 'work_type', 'work_value', 'suggested_weight', 'difficulty_rpe', 'coaching_cue', 'rest_sec'],
      },
    },
  },
  required: ['session_title', 'estimated_minutes', 'exercises'],
};

const state = { lib: null, engine: null, modelId: null, loading: null };

/** WebGPU availability: { ok, f16, reason } */
export async function detectWebGPU() {
  if (!window.isSecureContext) return { ok: false, reason: 'The AI engine needs HTTPS or localhost.' };
  if (!('gpu' in navigator)) return { ok: false, reason: 'This browser has no WebGPU (Chrome/Edge 113+, or Safari on iOS 26+).' };
  try {
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) return { ok: false, reason: 'No compatible GPU found.' };
    return { ok: true, f16: adapter.features.has('shader-f16') };
  } catch (e) {
    return { ok: false, reason: `WebGPU error: ${e.message}` };
  }
}

/** Model id for a model key on this GPU. */
export function resolveModelId(key, gpu) {
  const m = MODELS[key] || MODELS.llama;
  return gpu && gpu.ok && !gpu.f16 ? m.f32 : m.f16;
}

export const loadedModel = () => state.modelId;
export const isLoaded = modelId => !!state.engine && (!modelId || state.modelId === modelId);
export const isLoading = () => !!state.loading;

/**
 * Download (first time) or load from device storage (later).
 * onProgress receives { progress: 0..1, text }.
 * Concurrent calls share one load.
 */
export function loadModel(modelId, onProgress) {
  if (state.loading) return state.loading;
  state.loading = (async () => {
    try {
      if (!state.lib) state.lib = await import(WEBLLM_URL);
      if (state.engine) {
        state.engine.setInitProgressCallback(onProgress);
        await state.engine.reload(modelId, CHAT_OPTS);
      } else {
        state.engine = await state.lib.CreateMLCEngine(modelId, { initProgressCallback: onProgress }, CHAT_OPTS);
      }
      state.modelId = modelId;
      // Ask the browser not to evict gigabytes of model weights under storage pressure.
      if (navigator.storage && navigator.storage.persist) await navigator.storage.persist().catch(() => {});
    } catch (err) {
      try { if (state.engine) await state.engine.unload(); } catch { /* already gone */ }
      state.engine = null;
      state.modelId = null;
      err.libraryMissing = !state.lib;
      throw err;
    } finally {
      state.loading = null;
    }
  })();
  return state.loading;
}

/** Storage telemetry: { usage, quota, persisted } in bytes (null when unknown). */
export async function storageStatus() {
  let usage = null, quota = null, persisted = false;
  try {
    if (navigator.storage && navigator.storage.estimate) ({ usage = null, quota = null } = await navigator.storage.estimate());
    if (navigator.storage && navigator.storage.persisted) persisted = await navigator.storage.persisted();
  } catch { /* unsupported */ }
  return { usage, quota, persisted };
}

/** Ask for persistent storage explicitly (from a user tap). */
export async function requestPersistence() {
  try { return navigator.storage && navigator.storage.persist ? await navigator.storage.persist() : false; }
  catch { return false; }
}

/** Strict parse first, then the outermost {...} block. */
export function parseJSONLoose(text) {
  try { return JSON.parse(text); } catch { /* fall through */ }
  const a = text.indexOf('{'), b = text.lastIndexOf('}');
  if (a >= 0 && b > a) return JSON.parse(text.slice(a, b + 1));
  throw new Error('No JSON found in model output');
}

/** System prompt with the athlete's real context. */
export function buildSystemPrompt(ctx) {
  const unitWord = ctx.unit === 'lbs' ? 'pounds (lbs)' : 'kilograms (kg)';
  return `You are an elite strength & conditioning coach. Design ONE training session and reply with JSON only.

ATHLETE
- Available equipment: ${ctx.equipment}. Use ONLY this equipment. Bodyweight moves are always allowed.
- Weight unit: ${unitWord}. Write suggested_weight as an exact load like "22.5 ${ctx.unit}", "16 ${ctx.unit} each", or "Bodyweight" / "Medium band".
- Experience: ${ctx.level}. Strength tiers: ${ctx.tiers}.
${ctx.athlete ? `- Athlete: ${ctx.athlete}. Choose exercises and loads that fit this body; NEVER prescribe movements unsafe for the listed conditions, and keep effort moderate (RPE ≤ 6) for heart/lung conditions or pregnancy.\n` : ''}
${ctx.recentLoads ? `- Recent working weights: ${ctx.recentLoads}. Progress these sensibly (small increases when RPE allows).\n` : ''}- Default length: ${ctx.duration} minutes unless the request states another.

RULES
1. Follow the request exactly. Rounds = sets. Use exact rest times, set counts and exercises when given.
2. work_type "reps": work_value = reps. work_type "timed": work_value = seconds of work.
3. rest_sec = rest after each set in seconds. Compounds usually 90-180, accessories 45-75 unless told otherwise.
4. difficulty_rpe = target effort 1-10.
5. coaching_cue = one precise technical form cue, max 12 words.
6. Total time (work + rest) should match the target minutes. Count about 3.5 seconds per rep.
7. Start with one short warm-up exercise for sessions of 20+ minutes without a fixed structure.
8. Use plain, common exercise names (e.g. "Push-ups", "Goblet squats", "Dumbbell rows", "Romanian deadlifts", "Plank"), no extra words. Rest times in multiples of 15 seconds; timed work in multiples of 5 seconds.
8. Usually 3-8 exercises. session_title max 5 words, professional.

Exact shape:
{"session_title":"Upper Pull Strength","estimated_minutes":45,"exercises":[{"name":"Dumbbell Bent-Over Row","sets":4,"work_type":"reps","work_value":8,"suggested_weight":"22.5 kg each","difficulty_rpe":8,"coaching_cue":"Brace, flat back, drive elbows to hips.","rest_sec":90}]}`;
}

/**
 * Generate a workout object (unvalidated) from the loaded model.
 * @param {{system:string, user:string, temperature?:number, onChars?:(n:number)=>void}} req
 */
export async function generateJSON({ system, user, temperature = 0.4, onChars }) {
  if (!state.engine) throw new Error('AI model is not loaded');
  let text = '';
  const stream = await state.engine.chat.completions.create({
    messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    stream: true,
    temperature,
    max_tokens: PHONE ? 1400 : 1800,
    response_format: { type: 'json_object', schema: JSON.stringify(WORKOUT_SCHEMA) },
  });
  for await (const chunk of stream) {
    text += (chunk.choices[0] && chunk.choices[0].delta && chunk.choices[0].delta.content) || '';
    if (onChars) onChars(text.length);
  }
  return parseJSONLoose(text);
}


/* =====================================================================
   COACH LAB — offline sports-science engine
   Deterministic, evidence-based rules (work instantly in Airplane Mode),
   plus a grounded chat that uses the on-device AI model when it's installed.
   ===================================================================== */

export const COACH_GOALS = {
  hypertrophy: { label: 'Build muscle', protein: 1.8, kcalAdj: 0.08, reps: '8–12', sets: '3–4', rest: '60–120 s', rpe: '7–9', restSec: 90 },
  strength:    { label: 'Get stronger', protein: 1.8, kcalAdj: 0.05, reps: '3–6', sets: '3–5', rest: '2–4 min', rpe: '7–9', restSec: 180 },
  cut:         { label: 'Lean cut', protein: 2.2, kcalAdj: -0.2, reps: '6–12', sets: '3–4', rest: '60–120 s', rpe: '7–9', restSec: 90 },
  endurance:   { label: 'Endurance', protein: 1.6, kcalAdj: 0, reps: '15–20', sets: '2–3', rest: '30–60 s', rpe: '6–8', restSec: 45 },
};

const r5 = v => Math.round(v / 5) * 5;
const r1 = v => Math.round(v * 10) / 10;

/* ---------- 1. Precision nutrition & fueling ---------- */
const FOODS = {
  pre: {
    omnivore: [['Oats (60 g) cooked with milk, a banana and honey', 15], ['Rice (150 g cooked) with chicken breast (100 g)', 32], ['Toast (2 slices) with eggs (2) and fruit', 17], ['Greek yogurt (200 g) with granola and berries', 22]],
    vegetarian: [['Oats (60 g) cooked with milk, a banana and honey', 15], ['Greek yogurt (200 g) with granola and berries', 22], ['Toast (2 slices) with eggs (2) and fruit', 17], ['Rice (150 g cooked) with paneer (80 g) and peas', 20]],
    vegan: [['Oats (60 g) with soy milk, a banana and maple syrup', 14], ['Toast (2 slices) with peanut butter and banana', 13], ['Rice (150 g cooked) with tofu (120 g)', 20], ['Bagel with hummus and a piece of fruit', 12]],
  },
  post: {
    omnivore: [['Chicken (150 g), rice (200 g cooked) and vegetables', 48], ['Eggs (3) on toast with a glass of milk', 27], ['Salmon (150 g), potatoes and greens', 34], ['Greek yogurt (250 g), oats and fruit', 27], ['Tuna (1 can) pasta with tomato sauce', 35]],
    vegetarian: [['Eggs (3) on toast with a glass of milk', 27], ['Greek yogurt (250 g), oats and fruit', 27], ['Cottage cheese (200 g) with fruit and toast', 28], ['Lentil dahl (300 g) with rice and yogurt', 24]],
    vegan: [['Tofu (200 g) stir-fry with rice and vegetables', 30], ['Lentil dahl (300 g) with rice', 21], ['Tempeh (150 g) bowl with quinoa and greens', 33], ['Soy milk smoothie (400 ml) with oats, banana and peanut butter', 24]],
  },
};
/* Meals from food at home. Protein is for the portion shown; level 0 = vegan, 1 = vegetarian, 2 = meat or fish. */
const HOME_PROTEIN = [
  [/chicken/i, 'chicken (150 g)', 45, 2], [/turkey/i, 'turkey (150 g)', 43, 2], [/salmon/i, 'salmon (150 g)', 32, 2], [/tuna/i, 'tuna (1 can)', 26, 2], [/beef|steak|mince/i, 'beef (150 g)', 38, 2],
  [/pork|ham\b/i, 'pork (150 g)', 38, 2], [/prawn|shrimp/i, 'prawns (150 g)', 34, 2], [/\bfish|cod|mackerel|sardine/i, 'fish (150 g)', 32, 2],
  [/^(?!.*(noodle|plant)).*\beggs?\b/i, 'eggs (3)', 19, 1], [/cottage cheese/i, 'cottage cheese (200 g)', 23, 1], [/yog(h)?urt|skyr/i, 'yogurt (250 g)', 20, 1, 'sweet'], [/paneer|halloumi/i, 'paneer (80 g)', 15, 1],
  [/tofu/i, 'tofu (200 g)', 26, 0], [/tempeh/i, 'tempeh (150 g)', 29, 0], [/lentil|dahl|\bdal\b/i, 'lentils (250 g cooked)', 22, 0], [/chickpea|hummus/i, 'chickpeas (200 g)', 15, 0], [/^(?!.*(green|coffee|jelly|vanilla)).*\bbeans?\b/i, 'beans (200 g)', 15, 0], [/edamame/i, 'edamame (150 g)', 17, 0],
];
const HOME_CARB = /\brice\b|pasta|spaghetti|noodle|potato|bread|toast|tortilla|wrap|quinoa|couscous|bagel/i, HOME_VEG = /broccoli|spinach|carrot|tomato|pepper|onion|lettuce|salad|cucumber|courgette|zucchini|mushroom|cabbage|kale|\bpeas\b|green bean|cauliflower|\bcorn\b|asparagus|vegetable|greens/i,
  HOME_FRUIT = /banana|apple|berr(y|ies)|orange|mango|grape|\bfruit|kiwi|\bpear|peach|pineapple/i, HOME_OATS = /\boats?\b|oatmeal|granola|muesli/i;
export function kitchenMeals(foods = [], diet = 'omnivore') {
  const max = diet === 'vegan' ? 0 : diet === 'vegetarian' ? 1 : 2, low = x => String(x).toLowerCase(), pick = re => foods.filter(f => re.test(f)).map(low);
  const carbs = pick(HOME_CARB), veg = pick(HOME_VEG), fruit = pick(HOME_FRUIT), oats = pick(HOME_OATS);
  const plantBased = /vegan|plant|soy|soya|oat|coconut|almond/i;
  return HOME_PROTEIN.filter(p => p[3] <= max && foods.some(f => p[0].test(f)) || (p[3] === 1 && max === 0 && foods.some(f => p[0].test(f) && plantBased.test(f) && p[4])))
    .slice(0, 4).map((p, i) => {
      const sides = p[4] ? [oats[0], fruit[i % (fruit.length || 1)]] : [carbs[i % (carbs.length || 1)], veg[i % (veg.length || 1)]];
      const parts = [p[1], ...sides.filter(Boolean)], text = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0];
      return { text: text[0].toUpperCase() + text.slice(1), protein: p[4] && max === 0 ? 10 : p[2] };
    });
}
/** MET values for a session type (Compendium of Physical Activities). */
const MET = { strength: 5, conditioning: 8, mobility: 2.5 };

/**
 * Daily targets from body, goal and today's planned training.
 * ctx = { weightKg, heightCm, age, sex, goal, diet, training: [{ minutes, kind }], conditions: [] }
 */
export function nutritionPlan(ctx) {
  const kg = +ctx.weightKg, cm = +ctx.heightCm, age = +ctx.age;
  if (!kg || !cm || !age || !ctx.sex) return { missing: true };
  const goalKey = COACH_GOALS[ctx.goal] ? ctx.goal : 'hypertrophy';
  const G = COACH_GOALS[goalKey], cond = ctx.conditions || [];
  const notes = [];
  // Mifflin–St Jeor resting energy, a light-activity day, plus today's training
  const bmr = 10 * kg + 6.25 * cm - 5 * age + (ctx.sex === 'male' ? 5 : -161);
  const base = bmr * 1.35;
  const trainMin = (ctx.training || []).reduce((s, t) => s + (t.minutes || 0), 0);
  const trainKcal = (ctx.training || []).reduce((s, t) => s + MET[t.kind || 'strength'] * kg * 0.0175 * (t.minutes || 0), 0);
  let adj = G.kcalAdj;
  const noDeficit = age < 18 || cond.includes('pregnant');
  if (adj < 0 && noDeficit) { adj = 0; notes.push(age < 18 ? 'Under 18: no calorie deficit. Growing bodies need full fuel; focus on training and food quality.' : 'Pregnant: no calorie deficit. Follow your midwife or doctor on energy needs.'); }
  if (cond.includes('pregnant')) notes.push('Pregnancy usually adds about 340 kcal a day in the second trimester and 450 in the third.');
  let kcal = (base + trainKcal) * (1 + adj);
  if (adj < 0) kcal = Math.max(kcal, base + trainKcal - 600, bmr * 1.1);   // gentle deficit, never below ~resting needs
  kcal = r5(kcal);
  const protein = Math.round(kg * G.protein);
  let fat = Math.round(Math.max(kg * 0.8, (kcal * 0.25) / 9));
  fat = Math.min(fat, Math.round((kcal * 0.35) / 9));
  let carbs = Math.max(0, Math.round((kcal - protein * 4 - fat * 9) / 4));
  if (goalKey === 'endurance' && trainMin >= 60 && carbs < kg * 5) notes.push(`Long endurance day: aim for at least ${Math.round(kg * 5)} g of carbs (5 g per kg) to keep your glycogen topped up.`);
  const water = r1((kg * 35 + (trainMin / 60) * 600) / 1000);
  if (cond.includes('heart')) notes.push('With a heart or lung condition, check fluid and salt targets with your doctor.');
  const preCarb = Math.round(kg * 1), postProt = Math.round(kg * 0.35);
  const diet = FOODS.pre[ctx.diet] ? ctx.diet : 'omnivore';
  return {
    goal: goalKey, goalLabel: G.label, kcal, protein, carbs, fat, water, bmr: r5(bmr), trainKcal: r5(trainKcal), trainMin,
    perKg: { protein: G.protein, carbs: r1(carbs / kg), fat: r1(fat / kg) },
    timing: trainMin ? [
      `1–3 hours before: about ${preCarb} g of carbs and ${Math.round(kg * 0.25)} g of protein, low in fat and fibre so it sits light.`,
      `During: sip water; for sessions over 60 minutes add 30–60 g of carbs an hour (sports drink, banana).`,
      `Within 2 hours after: ${postProt}–${Math.round(kg * 0.4)} g of protein plus carbs to refuel.`,
      `Spread protein over 3–5 meals of about ${Math.round(kg * 0.4)} g each; a slow protein (casein, yogurt, cottage cheese) before bed helps overnight repair.`,
    ] : [
      `Rest day: same protein (${protein} g), slightly fewer carbs. Spread protein over 3–5 meals of about ${Math.round(kg * 0.4)} g.`,
    ],
    pre: FOODS.pre[diet].slice(0, 3).map(([t, p]) => ({ text: t, protein: p })),
    post: FOODS.post[diet].slice(0, 3).map(([t, p]) => ({ text: t, protein: p })),
    notes,
  };
}

/* ---------- 2. Recovery & rest ---------- */
const REGION_NAMES = { push: 'chest, shoulders and triceps', pull: 'back and biceps', lower: 'legs and glutes', core: 'core' };
const MOBILITY = {
  push: [['Doorway chest stretch', 45, 'Forearm on the frame, step through until the chest opens.'], ['Thoracic rotation', 60, 'Hips still, rotate through the upper back.'], ['Overhead triceps stretch', 30, 'Elbow up, gently press it back.']],
  pull: [["Child's pose", 60, 'Sink the hips back, reach long, breathe into the ribs.'], ['Cat-cow', 60, 'Move one vertebra at a time.'], ['Dead hang', 30, 'Relax the shoulders and let the spine lengthen.']],
  lower: [['Hip flexor stretch', 45, 'Tuck the pelvis, squeeze the back glute.'], ['Hamstring stretch', 45, 'Hinge with a long back, soft knee.'], ['Deep squat hold', 60, 'Heels down, elbows press the knees out.'], ['Pigeon stretch', 45, 'Square the hips, breathe into the glute.']],
  core: [['Cobra stretch', 30, 'Hips down, lift the chest gently.'], ['Supine twist', 45, 'Knees to one side, shoulders stay down.']],
};
/**
 * ctx = { sessions: [{ daysAgo, minutes, rpe, regions: { push, pull, lower, core } }], streak, goal, age, conditions }
 * Fatigue decays with a ~36 h half-life (sets × effort), compared with a per-region tolerance.
 */
export function recoveryPlan(ctx) {
  const goalKey = COACH_GOALS[ctx.goal] ? ctx.goal : 'hypertrophy', G = COACH_GOALS[goalKey];
  const sessions = ctx.sessions || [];
  const fat = { push: 0, pull: 0, lower: 0, core: 0 };
  sessions.forEach(s => {
    const decay = Math.pow(0.5, (s.daysAgo * 24 + 12) / 36), eff = (s.rpe || 7) / 8;
    Object.keys(fat).forEach(r => { fat[r] += (s.regions[r] || 0) * eff * decay; });
  });
  const tol = { push: 12, pull: 12, lower: 14, core: 16 };
  const fatigue = {};
  Object.keys(fat).forEach(r => {
    const score = Math.min(100, Math.round((fat[r] / tol[r]) * 100));
    fatigue[r] = { score, status: score >= 70 ? 'fatigued' : score >= 40 ? 'recovering' : 'fresh', label: REGION_NAMES[r] };
  });
  const last7 = sessions.filter(s => s.daysAgo < 7), last28 = sessions.filter(s => s.daysAgo < 28);
  const hard7 = last7.filter(s => (s.rpe || 7) >= 8).length;
  let consecutive = 0;
  for (let d = 0; d < 14; d++) { if (sessions.some(s => s.daysAgo === d)) consecutive++; else if (d > 0) break; }
  const avgFatigue = Object.values(fatigue).reduce((a, f) => a + f.score, 0) / 4;
  const readiness = Math.max(5, Math.min(100, Math.round(100 - avgFatigue * 0.6 - Math.max(0, consecutive - 3) * 8 - Math.max(0, hard7 - 3) * 6)));
  // Deload: 4+ weeks of steady training (≥3 sessions/week) or a long unbroken streak
  const weeks = [0, 1, 2, 3].map(w => sessions.filter(s => s.daysAgo >= w * 7 && s.daysAgo < (w + 1) * 7).length);
  const steady = weeks.every(n => n >= 3);
  const deloadDue = steady || (ctx.streak || 0) >= 24 || readiness < 35;
  const deload = deloadDue
    ? { due: true, why: steady ? 'Four straight weeks of 3+ sessions.' : readiness < 35 ? 'Your fatigue is stacking up.' : `A ${ctx.streak}-day streak without a lighter week.`,
        how: 'For one week: cut sets by about 40–50% and keep the weights and technique crisp (RPE 6–7). Then return at full volume.' }
    : { due: false, why: last28.length ? `About ${Math.max(1, 4 - weeks.filter(n => n >= 3).length)} more solid week${4 - weeks.filter(n => n >= 3).length === 1 ? '' : 's'} before a lighter week makes sense.` : 'Train consistently for 4–6 weeks, then take a lighter week.',
        how: 'Plan a deload every 4–6 weeks of hard training, or sooner if sleep, mood or performance drop.' };
  const age = +ctx.age || 30;
  const sleep = { hours: age < 18 ? '8–10' : age >= 65 ? '7–8' : hard7 >= 4 ? '8–9' : '7–9',
    tips: ['Same bed and wake time every day, weekends too.', 'No caffeine within 8 hours of bed.', 'Dark, cool room (about 18 °C); screens off 30–60 minutes before.', 'A protein-rich evening meal or snack supports overnight repair.'] };
  const sore = Object.entries(fatigue).filter(([, f]) => f.status !== 'fresh').sort((a, b) => b[1].score - a[1].score).map(([r]) => r);
  const SIDED = /hip flexor|hamstring|pigeon|doorway|triceps stretch|twist/i;
  const mob = (sore.length ? sore : ['lower', 'pull']).slice(0, 2).flatMap(r => MOBILITY[r].map(([name, secs, cue]) => ({ name, secs, cue, region: r, sides: SIDED.test(name) ? 2 : 1 }))).slice(0, 6);
  const freshest = Object.entries(fatigue).sort((a, b) => a[1].score - b[1].score)[0];
  const today = readiness < 40
    ? 'Take a rest day or 20–30 minutes of easy movement (walk, mobility). You will come back stronger.'
    : sore.length
      ? `Train, but rotate: your ${REGION_NAMES[freshest[0]]} ${freshest[1].score < 40 ? 'are fresh' : 'are the freshest'}. Give your ${REGION_NAMES[sore[0]]} another day.`
      : 'You are well recovered. A hard session today is a great idea.';
  return {
    goal: goalKey, readiness, fatigue, consecutive, hard7, sessions7: last7.length, deload, sleep, mobility: mob, today,
    rest: { between: G.rest, sec: G.restSec, note: `${G.label}: rest ${G.rest} between sets. Compound lifts take the longer end, isolation and core the shorter.`,
      muscle: 'Give a muscle group 48–72 hours before training it hard again.' },
  };
}

/* ---------- 3. Best exercise & biomechanics advisor ---------- */
export const MUSCLES = [
  // chest & shoulders
  ['chest', 'Chest'], ['upperchest', 'Upper chest'], ['serratus', 'Serratus'],
  ['shoulders', 'Shoulders'], ['frontdelts', 'Front delts'], ['sidedelts', 'Side delts'], ['reardelts', 'Rear delts'], ['rotatorcuff', 'Rotator cuff'],
  // back
  ['lats', 'Lats'], ['back', 'Upper back'], ['traps', 'Traps'], ['lowerback', 'Lower back'],
  // arms
  ['biceps', 'Biceps'], ['brachialis', 'Brachialis'], ['triceps', 'Triceps'], ['forearms', 'Forearms'], ['grip', 'Grip'],
  // core
  ['core', 'Core'], ['abs', 'Abs'], ['obliques', 'Obliques'], ['hipflexors', 'Hip flexors'],
  // legs
  ['quads', 'Quads'], ['hamstrings', 'Hamstrings'], ['glutes', 'Glutes'], ['adductors', 'Inner thighs'], ['abductors', 'Outer hips'],
  ['calves', 'Calves'], ['tibialis', 'Shins'],
  // other
  ['neck', 'Neck'], ['conditioning', 'Conditioning'],
];
/** Picker sections for MUSCLES. */
export const MUSCLE_SECTIONS = [
  ['Chest & shoulders', ['chest', 'upperchest', 'serratus', 'shoulders', 'frontdelts', 'sidedelts', 'reardelts', 'rotatorcuff']],
  ['Back', ['lats', 'back', 'traps', 'lowerback']],
  ['Arms', ['biceps', 'brachialis', 'triceps', 'forearms', 'grip']],
  ['Core', ['core', 'abs', 'obliques', 'hipflexors']],
  ['Legs', ['quads', 'hamstrings', 'glutes', 'adductors', 'abductors', 'calves', 'tibialis']],
  ['Other', ['neck', 'conditioning']],
];
/* eq: what it needs (any one). m: muscle → how well it trains it (1–10). why: the biomechanics. setup: joint-friendly set-up. */
const EX_DB = [
  { n: 'Barbell Bench Press', eq: ['barbell'], m: { chest: 9, triceps: 7, shoulders: 6 }, load: true, why: 'Most loadable horizontal press; long chest moment arm at the bottom drives pec growth and strength.', setup: 'Shoulder blades pinned back and down, feet planted, bar to the lower chest, elbows about 45° from the body.' },
  { n: 'Dumbbell Bench Press', eq: ['dumbbells+bench'], m: { chest: 9, triceps: 6, shoulders: 6 }, load: true, why: 'Deeper stretch than a barbell and each side works alone, fixing imbalances.', setup: 'Elbows 30–45°, lower until you feel a stretch, press up and slightly in.' },
  { n: 'Dumbbell Floor Press', eq: ['dumbbells'], m: { chest: 7, triceps: 8, shoulders: 5 }, load: true, why: 'The floor limits depth, so it is shoulder-friendly and strong at lockout.', setup: 'Upper arms touch the floor softly each rep; no bouncing.' },
  { n: 'Incline Dumbbell Press', eq: ['dumbbells+bench'], m: { chest: 8, shoulders: 7, triceps: 6 }, load: true, why: 'A 30° incline shifts work to the upper chest fibres.', setup: 'Bench at about 30°, not steeper, so the shoulders don\'t take over.' },
  { n: 'Push-Up', eq: ['bodyweight'], m: { chest: 7, triceps: 6, shoulders: 5, core: 4 }, why: 'Free shoulder blades move naturally, kind to the shoulder; scales from knees to weighted.', setup: 'Hands under shoulders, body in one line, chest to fist height.' },
  { n: 'Dips', eq: ['bodyweight', 'bench'], m: { chest: 7, triceps: 9, shoulders: 6 }, why: 'Huge triceps and lower-chest load at a deep stretch.', setup: 'Lean slightly forward, stop when shoulders reach elbow height.', avoid: ['shoulder'] },
  { n: 'Machine Chest Press', eq: ['machines'], m: { chest: 8, triceps: 6, shoulders: 5 }, load: true, why: 'Stable path lets you push close to failure safely.', setup: 'Handles at mid-chest, shoulder blades back against the pad.' },
  { n: 'Cable Fly', eq: ['cables'], m: { chest: 8, shoulders: 3 }, why: 'Constant tension through the whole arc, strongest where dumbbells go slack.', setup: 'Soft elbows, hug a big tree, squeeze across the body.' },
  { n: 'Pull-Up', eq: ['pullup_bar'], m: { lats: 10, biceps: 7, back: 6, grip: 6, core: 4 }, why: 'Vertical pull with full overhead stretch; the best lat builder per minute.', setup: 'Full hang, pull the chest to the bar, elbows to the ribs.', avoid: ['shoulder'] },
  { n: 'Lat Pulldown', eq: ['machines', 'cables'], m: { lats: 9, biceps: 6, back: 5 }, load: true, why: 'Same pattern as pull-ups with any load you need.', setup: 'Pull to the upper chest, slight lean back, no swinging.' },
  { n: 'Barbell Row', eq: ['barbell'], m: { back: 9, lats: 7, reardelts: 6, biceps: 5, hamstrings: 3 }, load: true, why: 'Heavy horizontal pull for mid-back thickness.', setup: 'Torso about 45°, flat back, bar to the belly button.', avoid: ['back'] },
  { n: 'Dumbbell Row', eq: ['dumbbells'], m: { back: 8, lats: 8, reardelts: 5, biceps: 5 }, load: true, why: 'Supported, one arm at a time: big range and low back strain.', setup: 'Hand on bench or knee, pull the elbow to the hip, no twisting.' },
  { n: 'Seated Cable Row', eq: ['cables'], m: { back: 8, lats: 7, reardelts: 5, biceps: 5 }, load: true, why: 'Back-friendly row with constant tension.', setup: 'Sit tall, pull to the belly button, let the shoulders reach forward at the stretch.' },
  { n: 'Inverted Row', eq: ['pullup_bar', 'barbell'], m: { back: 8, lats: 6, reardelts: 6, biceps: 5, core: 4 }, why: 'Bodyweight horizontal pull; easy to scale by foot position.', setup: 'Body in one line, pull the chest to the bar.' },
  { n: 'Band Row', eq: ['bands'], m: { back: 7, lats: 6, reardelts: 5, biceps: 4 }, why: 'Tension peaks at the squeeze, perfect for mid-back control.', setup: 'Tall chest, elbows drive back, pause at the end.' },
  { n: 'Overhead Press', eq: ['barbell', 'dumbbells', 'kettlebell'], m: { shoulders: 10, triceps: 7, core: 5 }, load: true, why: 'Most loadable shoulder press, plus full-body bracing.', setup: 'Glutes and abs tight, ribs down, press in a straight line, head through at the top.', avoid: ['shoulder'] },
  { n: 'Lateral Raise', eq: ['dumbbells', 'cables', 'bands'], m: { shoulders: 9 }, why: 'Isolates the side delt that gives shoulder width.', setup: 'Lead with the elbows, raise to shoulder height, slight forward lean.' },
  { n: 'Rear Delt Fly', eq: ['dumbbells', 'cables', 'bands'], m: { reardelts: 9, back: 5 }, why: 'Balances pressing and supports shoulder health.', setup: 'Hinge forward, soft elbows, sweep out wide.' },
  { n: 'Face Pull', eq: ['cables', 'bands'], m: { reardelts: 9, back: 6 }, why: 'Rear delts plus rotator cuff: posture and shoulder insurance.', setup: 'Pull to the forehead, thumbs back, elbows high.' },
  { n: 'Band Pull-Apart', eq: ['bands'], m: { reardelts: 8, back: 6 }, why: 'High-rep upper-back work you can do anywhere.', setup: 'Arms straight, squeeze the shoulder blades.' },
  { n: 'Dumbbell Curl', eq: ['dumbbells', 'kettlebell'], m: { biceps: 9, grip: 4 }, load: true, why: 'Supinating grip trains both biceps functions.', setup: 'Elbows pinned, control the way down (2–3 s).' },
  { n: 'Chin-Up', eq: ['pullup_bar'], m: { biceps: 9, lats: 9, back: 5 }, why: 'Underhand grip puts heavy load on the biceps at a long length.', setup: 'Palms facing you, full hang, chest to bar.', avoid: ['shoulder'] },
  { n: 'Hammer Curl', eq: ['dumbbells'], m: { biceps: 7, grip: 7 }, load: true, why: 'Neutral grip adds the brachialis and forearms.', setup: 'Thumbs up, elbows still, slow lower.' },
  { n: 'Overhead Triceps Extension', eq: ['dumbbells', 'cables', 'bands'], m: { triceps: 10 }, load: true, why: 'Trains the long head at its longest, the strongest growth stimulus.', setup: 'Elbows narrow and pointing up, lower behind the head, keep ribs down.' },
  { n: 'Close-Grip Bench Press', eq: ['barbell'], m: { triceps: 9, chest: 6, shoulders: 5 }, load: true, why: 'Heaviest triceps exercise.', setup: 'Hands shoulder-width, elbows tucked, bar to the lower chest.' },
  { n: 'Diamond Push-Up', eq: ['bodyweight'], m: { triceps: 8, chest: 5 }, why: 'Narrow hands shift a push-up onto the triceps.', setup: 'Hands under the chest, elbows brush the ribs.' },
  { n: 'Barbell Back Squat', eq: ['barbell'], m: { quads: 10, glutes: 8, core: 5 }, load: true, why: 'Most loadable leg exercise; deep knee and hip bend.', setup: 'Big breath and brace, sit between the heels, knees follow the toes.', avoid: ['knee', 'back'] },
  { n: 'Goblet Squat', eq: ['dumbbells', 'kettlebell'], m: { quads: 8, glutes: 6, core: 5 }, load: true, why: 'Front load keeps the torso upright: deep, back-friendly squatting.', setup: 'Weight at the chest, elbows inside the knees, sit straight down.' },
  { n: 'Bulgarian Split Squat', eq: ['bench', 'dumbbells', 'bodyweight'], m: { quads: 9, glutes: 8 }, load: true, why: 'Single-leg, huge stretch on the front quad and glute with light weights.', setup: 'Front shin near vertical, drop straight down, rear foot laces on the bench.', avoid: ['knee'] },
  { n: 'Leg Press', eq: ['machines'], m: { quads: 9, glutes: 6 }, load: true, why: 'Heavy quad work without loading the spine.', setup: 'Feet shoulder-width, lower until hips start to tuck, never lock the knees.' },
  { n: 'Bodyweight Squat', eq: ['bodyweight'], m: { quads: 5, glutes: 4 }, why: 'Pattern practice and endurance; add tempo to make it harder.', setup: 'Sit back, knees out, chest proud.' },
  { n: 'Romanian Deadlift', eq: ['barbell', 'dumbbells', 'kettlebell'], m: { hamstrings: 10, glutes: 8, back: 4, grip: 5 }, load: true, why: 'Loads the hamstrings at long length, the best hamstring builder.', setup: 'Soft knees, push the hips back, weight close to the legs, flat back.', avoid: ['back'] },
  { n: 'Barbell Deadlift', eq: ['barbell'], m: { glutes: 9, hamstrings: 8, back: 8, grip: 8, quads: 5 }, load: true, why: 'The heaviest full-body pull.', setup: 'Bar over mid-foot, shins to bar, brace and push the floor away.', avoid: ['back'] },
  { n: 'Hip Thrust', eq: ['bench', 'barbell', 'dumbbells'], m: { glutes: 10, hamstrings: 4 }, load: true, why: 'Peak glute tension at full hip extension.', setup: 'Upper back on the bench, chin tucked, drive through the heels, pause at the top.' },
  { n: 'Glute Bridge', eq: ['bodyweight'], m: { glutes: 7, hamstrings: 4 }, why: 'Floor version of the hip thrust; scales well.', setup: 'Heels close, ribs down, squeeze 1 s at the top.' },
  { n: 'Kettlebell Swing', eq: ['kettlebell', 'dumbbells'], m: { glutes: 8, hamstrings: 7, conditioning: 8, grip: 5 }, load: true, why: 'Explosive hip hinge for power and conditioning.', setup: 'Hinge, don\'t squat; snap the hips; arms are just ropes.', avoid: ['back'] },
  { n: 'Leg Curl', eq: ['machines'], m: { hamstrings: 9 }, load: true, why: 'Isolates knee flexion, the half of the hamstrings RDLs miss.', setup: 'Hips down on the pad, control the way back.' },
  { n: 'Nordic Curl', eq: ['bodyweight'], m: { hamstrings: 10 }, why: 'Eccentric hamstring strength that cuts strain risk.', setup: 'Anchor the ankles, lower as slowly as you can, push back up with the hands.', avoid: ['knee'] },
  { n: 'Walking Lunge', eq: ['bodyweight', 'dumbbells'], m: { quads: 7, glutes: 7 }, load: true, why: 'Single-leg strength and balance through a long range.', setup: 'Tall torso, back knee kisses the floor.', avoid: ['knee'] },
  { n: 'Step-Up', eq: ['bench', 'dumbbells', 'bodyweight'], m: { quads: 7, glutes: 7 }, load: true, why: 'Knee-friendly single-leg work.', setup: 'Whole foot on the box, drive through the front heel, finish tall.' },
  { n: 'Calf Raise', eq: ['bodyweight', 'dumbbells', 'machines'], m: { calves: 9 }, load: true, why: 'Full stretch and pause beats bouncing.', setup: 'Off a step edge, 2 s pause at the bottom stretch.' },
  { n: 'Plank', eq: ['bodyweight'], m: { core: 7 }, why: 'Anti-extension bracing that carries into every lift.', setup: 'Squeeze the glutes, ribs down, keep breathing.' },
  { n: 'Dead Bug', eq: ['bodyweight'], m: { core: 7 }, why: 'Back-friendly deep core control.', setup: 'Low back glued down, move slowly.' },
  { n: 'Hanging Knee Raise', eq: ['pullup_bar'], m: { core: 9, grip: 5 }, why: 'Loads the lower abs through a big range.', setup: 'Curl the pelvis up, don\'t swing.' },
  { n: 'Ab Wheel Rollout', eq: ['bodyweight'], m: { core: 10 }, why: 'Very hard anti-extension at a long length.', setup: 'Start from the knees, ribs down, only go as far as the back stays flat.', avoid: ['back'] },
  { n: 'Pallof Press', eq: ['cables', 'bands'], m: { core: 8 }, why: 'Anti-rotation core strength, spine-safe.', setup: 'Side-on to the anchor, press straight out, resist the twist.' },
  { n: 'Cable Woodchopper', eq: ['cables', 'bands'], m: { core: 8 }, why: 'Rotational power through the hips and trunk.', setup: 'Rotate through the hips, arms long.' },
  { n: "Farmer's Carry", eq: ['dumbbells', 'kettlebell'], m: { grip: 10, core: 7, back: 5, conditioning: 5 }, load: true, why: 'Grip, posture and work capacity in one.', setup: 'Tall posture, short quick steps, squeeze hard.' },
  { n: 'Dead Hang', eq: ['pullup_bar'], m: { grip: 9, lats: 3 }, why: 'Grip endurance and shoulder decompression.', setup: 'Active shoulders, squeeze the bar.' },
  { n: 'Burpee', eq: ['bodyweight'], m: { conditioning: 9, chest: 3, quads: 3 }, why: 'Full-body, equipment-free conditioning.', setup: 'Chest down, explode up, land softly.', avoid: ['knee', 'heart'] },
  { n: 'Mountain Climber', eq: ['bodyweight'], m: { conditioning: 7, core: 5 }, why: 'Low-impact intervals with core work.', setup: 'Hips low, drive the knees fast.' },
  { n: 'Jump Rope', eq: ['other', 'bodyweight'], m: { conditioning: 8, calves: 5 }, why: 'Efficient cardio with ankle stiffness training.', setup: 'Small hops, wrists turn the rope.', avoid: ['knee'] },
  { n: 'Battle Ropes', eq: ['other', 'machines'], m: { conditioning: 8, shoulders: 5 }, why: 'Upper-body conditioning with no impact.', setup: 'Athletic stance, waves from the shoulders, keep breathing.' },
];
/* How the exercises above also train the smaller, more specific muscles. */
const EX_AUG = {
  'Barbell Bench Press': { upperchest: 5, frontdelts: 6 }, 'Dumbbell Bench Press': { upperchest: 5, frontdelts: 5 },
  'Incline Dumbbell Press': { upperchest: 9, frontdelts: 7 }, 'Push-Up': { serratus: 5, upperchest: 4, frontdelts: 5, abs: 3 },
  'Machine Chest Press': { upperchest: 4, frontdelts: 5 }, 'Cable Fly': { upperchest: 5 }, 'Dips': { frontdelts: 6 },
  'Overhead Press': { frontdelts: 10, sidedelts: 6, traps: 5, serratus: 5, abs: 4 }, 'Lateral Raise': { sidedelts: 10, traps: 3 },
  'Rear Delt Fly': { rotatorcuff: 6, traps: 5 }, 'Face Pull': { rotatorcuff: 8, traps: 6 }, 'Band Pull-Apart': { rotatorcuff: 6, traps: 5 },
  'Pull-Up': { forearms: 5, brachialis: 6 }, 'Chin-Up': { brachialis: 6, forearms: 5 }, 'Lat Pulldown': { brachialis: 4 },
  'Barbell Row': { traps: 6, lowerback: 6, forearms: 5 }, 'Dumbbell Row': { traps: 5 }, 'Seated Cable Row': { traps: 6 },
  'Inverted Row': { traps: 5 }, 'Band Row': { traps: 5 },
  'Dumbbell Curl': { brachialis: 5, forearms: 4 }, 'Hammer Curl': { brachialis: 9, forearms: 7 },
  'Barbell Deadlift': { traps: 8, lowerback: 9, forearms: 7, adductors: 5 }, 'Romanian Deadlift': { lowerback: 7, forearms: 5, adductors: 4 },
  'Kettlebell Swing': { lowerback: 6, abs: 4 }, "Farmer's Carry": { traps: 8, forearms: 9, obliques: 6 }, 'Dead Hang': { forearms: 8 },
  'Barbell Back Squat': { adductors: 7, lowerback: 5 }, 'Goblet Squat': { adductors: 6, abs: 4 }, 'Leg Press': { adductors: 4 },
  'Bulgarian Split Squat': { adductors: 5, abductors: 4 }, 'Walking Lunge': { adductors: 5, abductors: 3 }, 'Step-Up': { abductors: 4 },
  'Hip Thrust': { abductors: 4 }, 'Glute Bridge': { abductors: 3 },
  'Plank': { abs: 7, obliques: 5 }, 'Dead Bug': { abs: 7, hipflexors: 4 }, 'Hanging Knee Raise': { abs: 9, hipflexors: 8 },
  'Ab Wheel Rollout': { abs: 10, serratus: 5, lats: 4 }, 'Pallof Press': { obliques: 9, abs: 5 }, 'Cable Woodchopper': { obliques: 9 },
  'Mountain Climber': { hipflexors: 6, abs: 5 }, 'Jump Rope': { tibialis: 5 }, 'Battle Ropes': { frontdelts: 5 },
};
EX_DB.forEach(x => { if (EX_AUG[x.n]) Object.assign(x.m, EX_AUG[x.n]); });
/* Extra exercises so every muscle in MUSCLES has strong options. */
EX_DB.push(
  { n: 'Low-to-High Cable Fly', eq: ['cables', 'bands'], m: { upperchest: 9, chest: 6, frontdelts: 4 }, why: 'Sweeping up and in matches the fibre line of the upper (clavicular) chest.', setup: 'Handles low, soft elbows, finish at chin height with hands together.' },
  { n: 'Decline Push-Up', eq: ['bodyweight', 'bench'], m: { upperchest: 7, chest: 6, frontdelts: 6, triceps: 5 }, why: 'Feet up turns a push-up into an incline press for the upper chest.', setup: 'Feet on a bench, body straight, chest to just above the hands.' },
  { n: 'Front Raise', eq: ['dumbbells', 'cables', 'bands'], m: { frontdelts: 9, upperchest: 3 }, load: true, why: 'Isolates the front delt through shoulder flexion.', setup: 'Thumbs slightly up, raise to eye level, lower slowly.' },
  { n: 'Pike Push-Up', eq: ['bodyweight'], m: { frontdelts: 8, shoulders: 7, triceps: 6, serratus: 4 }, why: 'Bodyweight overhead press; raise the feet to make it harder.', setup: 'Hips high, head travels forward of the hands, elbows about 45°.' },
  { n: 'Cable Lateral Raise', eq: ['cables', 'bands'], m: { sidedelts: 10, shoulders: 8 }, why: 'Keeps tension on the side delt at the bottom, where dumbbells go easy.', setup: 'Cable behind the body, lead with the elbow, stop at shoulder height.' },
  { n: 'Shrug', eq: ['barbell', 'dumbbells', 'kettlebell'], m: { traps: 10, forearms: 5, grip: 6 }, load: true, why: 'Direct upper-trap work with heavy loads.', setup: 'Shoulders straight up to the ears, 1 s squeeze, no rolling.' },
  { n: 'Y-Raise', eq: ['dumbbells', 'bands', 'bodyweight'], m: { traps: 8, reardelts: 6, rotatorcuff: 6 }, why: 'Trains the lower traps that keep the shoulder blades healthy overhead.', setup: 'Chest on an incline bench or hinge forward, thumbs up, arms in a Y.' },
  { n: 'External Rotation', eq: ['cables', 'bands', 'dumbbells'], m: { rotatorcuff: 10, reardelts: 4 }, why: 'Strengthens the infraspinatus and teres minor, the shoulder\'s brakes.', setup: 'Elbow pinned to the side at 90°, rotate out slowly, light weight.' },
  { n: 'Scapular Push-Up', eq: ['bodyweight'], m: { serratus: 9, chest: 3 }, why: 'Pure shoulder-blade protraction, the serratus\'s main job.', setup: 'Arms locked, sink between the shoulders, then push the floor away and round the upper back.' },
  { n: 'Dumbbell Pullover', eq: ['dumbbells+bench', 'dumbbells', 'cables'], m: { serratus: 7, lats: 7, chest: 6 }, load: true, why: 'Long stretch overhead for lats, serratus and chest together.', setup: 'Soft elbows, lower behind the head until a stretch, pull back over the chest.' },
  { n: 'Reverse Curl', eq: ['dumbbells', 'barbell', 'bands'], m: { brachialis: 8, forearms: 9, biceps: 5 }, load: true, why: 'Overhand grip shifts work to the brachialis and forearm extensors.', setup: 'Palms down, elbows still, slow lower.' },
  { n: 'Wrist Curl', eq: ['dumbbells', 'barbell'], m: { forearms: 9, grip: 6 }, load: true, why: 'Direct forearm flexor work for wrist strength and grip.', setup: 'Forearms on your thighs, let the bar roll to the fingers, curl up.' },
  { n: 'Back Extension', eq: ['machines', 'bench', 'bodyweight'], m: { lowerback: 9, glutes: 6, hamstrings: 5 }, why: 'Spinal erector strength through a safe range.', setup: 'Hips on the pad, lower with a flat back, rise to a straight line, no arching past it.' },
  { n: 'Superman Hold', eq: ['bodyweight'], m: { lowerback: 7, glutes: 4, traps: 3 }, why: 'Equipment-free lower-back endurance.', setup: 'Face down, lift arms and legs a few centimetres, squeeze the glutes, breathe.' },
  { n: 'Good Morning', eq: ['barbell', 'bands'], m: { lowerback: 8, hamstrings: 8, glutes: 5 }, load: true, why: 'Hip hinge that loads the spinal erectors and hamstrings hard.', setup: 'Bar on the upper back, soft knees, push the hips back with a flat back. Start light.', avoid: ['back'] },
  { n: 'Cable Crunch', eq: ['cables', 'bands'], m: { abs: 9, core: 7 }, load: true, why: 'Loadable spinal flexion: the six-pack muscle\'s main job.', setup: 'Kneel, rope by the head, curl the ribs to the hips; hips stay still.' },
  { n: 'Crunch', eq: ['bodyweight'], m: { abs: 7, core: 5 }, why: 'Simple, effective rectus abdominis work.', setup: 'Lower back down, curl the shoulders up by bringing ribs to pelvis.' },
  { n: 'Hanging Leg Raise', eq: ['pullup_bar'], m: { abs: 10, hipflexors: 9, core: 9, grip: 5 }, why: 'Straight legs make it one of the hardest ab exercises.', setup: 'Curl the pelvis up at the top, no swinging, lower slowly.' },
  { n: 'Hollow Body Hold', eq: ['bodyweight'], m: { abs: 8, hipflexors: 6, core: 8 }, why: 'Gymnastics core strength: deep tension front to back.', setup: 'Low back pressed down, arms and legs long and low, short breaths.' },
  { n: 'Side Plank', eq: ['bodyweight'], m: { obliques: 8, abductors: 5, core: 6 }, why: 'Anti-lateral-flexion strength for the obliques and hips.', setup: 'Elbow under the shoulder, body in one line, hips high.' },
  { n: 'Suitcase Carry', eq: ['dumbbells', 'kettlebell'], m: { obliques: 9, grip: 8, traps: 6, core: 7 }, load: true, why: 'One-sided load forces the obliques to keep you upright.', setup: 'Weight in one hand, stand tall, don\'t lean, switch hands each set.' },
  { n: 'Russian Twist', eq: ['bodyweight', 'dumbbells'], m: { obliques: 6, abs: 4 }, why: 'Rotational endurance; keep it slow and controlled.', setup: 'Lean back, chest tall, rotate from the ribs, not the arms.', avoid: ['back'] },
  { n: 'Lying Leg Raise', eq: ['bodyweight'], m: { hipflexors: 8, abs: 6 }, why: 'Hip flexor strength with lower-ab control.', setup: 'Hands under hips, low back down, lower the legs only as far as it stays down.' },
  { n: 'Banded Hip March', eq: ['bands', 'bodyweight'], m: { hipflexors: 9, core: 4 }, why: 'Loads the psoas through hip flexion above 90°, where it is weakest.', setup: 'Band around the feet, lie or stand tall, drive one knee up at a time and pause.' },
  { n: 'Copenhagen Plank', eq: ['bench', 'bodyweight'], m: { adductors: 10, obliques: 6, core: 6 }, why: 'The best adductor strengthener; cuts groin-strain risk.', setup: 'Side plank with the top leg on a bench; start with the knee on it, progress to the foot.' },
  { n: 'Sumo Squat', eq: ['dumbbells', 'kettlebell', 'bodyweight'], m: { adductors: 8, glutes: 7, quads: 6 }, load: true, why: 'Wide stance stretches and loads the inner thighs.', setup: 'Feet wide, toes out, knees track over the toes, sit straight down.' },
  { n: 'Cossack Squat', eq: ['bodyweight', 'kettlebell', 'dumbbells'], m: { adductors: 8, quads: 6, glutes: 5 }, why: 'Side-to-side squat with a deep adductor stretch.', setup: 'Wide stance, sit into one hip, other leg straight with toes up.' },
  { n: 'Adductor Machine', eq: ['machines'], m: { adductors: 9 }, load: true, why: 'Direct, loadable inner-thigh work.', setup: 'Start from a comfortable stretch, squeeze in, slow return.' },
  { n: 'Banded Lateral Walk', eq: ['bands'], m: { abductors: 9, glutes: 6 }, why: 'Glute medius endurance that steadies the knees.', setup: 'Band above the knees, half squat, small steps, keep tension.' },
  { n: 'Side-Lying Hip Abduction', eq: ['bodyweight', 'bands'], m: { abductors: 8, glutes: 5 }, why: 'Isolates the glute medius and minimus.', setup: 'Top leg slightly behind you, toes forward, lift without rolling back.' },
  { n: 'Hip Abduction Machine', eq: ['machines'], m: { abductors: 9, glutes: 6 }, load: true, why: 'Loadable outer-hip work.', setup: 'Lean slightly forward for more glute, push out and pause.' },
  { n: 'Seated Calf Raise', eq: ['machines', 'dumbbells'], m: { calves: 9 }, load: true, why: 'Bent knees target the soleus, the deep calf muscle.', setup: 'Weight on the knees, full stretch, pause at the top.' },
  { n: 'Tibialis Raise', eq: ['bodyweight', 'bands'], m: { tibialis: 10 }, why: 'Strengthens the shin muscle that protects knees and ankles.', setup: 'Back against a wall, heels forward, lift the toes as high as you can.' },
  { n: 'Heel Walk', eq: ['bodyweight'], m: { tibialis: 8, conditioning: 2 }, why: 'Simple shin endurance and ankle control.', setup: 'Toes up, walk on the heels, small steps.' },
  { n: 'Leg Extension', eq: ['machines', 'bands'], m: { quads: 9 }, load: true, why: 'Isolates the quads, including the rectus femoris that squats under-train.', setup: 'Knee lined up with the pivot, lift, pause, lower slowly.' },
  { n: 'Neck Isometric Hold', eq: ['bodyweight', 'bands'], m: { neck: 9, traps: 4 }, why: 'Builds neck strength safely with no motion.', setup: 'Hand or band against the head, push gently forward, back and to each side, hold.' },
  { n: 'Doorframe Row', eq: ['bodyweight'], m: { back: 7, lats: 6, biceps: 5, reardelts: 5, brachialis: 4, grip: 4 }, why: 'Equipment-free horizontal pull; lean back further to make it harder.', setup: 'Grip a sturdy door frame, body straight, pull the chest to your hands, squeeze the shoulder blades.' },
  { n: 'Reverse Snow Angel', eq: ['bodyweight'], m: { back: 6, reardelts: 6, traps: 6, rotatorcuff: 4 }, why: 'Face-down sweeps for the mid back and lower traps.', setup: 'Lie face down, arms a few centimetres off the floor, sweep from hips to overhead slowly.' },
  { n: 'Backpack Lateral Raise', eq: ['bodyweight', 'other'], m: { sidedelts: 8, shoulders: 6 }, why: 'A loaded bag or water bottles give real side-delt resistance at home.', setup: 'Slight forward lean, lead with the elbows, stop at shoulder height, lower slowly.' },
  { n: 'Backpack Curl', eq: ['bodyweight', 'other'], m: { biceps: 7, brachialis: 5, forearms: 4, grip: 4 }, why: 'Curl a loaded backpack by the handle when you have no weights.', setup: 'Elbows pinned, slow 3 s lower, add books to progress.' },
  { n: 'Backpack Hammer Curl', eq: ['bodyweight', 'other'], m: { brachialis: 7, forearms: 6, biceps: 5, grip: 5 }, why: 'Neutral grip on the straps hits the brachialis and forearms.', setup: 'Thumbs up on the straps, elbows still, slow lower.' },
  { n: 'Towel Wring', eq: ['bodyweight'], m: { forearms: 7, grip: 7 }, why: 'Twisting a towel hard trains forearm flexors and extensors.', setup: 'Wring a rolled towel as hard as you can one way, then the other, 10–20 s each.' },
  { n: 'Towel Pull-Up Hold', eq: ['pullup_bar'], m: { grip: 10, forearms: 8, lats: 4 }, why: 'Thick, unstable towel grip is brutal grip training.', setup: 'Two towels over the bar, hang or pull, hold as long as you can.' },
  { n: 'Neck Curl', eq: ['other', 'bench', 'bodyweight'], m: { neck: 8 }, why: 'Controlled neck flexion for size and strength.', setup: 'Lie on a bench, head off the end, chin to chest slowly. Start with no weight.' },
);
const hasEq = (needs, eq) => needs.some(n => n.split('+').every(x => x === 'bodyweight' || eq.includes(x)));
/**
 * Rank the best exercises for a muscle with the person's equipment.
 * ctx = { muscle, goal, equipment: [ids], conditions: [], level }
 */
export function bestExercises(ctx) {
  const goalKey = COACH_GOALS[ctx.goal] ? ctx.goal : 'hypertrophy', G = COACH_GOALS[goalKey];
  const eq = ['bodyweight', ...(ctx.equipment || [])], cond = ctx.conditions || [];
  const list = EX_DB.filter(x => x.m[ctx.muscle] && hasEq(x.eq, eq)).map(x => {
    let score = x.m[ctx.muscle] * 10;
    if (goalKey === 'strength' && x.load) score += 8;
    if (goalKey === 'endurance' && (!x.load || x.m.conditioning)) score += 6;
    if (ctx.level === 'beginner' && /deadlift|back squat|nordic|rollout|burpee/i.test(x.n)) score -= 10;
    const caution = (x.avoid || []).filter(c => cond.includes(c));
    if (caution.length) score -= 40;
    const timed = /plank|hang|carry|climber|rope|battle|hold|heel walk/i.test(x.n);
    return {
      name: x.n, score, why: x.why, setup: x.setup, caution: caution.length ? 'Your profile lists a condition this can aggravate: use pain-free range only, or choose another option.' : '',
      other: Object.entries(x.m).filter(([k]) => k !== ctx.muscle).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k]) => (MUSCLES.find(m => m[0] === k) || [k, k])[1]),
      rx: timed ? { sets: G.sets, reps: goalKey === 'endurance' ? '45–60 s' : '20–40 s', rest: G.rest, rpe: G.rpe }
        : { sets: G.sets, reps: x.load ? G.reps : goalKey === 'strength' ? '5–10 (add load or slow the tempo)' : G.reps, rest: G.rest, rpe: G.rpe },
      timed,
    };
  }).sort((a, b) => b.score - a.score);
  return list.slice(0, 5);
}

/* ---------- 4. Coach chat ---------- */
const sentence = arr => arr.filter(Boolean).join(' ');
/** Instant, grounded answer from the rules (no model needed). q = question, d = { nutrition, recovery, advisor(muscle), profileText } */
export function answerQuestion(q, d) {
  const t = String(q || '').toLowerCase();
  const SYN = ({ chest: 'pec', upperchest: 'upper chest|upper pec', back: 'upper back|rhomboid', traps: 'traps?|trapezius', lowerback: 'lower back|erector', lats: 'lat', shoulders: 'shoulder|delt', frontdelts: 'front delt|front shoulder', sidedelts: 'side delt|lateral delt|shoulder width', reardelts: 'rear delt', rotatorcuff: 'rotator', serratus: 'serratus', quads: 'quad|thigh', hamstrings: 'hamstring', glutes: 'glute|butt|booty', adductors: 'adductor|inner thigh|groin', abductors: 'abductor|outer hip|hip abduct|glute med', hipflexors: 'hip flexor|psoas', calves: 'calf|calves', tibialis: 'tibialis|shin', neck: 'neck', core: 'core', abs: 'abs?|six.?pack|stomach', obliques: 'oblique|side abs|love handle', grip: 'grip', forearms: 'forearm|wrist', brachialis: 'brachialis', biceps: 'bicep|arm', triceps: 'tricep', conditioning: 'cardio|condition|stamina' });
  const muscleHit = MUSCLES.map(([k, l]) => {
    const alts = [k, l.toLowerCase(), l.toLowerCase().split(' ')[0], ...String(SYN[k] || '').split('|')].filter(Boolean);
    const best = Math.max(0, ...alts.map(a => { const mm = t.match(new RegExp(`\\b(?:${a})`)); return mm ? mm[0].length : 0; }));
    return best ? [k, l, best] : null;
  }).filter(Boolean).sort((a, b) => b[2] - a[2])[0];
  if (/best|which exercise|what exercise|exercises? for|build|grow|target/.test(t) && muscleHit) {
    const list = d.advisor(muscleHit[0]);
    if (!list.length) return `With your equipment I don't have a strong ${muscleHit[1].toLowerCase()} option. Add equipment in Profile → Equipment.`;
    return `Best for ${muscleHit[1].toLowerCase()} with your kit:\n` + list.slice(0, 3).map((x, i) => `${i + 1}. ${x.name}: ${x.why} ${x.rx.sets} sets × ${x.rx.reps}, ${x.rx.rest} rest, RPE ${x.rx.rpe}.${x.caution ? ' ⚠ ' + x.caution : ''}`).join('\n');
  }
  const n = d.nutrition;
  if (/protein/.test(t)) return n && !n.missing ? `Aim for about ${n.protein} g of protein a day (${n.perKg.protein} g per kg), split into 3–5 meals. After training, ${n.timing.length > 1 ? n.timing[2].replace(/^Within 2 hours after: /, '').replace(/\.$/, '') : 'about 0.4 g per kg'}.` : 'Most lifters do best on 1.6–2.2 g of protein per kg of body weight a day. Add your weight in Profile → About you and I will give you an exact number.';
  if (/(after|post).*(train|workout|gym|session|lift)|post-?workout|recovery meal/.test(t) && /eat|food|meal|snack|drink|have/.test(t)) {
    if (!n || n.missing) return 'Within 2 hours after training: about 0.3–0.4 g of protein per kg (20–40 g) plus carbs, for example chicken with rice, eggs on toast, or Greek yogurt with oats and fruit.';
    return sentence([`Within 2 hours after training, get ${Math.round(n.protein * 0.22)}–${Math.round(n.protein * 0.28)} g of protein plus carbs to refuel. Good options:`, ...n.post.map(m => `• ${m.text} (about ${m.protein} g protein).`)]);
  }
  if (/(before|pre).*(train|workout|gym|session|lift)|pre-?workout/.test(t) && /eat|food|meal|snack|have/.test(t)) {
    if (!n || n.missing) return '1–3 hours before: about 1 g of carbs per kg with a little protein, low in fat and fibre, for example oats with a banana or rice with chicken.';
    return sentence([n.timing.length > 1 ? n.timing[0] : '1–3 hours before: about 1 g of carbs per kg with some protein.', 'Good options:', ...n.pre.map(m => `• ${m.text}.`)]);
  }
  if (/calorie|kcal|eat|food|diet|meal|macro|carb|fat\b|bulk|cut|lose weight|gain weight/.test(t)) {
    if (!n || n.missing) return 'Fill in age, sex, height and weight in Profile → About you and I will work out your calories and macros.';
    return sentence([`For ${n.goalLabel.toLowerCase()}: about ${n.kcal} kcal today, with ${n.protein} g protein, ${n.carbs} g carbs and ${n.fat} g fat.`,
      n.trainMin ? `That includes about ${n.trainKcal} kcal for today's ${n.trainMin} minutes of training.` : 'It is a rest day, so it is a little lower.',
      `Pre-workout idea: ${n.pre[0].text}. Post-workout: ${n.post[0].text}.`, ...n.notes]);
  }
  if (/water|hydrat|drink/.test(t)) return n && !n.missing ? `About ${n.water} litres of water today, more in heat. Drink 400–600 ml in the 2 hours before training and sip during it. Pale-yellow urine means you're on track.` : 'About 35 ml per kg of body weight a day, plus 0.5–0.75 litres per hour of training.';
  const r = d.recovery;
  if (/sore|doms|tight|stiff|stretch|mobility/.test(t)) return sentence([`Soreness peaks 24–72 hours after hard or new work and is not a sign of a better workout.`,
    `Easy movement helps more than total rest. Try: ${r.mobility.slice(0, 3).map(m => `${m.name} (${m.secs} s)`).join(', ')}.`, 'Sharp, joint or one-sided pain is different: stop and get it checked.']);
  if (/sleep|tired|fatigue|exhaust/.test(t)) return `Aim for ${r.sleep.hours} hours. ${r.sleep.tips.slice(0, 2).join(' ')} Your readiness today is ${r.readiness}/100. ${r.today}`;
  if (/deload|overtrain|plateau|stuck|burn ?out/.test(t)) return sentence([r.deload.due ? `Yes, a deload makes sense now: ${r.deload.why}` : `Not yet: ${r.deload.why}`, r.deload.how,
    /plateau|stuck/.test(t) ? 'For plateaus also check: sleep, enough protein, and adding a rep or a little weight each week (progressive overload).' : '']);
  if (/rest (day|between)|how long.*rest|rest time|recover/.test(t)) return sentence([r.rest.note, r.rest.muscle, r.today]);
  if (/should i (train|work ?out)|today|ready/.test(t)) return `Readiness ${r.readiness}/100. ${r.today}`;
  if (/how many (sets|reps)|rep range|sets and reps|volume/.test(t)) return 'Build muscle: 10–20 hard sets per muscle per week, 6–15 reps, 1–3 reps from failure. Strength: 3–6 reps on the main lifts, 2–4 min rest. Endurance: 15+ reps, short rests.';
  if (/warm ?up/.test(t)) return '5 minutes of easy cardio, then 2–3 ramp-up sets of your first lift (empty bar or light, 50%, 75%). Dynamic moves like leg swings and arm circles beat long static stretches before lifting.';
  if (/creatine|supplement/.test(t)) return 'Creatine monohydrate (3–5 g daily, any time) is the best-supported supplement for strength and muscle. Protein powder is just convenient food. Caffeine (about 3 mg per kg, 30–60 minutes before) can boost performance. Check with a doctor if you have kidney or heart issues.';
  return 'I can help with: calories and macros, protein, hydration, pre- and post-workout meals, recovery and soreness, sleep, deloads, rest times, sets and reps, and the best exercises for any muscle. Try "What should I eat after training?" or "Best exercise for glutes?". Install the on-device AI in Profile for open-ended answers.';
}

/** Stream a free-form answer from the on-device model, grounded in the athlete's data. */
export async function chatStream({ context, history, question, onToken }) {
  if (!state.engine) throw new Error('AI model is not loaded');
  const system = `You are Agōn, an expert strength coach, sports nutritionist and physiotherapist. Answer in at most 120 words: concise, practical, evidence-based, plain language, no markdown headings. Use the athlete's data below and say when something needs a doctor. Never diagnose.\n\nATHLETE DATA\n${context}`;
  const messages = [{ role: 'system', content: system }, ...history.slice(-6), { role: 'user', content: question }];
  let text = '';
  const stream = await state.engine.chat.completions.create({ messages, stream: true, temperature: 0.5, max_tokens: 320 });
  for await (const chunk of stream) {
    text += (chunk.choices[0] && chunk.choices[0].delta && chunk.choices[0].delta.content) || '';
    if (onToken) onToken(text);
  }
  return text.trim();
}
