/* =========================================================
   Agōn — app.js
   Offline AI workout coach & biomechanical RPG fitness tracker.
   Vanilla ES modules, zero build step.

   Modules
   - avatar.js     anatomical SVG athlete + movement animations
   - ai-engine.js  on-device LLM (WebLLM/WebGPU), strict JSON output
   - app.js        everything else (this file)

   Sections
   1.  Config & constants
   2.  Storage, dates & migrations
   3.  DOM & icon helpers
   4.  AI engine glue (status, install banner, model manager, storage)
   5.  Workout normalisation, ordering, estimates, categories
   6.  Smart Biomechanical Rule Engine (instant, offline)
   7.  Acoustic chimes (Web Audio) & voice coach (Web Speech)
   8.  Screen Wake Lock
   9.  Progression: XP, levels, streak, regional tiers, records
   10. Active training player (autonomous timers + live avatar)
   11. Post-session biometric summary
   12. Command Center
   13. Workout routine (week cards, day timeline, repeating week)
   14. Session drawer (inspect, adjust loads/rests, reschedule, launch)
   15. Command palette workflows + editor
   16. System: model manager, equipment, preferences
   17. Navigation & startup
   ========================================================= */

import { initLife, addLifeGoal } from './life-extension.js';
import { EXERCISE_DB } from './exercise-db.js';
import { kindOf, LEVELS, LEVEL_KEYS, below, applyLevel, soreness, saveCheck, getChecks, calibration, soreCal, painNow, allowed } from './levels.js';
import { safetyFor, STOP_SIGNS, AFTER_HARD } from './safety.js';
import { making, makingNow, coachScene } from './making.js';
import * as posture from './posture.js';
import { LINES, fetchLines, lineReady, fetchNames, cueFor, PACKS as VOICE_PACKS, charFor, lockerLine, initVoice, loadPack, warm as warmVoice, speak as speakPack, stop as stopVoice } from './voice-coach.js';
import { readPlan } from './plan-reader.js';
import { readRequest, COMMON } from './request-reader.js';
import { account, authEnabled, loadClerk, syncFromClerk, saveUsername, savePhoto, removePhoto, signOut, mountAuthForm, clerkInstance, initials } from './auth.js';
import { computeLevels, levelBand, fmtValue, NORMS, MAX_LEVEL } from './norms.js';
import { athlete, tierOf, tierValue, poseForExercise, REGIONS, HOLO_COLORS, HI_COLORS, OUTFITS, LOOK_OPTIONS, DEFAULT_LOOK, HAIR_COLORS, ACC_COLORS } from './avatar.js';
import {
  MODELS, detectWebGPU, resolveModelId, loadModel, isLoaded, loadedModel,
  storageStatus, requestPersistence, buildSystemPrompt, generateJSON,
  COACH_GOALS, MUSCLES, MUSCLE_SECTIONS, nutritionPlan, kitchenMeals, recoveryPlan, bestExercises, answerQuestion, chatStream,
} from './ai-engine.js';

/* =========================================================
   1. CONFIG & CONSTANTS
   ========================================================= */

const EQUIPMENT = [
  ['bodyweight', 'Bodyweight'],
  ['dumbbells', 'Dumbbells'],
  ['kettlebell', 'Kettlebell'],
  ['backpack', 'Weighted backpack'],
  ['bands', 'Resistance bands'],
  ['pullup_bar', 'Pull-up bar'],
  ['bench', 'Bench'],
  ['barbell', 'Barbell & rack'],
  ['machines', 'Gym machines'],
  ['cables', 'Cable machine'],
  ['other', 'Other'],
];

const DEFAULT_PROFILE = {
  equipment: ['bodyweight', 'dumbbells'],
  unit: 'kg',
  duration: 45,
  level: 'intermediate',
  getReady: 10,
  tempo: 3.5,
  model: '',
  voice: true,
  cues: true,
  beeps: true,
  wakeLock: true,
  alarms: true,
  coachVoice: 'coach',
  goal: 'hypertrophy',
  diet: 'omnivore',
  rate: 1.0,
  look: { ...DEFAULT_LOOK },
  body: {},
  baseline: {},
  equipOther: '',
};

const DIRECTIVE_EXAMPLES = [
  'Heavy upper pull + grip endurance, 45 mins, 90s rest on compounds, 45s on accessories',
  '5 sets of 5 goblet squats, 120 s rest, then 3 rounds of push-ups and plank 45 s on 15 s off',
  'Lower body hypertrophy, 50 minutes, RPE 8, finish with core',
  '25 minute active recovery: mobility and stretching',
];

// Region model (Command Center + XP)
const REGION_LABEL = { push: 'Upper push', pull: 'Upper pull', core: 'Core', lower: 'Lower body' };
const REGION_ICON = { push: 'i-push', pull: 'i-pull', core: 'i-target', lower: 'i-body' };
const REGION_COLOR = { push: '#FF7A1A', pull: '#FFA45C', core: '#FFC078', lower: '#E8590C' };

// Session categories → schedule colours (restrained, high contrast)
const CATS = {
  full:     { label: 'Full body', color: '#FFD8B5' },
  push:     { label: 'Upper push', color: '#FF7A1A' },
  pull:     { label: 'Upper pull', color: '#FFA45C' },
  upper:    { label: 'Upper body', color: '#FF8F3F' },
  lower:    { label: 'Lower body', color: '#E8590C' },
  core:     { label: 'Core', color: '#FFC078' },
  cardio:   { label: 'Conditioning', color: '#FF5F1F' },
  mobility: { label: 'Recovery', color: '#C98A5A' },
  custom:   { label: 'Custom', color: '#B98A6A' },
};

const DAYS_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const HOUR_START = 5;   // 05:00
const HOUR_END = 23;    // 23:00
const HOUR_H = 56;      // px per hour (matches CSS gridlines)

/* =========================================================
   2. STORAGE, DATES & MIGRATIONS
   ========================================================= */

const store = {
  get(key, fallback) {
    try { const v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v); }
    catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); }
    catch (e) { console.warn('localStorage write failed', e); }
  },
};

let profile = { ...DEFAULT_PROFILE, ...store.get('ic.profile', {}) };
const saveProfile = () => { store.set('ic.profile', profile); headerSoon(); };
/** Anything saved can change the header's numbers: redraw them once, right after. */
let headerT = 0;
function headerSoon() { if (!headerT) headerT = setTimeout(() => { headerT = 0; try { renderHeaderPills(); } catch { /* still starting up */ } }, 30); }

/** Phones and low-memory devices get the lightweight model automatically. */
function defaultModel() {
  const ua = navigator.userAgent;
  const mobile = /Android|iPhone|iPad|iPod/i.test(ua) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(ua));
  const mem = navigator.deviceMemory;
  return mobile ? 'mini' : (mem && mem < 8) ? 'qwen' : 'llama';   // phones: the 1B model fits in memory without crashing
}
if (!profile.modelAuto) { profile.model = defaultModel(); profile.modelAuto = true; saveProfile(); }
// phones that were given the 1.5B model crashed with it: move them to the 1B one
if (!profile.modelAuto2) { if (profile.modelAuto && profile.model === 'qwen' && defaultModel() === 'mini') profile.model = 'mini'; profile.modelAuto2 = true; saveProfile(); }
profile.look = { ...DEFAULT_LOOK, ...(profile.look || {}) };
profile.body = { conditions: [], ...(profile.body || {}) };
profile.baseline = { ...(profile.baseline || {}) };
// v3 athlete: a natural, realistic human; start everyone on the clean studio look once
if (!profile.look.v4) { profile.look = { ...DEFAULT_LOOK, frame: profile.look.frame || 'm', v3: true, v4: true }; saveProfile(); }
// v5: real skin colour by default (was grey stone)
if (!profile.look.v5) { if (profile.look.color === 'stone') profile.look.color = 'medium'; profile.look.v5 = true; saveProfile(); }
if (!HOLO_COLORS[profile.look.color] && profile.look.color !== 'custom') profile.look.color = DEFAULT_LOOK.color; // older hologram colours
if (!HI_COLORS[profile.look.hi]) profile.look.hi = DEFAULT_LOOK.hi;
if (!OUTFITS[profile.look.outfit]) profile.look.outfit = DEFAULT_LOOK.outfit;
// v6: the 3-D athlete now has hair; give existing female athletes a ponytail instead of the old default buzz
if (!profile.look.v6) { if (profile.look.frame === 'f' && profile.look.hair === 'buzz') profile.look.hair = 'tied'; profile.look.v6 = true; saveProfile(); }
['accHead', 'accEyes', 'accEars', 'accNeck', 'accWrist', 'accHands', 'accWaist', 'accKnees'].forEach(k => { if (!LOOK_OPTIONS[k].some(([v]) => v === profile.look[k])) profile.look[k] = 'none'; });
if (!ACC_COLORS[profile.look.accColor]) profile.look.accColor = 'black';
if (!HAIR_COLORS[profile.look.hairColor]) profile.look.hairColor = DEFAULT_LOOK.hairColor;
if (!LOOK_OPTIONS.hair.some(([k]) => k === profile.look.hair)) profile.look.hair = DEFAULT_LOOK.hair;
delete profile.skin;

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const toInt = (v, d = 0) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : d; };

/* --- Dates (local time) --- */
const localDate = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const parseDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = parseDate(s); d.setDate(d.getDate() + n); return localDate(d); };
const weekdayIdx = s => (parseDate(s).getDay() + 6) % 7; // Monday = 0
const mondayOf = s => addDays(s, -weekdayIdx(s));
const daysBetween = (a, b) => Math.round((parseDate(b) - parseDate(a)) / 86400000);
const fmtHM = min => `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const parseHM = s => { const [h, m] = String(s || '18:00').split(':').map(Number); return (h || 0) * 60 + (m || 0); };
const nowMinutes = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
const nextQuarter = () => Math.min(22 * 60 + 45, Math.ceil((nowMinutes() + 5) / 15) * 15);
function dayLabel(s) {
  const t = localDate();
  if (s === t) return 'Today';
  if (s === addDays(t, 1)) return 'Tomorrow';
  if (s === addDays(t, -1)) return 'Yesterday';
  return parseDate(s).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}

/* --- Session library: [{ id, w, source, ts }] --- */
const getSessions = () => store.get('ic.sessions', []);
const saveSessions = list => { store.set('ic.sessions', list.slice(0, 200)); headerSoon(); };
const findSession = id => getSessions().find(s => s.id === id);
function upsertSession(w, source, id) {
  const list = getSessions();
  if (id) {
    const i = list.findIndex(s => s.id === id);
    if (i >= 0) { list[i] = { ...list[i], w, ts: Date.now() }; saveSessions(list); return id; }
  }
  const nid = uid();
  list.unshift({ id: nid, w, source: source || 'custom', ts: Date.now() });
  saveSessions(list);
  return nid;
}

/* --- Schedule events: [{ id, date, start (minutes), sid, done, source }] --- */
const getEvents = () => store.get('ic.events', []);
const saveEvents = list => { store.set('ic.events', list); headerSoon(); };
function addEvent(date, start, sid, source = 'manual', done = false) {
  const ev = { id: uid(), date, start: clamp(Math.round(start), 0, 23 * 60 + 45), sid, done, source };
  saveEvents([...getEvents(), ev]);
  return ev;
}
function updateEvent(id, patch) {
  const ev = getEvents().find(e => e.id === id);
  // moving one routine occurrence turns it into a one-off; the routine skips that original day
  if (ev && ev.source === 'routine' && (('date' in patch && patch.date !== ev.date) || ('start' in patch && patch.start !== ev.start))) {
    skipRoutineDate(ev.date); patch = { ...patch, source: 'moved' };
  }
  saveEvents(getEvents().map(e => (e.id === id ? { ...e, ...patch } : e)));
}
function removeEvent(id) {
  const ev = getEvents().find(e => e.id === id);
  if (ev && ev.source === 'routine') skipRoutineDate(ev.date);
  saveEvents(getEvents().filter(e => e.id !== id));
  if (ev && !getEvents().some(e => e.sid === ev.sid) && !routineUses(ev.sid)) {
    const s = findSession(ev.sid);
    if (s && s.source !== 'custom') saveSessions(getSessions().filter(x => x.id !== ev.sid));
  }
}
const eventsOn = date => getEvents().filter(e => e.date === date).sort((a, b) => a.start - b.start);

/* --- Weekly routine: one optional session per weekday, repeated on the calendar --- */
const ROUTINE_DEFAULT = { on: true, weeks: 8, days: [[], [], [], [], [], [], []], skips: [] };
/** A day's workouts, oldest format included (null, one { sid, start }, or a list), sorted by time. */
const cleanTask = t => ({ name: String(t.name || 'Task').slice(0, 60), desc: String(t.desc || '').slice(0, 240), mins: clamp(Math.round(+t.mins || 30), 1, 1440) });
const slotsOf = d => (Array.isArray(d) ? d : d ? [d] : []).filter(x => x && (x.sid || (x.task && x.task.name)))
  .map(x => (x.sid ? { sid: x.sid, start: +x.start || 0 } : { task: cleanTask(x.task), start: +x.start || 0 })).sort((a, b) => a.start - b.start);
/** One day's items, workouts and everyday tasks alike, with what every view needs to draw them. */
const TASK_COLOR = '#E0B58A';
const dayItems = (i, R = getRoutine()) => (R.on ? R.days[i] : []).map((slot, k) => {
  if (slot.task) return { slot, k, task: slot.task, title: slot.task.name, mins: slot.task.mins, color: TASK_COLOR };
  const s = findSession(slot.sid);
  return s ? { slot, k, s, title: s.w.session_title, mins: estimateMinutes(s.w), color: catColor(s.w) } : null;
}).filter(Boolean);
/* Ticked-off tasks: { 'YYYY-MM-DD': ['<weekday>:<start>:<name>', …] } (last 60 days kept). */
const taskKey = (i, slot) => `${i}:${slot.start}:${slot.task.name}`;
const tasksDone = date => new Set((store.get('agon_tasks_done', {})[date]) || []);
function toggleTaskDone(date, key) {
  const all = store.get('agon_tasks_done', {}), set = new Set(all[date] || []);
  set.has(key) ? set.delete(key) : set.add(key);
  all[date] = [...set];
  const cut = addDays(localDate(), -60); Object.keys(all).forEach(d => { if (d < cut) delete all[d]; });
  store.set('agon_tasks_done', all);
}
const normDays = days => Array.from({ length: 7 }, (_, i) => slotsOf((days || [])[i]));
const getRoutine = () => { const r = { ...ROUTINE_DEFAULT, ...store.get('ic.routine', {}) }; r.days = normDays(r.days); return r; };
const saveRoutine = r => { store.set('ic.routine', r); headerSoon(); };
/* Saved weekly routines (the library in Session): [{ id, name, days: [{ sid, start } | null ×7], ts }].
   One of them can be "in use": its days are copied into the repeating routine above. */
const getRoutines = () => store.get('ic.routines', []).map(r => ({ ...r, days: normDays(r.days) }));
const saveRoutines = list => store.set('ic.routines', list);
const dayHas = (d, sid) => d.some(x => x.sid === sid);
const routineUses = sid => getRoutine().days.some(d => dayHas(d, sid)) || getRoutines().some(r => r.days.some(d => dayHas(d, sid)));
/** Make a saved routine the week that repeats on the calendar. */
function useRoutine(id) {
  const r = getRoutines().find(x => x.id === id); if (!r) return;
  saveRoutine({ ...getRoutine(), on: true, activeId: id, days: normDays(r.days) });
  routineChanged(`${r.name} is now your weekly routine`);
}
/** Re-lay the routine's upcoming occurrences (keeps anything done, moved or added by hand). */
function applyRoutine() {
  const R = getRoutine(), today = localDate();
  const skips = new Set((R.skips || []).filter(d => d >= addDays(today, -1)));
  let evs = getEvents().filter(e => !(e.source === 'routine' && !e.done && e.date >= today));
  if (R.on) {
    for (let i = 0; i < R.weeks * 7; i++) {
      const date = addDays(today, i);
      if (skips.has(date)) continue;
      for (const slot of R.days[weekdayIdx(date)]) {
        if (!findSession(slot.sid)) continue;
        if (evs.some(e => e.date === date && e.sid === slot.sid && (e.source !== 'routine' || e.start === slot.start || e.done))) continue;
        evs.push({ id: uid(), date, start: slot.start, sid: slot.sid, done: false, source: 'routine' });
      }
    }
  }
  saveEvents(evs);
  if ((R.skips || []).length !== skips.size) saveRoutine({ ...R, skips: [...skips] });
}
function skipRoutineDate(date) { const R = getRoutine(); saveRoutine({ ...R, skips: [...new Set([...(R.skips || []), date])] }); }

/* --- Progress stats (four regions) --- */
const DEFAULT_STATS = { xp: 0, push: 0, pull: 0, core: 0, lower: 0, streak: 0, best: 0, lastDate: null, workouts: 0, volume: 0, prs: {}, lastW: {} };
function getStats() {
  const s = { ...DEFAULT_STATS, ...store.get('ic.stats', {}) };
  // Migration: the previous version tracked one "upper" region.
  if (s.upper && !s.push && !s.pull) { s.push = Math.round(s.upper * 0.55); s.pull = Math.round(s.upper * 0.45); }
  delete s.upper;
  return s;
}
const saveStats = s => { store.set('ic.stats', s); headerSoon(); };

/** One-time migration from the Mon–Sun routine version to schedule events. */
(function migrateWeek() {
  if (store.get('ic.migrated2', false)) return;
  const week = store.get('ic.week', null);
  if (Array.isArray(week)) {
    const mon = mondayOf(localDate());
    const evs = getEvents();
    [0, 7].forEach(offset => week.forEach((sid, i) => {
      if (sid) evs.push({ id: uid(), date: addDays(mon, offset + i), start: 18 * 60, sid, done: false, source: 'week' });
    }));
    saveEvents(evs);
  }
  store.set('ic.migrated2', true);
})();

const downloadedModels = () => store.get('ic.models', []);
function markDownloaded(id) { const s = new Set(downloadedModels()); s.add(id); store.set('ic.models', [...s]); }

/* =========================================================
   3. DOM & ICON HELPERS
   ========================================================= */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
function el(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text != null) n.textContent = text;
  return n;
}
/** Escape any text before it joins an HTML string (AI output included). */
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const tile = (name, size = 'sm') => `<span class="tile tile-${size}" aria-hidden="true"><svg><use href="#${name}"/></svg></span>`;
const ico = (name, cls = 'ic') => `<svg class="${cls}" aria-hidden="true"><use href="#${name}"/></svg>`;
const setBtn = (btn, iconName, label) => { btn.innerHTML = `${iconName ? ico(iconName) : ''}<span>${esc(label)}</span>`; };
const fmtNum = n => Math.round(n).toLocaleString();
const fmtBytes = b => (b == null ? '—' : b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(0)} MB` : `${Math.round(b / 1e3)} KB`);
const fmtTime = s => { s = Math.max(0, Math.round(s)); const m = Math.floor(s / 60), r = s % 60; return m ? `${m}:${String(r).padStart(2, '0')}` : String(r); };

function exIcon(ex) {
  const n = ex.name.toLowerCase();
  if (/warm/.test(n)) return 'i-fire';
  if (/stretch|mobility|cat-cow|child|thoracic|deep squat hold/.test(n)) return 'i-moon';
  if (/plank|crunch|twist|dead bug|sit-?up|knee raise|leg raise|woodchop|hollow|core|\babs?\b|suitcase/.test(n)) return 'i-target';
  if (/burpee|jack|high knee|climber|run|jump|skip|sprint|bike|cardio/.test(n)) return 'i-heart';
  const g = muscleGroup(ex);
  return g === 'pull' ? 'i-pull' : g === 'lower' ? 'i-body' : g === 'push' ? 'i-push' : 'i-dumbbell';
}

let toastTimer;
function toast(msg, ms = 2800) {
  const t = $('#toast');
  t.hidden = true;
  void t.offsetWidth; // restart entry animation
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}

/** Two-tap confirm (no browser dialogs). */
function armConfirm(btn, label, action) {
  btn.addEventListener('click', () => {
    if (btn.dataset.armed) {
      clearTimeout(btn._t);
      delete btn.dataset.armed;
      btn.innerHTML = btn._orig;
      action();
    } else {
      btn._orig = btn.innerHTML;
      btn.dataset.armed = '1';
      btn.textContent = label;
      btn._t = setTimeout(() => { delete btn.dataset.armed; btn.innerHTML = btn._orig; }, 3000);
    }
  });
}

/* =========================================================
   4. AI ENGINE GLUE
   ========================================================= */

const ai = { gpu: null, state: 'idle', busy: false, loadPromise: null };
const wantedModel = () => resolveModelId(profile.model, ai.gpu);
const modelName = () => (MODELS[profile.model] || MODELS.llama).name;

function shortProgress(text) {
  const mb = text.match(/(\d+)\s*MB/i);
  if (/cache/i.test(text) && /load/i.test(text) && !/fetch/i.test(text)) return 'Loading from this device…';
  return mb ? `${mb[1]} MB downloaded · keep the app open` : 'Preparing…';
}

function setProgress(frac, text) {
  document.dispatchEvent(new CustomEvent('agon:ai-progress', { detail: { frac, text } }));
  const pct = Math.round(clamp(frac || 0, 0, 1) * 100);
  $('#ai-progress-bar').style.width = `${pct}%`;
  $('#ai-progress-pct').textContent = `${pct}%`;
  $('#aib-bar').style.width = `${pct}%`;
  $('#aib-pct').textContent = `${pct}%`;
  $('#pill-ai').textContent = `AI ${pct}%`;
  if (text) {
    $('#ai-status-text').textContent = text;
    $('#aib-text').textContent = downloadedModels().includes(wantedModel()) ? 'Starting from this device…' : shortProgress(text);
  }
}

/** Command Center banner: visible while installing, on error, or when a tap is needed. */
function setBanner(mode, msg) {
  const box = $('#ai-banner'), btn = $('#aib-btn');
  box.hidden = mode === 'hide';
  $('#aib-progress').hidden = mode !== 'progress';
  btn.hidden = mode !== 'action';
  const downloaded = downloadedModels().includes(wantedModel());
  if (mode === 'progress') {
    $('#aib-title').textContent = downloaded ? 'Starting AI engine' : 'Installing AI engine';
    $('#aib-text').textContent = downloaded ? 'Loading from this device…' : 'One-time download. Keep the app open on Wi-Fi.';
  } else if (mode === 'action') {
    $('#aib-title').textContent = msg ? 'AI engine needs attention' : 'Install the AI engine';
    $('#aib-text').textContent = msg || `One-time ${(MODELS[profile.model] || MODELS.llama).size} download, then it runs offline. Wi-Fi recommended.`;
    setBtn(btn, 'i-download', msg ? 'Try again' : 'Install now');
  }
}

function setAIState(state, msg) {
  ai.state = state;
  document.dispatchEvent(new CustomEvent('agon:ai-state', { detail: { state, msg } }));
  const btn = $('#btn-init-ai'), pill = $('#pill-ai'), status = $('#ai-status-text'), prog = $('#ai-progress');
  const wanted = wantedModel();
  const downloaded = downloadedModels().includes(wanted);
  if (downloaded) localStorage.setItem('agon_ai_downloaded', 'true');   // the AI key locks open once a model is on the device
  pill.className = 'pill';
  switch (state) {
    case 'idle':
      btn.disabled = false;
      setBtn(btn, 'i-download', downloaded ? 'Start AI engine' : `Download ${modelName()}`);
      pill.textContent = 'AI off';
      prog.hidden = true;
      status.textContent = msg || (downloaded ? 'Installed on this device. Starts without internet.' : 'One-time download, then it runs in Airplane Mode.');
      setBanner(downloaded ? 'hide' : 'action');
      break;
    case 'loading':
      btn.disabled = true;
      setBtn(btn, 'i-download', downloaded ? 'Starting…' : 'Downloading…');
      pill.classList.add('pill-warn');
      prog.hidden = false;
      setBanner('progress');
      break;
    case 'ready':
      btn.disabled = wanted === loadedModel();
      setBtn(btn, wanted === loadedModel() ? 'i-check' : 'i-download', wanted === loadedModel() ? 'AI engine running' : 'Switch to selected model');
      pill.textContent = 'AI ready';
      pill.classList.add('pill-ok');
      prog.hidden = true;
      status.textContent = msg || `${modelName()} runs fully on this device, even in Airplane Mode.`;
      setBanner('hide');
      break;
    case 'error':
      btn.disabled = false;
      setBtn(btn, 'i-download', 'Try again');
      pill.textContent = 'AI error';
      pill.classList.add('pill-bad');
      prog.hidden = true;
      status.textContent = msg;
      setBanner(ai.quiet ? 'hide' : 'action', msg);   // paused after a crash: no big box on Home, the note lives in Profile → AI
      break;
    case 'nogpu':
      btn.disabled = true;
      setBtn(btn, null, 'Not supported on this device');
      pill.textContent = 'No AI';
      prog.hidden = true;
      status.textContent = `${msg} The Smart Rule Engine still generates every session offline.`;
      setBanner('hide');
      break;
  }
  updateWeekBuilderAI();
  updateEngineNotes();
  renderModelList();
}

/** Hooks for add-on modules (voice-and-ai-lock.js). */
window.AgonAI = { get state() { return ai.state; }, download: () => initAI() };
function initAI() {
  ai.quiet = false;
  if (ai.loadPromise) return ai.loadPromise;
  ai.loadPromise = (async () => {
    if (!ai.gpu || !ai.gpu.ok) return;
    const modelId = wantedModel();
    if (isLoaded(modelId)) return;
    setAIState('loading');
    setProgress(0, 'Starting…');
    try { localStorage.setItem('agon_ai_starting', String(Date.now())); } catch { /* ignore */ }
    try {
      const fresh = !downloadedModels().includes(modelId), size = (Object.values(MODELS).find(m => m.f16 === modelId || m.f32 === modelId) || {}).size;
      const bootName = fresh ? `Downloading AI${size ? ` (${size})` : ''}` : 'Starting the AI engine';
      window.__boot?.ai(0.01, bootName);
      await loadModel(modelId, r => { setProgress(r.progress, r.text); window.__boot?.ai(r.progress, bootName); });
      markDownloaded(modelId);
      setAIState('ready');
      toast('AI engine ready');
    } catch (err) {
      console.error(err);
      let msg = (err && err.message) || String(err);
      if (err.libraryMissing && !navigator.onLine) msg = "You're offline and the AI engine isn't installed yet. Connect to Wi-Fi and try again.";
      else if (/memory|oom|allocat|device.?lost|buffer/i.test(msg) && profile.model !== 'mini') {
        const lighter = profile.model === 'llama' ? 'qwen' : 'mini';
        msg = `Not enough memory for that model, so Agōn switched to the lighter ${MODELS[lighter].name}. Tap Try again.`;
        profile.model = lighter; saveProfile(); $('#model-select').value = lighter;
      } else if (/fetch|network|load failed/i.test(msg)) msg = "The download didn't finish. Reconnect to Wi-Fi and tap Try again; it resumes where it stopped.";
      setAIState('error', msg);
    } finally {
      try { localStorage.removeItem('agon_ai_starting'); } catch { /* ignore */ }
      refreshStorage();
    }
  })().finally(() => { ai.loadPromise = null; });
  return ai.loadPromise;
}

/** Install on first launch (Wi-Fi), start from device storage on later launches. */
function autoStartAI() {
  // last launch never finished starting the engine: the phone ran out of memory and reloaded Agōn.
  // Don't start it again by itself (that loops); sessions use the Smart Rule Engine until you tap Try again.
  let crashed = null;
  try { crashed = localStorage.getItem('agon_ai_starting'); localStorage.removeItem('agon_ai_starting'); } catch { /* ignore */ }
  if (crashed) {
    ai.quiet = true;
    const lighter = { llama: 'qwen', qwen: 'mini' }[profile.model];
    if (lighter) { profile.model = lighter; saveProfile(); const sel = $('#model-select'); if (sel) sel.value = lighter; }
    setAIState('error', lighter
      ? `The AI used too much memory last time, so Agōn switched to the lighter ${MODELS[lighter].name}. Tap Try again to start it. Meanwhile sessions are still built on your phone.`
      : 'Even the smallest AI is too heavy for this phone right now. Close other apps and tap Try again. Meanwhile sessions are still built on your phone.');
    if (crashed === 'gen') setTimeout(() => toast("That session was too much for the AI. Tap Compile again and it's ready instantly.", 4500), 1200);
    return;
  }
  if (!ai.gpu || !ai.gpu.ok) return;
  const downloaded = downloadedModels().includes(wantedModel());
  const c = navigator.connection;
  const metered = c && (c.saveData || c.type === 'cellular');
  if (downloaded || (navigator.onLine && !metered)) initAI();
}

function recentLoadsSummary() {
  const st = getStats();
  return Object.entries(st.lastW).slice(-8).map(([name, l]) => `${name} ${l.val} ${l.unit}${l.each ? ' each' : ''}`).join('; ');
}

/** One-line description of the athlete for the AI coach. */
function athleteSummary() {
  const B = profile.body || {}, F = profile.baseline || {}, p = computePhysique();
  const bits = [];
  if (B.age) bits.push(`${B.age} y`);
  if (B.sex) bits.push(B.sex);
  if (B.heightCm && B.weightKg) bits.push(`${B.heightCm} cm, ${B.weightKg} kg`);
  if (p) bits.push(`BMI ${p.bmi.toFixed(1)}, est. body fat ${Math.round(p.fat)}%`);
  const base = [F.pushups != null && `${F.pushups} push-ups`, F.pullups != null && `${F.pullups} pull-ups`, F.squats != null && `${F.squats} squats`,
    F.plank != null && `${F.plank}s plank`, F.jogMin != null && `${F.jogMin} min jog`, F.squatKg && `squat ${F.squatKg} kg`,
    F.benchKg && `bench ${F.benchKg} kg`, F.deadliftKg && `deadlift ${F.deadliftKg} kg`, F.sprint100 && `100 m in ${F.sprint100}s`].filter(Boolean);
  if (base.length) bits.push(`baseline: ${base.join(', ')}`);
  const cond = (B.conditions || []).filter(c => c !== 'none').map(c => (CONDITIONS.find(x => x[0] === c) || [c, c])[1]);
  if (cond.length) bits.push(`conditions: ${cond.join(', ')}${B.conditionNote ? ` (${B.conditionNote})` : ''}`);
  return bits.join('; ');
}

/** Drop exercises that don't suit the athlete's conditions and cap effort. */
function makeSafe(w) {
  const cap = rpeCap();
  const kept = w.exercises.filter(ex => safeFor({ n: ex.name }));
  if (kept.length >= 2) w.exercises = kept;
  w.exercises.forEach(ex => { if (ex.difficulty_rpe > cap) ex.difficulty_rpe = cap; });
  return w;
}

/** Ask the model for a session; validate; retry once; returns a normalised workout. */
async function generateWithAI(request, onChars) {
  const ctx = {
    equipment: [...profile.equipment.filter(id => id !== 'other').map(id => (EQUIPMENT.find(e => e[0] === id) || [id, id])[1]),
      ...(profile.equipment.includes('other') && profile.equipOther ? [profile.equipOther] : [])].join(', ') || 'Bodyweight',
    athlete: athleteSummary(),
    unit: profile.unit, level: profile.level, duration: profile.duration,
    tiers: REGIONS.map(r => `${REGION_LABEL[r]} ${tierOf(getStats()[r]).name}`).join(', '),
    recentLoads: recentLoadsSummary(),
  };
  const system = buildSystemPrompt(ctx);
  const user = `Request: "${request}"\nIf no length is given, target ${profile.duration} minutes. Reply with the JSON session only.`;
  let lastErr;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const raw = await generateJSON({ system, user, temperature: attempt === 1 ? 0.45 : 0.2, onChars });
      return makeSafe(normalizeWorkout(raw, { circuit: isCircuitPrompt(request) }));
    } catch (e) { lastErr = e; console.warn(`AI attempt ${attempt} failed`, e); }
  }
  throw lastErr;
}

function updateEngineNotes() {
  const msg = ai.state === 'ready'
    ? 'Engine: on-device AI (offline).'
    : ai.state === 'loading'
      ? 'Engine: Smart Rule Engine while the AI installs.'
      : 'Engine: Smart Rule Engine (instant, offline). Tap Custom AI in the + menu to download the offline AI for more variety.';
  $$('.engine-note').forEach(n => { n.textContent = msg; });
}

function renderModelList() {
  const box = $('#model-list');
  if (!box) return;
  const dl = downloadedModels();
  box.innerHTML = Object.entries(MODELS).map(([key, m]) => {
    const id = resolveModelId(key, ai.gpu);
    const live = loadedModel() === id;
    const on = dl.includes(id);
    return `<div class="model-row"><div><b>${esc(m.name)}</b><small>${esc(id)} · ${esc(m.size)}</small></div>
      <span class="status ${live ? 'status-live' : on ? 'status-on' : 'status-off'}">${live ? 'RUNNING' : on ? 'ON DEVICE' : 'NOT DOWNLOADED'}</span></div>`;
  }).join('');
}

async function refreshStorage() {
  const s = await storageStatus();
  $('#storage-text').textContent = s.usage != null ? `${fmtBytes(s.usage)} / ${fmtBytes(s.quota)}` : 'Unavailable';
  $('#storage-bar').style.width = s.usage != null && s.quota ? `${Math.min(100, (s.usage / s.quota) * 100).toFixed(1)}%` : '0%';
  $('#persist-text').textContent = s.persisted ? 'Protected from automatic cleanup.' : 'Browser may clear data if space runs low.';
  $('#btn-persist').hidden = !!s.persisted;
}

/* =========================================================
   5. NORMALISATION, ORDERING, ESTIMATES & CATEGORIES
   ========================================================= */

const isCircuitPrompt = t => /\b(rounds?|circuit|tabata|emom|hiit)\b/i.test(t);

/** Clamp and sanitise one exercise so the player can always run it. */
function normalizeExercise(e) {
  if (!e || typeof e !== 'object') return null;
  const name = String(e.name || '').trim().slice(0, 60);
  if (!name) return null;
  const own = { ...(e.asked && { asked: true }), ...(e.fixed && { fixed: true }) };     // asked for by name / with your own sets and reps
  const work_type = String(e.work_type || '').toLowerCase().startsWith('t') ? 'timed' : 'reps';
  let work_value = toInt(e.work_value, work_type === 'timed' ? 40 : 10);
  work_value = work_type === 'timed' ? clamp(work_value, 5, e.fixed ? 5400 : 600) : clamp(work_value, 1, e.fixed ? 300 : 100);
  return {
    name,
    sets: clamp(toInt(e.sets, 3), 1, 10),
    work_type,
    work_value,
    suggested_weight: String(e.suggested_weight || '').trim().slice(0, 40) || 'Bodyweight',
    difficulty_rpe: clamp(toInt(e.difficulty_rpe, 7), 1, 10),
    coaching_cue: String(e.coaching_cue || '').trim().slice(0, 140),
    rest_sec: clamp(toInt(e.rest_sec, 60), 0, 600), ...own,
  };
}

function normalizeWorkout(raw, opts = {}) {
  if (!raw || typeof raw !== 'object') throw new Error('Workout is not an object');
  const exercises = (Array.isArray(raw.exercises) ? raw.exercises : [])
    .map(normalizeExercise).filter(Boolean).slice(0, 15);
  if (!exercises.length) throw new Error('Workout has no exercises');
  const w = {
    session_title: String(raw.session_title || 'Workout').trim().slice(0, 60) || 'Workout',
    estimated_minutes: 0,
    exercises,
    circuit: !!opts.circuit,
  };
  // Keep the AI's estimate if it's sane, otherwise use our own calculation.
  const calc = estimateMinutes(w);
  const given = toInt(raw.estimated_minutes, 0);
  w.estimated_minutes = given > 0 && Math.abs(given - calc) <= Math.max(5, calc * 0.4) ? given : calc;
  return w;
}

/** The order sets are performed in: straight sets (A1 A2 A3 B1…) or circuit (A1 B1 A2 B2…). */
function buildOrder(w) {
  const order = [];
  if (w.circuit) {
    const max = Math.max(...w.exercises.map(e => e.sets));
    for (let s = 1; s <= max; s++) {
      w.exercises.forEach((e, ei) => { if (e.sets >= s) order.push({ ei, set: s }); });
    }
  } else {
    w.exercises.forEach((e, ei) => { for (let s = 1; s <= e.sets; s++) order.push({ ei, set: s }); });
  }
  return order;
}

/** Rest after a set; gives a 5 s "switch" when moving to a new exercise with 0 rest. */
function restBetween(ex, cur, next) {
  if (ex.rest_sec > 0) return ex.rest_sec;
  return next.ei !== cur.ei ? 5 : 0;
}

/** Seconds a set takes: timed value, or reps × tempo + set-up (same rule the player uses). */
const workSeconds = ex => (ex.work_type === 'timed' ? ex.work_value : Math.round(ex.work_value * (profile.tempo || 3.5) * (ex.slack || 1) + 5));

function estimateMinutes(w) {
  if (!w.exercises.length) return 0;
  const order = buildOrder(w);
  let s = profile.getReady;
  order.forEach((o, i) => {
    const ex = w.exercises[o.ei];
    s += workSeconds(ex);
    if (i < order.length - 1) s += restBetween(ex, o, order[i + 1]);
  });
  return Math.max(1, Math.round(s / 60));
}


/** Region an exercise mostly trains: push, pull, core, lower or cardio. */
function muscleGroup(ex) {
  const n = ex.name.toLowerCase();
  const item = findExercise(n);
  if (item) {
    if (item.t.includes('mobility')) return 'mobility';
    if (item.t.includes('cardio') && !item.t.includes('lower') && !item.t.includes('upper')) return 'cardio';
    if (item.t.includes('core') && !item.t.includes('upper') && !item.t.includes('pull')) return 'core';
    if (item.t.includes('lower')) return 'lower';
    if (item.t.includes('pull')) return 'pull';
    return 'push';
  }
  if (/stretch|mobility|cat-cow|child'?s pose/.test(n)) return 'mobility';
  if (/burpee|jack|high knee|climb|run|jump|skip|sprint|bike/.test(n)) return 'cardio';
  if (/plank|crunch|twist|dead bug|sit-?up|knee raise|leg raise|woodchop|hollow|core|\babs?\b/.test(n)) return 'core';
  if (/squat|lunge|deadlift|rdl|leg|calf|glute|bridge|hip|step|swing|wall sit|hamstring|quad/.test(n)) return 'lower';
  if (/row|pull|chin|curl|lat|face|rear|shrug|hang|carry/.test(n)) return 'pull';
  return 'push';
}

function sessionCategory(w) {
  if (w.category && CATS[w.category]) return w.category;
  const count = { push: 0, pull: 0, core: 0, lower: 0, cardio: 0, mobility: 0 };
  w.exercises.filter(e => !/warm/i.test(e.name)).forEach(e => { count[muscleGroup(e)] += e.sets; });
  const total = Object.values(count).reduce((a, b) => a + b, 0) || 1;
  const [top, n] = Object.entries(count).sort((a, b) => b[1] - a[1])[0];
  if (n / total >= 0.6) return top;
  if ((count.push + count.pull) / total >= 0.7) return 'upper';
  return 'full';
}
const catColor = w => CATS[sessionCategory(w)].color;
const sessionSub = w => `${w.exercises.length} exercises · ${estimateMinutes(w)} min`;

/* =========================================================
   6. SMART BIOMECHANICAL RULE ENGINE
   ========================================================= */

// eq = equipment id, t = tags, k = keywords users might type, mode = default work type,
// load = light/medium/heavy for weight suggestions, c = coaching cue.
const LIB = [
  // Bodyweight
  { n: 'Push-Up', eq: 'bodyweight', t: ['upper', 'push'], k: ['push-up', 'press-up'], c: 'Body in one straight line, chest to fist height.' },
  { n: 'Pike Push-Up', eq: 'bodyweight', t: ['upper', 'push'], k: ['pike push-up', 'pike'], c: 'Hips high, head travels in front of hands.' },
  { n: 'Tricep Dip', eq: 'bodyweight', t: ['upper', 'push'], k: ['tricep dip', 'dip'], c: 'Elbows point back, shoulders away from ears.' },
  { n: 'Superman Hold', eq: 'bodyweight', t: ['upper', 'pull', 'core'], k: ['superman'], mode: 'timed', c: 'Lift chest and thighs, neck neutral.' },
  { n: 'Prone Y-T Raise', eq: 'bodyweight', t: ['upper', 'pull'], k: ['y-t raise', 'ytw'], c: 'Thumbs up, squeeze shoulder blades together.' },
  { n: 'Reverse Snow Angel', eq: 'bodyweight', t: ['upper', 'pull'], k: ['snow angel'], c: 'Arms hover, slow sweep from hips to overhead.' },
  { n: 'Bodyweight Squat', eq: 'bodyweight', t: ['lower'], k: ['squat', 'air squat'], c: 'Sit back, knees out, chest proud.' },
  { n: 'Reverse Lunge', eq: 'bodyweight', t: ['lower'], k: ['lunge', 'reverse lunge'], c: 'Step back softly, front knee over mid-foot.' },
  { n: 'Glute Bridge', eq: 'bodyweight', t: ['lower'], k: ['glute bridge', 'bridge'], c: 'Drive through heels, squeeze at the top.' },
  { n: 'Wall Sit', eq: 'bodyweight', t: ['lower'], k: ['wall sit'], mode: 'timed', c: 'Thighs parallel, back flat on the wall.' },
  { n: 'Plank', eq: 'bodyweight', t: ['core'], k: ['plank'], mode: 'timed', c: 'Squeeze glutes, ribs down, keep breathing.' },
  { n: 'Dead Bug', eq: 'bodyweight', t: ['core'], k: ['dead bug'], c: 'Low back glued to the floor.' },
  { n: 'Russian Twist', eq: 'bodyweight', t: ['core'], k: ['russian twist', 'twist'], c: 'Rotate from the ribs, not just the arms.' },
  { n: 'Crunch', eq: 'bodyweight', t: ['core'], k: ['crunch', 'sit-up'], c: 'Exhale as you curl, chin off chest.' },
  { n: 'Mountain Climber', eq: 'bodyweight', t: ['core', 'cardio'], k: ['mountain climber'], mode: 'timed', c: 'Hips low, drive the knees fast.' },
  { n: 'Burpee', eq: 'bodyweight', t: ['cardio'], k: ['burpee'], mode: 'timed', c: 'Chest down, explode up, land softly.' },
  { n: 'High Knees', eq: 'bodyweight', t: ['cardio', 'warmup'], k: ['high knee'], mode: 'timed', c: 'Knees to hip height, pump the arms.' },
  { n: 'Jumping Jack', eq: 'bodyweight', t: ['cardio', 'warmup'], k: ['jumping jack'], mode: 'timed', c: 'Stay light on the balls of your feet.' },
  // Dumbbells
  { n: 'Dumbbell Goblet Squat', eq: 'dumbbells', t: ['lower'], k: ['goblet squat', 'goblet'], load: 'medium', single: true, c: 'Elbows inside knees, chest up.' },
  { n: 'Dumbbell Romanian Deadlift', eq: 'dumbbells', t: ['lower'], k: ['romanian deadlift', 'rdl'], load: 'heavy', c: 'Hinge at the hips, soft knees, flat back.' },
  { n: 'Dumbbell Walking Lunge', eq: 'dumbbells', t: ['lower'], k: ['walking lunge'], load: 'light', c: 'Tall torso, back knee kisses the floor.' },
  { n: 'Dumbbell Floor Press', eq: 'dumbbells', t: ['upper', 'push'], k: ['dumbbell press', 'chest press', 'floor press', 'press'], load: 'medium', c: 'Elbows at 45°, press up and slightly in.' },
  { n: 'Dumbbell Bent-Over Row', eq: 'dumbbells', t: ['upper', 'pull'], k: ['bent-over row', 'row'], load: 'medium', c: 'Flat back, pull elbows to your hips.' },
  { n: 'Dumbbell Shoulder Press', eq: 'dumbbells', t: ['upper', 'push'], k: ['shoulder press', 'overhead press', 'ohp'], load: 'light', c: 'Brace abs, press straight overhead.' },
  { n: 'Dumbbell Biceps Curl', eq: 'dumbbells', t: ['upper', 'pull'], k: ['bicep curl', 'curl'], load: 'light', c: 'Elbows pinned, control the way down.' },
  { n: 'Dumbbell Rear Delt Fly', eq: 'dumbbells', t: ['upper', 'pull'], k: ['rear delt', 'reverse fly'], load: 'light', c: 'Hinge forward, lead with the elbows.' },
  // Kettlebell
  { n: 'Kettlebell Swing', eq: 'kettlebell', t: ['lower', 'cardio'], k: ['kettlebell swing', 'swing'], load: 'medium', c: 'Snap the hips; arms are just ropes.' },
  { n: 'Kettlebell Goblet Squat', eq: 'kettlebell', t: ['lower'], k: ['kettlebell squat'], load: 'medium', c: 'Bell close to chest, sit between heels.' },
  { n: 'Kettlebell Halo', eq: 'kettlebell', t: ['upper', 'core'], k: ['halo'], load: 'light', c: 'Slow circles, ribs stay down.' },
  { n: 'Kettlebell One-Arm Row', eq: 'kettlebell', t: ['upper', 'pull'], k: ['kettlebell row'], load: 'medium', c: 'Pull to the hip, no torso twist.' },
  // Weighted backpack
  { n: 'Backpack Squat', eq: 'backpack', t: ['lower'], k: ['backpack squat'], load: 'medium', c: 'Straps tight, sit back, chest up.' },
  { n: 'Backpack Bent-Over Row', eq: 'backpack', t: ['upper', 'pull'], k: ['backpack row'], load: 'medium', c: 'Hinge forward, squeeze shoulder blades.' },
  { n: 'Weighted Backpack Push-Up', eq: 'backpack', t: ['upper', 'push'], k: ['weighted push-up', 'backpack push-up'], load: 'light', c: 'Pack high on back, body like a plank.' },
  // Bands, bar, bench
  { n: 'Band Pull-Apart', eq: 'bands', t: ['upper', 'pull'], k: ['pull-apart', 'band pull'], c: 'Arms straight, squeeze shoulder blades.' },
  { n: 'Band Row', eq: 'bands', t: ['upper', 'pull'], k: ['band row'], c: 'Tall chest, elbows drive back.' },
  { n: 'Pull-Up', eq: 'pullup_bar', t: ['upper', 'pull'], k: ['pull-up', 'chin-up'], c: 'Full hang, chest to bar, no swinging.' },
  { n: 'Hanging Knee Raise', eq: 'pullup_bar', t: ['core'], k: ['knee raise', 'leg raise'], c: 'Curl the pelvis up, control down.' },
  { n: 'Bulgarian Split Squat', eq: 'bench', t: ['lower'], k: ['bulgarian split squat', 'split squat'], c: 'Front shin vertical, drop straight down.' },
  { n: 'Incline Push-Up', eq: 'bench', t: ['upper', 'push'], k: ['incline push-up'], c: 'Hands on bench, body in one line.' },
  // Barbell
  { n: 'Barbell Back Squat', eq: 'barbell', t: ['lower'], k: ['back squat', 'barbell squat'], load: 'heavy', c: 'Big breath, brace, break at hips and knees.' },
  { n: 'Barbell Bench Press', eq: 'barbell', t: ['upper', 'push'], k: ['bench press'], load: 'heavy', c: 'Shoulder blades pinned, bar to lower chest.' },
  { n: 'Barbell Deadlift', eq: 'barbell', t: ['lower'], k: ['deadlift'], load: 'heavy', c: 'Bar over mid-foot, push the floor away.' },
  { n: 'Barbell Row', eq: 'barbell', t: ['upper', 'pull'], k: ['barbell row'], load: 'medium', c: 'Torso near parallel, bar to belly button.' },
  // Machines / cables
  { n: 'Leg Press', eq: 'machines', t: ['lower'], k: ['leg press'], c: 'Feet shoulder-width, don\'t lock the knees.' },
  { n: 'Lat Pulldown', eq: 'machines', t: ['upper', 'pull'], k: ['lat pulldown', 'pulldown'], c: 'Pull to upper chest, elbows down.' },
  { n: 'Machine Chest Press', eq: 'machines', t: ['upper', 'push'], k: ['machine press'], c: 'Shoulders back, smooth controlled reps.' },
  { n: 'Seated Cable Row', eq: 'cables', t: ['upper', 'pull'], k: ['cable row'], c: 'Sit tall, pull to the belly button.' },
  { n: 'Cable Woodchopper', eq: 'cables', t: ['core'], k: ['woodchop'], c: 'Rotate through the hips, arms long.' },
  // Grip & carries
  { n: "Farmer's Carry", eq: 'dumbbells', t: ['pull', 'grip', 'core'], k: ["farmer's carry", 'farmers carry', 'farmer carry'], mode: 'timed', load: 'heavy', c: 'Tall posture, crush the handles, short quick steps.' },
  { n: 'Kettlebell Suitcase Carry', eq: 'kettlebell', t: ['grip', 'core'], k: ['suitcase carry'], mode: 'timed', load: 'heavy', c: 'Stay level, brace hard against the lean.' },
  { n: 'Dead Hang', eq: 'pullup_bar', t: ['pull', 'grip'], k: ['dead hang'], mode: 'timed', c: 'Active shoulders, squeeze the bar as hard as you can.' },
  { n: 'Dumbbell Hammer Curl', eq: 'dumbbells', t: ['upper', 'pull', 'grip'], k: ['hammer curl'], load: 'light', c: 'Neutral grip, elbows pinned, slow lower.' },
  { n: 'Dumbbell Step-Up', eq: 'dumbbells', t: ['lower'], k: ['step-up'], load: 'light', c: 'Drive through the front heel, finish tall.' },
  // Mobility & active recovery
  { n: 'Cat-Cow', eq: 'bodyweight', t: ['mobility'], k: ['cat-cow', 'cat cow'], mode: 'timed', c: 'Move one vertebra at a time, breathe slowly.' },
  { n: "World's Greatest Stretch", eq: 'bodyweight', t: ['mobility'], k: ["world's greatest stretch"], mode: 'timed', c: 'Long lunge, elbow to instep, rotate open.' },
  { n: 'Hip Flexor Stretch', eq: 'bodyweight', t: ['mobility'], k: ['hip flexor'], mode: 'timed', c: 'Tuck the pelvis, squeeze the back glute.' },
  { n: 'Thoracic Rotation', eq: 'bodyweight', t: ['mobility'], k: ['thoracic rotation', 'open book'], mode: 'timed', c: 'Hips still, rotate through the upper back.' },
  { n: "Child's Pose Breathing", eq: 'bodyweight', t: ['mobility'], k: ["child's pose"], mode: 'timed', c: 'Sink the hips back, breathe into the ribs.' },
  { n: 'Deep Squat Hold', eq: 'bodyweight', t: ['mobility'], k: ['deep squat'], mode: 'timed', c: 'Heels down, elbows press the knees out.' },
];

// Suggested loads in kg by level [beginner, intermediate, advanced].
const LOADS = {
  dumbbells:  { light: [4, 8, 12],  medium: [6, 12, 18],  heavy: [8, 16, 24] },
  kettlebell: { light: [8, 12, 16], medium: [12, 16, 24], heavy: [16, 24, 32] },
  barbell:    { light: [20, 30, 40], medium: [20, 40, 60], heavy: [30, 60, 100] },
  backpack:   { light: [5, 8, 12],  medium: [5, 10, 15],  heavy: [8, 12, 20] },
};
const fmtLoad = (kg, unit) => (unit === 'lbs' ? `${Math.max(5, Math.round((kg * 2.2046) / 5) * 5)} lbs` : `${kg} kg`);

/** Working load from a known best lift: ~70% of it, rounded to plates. */
function fromBaseline(item, unit) {
  const F = profile.baseline || {};
  const n = item.n || '';
  if (item.eq !== 'barbell') return null;
  const best = /deadlift|rdl/i.test(n) ? F.deadliftKg : /bench/i.test(n) ? F.benchKg : /squat/i.test(n) ? F.squatKg : null;
  if (!best) return null;
  const kg = Math.max(20, Math.round((best * (/rdl|romanian/i.test(n) ? 0.55 : 0.7)) / 2.5) * 2.5);
  return fmtLoad(kg, unit);
}

function suggestWeight(item, level, unit) {
  const known = fromBaseline(item, unit);
  if (known) return known;
  const li = { beginner: 0, intermediate: 1, advanced: 2 }[level] ?? 1;
  const table = LOADS[item.eq];
  if (table) {
    const s = fmtLoad(table[item.load || 'medium'][li], unit);
    if (item.eq === 'dumbbells') return item.single ? `${s} (one dumbbell)` : `${s} each`;
    if (item.eq === 'backpack') return `${s} backpack`;
    return s;
  }
  if (item.eq === 'bands') return ['Light band', 'Medium band', 'Heavy band'][li];
  if (item.eq === 'machines' || item.eq === 'cables') return 'Load for target RPE';
  return 'Bodyweight';
}

const matchInt = (t, re) => { const m = t.match(re); return m ? parseInt(m[1], 10) : null; };

/* ~900 exercises beyond the built-in library: any of them can be asked for by name, and the athlete knows how to do them. */
const DB_EQ = { b: 'barbell', d: 'dumbbells', k: 'kettlebell', c: 'cables', n: 'bands', m: 'machines', w: 'other', o: 'bodyweight' };
const DB_REGION = { chest: 'push', shoulders: 'push', triceps: 'push', lats: 'pull', 'middle back': 'pull', traps: 'pull', biceps: 'pull', forearms: 'pull', 'lower back': 'pull', neck: 'pull', abdominals: 'core' };
const plainName = s => ` ${String(s).toLowerCase().replace(/['’]/g, '').replace(/\bdb\b/g, 'dumbbell').replace(/\bbb\b/g, 'barbell').replace(/\bkb\b/g, 'kettlebell').replace(/[^a-z0-9]+/g, ' ').trim().replace(/s\b/g, '')} `;
let dbItems = null;
function dbList() {
  return dbItems ||= EXERCISE_DB.map(([n, g, m, kind]) => ({ key: plainName(n.replace(/\s+-\s+.*$/, '')), item: { n, eq: DB_EQ[g] || 'bodyweight', t: kind === 's' ? ['mobility'] : kind === 'c' || kind === 'p' ? ['cardio'] : [DB_REGION[m] || 'lower'], k: [], load: g === 'b' ? 'heavy' : g === 'o' ? undefined : 'medium', mode: kind === 's' || kind === 'c' || /\bplank|\bhold\b/i.test(n) ? 'timed' : undefined, c: cueFor(n) } })).filter(x => x.key.trim().includes(' '));
}
/** A built-in or known exercise by its exact name. */
function findExercise(n) { const k = String(n).trim().toLowerCase(); return LIB.find(x => x.n.toLowerCase() === k) || (dbList().find(x => x.item.n.toLowerCase() === k) || {}).item; }
function dbNamed(t) {
  const text = plainName(t), out = [];
  for (const { key, item } of dbList()) { const at = text.indexOf(key); if (at >= 0) out.push({ item, idx: at, len: key.length - 2 }); }
  return out;
}
let moveWords = null;
/** Read a typed request: named exercises with your own numbers, and what you don't want. */
function readAsk(text) {
  moveWords ||= new Set([...EXERCISE_DB.map(e => e[0]), ...LIB.map(x => x.n), 'squat lunge press curl row raise fly plank dip sled landmine zercher archer diamond sissy cossack copenhagen nordic tempo pause paused deficit weighted banded wall ball'].join(' ').toLowerCase().split(/[^a-z'-]+/).flatMap(w => [w, w.replace(/s$/, ''), ...w.split('-')]).filter(w => w.length > 1));
  return readRequest(text, { has: new Set([...profile.equipment, 'bodyweight']), known: dbNamed, words: moveWords });
}
/** Is this a stretch or a calm mobility drill? */
const isCalm = n => !/warm-up|prep|circles/i.test(n) && (kindOf(n) === 'calm' || /stretch|mobility|child'?s pose|cat-?cow/i.test(n));
/** Does the on-device AI's session match what was asked? Stretches nobody asked for are removed; a poor match returns null. */
function fitsRequest(w, spec) {
  if (!spec) return w;
  if (spec.stretch !== 'only') w.exercises = w.exercises.filter(e => !isCalm(e.name) || (spec.stretch === 'end'));
  else if (w.exercises.filter(e => isCalm(e.name)).length < w.exercises.length / 2) return null;
  w.exercises = w.exercises.filter(e => !(spec.without || []).some(re => re.test(e.name)));
  const main = w.exercises.filter(e => !/warm-up|prep|circles/i.test(e.name) && !isCalm(e.name));
  if (spec.stretch !== 'only' && main.length < 3) return null;
  const tests = SP_TARGETS.filter(([k]) => k !== 'mobility' && spec.targets && spec.targets.has(k)).map(t => t[2]);
  if (tests.length && spec.stretch !== 'only') { const ok = main.filter(e => { const it = findExercise(e.name); return tests.some(f => f(it || { n: e.name, t: [] })) || (!it && spec.muscle && spec.muscle(e.name)); }).length; if (ok < main.length * 0.7) return null; }
  w.estimated_minutes = estimateMinutes(w); return w;
}

/** Find exercises the user named. Longer keyword matches win ("goblet squat" beats "squat"). */
function findNamedExercises(t) {
  const hits = [];
  for (const e of dbNamed(t)) hits.push(e);                    // full names from the big exercise list ("incline cable flye")
  for (const item of LIB) {
    for (const k of item.k) {
      const pattern = k.replace(/-/g, '[- ]?');
      const re = new RegExp(`\\b${pattern}(?:e?s)?\\b`, 'i');
      const m = re.exec(t);
      if (m) hits.push({ item, idx: m.index, len: m[0].length });
    }
  }
  hits.sort((a, b) => b.len - a.len);
  const kept = [];
  for (const h of hits) {
    const overlaps = kept.some(k => h.idx < k.idx + k.len && k.idx < h.idx + h.len);
    if (!overlaps && !kept.some(k => k.item === h.item)) kept.push(h);
  }
  return kept.sort((a, b) => a.idx - b.idx).map(h => h.item);
}

const shuffle = arr => arr.map(v => [Math.random(), v]).sort((a, b) => a[0] - b[0]).map(x => x[1]);

const FOCUS = {
  upper: /\b(upper|chest|arms?|shoulders?|biceps?|triceps?)\b/,
  push: /\bpush\b(?![- ]?ups?)/,
  pull: /\bpull\b(?![- ]?ups?)/,
  lower: /\b(lower|legs?|glutes?|quads?|hamstrings?)\b/,
  core: /\b(core|abs?|abdominals?)\b/,
  cardio: /\b(cardio|hiit|conditioning|sweat|metcon|fat)\b/,
  grip: /\bgrip\b/,
  mobility: /\b(mobility|stretch(?:ing)?|active recovery)\b/,
};
const FOCUS_LABEL = { upper: 'Upper Body', push: 'Upper Push', pull: 'Upper Pull', lower: 'Lower Body', core: 'Core', cardio: 'Conditioning', grip: 'Grip', mobility: 'Active Recovery' };
const isCompound = name => /squat|deadlift|rdl|press|row|pull-?up|chin|lunge|dip|thrust|swing|clean|carry|step-?up|push-?up/i.test(name);

/**
 * Smart Biomechanical Rule Engine: understands minutes, rounds, sets, reps, work/rest seconds,
 * compound vs accessory rest, focus (push/pull/legs/core/grip/mobility/cardio) and intensity.
 * opts.rpe (6–10) overrides intensity from the Instant Session controls.
 */
function quickBuild(prompt, p, opts = {}) {
  const t = ` ${prompt.toLowerCase()} `;
  const minutes = clamp(matchInt(t, /(\d+)\s*-?\s*(?:min|mins|minutes?)\b/) || p.duration, 10, 120);
  const rounds = matchInt(t, /(\d+)\s*(?:rounds?|sets?)\b/);
  const repsN = matchInt(t, /(\d+)\s*reps?\b/);
  let work = matchInt(t, /(\d+)\s*(?:s|secs?|seconds?)\s*(?:of\s*)?(?:work|on)\b(?!\s*(?:compound|accessor))/) ?? matchInt(t, /\bwork(?:ing)?\s*(?:for\s*)?(\d+)\s*(?:s|secs?|seconds?)\b/);
  let rest = matchInt(t, /(\d+)\s*(?:s|secs?|seconds?)\s*(?:of\s*)?(?:rest|off|recovery|break)\b/) ?? matchInt(t, /\brest(?:ing)?\s*(?:for\s*)?(\d+)\s*(?:s|secs?|seconds?)\b/);
  const compRest = matchInt(t, /(\d+)\s*(?:s|secs?|seconds?)\s*(?:of\s*)?(?:rest\s*)?on\s*compounds?/) ?? matchInt(t, /compounds?[^.,;]*?(\d+)\s*(?:s|secs?|seconds?)\b/);
  const accRest = matchInt(t, /(\d+)\s*(?:s|secs?|seconds?)\s*(?:of\s*)?(?:rest\s*)?on\s*accessor/) ?? matchInt(t, /accessor\w*[^.,;]*?(\d+)\s*(?:s|secs?|seconds?)\b/);
  const ratio = t.match(/\b(\d{2})\s*\/\s*(\d{1,2})\b/); // e.g. "40/20"
  if (ratio && work == null) { work = +ratio[1]; rest = rest ?? +ratio[2]; }

  let diff = /\b(hard|intense|advanced|brutal|heavy|max)\b/.test(t) ? 'hard'
    : /\b(easy|light|beginner|recovery|gentle|deload)\b/.test(t) ? 'easy' : 'moderate';
  if (opts.rpe) diff = opts.rpe <= 6 ? 'easy' : opts.rpe >= 9 ? 'hard' : 'moderate';
  const rpe = Math.min(rpeCap(), opts.rpe || { easy: 6, moderate: 7, hard: 8 }[diff]);
  const avail = new Set([...p.equipment, 'bodyweight']);

  let picks = findNamedExercises(t).filter(safeFor);
  const named = picks.length > 0;
  let focus = Object.keys(FOCUS).filter(f => FOCUS[f].test(t));
  if (focus.includes('upper') && (focus.includes('push') || focus.includes('pull'))) focus = focus.filter(f => f !== 'upper');
  const mobilityOnly = focus.length === 1 && focus[0] === 'mobility';
  if (/full[- ]?body|total body/.test(t) || !focus.length) focus = ['push', 'pull', 'lower', 'core'];

  if (!named) {
    const count = mobilityOnly ? clamp(Math.round(minutes / 3.5), 4, 8) : clamp(Math.round(minutes / 6.5), 3, 8);
    const pool = LIB.filter(x => avail.has(x.eq) && safeFor(x) && (focus.includes('mobility') || !x.t.includes('mobility'))
      && !(x.t.includes('warmup') && !focus.includes('cardio')));
    const rank = x => (x.eq === 'bodyweight' ? 2 : 0) + (x.load === 'light' ? 1 : 0) - (isCompound(x.n) ? 1 : 0);
    const byFocus = focus.map(f => shuffle(pool.filter(x => x.t.includes(f))).sort((a, b) => rank(a) - rank(b)));
    const chosen = new Set();
    for (let round = 0; chosen.size < count && round < 10; round++) {
      for (const list of byFocus) {
        const next = list.find(x => !chosen.has(x));
        if (next && chosen.size < count) chosen.add(next);
      }
    }
    // Compounds first, accessories after: classic strength ordering.
    picks = [...chosen].sort((a, b) => (isCompound(b.n) ? 1 : 0) - (isCompound(a.n) ? 1 : 0));
  }

  const exercises = picks.map(item => {
    const timed = work != null || item.mode === 'timed' || mobilityOnly;
    const heavy = item.load === 'heavy' || (isCompound(item.n) && item.eq !== 'bodyweight');
    const reps = repsN || (heavy
      ? { hard: rpe >= 9 ? 5 : 6, moderate: 8, easy: 10 }
      : { hard: 10, moderate: 12, easy: 15 })[diff];
    const comp = isCompound(item.n);
    const baseRest = timed ? (mobilityOnly ? 10 : 20) : heavy ? (diff === 'hard' ? 120 : 90) : diff === 'hard' ? 60 : 45;
    return {
      name: item.n,
      sets: rounds || (mobilityOnly ? 1 : minutes <= 20 ? 2 : 3),
      work_type: timed ? 'timed' : 'reps',
      work_value: timed ? (work || (mobilityOnly ? 45 : item.t.includes('grip') ? 40 : diff === 'hard' ? 45 : 30)) : reps,
      suggested_weight: suggestWeight(item, p.level, p.unit),
      difficulty_rpe: mobilityOnly ? 4 : rpe,
      coaching_cue: item.c,
      rest_sec: (comp ? compRest : accRest) ?? rest ?? baseRest,
    };
  });

  if (!named && !mobilityOnly && minutes >= 20) {
    exercises.unshift({
      name: 'Jumping Jack Warm-Up', sets: 1, work_type: 'timed', work_value: 60,
      suggested_weight: 'Bodyweight', difficulty_rpe: 4, coaching_cue: 'Easy pace, raise your temperature.', rest_sec: 15,
    });
  }

  const circuit = /\brounds?\b/.test(t) || isCircuitPrompt(t) || (work != null && rest != null);
  const labels = focus.filter(f => f !== 'upper' || focus.length === 1).map(f => FOCUS_LABEL[f]);
  const focusLabel = mobilityOnly ? 'Active Recovery' : focus.length === 4 ? 'Full Body' : labels.join(' + ');
  const intensity = { easy: 'Light', moderate: 'Moderate', hard: 'Heavy' }[diff];
  const title = named ? `Custom ${circuit ? 'Circuit' : 'Session'}` : mobilityOnly ? focusLabel : `${focusLabel} · ${intensity}`;

  const w = normalizeWorkout({ session_title: title, exercises }, { circuit });

  if (rounds == null) {
    const main = w.exercises.filter(e => !/warm-up|prep|circles/i.test(e.name));
    for (let i = 0; i < 10; i++) {
      const est = estimateMinutes(w);
      if (est < minutes * 0.88 && main[0].sets < 6) main.forEach(e => e.sets++);
      else if (est > minutes * 1.12 && main[0].sets > 1) main.forEach(e => e.sets--);
      else break;
    }
  }
  w.estimated_minutes = estimateMinutes(w);
  return w;
}


/* =========================================================
   7. ACOUSTIC CHIMES & VOICE COACH
   ========================================================= */

let actx = null;
function audioCtx() {
  if (!actx) { const C = window.AudioContext || window.webkitAudioContext; if (C) actx = new C(); }
  if (actx && actx.state === 'suspended') actx.resume();
  return actx;
}

/** Bell-like chime: inharmonic partials with natural exponential decay. */
function bell(freq, { dur = 1.1, vol = 0.2, when = 0 } = {}) {
  if (!profile.beeps) return;
  const c = audioCtx();
  if (!c) return;
  const t = c.currentTime + when;
  const out = c.createGain();
  out.gain.value = vol;
  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 7000;
  out.connect(lp).connect(c.destination);
  [[1, 1], [2.0, 0.42], [2.76, 0.24], [5.4, 0.09]].forEach(([ratio, amp], i) => {
    const o = c.createOscillator();
    const g = c.createGain();
    const d = dur / (1 + i * 0.55);
    o.type = 'sine';
    o.frequency.value = freq * ratio;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(amp, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + d + 0.05);
  });
}

const sounds = {
  tick: () => bell(1318.5, { dur: 0.32, vol: 0.13 }),
  go: () => { bell(880, { dur: 1.2, vol: 0.2 }); bell(1318.5, { dur: 1.3, vol: 0.15, when: 0.08 }); },
  stop: () => { bell(659.3, { dur: 0.9, vol: 0.18 }); bell(493.9, { dur: 1.1, vol: 0.16, when: 0.13 }); },
  done: () => [523.3, 659.3, 784, 1046.5].forEach((f, i) => bell(f, { dur: 1.6, vol: 0.16, when: i * 0.13 })),
  level: () => [659.3, 880, 1108.7, 1318.5].forEach((f, i) => bell(f, { dur: 1.8, vol: 0.16, when: i * 0.1 })),
};

/** iOS needs audio unlocked inside a tap. */
function unlockAudio() {
  const ac = audioCtx();
  if (ac && ac.state === 'suspended') ac.resume().catch(() => null);
  try { const b = ac.createBuffer(1, 1, 22050), src = ac.createBufferSource(); src.buffer = b; src.connect(ac.destination); src.start(); } catch { /* fine */ }
}

/* --- Coach voices: a character for each kind of athlete, each with its own human voice and lines.
       The voices are recorded into the app (voices/*.mp3), so they play instantly and offline. --- */
const COACH_VOICES = {
  coach:    { name: 'Head coach', desc: 'Steady, clear and to the point', icon: 'v-coach', tone: '#FF7A1A' },
  mentor:   { name: 'Calm mentor', desc: 'Warm, patient, encouraging', icon: 'v-mentor', tone: '#FFB070' },
  sergeant: { name: 'Drill sergeant', desc: 'Relentless, intense, no excuses', icon: 'v-sergeant', tone: '#E8590C' },
  hype:     { name: 'Hype man', desc: 'Loud, hyped, always in your corner', icon: 'v-hype', tone: '#FF9A2E' },
  cheer:    { name: 'Cheer captain', desc: 'Bright, upbeat, big support', icon: 'v-cheer', tone: '#FFA77A' },
  pro:      { name: 'Pro athlete', desc: 'Relaxed, confident, been there', icon: 'v-pro', tone: '#FFD19A' },
};
const charOf = (k = profile.coachVoice) => charFor(COACH_VOICES[k] ? k : 'coach');

/** Speak phrases (or one common phrase) in the chosen character's voice. */
function say(phrases, { interrupt = true, force = false, char = null } = {}) {
  if (!profile.voice && !force) return Promise.resolve(false);
  if (!force && localStorage.getItem('agon_voice_muted') === '1') return Promise.resolve(false);   // top-bar mute
  const list = (Array.isArray(phrases) ? phrases : [phrases]).filter(Boolean);
  if (!list.length) return Promise.resolve(false);
  return speakPack(char || charOf(), list, { interrupt });
}
/** Lines for a workout step: d = { name, set, sets, timed, value, secs, bodyweight, up } */
const sayLine = (kind, d, opts) => say(LINES[kind](charOf(), d), opts);

function renderVoiceList() {
  const cur = COACH_VOICES[profile.coachVoice] ? profile.coachVoice : 'coach';
  $('#voice-list').innerHTML = Object.entries(COACH_VOICES).map(([k, c]) => `
    <div class="voice-row${k === cur ? ' on' : ''}">
      <button class="voice-pick" data-coach="${k}" aria-pressed="${k === cur}">
        <span class="voice-ico" style="--vt:${c.tone}"><svg><use href="#${c.icon}"/></svg></span>
        <span class="voice-txt"><b>${c.name}</b><small>${c.desc}</small></span>
      </button>
      <button class="icon-btn voice-play" data-coach-play="${k}" aria-label="Hear ${c.name}">${ico('g-play')}</button>
    </div>`).join('');
}
const PREVIEW = { name: 'Push-ups', set: 1, sets: 3, value: 12, timed: false };
/** Fetch every character's voice in the background, one at a time (they're cached for offline use too). */
let voicesPreloaded = false;
function preloadAllVoices() {
  if (voicesPreloaded) return; voicesPreloaded = true;
  const order = [charOf(), ...Object.keys(COACH_VOICES).map(k => charOf(k))];
  order.reduce((p, c) => p.then(() => loadPack(c.pack).then(() => warmVoice(c, LINES.set(c, PREVIEW, false))).catch(() => null)), Promise.resolve());
}
/** Hooks for add-on modules: test the selected coach, unlock audio. */
window.AgonVoice = Object.assign(window.AgonVoice || {}, {
  test: async () => { previewCoach(profile.coachVoice || 'coach'); return true; },
  unlockAudio: () => unlockAudio(),
  /** Named cues for other modules: 'rest_end' = the heart-rate band says you've recovered. */
  playCue: name => {
    if (name !== 'rest_end' || !player.running || cur()?.kind !== 'rest') return false;
    toast('Heart rate is back down. Ready when you are.');
    return say(LINES.set(charOf(), { counted: true, newEx: false }).slice(0, 1), { interrupt: false });
  },
});
window.toast = (msg, ms) => toast(msg, ms);
function previewCoach(k) {
  unlockAudio();
  const c = charOf(k);
  // one line at a time, a different one on every tap (each coach has at least ten)
  say(lockerLine(COACH_VOICES[k] ? k : 'coach'), { force: true, char: c });
}

/* =========================================================
   8. SCREEN WAKE LOCK
   ========================================================= */

let wakeSentinel = null;
let wakeWanted = false;

async function setWakeLock(on) {
  wakeWanted = on;
  if (!('wakeLock' in navigator)) {
    if (on) toast('Wake Lock not supported — set Auto-Lock to "Never" in phone settings.');
    updateWakeUI();
    return;
  }
  try {
    if (on && !wakeSentinel) {
      wakeSentinel = await navigator.wakeLock.request('screen');
      wakeSentinel.addEventListener('release', () => { wakeSentinel = null; updateWakeUI(); });
    } else if (!on && wakeSentinel) {
      await wakeSentinel.release();
      wakeSentinel = null;
    }
  } catch (e) {
    console.warn('Wake lock failed', e);
  }
  updateWakeUI();
}

function updateWakeUI() {
  const b = $('#btn-wake');
  const active = !!wakeSentinel;
  b.setAttribute('aria-pressed', String(active));
  b.innerHTML = active ? `${ico('i-sun')}<span>Screen awake</span>` : `${ico('i-moon')}<span>May sleep</span>`;
}

// The browser drops the lock when the tab is hidden; re-acquire when visible.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && wakeWanted && !wakeSentinel) setWakeLock(true);
});


/* =========================================================
   9. PROGRESSION: XP, LEVELS, STREAK, REGIONAL TIERS, RECORDS
   ========================================================= */

/** XP per level grows gently: 100, 140, 180, … */
function levelInfo(xp) {
  let level = 1, need = 100, rem = Math.max(0, Math.floor(xp));
  while (rem >= need) { rem -= need; level++; need = 100 + 40 * (level - 1); }
  return { level, into: rem, need };
}

/** Strength Index: one number for overall strength (grows with logged tonnage and quality sets). */
const strengthIndex = st => Math.round(10 * Math.sqrt(REGIONS.reduce((a, r) => a + st[r], 0)));

/** Streak survives unscheduled rest days (up to 3); a missed scheduled session breaks it. */
function liveStreak(st) {
  if (!st.lastDate || !st.streak) return 0;
  const today = localDate();
  if (st.lastDate === today) return st.streak;
  if (daysBetween(st.lastDate, today) - 1 > 3) return 0;
  const missed = getEvents().some(e => !e.done && e.date > st.lastDate && e.date < today && (findSession(e.sid) || {}).w?.category !== 'mobility');
  return missed ? 0 : st.streak;
}

/** Stats → what the 3D athlete needs (regional tiers, level, tonnage, look). */
function athleteOpts(st) {
  return {
    push: tierValue(st.push), pull: tierValue(st.pull), core: tierValue(st.core), lower: tierValue(st.lower),
    level: levelInfo(st.xp).level, volume: st.volume || 0, look: profile.look,
    physique: (computePhysique() || {}).morph || null,
  };
}

let studioOpen = false;
function openStudio() {
  studioOpen = true;
  renderLookEditor();
  $('#studio').hidden = false;
  document.body.classList.add('gated');
  requestAnimationFrame(() => $('#studio').classList.add('in'));
  syncAthlete();
}
function closeStudio() {
  studioOpen = false;
  $('#studio').classList.remove('in');
  $('#studio').hidden = true;
  document.body.classList.remove('gated');
  syncAthlete();
}

/** One renderer is shared, so the athlete follows whichever screen is showing. */
function syncAthlete() {
  const o = athleteOpts(getStats());
  if (studioOpen) athlete.mount($('#profile-avatar'), { ...o, pose: 'idle', mode: 'preview', id: 'pfav' });
  else if (currentView === 'home') athlete.mount($('#home-avatar'), { ...o, pose: 'idle', mode: 'home', id: 'hav' });
  else athlete.refreshStats(o);
}

/** "22.5 kg each", "50 lbs", "8 kg backpack" → { val (in profile unit), each } or null. */
function parseLoad(text) {
  const m = String(text).match(/(\d+(?:\.\d+)?)\s*(kg|kgs|kilo\w*|lbs?|pounds?)?/i);
  if (!m) return null;
  let v = parseFloat(m[1]);
  const unit = m[2] ? (/^(l|p)/i.test(m[2]) ? 'lbs' : 'kg') : profile.unit;
  if (unit !== profile.unit) v = profile.unit === 'kg' ? v / 2.2046 : v * 2.2046;
  const step = profile.unit === 'kg' ? 0.5 : 1;
  return { val: Math.round(v / step) * step, each: /each|pair|both|x\s*2/i.test(text) };
}
const loadStep = () => (profile.unit === 'kg' ? 2.5 : 5);
const fmtLoad2 = l => `${+l.val.toFixed(1)} ${profile.unit}${l.each ? ' each' : ''}`;
const loadKg = l => (l ? (profile.unit === 'kg' ? l.val : l.val / 2.2046) * (l.each ? 2 : 1) : 0);

/**
 * Convert a finished session's set log into XP, regional points, records and streak.
 * XP per set = 8 + work (reps × 0.6 or seconds ÷ 6) + tonnage ÷ 40, scaled by RPE.
 */
function applyRewards(w, log) {
  const before = getStats();
  const st = structuredClone(before);
  let xp = 0, volume = 0;
  const gains = { push: 0, pull: 0, core: 0, lower: 0 };
  const bestKg = {};
  for (const e of log) {
    const ex = w.exercises[e.ei];
    const rpeMul = 0.6 + (ex.difficulty_rpe / 10) * 0.8;
    const vol = e.reps * e.kg;
    volume += vol;
    const sx = Math.round((8 + (e.secs ? e.secs / 6 : e.reps * 0.6) + vol / 40) * rpeMul);
    xp += sx;
    const g = muscleGroup(ex);
    if (g === 'cardio') { gains.push += sx * 0.2; gains.pull += sx * 0.2; gains.core += sx * 0.25; gains.lower += sx * 0.35; }
    else if (g === 'mobility') { gains.core += sx * 0.5; gains.lower += sx * 0.5; }
    else gains[g] += sx;
    if (e.kg > 0) bestKg[ex.name] = Math.max(bestKg[ex.name] || 0, e.kg);
  }
  const prs = [];
  for (const [name, kg] of Object.entries(bestKg)) {
    const prev = st.prs[name];
    if (prev && kg > prev + 0.01) { prs.push({ name, kg }); xp += 15; }
    if (!prev || kg > prev) st.prs[name] = kg;
  }
  const today = localDate();
  let streak = liveStreak(st);
  if (log.length) {
    st.plates = Math.min(PLATES_MAX, livePlates(st) + 1);
    st.days = [...new Set([...(st.days || []), today])].sort().slice(-800);
    if (st.lastDate !== today) streak += 1;
    streak = Math.max(1, streak);
    xp += 25 + 3 * Math.min(streak, 10);
    st.lastDate = today;
    st.workouts += 1;
  }
  st.streak = streak;
  st.best = Math.max(st.best || 0, streak);
  st.xp += xp;
  st.volume += Math.round(volume);
  REGIONS.forEach(r => { st[r] = Math.round(st[r] + gains[r]); });
  saveStats(st);
  const tierUps = REGIONS.filter(r => tierOf(st[r]).tier > tierOf(before[r]).tier).map(r => ({ r, name: tierOf(st[r]).name }));
  return { xp, volume: Math.round(volume), sets: log.length, prs, before, after: st, streak, tierUps, gains };
}

/* =========================================================
   10. ACTIVE TRAINING PLAYER
   ---------------------------------------------------------
   The session is flattened into steps: ready → work → rest → … → done.
   Every step is timed and advances by itself. Rep sets run for
   reps × tempo + set-up seconds; "Set complete" can end one early.
   ========================================================= */

const RING_C = 2 * Math.PI * 90;
const player = {
  w: null, sid: null, eid: null, steps: [], i: 0, running: false, paused: false,
  endAt: 0, pausedAt: 0, lastWhole: null, timer: null,
  startedAt: 0, setsDone: 0, totalWork: 0, log: [], loads: [], warned: new Set(),
};
const cur = () => player.steps[player.i];

function buildSteps(w) {
  const order = buildOrder(w);
  const steps = [];
  order.forEach((o, i) => {
    const ex = w.exercises[o.ei];
    if (i === 0 && profile.getReady > 0) steps.push({ kind: 'ready', dur: profile.getReady, ei: o.ei, set: o.set });
    steps.push({ kind: 'work', dur: workSeconds(ex), reps: ex.work_type === 'reps', ei: o.ei, set: o.set });
    const next = order[i + 1];
    if (next) {
      const r = restBetween(ex, o, next);
      if (r > 0) steps.push({ kind: 'rest', dur: r, ei: next.ei, set: next.set });
    }
  });
  steps.push({ kind: 'done' });
  return steps;
}

/** Fetch any exercise names the coach's recordings don't have, in the same voice, before they're needed. */
function warmNames(w) {
  if (!profile.voice || !w || !w.exercises) return;
  const c = charOf();
  fetchLines(c, [...w.exercises.map(e => safetyFor(e.name).say), STOP_SIGNS], VOICE_API).catch(() => null).then(() => fetchNames(c, w.exercises.map(e => e.name), VOICE_API)).catch(() => null);
}

function startWorkout(w, sid = null, eid = null) {
  stopTimer();
  closeSheets();
  unlockAudio();
  const st = getStats();
  player.w = structuredClone(w);
  player.sid = sid;
  player.eid = eid;
  player.steps = buildSteps(player.w);
  player.totalWork = player.steps.filter(s => s.kind === 'work').length;
  player.running = true;
  player.paused = false;
  player.startedAt = Date.now();
  player.setsDone = 0;
  player.log = [];
  // Load per exercise: your last working weight, else the prescription.
  player.loads = player.w.exercises.map(ex => {
    if (ex.work_type === 'timed' && !/carry/i.test(ex.name)) return null;
    const last = st.lastW[ex.name];
    if (last && last.unit === profile.unit) return { val: last.val, each: last.each };
    return parseLoad(ex.suggested_weight);
  });
  player.warned = new Set();
  warmNames(w);
  $('#player-empty').hidden = true;
  $('#reward').hidden = true;
  $('#player').hidden = false;
  showView('player');
  athlete.mount($('#p-avatar'), { ...athleteOpts(st), pose: 'ready', mode: 'train', id: 'pav' });
  if (profile.wakeLock) setWakeLock(true); else updateWakeUI();
  enterStep(0);
  player.timer = setInterval(tick, 100);
}

function stopTimer() { clearInterval(player.timer); player.timer = null; player.running = false; }

const describeWork = ex => (ex.work_type === 'timed' ? `${ex.work_value} seconds` : `${ex.work_value} reps`);
function loadPhrase(ex, ei) {
  const l = player.loads[ei];
  if (l) return fmtLoad2(l);
  return /^(body ?weight|none|n\/a|-)?$/i.test(ex.suggested_weight.trim()) ? 'bodyweight' : ex.suggested_weight;
}
function prevWorkIndex(i) { for (let j = i - 1; j >= 0; j--) if (player.steps[j].kind === 'work') return j; return -1; }

/** Calm, concise voice callouts. */
function announce(st) {
  const ex = player.w.exercises[st.ei];
  const prev = player.steps[player.i - 1], pj = prevWorkIndex(player.i);
  const d = { name: ex.name, set: st.set, sets: ex.sets, timed: ex.work_type === 'timed', value: ex.work_value, secs: st.dur,
    load: player.loads[st.ei], unit: profile.unit, rpe: ex.difficulty_rpe, cues: profile.cues !== false,
    bodyweight: !player.loads[st.ei] && /^(body ?weight|none)?$/i.test(String(ex.suggested_weight || '').trim()),
    // after a spoken 3-2-1 the set starts with "Go!"; the name is repeated only when the exercise changes
    counted: !!prev && prev.kind !== 'work' && prev.dur >= 6,
    newEx: pj < 0 || player.steps[pj].ei !== st.ei,
    changed: pj < 0 || player.steps[pj].ei !== st.ei };
  if (st.kind === 'ready') sayLine('ready', d);
  else if (st.kind === 'work') {
    sayLine('set', d);
    const note = safetyFor(ex.name).say, first = pj < 0;                     // the reminder comes with the first set of each exercise, in the coach's own voice
    if (!player.warned.has(note) && st.dur >= 15 && lineReady(charOf(), note)) { player.warned.add(note); say(first && lineReady(charOf(), STOP_SIGNS) ? [note, STOP_SIGNS] : [note], { interrupt: false }); }
  }
  else if (st.kind === 'rest') sayLine('rest', d);
}

/** Movement on the athlete, one rep per `tempo` seconds; working muscles light up. */
function setPose(pose) {
  athlete.setExerciseState({ pose, tempo: pose === 'hold' || pose === 'rest' ? 4 : profile.tempo || 3.5 });
}

/** Avatar FX events (consumed by avatar-enhancer.js). */
const fxEmit = (name, detail) => document.dispatchEvent(new CustomEvent(name, { bubbles: true, detail }));
window.AgonAvatar = { get athlete() { return athlete; } };

function enterStep(i) {
  player.i = clamp(i, 0, player.steps.length - 1);
  const st = cur();
  player.lastWhole = null;
  document.dispatchEvent(new CustomEvent('agon:phase', { detail: { kind: st.kind } }));
  if (st.kind === 'done') { finishWorkout(); return; }
  const now = performance.now();
  player.endAt = now + st.dur * 1000;
  if (player.paused) player.pausedAt = now;
  if (st.kind === 'work') sounds.go();
  const ex = player.w.exercises[st.ei];
  setPose(st.kind === 'work' ? poseForExercise(ex.name, ex.work_type === 'timed') : st.kind === 'rest' ? 'rest' : 'ready');
  if (st.kind === 'work') fxEmit('agon:exercise-change', { exercise: ex.name });
  else if (st.kind === 'rest') fxEmit('agon:set-complete', { exercise: ex.name });
  announce(st);
  render();
}

/** completed = the set counts for XP; false when skipped. */
function advance(completed = true) {
  const st = cur();
  if (st.kind === 'work') {
    if (completed) {
      const ex = player.w.exercises[st.ei];
      player.log.push({
        ei: st.ei,
        reps: ex.work_type === 'timed' ? 0 : ex.work_value,
        secs: ex.work_type === 'timed' ? ex.work_value : 0,
        kg: loadKg(player.loads[st.ei]),
      });
      player.setsDone++;
    }
    sounds.stop();
  }
  enterStep(player.i + 1);
}

function togglePause() {
  if (!player.running) return;
  const now = performance.now();
  if (player.paused) {
    player.endAt += now - player.pausedAt;
    player.paused = false;
    say(LINES.resume ? LINES.resume(charOf()) : 'Resume.');
  } else {
    player.pausedAt = now;
    player.paused = true;
    say(LINES.pause(charOf()));
  }
  athlete.pause(player.paused);
  render();
}

function tick() {
  if (!player.running) return;
  const st = cur();
  if (!st || st.kind === 'done') return;
  renderClock();
  if (player.paused) return;
  const ms = player.endAt - performance.now();
  const sec = Math.ceil(ms / 1000);
  if (sec !== player.lastWhole) { player.lastWhole = sec; onWholeSecond(st, sec); }
  if (ms <= 0) advance(true);
}

const SPOKEN = ['', 'One', 'Two', 'Three'];
function onWholeSecond(st, sec) {
  if (sec >= 1 && sec <= 3) {
    sounds.tick();
    // Spoken 3-2-1 into each working set.
    if (st.kind !== 'work' && st.dur >= 6) say(LINES.count ? LINES.count(charOf(), sec) : SPOKEN[sec]);
  }
  if (st.kind === 'work' && !st.reps) {
    if (st.dur >= 30 && sec === 10) say(LINES.ten(charOf()), { interrupt: false });
    else if (st.dur >= 20 && st.dur < 30 && sec === Math.round(st.dur / 2)) say(LINES.halfway(charOf()), { interrupt: false });
  } else if (st.kind === 'rest' && st.dur >= 20 && sec === 10) {
    say(LINES.ten(charOf()), { interrupt: false });
  }
}

function render() {
  const st = cur();
  if (!st || st.kind === 'done') return;
  const w = player.w;
  const ex = w.exercises[st.ei];
  $('#player').className = `player phase-${st.kind}`;
  $('#p-title').textContent = w.session_title;
  $('#p-progress').textContent = `EX ${st.ei + 1}/${w.exercises.length} · SET ${st.set}/${ex.sets} · ${player.setsDone}/${player.totalWork} DONE`;
  $('#p-phase').textContent = { ready: 'GET READY', work: 'WORK', rest: 'RECOVER · UP NEXT' }[st.kind];
  $('#p-name').textContent = ex.name;
  $('#p-weight').innerHTML = `${ico('i-kettlebell')}${esc(loadPhrase(ex, st.ei))}`;
  $('#p-rpe').innerHTML = `${ico('i-fire')}${w.level && ex.how ? LEVELS[w.level].name : `RPE ${ex.difficulty_rpe}`}`;
  $('#p-how').textContent = ex.how || ''; $('#p-how').hidden = !ex.how;
  const safe = safetyFor(ex.name); $('#p-careful').textContent = safe.careful; $('#p-stop').textContent = safe.stop;
  $('#p-signs').hidden = !(st.kind === 'ready' || w.level === 'hard' || w.level === 'impossible');
  $('#p-cue').textContent = ex.coaching_cue ? `“${ex.coaching_cue}”` : '';
  const load = player.loads[st.ei];
  $('#p-wstep').hidden = !load;
  if (load) $('#p-wval').textContent = fmtLoad2(load);
  const nextWork = player.steps.slice(player.i + 1).find(s => s.kind === 'work');
  const nextEl = $('#p-next');
  nextEl.replaceChildren();
  if (st.kind === 'work') {
    if (nextWork) { const nx = w.exercises[nextWork.ei]; nextEl.append('Next: ', el('b', null, nx.name), ` · set ${nextWork.set}/${nx.sets}`); }
    else nextEl.append(el('b', null, 'Final set. Finish strong.'));
  }
  $('#btn-done').hidden = !(st.kind === 'work' && st.reps);
  $('#btn-add15').hidden = st.kind !== 'rest';
  $('#btn-pause').innerHTML = ico(player.paused ? 'g-play' : 'g-pause');
  $('#btn-pause').setAttribute('aria-label', player.paused ? 'Resume' : 'Pause');
  renderVoiceBtn();
  $('#p-overall').style.width = `${(player.setsDone / Math.max(1, player.totalWork)) * 100}%`;
  renderClock();
}

function renderVoiceBtn() {
  $('#btn-voice').innerHTML = profile.voice ? `${ico('i-sound')}<span>Voice on</span>` : `${ico('i-mute')}<span>Voice off</span>`;
}

function renderClock() {
  const st = cur();
  if (!st || st.kind === 'done') return;
  const now = player.paused ? player.pausedAt : performance.now();
  const ms = Math.max(0, player.endAt - now);
  $('#p-time').textContent = fmtTime(Math.ceil(ms / 1000));
  const ex = player.w.exercises[st.ei];
  $('#p-unit').textContent = player.paused ? 'PAUSED' : st.kind === 'work' && st.reps ? `${ex.work_value} REPS · AUTO` : 'SECONDS';
  $('#ring-fg').style.strokeDashoffset = String(RING_C * (1 - ms / (st.dur * 1000)));
}

function changeLoad(dir) {
  const st = cur();
  if (!st || st.kind === 'done') return;
  const l = player.loads[st.ei];
  if (!l) return;
  l.val = Math.max(0, +(l.val + dir * loadStep()).toFixed(2));
  render();
}

/* =========================================================
   11. POST-SESSION BIOMETRIC SUMMARY
   ========================================================= */

function finishWorkout() {
  stopTimer();
  sounds.done();
  setWakeLock(false);
  const w = player.w;
  const mins = Math.max(1, Math.round((Date.now() - player.startedAt) / 60000));
  const st0 = getStats();
  w.exercises.forEach((ex, ei) => { const l = player.loads[ei]; if (l) st0.lastW[ex.name] = { val: l.val, each: l.each, unit: profile.unit }; });
  saveStats(st0);

  // Persist adjusted loads into the saved session too (progressive overload carries forward).
  if (player.sid && findSession(player.sid)) {
    const s = findSession(player.sid);
    s.w.exercises.forEach((ex, ei) => { const l = player.loads[ei]; if (l && s.w.exercises[ei]) ex.suggested_weight = fmtLoad2(l); });
    upsertSession(s.w, s.source, s.id);
  }

  raiseBaseline(w, player.log);
  const r = applyRewards(w, player.log);
  renderDumbbell();
  if (player.log.length) syncBoard();
  if (player.log.length && w.level === 'impossible') saveCheck({ t: Date.now(), level: 'impossible', name: w.session_title });   // counts for the 3-day rest even if you skip the questions
  if (player.log.length) {
    if (player.eid && getEvents().some(e => e.id === player.eid)) updateEvent(player.eid, { done: true });
    else {
      const sid = player.sid || upsertSession(w, 'custom');
      addEvent(localDate(), Math.max(0, Math.floor((nowMinutes() - mins) / 15) * 15), sid, 'log', true);
    }
  }
  if (r.sets) sayLine('done', { up: r.tierUps.length > 0 }); else say(LINES.stopped ? LINES.stopped(charOf()) : 'Session ended.');
  if (!player.log.length) {
    // nothing was logged: no summary screen, straight back to the session list
    $('#player').hidden = true; $('#reward').hidden = true; $('#player-empty').hidden = false;
    renderLibrary();
    toast('Session ended. No sets were logged, so there is no summary.');
  } else showReward(r, mins);
  renderHome();
  renderCalendar();
}

function regionRows(st, gains) {
  return REGIONS.map(r => {
    const t = tierOf(st[r]);
    const g = gains && gains[r] ? ` <span class="num" style="color:${REGION_COLOR[r]}">+${Math.round(gains[r])}</span>` : '';
    return `<div class="region" style="--rc:${REGION_COLOR[r]}">${tile(REGION_ICON[r], 'sm')}
      <div class="region-top"><b>${REGION_LABEL[r]}${g}</b><span class="num">${t.name.toUpperCase()} · ${fmtNum(st[r])}${t.next ? ` / ${fmtNum(t.next)}` : ''}</span></div>
      <div class="region-bar"><div style="width:${Math.round(t.progress * 100)}%"></div></div></div>`;
  }).join('');
}

function showReward(r, mins) {
  renderCheck(player.w);
  $('#player').hidden = true;
  $('#reward').hidden = false;
  const stage = $('.rw-stage');
  stage.classList.remove('swap');
  // the athlete celebrates, then visibly grows into the new stats; levelled-up muscles flash
  const grown = REGIONS.filter(g => tierValue(r.after[g]) - tierValue(r.before[g]) > 0.02);
  fxEmit('agon:xp-earned', { xp: r.xp, levelUp: levelInfo(r.after.xp).level > levelInfo(r.before.xp).level });
  $('#rw-av-old').innerHTML = '';
  stage.classList.add('swap');
  athlete.mount($('#rw-av-new'), { ...athleteOpts(r.before), pose: 'victory', mode: 'reward', id: 'rwn' });
  setTimeout(() => { athlete.update(athleteOpts(r.after)); athlete.pulse(grown); }, 1000);

  const xpEl = $('#rw-xp');
  const t0 = performance.now();
  const count = t => {
    const p = Math.min(1, (t - t0) / 1300);
    xpEl.textContent = Math.round(r.xp * (1 - Math.pow(1 - p, 3)));
    if (p < 1) requestAnimationFrame(count);
  };
  requestAnimationFrame(count);

  const L0 = levelInfo(r.before.xp), L1 = levelInfo(r.after.xp);
  const fill = $('#rw-fill');
  fill.style.transition = 'none';
  fill.style.width = `${(L0.into / L0.need) * 100}%`;
  $('#rw-level').textContent = `LEVEL ${L0.level}`;
  $('#rw-xpnum').textContent = `${L0.into} / ${L0.need} XP`;
  $('#rw-levelup').hidden = true;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    fill.style.transition = '';
    if (L1.level > L0.level) {
      fill.style.width = '100%';
      setTimeout(() => {
        fill.style.transition = 'none';
        fill.style.width = '0%';
        $('#rw-levelup').hidden = false;
        $('#rw-levelup').textContent = `LEVEL UP · ${L1.level}`;
        $('#rw-level').textContent = `LEVEL ${L1.level}`;
        sounds.level();
        requestAnimationFrame(() => requestAnimationFrame(() => {
          fill.style.transition = '';
          fill.style.width = `${(L1.into / L1.need) * 100}%`;
          $('#rw-xpnum').textContent = `${L1.into} / ${L1.need} XP`;
        }));
      }, 1150);
    } else {
      fill.style.width = `${(L1.into / L1.need) * 100}%`;
      $('#rw-xpnum').textContent = `${L1.into} / ${L1.need} XP`;
    }
  }));

  const vol = profile.unit === 'kg' ? r.volume : Math.round(r.volume * 2.2046);
  $('#rw-grid').innerHTML = `
    <div><b>${fmtNum(vol)} ${profile.unit}</b><span>Total volume</span></div>
    <div><b>${r.sets}</b><span>Sets completed</span></div>
    <div><b>${r.streak}d</b><span>Active streak</span></div>
    <div><b>${mins} min</b><span>Session time</span></div>`;
  $('#rw-regions').innerHTML = regionRows(r.after, r.gains);
  const notes = [];
  r.tierUps.forEach(t => notes.push(`<li>${ico(REGION_ICON[t.r])}${esc(REGION_LABEL[t.r])} advanced to ${esc(t.name)}</li>`));
  r.prs.forEach(p => notes.push(`<li>${ico('i-trophy')}New record · ${esc(p.name)} · ${esc(fmtLoad2({ val: profile.unit === 'kg' ? p.kg : p.kg * 2.2046, each: false }))}</li>`));
  if (!r.sets) notes.push(`<li>${ico('i-moon')}No sets completed, so no XP this time.</li>`);
  $('#rw-notes').innerHTML = notes.join('');
}

/* =========================================================
   12. COMMAND CENTER
   ========================================================= */

const HUD_RING_C = 2 * Math.PI * 27;

function renderHome() {
  const st = getStats();
  const L = levelInfo(st.xp);
  $('#h-date').textContent = new Date().toLocaleDateString(undefined, { weekday: 'short', day: '2-digit', month: 'short' }).toUpperCase();
  if (currentView === 'home') syncAthlete();
  const pl = (computePhysique() || {}).levels || {};
  renderMuscle(st, pl);
  const vol = profile.unit === 'kg' ? st.volume : st.volume * 2.2046;
  $('#h-volume').textContent = vol >= 10000 ? `${(vol / 1000).toFixed(1)}t` : `${fmtNum(vol)}${profile.unit}`;
  $('#h-level').textContent = L.level;
  const ring = $('#h-ring');
  ring.style.strokeDasharray = String(HUD_RING_C);
  ring.style.strokeDashoffset = String(HUD_RING_C * (1 - L.into / L.need));
  $('#h-xpfill').style.width = `${(L.into / L.need) * 100}%`;
  $('#h-xp').textContent = `${L.into} / ${L.need}`;
  renderToday();
  renderUpNext();
  renderBodyFat();
  renderDumbbell();
  renderBoard();
}

/* ---------- Tap a muscle: per-muscle strength and fitness levels ---------- */
const MUSCLES_UI = {
  chest:    { label: 'Chest',      region: 'push',  str: ['benchX', 'pushups'],          fit: ['pushups'] },
  delts:    { label: 'Shoulders',  region: 'push',  str: ['benchX', 'pushups'],          fit: ['pushups', 'plank'] },
  triceps:  { label: 'Triceps',    region: 'push',  str: ['benchX', 'pushups'],          fit: ['pushups'] },
  biceps:   { label: 'Biceps',     region: 'pull',  str: ['pullups', 'deadX'],           fit: ['pullups'] },
  forearms: { label: 'Forearms',   region: 'pull',  str: ['deadX', 'pullups'],           fit: ['pullups'] },
  traps:    { label: 'Traps',      region: 'pull',  str: ['deadX', 'pullups'],           fit: ['pullups', 'plank'] },
  lats:     { label: 'Lats',       region: 'pull',  str: ['pullups', 'deadX'],           fit: ['pullups'] },
  abs:      { label: 'Abs',        region: 'core',  str: ['plank', 'deadX'],             fit: ['plank'] },
  obliques: { label: 'Obliques',   region: 'core',  str: ['plank', 'deadX'],             fit: ['plank'] },
  glutes:   { label: 'Glutes',     region: 'lower', str: ['squatX', 'deadX', 'squats'],  fit: ['squats', 'jog'] },
  quads:    { label: 'Quads',      region: 'lower', str: ['squatX', 'squats'],           fit: ['squats', 'jog', 'sprint'] },
  hams:     { label: 'Hamstrings', region: 'lower', str: ['deadX', 'squatX'],            fit: ['sprint', 'squats'] },
  calves:   { label: 'Calves',     region: 'lower', str: ['squats', 'squatX'],           fit: ['jog', 'sprint'] },
};
const muscleSel = { g: null };
/** Strength and fitness level (1–250) for one muscle: its own tests, plus what you've trained it. */
function muscleLevels(g, st, L) {
  const M = MUSCLES_UI[g], tests = (L && L.tests) || {};
  const avg = keys => { const v = keys.map(k => tests[k] && tests[k].level).filter(x => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const tv = tierValue(st[M.region]);                 // 0–5 from training this region
  const train = Math.round(tv * 4);                   // up to +20 levels from your sessions
  const base = tv * 18 + 1;                           // with no tests yet, training sets the level
  const s = avg(M.str), f = avg(M.fit);
  const str = Math.min(MAX_LEVEL, Math.round((s ?? (L && L.strength) ?? base) + (s != null || (L && L.strength) != null ? train : 0)));
  const fit = Math.min(MAX_LEVEL, Math.round((f ?? (L && L.stamina) ?? base) + (f != null || (L && L.stamina) != null ? train : 0)));
  return { str: Math.max(1, str), fit: Math.max(1, fit), tier: tierOf(st[M.region]), measured: s != null || f != null };
}
function selectMuscle(g) {
  muscleSel.g = MUSCLES_UI[g] ? (muscleSel.g === g ? null : g) : null;
  athlete.select(muscleSel.g);
  renderMuscle(getStats(), (computePhysique() || {}).levels || {});
  renderBodyFat();
}
function renderMuscle(st, pl) {
  const g = muscleSel.g, hi = (HI_COLORS[(profile.look || {}).hi] || HI_COLORS.ember).c;
  const tag = $('#musc-tag');
  tag.style.setProperty('--mc', g ? hi : 'var(--muted)');
  tag.classList.toggle('on', !!g);
  $('#musc-name').textContent = g ? MUSCLES_UI[g].label : 'Tap a muscle';
  $('#musc-clear').hidden = !g;
  $('#musc-chips').innerHTML = Object.entries(MUSCLES_UI).map(([k, m]) => `<button class="musc-chip${k === g ? ' on' : ''}" data-musc="${k}" style="--mc:${hi}" aria-pressed="${k === g}">${m.label}</button>`).join('');
  const lvl = v => (v != null ? `Lv ${v}` : '—');
  const det = $('#musc-detail');
  if (!g) {
    $('#h-tier').textContent = lvl(pl.strength);
    $('#h-si').textContent = lvl(pl.overall);
    det.hidden = true;
    return;
  }
  const m = muscleLevels(g, st, pl.tests ? pl : null);
  $('#h-tier').textContent = lvl(m.str);
  $('#h-si').textContent = lvl(m.fit);
  const T = m.tier;
  det.hidden = false;
  det.style.setProperty('--mc', hi);
  det.innerHTML = `
    <div class="md-bars">
      <div class="ph-bar"><span>Strength</span><i style="--v:${(m.str / MAX_LEVEL * 100).toFixed(1)}%"></i><em>Lv ${m.str}</em></div>
      <div class="ph-bar"><span>Fitness</span><i style="--v:${(m.fit / MAX_LEVEL * 100).toFixed(1)}%"></i><em>Lv ${m.fit}</em></div>
    </div>
    <p class="hint" style="margin:8px 0 0">${esc(levelBand(m.str))} strength · ${esc(levelBand(m.fit))} fitness${m.measured ? '' : ' · add fitness tests in Profile for exact levels'}</p>
    <div class="md-tier"><span class="label">Training tier</span><b>${esc(T.name)}</b><div class="region-bar"><div style="width:${Math.round(T.progress * 100)}%;background:var(--mc)"></div></div></div>`;
}

/* ---------- Body fat percentage ---------- */
const BF_BANDS = { male: [[2, 'Essential'], [6, 'Athletic'], [14, 'Fit'], [18, 'Average'], [25, 'Above average']], female: [[10, 'Essential'], [14, 'Athletic'], [21, 'Fit'], [25, 'Average'], [32, 'Above average']] };
/**
 * Where body fat sits: how each area's fat compares with your whole-body average.
 * Based on typical subcutaneous fat patterns (skinfold and DEXA regional studies): men store most
 * around the waist, women around the hips, glutes, thighs and upper-arm backs.
 */
const BF_REGION = {
  male:   { chest: 1.1, delts: 0.72, triceps: 0.85, biceps: 0.6, forearms: 0.45, traps: 0.7, lats: 0.95, abs: 1.4, obliques: 1.45, glutes: 1.05, quads: 0.75, hams: 0.85, calves: 0.55 },
  female: { chest: 1.05, delts: 0.8, triceps: 1.2, biceps: 0.85, forearms: 0.55, traps: 0.7, lats: 0.95, abs: 1.15, obliques: 1.2, glutes: 1.35, quads: 1.15, hams: 1.25, calves: 0.75 },
};
/** Local body fat for one muscle area (null = whole body). */
function localBodyFat(bf, g, sex) {
  if (!bf || !g) return bf;
  const f = (BF_REGION[sex] || BF_REGION.male)[g];
  if (!f) return bf;
  return { ...bf, v: Math.round(clamp(bf.v * f, 2, 65) * 10) / 10, local: g, factor: f };
}
/** US Navy tape method (Hodgdon & Beckett), circumferences in cm. Null without measurements. */
function navyBodyFat(B) {
  if (!B || !B.heightCm || !B.waistCm || !B.neckCm) return null;
  const lg = Math.log10, h = B.heightCm;
  let v;
  if (B.sex === 'female') {
    if (!B.hipCm || B.waistCm + B.hipCm - B.neckCm <= 0) return null;
    v = 495 / (1.29579 - 0.35004 * lg(B.waistCm + B.hipCm - B.neckCm) + 0.221 * lg(h)) - 450;
  } else {
    if (B.waistCm - B.neckCm <= 0) return null;
    v = 495 / (1.0324 - 0.19077 * lg(B.waistCm - B.neckCm) + 0.15456 * lg(h)) - 450;
  }
  return Number.isFinite(v) ? clamp(v, 3, 60) : null;
}
/** Always calculated by the app: tape measurements when you have them, otherwise body size, age and strength. */
function bodyFat() {
  const B = profile.body || {};
  const navy = navyBodyFat(B);
  if (navy != null) return { v: Math.round(navy * 10) / 10, method: 'navy' };
  const p = computePhysique();
  return p ? { v: Math.round(p.fat * 10) / 10, method: 'estimate' } : null;
}
const toCmIn = v => (profile.unit === 'kg' ? v : v * 2.54);
const fromCm = v => (v == null ? '' : profile.unit === 'kg' ? +v.toFixed(1) : +(v / 2.54).toFixed(1));
function renderBodyFat() {
  const B = profile.body || {}, sex = B.sex === 'female' ? 'female' : 'male';
  const whole = bodyFat(), g = muscleSel.g, bf = localBodyFat(whole, g, sex);
  const name = g && MUSCLES_UI[g] ? MUSCLES_UI[g].label : '';
  $('#bf-lbl').textContent = g ? `${name} fat` : 'Body fat';
  $('#bf-ring').classList.toggle('local', !!g);
  const ring = $('#bf-ringfg');
  ring.style.strokeDasharray = String(HUD_RING_C);
  const u = profile.unit === 'kg' ? 'cm' : 'in';
  $('#bf-waist-l').textContent = `Waist, at navel (${u})`;
  $('#bf-neck-l').textContent = `Neck (${u})`;
  $('#bf-hip-l').textContent = `Hips, widest point (${u})`;
  $('#bf-hip-wrap').hidden = sex !== 'female';
  if (!bf) {
    $('#bf-val').textContent = '—'; $('#bf-src').textContent = 'needs profile';
    ring.style.strokeDashoffset = String(HUD_RING_C);
    $('#bf-note').textContent = 'Add your sex, age, height and weight in Profile and Agōn calculates your body fat.';
    return;
  }
  const band = BF_BANDS[sex].filter(b => whole.v >= b[0]).pop() || BF_BANDS[sex][0];
  $('#bf-val').textContent = `${bf.v.toFixed(1)}%`;
  $('#bf-src').textContent = g ? (bf.factor >= 1.1 ? 'stores more' : bf.factor <= 0.8 ? 'leaner area' : 'about average') : bf.method === 'navy' ? 'tape method' : 'estimated';
  if (g) {
    $('#bf-ring').setAttribute('aria-label', `${name} area body fat about ${bf.v.toFixed(1)}% (whole body ${whole.v.toFixed(1)}%). Tap for details.`);
    ring.style.strokeDashoffset = String(HUD_RING_C * (1 - Math.min(1, bf.v / 50)));
    $('#bf-note').textContent = `${name}: about ${bf.v.toFixed(1)}% fat, versus ${whole.v.toFixed(1)}% for your whole body. ${sex === 'female' ? 'Women' : 'Men'} typically carry ${bf.factor >= 1.1 ? 'more' : bf.factor <= 0.8 ? 'less' : 'about average'} fat here. Spot reduction doesn't work: this drops as your overall body fat drops.`;
    return;
  }
  $('#bf-ring').setAttribute('aria-label', `Body fat ${bf.v.toFixed(1)}%, ${band[1]}. Tap for details.`);
  ring.style.strokeDashoffset = String(HUD_RING_C * (1 - Math.min(1, bf.v / 50)));
  $('#bf-note').textContent = bf.method === 'navy'
    ? `${band[1]} range. Calculated from your waist, neck${sex === 'female' ? ', hips' : ''} and height (US Navy method, usually within 3–4%).`
    : `${band[1]} range. Calculated from your height, weight, age, sex and strength level. Add tape measurements for a more exact number.`;
}
function bindBodyFat() {
  $('#bf-ring').addEventListener('click', () => {
    const f = $('#bf-form'); f.hidden = !f.hidden;
    if (!f.hidden) { const B = profile.body || {}; $('#bf-waist').value = fromCm(B.waistCm); $('#bf-neck').value = fromCm(B.neckCm); $('#bf-hip').value = fromCm(B.hipCm); renderBodyFat(); f.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
  });
  $('#bf-form').addEventListener('submit', e => {
    e.preventDefault();
    const num = id => { const v = parseFloat($(id).value); return v > 0 ? toCmIn(v) : null; };
    const waist = num('#bf-waist'), neck = num('#bf-neck'), hip = num('#bf-hip'), female = (profile.body || {}).sex === 'female';
    if (!waist || !neck || (female && !hip)) { toast(`Enter your waist, neck${female ? ' and hips' : ''}`); return; }
    if (waist < 40 || waist > 200 || neck < 20 || neck > 70 || (hip && (hip < 50 || hip > 220))) { toast('Those measurements look off. Check the units.'); return; }
    if (waist <= neck) { toast('Your waist should be bigger than your neck. Check the measurements.'); return; }
    profile.body = { ...profile.body, waistCm: Math.round(waist * 10) / 10, neckCm: Math.round(neck * 10) / 10, hipCm: hip ? Math.round(hip * 10) / 10 : undefined }; saveProfile();
    $('#bf-form').hidden = true; renderBodyFat(); syncAthlete(); toast(`Body fat calculated: ${bodyFat().v.toFixed(1)}%`);
  });
  $('#bf-auto').addEventListener('click', () => {
    const b = { ...profile.body }; delete b.waistCm; delete b.neckCm; delete b.hipCm; profile.body = b; saveProfile();
    $('#bf-waist').value = $('#bf-neck').value = $('#bf-hip').value = '';
    renderBodyFat(); syncAthlete();
  });
}

/* ---------- Streak dumbbell: plates load with each session, one drops for each missed day ---------- */
const PLATES_MAX = 3;
/** Plates on the bar today: what you loaded, minus one for every full day without a session. */
function livePlates(st) {
  if (!st.lastDate || !st.plates) return 0;
  const missed = Math.max(0, daysBetween(st.lastDate, localDate()) - 1);
  return Math.max(0, Math.min(PLATES_MAX, st.plates - missed));
}
function dumbbellSVG(n, big = false) {
  const hi = (HI_COLORS[(profile.look || {}).hi] || HI_COLORS.ember).c;
  const H = [26, 21, 16], W = 5.2, gap = 1.2, cx = 50;
  let plates = '';
  for (const side of [-1, 1]) {
    let x = 22; // distance from centre to the inner collar
    for (let i = 0; i < PLATES_MAX; i++) {
      const h = H[i], on = i < n, px = side < 0 ? cx - x - W : cx + x;
      plates += `<rect class="db-plate${on ? ' on' : ''}" x="${px.toFixed(1)}" y="${(20 - h / 2).toFixed(1)}" width="${W}" height="${h}" rx="1.6" style="--d:${i * 70}ms"/>`;
      x += W + gap;
    }
  }
  return `<svg viewBox="0 0 100 40" class="db-art${big ? ' big' : ''}" style="--hi:${hi}" aria-hidden="true">
    <defs><linearGradient id="dbg${big ? 'b' : 's'}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f4f6fb"/><stop offset=".5" stop-color="#aea095"/><stop offset="1" stop-color="#69605a"/></linearGradient></defs>
    <rect x="8" y="18" width="84" height="4" rx="2" fill="url(#dbg${big ? 'b' : 's'})"/>
    <rect x="30" y="16.4" width="40" height="7.2" rx="2.4" class="db-grip"/>
    <rect x="${cx - 22 - 1.6}" y="14" width="1.6" height="12" rx=".8" fill="#d7c6b9"/><rect x="${cx + 22}" y="14" width="1.6" height="12" rx=".8" fill="#d7c6b9"/>
    ${plates}
  </svg>`;
}
let lastPlates = null;
function renderDumbbell() {
  const st = getStats(), n = livePlates(st), streak = liveStreak(st);
  const box = $('#db-svg');
  box.innerHTML = dumbbellSVG(n);
  if (lastPlates != null && n > lastPlates) box.querySelectorAll('.db-plate.on')[n - 1]?.classList.add('pop');
  lastPlates = n;
  $('#db-streak').textContent = streak;
  $('#db-sessions').textContent = fmtNum(st.workouts);
  $('#db-btn').setAttribute('aria-label', `Training days: ${n} of ${PLATES_MAX} plates, ${streak}-day streak, ${st.workouts} sessions. Open calendar`);
  $('#db-btn').classList.toggle('full', n === PLATES_MAX);
}
function bindDumbbell() {
  $('#db-btn').addEventListener('click', () => { streakView.anchor = localDate(); showView('streak'); });
  $('#sk-prev').addEventListener('click', () => { streakView.anchor = addDays(streakView.anchor, -7); renderStreakView(); });
  $('#sk-next').addEventListener('click', () => { streakView.anchor = addDays(streakView.anchor, 7); renderStreakView(); });
  $('#sk-hist').addEventListener('click', e => { const r = e.target.closest('[data-wk]'); if (r) { streakView.anchor = r.dataset.wk; renderStreakView(); $('#sk-week').scrollIntoView({ behavior: 'smooth', block: 'center' }); } });
}

/* ---------- Training days: a weekly calendar of trained vs skipped days ---------- */
const streakView = { anchor: localDate() };
/** Every day you finished a session on: logged days plus completed calendar sessions. */
function trainedDays() {
  const st = getStats(), set = new Set(st.days || []);
  getEvents().forEach(e => { if (e.done) set.add(e.date); });
  if (st.lastDate) set.add(st.lastDate);
  return set;
}
/** 'trained' | 'skipped' | 'today' | 'future' | 'before' (before you started tracking). */
function dayState(d, set, start, today) {
  if (set.has(d)) return 'trained';
  if (d > today) return 'future';
  if (d === today) return 'today';
  if (!start || d < start) return 'before';
  return 'skipped';
}
function renderStreakView() {
  const st = getStats(), set = trainedDays(), today = localDate();
  const start = [...set].sort()[0] || null;
  const mon = mondayOf(streakView.anchor), thisMon = mondayOf(today);
  const n = livePlates(st), streak = liveStreak(st);
  $('#sk-db').innerHTML = dumbbellSVG(n, true);
  $('#sk-streak').textContent = streak;
  $('#sk-sessions').textContent = fmtNum(st.workouts);
  $('#sk-best').textContent = Math.max(st.best || 0, streak);
  $('#sk-plates').textContent = n === PLATES_MAX ? 'Fully loaded. Train every day to keep all three plates on.'
    : `${n} of ${PLATES_MAX} plates. Each session adds one; each skipped day takes one off.`;
  const weeks = Math.round(daysBetween(mon, thisMon) / 7);
  $('#sk-label').textContent = weeks === 0 ? 'This week' : weeks === 1 ? 'Last week' : weeks > 0 ? `${weeks} weeks ago` : weeks === -1 ? 'Next week' : `In ${-weeks} weeks`;
  const fmt = d => parseDate(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  $('#sk-range').textContent = `${fmt(mon)} – ${fmt(addDays(mon, 6))}`;
  $('#sk-next').disabled = mon >= thisMon;
  const days = Array.from({ length: 7 }, (_, i) => addDays(mon, i));
  let t = 0, k = 0;
  $('#sk-week').innerHTML = days.map((d, i) => {
    const s = dayState(d, set, start, today);
    if (s === 'trained') t++; if (s === 'skipped') k++;
    const mark = s === 'trained' ? '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M5.5 12.5l4.2 4.2 8.8-9.4" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>' : s === 'skipped' ? '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>' : '';
    const label = { trained: 'Trained', skipped: 'Skipped', today: 'Today', future: '', before: '' }[s];
    return `<div class="sk-day ${s}${d === today ? ' is-today' : ''}" aria-label="${DAYS_SHORT[i]} ${fmt(d)}: ${label || 'no data'}">
      <span class="sk-dn">${DAYS_SHORT[i][0]}</span><span class="sk-dot">${mark || `<em>${parseDate(d).getDate()}</em>`}</span><small>${label}</small></div>`;
  }).join('');
  $('#sk-sum').innerHTML = `<span><b class="num">${t}</b> trained</span><span><b class="num">${k}</b> skipped</span>`;
  // past weeks: one row each, newest first
  const rows = [];
  let tt = 0, kk = 0;
  for (let w = 0; w < 12; w++) {
    const m = addDays(thisMon, -7 * w);
    if (start && addDays(m, 6) < start && w > 0) break;
    const cells = Array.from({ length: 7 }, (_, i) => dayState(addDays(m, i), set, start, today));
    const tr = cells.filter(c => c === 'trained').length, sk = cells.filter(c => c === 'skipped').length;
    tt += tr; kk += sk;
    rows.push(`<button class="sk-row${m === mon ? ' sel' : ''}" data-wk="${m}"><span class="sk-rl">${w === 0 ? 'This week' : fmt(m)}</span>
      <span class="sk-cells">${cells.map(c => `<i class="${c}"></i>`).join('')}</span><span class="sk-rn num">${tr}/${tr + sk || '–'}</span></button>`);
    if (!start) break;
  }
  $('#sk-hist').innerHTML = rows.join('') || '<p class="hint" style="margin:0">Finish a session to start tracking.</p>';
  $('#sk-rate').textContent = tt + kk ? `${Math.round((tt / (tt + kk)) * 100)}% of days trained` : '';
}

/* ---------- Leaderboard: works offline from the last download, syncs when online ---------- */
const BOARD_URL = 'https://agon-board.willverwey.workers.dev';
const board = { by: 'xp', busy: false };
function boardKey() {
  let k = store.get('agon_board_key', null);
  if (!k) { const a = new Uint8Array(18); crypto.getRandomValues(a); k = [...a].map(b => b.toString(16).padStart(2, '0')).join(''); store.set('agon_board_key', k); }
  return k;
}
const boardOn = () => profile.board !== false;
function myScore() {
  const st = getStats(), L = (computePhysique() || {}).levels || {};
  return { name: (account.get().username || 'Athlete').slice(0, 20), xp: st.xp, level: levelInfo(st.xp).level, strength: L.strength ?? null, fitness: L.overall ?? null, streak: liveStreak(st), sessions: st.workouts };
}
const boardVal = (r, by) => (by === 'xp' ? `Lv ${r.level} · ${fmtNum(r.xp)} XP` : r[by] != null ? `Lv ${r[by]}` : '—');
async function pushScore() {
  if (!boardOn() || !navigator.onLine) return;
  const mine = myScore();
  if (!mine.xp && !mine.sessions) return;   // an empty profile is not an athlete yet: keep it off the board
  try {
    const r = await fetch(`${BOARD_URL}/score`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: boardKey(), ...myScore() }) });
    const j = await r.json();
    if (j.id) store.set('agon_board_id', j.id);
  } catch { /* offline or blocked: try again later */ }
}
async function pullBoard(by = board.by) {
  if (!navigator.onLine || board.busy) return;
  board.busy = true;
  try {
    const id = boardOn() ? store.get('agon_board_id', '') : '';
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 8000);   // never hang on "Loading…"
    const r = await fetch(`${BOARD_URL}/board?by=${by}&id=${encodeURIComponent(id)}`, { signal: ctl.signal });
    clearTimeout(t);
    const j = await r.json();
    if (j.top) store.set(`agon_board_${by}`, { ...j, at: Date.now() });
    board.failed = false;
  } catch { board.failed = true; /* keep the cached board */ }
  board.busy = false;
  renderBoard();
}
async function syncBoard() { await pushScore(); await pullBoard(); }
function renderBoard() {
  const by = board.by, cache = store.get(`agon_board_${by}`, null), me = myScore(), myId = store.get('agon_board_id', '');
  $$('[data-lb]').forEach(b => b.classList.toggle('active', b.dataset.lb === by));
  $('#lb-on').checked = boardOn();
  const ago = cache ? Math.round((Date.now() - cache.at) / 60000) : null;
  $('#lb-status').textContent = !navigator.onLine ? (cache ? 'Offline · saved board' : 'Offline') : board.failed && ago == null ? "Can't reach the board" : board.failed ? 'Saved board · retrying later' : ago == null ? 'Loading…' : ago < 1 ? 'Live' : `Updated ${ago < 60 ? `${ago} min` : `${Math.round(ago / 60)} h`} ago`;
  // hide empty profiles (no XP, no sessions): they are blank installs, not athletes
  const real = r => r.id === myId || (r.xp || 0) > 0 || (r.sessions || 0) > 0;
  const allTop = cache ? cache.top || [] : [], rows = allTop.filter(real), hidden = allTop.length - rows.length;
  const meAt = rows.findIndex(r => r.id === myId);
  let rank = boardOn() && cache && cache.me ? cache.me.rank : null;
  if (rank && meAt >= 0) rank = meAt + 1; else if (rank) rank = Math.max(1, rank - hidden);
  const total = cache ? Math.max(rows.length, (cache.total || 0) - hidden) : null;
  $('#lb-me').innerHTML = `<div class="lb-rank"><span class="label">Your placement</span><b class="num">${rank ? `#${fmtNum(rank)}` : '—'}</b><small>${rank && total ? `of ${fmtNum(total)} athletes · top ${Math.max(1, Math.ceil(rank / total * 100))}%` : boardOn() ? (navigator.onLine ? 'Finish a session or pull to refresh' : 'Connect to see your rank') : 'Hidden from the board'}</small></div>
    <div class="lb-mine"><span class="label">${by === 'xp' ? 'Your XP' : by === 'strength' ? 'Your strength' : 'Your fitness'}</span><b class="num">${boardVal(me, by)}</b></div>`;
  $('#lb-list').innerHTML = rows.length ? rows.map((r, i) => `<li class="${r.id === myId && boardOn() ? 'me' : ''}${i < 3 ? ` podium p${i + 1}` : ''}">
      <span class="lb-pos num">${i + 1}</span><span class="lb-name">${esc(r.name)}${r.id === myId && boardOn() ? ' <small>you</small>' : ''}</span>
      <span class="lb-val num">${esc(boardVal(r, by))}</span></li>`).join('')
    : `<li class="lb-empty">${board.failed ? 'The leaderboard is unreachable right now. Your scores are safe and will sync later.' : navigator.onLine ? 'No one here yet. Finish a session to claim the top spot.' : 'The board downloads when you are online, then stays here offline.'}</li>`;
}
function bindBoard() {
  $$('[data-lb]').forEach(b => b.addEventListener('click', () => { board.by = b.dataset.lb; renderBoard(); pullBoard(); }));
  $('#lb-on').addEventListener('change', async e => {
    profile.board = e.target.checked; saveProfile();
    if (!e.target.checked && navigator.onLine) { try { await fetch(`${BOARD_URL}/score?key=${encodeURIComponent(boardKey())}`, { method: 'DELETE' }); } catch { /* ignore */ } }
    await syncBoard();
  });
  window.addEventListener('online', () => syncBoard());
  setTimeout(syncBoard, 4000);
}

function renderTodayTasks() {
  const i = weekdayIdx(localDate()), tasks = dayItems(i).filter(x => x.task), done = tasksDone(localDate());
  if (!tasks.length) return '';
  return `<ul class="today-tasks">${tasks.map(({ slot, task }) => { const key = taskKey(i, slot), on = done.has(key);
    return `<li><button class="tt-check${on ? ' on' : ''}" data-task-key="${esc(key)}" aria-pressed="${on}" aria-label="${on ? 'Done' : 'Mark done'}: ${esc(task.name)}">${on ? '✓' : ''}</button>
      <span class="t"><b>${esc(task.name)}</b><small class="num">${fmtHM(slot.start)} · ${task.mins} min${task.desc ? ` · ${esc(task.desc)}` : ''}</small></span></li>`; }).join('')}</ul>`;
}
function renderToday() {
  const evs = eventsOn(localDate());
  const next = evs.find(e => !e.done && findSession(e.sid));
  const box = $('#today-body');
  if (next) {
    const s = findSession(next.sid);
    box.innerHTML = `
      <div class="today-line" style="--c:${catColor(s.w)}"><span class="bar"></span>
        <span class="t"><span class="label">Today · ${fmtHM(next.start)}</span><b>${esc(s.w.session_title)}</b><small>${esc(CATS[sessionCategory(s.w)].label)} · ${esc(sessionSub(s.w))}</small></span></div>
      <button class="btn btn-go btn-block btn-xl" id="today-start">${ico('g-play')}<span>Launch Today's Session</span></button>`;
    $('#today-start').onclick = () => startWorkout(s.w, s.id, next.id);
  } else if (evs.some(e => e.done)) {
    box.innerHTML = `
      <div class="today-line"><span class="bar"></span><span class="t"><span class="label">Today</span><b>Session complete</b><small>Recovery in progress. Streak secured.</small></span></div>`;
  } else {
    box.innerHTML = `
      <div class="today-line" style="--c:var(--rest)"><span class="bar"></span><span class="t"><span class="label">Today</span><b>No session scheduled</b><small>Rest day, or start one from Session.</small></span></div>`;
  }
  box.insertAdjacentHTML('beforeend', renderTodayTasks());
  box.onclick = e => { const b = e.target.closest('[data-task-key]'); if (b) { toggleTaskDone(localDate(), b.dataset.taskKey); renderToday(); } };
}

function renderUpNext() {
  if (!$('#upnext-list')) return;
  const today = localDate(), now = nowMinutes();
  const list = getEvents()
    .filter(e => !e.done && findSession(e.sid) && (e.date > today || (e.date === today && e.start >= now - 60)))
    .sort((a, b) => (a.date + fmtHM(a.start)).localeCompare(b.date + fmtHM(b.start)))
    .slice(0, 5);
  $('#upnext-list').innerHTML = list.length ? list.map(e => {
    const s = findSession(e.sid);
    return `<button class="next-row" data-eid="${esc(e.id)}" style="--c:${catColor(s.w)}"><span class="bar"></span>
      <span class="t"><b>${esc(s.w.session_title)}</b><small class="num">${esc(dayLabel(e.date))} · ${fmtHM(e.start)} · ${estimateMinutes(s.w)} min</small></span>
      ${ico('g-chev', 'ic chev')}</button>`;
  }).join('') : '<p class="hint" style="margin:0">Nothing planned. Pick a weekly routine in Session.</p>';
}

/* =========================================================
   13. SCHEDULE (Google Calendar-style Day / Week)
   ========================================================= */

const cal = { mode: 'week', anchor: localDate(), sel: localDate(), scrolled: true, day: 0 };
/** Weeks are shown Sunday first; data stays indexed Mon = 0 … Sun = 6. */
const WEEK_ORDER = [6, 0, 1, 2, 3, 4, 5];
const DAYS_LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** The week being edited in the Routine tab: a saved routine opened with Edit (from Session), else the one in use. */
const editingSaved = () => cal.editId && cal.editId !== getRoutine().activeId && getRoutines().some(r => r.id === cal.editId);
const editDays = () => (editingSaved() ? getRoutines().find(r => r.id === cal.editId).days : getRoutine().days);
const editRoutine = () => (editingSaved() ? { ...getRoutine(), on: true, days: editDays() } : getRoutine());
/** Open a saved routine's week for editing: pick sessions from Session and add everyday tasks, day by day. */
function editSavedRoutine(id) {
  cal.editId = getRoutine().activeId === id ? null : id;
  closeDayInstant(); showView('calendar');
}
/** Routine tab: one general week (Mon–Sun, no dates) of the routine that repeats every week. */
function renderCalendar() {
  const R = editRoutine(), edited = editingSaved() && getRoutines().find(r => r.id === cal.editId), active = edited || getRoutines().find(r => r.id === getRoutine().activeId);
  $('#cal-title').textContent = active ? active.name : 'My week';
  $('#rw-editbar').hidden = !edited;
  $('#rw-sub').textContent = edited ? 'Editing a saved routine' : 'Weekly routine · repeats every week';
  const todayIdx = weekdayIdx(localDate());
  let mins = 0, n = 0, dw = 0, tasks = 0;
  const short = t => esc(String(t).split(/ [·:|–-] /)[0]);
  $('#rw-days').innerHTML = WEEK_ORDER.map(i => { const d = DAYS_SHORT[i];
    const items = dayItems(i, R), list = items.filter(x => x.s);
    const m = list.reduce((a, x) => a + x.mins, 0);
    mins += m; n += list.length; tasks += items.length - list.length; if (list.length) dw++;
    void short; const exAbbr = t => esc(t.replace(/\bDumbbells?\b/gi, 'DB').replace(/\bBarbell\b/gi, 'BB').replace(/\bKettlebells?\b/gi, 'KB').replace(/\bBent-Over\b/gi, 'Bent').replace(/\bShoulder\b/gi, 'Shldr'));
    const exCap = list.length > 1 ? 3 : 7;
    return `<div class="cw-wrap"><button class="cw-cell${i === todayIdx ? ' today' : ''}" data-rday="${i}">
      <span class="sr-only">${DAYS_LONG[i]}: ${items.length ? items.map(x => esc(x.title)).join(', ') : 'rest day'}. </span>
      <span class="cw-dow">${i === todayIdx ? 'Today' : '&nbsp;'}</span><span class="cw-num">${d}</span>
      <span class="cw-counts">${items.length ? `${list.length ? `<span class="cw-count"><b class="num">${list.length}</b>${list.length === 1 ? 'session' : 'sessions'}</span>` : ''}${items.length - list.length ? `<span class="cw-count task"><b class="num">${items.length - list.length}</b>${items.length - list.length === 1 ? 'task' : 'tasks'}</span>` : ''}${m ? `<span class="cw-more num">${m} min</span>` : ''}` : '<span class="cw-rest">Rest</span>'}</span>
      <span class="cw-load" style="--load:${Math.min(1, m / 120).toFixed(2)}"></span></button>
      <button class="cw-save" type="button" data-saveday="${i}" aria-label="Save, copy or reuse ${DAYS_LONG[i]}'s routine"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h12v18l-6-4-6 4z" fill="${items.length ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg></button></div>`;
  }).join('');
  $('#rw-stats').innerHTML = `<span><b>${n}</b>workouts</span>${tasks ? `<span><b>${tasks}</b>tasks</span>` : ''}<span><b>${7 - dw}</b>rest days</span><span><b>${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, '0')}m</b>per week</span>`;
  if (cal.zoom) renderRoutineDay();
}

/** Save one weekday's workouts (empty = rest). Keeps the saved routine in Session in sync. */
function setDaySlots(i, slots) {
  if (editingSaved()) {
    saveRoutines(getRoutines().map(r => (r.id === cal.editId ? { ...r, days: r.days.map((d, k) => (k === i ? slotsOf(slots) : d)), ts: Date.now() } : r)));
    return;
  }
  const R = getRoutine(), days = R.days.map(d => d.map(x => ({ ...x })));
  days[i] = slotsOf(slots);
  let activeId = R.activeId;
  if (!activeId || !getRoutines().some(r => r.id === activeId)) {
    activeId = uid();
    saveRoutines([{ id: activeId, name: 'My weekly routine', days, ts: Date.now() }, ...getRoutines()]);
  }
  saveRoutine({ ...R, on: true, activeId, days });
}
/* ---- Saved days: keep one day's routine (sessions + tasks with their times) and drop it onto any weekday ---- */
const getSavedDays = () => store.get('agon_saved_days', []);
const putSavedDays = list => store.set('agon_saved_days', list.slice(0, 40));
function dayPlanSummary(slots) {
  const items = slots.map(x => (x.task ? x.task.name : (findSession(x.sid) || { w: { session_title: 'Session' } }).w.session_title));
  return `${slots.length} item${slots.length === 1 ? '' : 's'}${slots.length ? ` · from ${fmtHM(slots[0].start)}` : ''} · ${esc(items.slice(0, 3).join(', '))}${items.length > 3 ? '…' : ''}`;
}
function openSaveDay(i) {
  let el = $('#day-tpl');
  if (!el) {
    el = document.createElement('div');
    el.className = 'sheet palette'; el.id = 'day-tpl'; el.inert = true;
    el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-labelledby', 'day-tpl-title');
    document.body.appendChild(el);
    el.addEventListener('click', e => {
      if (e.target.closest('[data-close]')) return closeSheets();
      const b = e.target.closest('[data-tpl]'); if (!b) return;
      const day = +el.dataset.day, act = b.dataset.tpl, id = b.dataset.id;
      if (act === 'save') {
        const slots = editDays()[day];
        if (!slots.length) return toast(`${DAYS_LONG[day]} is empty: add something first`);
        const name = ($('#tpl-name').value.trim() || `${DAYS_LONG[day]} routine`).slice(0, 40);
        putSavedDays([{ id: uid(), name, slots: slots.map(x => ({ ...x })), ts: Date.now() }, ...getSavedDays()]);
        toast(`Saved “${name}”`); renderSaveDay(day);
      } else if (act === 'use') {
        const t = getSavedDays().find(x => x.id === id); if (!t) return;
        const keep = t.slots.filter(x => !x.sid || findSession(x.sid));   // skip sessions you've since deleted
        setDaySlots(day, keep.map(x => ({ ...x })));
        closeSheets(); routineChanged(`${t.name} is now on ${DAYS_LONG[day]}`);
      } else if (act === 'copy') {
        const from = +id, src = editDays()[from].filter(x => !x.sid || findSession(x.sid));
        setDaySlots(day, src.map(x => ({ ...x, task: x.task ? { ...x.task } : undefined })).map(x => (x.task ? x : { sid: x.sid, start: x.start })));
        closeSheets(); routineChanged(`${DAYS_LONG[from]}'s routine copied onto ${DAYS_LONG[day]}`);
      } else if (act === 'del') {
        putSavedDays(getSavedDays().filter(x => x.id !== id)); renderSaveDay(day);
      }
    });
  }
  renderSaveDay(i);
  openSheet('#day-tpl');
}
function renderSaveDay(i) {
  const el = $('#day-tpl'); el.dataset.day = i;
  const slots = editDays()[i], saved = getSavedDays();
  el.innerHTML = `<div class="grabber"></div>
    <div class="sheet-head"><div><span class="label">Saved days</span><h2 id="day-tpl-title">${DAYS_LONG[i]}</h2></div>
      <button class="icon-btn" data-close aria-label="Close"><svg class="ic"><use href="#g-close"/></svg></button></div>
    ${slots.length ? `<div class="tpl-save">
        <p class="hint" style="margin:0 0 8px">Save ${DAYS_LONG[i]}'s routine (${dayPlanSummary(slots)}) to reuse on any day.</p>
        <div class="row-2"><input class="input" id="tpl-name" maxlength="40" placeholder="${DAYS_LONG[i]} routine" aria-label="Name"><button class="btn btn-go" type="button" data-tpl="save">Save</button></div>
      </div>` : `<p class="hint" style="margin:0 0 10px">${DAYS_LONG[i]} is empty. Pick a saved day below to fill it.</p>`}
    ${(() => { const others = WEEK_ORDER.filter(k => k !== i && editDays()[k].length);
      return others.length ? `<h3 class="tpl-h">Copy another day onto ${DAYS_LONG[i]}</h3>
      <div class="tpl-days">${others.map(k => `<button class="chip" type="button" data-tpl="copy" data-id="${k}" aria-label="Copy ${DAYS_LONG[k]}'s routine onto ${DAYS_LONG[i]}"><b>${DAYS_SHORT[k]}</b> ${editDays()[k].length}</button>`).join('')}</div>` : ''; })()}
    <h3 class="tpl-h">Use a saved day on ${DAYS_LONG[i]}</h3>
    ${saved.length ? `<ul class="tpl-list">${saved.map(t => `<li><div class="tpl-info"><b>${esc(t.name)}</b><span>${dayPlanSummary(t.slots)}</span></div>
        <button class="btn btn-secondary" type="button" data-tpl="use" data-id="${t.id}">Use</button>
        <button class="icon-btn" type="button" data-tpl="del" data-id="${t.id}" aria-label="Delete ${esc(t.name)}"><svg class="ic"><use href="#g-close"/></svg></button></li>`).join('')}</ul>`
      : '<p class="hint">No saved days yet. Save a day you like and it shows up here.</p>'}
    ${slots.length ? `<p class="hint" style="margin-top:8px">Copying a day or using a saved day replaces what's on ${DAYS_LONG[i]} now.</p>` : ''}`;
}

/** A free start time for one more workout on a day: after the last one, or 18:00 on an empty day. */
function nextFreeStart(slots) {
  if (!slots.length) return 18 * 60;
  const last = slots[slots.length - 1], s = last.sid && findSession(last.sid);
  return Math.min(22 * 60, Math.ceil((last.start + (last.task ? last.task.mins : s ? estimateMinutes(s.w) : 60) + 30) / 15) * 15);
}
/** Move workout k of day a to day b (same time), used by drag and drop. */
function moveSlot(a, k, b) {
  const from = editDays()[a].map(x => ({ ...x })), slot = from.splice(k, 1)[0];
  if (!slot) return;
  setDaySlots(a, from);
  setDaySlots(b, [...editDays()[b], slot]);
}

/** The box the week sits in; an open day fills exactly this box. */
function dayBoxRect() {
  const view = $('#view-calendar'), box = $('#view-calendar .cw.card');
  const vR = view.getBoundingClientRect(), bR = box.getBoundingClientRect();
  return { left: bR.left - vR.left, top: bR.top - vR.top, width: bR.width, height: bR.height };
}
/** An open day fills the screen between the header and the tab bar. */
function dayScreenRect() {
  const top = $('.topbar').getBoundingClientRect().bottom, nav = $('.tabbar');
  const bottom = nav ? (nav.parentElement || nav).getBoundingClientRect().top - 8 : window.innerHeight;
  return { left: 0, top, width: document.documentElement.clientWidth, height: Math.max(200, bottom - top) };
}
function placeDayPanel() {
  const r = dayScreenRect();
  Object.assign($('#rw-zoom').style, { position: 'fixed', left: '0px', top: `${r.top}px`, width: '100vw', height: `${r.height}px` });
}
/** Open a day inside the week's box (no animation). */
function openRoutineDay(i) {
  if (currentView !== 'calendar') showView('calendar');
  cal.day = i; cal.zoom = true; cal.animTL = true;
  renderRoutineDay();
  const panel = $('#rw-zoom');
  panel.hidden = false; panel.classList.remove('anim'); panel.classList.add('open');
  $('#view-calendar').classList.add('day-open');
  placeDayPanel();
  panel.scrollTop = 0; scrollToBlock();
}
function closeDayInstant() {
  cal.zoom = false;
  const panel = $('#rw-zoom');
  panel.getAnimations({ subtree: true }).forEach(a => a.cancel());
  panel.hidden = true; panel.classList.remove('open', 'anim'); panel.removeAttribute('style');
  $('#view-calendar').classList.remove('day-open');
  $$('#rw-days .cw-cell').forEach(el => { el.style.visibility = ''; el.getAnimations().forEach(a => a.cancel()); });
}
function renderRoutineDay() {
  const i = cal.day, R = editRoutine(), items = dayItems(i, R), list = items.filter(x => x.s), done = tasksDone(localDate()), isToday = weekdayIdx(localDate()) === i;
  $('#rd-title').textContent = DAYS_LONG[i];
  $('#rd-sub').textContent = 'Every week · tap a time to add';
  let wn = 0;
  $('#rd-current').innerHTML = items.length ? items.map(({ slot, k, s, task }) => task ? `
    <div class="card rd-cur rd-task" style="--c:${TASK_COLOR}">
      <span class="label">Task · every ${DAYS_LONG[i]}</span>
      <h2>${esc(task.name)}</h2>
      ${task.desc ? `<p class="hint" style="margin:2px 0 10px">${esc(task.desc)}</p>` : ''}
      <div class="two">
        <label class="field rd-time"><span>Time</span><input type="time" data-rd-time="${k}" step="900" value="${fmtHM(slot.start)}"></label>
        <label class="field"><span>Minutes</span><input type="number" inputmode="numeric" min="5" max="600" step="5" data-rd-mins="${k}" value="${task.mins}"></label>
      </div>
      <div class="btn-row">
        <button class="btn btn-secondary" data-rd-remove="${k}">Remove</button>
        ${isToday ? `<button class="btn ${done.has(taskKey(i, slot)) ? 'btn-secondary' : 'btn-go'}" data-rd-done="${k}">${done.has(taskKey(i, slot)) ? '✓ Done today' : 'Mark done today'}</button>` : ''}
      </div>
    </div>` : `
    <div class="card rd-cur" style="--c:${catColor(s.w)}">
      <span class="label">${list.length > 1 ? `Workout ${++wn} of ${list.length}` : `${DAYS_LONG[i]}'s workout`}</span>
      <h2>${esc(s.w.session_title)}</h2>
      <p class="hint num" style="margin:2px 0 12px">${esc(CATS[sessionCategory(s.w)].label)} · ${estimateMinutes(s.w)} min · ${s.w.exercises.length} exercises</p>
      <ul class="rd-ex">${s.w.exercises.slice(0, 6).map(ex => `<li><span>${esc(ex.name)}</span><small class="num">${ex.sets} × ${ex.work_type === 'timed' ? ex.work_value + ' s' : ex.work_value}</small></li>`).join('')}${s.w.exercises.length > 6 ? `<li class="more">+${s.w.exercises.length - 6} more</li>` : ''}</ul>
      <label class="field rd-time"><span>Time</span><input type="time" data-rd-time="${k}" step="900" value="${fmtHM(slot.start)}"></label>
      <div class="btn-row">
        <button class="btn btn-secondary" data-rd-remove="${k}">Remove</button>
        <button class="btn btn-go" data-rd-start="${k}">${ico('g-play')}<span>Start now</span></button>
      </div>
    </div>`).join('') : `<div class="card rd-cur rest"><span class="label">Every ${DAYS_LONG[i]}</span><h2>Nothing planned</h2><p class="hint" style="margin:4px 0 0">Tap a time above to add a workout from Session or an everyday task. It repeats every ${DAYS_LONG[i]}.</p></div>`;
  renderDayTimeline(i, items);
  const lib = getSessions(), have = new Set(list.map(x => x.s.id));
  $('#rd-list').innerHTML = lib.length ? lib.map(x => `<button class="rd-opt${have.has(x.id) ? ' on' : ''}" data-rpick="${x.id}" style="--c:${catColor(x.w)}"><span class="bar"></span>
      <span class="t"><b>${esc(x.w.session_title)}</b><small class="num">${estimateMinutes(x.w)} min · ${x.w.exercises.length} exercises · ${esc(CATS[sessionCategory(x.w)].label)}</small></span>
      <span class="rd-add">${have.has(x.id) ? 'Added' : 'Add'}</span></button>`).join('')
    : '<p class="hint" style="margin:0">No saved sessions yet. Make one in the Session tab, then add it here.</p>';
}

/** Hour-by-hour view of one routine day, laid out like a calendar app: nothing is ever drawn on top of anything else.
    TL.row = px per hour. It grows on days with short, back-to-back things so each keeps a readable line of its own. */
const TL = { from: 5, to: 23, row: 60 }, TL_MIN = 22, tlY = min => (min / 60 - TL.from) * TL.row;
/** Full width by default; only things that share the same time sit side by side, and only for that stretch. */
function tlLayout(list) {
  const items = list.map(x => ({ ...x, a: x.slot.start, b: Math.min(1440, x.slot.start + Math.max(1, x.mins)) })).sort((p, q) => p.a - q.a || q.b - p.b);
  let row = 60;
  items.forEach((x, i) => { const n = items[i + 1]; if (n && n.a >= x.b) row = Math.max(row, TL_MIN * 60 / (n.a - x.a)); });
  TL.row = Math.min(132, Math.ceil(row));
  TL.from = Math.min(5, ...items.map(x => Math.floor(x.a / 60)));
  let group = [], bottom = -1;
  const close = () => {
    const n = Math.max(0, ...group.map(x => x.lane + 1));
    group.forEach(x => {                                                        // widen into any free columns on the right
      let span = 1; while (x.lane + span < n && !group.some(o => o.lane === x.lane + span && o.y < x.y2 && x.y < o.y2)) span++;
      x.lanes = n; x.span = span;
    });
    group = [];
  };
  items.forEach(x => {
    x.y = tlY(x.a); x.y2 = Math.max(tlY(x.b), x.y + TL_MIN);
    if (x.y >= bottom - .5) { close(); bottom = -1; }
    let lane = 0; while (group.some(o => o.lane === lane && o.y2 > x.y + .5)) lane++;
    x.lane = lane; group.push(x); bottom = Math.max(bottom, x.y2);
  });
  close();
  return items;
}
function renderDayTimeline(i, list) {
  const tl = $('#rd-tl'), panel = $('#rw-zoom'), was = { ...TL }, first = cal.animTL || tl.dataset.day !== String(i);
  const items = tlLayout(list), offset = first ? 0 : panel.scrollTop - tl.offsetTop;
  let html = '';
  for (let h = TL.from; h <= TL.to; h++) {
    const label = `${String(h).padStart(2, '0')}:00`;
    html += `<button class="rd-hr" data-hr="${h}" style="--i:${h - TL.from}" aria-label="${label}, add something here">
      <span class="rd-hl num">${label}</span><span class="rd-line"></span></button>`;
  }
  html += items.map(({ slot, k, task, title, color, lane, lanes, span, y, y2, mins }) => {
    const h = y2 - y - 2, size = h < 40 ? ' short' : h >= 58 ? ' tall' : '', when = `${fmtHM(slot.start)} – ${fmtHM((slot.start + mins) % 1440)}`;
    return `<div class="rd-block${task ? ' task' : ''}${size}" data-blk="${k}" role="button" tabindex="0" style="--c:${color};top:${y + 1}px;height:${h}px;--lane:${lane};--lanes:${lanes};--span:${span}" aria-label="${esc(title)}, ${when}. Tap to edit, hold to move.">
      <b>${esc(title)}</b><small class="num rd-when">${size === ' short' ? fmtHM(slot.start) : when}</small>
    </div>`;
  }).join('');
  if (weekdayIdx(localDate()) === i) html += '<div class="rd-now" id="rd-now" aria-hidden="true"></div>';
  tl.dataset.day = i;
  tl.style.setProperty('--row', `${TL.row}px`);
  tl.style.height = `${(TL.to - TL.from + 1) * TL.row}px`;
  tl.innerHTML = html;
  placeNow();
  // if the hours changed size, stay at the same time of day
  if (!first && offset > 0 && (was.row !== TL.row || was.from !== TL.from)) panel.scrollTop = tl.offsetTop + (offset / was.row + was.from - TL.from) * TL.row;
  // the rows fade in only when the day first opens; moving or adding a workout updates in place (no replay, no flicker)
  if (cal.animTL) { cal.animTL = false; tl.classList.remove('in'); void tl.offsetWidth; tl.classList.add('in'); }
  else tl.classList.remove('in');
}
/** The line that shows what time it is now (today only). */
function placeNow() {
  const n = $('#rd-now'); if (!n) return;
  const d = new Date(), m = d.getHours() * 60 + d.getMinutes();
  n.hidden = m < TL.from * 60; n.style.top = `${tlY(m)}px`;
}
setInterval(() => { if (cal.zoom && !document.hidden) placeNow(); }, 30000);

/** Timeline blocks: tap to edit; press and hold, then move, to drag a minute at a time. */
function bindTimelineDrag() {
  const tl = $('#rd-tl');
  let drag = null, hold = 0;
  tl.addEventListener('pointerdown', e => {
    const blk = e.target.closest('.rd-block'); if (!blk || e.button > 0) return;
    const k = +blk.dataset.blk, slot = editDays()[cal.day][k]; if (!slot) return;
    drag = { blk, k, y0: e.clientY, x0: e.clientX, top0: parseFloat(blk.style.top), start0: slot.start, start: slot.start, moved: false, held: false, gone: false, id: e.pointerId };
    blk.setPointerCapture(e.pointerId);
    clearTimeout(hold);
    hold = setTimeout(() => { if (drag && !drag.gone) { drag.held = true; drag.blk.classList.add('dragging'); if (navigator.vibrate) try { navigator.vibrate(12); } catch { /* fine */ } } }, 350);
  });
  tl.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    const dy = e.clientY - drag.y0;
    if (!drag.held) { if (Math.hypot(dy, e.clientX - drag.x0) > 8) { drag.gone = true; clearTimeout(hold); } return; }
    if (!drag.moved && Math.abs(dy) < 2) return;
    drag.moved = true;
    const mins = Math.round(drag.start0 + (dy / TL.row) * 60);
    drag.start = clamp(mins, TL.from * 60, TL.to * 60 + 45);
    drag.blk.style.top = `${tlY(drag.start) + 1}px`;
    const sl = editDays()[cal.day][drag.k], s = sl.sid && findSession(sl.sid), len = sl.task ? sl.task.mins : s ? estimateMinutes(s.w) : 0;
    drag.blk.querySelector('.rd-when').textContent = drag.blk.classList.contains('short') ? fmtHM(drag.start) : `${fmtHM(drag.start)} – ${fmtHM((drag.start + len) % 1440)}`;
    // keep the dragged block in view inside the scrolling box
    const p = $('#rw-zoom'), r = drag.blk.getBoundingClientRect(), pr = p.getBoundingClientRect();
    if (r.top < pr.top + 30) p.scrollTop -= 8; else if (r.bottom > pr.bottom - 30) p.scrollTop += 8;
  });
  const end = e => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag; drag = null; clearTimeout(hold);
    d.blk.classList.remove('dragging');
    if (!d.held && !d.gone && e.type === 'pointerup') { openSlotEdit(d.k); return; }      // a tap: edit it
    if (!d.moved || d.start === d.start0) { if (d.moved) renderRoutineDay(); return; }
    const slots = editDays()[cal.day].map(x => ({ ...x }));
    slots[d.k].start = d.start;
    setDaySlots(cal.day, slots); routineChanged(`Moved to ${fmtHM(d.start)}`);
  };
  tl.addEventListener('pointerup', end);
  tl.addEventListener('pointercancel', end);
  // a swipe that starts on a block scrolls the day; once a block is held, the page stays still so it can be moved
  tl.addEventListener('touchmove', e => { if (drag && drag.held) e.preventDefault(); }, { passive: false });
  tl.addEventListener('contextmenu', e => { if (e.target.closest('.rd-block')) e.preventDefault(); });
  tl.addEventListener('keydown', e => { const b = e.target.closest('.rd-block'); if (b && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openSlotEdit(+b.dataset.blk); } });
}

/** Drag a workout chip from one day to another in the week. Hold briefly on touch screens. */
function bindWeekDrag() {
  const grid = $('#rw-days');
  let drag = null, hold = 0;
  const cellAt = (x, y) => { const el = document.elementFromPoint(x, y); return el && el.closest('#rw-days .cw-cell'); };
  const begin = () => {
    if (!drag) return;
    drag.on = true;
    const r = drag.chip.getBoundingClientRect();
    const ghost = drag.chip.cloneNode(true);
    ghost.classList.add('cw-ghost');
    Object.assign(ghost.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px` });
    document.body.appendChild(ghost);
    drag.ghost = ghost; drag.dx = drag.x0 - r.left; drag.dy = drag.y0 - r.top;
    drag.chip.classList.add('lifting');
    grid.classList.add('dragging');
    if (navigator.vibrate) try { navigator.vibrate(12); } catch { /* not supported */ }
  };
  grid.addEventListener('pointerdown', e => {
    const chip = e.target.closest('[data-drag-day]'); if (!chip || cal.zoom || e.button > 0) return;
    drag = { chip, a: +chip.dataset.dragDay, k: +chip.dataset.dragK, x0: e.clientX, y0: e.clientY, id: e.pointerId, on: false };
    chip.setPointerCapture(e.pointerId);
    clearTimeout(hold);
    if (e.pointerType === 'touch') hold = setTimeout(begin, 220);
  });
  grid.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    const moved = Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0);
    if (!drag.on) {
      if (e.pointerType === 'touch') { if (moved > 10) { clearTimeout(hold); drag = null; } return; }
      if (moved < 6) return;
      begin();
    }
    drag.ghost.style.left = `${e.clientX - drag.dx}px`; drag.ghost.style.top = `${e.clientY - drag.dy}px`;
    const over = cellAt(e.clientX, e.clientY);
    $$('#rw-days .cw-cell').forEach(c => c.classList.toggle('drop', c === over && +c.dataset.rday !== drag.a));
  });
  const end = e => {
    clearTimeout(hold);
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag; drag = null;
    if (!d.on) return;                         // a plain tap: let the click open the day
    grid.classList.remove('dragging');
    d.ghost.remove(); d.chip.classList.remove('lifting');
    $$('#rw-days .cw-cell').forEach(c => c.classList.remove('drop'));
    const over = e.type === 'pointerup' && cellAt(e.clientX, e.clientY);
    grid.dataset.justDragged = '1'; setTimeout(() => delete grid.dataset.justDragged, 60);
    if (!over) return;
    const b = +over.dataset.rday;
    if (b === d.a) return;
    moveSlot(d.a, d.k, b);
    routineChanged(`Moved to ${DAYS_LONG[b]}s`);
  };
  grid.addEventListener('pointerup', end);
  grid.addEventListener('pointercancel', end);
}

const ZOOM_EASE = 'cubic-bezier(.22,.8,.2,1)', ZOOM_MS = 620;
const reduceMotion = () => !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
const scrollToBlock = () => {
  const tops = $$('#rd-tl .rd-block').map(b => parseFloat(b.style.top)), p = $('#rw-zoom'); if (!tops.length || !cal.zoom) return;
  const y = $('#rd-tl').getBoundingClientRect().top - p.getBoundingClientRect().top + p.scrollTop + Math.min(...tops);
  if (y > p.clientHeight * .6) p.scrollTo({ top: y - 110, behavior: reduceMotion() ? 'auto' : 'smooth' });      // already in view: stay put
};

/** Transform that magnifies the week so the tapped day exactly fills the box (camera zoom). */
function zoomTransform(btn) {
  const grid = $('#rw-days');
  grid.style.transform = 'none';
  const gR = grid.getBoundingClientRect(), cR = btn.getBoundingClientRect(), bR = dayScreenRect();
  grid.style.transform = '';
  const k = bR.width / cR.width;
  // the day grows to the full width, zooming into its middle (the middle of the day lands on the middle of the screen)
  const tx = (bR.left + bR.width / 2) - gR.left - (cR.left + cR.width / 2 - gR.left) * k;
  const ty = (bR.top + bR.height / 2) - gR.top - (cR.top + cR.height / 2 - gR.top) * k;
  return `translate(${tx}px, ${ty}px) scale(${k})`;
}

/** Enter the day: the camera zooms into the middle of the tapped day's box until the box is the whole screen;
    the day page has the same colour, so you end up inside that very box, where the hour-by-hour chart appears. */
function zoomIntoDay(btn, i) {
  if (reduceMotion() || !btn.animate) { openRoutineDay(i); return; }
  const view = $('#view-calendar'), panel = $('#rw-zoom'), grid = $('#rw-days');
  cal.day = i; cal.zoom = true; cal.animTL = false;                          // the chart grows with the zoom: no extra slide-in
  renderRoutineDay();
  view.classList.add('zooming');
  // where the box starts, and the camera move that makes it fill the screen
  grid.style.transform = 'none';
  const gR = grid.getBoundingClientRect(), cR = btn.getBoundingClientRect(), bR = dayScreenRect();
  grid.style.transform = '';
  const k = bR.width / cR.width, scx = bR.left + bR.width / 2, scy = bR.top + bR.height / 2;
  const tx = scx - gR.left - (cR.left + cR.width / 2 - gR.left) * k, ty = scy - gR.top - (cR.top + cR.height / 2 - gR.top) * k;
  panel.hidden = false; panel.classList.remove('anim'); panel.classList.add('open'); panel.scrollTop = 0;
  placeDayPanel();
  const D = 420, ease = 'linear', N = 30;
  grid.style.transformOrigin = '0 0';
  const cam = grid.animate([{ transform: 'none', filter: 'blur(0)' }, { filter: 'blur(1.5px)', offset: 0.55 }, { transform: `translate(${tx}px, ${ty}px) scale(${k})`, filter: 'blur(0)' }],
    { duration: D, easing: ease, fill: 'forwards' });
  const others = $$('#rw-days .cw-cell').filter(c => c !== btn).map(c => c.animate([{ opacity: 1 }, { opacity: 0 }], { duration: D * 0.55, easing: 'ease-in', fill: 'forwards' }));
  const inner = [...btn.children].map(c => c.animate([{ opacity: 1 }, { opacity: 0 }], { duration: D * 0.35, easing: 'ease-in', fill: 'forwards' }));
  // the chart rides in the very middle of the box: a speck at first, growing faster than the box until it fills it
  const bx = cR.left + cR.width / 2 - gR.left, by = cR.top + cR.height / 2 - gR.top, frames = [];
  for (let n = 0; n <= N; n++) {
    const p = n / N, z = 1 + (k - 1) * p;                                   // the camera's zoom at this point
    const x = gR.left + tx * p + bx * z, y = gR.top + ty * p + by * z;        // the box's middle on screen
    // the chart is already 70% of the box's size when it appears, and fills the box by the end
    const sc = Math.max(0.001, ((cR.width * z) / bR.width) * (0.7 + 0.3 * p));
    frames.push({ transform: `translate(${x - scx}px, ${y - scy}px) scale(${sc})`, opacity: Math.min(1, p / 0.12), offset: p });
  }
  $('#rwz-body').style.transformOrigin = `50% ${bR.height / 2}px`;                // grow around the middle of the screen
  const body = $('#rwz-body').animate(frames, { duration: D, easing: ease, fill: 'forwards' });
  const show = panel.animate([{ backgroundColor: 'transparent' }, { backgroundColor: 'transparent', offset: 0.97 }, { backgroundColor: getComputedStyle(btn).backgroundColor }], { duration: D, fill: 'forwards' });
  body.onfinish = () => {
    view.classList.remove('zooming');
    view.classList.add('day-open');
    [cam, show, body, ...others, ...inner].forEach(a => a.cancel());
    $('#rwz-body').style.transformOrigin = '';
    panel.scrollTop = 0; scrollToBlock();
  };
}

/** Zoom back out: the camera pulls back from the day to show the whole week again. */
function zoomOutOfDay() {
  if (!cal.zoom) return;
  const view = $('#view-calendar'), panel = $('#rw-zoom'), grid = $('#rw-days');
  const btn = $(`#rw-days [data-rday="${cal.day}"]`);
  if (reduceMotion() || !btn || !btn.animate) { closeDayInstant(); return; }
  view.classList.remove('day-open');
  view.classList.add('zooming');
  // flying back out: the chart shrinks into the distance and the week comes back through the day's letters
  const zt = zoomTransform(btn), D = 320, ease = 'linear';
  grid.style.transformOrigin = '0 0';
  const fade = panel.animate([{ opacity: 1 }, { opacity: 0, offset: 0.12 }, { opacity: 0 }], { duration: D, fill: 'forwards' });
  const cam = grid.animate([{ transform: zt }, { transform: 'none' }], { duration: D, easing: ease, fill: 'forwards' });
  const others = $$('#rw-days .cw-cell').filter(c => c !== btn).map(c => c.animate([{ opacity: 0 }, { opacity: 1 }], { duration: D, easing: 'ease-out' }));
  others.push(...[...btn.children].map(c => c.animate([{ opacity: 0 }, { opacity: 0, offset: 0.5 }, { opacity: 1 }], { duration: D })));
  cam.onfinish = () => { view.classList.remove('zooming'); [cam, fade, ...others].forEach(a => a.cancel()); closeDayInstant(); };
}

function scrollCalendarToNow() { /* the weekly routine has no clock grid */ }

function bindCalendar() {
  $('#rw-days').addEventListener('click', e => { const sv = e.target.closest('[data-saveday]'); if (sv) { e.stopPropagation(); e.preventDefault(); openSaveDay(+sv.dataset.saveday); return; } if ($('#rw-days').dataset.justDragged) return; const b = e.target.closest('[data-rday]'); if (b && !cal.zoom) zoomIntoDay(b, +b.dataset.rday); });
  bindTimelineDrag();
  bindWeekDrag();
  $('#rd-back').addEventListener('click', zoomOutOfDay);
  window.addEventListener('resize', () => { if (cal.zoom && $('#rw-zoom').classList.contains('open')) placeDayPanel(); });
  $('#rd-tl').addEventListener('click', e => {
    const b = e.target.closest('[data-hr]'); if (!b) return;
    // tap a time: choose a workout from Session or add an everyday task, right there
    const r = b.getBoundingClientRect(), frac = clamp((e.clientY - r.top) / r.height, 0, 0.99);
    openSlotSheet(+b.dataset.hr * 60 + Math.min(59, Math.floor(frac * 60)));
  });
  $('#slot-sheet').addEventListener('click', e => { const t = e.target.closest('[data-slottab]'); if (t) setSlotTab(t.dataset.slottab); });
  $('#rw-switch').addEventListener('click', () => { lib.tab = 'routines'; showView('player'); });
  $('#rw-edit-done').addEventListener('click', () => { closeDayInstant(); lib.tab = 'routines'; showView('player'); renderLibrary(); toast('Routine saved'); });
  $('#rw-edit-use').addEventListener('click', () => { const id = cal.editId; cal.editId = null; closeDayInstant(); useRoutine(id); });
  $('#rd-list').addEventListener('click', e => {
    const b = e.target.closest('[data-rpick]'); if (!b) return;
    const i = cal.day, slots = editDays()[i];
    if (cal.editK != null) {                                                    // editing: swap this workout for another
      const k = cal.editK, cur = slots[k]; if (!cur) return;
      if (cur.sid === b.dataset.rpick) { closeSheets(); return; }
      if (dayHas(slots, b.dataset.rpick)) { toast('That one is already on this day.'); return; }
      setDaySlots(i, slots.map((x, j) => (j === k ? { sid: b.dataset.rpick, start: x.start } : x)));
      closeSheets(); slotMode(false); routineChanged('Workout swapped'); return;
    }
    if (dayHas(slots, b.dataset.rpick)) { toast('Already on this day. Remove it above to take it off.'); return; }
    const start = cal.addAt != null ? cal.addAt : nextFreeStart(slots);
    cal.addAt = null;
    setDaySlots(i, [...slots, { sid: b.dataset.rpick, start }]);
    closeSheets();
    routineChanged(`Added to ${DAYS_LONG[i]}s at ${fmtHM(start)}`);
  });
  $('#rd-current').addEventListener('change', e => {
    const k = e.target.dataset.rdTime; if (k == null) return;
    const i = cal.day, slots = editDays()[i].map(x => ({ ...x }));
    if (slots[k]) { slots[k].start = parseHM(e.target.value); setDaySlots(i, slots); routineChanged(); }
  });
  $('#rd-current').addEventListener('change', e => {
    const k = e.target.dataset.rdMins; if (k == null) return;
    const i = cal.day, slots = editDays()[i].map(x => ({ ...x, task: x.task && { ...x.task } }));
    if (slots[k] && slots[k].task) { slots[k].task.mins = clamp(Math.round(+e.target.value || 30), 5, 600); setDaySlots(i, slots); routineChanged(); }
  });
  $('#rd-current').addEventListener('click', e => {
    const i = cal.day, slots = editDays()[i];
    const rm = e.target.closest('[data-rd-remove]'), go = e.target.closest('[data-rd-start]');
    const dn = e.target.closest('[data-rd-done]');
    if (dn) { const sl = slots[+dn.dataset.rdDone]; if (sl && sl.task) { toggleTaskDone(localDate(), taskKey(i, sl)); renderRoutineDay(); renderToday(); } return; }
    if (rm) { const gone = slots[+rm.dataset.rdRemove], left = slots.filter((_, k) => k !== +rm.dataset.rdRemove); setDaySlots(i, left); routineChanged(gone && gone.task ? 'Task removed' : left.length ? 'Workout removed' : `${DAYS_LONG[i]} is now a rest day`); }
    if (go) { const sl = slots[+go.dataset.rdStart], s = sl && findSession(sl.sid); if (s) startWorkout(s.w, s.id); }
  });
  // everyday tasks: just a name, a description, a time and how long it takes
  // the task is only added with the on-screen button; Enter just moves to the next field
  $('#rd-task-form').addEventListener('submit', e => e.preventDefault());
  $('#rd-task-form').addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const f = [...$('#rd-task-form').querySelectorAll('input')], at = f.indexOf(e.target);
    if (at >= 0 && at < f.length - 1) f[at + 1].focus(); else { e.target.blur(); $('#rd-task-add').scrollIntoView({ block: 'center', behavior: 'smooth' }); }
  });
  $('#rd-task-cancel').addEventListener('click', () => { $('#rd-task-form').reset(); closeSheets(); });
  $('#slot-wtime').addEventListener('change', e => {
    const i = cal.day, k = cal.editK; if (k == null || !e.target.value) return;
    setDaySlots(i, editDays()[i].map((x, j) => (j === k ? { ...x, start: parseHM(e.target.value) } : x)));
    $('#slot-sub').textContent = `Every ${DAYS_LONG[i]} · ${e.target.value}`;
    routineChanged(`Moved to ${e.target.value}`);
  });
  const removeEdited = () => {
    const i = cal.day, k = cal.editK; if (k == null) return;
    const gone = editDays()[i][k];
    setDaySlots(i, editDays()[i].filter((_, j) => j !== k));
    closeSheets(); slotMode(false); routineChanged(gone && gone.task ? 'Task removed' : 'Workout removed');
  };
  $('#slot-wremove').addEventListener('click', removeEdited);
  $('#rd-task-del').addEventListener('click', removeEdited);
  $('#rd-task-add').addEventListener('click', () => {
    const name = $('#rd-task-name').value.trim();
    if (!name) { $('#rd-task-name').focus(); return; }
    const i = cal.day, slots = editDays()[i];
    const task = cleanTask({ name, desc: $('#rd-task-desc').value.trim(), mins: $('#rd-task-mins').value });
    if (cal.editK != null) {                                                    // editing an existing task
      const k = cal.editK, start = parseHM($('#rd-task-time').value);
      setDaySlots(i, slots.map((x, j) => (j === k ? { task, start } : x)));
      $('#rd-task-form').reset(); closeSheets(); slotMode(false);
      routineChanged(`"${task.name}" updated`); return;
    }
    const start = parseHM($('#rd-task-time').value) || nextFreeStart(slots);
    setDaySlots(i, [...slots, { task, start }]);
    $('#rd-task-form').reset(); closeSheets(); cal.addAt = null;
    routineChanged(`"${task.name}" added to ${DAYS_LONG[i]}s at ${fmtHM(start)}`);
  });
}
let routineDayPending = null;
/** The "add at this time" sheet: pick a saved workout, or write an everyday task. */
function setSlotTab(tab) {
  $$('#slot-sheet [data-slottab]').forEach(b => b.classList.toggle('active', b.dataset.slottab === tab));
  $('#slot-pane-workout').hidden = tab !== 'workout';
  $('#slot-pane-task').hidden = tab !== 'task';
  if (tab === 'task') setTimeout(() => $('#rd-task-name').focus(), 250);
}
/** Edit what's already on the day: its time, the task's details, or swap the workout. */
function openSlotEdit(k) {
  const sl = editDays()[cal.day][k]; if (!sl) return;
  const s = sl.sid && findSession(sl.sid);
  cal.editK = k; cal.addAt = null;
  slotMode(true);
  $('#slot-title').textContent = sl.task ? `Edit "${sl.task.name}"` : `Edit ${s ? s.w.session_title : 'workout'}`;
  $('#slot-sub').textContent = `Every ${DAYS_LONG[cal.day]} · ${fmtHM(sl.start)}`;
  renderRoutineDay();
  if (sl.task) {
    $('#rd-task-name').value = sl.task.name; $('#rd-task-desc').value = sl.task.desc || '';
    $('#rd-task-time').value = fmtHM(sl.start); $('#rd-task-mins').value = sl.task.mins;
    setSlotTab('task');
  } else { $('#slot-wtime').value = fmtHM(sl.start); setSlotTab('workout'); }
  openSheet('#slot-sheet');
}
/** Switch the slot sheet between adding something new and editing what's there. */
function slotMode(edit) {
  $('#slot-sheet .seg').hidden = edit;
  $('#slot-wedit').hidden = !edit;
  $('#rd-task-del').hidden = !edit;
  $('#rd-task-add').textContent = edit ? 'Save changes' : 'Add task';
  if (!edit) cal.editK = null;
}
function openSlotSheet(start) {
  slotMode(false);
  cal.addAt = clamp(start, 0, 23 * 60 + 45);
  $('#slot-title').textContent = `Add at ${fmtHM(cal.addAt)}`;
  $('#slot-sub').textContent = `Every ${DAYS_LONG[cal.day]}`;
  $('#rd-task-form').reset();
  $('#rd-task-time').value = fmtHM(cal.addAt);
  renderRoutineDay();
  setSlotTab(getSessions().length ? 'workout' : 'task');
  openSheet('#slot-sheet');
}

function routineChanged(msg) {
  const R = getRoutine();
  if (R.activeId) saveRoutines(getRoutines().map(r => (r.id === R.activeId ? { ...r, days: normDays(R.days), ts: Date.now() } : r)));
  applyRoutine(); renderCalendar(); renderHome(); renderLibrary();
  if (msg) toast(msg);
}

/* =========================================================
   14. SESSION DRAWER
   ========================================================= */

const sheet = { sid: null, eid: null };

function drawerSub(w, ev) {
  return (ev ? `${dayLabel(ev.date)} · ${fmtHM(ev.start)}–${fmtHM(ev.start + estimateMinutes(w))} · ` : 'Unscheduled · ')
    + `${CATS[sessionCategory(w)].label} · ${sessionSub(w)}${ev && ev.done ? ' · Done' : ''}`;
}

function openSessionSheet({ sid, eid }) {
  const ev = eid ? getEvents().find(e => e.id === eid) : null;
  const s = findSession(sid || (ev && ev.sid));
  if (!s) return;
  sheet.sid = s.id;
  sheet.eid = ev ? ev.id : null;
  const w = s.w;
  $('#ss-title').innerHTML = `<span class="ss-dot" style="--c:${catColor(w)}"></span>${esc(w.session_title)}`;
  $('#ss-sub').textContent = drawerSub(w, ev);
  $('#ss-level').hidden = !w.level;
  if (w.level) $('#ss-level').innerHTML = `<b style="color:${LEVELS[w.level].color}">${LEVELS[w.level].name}</b> ${esc(w.levelWhy || LEVELS[w.level].desc)}${w.sore ? `<small>Sore muscles tomorrow: ${w.sore.word} (about ${w.sore.p}%, an estimate)</small>` : ''}`;
  $('#ss-list').innerHTML = w.exercises.map((ex, i) => {
    const work = ex.work_type === 'timed' ? `${ex.work_value}s` : `${ex.work_value} reps`;
    return `<li>${tile(exIcon(ex), 'sm')}<div>
      <div class="ex-name">${esc(ex.name)}</div>
      <div class="ex-meta">${ex.sets} × ${esc(work)} · ${w.level && ex.how ? LEVELS[w.level].name : `RPE ${ex.difficulty_rpe}`}</div>
      ${ex.how ? `<div class="ex-how">${esc(ex.how)}</div>` : ''}${ex.coaching_cue ? `<div class="ex-cue">${esc(ex.coaching_cue)}</div>` : ''}
      <div class="dr-edit">
        <input type="text" value="${esc(ex.suggested_weight)}" data-dw="${i}" aria-label="Load for ${esc(ex.name)}" maxlength="40">
        <div class="dr-rest" aria-label="Rest">
          <button data-dr="${i}" data-d="-15" aria-label="Less rest">${ico('g-minus')}</button>
          <span data-rv="${i}">${ex.rest_sec}s rest</span>
          <button data-dr="${i}" data-d="15" aria-label="More rest">${ico('g-plus')}</button>
        </div>
      </div>
    </div></li>`;
  }).join('');
  $('#ss-actions').innerHTML = `
    <button class="btn btn-secondary" data-ss="edit">${ico('i-pencil')}<span>Edit</span></button>
    <button class="btn btn-secondary" data-ss="resched">${ico('i-calendar')}<span>${ev ? 'Reschedule' : 'Schedule'}</span></button>
    ${ev ? `<button class="btn btn-danger" data-ss="remove">${ico('g-trash')}<span>Remove</span></button>` : ''}`;
  const rm = $('[data-ss="remove"]');
  if (rm) armConfirm(rm, 'Tap again', () => { removeEvent(sheet.eid); closeSheets(); renderAll(); toast('Removed from schedule'); });
  setBtn($('#ss-start'), 'g-play', ev && ev.done ? 'Run it again' : 'Launch session');
  $('#ss-resched').hidden = true;
  $('#ss-date').value = ev ? ev.date : (pendingSlot ? pendingSlot.date : localDate());
  $('#ss-time').value = fmtHM(ev ? ev.start : (pendingSlot ? pendingSlot.start : nextQuarter()));
  openSheet('#session-sheet');
}

/** Save an inline drawer edit to the session (applies everywhere it's scheduled). */
function drawerSave(mutator) {
  const s = findSession(sheet.sid);
  if (!s) return;
  mutator(s.w);
  upsertSession(s.w, s.source, s.id);
  const ev = sheet.eid ? getEvents().find(e => e.id === sheet.eid) : null;
  $('#ss-sub').textContent = drawerSub(s.w, ev);
  renderCalendar();
  renderUpNext();
}

function bindSessionSheet() {
  $('#ss-list').addEventListener('change', e => {
    const inp = e.target.closest('[data-dw]');
    if (!inp) return;
    const i = +inp.dataset.dw;
    drawerSave(w => { w.exercises[i].suggested_weight = inp.value.trim().slice(0, 40) || 'Bodyweight'; });
    toast('Load updated');
  });
  $('#ss-list').addEventListener('click', e => {
    const b = e.target.closest('[data-dr]');
    if (!b) return;
    const i = +b.dataset.dr;
    drawerSave(w => {
      w.exercises[i].rest_sec = clamp(w.exercises[i].rest_sec + +b.dataset.d, 0, 600);
      $(`[data-rv="${i}"]`).textContent = `${w.exercises[i].rest_sec}s rest`;
    });
  });
  $('#ss-actions').addEventListener('click', e => {
    const b = e.target.closest('[data-ss]');
    if (!b) return;
    if (b.dataset.ss === 'edit') { const s = findSession(sheet.sid); closeSheets(); openEditor(s, { eid: sheet.eid, back: currentView }); }
    else if (b.dataset.ss === 'resched') $('#ss-resched').hidden = !$('#ss-resched').hidden;
  });
  $('#ss-save').addEventListener('click', () => {
    const date = $('#ss-date').value || localDate();
    const start = parseHM($('#ss-time').value);
    if (sheet.eid) { updateEvent(sheet.eid, { date, start }); toast(`Moved to ${dayLabel(date)} · ${fmtHM(start)}`); }
    else { sheet.eid = addEvent(date, start, sheet.sid, 'manual').id; toast(`Scheduled ${dayLabel(date)} · ${fmtHM(start)}`); }
    cal.anchor = date;
    closeSheets();
    renderAll();
  });
  $('#ss-start').addEventListener('click', () => { const s = findSession(sheet.sid); if (s) startWorkout(s.w, s.id, sheet.eid); });
}

/* =========================================================
   15. COMMAND PALETTE WORKFLOWS + EDITOR
   ========================================================= */

let pendingSlot = null; // { date, start } when creating from a schedule slot

function openSheet(sel) {
  closeSheets(false);
  const s = $(sel);
  s.inert = false;
  s.classList.add('open');
  $('#backdrop').classList.add('open');
}
function closeSheets(resetFab = true) {
  $$('.sheet.open').forEach(s => { s.classList.remove('open'); s.inert = true; });
  $('#backdrop').classList.remove('open');
  if (resetFab) $('#fab').setAttribute('aria-expanded', 'false');
}
/** Pop-ups from the bottom: drag the top bar (the line and the title) down to put the pop-up away. */
function bindSheetSwipe() {
  let d = null;
  document.addEventListener('pointerdown', e => {
    const sh = e.target.closest('.sheet.open');
    if (!sh || e.button > 0 || !e.target.closest('.grabber, .sheet-head') || e.target.closest('button, input, select, textarea, a')) return;
    d = { sh, y0: e.clientY, t0: performance.now(), dy: 0, id: e.pointerId };
    sh.style.transition = 'none';
    try { sh.setPointerCapture(e.pointerId); } catch { /* fine */ }
  });
  document.addEventListener('pointermove', e => {
    if (!d || e.pointerId !== d.id) return;
    d.dy = Math.max(0, e.clientY - d.y0);                                       // only downwards; upwards stays put
    d.sh.style.transform = `translateY(${d.dy}px)`;
    $('#backdrop').style.opacity = String(Math.max(0, 1 - d.dy / (d.sh.offsetHeight || 400)));
  });
  const end = e => {
    if (!d || e.pointerId !== d.id) return;
    const { sh, dy, t0 } = d, fast = dy / Math.max(1, performance.now() - t0) > 0.6;
    d = null;
    sh.style.transition = 'transform .28s var(--ease)';
    $('#backdrop').style.opacity = '';
    if (dy > Math.min(140, sh.offsetHeight * 0.3) || (fast && dy > 30)) {
      sh.style.transform = 'translateY(104%)';
      setTimeout(() => { closeSheets(); sh.style.transform = ''; sh.style.transition = ''; }, 260);
    } else {
      sh.style.transform = '';
      setTimeout(() => { sh.style.transition = ''; }, 300);
    }
  };
  document.addEventListener('pointerup', end);
  document.addEventListener('pointercancel', end);
}
/** "New session": choose how to make it (describe it, build it your way, instant, or by hand). */
function openNewSheet(day = null) {
  newFor = day;
  const note = $('#new-for');
  note.hidden = day == null;
  if (day != null) note.textContent = `It goes on ${DAYS_LONG[day]}s in your weekly routine.`;
  openSheet('#new-sheet');
}
let newFor = null;
function startNew(kind) {
  const day = newFor; newFor = null;
  closeSheets();
  routineDayPending = day;                       // made from a routine day: it lands on that day
  if (kind === 'blank') {
    openEditor({ id: null, w: { session_title: '', exercises: [], circuit: false } }, { back: day != null ? 'calendar' : 'player' });
    $('#ed-heading').textContent = 'New session';
    return;
  }
  if (kind === 'describe') {
    showSlotNotes();
    $('#c-heading').textContent = 'Describe your session';
    $('#c-sub').textContent = 'In your own words';
    showView('create-custom');
    setTimeout(() => $('#c-prompt').focus(), 300);
    return;
  }
  showSlotNotes();
  showView(kind === 'quick' ? 'create-quick' : 'create-specific');
}
function openPlusSheet(slot = null) {
  routineDayPending = null;
  pendingSlot = slot;
  const note = $('#plus-for');
  note.hidden = !slot;
  if (slot) note.textContent = `New session for ${dayLabel(slot.date)} · ${fmtHM(slot.start)}`;
  $('#opt-week').hidden = !!slot;
  openSheet('#plus-sheet');
  $('#fab').setAttribute('aria-expanded', 'true');
}
function showSlotNotes() {
  $$('.view .for-slot').forEach(n => {
    n.hidden = !pendingSlot;
    if (pendingSlot) n.textContent = `Will be scheduled for ${dayLabel(pendingSlot.date)} at ${fmtHM(pendingSlot.start)}.`;
  });
}
function openCreate(kind) {
  closeSheets();
  if (kind === 'week') { pendingSlot = null; openWeekBuilder(); return; }
  showSlotNotes();
  if (kind === 'custom') { $('#c-heading').textContent = 'Custom directive'; $('#c-sub').textContent = 'Specify your constraints'; }
  showView(kind === 'quick' ? 'create-quick' : kind === 'specific' ? 'create-specific' : 'create-custom');
}

function afterCreate(sid) {
  if (routineDayPending != null) {               // made from a day of the weekly routine: put it on that day
    const i = routineDayPending, slots = editDays()[i];
    routineDayPending = null;
    setDaySlots(i, [...slots, { sid, start: cal.addAt != null ? cal.addAt : nextFreeStart(slots) }]);
    cal.addAt = null;
    routineChanged(`Added to ${DAYS_LONG[i]}s`);
    openRoutineDay(i);
    return;
  }
  if (pendingSlot) {
    const ev = addEvent(pendingSlot.date, pendingSlot.start, sid, 'manual');
    pendingSlot = null;
    cal.anchor = ev.date;
    renderAll();
    showView('calendar');
    openSessionSheet({ eid: ev.id });
    toast('Scheduled');
    return;
  }
  renderAll();
  openSessionSheet({ sid });
}

/** Shared generation: on-device AI when running, otherwise the rule engine. */
async function generateSession({ exact, check, aiPrompt, rulePrompt, ruleOpts, ruleBuild, category, rpe, level, minutes, statusEl, btn, post }) {
  if (ai.busy) return;
  ai.busy = true; window.__agonAI = true;
  btn.disabled = true;
  const mk = making('session', { questions: COOK });
  await new Promise(r => setTimeout(r, 60));                              // let the scene appear before the work starts
  let w = null, src = 'quick';
  try {
  try {
    if (ai.state === 'ready' && !exact) {
      statusEl.textContent = 'Compiling on-device…';
      let timer;
      const timeout = new Promise((_, no) => { timer = setTimeout(() => no(new Error('AI took too long')), 30000); });
      try { localStorage.setItem('agon_ai_starting', 'gen'); } catch { /* ignore */ }   // if the phone kills Agōn mid-build, next launch knows
      try {
        w = await Promise.race([generateWithAI(aiPrompt, n => { statusEl.textContent = `Compiling on-device… ${n} chars`; }), timeout]);
      } finally {
        clearTimeout(timer);
        try { localStorage.removeItem('agon_ai_starting'); } catch { /* ignore */ }
      }
      src = 'ai';
      if (check && !(w = check(w))) { src = 'quick'; console.info('AI session did not match the request; building it with the rules'); }
    }
  } catch (e) { src = 'quick'; console.warn('AI generation failed; using the rule engine', e); w = null; }
  if (!w) w = ruleBuild ? ruleBuild() : quickBuild(rulePrompt, profile, ruleOpts);
  if (rpe) w.exercises.forEach(ex => { if (!/warm-up|prep|circles/i.test(ex.name) && !isCalm(ex.name)) ex.difficulty_rpe = rpe; });
  const ans = await mk.done();
  if (level) useLevel(w, level, minutes || 0, ans);
  else if (ans.energy === 'low' || ans.sore === 'very') { w.exercises.forEach(ex => { if (ex.sets > 1 && !ex.fixed) ex.sets--; if (ans.sore === 'very') ex.difficulty_rpe = Math.min(ex.difficulty_rpe, 6); }); w.estimated_minutes = estimateMinutes(w); }
  w.category = category || sessionCategory(w);
  statusEl.textContent = src === 'ai' ? 'Compiled by the on-device AI.' : 'Compiled instantly by the Smart Rule Engine.';
  if (w._title) { w.session_title = w._title; delete w._title; }
  if (post) post(w);
  warmNames(w);
  afterCreate(upsertSession(w, src));
  } catch (e) {
    console.error('Session creation failed', e);
    statusEl.textContent = "Couldn't build that session. Try again or change the options.";
    toast("Couldn't build that session. Please try again.");
  } finally {
    mk.close();
    ai.busy = false; window.__agonAI = false;
    btn.disabled = false;
  }
}

/* ---------- 1. Instant AI session ---------- */

const GROUP_OPTS = [
  ['push', 'Upper push', 'i-push', 'push'], ['pull', 'Upper pull', 'i-pull', 'pull'],
  ['lower', 'Legs', 'i-body', 'legs'], ['core', 'Core', 'i-target', 'core'],
  ['cardio', 'Conditioning', 'i-heart', 'cardio hiit'], ['full', 'Full body', 'i-dumbbell', 'full body'],
];
const q = { groups: new Set(['full']), dur: 45, level: 'inter' };
const levelRow = (attr, cur) => LEVEL_KEYS.map(k => `<button class="lv-btn" type="button" data-${attr}="${k}" style="--rc:${LEVELS[k].color}" aria-pressed="${cur === k}"><i>${LEVEL_KEYS.map((_, i) => `<u${i <= LEVEL_KEYS.indexOf(k) ? ' class="on"' : ''}></u>`).join('')}</i><b>${LEVELS[k].name}</b><small>${LEVELS[k].short}</small></button>`).join('');
/** What's wise today: your health limits, age and the last Impossible session can lower a level. */
function levelLimits(sore) {
  const last = getChecks().filter(c => c.level === 'impossible' && c.t).pop();
  return { cap: rpeCap(), age: num(profile.body?.age), hours: last ? (Date.now() - last.t) / 36e5 : Infinity, sore };
}
const COOK = [
  { id: 'sore', text: 'How sore are your muscles right now?', options: [['no', 'Not sore'], ['bit', 'A bit'], ['very', 'Very sore']] },
  { id: 'energy', text: 'How much energy do you have today?', options: [['low', 'Low'], ['ok', 'Normal'], ['high', 'Lots']] },
];
/** Turn a plain session into the chosen level, using what you just answered and how past sessions felt. */
function useLevel(w, want, minutes, ans = {}) {
  const a = allowed(want, levelLimits(ans.sore)), last = getChecks().slice(-1)[0];
  if (last && ans.sore && !last.after && Date.now() - last.t < 4 * 864e5) { last.after = ans.sore; saveCheck(last); }
  w.exercises.forEach(ex => { if (/jumping jack/i.test(ex.name) && !safeFor({ n: ex.name })) Object.assign(ex, { name: 'Marching Warm-Up', coaching_cue: 'March in place and breathe.' }); });
  applyLevel(w, a.key, { baseline: profile.baseline, cal: calibration(), minutes, estimate: estimateMinutes, fewer: ans.energy === 'low' });
  w.levelWhy = a.why || (ans.energy === 'low' ? `One set fewer each, because your energy is low. ${LEVELS[a.key].desc}` : '');
  const days = getEvents().filter(e => e.done && e.date).map(e => daysBetween(e.date, localDate())).filter(d => d >= 0);
  w.session_title = w.session_title.replace(/ · (Light|Moderate|Heavy)$/, ` · ${LEVELS[a.key].name}`);
  w.sore = soreness(w, { known: getStats().lastW, daysOff: days.length ? Math.min(...days) : 14, cal: soreCal() });
  return w;
}

function renderQuick() {
  $('#q-groups').innerHTML = GROUP_OPTS.map(([k, label, icon]) =>
    `<button class="chip-opt" data-qg="${k}" aria-pressed="${q.groups.has(k)}">${ico(icon)}${label}</button>`).join('');
  $('#q-dur').value = q.dur;
  $('#q-dur-val').textContent = `${q.dur} min`;
  $('#q-rpe').innerHTML = levelRow('qr', q.level);
  $('#q-rpe-desc').textContent = LEVELS[q.level].desc;
}

function bindQuick() {
  q.dur = clamp(Math.round(profile.duration), 5, 180);
  renderQuick();
  $('#q-groups').addEventListener('click', e => {
    const b = e.target.closest('[data-qg]');
    if (!b) return;
    const k = b.dataset.qg;
    if (k === 'full') q.groups = new Set(['full']);
    else {
      q.groups.delete('full');
      if (q.groups.has(k)) q.groups.delete(k); else q.groups.add(k);
      if (!q.groups.size) q.groups.add('full');
    }
    renderQuick();
  });
  $('#q-dur').addEventListener('input', e => { q.dur = +e.target.value; $('#q-dur-val').textContent = `${q.dur} min`; });
  $('#q-rpe').addEventListener('click', e => { const b = e.target.closest('[data-qr]'); if (b) { q.level = b.dataset.qr; renderQuick(); } });
  $('#btn-q-gen').addEventListener('click', () => {
    const picked = GROUP_OPTS.filter(g => q.groups.has(g[0]));
    const labels = picked.map(g => g[1]).join(' + ');
    const words = picked.map(g => g[3]).join(' ');
    const category = picked.length === 1 ? picked[0][0] : (q.groups.has('push') && q.groups.has('pull') && picked.length === 2 ? 'upper' : null);
    generateSession({
      aiPrompt: `Target: ${labels}. Duration: ${q.dur} minutes. Intensity: RPE 8 (2 reps in reserve).`,
      rulePrompt: `${words} ${q.dur} minutes`,
      ruleOpts: { rpe: 8 }, check: w => fitsRequest(w, { stretch: 'no', targets: new Set(q.groups.has('full') ? [] : [...q.groups].flatMap(g => ({ push: ['chest', 'shoulders', 'arms'], pull: ['back', 'arms'], lower: ['legs', 'glutes'], core: ['core'], cardio: ['cardio'] })[g] || [])) }),
      category, rpe: 8, level: q.level, minutes: q.dur,
      statusEl: $('#q-status'), btn: $('#btn-q-gen'),
    });
  });
}


/* ---------- 1b. Build it your way: the user sets what matters, Agōn fills in the rest ---------- */

const SP_TARGETS = [
  ['chest', 'Chest', x => x.t.includes('push') && !/overhead|pike|shoulder|lateral|raise|tricep|dip/i.test(x.n)],
  ['shoulders', 'Shoulders', x => /overhead|pike|shoulder|lateral|raise|y-t|snow angel|face pull/i.test(x.n)],
  ['back', 'Back', x => x.t.includes('pull') && !/curl/i.test(x.n)],
  ['arms', 'Arms', x => /curl|tricep|dip|extension|hammer|close[- ]grip|chin/i.test(x.n)],
  ['legs', 'Legs', x => x.t.includes('lower')],
  ['glutes', 'Glutes', x => /glute|thrust|bridge|deadlift|rdl|swing|lunge|step|split/i.test(x.n)],
  ['core', 'Core', x => x.t.includes('core')],
  ['cardio', 'Cardio', x => x.t.includes('cardio')],
  ['grip', 'Grip', x => x.t.includes('grip') || /carry|hang/i.test(x.n)],
  ['mobility', 'Mobility', x => x.t.includes('mobility')],
];
const SP_AVOID = [
  ['jumping', 'Jumping', /jump|burpee|jack|skater|plyo|hop|bound/i],
  ['overhead', 'Overhead', /overhead|pike|shoulder press|military|push press|handstand/i],
  ['floor', 'Floor work', /plank|bridge|bug|crunch|superman|sit-?up|mountain|push-?up|bird dog|hollow|v-up|leg raise|snow angel|y-t/i],
  ['knees', 'Hard on knees', /squat|lunge|jump|step-?up|split|pistol|skater/i],
  ['back', 'Lower-back load', /deadlift|rdl|good morning|swing|bent-?over|row\b|superman/i],
  ['noisy', 'Noisy moves', /jump|burpee|jack|slam|skater|sprint|hop|drop/i],
];
const SP_STYLE = {
  auto:      ['Auto', 'Agōn decides from your goal'],
  strength:  ['Strength', 'Heavier, 5–6 reps, long rests'],
  muscle:    ['Muscle', '8–12 reps, moderate rests'],
  endurance: ['Endurance', '15+ reps, short rests'],
  circuit:   ['Circuit', 'Timed rounds, little rest'],
  skill:     ['Skill', 'Hard progressions, low reps, full rest'],
  power:     ['Power', 'Explosive, few reps, long rests'],
};
const sp = { must: [], targets: new Set(), avoid: new Set(), equip: null, style: 'auto', dur: 45, rpe: 8, level: 'inter' };

function renderSpecific() {
  if (!sp.equip) sp.equip = new Set(profile.equipment.filter(e => e !== 'other'));
  $('#sp-must').innerHTML = sp.must.length ? sp.must.map((n, i) => `<button class="chip on" data-spm="${i}" aria-label="Remove ${esc(n)}">${esc(n)} ✕</button>`).join('')
    : '<span class="hint" style="margin:0">Nothing yet: Agōn picks every exercise.</span>';
  $('#sp-targets').innerHTML = SP_TARGETS.map(([k, l]) => `<button class="chip-opt" data-spt="${k}" aria-pressed="${sp.targets.has(k)}">${l}</button>`).join('');
  $('#sp-avoid').innerHTML = SP_AVOID.map(([k, l]) => `<button class="chip-opt" data-spa="${k}" aria-pressed="${sp.avoid.has(k)}">${l}</button>`).join('');
  $('#sp-equip').innerHTML = EQUIPMENT.filter(([id]) => id !== 'other').map(([id, l]) => `<button class="chip-opt" data-spe="${id}" aria-pressed="${sp.equip.has(id)}">${l}</button>`).join('');
  $('#sp-style').innerHTML = Object.entries(SP_STYLE).map(([k, [l]]) => `<button class="chip-opt" data-sps="${k}" aria-pressed="${sp.style === k}">${l}</button>`).join('');
  $('#sp-style-desc').textContent = SP_STYLE[sp.style][1];
  $('#sp-dur').value = sp.dur; $('#sp-dur-val').textContent = `${sp.dur} min`;
  $('#sp-rpe').innerHTML = levelRow('spr', sp.level);
  $('#sp-rpe-desc').textContent = LEVELS[sp.level].desc;
}

/** Rule-based builder for "Build it your way": keeps every choice the user made, fills the gaps sensibly. */
function specificBuild(spec = { ...sp, notes: $('#sp-notes').value || '', title: $('#sp-title').value.trim() }) {
  const sp = spec;
  const notes = ` ${(spec.notes || '').toLowerCase()} `;
  const minutes = sp.dur, circuit = sp.style === 'circuit' || isCircuitPrompt(notes);
  const avoidRes = SP_AVOID.filter(([k]) => sp.avoid.has(k)).map(a => a[2]);
  const avoided = x => (spec.day === 'push' && /y-t|snow angel|rear delt|face pull/i.test(x.n)) || avoidRes.some(re => re.test(x.n)) || req.without.some(re => re.test(x.n)) || (spec.armOnly && x.t.includes(spec.armOnly === 'biceps' ? 'push' : 'pull') && /tricep|dip|curl|extension|kickback|skull|close/i.test(x.n));
  const avail = new Set([...sp.equip, 'bodyweight']);
  const byName = findExercise;
  // the user's own picks always stay (even if they'd normally be filtered), plus any exercise named in the notes
  const req = spec.req || readAsk(notes), asked = (sp.skills || []).length ? [] : req.items, own = new Map(asked.map(a => [a.item.n, a]));
  const must = [...(sp.mustItems || []), ...sp.must.map(n => byName(n) || (readAsk(n).items[0] || {}).item || { n, eq: 'bodyweight', t: [], c: 'Your pick: move with control.' }), ...asked.map(a => a.item)]
    .filter((x, i, a) => a.findIndex(y => y.n === x.n) === i);
  const exact = !!spec.req && req.exact && asked.length > 0;            // you listed the exercises: nothing else gets added
  const targets = SP_TARGETS.filter(([k]) => sp.targets.has(k));
  const lanes = targets.length ? targets.map(t => t[2]) : [x => x.t.includes('push'), x => x.t.includes('pull'), x => x.t.includes('lower'), x => x.t.includes('core')];
  const mobilityOnly = !asked.length && targets.length === 1 && targets[0][0] === 'mobility';
  const count = exact ? must.length : (sp.skills || []).length ? must.length : Math.max(must.length, mobilityOnly ? clamp(Math.round(minutes / 3.5), 4, 9) : clamp(Math.round(minutes / (circuit ? 4.5 : 6.5)), 3, 9));
  const pool = LIB.filter(x => avail.has(x.eq) && safeFor(x) && !avoided(x) && !x.t.includes('warmup') && !must.some(m => m.n === x.n)
    && (mobilityOnly || !x.t.includes('mobility')));
  // when the short list can't fill a body part, take well-known moves for it from the big list
  const extra = i => COMMON.map(c => ({ n: c.n, eq: c.eqs.find(e => avail.has(e)), t: c.t, k: [], load: c.load, mode: c.mode })).filter(x => x.eq && lanes[i](x) && !/skull|front raise|leg curl|muscle-up|pistol|^squat$/i.test(x.n) && safeFor(x) && !avoided(x) && !pool.some(l => l.n.replace(/^(barbell|dumbbell) /i, '') === x.n.replace(/^(barbell|dumbbell) /i, '')) && !must.some(m => m.n === x.n));
  let lists = lanes.map(f => shuffle(pool.filter(f)));
  if (mobilityOnly && spec.stretchFor) { const mine = EXERCISE_DB.filter(e => e[3] === 's' && spec.stretchFor.includes(e[2]) && !/smr|ball|chair|partner|table/i.test(e[0])).map(e => findExercise(e[0])).filter(Boolean); if (mine.length) lists = [[...shuffle(mine), ...lists[0]]]; }
  else if (!exact && targets.length) lists = lists.map((l, i) => (l.length < Math.ceil(count / targets.length) ? [...l, ...shuffle(extra(i)).sort((a, b) => /fly/i.test(b.n) - /fly/i.test(a.n)).slice(0, 4)] : l));
  const chosen = [...must];
  for (let round = 0; chosen.length < count && round < 12; round++) {
    let added = false;
    for (const list of lists) {
      const next = list.find(x => !chosen.includes(x));
      if (next && chosen.length < count) { chosen.push(next); added = true; }
    }
    if (!added) break;
  }
  if (!exact && chosen.length < Math.min(3, count)) chosen.push(...shuffle(pool.filter(x => !chosen.includes(x))).slice(0, 3 - chosen.length));
  const picks = exact ? chosen : [...chosen].sort((a, b) => (isCompound(b.n) ? 1 : 0) - (isCompound(a.n) ? 1 : 0));      // your own list keeps your order
  if (req.stretch === 'end' && !mobilityOnly) picks.push(...shuffle(LIB.filter(x => x.t.includes('mobility') && x.n !== 'Deep Squat Hold')).slice(0, 2));
  const rpe = Math.min(rpeCap(), sp.rpe);
  const goalStyle = sp.style === 'auto' ? ({ strength: 'strength', muscle: 'muscle', fatloss: 'endurance' })[profile.goal] || 'muscle' : sp.style;
  const restSec = matchInt(notes, /(\d+)\s*(?:s|secs?|seconds?)\s*(?:of\s*)?(?:rest|off|break)\b/) ?? matchInt(notes, /\brest\s*(?:for\s*)?(\d+)\s*(?:s|secs?|seconds?)\b/) ?? (circuit ? matchInt(notes, /\b\d{2}\s*\/\s*(\d{1,2})\b/) : null);
  const exercises = picks.map(item => {
    const comp = isCompound(item.n), timed = circuit || item.mode === 'timed' || mobilityOnly, calm = item.t.includes('mobility'), mine = own.get(item.n) || {};
    const scheme = {
      strength: { reps: comp ? 5 : 8, sets: comp ? 5 : 3, rest: comp ? 150 : 75 },
      muscle: { reps: comp ? 8 : 12, sets: 3, rest: comp ? 90 : 60 },
      endurance: { reps: 15, sets: 2, rest: 30 },
      circuit: { reps: 12, sets: 3, rest: 15 },
      skill: { reps: 5, sets: 4, rest: 150, hold: 20 },      // hard variations, low reps, full rest: strength for the skill
      power: { reps: 4, sets: 4, rest: 120, hold: 15 },      // explosive and fresh: few reps, long rest
    }[circuit ? 'circuit' : goalStyle] || { reps: 10, sets: 3, rest: 75 };
    return {
      name: item.n, sets: mine.sets || (mine.value && (mine.timed ? mine.value >= 180 : mine.value >= 25) ? 1 : 0) || (mobilityOnly || calm ? 1 : scheme.sets), asked: own.has(item.n) || undefined, fixed: !!(mine.sets || mine.value) || undefined,
      work_type: mine.value != null ? (mine.timed ? 'timed' : 'reps') : timed ? 'timed' : 'reps',
      work_value: mine.value ?? (timed ? (mobilityOnly || calm ? 45 : circuit ? 40 : /^(run|exercise bike|rowing machine)$/i.test(item.n) ? 300 : scheme.hold || 30) : /muscle-up|archer|pistol|handstand push|one-arm (push|pull)/i.test(item.n) ? Math.min(5, scheme.reps) : scheme.reps),
      suggested_weight: mine.weight || suggestWeight(item, profile.level, profile.unit),
      difficulty_rpe: mobilityOnly || calm ? 4 : rpe, coaching_cue: item.c || cueFor(item.n, charOf()) || 'Move with control.',
      rest_sec: restSec ?? (timed && !circuit ? (scheme.hold ? 60 : 20) : scheme.rest),
    };
  });
  if (!mobilityOnly && minutes >= 20 && !/\b(?:no|without|skip)\b[^.,;]*warm/.test(notes) && !/warm/i.test(picks[0]?.n || '')) {
    const quiet = sp.avoid.has('jumping') || sp.avoid.has('noisy') || sp.avoid.has('knees');
    const [wn, wc] = spec.warm || (quiet ? ['Marching Warm-Up', 'March in place, swing the arms, breathe.'] : ['Jumping Jack Warm-Up', 'Easy pace, raise your temperature.']);
    exercises.unshift({ name: wn, sets: 1, work_type: 'timed', work_value: 60, suggested_weight: 'Bodyweight', difficulty_rpe: 4, coaching_cue: wc, rest_sec: 15 });
  }
  const keys = targets.map(t => t[0]);
  const upper = ['chest', 'back', 'shoulders', 'arms'].every(k => keys.includes(k));
  const label = mobilityOnly ? 'Mobility' : spec.day ? (spec.day === 'push' ? 'Push' : 'Pull') : upper ? ['Upper Body', ...targets.filter(t => !['chest', 'back', 'shoulders', 'arms'].includes(t[0])).map(t => t[1])].join(' + ')
    : targets.length > 3 ? `${targets.slice(0, 2).map(t => t[1]).join(' + ')} + more` : targets.length ? targets.map(t => t[1]).join(' + ') : sp.must.length ? 'Your Picks' : 'Full Body';
  const list = asked.map(a => a.item.n), named = list.length > 1 ? `${list.slice(0, list.length > 3 ? 2 : -1).join(', ')} ${list.length > 3 ? `+ ${list.length - 2} more` : `& ${list.at(-1)}`}` : list[0];
  const w = normalizeWorkout({ session_title: exact ? named : mobilityOnly ? 'Mobility & Recovery' : `${label} · ${SP_STYLE[circuit ? 'circuit' : goalStyle][0]}`, exercises }, { circuit });
  const main = w.exercises.filter(e => !/warm-up|prep|circles/i.test(e.name));
  const free = main.filter(e => !e.fixed && !isCalm(e.name)), most = exact ? 5 : 6;
  for (let i = 0; i < 12 && (mobilityOnly ? main : free).length && !(exact && !spec.saidTime); i++) {
    const est = estimateMinutes(w), main = mobilityOnly ? w.exercises : free;
    if (est < minutes * 0.88 && main[0].sets < (mobilityOnly ? 2 : most)) main.forEach(e => e.sets++);
    else if (est > minutes * 1.12 && main[0].sets > (exact ? 2 : 1)) main.forEach(e => e.sets--);
    else break;
  }
  w.estimated_minutes = estimateMinutes(w);
  if (spec.title) w._title = spec.title;
  return w;
}



/* ---------- Goals: "I want to be able to…" → a session that prepares you, scaled to your level ----------
   Each goal has drills for beginner / intermediate / advanced ('A|B' = first one your equipment allows), a warm-up,
   weeks to the goal by level and the milestones that go on your calendar. Drills not in the library carry their own cue. */
const SD = (n, c, extra = {}) => ({ n, eq: 'bodyweight', t: [], c, ...extra });
const HOLD = { mode: 'timed' };
const G_ = {
  archer: SD('Archer Push-Up', 'Wide hands; lower towards one hand while the other arm stays straight. Alternate sides.', { t: ['push'] }),
  closePU: SD('Close-Grip Push-Up', 'Hands under your shoulders, elbows brushing your ribs. 3 seconds down.', { t: ['push'] }),
  oaIncline: SD('One-Arm Incline Push-Up', 'One hand on a bench or table, feet wide. Chest to the edge, press back up.', { t: ['push'] }),
  oaNeg: SD('One-Arm Push-Up Negative', 'Feet wide, lower on one arm for 4 seconds, reset on two.', { t: ['push'] }),
  taps: SD('Plank Shoulder Taps', 'Feet wide, hips dead still while you tap each shoulder.', { t: ['core'], ...HOLD }),
  archerPull: SD('Archer Pull-Up', 'Pull towards one hand; the other arm straightens along the bar. Alternate sides.', { eq: 'pullup_bar', t: ['pull'] }),
  negPull: SD('Slow Negative Pull-Up', 'Step up to the top, then lower for 5 full seconds.', { eq: 'pullup_bar', t: ['pull'] }),
  scapPull: SD('Scapular Pull-Up', 'From a dead hang, pull your shoulders down without bending the arms.', { eq: 'pullup_bar', t: ['pull'] }),
  oaHang: SD('One-Arm Dead Hang', 'Hang from one hand, shoulder pulled down and engaged. Swap hands.', { eq: 'pullup_bar', t: ['pull', 'grip'], ...HOLD }),
  oaNegPull: SD('One-Arm Negative Pull-Up', 'Start at the top on one arm (other hand on your wrist) and lower as slowly as you can.', { eq: 'pullup_bar', t: ['pull'] }),
  explPull: SD('Explosive Pull-Up', 'Pull as fast and high as you can: bar to your lower chest.', { eq: 'pullup_bar', t: ['pull'] }),
  barDip: SD('Straight-Bar Dip', 'Lean over the bar, lower until it touches your belly, press to straight arms.', { eq: 'pullup_bar', t: ['push'] }),
  kneePU: SD('Knee Push-Up', 'Straight line from knees to head.', { t: ['push'] }),
  negPU: SD('Push-Up Negative', 'From the top, lower for 4 seconds, reset on your knees.', { t: ['push'] }),
  boxPistol: SD('Box Pistol Squat', 'On one leg, sit back to a bench or chair and stand without rocking.', { t: ['lower'] }),
  assistPistol: SD('Assisted Pistol Squat', 'Hold a door frame, sit all the way down on one leg and stand up.', { t: ['lower'] }),
  balance: SD('Single-Leg Balance Reach', 'On one leg, reach the other foot forward, side and back.', { t: ['lower'], ...HOLD }),
  wallHS: SD('Wall Handstand Hold', 'Chest to the wall, hands close to it, body long and squeezed.', { t: ['push'], ...HOLD }),
  hollow: SD('Hollow Body Hold', 'Lower back pressed down, arms by your ears, legs long and low.', { t: ['core'], ...HOLD }),
  elevPike: SD('Elevated Pike Push-Up', 'Feet on a bench, hips high, head to the floor between your hands.', { t: ['push'] }),
  tuckL: SD('Tuck L-Sit Hold', 'Hands by your hips, push the floor away and lift tucked knees.', { t: ['core'], ...HOLD }),
  hamStretch: SD('Seated Hamstring Stretch', 'Long spine, hinge from the hips towards your toes. Breathe.', { t: ['mobility'], ...HOLD }),
  jumpSquat: SD('Jump Squat', 'Sit back, then jump as high as you can. Land soft and quiet.', { t: ['lower'] }),
  broadJump: SD('Broad Jump', 'Swing the arms and jump forward as far as you can. Stick the landing.', { t: ['lower'] }),
  calf: SD('Calf Raise', 'Up onto the toes, pause, lower slowly. One leg when it gets easy.', { t: ['lower'] }),
  pogo: SD('Pogo Hops', 'Quick, stiff-ankled hops on the balls of your feet.', { t: ['lower'], ...HOLD }),
  aSkip: SD('A-Skips', 'Skip with high knees and a quick, active foot strike.', { t: ['cardio'], ...HOLD }),
  tempoRun: SD('Tempo Run', 'Comfortably hard pace you could hold for 20 minutes.', { t: ['cardio'], ...HOLD }),
  intervals: SD('Run Intervals', 'Fast for 30 seconds, easy for 60. Repeat.', { t: ['cardio'], ...HOLD }),
  shadowBox: SD('Shadow Boxing', 'Guard up, stay light on your feet, snap punches back to your chin.', { t: ['cardio'], ...HOLD }),
  ropeSkips: SD('Jump Rope', 'Small, quick bounces; wrists turn the rope.', { t: ['cardio'], ...HOLD }),
  wallAngel: SD('Wall Angel', 'Back, head and arms on the wall; slide the arms up and down slowly.', { t: ['mobility'] }),
  birdDog: SD('Bird Dog', 'Opposite arm and leg long, hips level, pause and switch.', { t: ['core'] }),
  latShuffle: SD('Lateral Shuffle', 'Low athletic stance, quick side steps, don\'t cross your feet.', { t: ['cardio'], ...HOLD }),
  stepUpKnee: SD('Step-Up to Knee Drive', 'Step onto a bench and drive the other knee up hard.', { t: ['lower'] }),
  pause: SD('Paused Squat', '2-second pause at the bottom, then drive up.', { t: ['lower'] }),
};
/** name helpers: 'Pull-Up' = from the library; 'A|B' = the first one your equipment allows */
const GOALS_KB = [
  { re: /\bone[- ]?(?:arm|hand)(?:ed)?\s+push[- ]?ups?\b/, name: 'One-Arm Push-Up', kind: 'skill', targets: ['chest', 'arms', 'core'], warm: 'wrists', weeks: [20, 12, 6],
    d: [[G_.closePU, G_.archer, 'Incline Push-Up', G_.taps], [G_.archer, G_.oaIncline, G_.closePU, G_.taps], [G_.oaNeg, G_.oaIncline, G_.archer, G_.taps]],
    steps: ['Test: max push-ups in a row', '10 archer push-ups each side', '5 one-arm push-ups on a table-height surface', 'First full one-arm push-up'] },
  { re: /\bone[- ]?(?:arm|hand)(?:ed)?\s+(?:pull|chin)[- ]?ups?\b/, name: 'One-Arm Pull-Up', kind: 'skill', targets: ['back', 'arms'], warm: 'shoulders', weeks: [40, 24, 12],
    d: [['Pull-Up', G_.negPull, 'Dead Hang', 'Dumbbell Hammer Curl|Band Row'], [G_.archerPull, G_.negPull, G_.oaHang, 'Pull-Up'], [G_.oaNegPull, G_.archerPull, G_.oaHang, 'Pull-Up']],
    steps: ['Test: max pull-ups in a row', '12 strict pull-ups', '5 archer pull-ups each side', '20-second one-arm hang each side', 'First one-arm pull-up'] },
  { re: /\bmuscle[- ]?ups?\b/, name: 'Muscle-Up', kind: 'skill', targets: ['back', 'chest', 'arms'], warm: 'shoulders', weeks: [24, 14, 6],
    d: [['Pull-Up', G_.negPull, 'Tricep Dip', 'Hanging Knee Raise'], [G_.explPull, 'Tricep Dip', G_.barDip, 'Hanging Knee Raise'], [G_.explPull, G_.barDip, G_.negPull, 'Hanging Knee Raise']],
    steps: ['10 strict pull-ups', '15 dips', 'Explosive pull-up to the lower chest', 'First muscle-up'] },
  { re: /\bpull[- ]?ups?\b|\bchin[- ]?ups?\b/, name: 'Pull-Ups', kind: 'skill', targets: ['back', 'arms'], warm: 'shoulders', weeks: [10, 8, 6],
    d: [[G_.negPull, G_.scapPull, 'Dead Hang', 'Band Row|Dumbbell Bent-Over Row'], ['Pull-Up', G_.negPull, 'Dead Hang', 'Dumbbell Bent-Over Row|Band Row'], ['Pull-Up', G_.archerPull, G_.explPull, 'Dead Hang']],
    steps: ['Test: max pull-ups (0 is fine)', '30-second dead hang', '5 slow negatives in a row', 'Hit your pull-up target'] },
  { re: /\bpush[- ]?ups?\b/, name: 'Push-Ups', kind: 'skill', targets: ['chest', 'arms', 'core'], warm: 'wrists', weeks: [8, 6, 6],
    d: [['Incline Push-Up', G_.kneePU, G_.negPU, 'Plank'], ['Push-Up', G_.closePU, 'Incline Push-Up', 'Plank'], [G_.archer, 'Push-Up', G_.closePU, G_.taps]],
    steps: ['Test: max push-ups in a row', '+25% more push-ups', '+50% more push-ups', 'Hit your push-up target'] },
  { re: /\bpistol(?:\s+squats?)?\b/, name: 'Pistol Squat', kind: 'skill', targets: ['legs', 'glutes'], warm: 'hips', weeks: [12, 8, 4],
    d: [['Bodyweight Squat', 'Reverse Lunge', G_.balance, 'Deep Squat Hold'], [G_.boxPistol, 'Bulgarian Split Squat', 'Deep Squat Hold', G_.balance], [G_.assistPistol, G_.boxPistol, 'Bulgarian Split Squat', G_.balance]],
    steps: ['30-second single-leg balance each side', '8 box pistols to a chair each leg', '5 assisted pistols each leg', 'First free pistol squat'] },
  { re: /\bhandstand(?:\s+push[- ]?ups?)?\b|\bhspu\b|\bplanche\b/, name: 'Handstand', kind: 'skill', targets: ['shoulders', 'core'], warm: 'wrists', weeks: [16, 10, 6],
    d: [['Pike Push-Up', G_.hollow, 'Plank', 'Dumbbell Shoulder Press|Push-Up'], [G_.wallHS, 'Pike Push-Up', G_.hollow, G_.elevPike], [G_.wallHS, G_.elevPike, G_.hollow, 'Dumbbell Shoulder Press|Pike Push-Up']],
    steps: ['10 pike push-ups', '30-second wall handstand', '60-second wall handstand', 'Free handstand for 10 seconds'] },
  { re: /\b(?:l[- ]?sit|front lever|dragon flag|human flag)\b/, name: 'Core Skill', kind: 'skill', targets: ['core'], warm: 'shoulders', weeks: [16, 10, 6],
    d: [['Plank', 'Dead Bug', G_.hollow, 'Hanging Knee Raise|Crunch'], [G_.tuckL, 'Hanging Knee Raise', G_.hollow, 'Dead Bug'], [G_.tuckL, 'Hanging Knee Raise', G_.hollow, 'Dead Hang']],
    steps: ['45-second hollow hold', '20-second tuck L-sit', '10 hanging knee raises to chest', 'Hit the skill for 5 seconds'] },
  { re: /\b(?:the\s+)?splits?\b|\btouch (?:my )?toes\b|\bflexib\w+|\bmobility\b/, name: 'Flexibility', kind: 'mobility', targets: ['mobility'], warm: 'hips', weeks: [16, 12, 8],
    d: [['Hip Flexor Stretch', "World's Greatest Stretch", G_.hamStretch, 'Deep Squat Hold'], ['Hip Flexor Stretch', "World's Greatest Stretch", G_.hamStretch, 'Thoracic Rotation'], ['Hip Flexor Stretch', G_.hamStretch, "World's Greatest Stretch", 'Deep Squat Hold']],
    steps: ['Measure: how far from your toes / the floor', 'Touch your toes with straight legs', 'Halfway down into the splits', 'Full splits'] },
  { re: /\b(?:dunk|jump (?:higher|high)|vertical(?: jump)?|leap)\b/, name: 'Jump Higher', kind: 'power', targets: ['legs', 'glutes'], warm: 'hips', weeks: [10, 8, 8],
    d: [['Bodyweight Squat', G_.calf, 'Glute Bridge', G_.pogo], [G_.jumpSquat, 'Bulgarian Split Squat', G_.calf, G_.broadJump], [G_.jumpSquat, 'Barbell Back Squat|Dumbbell Goblet Squat', G_.broadJump, G_.pogo]],
    steps: ['Test: standing reach and jump height', '+3 cm vertical', '+6 cm vertical', 'Hit your jump goal'] },
  { re: /\b(?:sprint|run faster|faster runner|speed|quicker|agility)\b/, name: 'Speed', kind: 'power', targets: ['legs', 'cardio'], warm: 'hips', weeks: [8, 8, 6],
    d: [['High Knees', G_.aSkip, 'Reverse Lunge', G_.calf], [G_.aSkip, G_.intervals, 'Bulgarian Split Squat', G_.broadJump], [G_.intervals, G_.broadJump, G_.jumpSquat, G_.latShuffle]],
    steps: ['Test: time a 100 m / 40 m sprint', 'Beat your time by 2%', 'Beat your time by 5%', 'Hit your speed goal'] },
  { re: /\b(?:run(?:ning)?|5 ?k|10 ?k|half marathon|marathon|jog(?:ging)?)\b/, name: 'Running', kind: 'endurance', targets: ['legs', 'cardio'], warm: 'hips', weeks: [10, 10, 12],
    d: [[G_.intervals, 'Reverse Lunge', G_.calf, 'Glute Bridge'], [G_.tempoRun, 'Bulgarian Split Squat', G_.calf, 'Plank'], [G_.tempoRun, G_.intervals, 'Bulgarian Split Squat', G_.calf]],
    steps: ['Test: run without stopping for as long as you can', 'Run 20 minutes non-stop', 'Run 30 minutes non-stop', 'Run the distance'] },
  { re: /\b(?:box(?:ing|er)?|mma|fight(?:ing|er)?|kickbox\w*|martial arts?)\b/, name: 'Fight Fitness', kind: 'endurance', targets: ['cardio', 'core', 'shoulders'], warm: 'shoulders', weeks: [10, 8, 8],
    d: [[G_.shadowBox, 'Mountain Climber', 'Push-Up|Incline Push-Up', 'Plank'], [G_.shadowBox, G_.ropeSkips, 'Russian Twist', 'Push-Up'], [G_.shadowBox, 'Burpee', G_.ropeSkips, 'Cable Woodchopper|Russian Twist']],
    steps: ['3 × 2-minute rounds of shadow boxing', '5 rounds with 1-minute rests', '8 rounds', 'Fight-ready conditioning'] },
  { re: /\b(?:climb(?:ing)?|boulder(?:ing)?)\b/, name: 'Climbing', kind: 'skill', targets: ['back', 'arms', 'grip'], warm: 'shoulders', weeks: [12, 10, 8],
    d: [['Dead Hang', 'Band Row|Dumbbell Bent-Over Row', 'Dumbbell Hammer Curl|Hanging Knee Raise', 'Plank'], ['Pull-Up', 'Dead Hang', 'Hanging Knee Raise', G_.scapPull], [G_.archerPull, G_.oaHang, 'Hanging Knee Raise', 'Pull-Up']],
    steps: ['30-second dead hang', '60-second dead hang', '10 pull-ups', 'Send your project grade'] },
  { re: /\b(?:posture|back pain|sore back|desk|hunch\w*)\b/, name: 'Better Posture', kind: 'muscle', targets: ['back', 'mobility', 'core'], warm: 'shoulders', weeks: [6, 6, 6],
    d: [[G_.wallAngel, 'Band Pull-Apart|Prone Y-T Raise', G_.birdDog, 'Cat-Cow'], [G_.wallAngel, 'Prone Y-T Raise', G_.birdDog, 'Thoracic Rotation'], ['Prone Y-T Raise', 'Dumbbell Rear Delt Fly|Band Pull-Apart', G_.birdDog, 'Thoracic Rotation']],
    steps: ['Daily 5-minute posture routine for a week', '2 weeks without back aches at the desk', 'Stand tall without thinking about it'] },
  { re: /\b(?:hike|hiking|trek\w*|mountain|stairs)\b/, name: 'Hiking', kind: 'endurance', targets: ['legs', 'cardio'], warm: 'hips', weeks: [8, 8, 8],
    d: [['Dumbbell Step-Up|Reverse Lunge', G_.calf, 'Glute Bridge', "Farmer's Carry|Plank"], [G_.stepUpKnee, 'Bulgarian Split Squat', G_.calf, "Farmer's Carry|Plank"], [G_.stepUpKnee, 'Bulgarian Split Squat', "Farmer's Carry|Kettlebell Suitcase Carry", G_.intervals]],
    steps: ['Walk 5 km without stopping', 'Climb 20 flights of stairs', 'Do the hike'] },
  { re: /\b(?:basketball|soccer|football|tennis|volleyball|baseball|hockey|rugby|badminton|sport|athlet\w*)\b/, name: 'Sport Performance', kind: 'power', targets: ['legs', 'core', 'cardio'], warm: 'hips', weeks: [8, 8, 8],
    d: [['Bodyweight Squat', G_.latShuffle, 'Plank', 'Push-Up|Incline Push-Up'], [G_.jumpSquat, G_.latShuffle, 'Bulgarian Split Squat', 'Russian Twist'], [G_.broadJump, G_.latShuffle, 'Barbell Back Squat|Bulgarian Split Squat', 'Cable Woodchopper|Russian Twist']],
    steps: ['Test: 20 m sprint and a shuttle run', 'Beat both times', 'Game-ready'] },
  { re: /\b(?:bench|squat|deadlift)\s*(?:press\s*)?(?:of\s*)?\d{2,3}\s*(?:kg|kgs|lbs?|pounds)?\b/, name: 'Lift PR', kind: 'strength', targets: [], warm: 'hips', weeks: [12, 10, 8],
    d: [['Dumbbell Goblet Squat|Bodyweight Squat', 'Dumbbell Floor Press|Push-Up', 'Dumbbell Romanian Deadlift|Glute Bridge', 'Plank'], ['Barbell Back Squat|Dumbbell Goblet Squat', 'Barbell Bench Press|Dumbbell Floor Press', 'Barbell Deadlift|Dumbbell Romanian Deadlift', 'Plank'], [G_.pause, 'Barbell Back Squat|Dumbbell Goblet Squat', 'Barbell Bench Press|Dumbbell Floor Press', 'Barbell Deadlift|Dumbbell Romanian Deadlift']],
    steps: ['Test: your current 5-rep max', '+5% on your 5-rep max', '+10% on your 5-rep max', 'Hit the number'] },
];
/** The most effective way to train each kind of goal: how often, sets × reps, rest, and how to progress. */
const GOAL_PLAN = {
  skill: { freq: '3 sessions a week with a rest day between (e.g. Mon / Wed / Fri)', prog: 'Each session add 1 rep (or 5 s on holds) to every set. When every set hits 8 reps, switch to the harder version in the tips.' },
  power: { freq: '2–3 sessions a week, always fresh (never the day after legs)', prog: 'Quality over quantity: stop a set the moment height or speed drops. Add 1 set a week, up to 6.' },
  endurance: { freq: '3–4 sessions a week: mostly easy, one hard (intervals or tempo)', prog: 'Add about 10% more time or distance each week, never more.' },
  mobility: { freq: '5 short sessions a week. Little and often beats long and rare', prog: 'Hold each stretch 5 s longer every week and breathe into the end range.' },
  strength: { freq: '3 full-body sessions a week', prog: 'Add the smallest weight step each session while every rep stays clean. Stall twice? Drop 10% and build back up.' },
  muscle: { freq: '3–4 sessions a week, each muscle twice', prog: 'Add a rep each session; at the top of the range, add weight and go back to the bottom.' },
};
const DELOAD = 'Every 4th week: half the sets, same weights, to recover and come back stronger.';
const SKILL_WARM = {
  wrists: ['Wrist & Shoulder Prep', 'Circle the wrists and shoulders, then rock gently on your hands.'],
  shoulders: ['Arm Circles & Scap Pulls', 'Big arm circles both ways, then squeeze the shoulder blades together.'],
  hips: ['Hip Circles & Leg Swings', 'Circle the hips, then swing each leg front to back.'],
};
/** Does the text set a goal ("I want to be able to…", "train for…") rather than just describe a workout? */
const GOAL_WORDS = /\b(?:be able to|want to (?:be able|do|get|learn|hit|run|lift|reach|achieve|improve|become)|i want (?:a|an|my|to)|goal|learn(?:ing)? to|get (?:better|good) at|train(?:ing)? for|prepare (?:me )?for|prep for|so (?:that )?i can|work(?:ing)? towards?|my first|aim(?:ing)? (?:for|to))\b/;
/** 0 beginner, 1 intermediate, 2 advanced: from the profile, nudged by the strength test. */
function skillLevel(goal) {
  let l = { beginner: 0, intermediate: 1, advanced: 2 }[profile.level] ?? 1;
  const F = profile.baseline || {};
  if (goal && /push|handstand|fight/i.test(goal.name) && F.pushups != null) l = F.pushups < 10 ? 0 : F.pushups > 35 ? 2 : Math.min(l, 1) || 1;
  if (goal && /pistol|jump|speed|running|hiking/i.test(goal.name) && F.squats != null) l = F.squats < 20 ? 0 : F.squats > 50 ? 2 : 1;
  return l;
}
/** How to make any exercise easier or harder. */
const SCALE = [
  [/one-arm incline/i, 'use a higher surface', 'use a lower surface'], [/one-arm push-up negative/i, 'use a higher surface (one-arm incline)', 'pause halfway down'],
  [/archer push/i, 'close-grip push-ups', 'put the helping hand on a ball or fingertips'], [/knee push|incline push/i, 'use a higher surface', 'full push-ups'],
  [/push-?up/i, 'knees down or hands on a bench', 'feet on a bench or a 3-second lowering'], [/archer pull|one-arm negative pull/i, 'regular pull-ups with a 2-second hold at the top', 'only fingertips on the helping hand'],
  [/negative/i, 'lower for 3 seconds', 'lower for 8 seconds'], [/one-arm dead hang/i, 'keep two fingers of the other hand on the bar', 'hang longer'],
  [/hang/i, 'keep your toes on a box', 'hang longer or from one hand'], [/pull-?up|chin/i, 'band-assisted or slow negatives', 'add weight or pause at the top'],
  [/row/i, 'lighter weight or a softer band', 'pause 2 seconds at the top'], [/pistol/i, 'hold a door frame or use a higher box', 'a lower box or no support'],
  [/jump|hop|bound/i, 'smaller jumps, land softly', 'jump higher or add a pause before'], [/squat/i, 'squat to a box', 'hold a weight or slow the lowering'],
  [/lunge|split squat|step-?up/i, 'hold onto support', 'add weight'], [/plank|hold|l-sit|hollow|bridge/i, 'shorter holds', 'longer holds or lift a hand/foot'],
  [/deadlift|swing|hinge|good morning/i, 'lighter load', 'heavier load with a slow lowering'], [/press|bench|dip/i, 'lighter load (bench dips for dips)', 'heavier load or a pause'],
  [/run|jog|sprint|knees|climber|burpee|jack|skip|rope|shuffle|boxing|interval/i, 'slower pace or short walk breaks', 'faster pace or 10 more seconds'],
  [/stretch|mobility|rotation|cat-cow|pose|angel/i, 'smaller range of motion', 'go deeper and hold longer'], [/curl|raise|fly|extension/i, 'lighter weight', 'slower lowering or more weight'],
];
function addScaling(w) {
  w.exercises.forEach(ex => {
    if (/warm-up|prep|circles/i.test(ex.name) || /Too hard\?/.test(ex.coaching_cue || '')) return;
    const [, easy, hard] = SCALE.find(([re]) => re.test(ex.name)) || [0, 'fewer reps or a lighter load', 'a slow 3-second lowering or 2 more reps'];
    ex.coaching_cue = `${(ex.coaching_cue || 'Move with control.').replace(/\s*$/, '')} Too hard? ${easy}. Too easy? ${hard}.`;
  });
  return w;
}
/** A goal for the Goals list (with calendar deadline): the one asked for, or one to work towards when none was. */
function goalFor(spec, g = null) {
  const F = profile.baseline || {}, inWeeks = n => addDays(localDate(), n * 7);
  if (g) {
    const lvl = spec.level ?? 1;
    const plan = GOAL_PLAN[g.kind || spec.kind] || GOAL_PLAN[{ strength: 'strength', fatloss: 'endurance' }[profile.goal] || 'muscle'];
    return { title: spec.goalText && spec.goals.length === 1 ? spec.goalText : `Unlock: ${g.name}`, deadline: inWeeks(g.weeks[lvl]), term: g.weeks[lvl] > 12 ? 'long' : 'short',
      steps: [`Plan: ${plan.freq}`, `Progress: ${plan.prog}`, DELOAD, ...g.steps] };
  }
  const k = [...spec.targets][0] || 'full';
  const up = (v, d, f = 1.3) => Math.max(d, Math.round((v || d / f) * f));
  const pick = {
    chest: [`${up(F.pushups, 15)} push-ups in a row`, 'push-ups'], arms: [`${up(F.pushups, 15)} push-ups in a row`, 'push-ups'], shoulders: ['30-second wall handstand', 'handstand'],
    back: ['10 strict pull-ups', 'pull-ups'], legs: [`${up(F.squats, 30)} bodyweight squats in a row`, 'squats'], glutes: [`${up(F.squats, 30)} bodyweight squats in a row`, 'squats'],
    core: [`${up(F.plank, 60)}-second plank`, 'plank'], cardio: [`Run ${up(F.jog, 20)} minutes without stopping`, 'run'], mobility: ['Touch your toes with straight legs', 'toes'],
    grip: ['60-second dead hang', 'hang'], full: [`${up(F.pushups, 15)} push-ups and a ${up(F.plank, 60)}-second plank`, 'mixed'],
  }[k] || ['Train 3 times a week for a month', 'habit'];
  return { title: pick[0], deadline: inWeeks(5), term: 'short', steps: ['Test where you are today', 'Week 2 check-in: halfway there', 'Week 4: hit it'] };
}
/** "Describe it": turn plain words into Build-it-your-way choices, so a description gets a full, sensible session. */
function describeSpec(text) {
  const t = ` ${text.toLowerCase()} `, req = readAsk(text);
  // body parts and goals come only from what you DO want, and not from inside exercise names ("leg press", "split squat")
  let yes = req.text; for (const a of req.items) yes = yes.replace(new RegExp(a.item.n.toLowerCase().split(/[^a-z]+/).filter(w => w.length > 2).join('|') || '$^', 'g'), ' ');
  const has = re => re.test(yes);
  const targets = new Set();
  [['chest', /\b(chest|pecs?|bench)\b/], ['shoulders', /\b(shoulders?|delts?)\b/], ['back', /\b(back|lats?|pull(?!-?ups?))\b/], ['arms', /\b(arms?|biceps?|triceps?|guns)\b/],
   ['legs', /\b(legs?|quads?|hamstrings?|calves|lower body)\b/], ['glutes', /\b(glutes?|booty|hips?)\b/], ['core', /\b(core|abs?|abdominals?|obliques?)\b/],
   ['cardio', /\b(cardio|hiit|conditioning|sweat|fat ?burn|metcon)\b/], ['grip', /\bgrip\b/]]
    .forEach(([k, re]) => { if (has(re)) targets.add(k); });
  if (has(/\bupper body\b/)) ['chest', 'back', 'shoulders', 'arms'].forEach(k => targets.add(k));
  const day = has(/\bpush\b(?![- ]?ups?)/) && !has(/\bpull\b/) ? 'push' : has(/\bpull\b(?![- ]?ups?)/) && !has(/\bpush\b/) ? 'pull' : null;
  if (has(/\bpush\b(?![- ]?ups?)/)) ['chest', 'shoulders', 'arms'].forEach(k => targets.add(k));
  if (day === 'pull') targets.add('arms');
  if (has(/\bsix[- ]?pack\b|\bflat stomach\b/)) targets.add('core');
  if (has(/\b(lose|losing|burn)\s+(weight|fat)|\blean(er)? out\b|\bget lean\b/)) targets.add('cardio');
  if (has(/\bbigger\s+arms\b/)) targets.add('arms');
  if (has(/full[- ]?body|total body/)) targets.clear();
  if (has(/\bpull(?!-?ups?|down)\b/)) targets.add('back');
  if (req.stretch === 'only') { targets.clear(); targets.add('mobility'); }
  // goals: strong skills count on their own; everyday words (run, pull-ups…) only when said as a goal
  const strict = /\b(?:be able to|learn|get (?:better|good) at|train(?:ing)? for|prep\w* for|goal|my first|work(?:ing)? towards?|so (?:that )?i can)\b/.test(yes);
  const wantsGoal = GOAL_WORDS.test(yes), STRONG = /One-Arm|Muscle|Pistol|Handstand|Core Skill|Flexibility|Jump/;
  let skills = [];
  // a list of exercises is a workout, not a life goal, so it never gets swapped for a training programme
  const listed = req.items.length > 1 && !(strict && req.items.every(a => GOALS_KB.some(g => g.re.test(a.item.n.toLowerCase()))));
  for (const g of GOALS_KB) {
    if (listed || (req.items.length === 1 && !strict && !STRONG.test(g.name)) || (g.name === 'Flexibility' && req.stretch !== 'only' && !/\bsplits\b/.test(yes))) continue;
    if (skills.length >= 2 || !g.re.test(req.text) || !(wantsGoal || STRONG.test(g.name))) continue;
    if (skills.some(x => x.targets.join() === g.targets.join() && /One-Arm|Muscle/.test(x.name))) continue;   // "one-arm pull-up" isn't also "pull-ups"
    if (g.name === 'Sport Performance' && skills.length) continue;                                             // "dunk a basketball" is a jump goal
    skills.push(g);
  }
  const goalText = listed ? '' : (yes.match(/(?:be able to|want to|learn to|get better at|get good at|train for|prepare for|prep for|so i can|work towards?|aim to|goal(?: is)?(?: to)?)\s+([^.,;!?]{3,60})/) || [])[1];
  const generic = wantsGoal && !skills.length && !req.items.length && goalText && strict ? { name: 'Your Goal', generic: true, targets: [], warm: null, weeks: [12, 8, 6], d: null,
    steps: ['Test where you are today', 'Week 3: first check-in', 'Halfway there', 'Goal reached'] } : null;
  skills.forEach(k => k.targets.forEach(x => targets.add(x)));
  const avoid = new Set();
  const neg = '(?:no|avoid|without|skip|not?|zero)\\s+(?:any\\s+)?';
  [['jumping', 'jump\\w*|plyo\\w*|burpees?'], ['overhead', 'overhead\\w*'], ['floor', 'floor\\w*|lying|planks?'], ['knees', 'knee\\w*'],
   ['back', '(?:lower[- ]?)?back(?: load)?|deadlifts?'], ['noisy', 'noise|noisy']]
    .forEach(([k, w]) => { if (new RegExp(neg + '(?:' + w + ')').test(t)) avoid.add(k); });
  if (has(/\b(quiet|apartment|downstairs neighbou?rs?)\b/)) { avoid.add('noisy'); avoid.add('jumping'); }
  if (has(/\b(bad|sore|hurt\w*|injured)\s+knees?\b/)) avoid.add('knees');
  if (has(/\b(bad|sore|hurt\w*|injured)\s+(?:lower\s+)?back\b/)) avoid.add('back');
  // named exercises are kept, unless the user said to avoid them
  const per = skills.length > 1 ? 3 : 4, have = new Set([...profile.equipment, 'bodyweight', 'pullup_bar']);
  const resolve = d => (typeof d !== 'string' ? d : d.split('|').map(n => LIB.find(x => x.n === n)).find(x => x && have.has(x.eq)) || LIB.find(x => x.n === d.split('|').at(-1)));
  const level = skillLevel(skills[0]);
  const drills = skills.flatMap(k => k.d[level].slice(0, per)).map(resolve).filter(Boolean);
  // a skill's own name ("one-arm push-up") isn't a request for the plain exercise: its progressions replace it
  const kind = skills.length ? skills[0].kind : null;
  const style = kind && kind !== 'mobility' ? kind : has(/\b(circuit|rounds?|tabata|emom|hiit|amrap)\b/) ? 'circuit' : has(/\b(strength|heavy|max|power|low reps?)\b/) ? 'strength'
    : has(/\b(endurance|high reps?|light|toning|tone)\b/) ? 'endurance' : has(/\b(muscle|hypertrophy|pump|bulk|size|build)\b/) ? 'muscle' : 'auto';
  const rpeM = t.match(/\brpe\s*(\d{1,2})\b/);
  const rpe = rpeM ? clamp(+rpeM[1], 6, 10) : has(/\b(brutal|max(?:imum)?|all out|destroy)\b/) ? 9 : has(/\b(hard|intense|heavy|tough)\b/) ? 8
    : has(/\b(easy|light|gentle|recovery|beginner)\b/) ? 6 : 7;
  const saidTime = /(\d+)\s*-?\s*(?:min|mins|minutes?|h|hr|hours?)\b/.test(req.durText);
  const armOnly = /\bbiceps?\b/.test(yes) && !/\b(triceps?|arms?)\b/.test(yes) ? 'biceps' : /\btriceps?\b/.test(yes) && !/\b(biceps?|arms?)\b/.test(yes) ? 'triceps' : day === 'push' ? 'triceps' : day === 'pull' ? 'biceps' : null;
  const stretchFor = [['hamstring', 'hamstrings'], ['quad', 'quadriceps'], ['cal(?:f|ves)', 'calves'], ['glute|hip', 'glutes'], ['back', 'lower back'], ['shoulder', 'shoulders'], ['chest', 'chest'], ['neck', 'neck'], ['leg', 'hamstrings'], ['leg', 'quadriceps']].filter(([w]) => new RegExp(`\\b(?:${w})`).test(yes)).map(x => x[1]);
  const dur = clamp(matchInt(req.durText, /(\d+)\s*-?\s*(?:min|mins|minutes?)\b/) || (matchInt(t, /(\d+(?:\.\d)?)\s*(?:h|hr|hours?)\b/) || 0) * 60 || profile.duration || 45, 10, 120);
  const warm = skills.length ? SKILL_WARM[skills[0].warm] : null;
  const lvlName = ['Beginner', 'Intermediate', 'Advanced'][level];
  const title = skills.length ? `${skills.map(k => k.name).join(' & ')} · ${lvlName}` : generic ? `Prep: ${goalText.replace(/^\w/, c => c.toUpperCase())}`.slice(0, 60) : '';
  const goals = skills.length ? skills : generic ? [generic] : [];
  return { req, saidTime, day, armOnly, stretchFor: stretchFor.length ? stretchFor : null, must: [], mustItems: drills, warm, skills: skills.map(k => k.name), goals, kind, level, goalText: goalText ? goalText.replace(/^(?:be able to|learn to|to)\s+/, '').trim().replace(/^\w/, c => c.toUpperCase()) : '', targets, avoid, equip: new Set(profile.equipment.filter(e => e !== 'other')), style, dur, rpe, notes: skills.length ? '' : text, title };
}

function bindSpecific() {
  sp.dur = clamp(Math.round(profile.duration), 5, 180);
  renderSpecific();
  $('#sp-must-form').addEventListener('submit', e => {
    e.preventDefault();
    const v = $('#sp-must-in').value.trim();
    if (!v) return;
    const hit = LIB.find(x => x.n.toLowerCase() === v.toLowerCase()) || (readAsk(v).items[0] || {}).item;
    const name = hit ? hit.n : v.replace(/\b\w/g, c => c.toUpperCase());
    if (!sp.must.includes(name) && sp.must.length < 9) sp.must.push(name);
    $('#sp-must-in').value = ''; renderSpecific();
  });
  $('#view-create-specific').addEventListener('click', e => {
    const b = e.target.closest('[data-spm],[data-spt],[data-spa],[data-spe],[data-sps],[data-spr]');
    if (!b) return;
    const d = b.dataset, flip = (set, k) => (set.has(k) ? set.delete(k) : set.add(k));
    if (d.spm != null) sp.must.splice(+d.spm, 1);
    else if (d.spt) flip(sp.targets, d.spt);
    else if (d.spa) flip(sp.avoid, d.spa);
    else if (d.spe) flip(sp.equip, d.spe);
    else if (d.sps) sp.style = d.sps;
    else if (d.spr) sp.level = d.spr;
    renderSpecific();
  });
  $('#sp-dur').addEventListener('input', e => { sp.dur = +e.target.value; $('#sp-dur-val').textContent = `${sp.dur} min`; });
  $('#btn-sp-gen').addEventListener('click', () => {
    const name = id => (EQUIPMENT.find(x => x[0] === id) || [id, id])[1];
    const parts = [
      sp.must.length && `Must include these exercises: ${sp.must.join(', ')}.`,
      sp.targets.size && `Focus on: ${SP_TARGETS.filter(([k]) => sp.targets.has(k)).map(t => t[1]).join(', ')}.`,
      sp.avoid.size && `Avoid: ${SP_AVOID.filter(([k]) => sp.avoid.has(k)).map(t => t[1].toLowerCase()).join(', ')}.`,
      `Equipment available today: ${[...sp.equip].map(name).join(', ') || 'bodyweight only'}.`,
      `Style: ${SP_STYLE[sp.style][0]} (${SP_STYLE[sp.style][1]}).`,
      `Duration: ${sp.dur} minutes. Intensity: RPE 8 (2 reps in reserve).`,
      $('#sp-notes').value.trim() && `Also: ${$('#sp-notes').value.trim()}`,
      'Fill in everything not specified to suit the athlete.',
    ].filter(Boolean).join(' ');
    generateSession({
      exact: sp.must.length > 0 || readAsk($('#sp-notes').value).items.length > 0, check: w => { const a = readAsk($('#sp-notes').value); return fitsRequest(w, { targets: sp.targets, without: a.without, stretch: sp.targets.has('mobility') ? (sp.targets.size === 1 ? 'only' : 'end') : a.stretch }); },
      aiPrompt: parts, ruleBuild: specificBuild, rpe: 8, level: sp.level, minutes: sp.dur, category: null,
      statusEl: $('#sp-status'), btn: $('#btn-sp-gen'),
    });
  });
}

/* ---------- 3. Custom detailed AI directive ---------- */

/** A plan you wrote out (exercises with sets × reps): build it exactly as written, no guessing. */
function buildFromPlan(plan) {
  const ids = [];
  const days = Object.entries(plan.days);
  const tips = plan.tips.length ? ` Keep progressing: ${plan.tips.map(t => t.split(/:\s|\.\s|\.$/)[0].trim()).join('; ')}.` : '';
  for (const [d, list] of days) {
    const raw = { session_title: `${plan.title || 'My plan'}${d === 'all' ? '' : ` · Day ${d}`}`, exercises: list.map(e => ({ ...e })) };
    const w = normalizeWorkout(raw);
    // keep what you wrote; only the safety filter for your injuries/limits applies
    const before = w.exercises.map(x => x.name); makeSafe(w);
    const gone = before.filter(n => !w.exercises.some(x => x.name === n)); if (gone.length) setTimeout(() => toast(`Left out because of your health notes: ${gone.join(', ')}`, 6000), 1200);
    if (tips && w.exercises[0]) w.exercises[0].coaching_cue = (w.exercises[0].coaching_cue + tips).trim();
    w.category = sessionCategory(w);
    ids.push(upsertSession(w, 'custom'));   // your own plan: kept like a session you made yourself
  }
  $('#c-status').textContent = days.length > 1 ? `Built exactly from your plan: ${days.map(([d]) => `Day ${d}`).join(' and ')} saved to your sessions.` : 'Built exactly from your plan.';
  toast(days.length > 1 ? `Saved ${days.length} sessions from your plan: ${days.map(([d]) => `Day ${d}`).join(' & ')}` : 'Session built from your plan');
  afterCreate(ids[0]);
}

function bindCustom() {
  $('#c-examples').innerHTML = DIRECTIVE_EXAMPLES.map(x => `<button class="chip">${esc(x)}</button>`).join('');
  $('#c-examples').addEventListener('click', e => { const c = e.target.closest('.chip'); if (c) $('#c-prompt').value = c.textContent; });
  $('#btn-c-gen').addEventListener('click', () => {
    const text = $('#c-prompt').value.trim();
    if (!text) { toast('Describe your constraints first'); $('#c-prompt').focus(); return; }
    // a written plan (exercises with sets × reps): take it exactly as written
    try {
      const plan = readPlan(text), days = plan ? Object.values(plan.days) : [];
      if (plan && (days.length > 1 || days[0].length >= readAsk(text).items.length)) { buildFromPlan(plan); return; }
    } catch (e) { console.warn('plan reader', e); }
    const rpeM = text.match(/\brpe\s*(\d{1,2})\b/i);
    const rpe = rpeM ? clamp(+rpeM[1], 1, 10) : null;
    const spec = describeSpec(text);
    const lvl = ['beginner', 'intermediate', 'advanced'][spec.level ?? 1];
    const hint = spec.goals.length
      ? ` The athlete is ${lvl}. Goal: ${spec.goals.map(g => (g.generic ? spec.goalText : g.name)).join(' and ')}. Choose the most effective exercises and progressions for this goal at this level yourself${spec.mustItems.length ? ` (e.g. ${spec.mustItems.map(x => x.n).join(', ')})` : ''}; never generic filler. Programme it the most effective way: ${(GOAL_PLAN[spec.goals[0].kind] || GOAL_PLAN.muscle).prog}`
      : ' Fill in anything not stated with the most effective exercises for it.';
    // the session tells you how to scale every exercise; a goal (asked for, or one to work towards) goes on the calendar
    const post = w => {
      const risky = w.exercises.filter(x => x.asked && !safeFor({ n: x.name })).map(x => x.name);
      if (risky.length) setTimeout(() => toast(`You asked for ${risky.join(', ')}, but your health notes say to avoid that kind of move. Skip it if anything hurts.`, 7000), 1200);
      addScaling(w);
      const plan = spec.goals.length && GOAL_PLAN[spec.goals[0].kind || 'muscle'];
      const first = w.exercises.find(x => !/warm-up|prep|circles/i.test(x.name));
      if (plan && first) first.coaching_cue += ` Next time: ${plan.prog}`;
      const gs = spec.goals.length ? spec.goals.map(g => goalFor(spec, g)) : spec.req.items.length ? [] : [goalFor(spec)];
      const added = gs.map(g => addLifeGoal(g)).filter(Boolean);
      if (added.length) setTimeout(() => toast(`${spec.goals.length ? 'Goal' : 'Something to work towards'} added to your calendar: ${added[0].title}`, 4200), 900);
    };
    const lv = rpe ? null : /\bimpossible\b|(beyond|past) (my )?(failure|limits?)/i.test(text) ? 'impossible' : /\b(brutal|destroy|all out|sore)\b|\b(level|very|really|super) hard\b|\bhard (session|workout|level)\b/i.test(text) ? 'hard'
      : /\b(to|till|until) failure\b/i.test(text) ? 'inter' : /\b(easy|gentle|light) (session|workout|day|level)\b|\b(make it|keep it|something) (easy|light|gentle)\b/i.test(text) ? 'easy' : null;
    // exercises you named are built exactly by the reader; the AI only fills in open requests, and its answer is checked
    generateSession({ exact: spec.req.items.length > 0 && !spec.skills.length, check: w => fitsRequest(w, { ...spec, stretch: spec.req.stretch, without: spec.req.without }), aiPrompt: text + hint, post, ruleBuild: () => specificBuild(spec), category: null, rpe: rpe || (lv ? 8 : spec.rpe), level: lv, minutes: spec.dur, statusEl: $('#c-status'), btn: $('#btn-c-gen') });
  });
}

/* ---------- 2. Architect fresh training week ---------- */

const PARTS = {
  full:  { label: 'Full Body',  quick: 'full body', ai: 'Full-body session: squat or hinge, push, pull and core', cat: 'full' },
  upper: { label: 'Upper Body', quick: 'push pull', ai: 'Upper body: horizontal and vertical push and pull', cat: 'upper' },
  lower: { label: 'Lower Body', quick: 'legs core', ai: 'Lower body and core: squat, hinge, single-leg work and abs', cat: 'lower' },
  push:  { label: 'Upper Push', quick: 'push', ai: 'Push: chest, shoulders and triceps, horizontal and vertical pressing', cat: 'push' },
  pull:  { label: 'Upper Pull', quick: 'pull grip', ai: 'Pull: back, rear delts, biceps and grip, horizontal and vertical pulling', cat: 'pull' },
  legs:  { label: 'Legs',       quick: 'legs core', ai: 'Legs: quads, hamstrings, glutes, calves and core', cat: 'lower' },
};
const SPLITS = { full: ['full'], ul: ['upper', 'lower'], ppl: ['push', 'pull', 'legs'] };
const GOALS = {
  strength: { ai: 'build maximal strength with heavy compound lifts, low reps and long rests', wave: ['heavy', 'moderate', 'light'] },
  muscle:   { ai: 'build muscle with 6-12 reps, controlled tempo and moderate rests', wave: ['moderate', 'heavy', 'light'] },
  fatloss:  { ai: 'conditioning and fat loss with dense circuits and short rests', wave: ['heavy', 'moderate', 'heavy'] },
  general:  { ai: 'general fitness and health, balanced and approachable', wave: ['moderate', 'light', 'moderate'] },
};
// Daily undulating periodization: load label → rule-engine words, RPE and display
const LOAD = {
  heavy:    { words: 'hard heavy', rpe: 9, label: 'Heavy' },
  moderate: { words: 'moderate', rpe: 8, label: 'Moderate' },
  light:    { words: 'easy', rpe: 7, label: 'Light' },
};

/** Heavy days use the level you picked, the others step down. Impossible comes once a week at most. */
const dayLevel = (load, firstHeavy) => (load === 'light' ? 'easy' : load === 'heavy' ? (wb.level === 'impossible' && !firstHeavy ? 'hard' : wb.level) : wb.level === 'impossible' ? 'inter' : below(wb.level));
const wb = { days: new Set([0, 2, 4]), goal: 'muscle', level: 'inter', draft: { id: null, name: '', days: [[], [], [], [], [], [], []] } };

function planSplit(n, split) {
  if (split === 'auto') split = n <= 3 ? 'full' : n === 4 ? 'ul' : 'ppl';
  return SPLITS[split].map(k => PARTS[k]);
}

/** The next 7 days with their role: training (part + load) or recovery/rest. */
function weekPlan() {
  const today = localDate();
  const dates = Array.from({ length: 7 }, (_, k) => addDays(today, k));
  const trainDates = dates.filter(d => wb.days.has(weekdayIdx(d)));
  const parts = planSplit(trainDates.length, $('#wb-split').value);
  const wave = GOALS[wb.goal].wave;
  const recovery = $('#wb-recovery').checked;
  let k = 0;
  return dates.map(d => {
    if (wb.days.has(weekdayIdx(d))) {
      const partIdx = k % parts.length;
      const part = parts[partIdx];
      // Each muscle group meets a different load every time it repeats in the week.
      const load = wave[(partIdx + Math.floor(k / parts.length)) % wave.length];
      k++;
      return { date: d, type: 'train', part, load };
    }
    return { date: d, type: recovery ? 'recovery' : 'rest' };
  });
}

/** Open the routine architect: a fresh routine, or an existing one to edit. */
function openWeekBuilder(routine = null) {
  $('#wb-min').value = profile.duration;
  wb.draft = routine
    ? { id: routine.id, name: routine.name, days: normDays(routine.days) }
    : { id: null, name: '', days: [[], [], [], [], [], [], []] };
  if (routine) wb.days = new Set(routine.days.map((d, i) => (d.length ? i : -1)).filter(i => i >= 0));
  $('#wb-name').value = wb.draft.name;
  $('#wb-heading').textContent = routine ? 'Edit weekly routine' : 'Architect fresh weekly routine';
  renderWeekBuilder();
  showView('create-week');
}
function renderDraft() {
  const lib = getSessions();
  const opts = sel => `<option value="">Rest</option>` + lib.map(x => `<option value="${esc(x.id)}"${x.id === sel ? ' selected' : ''}>${esc(x.w.session_title)} · ${estimateMinutes(x.w)}m</option>`).join('');
  let total = 0, n = 0;
  $('#wb-rows').innerHTML = WEEK_ORDER.map(i => { const d = DAYS_SHORT[i];
    const day = wb.draft.days[i], slot = day[0], s = slot && findSession(slot.sid);
    day.forEach(x => { const xs = findSession(x.sid); if (xs) { total += estimateMinutes(xs.w); n++; } });
    return `<div class="rt-row${s ? '' : ' rest'}" style="--c:${s ? catColor(s.w) : 'var(--faint)'}">
      <span class="rt-day"><b>${d}</b><small>${s ? esc(CATS[sessionCategory(s.w)].label) + (day.length > 1 ? ` +${day.length - 1}` : '') : 'Rest'}</small></span>
      <select data-wbs="${i}" aria-label="${d} session">${opts(s ? slot.sid : '')}</select>
      <input type="time" data-wbt="${i}" value="${fmtHM(slot ? slot.start : parseHM($('#wb-time').value || '18:00'))}" aria-label="${d} time"${s ? '' : ' disabled'}>
    </div>`;
  }).join('');
  $('#wb-sum').textContent = `${n} sessions · ${Math.floor(total / 60)}h ${String(total % 60).padStart(2, '0')}m a week`;
}
function saveDraft(use) {
  const name = $('#wb-name').value.trim() || `Routine ${getRoutines().length + 1}`;
  if (!wb.draft.days.some(d => d.length)) { toast('Add at least one session to the routine'); return; }
  const list = getRoutines();
  const r = { id: wb.draft.id || uid(), name, days: normDays(wb.draft.days), ts: Date.now() };
  const i = list.findIndex(x => x.id === r.id);
  if (i >= 0) list[i] = r; else list.unshift(r);
  saveRoutines(list);
  wb.draft.id = r.id;
  if (use || getRoutine().activeId === r.id) useRoutine(r.id); else toast(`Saved "${name}" in Session`);
  lib.tab = 'routines';
  showView('player');
}

function renderWeekBuilder() {
  $('#wb-days').innerHTML = WEEK_ORDER.map(i => [DAYS_SHORT[i], i]).map(([d, i]) => `<button class="daychip" data-wbday="${i}" aria-pressed="${wb.days.has(i)}">${d}</button>`).join('');
  $$('#wb-goals [data-goal]').forEach(b => b.classList.toggle('active', b.dataset.goal === wb.goal));
  const n = wb.days.size;
  $('#wb-count').textContent = `${n} / 7`;
  $('#wb-level').innerHTML = levelRow('wbl', wb.level); $('#wb-level-desc').textContent = 'For your heaviest day. Other days are lighter.';
  let heavy = 0;
  $('#wb-days-hint').textContent = n ? `${n} training day${n === 1 ? '' : 's'} · ${7 - n} recovery day${7 - n === 1 ? '' : 's'}` : 'Pick at least one day.';
  $('#wb-preview').innerHTML = n ? weekPlan().map(p => `<div class="pz-row">
      <span class="d">${DAYS_SHORT[weekdayIdx(p.date)]}</span>
      <span>${p.type === 'train' ? esc(p.part.label) : p.type === 'recovery' ? 'Active recovery' : 'Rest'}</span>
      <span class="k pz-${p.type === 'train' ? p.load : 'recovery'}">${p.type === 'train' ? LEVELS[dayLevel(p.load, p.load === 'heavy' && !heavy++)].name.toUpperCase() : p.type === 'recovery' ? 'GENTLE' : 'OFF'}</span>
    </div>`).join('') : '';
  updateWeekBuilderAI();
  renderDraft();
}

function updateWeekBuilderAI() {
  const cb = $('#wb-ai');
  if (!cb) return;
  const ready = ai.state === 'ready';
  cb.disabled = !ready;
  if (!ready) cb.checked = false;
  else if (!cb.dataset.touched) cb.checked = true;
  $('#wb-ai-hint').textContent = ready ? 'More varied. About 30–60 s per session.' : 'Not running, so the instant Smart Rule Engine is used.';
}

/** Write a session for each planned day and put it into the routine being built (nothing is scheduled yet). */
async function buildWeek() {
  if (!wb.days.size) { toast('Pick at least one training day'); return; }
  const minutes = clamp(toInt($('#wb-min').value, profile.duration), 1, 300);
  const startMin = parseHM($('#wb-time').value);
  const useAI = $('#wb-ai').checked && ai.state === 'ready';
  const plan = weekPlan();
  const btn = $('#btn-wb-build');
  if (ai.busy) return;
  btn.disabled = true; ai.busy = true;
  const mk = making('week'); let heavy = 0;
  try {
  const days = [[], [], [], [], [], [], []];
  let made = 0;
  for (const day of plan) {
    if (day.type === 'rest') continue;
    mk.say(`Writing ${DAYS_LONG[weekdayIdx(day.date)]}`);
    await new Promise(r => setTimeout(r, 25));
    let w = null;
    if (day.type === 'recovery') {
      w = quickBuild('active recovery mobility 20 minutes', profile);
      w.session_title = 'Active Recovery';
      w.category = 'mobility';
    } else {
      const L = LOAD[day.load];
      if (useAI) {
        try { w = await generateWithAI(`${day.part.ai}. Goal: ${GOALS[wb.goal].ai}. ${L.label} day at RPE ${L.rpe}. ${minutes} minutes.`); }
        catch (e) { console.warn(e); }
      }
      if (!w) w = quickBuild(`${day.part.quick} ${L.words} ${minutes} minutes`, profile, { rpe: L.rpe });
      w.exercises.forEach(ex => { if (!/warm-up/i.test(ex.name)) ex.difficulty_rpe = 8; });
      const lv = allowed(dayLevel(day.load, day.load === 'heavy' && !heavy++), { ...levelLimits(), hours: Infinity });
      applyLevel(w, lv.key, { baseline: profile.baseline, cal: calibration(), minutes, estimate: estimateMinutes }); w.levelWhy = lv.why; w.sore = soreness(w, { known: getStats().lastW, cal: soreCal() });
      w.session_title = `${day.part.label} · ${LEVELS[lv.key].name}`;
      w.category = day.part.cat;
    }
    days[weekdayIdx(day.date)] = [{ sid: upsertSession(w, 'routine'), start: startMin }];
    made++;
  }
  await mk.done();
  wb.draft.days = days;
  $('#wb-status').textContent = `${made} sessions written and saved in Session. Change any day below, then save the routine.`;
  renderDraft();
  $('#wb-rows').scrollIntoView({ behavior: 'smooth', block: 'center' });
  } catch (e) { console.error('Week build failed', e); toast("Couldn't build that week. Please try again."); }
  finally { mk.close(); btn.disabled = false; ai.busy = false; }
}

function bindWeekBuilder() {
  $('#wb-days').addEventListener('click', e => {
    const b = e.target.closest('[data-wbday]');
    if (!b) return;
    const d = +b.dataset.wbday;
    if (wb.days.has(d)) wb.days.delete(d); else wb.days.add(d);
    renderWeekBuilder();
  });
  $('#wb-goals').addEventListener('click', e => { const b = e.target.closest('[data-goal]'); if (b) { wb.goal = b.dataset.goal; renderWeekBuilder(); } });
  $('#wb-level').addEventListener('click', e => { const b = e.target.closest('[data-wbl]'); if (b) { wb.level = b.dataset.wbl; renderWeekBuilder(); } });
  $('#wb-split').addEventListener('change', renderWeekBuilder);
  $('#wb-recovery').addEventListener('change', renderWeekBuilder);
  $('#wb-ai').addEventListener('change', e => { e.target.dataset.touched = '1'; });
  $('#btn-wb-build').addEventListener('click', buildWeek);
  $('#wb-rows').addEventListener('change', e => {
    const t = e.target;
    if (t.dataset.wbs != null) { const i = +t.dataset.wbs, day = wb.draft.days[i]; wb.draft.days[i] = t.value ? [{ sid: t.value, start: day[0] ? day[0].start : parseHM($('#wb-time').value || '18:00') }, ...day.slice(1)] : []; renderDraft(); }
    if (t.dataset.wbt != null) { const i = +t.dataset.wbt; if (wb.draft.days[i][0]) wb.draft.days[i][0].start = parseHM(t.value); }
  });
  $('#btn-wb-save').addEventListener('click', () => saveDraft(false));
  $('#btn-wb-use').addEventListener('click', () => saveDraft(true));
}

/* ---------- Session library: saved weekly routines and every session ---------- */
const lib = { tab: 'routines', armed: null };
function renderLibrary() {
  if (!$('#lib-rlist')) return;
  $$('[data-libtab]').forEach(b => b.classList.toggle('active', b.dataset.libtab === lib.tab));
  $('#lib-routines').hidden = lib.tab !== 'routines';
  $('#lib-sessions').hidden = lib.tab !== 'sessions';
  // today's session, ready to launch
  const next = eventsOn(localDate()).find(e => !e.done && findSession(e.sid));
  const tb = $('#empty-start-today');
  tb.hidden = !next;
  if (next) { const s = findSession(next.sid); tb.innerHTML = `${ico('g-play', 'ic')}<span><small>Today · ${fmtHM(next.start)}</small><b>${esc(s.w.session_title)}</b></span><em>Start</em>`; }
  const R = getRoutine(), routines = getRoutines();
  $('#lib-rlist').innerHTML = routines.length ? routines.map(r => {
    let mins = 0, n = 0, nt = 0;
    const strip = WEEK_ORDER.map(i => { const d = DAYS_SHORT[i];
      const list = r.days[i].map(x => findSession(x.sid)).filter(Boolean), s = list[0], dt = r.days[i].filter(x => x.task);
      nt += dt.length;
      if (!s && dt.length) return `<span class="lr-day" style="--c:${TASK_COLOR}"><em>${d[0]}</em><i></i><small>✓ ${esc(dt[0].task.name)}${dt.length > 1 ? ` +${dt.length - 1}` : ''}</small></span>`;
      list.forEach(x => { mins += estimateMinutes(x.w); n++; });
      return `<span class="lr-day${s ? '' : ' rest'}" style="--c:${s ? catColor(s.w) : 'var(--surface-3)'}"><em>${d[0]}</em><i></i><small>${s ? esc(s.w.session_title.split(/ [·:|–-] /)[0]) + (list.length > 1 ? ` +${list.length - 1}` : '') : 'Rest'}</small></span>`;
    }).join('');
    const active = R.on && R.activeId === r.id, armed = lib.armed === 'r:' + r.id;
    return `<article class="card lr-card${active ? ' active' : ''}">
      <header><div><h3>${esc(r.name)}</h3><span class="num">${n} sessions${nt ? ` · ${nt} task${nt > 1 ? 's' : ''}` : ''} · ${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, '0')}m a week</span></div>${active ? '<span class="lr-badge">In use</span>' : ''}</header>
      <div class="lr-strip">${strip}</div>
      <div class="btn-row">
        ${active ? `<button class="btn btn-secondary" data-lr-view="${r.id}">${ico('i-calendar')}<span>See in Routine</span></button>` : `<button class="btn btn-primary" data-lr-use="${r.id}">Use weekly</button>`}
        <button class="btn btn-secondary" data-lr-edit="${r.id}">${ico('i-pencil')}<span>Edit</span></button>
        <button class="btn btn-secondary lr-del${armed ? ' armed' : ''}" data-lr-del="${r.id}" aria-label="Delete routine">${armed ? 'Delete?' : ico('g-trash')}</button>
      </div>
    </article>`;
  }).join('') : `<div class="card lib-empty"><p>No saved routines yet. Architect one: pick your training days and goal, let Agōn write the sessions, adjust any day, and save it here.</p></div>`;
  const sessions = getSessions();
  $('#lib-slist').innerHTML = sessions.length ? sessions.map(x => {
    const armed = lib.armed === 's:' + x.id, inR = getRoutines().filter(r => r.days.some(d => dayHas(d, x.id))).length;
    return `<div class="ls-row" style="--c:${catColor(x.w)}"><span class="bar"></span>
      <span class="t"><b>${esc(x.w.session_title)}</b><small class="num">${estimateMinutes(x.w)} min · ${x.w.exercises.length} exercises · ${esc(CATS[sessionCategory(x.w)].label)}${inR ? ` · in ${inR} routine${inR > 1 ? 's' : ''}` : ''}</small></span>
      <button class="icon-btn" data-ls-start="${x.id}" aria-label="Start ${esc(x.w.session_title)}">${ico('g-play')}</button>
      <button class="icon-btn" data-ls-edit="${x.id}" aria-label="Edit">${ico('i-pencil')}</button>
      <button class="icon-btn lr-del${armed ? ' armed' : ''}" data-ls-del="${x.id}" aria-label="${armed ? 'Tap again to delete' : 'Delete'}">${armed ? '?' : ico('g-trash')}</button>
    </div>`;
  }).join('') : `<div class="card lib-empty"><p>No sessions yet. Create one with "New session", or architect a weekly routine.</p></div>`;
}
function deleteSessionEverywhere(id) {
  saveSessions(getSessions().filter(s => s.id !== id));
  const today = localDate();
  saveEvents(getEvents().filter(e => !(e.sid === id && !e.done && e.date >= today)));
  saveRoutines(getRoutines().map(r => ({ ...r, days: r.days.map(d => d.filter(x => x.sid !== id)) })));
  const R = getRoutine(); saveRoutine({ ...R, days: R.days.map(d => d.filter(x => x.sid !== id)) });
  routineChanged('Session deleted');
}
function bindLibrary() {
  $('#player-empty').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const d = b.dataset;
    if (d.libtab) { lib.tab = d.libtab; lib.armed = null; return renderLibrary(); }
    if (b.id === 'lib-architect') return openWeekBuilder();
    if (b.id === 'lib-newsession') return openNewSheet();
    if (b.id === 'empty-start-today') return startToday();
    if (d.lrUse) return useRoutine(d.lrUse);
    if (d.lrView) return showView('calendar');
    if (d.lrEdit) { if (getRoutines().some(x => x.id === d.lrEdit)) editSavedRoutine(d.lrEdit); return; }
    if (d.lrDel) {
      if (lib.armed !== 'r:' + d.lrDel) { lib.armed = 'r:' + d.lrDel; return renderLibrary(); }
      saveRoutines(getRoutines().filter(r => r.id !== d.lrDel));
      const R = getRoutine(); if (R.activeId === d.lrDel) saveRoutine({ ...R, activeId: null });
      lib.armed = null; renderLibrary(); return toast('Routine deleted');
    }
    if (d.lsStart) { const s = findSession(d.lsStart); if (s) startWorkout(s.w, s.id); return; }
    if (d.lsEdit) { const s = findSession(d.lsEdit); if (s) openEditor(s, { back: 'player' }); return; }
    if (d.lsDel) {
      if (lib.armed !== 's:' + d.lsDel) { lib.armed = 's:' + d.lsDel; return renderLibrary(); }
      lib.armed = null; return deleteSessionEverywhere(d.lsDel);
    }
  });
}

/* ---------- Editor ---------- */

const editor = { id: null, eid: null, back: 'home', source: 'custom', w: null };
const blankExercise = () => ({ name: '', sets: 3, work_type: 'reps', work_value: 10, suggested_weight: '', difficulty_rpe: 7, coaching_cue: '', rest_sec: 60 });

/** Open the editor for a saved session. opts: { eid, back } */
function openEditor(sess, opts = {}) {
  editor.id = sess.id;
  editor.eid = opts.eid || null;
  editor.back = opts.back && opts.back !== 'create-own' ? opts.back : 'home';
  editor.source = (findSession(sess.id) || {}).source || 'custom';
  editor.w = structuredClone(sess.w);
  $('#ed-heading').textContent = 'Edit session';
  $('#ed-back').dataset.goto = editor.back;
  $('#ed-title').value = editor.w.session_title;
  renderEditor();
  showView('create-own');
}

const ED_CARD = `
  <div class="ed-top">
    <span class="ed-icon"></span>
    <input type="text" class="ed-name" list="ex-names" placeholder="Exercise name" autocomplete="off" maxlength="60">
  </div>
  <div class="seg mini" role="group" aria-label="Work type">
    <button class="seg-btn" data-t="reps">Reps</button>
    <button class="seg-btn" data-t="timed">Timed</button>
  </div>
  <div class="ed-grid">
    <label>Sets<input type="number" inputmode="numeric" data-k="sets" min="1" max="10"></label>
    <label><span class="ed-vlabel">Reps</span><input type="number" inputmode="numeric" data-k="work_value" min="1"></label>
    <label>Rest (s)<input type="number" inputmode="numeric" data-k="rest_sec" min="0" max="600" step="5"></label>
    <label>RPE<input type="number" inputmode="numeric" data-k="difficulty_rpe" min="1" max="10"></label>
  </div>
  <input type="text" data-k="suggested_weight" placeholder="Weight, e.g. 12 kg each" maxlength="40">
  <input type="text" data-k="coaching_cue" placeholder="Coaching cue (optional)" maxlength="140">
  <div class="ed-actions">
    <button class="icon-btn" data-a="up" aria-label="Move up">${ico('g-up')}</button>
    <button class="icon-btn" data-a="down" aria-label="Move down">${ico('g-down')}</button>
    <button class="icon-btn" data-a="dup" aria-label="Duplicate">${ico('g-copy')}</button>
    <button class="icon-btn danger" data-a="del" aria-label="Delete exercise">${ico('g-trash')}</button>
  </div>`;

function renderEditor() {
  const list = $('#ed-list');
  list.replaceChildren();
  $$('.seg-btn[data-edorder]').forEach(b => b.classList.toggle('active', (b.dataset.edorder === 'circuit') === !!editor.w.circuit));
  editor.w.exercises.forEach((ex, i) => {
    const card = el('div', 'ed-ex');
    card.innerHTML = ED_CARD;
    card.dataset.i = i;
    fillEditorCard(card, ex);
    list.append(card);
  });
  updateEdEstimate();
}

function fillEditorCard(card, ex) {
  $('.ed-icon', card).innerHTML = tile(ex.name ? exIcon(ex) : 'i-dumbbell', 'sm');
  $('.ed-name', card).value = ex.name;
  $$('[data-t]', card).forEach(b => b.classList.toggle('active', b.dataset.t === ex.work_type));
  $('.ed-vlabel', card).textContent = ex.work_type === 'timed' ? 'Seconds' : 'Reps';
  $$('[data-k]', card).forEach(inp => { inp.value = ex[inp.dataset.k]; });
}

function updateEdEstimate() {
  const named = editor.w.exercises.map(normalizeExercise).filter(Boolean);
  const mins = named.length ? estimateMinutes({ exercises: named, circuit: editor.w.circuit }) : 0;
  $('#ed-est').textContent = `~${mins} min · ${named.length} exercise${named.length === 1 ? '' : 's'}`;
}

function bindEditor() {
  const list = $('#ed-list');
  $('#ex-names').innerHTML = [...new Set([...LIB.map(x => x.n), ...EXERCISE_DB.map(x => x[0])])].map(n => `<option value="${esc(n)}">`).join('');

  list.addEventListener('input', e => {
    const card = e.target.closest('.ed-ex');
    if (!card) return;
    const ex = editor.w.exercises[+card.dataset.i];
    if (e.target.classList.contains('ed-name')) {
      ex.name = e.target.value;
      $('.ed-icon', card).innerHTML = tile(ex.name ? exIcon(ex) : 'i-dumbbell', 'sm');
    } else if (e.target.dataset.k) {
      const k = e.target.dataset.k;
      ex[k] = e.target.type === 'number' ? toInt(e.target.value, ex[k]) : e.target.value;
    }
    updateEdEstimate();
  });

  // Picking a known exercise fills in a smart weight, cue and work type.
  list.addEventListener('change', e => {
    if (!e.target.classList.contains('ed-name')) return;
    const card = e.target.closest('.ed-ex');
    const ex = editor.w.exercises[+card.dataset.i];
    const nm = ex.name.trim().toLowerCase(), item = findExercise(nm);
    if (!item) return;
    if (!ex.suggested_weight) ex.suggested_weight = suggestWeight(item, profile.level, profile.unit);
    if (!ex.coaching_cue) ex.coaching_cue = item.c;
    if (item.mode === 'timed' && ex.work_type === 'reps') { ex.work_type = 'timed'; ex.work_value = 40; ex.rest_sec = 20; }
    fillEditorCard(card, ex);
    updateEdEstimate();
  });

  list.addEventListener('click', e => {
    const card = e.target.closest('.ed-ex');
    if (!card) return;
    const i = +card.dataset.i;
    const arr = editor.w.exercises;
    const t = e.target.closest('[data-t]');
    if (t) {
      const ex = arr[i];
      if (ex.work_type !== t.dataset.t) {
        ex.work_type = t.dataset.t;
        ex.work_value = ex.work_type === 'timed' ? 40 : 10;
      }
      fillEditorCard(card, ex);
      updateEdEstimate();
      return;
    }
    const a = e.target.closest('[data-a]');
    if (!a) return;
    if (a.dataset.a === 'up' && i > 0) [arr[i - 1], arr[i]] = [arr[i], arr[i - 1]];
    else if (a.dataset.a === 'down' && i < arr.length - 1) [arr[i + 1], arr[i]] = [arr[i], arr[i + 1]];
    else if (a.dataset.a === 'dup') arr.splice(i + 1, 0, structuredClone(arr[i]));
    else if (a.dataset.a === 'del') arr.splice(i, 1);
    renderEditor();
  });

  $('#ed-title').addEventListener('input', e => { editor.w.session_title = e.target.value; });
  $$('.seg-btn[data-edorder]').forEach(b => b.addEventListener('click', () => {
    editor.w.circuit = b.dataset.edorder === 'circuit';
    renderEditor();
  }));
  $('#btn-ed-add').addEventListener('click', () => {
    editor.w.exercises.push(blankExercise());
    renderEditor();
    const cards = $$('.ed-ex');
    const last = cards[cards.length - 1];
    last.scrollIntoView({ behavior: 'smooth', block: 'center' });
    $('.ed-name', last).focus({ preventScroll: true });
  });
  $('#btn-ed-save').addEventListener('click', saveEditor);
}

function saveEditor() {
  const title = $('#ed-title').value.trim() || 'My Session';
  let w;
  try {
    w = normalizeWorkout({ ...editor.w, session_title: title }, { circuit: editor.w.circuit });
  } catch {
    toast('Add at least one exercise with a name');
    return;
  }
  w.estimated_minutes = estimateMinutes(w);
  w.category = editor.w.category || sessionCategory(w);
  const sid = upsertSession(w, editor.source, editor.id);
  if (!editor.id && routineDayPending != null) { afterCreate(sid); renderAll(); return; }
  showView(editor.back);
  renderAll();
  openSessionSheet({ sid: editor.id, eid: editor.eid });
  toast('Session updated');
}


/* =========================================================
   16. SYSTEM: model manager, equipment, preferences
   ========================================================= */

/** Accent for the athlete stage (and the 2D fallback): the workout highlight colour. */
function applyHoloColor() {
  document.documentElement.style.setProperty('--holo-c', (HI_COLORS[profile.look.hi] || HI_COLORS.cyan).c);
}

const ACC_SLOTS = ['accHead', 'accEyes', 'accEars', 'accNeck', 'accWrist', 'accHands', 'accWaist', 'accKnees'];
function renderLookEditor() {
  const L = profile.look;
  ACC_SLOTS.forEach(k => {
    $('#acc-' + k).innerHTML = LOOK_OPTIONS[k].map(([v, label]) =>
      `<button class="chip-opt" data-look="${k}" data-v="${v}" aria-pressed="${(L[k] || 'none') === v}">${label}</button>`).join('');
  });
  $('#acc-color').innerHTML = Object.entries(ACC_COLORS).map(([k, c]) =>
    `<button class="swatch" data-look="accColor" data-v="${k}" aria-pressed="${(L.accColor || 'black') === k}" aria-label="${c.name} accessories"><i style="background:radial-gradient(circle at 35% 30%, color-mix(in srgb, ${c.c} 60%, #fff), ${c.c} 62%)"></i>${c.name}</button>`).join('');
  const anyAcc = ACC_SLOTS.some(k => L[k] && L[k] !== 'none');
  $('#acc-clear').hidden = !anyAcc;
  $('#look-frame').innerHTML = LOOK_OPTIONS.frame.map(([k, label]) =>
    `<button class="seg-btn${L.frame === k ? ' active' : ''}" data-look="frame" data-v="${k}">${label}</button>`).join('');
  $('#look-hair').innerHTML = LOOK_OPTIONS.hair.map(([k, label]) =>
    `<button class="chip-opt" data-look="hair" data-v="${k}" aria-pressed="${L.hair === k}">${label}</button>`).join('');
  $('#look-beard').innerHTML = LOOK_OPTIONS.beard.map(([k, label]) =>
    `<button class="chip-opt" data-look="beard" data-v="${k}" aria-pressed="${L.beard === k}">${label}</button>`).join('');
  $('#look-bottoms').innerHTML = LOOK_OPTIONS.bottoms.map(([k, label]) =>
    `<button class="chip-opt" data-look="bottoms" data-v="${k}" aria-pressed="${L.bottoms === k}">${label}</button>`).join('');
  $('#look-outfit').innerHTML = Object.entries(OUTFITS).map(([k, o]) =>
    `<button class="swatch" data-look="outfit" data-v="${k}" aria-pressed="${L.outfit === k}" aria-label="${o.name} outfit"><i style="background:linear-gradient(180deg, ${o.shirt} 0 50%, ${o.pants} 50% 85%, ${o.shoes} 85%)"></i>${o.name}</button>`).join('');
  $('#look-top').innerHTML = LOOK_OPTIONS.top.map(([k, label]) =>
    `<button class="chip-opt" data-look="top" data-v="${k}" aria-pressed="${L.top === k}">${label}</button>`).join('');
  $('#top-group').hidden = L.frame === 'f'; // the female athlete always wears a top
  $('#beard-group').hidden = L.frame === 'f';
  $('#look-haircolor').innerHTML = Object.entries(HAIR_COLORS).map(([k, c]) =>
    `<button class="swatch${c.fx ? ' fx' : ''}" data-look="hairColor" data-v="${k}" aria-pressed="${L.hairColor === k}" aria-label="${c.name} hair"><i style="background:radial-gradient(circle at 35% 30%, color-mix(in srgb, ${c.c} 55%, #fff), ${c.c} 60%)"></i>${c.name}</button>`).join('');
  $('#haircolor-group').hidden = L.hair === 'none';
  const sw = fx => Object.entries(HOLO_COLORS).filter(([, c]) => !!c.fx === fx).map(([k, c]) =>
    `<button class="swatch" data-look="color" data-v="${k}" aria-pressed="${L.color === k}" aria-label="${c.name} skin"><i style="background:radial-gradient(circle at 35% 30%, ${c.hi}, ${c.c} 70%)"></i>${c.name}</button>`).join('');
  $('#look-color').innerHTML = sw(false);
  $('#look-color-fx').innerHTML = sw(true);
  const cs = $('#look-skin-custom'), cw = $('#look-skin-custom-wrap');
  cs.value = L.skinHex || '#7FD9B5';
  cw.setAttribute('aria-pressed', String(L.color === 'custom'));
  $('#look-hi').innerHTML = Object.entries(HI_COLORS).map(([k, c]) =>
    `<button class="swatch" data-look="hi" data-v="${k}" aria-pressed="${L.hi === k}" aria-label="${c.name} highlight"><i style="background:radial-gradient(circle at 35% 30%, #fff, ${c.c} 55%, #080606)"></i>${c.name}</button>`).join('');
  $('#look-depth').value = L.depth;
  syncAthlete();
}

function setLook(key, value) {
  profile.look = { ...profile.look, [key]: value };
  if (key === 'frame' && value === 'f') profile.look.beard = 'none';
  saveProfile();
  applyHoloColor();
  renderLookEditor();
  renderHome();
}

/* =========================================================
   15b. ABOUT YOU, FITNESS BASELINE & PHYSIQUE
   ========================================================= */

const CONDITIONS = [
  ['none', 'No limitations'],
  ['knee', 'Knee pain or injury'],
  ['back', 'Lower-back pain'],
  ['shoulder', 'Shoulder pain or injury'],
  ['wheelchair', 'Wheelchair user'],
  ['arms', 'Limited use of arms or hands'],
  ['heart', 'Heart or lung condition'],
  ['pregnant', 'Pregnant'],
  ['other', 'Other'],
];

/** Movements to leave out for each condition (matched against exercise names and tags). */
const AVOID = {
  knee: { re: /jump|lunge|split squat|pistol|burpee|step-?up|skater|high knees|box|sprint|tuck/i },
  back: { re: /deadlift|rdl|good morning|bent-?over|sit-?up|russian twist|superman|v-?up|toes to bar|burpee|swing|clean|snatch/i },
  shoulder: { re: /overhead|military|pike|handstand|dip|upright row|pull-?up|chin-?up|arnold|push press|snatch|y-t raise|thruster/i },
  wheelchair: { re: /squat|lunge|deadlift|rdl|step|jump|calf|bridge|thrust|run|march|plank|burpee|jack|mountain|skater|high knees|swing|carry|good morning/i, tags: ['lower', 'cardio'] },
  arms: { re: /push-?up|plank|dip|hang|carry|pull-?up|chin-?up|press|row|curl|burpee|mountain|bear/i, tags: ['upper'] },
  heart: { re: /burpee|sprint|jump|thruster|tuck|max/i, rpe: 6 },
  wrist: { re: /push-?up|plank|handstand|bear crawl|burpee|climber|curl|\bclean\b|snatch|front squat|dip/i },
  // stricter lists for something that hurt this week
  sore_knee: { re: /squat|lunge|leg press|leg ext|step|jump|jack|\brun|sprint|burpee|skater|high knees|box|wall sit|pistol|thruster|climber|wall ball|cossack|hop|skip|clean|snatch/i },
  sore_back: { re: /deadlift|rdl|good morning|bent|row\b(?!.*(seated|chest))|sit-?up|crunch|russian|twist|superman|v-?up|toes to bar|burpee|swing|clean|snatch|back squat|front squat|goblet|carry|leg raise|hyper|chop/i },
  sore_shoulder: { re: /overhead|press|push-?up|pike|handstand|dip|upright|pull-?up|chin-?up|snatch|raise|fly|thruster|burpee|plank|hang|bear|jack/i },
  pregnant: { re: /crunch|sit-?up|v-?up|russian twist|jump|burpee|deadlift|leg raise|hollow|toes to bar|flutter/i, rpe: 6 },
};

const activeConditions = () => [...new Set([...(profile.body?.conditions || []), ...painNow().map(x => (AVOID['sore_' + x] ? 'sore_' + x : x))])].filter(c => AVOID[c]);   // your profile, plus anything that hurt this week
/** True when an exercise suits the athlete's physical conditions. */
function safeFor(item) {
  const name = item.n || item.name || '';
  return activeConditions().every(c => {
    const r = AVOID[c];
    return !(r.re && r.re.test(name)) && !(r.tags && (item.t || []).some(t => r.tags.includes(t)));
  });
}
/** Highest effort any condition allows (10 = no cap). */
const rpeCap = () => Math.min(10, ...activeConditions().map(c => AVOID[c].rpe || 10));

const isLbs = () => profile.unit === 'lbs';
const KG_PER_LB = 0.45359237;
const num = v => (v === '' || v == null || Number.isNaN(+v) ? null : +v);

/** Write the saved values into the form (in the current unit). */
function fillBodyForm() {
  const B = profile.body, F = profile.baseline;
  $('#b-age').value = B.age ?? '';
  $('#b-sex').value = B.sex || '';
  const lbs = isLbs();
  $('#b-height-imperial').hidden = !lbs;
  $('#b-height').closest('.field').hidden = lbs;
  $('#b-weight-label').textContent = `Weight (${lbs ? 'lbs' : 'kg'})`;
  $$('.u-lift').forEach(s => { s.textContent = s.textContent.replace(/\((kg|lbs)\)/, `(${lbs ? 'lbs' : 'kg'})`); });
  if (B.heightCm) {
    $('#b-height').value = Math.round(B.heightCm);
    const inches = B.heightCm / 2.54;
    $('#b-ft').value = Math.floor(inches / 12);
    $('#b-in').value = Math.round(inches % 12);
  } else { $('#b-height').value = ''; $('#b-ft').value = ''; $('#b-in').value = ''; }
  $('#b-weight').value = B.weightKg ? (lbs ? Math.round(B.weightKg / KG_PER_LB) : Math.round(B.weightKg * 10) / 10) : '';
  $('#b-note').value = B.conditionNote || '';
  renderConditions();
  const kgOut = v => (v == null ? '' : lbs ? Math.round(v / KG_PER_LB) : v);
  $('#f-pushups').value = F.pushups ?? '';
  $('#f-squats').value = F.squats ?? '';
  $('#f-pullups').value = F.pullups ?? '';
  $('#f-plank').value = F.plank ?? '';
  $('#f-squatkg').value = kgOut(F.squatKg);
  $('#f-benchkg').value = kgOut(F.benchKg);
  $('#f-deadkg').value = kgOut(F.deadliftKg);
  $('#f-jog').value = F.jogMin ?? '';
  $('#f-sprint').value = F.sprint100 ?? '';
  $('#f-rhr').value = F.restingHR ?? '';
  renderPhysique();
}

function renderConditions() {
  const sel = profile.body.conditions || [];
  $('#b-conditions').innerHTML = CONDITIONS.map(([k, label]) =>
    `<button class="chip-opt" data-cond="${k}" aria-pressed="${sel.includes(k)}">${label}</button>`).join('');
  $('#b-note-wrap').hidden = !sel.length || (sel.length === 1 && sel[0] === 'none');
}

/** Read the form into the profile (stored in metric). */
function readBodyForm() {
  const lbs = isLbs();
  const B = profile.body, F = profile.baseline;
  B.age = num($('#b-age').value);
  B.sex = $('#b-sex').value || null;
  if (lbs) {
    const ft = num($('#b-ft').value), inch = num($('#b-in').value) ?? 0;
    B.heightCm = ft != null ? Math.round((ft * 12 + inch) * 2.54) : null;
  } else B.heightCm = num($('#b-height').value);
  const w = num($('#b-weight').value);
  B.weightKg = w == null ? null : lbs ? Math.round(w * KG_PER_LB * 10) / 10 : w;
  B.conditionNote = $('#b-note').value.trim();
  const kgIn = v => { const n = num(v); return n == null ? null : lbs ? Math.round(n * KG_PER_LB * 2) / 2 : n; };
  F.pushups = num($('#f-pushups').value);
  F.squats = num($('#f-squats').value);
  F.pullups = num($('#f-pullups').value);
  F.plank = num($('#f-plank').value);
  F.squatKg = kgIn($('#f-squatkg').value);
  F.benchKg = kgIn($('#f-benchkg').value);
  F.deadliftKg = kgIn($('#f-deadkg').value);
  F.jogMin = num($('#f-jog').value);
  F.sprint100 = num($('#f-sprint').value);
  F.restingHR = num($('#f-rhr').value);
}

/** Missing required fields (ids), highlighting them when `mark` is set. */
function bodyMissing(mark = false) {
  const B = profile.body, F = profile.baseline;
  const miss = [];
  if (!(B.age >= 13 && B.age <= 100)) miss.push('b-age');
  if (!B.sex) miss.push('b-sex');
  if (!(B.heightCm >= 100 && B.heightCm <= 230)) miss.push(isLbs() ? 'b-ft' : 'b-height');
  if (!(B.weightKg >= 25 && B.weightKg <= 300)) miss.push('b-weight');
  if (!(B.conditions || []).length) miss.push('b-conditions');
  const wheel = (B.conditions || []).includes('wheelchair'), arms = (B.conditions || []).includes('arms');
  if (F.pushups == null && !arms) miss.push('f-pushups');
  if (F.squats == null && !wheel) miss.push('f-squats');
  if (F.plank == null && !wheel && !arms) miss.push('f-plank');
  if (F.jogMin == null && !wheel) miss.push('f-jog');
  if (mark) {
    $$('#body-cards .invalid').forEach(x => x.classList.remove('invalid'));
    miss.forEach(id => { const n = $(`#${id}`); (n.closest('.field') || n.closest('.opt-group')).classList.add('invalid'); });
  }
  return miss;
}
const profileComplete = () => bodyMissing().length === 0;

/**
 * Physique from the athlete's details: BMI, estimated body fat (Deurenberg, adjusted for strength),
 * strength / stamina / speed scores (0–1), training level, and the avatar's body-shape morphs.
 */
/* Level → physique (levels 1–250). Interpolated, so every level looks different. */
const PHYS_MUSCLE = [[1, 0], [25, 0.1], [50, 0.35], [75, 0.65], [100, 0.95], [150, 1.3], [200, 1.62], [250, 1.9]];
const PHYS_THIN = [[1, 0.7], [25, 0.3], [45, 0], [250, 0]];
const PHYS_MASS = [[1, 0], [75, 0], [100, 0.15], [150, 0.45], [200, 0.85], [250, 1.25]];
const PHYS_LEAN = [[1, 0], [60, 0], [100, 0.25], [150, 0.45], [200, 0.6], [250, 0.75]];
const PHYS_STAGES = [[1, 'Untrained'], [25, 'Beginner'], [50, 'Average'], [75, 'Fit'], [100, 'Athletic'], [125, 'Strong'], [150, 'Muscular'], [175, 'Powerful'], [200, 'Jacked'], [225, 'Titan'], [245, 'Peak human']];
function physCurve(tb, lv) {
  const x = clamp(lv, 1, 250);
  for (let i = 1; i < tb.length; i++) if (x <= tb[i][0]) { const [a0, v0] = tb[i - 1], [a1, v1] = tb[i]; return v0 + (v1 - v0) * (x - a0) / (a1 - a0); }
  return tb[tb.length - 1][1];
}

function computePhysique() {
  const B = profile.body, F = profile.baseline;
  if (!B.sex || !B.heightCm || !B.weightKg || !B.age) return null;
  const male = B.sex === 'male', bw = B.weightKg, h = B.heightCm / 100;
  const bmi = bw / (h * h);
  const L = computeLevels(F, B);
  const strength = L.strength != null ? L.strength / 100 : null;
  const stamina = L.stamina != null ? L.stamina / 100 : null;
  const speed = L.speed != null ? L.speed / 100 : null;
  const avg = arr => { const a = arr.filter(v => v != null); return a.length ? a.reduce((s, v) => s + v, 0) / a.length : null; };
  const fitness = avg([strength, strength, stamina, speed]) ?? 0.35;
  let fat = 1.2 * bmi + 0.23 * B.age - 10.8 * (male ? 1 : 0) - 5.4 - (strength ?? 0) * 5;
  fat = clamp(fat, male ? 5 : 12, 50);
  const navy = navyBodyFat(B);
  if (navy != null) fat = navy;
  const typical = male ? 18 : 26;
  const level = fitness < 0.45 ? 'beginner' : fitness < 0.68 ? 'intermediate' : 'advanced';
  // physique follows your levels: every level is a little bigger and leaner than the one before
  const sL = L.strength ?? L.overall ?? 35, oL = L.overall ?? sL;
  const lean = physCurve(PHYS_LEAN, oL);
  const morph = {
    muscleUp: physCurve(PHYS_MUSCLE, sL),
    muscleDown: physCurve(PHYS_THIN, sL),
    growth: physCurve(PHYS_MASS, sL),
    weightUp: clamp((fat - typical) / 18, 0, 1) * (1 - lean),
    weightDown: Math.max(clamp((typical - fat) / 10, 0, 1) * 0.8, lean),
    age: clamp((B.age - 30) / 55, 0, 0.8),
  };
  const stage = PHYS_STAGES.filter(s => sL >= s[0]).pop();
  const next = PHYS_STAGES.find(s => s[0] > sL);
  return { bmi, fat, strength, stamina, speed, fitness, level, morph, levels: L, stage: stage[1], nextStage: next && { at: next[0], name: next[1] } };
}

function renderPhysique() {
  const p = computePhysique(), box = $('#physique');
  box.hidden = !p;
  if (!p) return;
  const L = p.levels, B = profile.body;
  const who = `${B.age}-year-old ${B.sex === 'female' ? 'women' : 'men'}`;
  const lvl = (name, v) => v == null ? '' : `<div class="ph-bar"><span>${name}</span><i style="--v:${(v / MAX_LEVEL * 100).toFixed(1)}%"></i><em>Lv ${v}</em></div>`;
  const rows = Object.keys(NORMS).filter(k => L.tests[k].value != null).map(k => {
    const t = L.tests[k], bw = B.weightKg;
    const est = (NORMS[k].src === 'estimate') ? '*' : '', recEst = NORMS[k].rEst && NORMS[k].rEst.includes(B.sex === 'female' ? 'f' : 'm') ? '*' : '';
    return `<tr><td>${NORMS[k].label}</td><td>${fmtValue(k, t.value, profile.unit, bw)}</td><td>${fmtValue(k, t.avg, profile.unit, bw)}${est}</td><td class="ph-rec">${fmtValue(k, t.record, profile.unit, bw)}${recEst}</td><td><b>${t.level}</b></td></tr>`;
  }).join('');
  box.innerHTML = `
    <div class="ph-head"><span class="label">Fitness level</span><b class="ph-big">${L.overall ?? '—'}<small>/${MAX_LEVEL}</small></b><span class="ph-band">${levelBand(L.overall)}</span></div>
    ${lvl('Strength', L.strength)}${lvl('Stamina', L.stamina)}${lvl('Speed', L.speed)}
    <table class="ph-table"><thead><tr><th>Test</th><th>You</th><th>Avg, ${who}</th><th>Lv 250</th><th>Lv</th></tr></thead><tbody>${rows}</tbody></table>
    <div class="ph-stage"><span class="label">Physique</span><b>${p.stage}</b><small>${p.nextStage ? `next: ${p.nextStage.name} at strength Lv ${p.nextStage.at}` : 'maxed out'}</small></div>
    <div class="ph-row" style="margin-top:12px"><span>BMI</span><b>${p.bmi.toFixed(1)}</b></div>
    <div class="ph-row"><span>Estimated body fat</span><b>${Math.round(p.fat)}%</b></div>
    <details class="ph-help"><summary>What do the levels mean?</summary>
      <p><b>Level 50</b> is the average person your age and sex. <b>Level 75</b> is clearly fit (the "good–excellent" line in published fitness norms). <b>Level 100</b> is elite for your age and sex: competition-athlete standard, roughly the top 0.1%. For a 25-year-old man that's about 80 push-ups, 25 pull-ups, a 5-minute plank, an 11 s 100 m and a squat of 2.8× bodyweight.</p>
      <p>Above 100 it keeps going: <b>150</b> is national-class, <b>200</b> world-class, and <b>Level 250</b> is the best ever recorded for your sex, adjusted to your age: the "Lv 250" column. Each level past 100 is the same percentage jump, so the climb gets steeper the higher you go.</p>
      <p><b>Your physique follows your strength level.</b> Every level is a little more muscular and leaner than the last: Untrained, Beginner, Average, Fit, Athletic (100), Strong, Muscular (150), Powerful, Jacked (200), Titan, and Peak human at the very top.</p>
      <p>Averages come from published norms (ACSM push-ups, ACE squats, plank studies, national heart-rate data, powerlifting data). * marks estimates where no good data exist. Level 250 comes from world records (Guinness, World Athletics, powerlifting and ultrarunning records). Your levels rise automatically when you beat your baseline in a workout.</p>
    </details>`;
}

/** Completed sets prove at least that much: raise the baseline (and so the levels) when a workout beats it. */
function raiseBaseline(w, log) {
  const F = profile.baseline, before = JSON.stringify(F);
  const up = (k, v) => { if (v > 0 && (F[k] == null || v > F[k])) F[k] = Math.round(v * 10) / 10; };
  log.forEach(e => {
    const n = (w.exercises[e.ei] || {}).name || '';
    if (/^push-?up$/i.test(n)) up('pushups', e.reps);
    else if (/^pull-?up$|^chin-?up$/i.test(n)) up('pullups', e.reps);
    else if (/^(bodyweight |air )?squats?$/i.test(n)) up('squats', e.reps);
    else if (/plank/i.test(n)) up('plank', e.secs);
    else if (e.kg && e.reps && e.reps <= 12) {
      const est = e.kg * (1 + e.reps / 30); // Epley one-rep-max estimate
      if (/barbell back squat|^back squat|^barbell squat/i.test(n)) up('squatKg', est);
      else if (/barbell bench|^bench press/i.test(n)) up('benchKg', est);
      else if (/^(barbell |conventional )?deadlift/i.test(n)) up('deadliftKg', est);
    }
  });
  if (JSON.stringify(F) !== before) { saveProfile(); fillBodyForm(); toast('New personal best: your levels went up.'); }
}

/** Push sex + physique to the 3D athlete. */
function syncBodyToAthlete() {
  const p = computePhysique();
  const frame = profile.body.sex === 'female' ? 'f' : profile.body.sex === 'male' ? 'm' : profile.look.frame;
  if (frame !== profile.look.frame) { profile.look.frame = frame; if (frame === 'f') profile.look.beard = 'none'; saveProfile(); }
  athlete.update({ look: profile.look, physique: p ? p.morph : null });
}

function onBodyChange() {
  readBodyForm();
  const p = computePhysique();
  if (p && profile.baseline.autoLevel !== false) profile.level = p.level;
  saveProfile();
  renderPhysique();
  syncBodyToAthlete();
  if ($('#onboard').hidden === false) $('#onboard-err').textContent = '';
  const lv = $('[data-pf="level"]'); if (lv) lv.value = profile.level;
}

function bindBody() {
  fillBodyForm();
  $('#body-cards').addEventListener('input', e => { if (e.target.matches('input, select')) { (e.target.closest('.field') || {}).classList?.remove('invalid'); onBodyChange(); } });
  $('#body-cards').addEventListener('change', e => { if (e.target.matches('select')) onBodyChange(); });
  $('#b-conditions').addEventListener('click', e => {
    const b = e.target.closest('[data-cond]');
    if (!b) return;
    let sel = profile.body.conditions || [];
    const k = b.dataset.cond;
    if (k === 'none') sel = sel.includes('none') ? [] : ['none'];
    else { sel = sel.filter(x => x !== 'none'); sel = sel.includes(k) ? sel.filter(x => x !== k) : [...sel, k]; }
    profile.body.conditions = sel;
    $('#b-conditions').closest('.opt-group').classList.remove('invalid');
    renderConditions();
    onBodyChange();
  });
  $('[data-pf="level"]').addEventListener('change', () => { profile.baseline.autoLevel = false; saveProfile(); });
  $('#onboard-done').addEventListener('click', () => {
    readBodyForm();
    const miss = bodyMissing(true);
    if (miss.length) {
      $('#onboard-err').textContent = `Please fill in the ${miss.length} highlighted field${miss.length > 1 ? 's' : ''}.`;
      const first = $(`#${miss[0]}`); (first.closest('.card') || first).scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    closeOnboarding();
  });
}

/** Full-screen setup until the required details are in. Reuses the Profile form. */
function openOnboarding() {
  $('#onboard-slot').append($('#body-cards'));
  $('#onboard').hidden = false;
  document.body.classList.add('onboarding');
}
function closeOnboarding() {
  $('#view-profile').prepend($('#body-cards'));
  $('#onboard').hidden = true;
  document.body.classList.remove('onboarding');
  syncBodyToAthlete();
  saveProfile();
  renderHome();          // body fat, levels and the header update straight away (no reload needed)
  renderHeaderPills();
  toast('Profile saved. Your athlete is shaped to you.');
}

function bindSystem() {
  renderLookEditor();
  $('.athlete-opts').addEventListener('click', e => {
    const b = e.target.closest('[data-look]');
    if (b) setLook(b.dataset.look, b.dataset.v);
  });
  $('#look-depth').addEventListener('input', e => {
    profile.look.depth = +e.target.value;
    saveProfile();
    athlete.update({ look: profile.look });
  });
  $('#look-depth').addEventListener('change', () => renderHome());
  $$('[data-looktab]').forEach(b => b.addEventListener('click', () => {
    $$('[data-looktab]').forEach(x => x.classList.toggle('active', x === b));
    ['body', 'acc', 'voice'].forEach(t => { $('#look-pane-' + t).hidden = b.dataset.looktab !== t; });
    if (b.dataset.looktab === 'voice') { renderVoiceList(); preloadAllVoices(); }
  }));
  $('#voice-list').addEventListener('click', e => {
    const p = e.target.closest('[data-coach-play]');
    if (p) { previewCoach(p.dataset.coachPlay); return; }
    const b = e.target.closest('[data-coach]'); if (!b) return;
    profile.coachVoice = b.dataset.coach; saveProfile(); renderVoiceList(); warmVoice(charOf());
    previewCoach(b.dataset.coach);
    toast(`Coach voice: ${COACH_VOICES[b.dataset.coach].name}`);
  });
  $('#studio-btn').addEventListener('click', openStudio);
  $('#studio-close').addEventListener('click', closeStudio);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && studioOpen) closeStudio(); });
  $('#acc-clear').addEventListener('click', () => {
    ACC_SLOTS.forEach(k => { profile.look[k] = 'none'; });
    saveProfile(); renderLookEditor(); renderHome(); athlete.update({ look: profile.look });
    toast('Accessories removed');
  });
  const skinPick = $('#look-skin-custom');
  skinPick.addEventListener('input', e => { // live preview while dragging the picker
    profile.look = { ...profile.look, color: 'custom', skinHex: e.target.value };
    athlete.update({ look: profile.look });
  });
  skinPick.addEventListener('change', e => {
    profile.look = { ...profile.look, color: 'custom', skinHex: e.target.value };
    saveProfile(); renderLookEditor(); renderHome();
  });

  const list = $('#equip-list');
  EQUIPMENT.forEach(([id, label]) => {
    const lab = el('label', 'check');
    const cb = el('input');
    cb.type = 'checkbox';
    cb.value = id;
    cb.checked = profile.equipment.includes(id);
    cb.addEventListener('change', () => {
      profile.equipment = $$('#equip-list input:checked').map(i => i.value);
      $('#equip-other-wrap').hidden = !profile.equipment.includes('other');
      saveProfile();
    });
    lab.append(cb, el('span', null, label));
    list.append(lab);
  });
  $('#equip-other-wrap').hidden = !profile.equipment.includes('other');
  $('#equip-other').value = profile.equipOther || '';
  $('#equip-other').addEventListener('input', e => { profile.equipOther = e.target.value.trim(); saveProfile(); });
  bindBody();

  $('#btn-clock')?.addEventListener('click', openClockSheet);
  $('#rw-alarms')?.addEventListener('click', () => {
    if (!isNative()) return openClockSheet();
    const st = NATIVE.st;
    toast(st && st.allowed ? `Real alarms are on: ${st.count} set. They follow your routine by themselves.` : 'Alarms are off. Turn them on in Profile.');
  });
  renderAALink();
  if (isNative()) ['#btn-clock', '#btn-push'].forEach(q => { const b = $(q); if (b) b.hidden = true; });
  document.addEventListener('click', e => {
    const b = e.target.closest('#aa-link [data-aa]'); if (!b) return;
    e.preventDefault();
    if (b.dataset.aa === 'nallow') nativePost({ type: 'allow' });
    else if (b.dataset.aa === 'ntest') { nativePost({ type: 'test' }); toast('Alarm set for one minute from now.'); }
    else if (b.dataset.aa === 'connect') aaConnect(); else if (b.dataset.aa === 'off') aaDisconnect(); else openAATutorial();
  });
  $('#btn-test-alarm')?.addEventListener('click', () => { unlockAudio(); window.AgonAlarm.ring(todaysSchedule()[0]?.title || 'your workout'); });
  $$('[data-pf]').forEach(input => {
    const key = input.dataset.pf;
    if (input.type === 'checkbox') input.checked = !!profile[key];
    else input.value = profile[key];
    const handler = () => {
      let v;
      if (input.type === 'checkbox') v = input.checked;
      else if (input.type === 'number' || input.type === 'range') v = Number(input.value);
      else v = input.value;
      if (key === 'duration') v = clamp(v || 45, 1, 300);
      if (key === 'getReady') v = clamp(v || 0, 0, 60);
      if (key === 'tempo') v = clamp(v || 3.5, 2, 8);
      profile[key] = v;
      saveProfile();
      if (key === 'model' && ai.state !== 'loading') setAIState(isLoaded() ? 'ready' : (ai.gpu && ai.gpu.ok ? 'idle' : 'nogpu'), ai.gpu && ai.gpu.reason);
      if (key === 'wakeLock' && !v && player.running) setWakeLock(false);
      if (key === 'voice') renderVoiceBtn();
      if (key === 'unit') fillBodyForm();                 // boxes and labels follow the new unit at once (before anyone edits them)
      if (key === 'unit' || key === 'tempo') renderAll();
    };
    input.addEventListener('change', handler);
    if (input.type === 'range') input.addEventListener('input', handler);
  });

  $('#btn-test-voice').addEventListener('click', () => {
    unlockAudio();
    sounds.tick();
    setTimeout(sounds.go, 450);
    say(LINES.ready(charOf(), { name: 'Incline dumbbell press', sets: 3, value: 10, timed: false, load: { val: 20, each: true }, unit: profile.unit === 'lbs' ? 'kg' : 'kg', rpe: 8, cues: true }), { force: true });
  });
  $('#btn-init-ai').addEventListener('click', () => initAI());
  $('#aib-btn').addEventListener('click', () => initAI());
  $('#btn-persist').addEventListener('click', async () => {
    const ok = await requestPersistence();
    toast(ok ? 'Storage protected' : 'The browser declined. Installing the app to your home screen usually allows it.');
    refreshStorage();
  });

}

/* =========================================================
   16b. ACCOUNT: sign-in that remembers you, username, profile picture
   ========================================================= */
// your own photo, else a saved copy of the account photo (works offline), else the online account photo
const picFor = a => a.photo || (a.photoCache && a.photoCacheFor === a.photoUrl ? a.photoCache : null) || a.photoUrl || null;
/** A picture that turns into your initial if it can't load (offline, expired link…), never a broken "?" */
function picHTML(src, a) {
  const ini = esc(initials(a.username || 'A'));
  return `<img src="${esc(src)}" alt="" onerror="this.outerHTML='<span>${ini.replace(/'/g, '')}</span>';this.parentElement&&this.parentElement.classList.remove('has-img')">`;
}
function paintPic(el, a) {
  const src = picFor(a);
  el.innerHTML = src ? picHTML(src, a) : `<span>${esc(initials(a.username || 'A'))}</span>`;
  el.classList.toggle('has-img', !!src);
}
/** Keep a small copy of the account photo on the phone so it shows offline too. */
let caching = false;
function cacheAccountPhoto() {
  const a = account.get();
  if (caching || a.photo || !a.photoUrl || a.photoCacheFor === a.photoUrl || !navigator.onLine) return;
  caching = true;
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    try {
      const c = document.createElement('canvas'); c.width = c.height = 128;
      const k = Math.max(128 / img.naturalWidth, 128 / img.naturalHeight), w = img.naturalWidth * k, h = img.naturalHeight * k;
      c.getContext('2d').drawImage(img, (128 - w) / 2, (128 - h) / 2, w, h);
      account.set({ photoCache: c.toDataURL('image/jpeg', 0.85), photoCacheFor: a.photoUrl });
    } catch { /* the photo host doesn't allow copies: keep using the online one */ }
    caching = false;
  };
  img.onerror = () => { caching = false; };
  img.src = a.photoUrl;
}
function renderAccount() {
  cacheAccountPhoto();
  const a = account.get(), c = clerkInstance(), signedIn = !!(c && c.user) || (!!a.signedIn && !navigator.onLine);
  paintPic($('#me-pic'), a); paintPic($('#acct-pic'), a);
  // the Profile tab shows your picture once you have one
  const tab = $('.tab[data-goto=profile]');
  const old = tab.querySelector('.tab-pic');
  if (picFor(a)) { (old || tab.insertBefore(Object.assign(document.createElement('span'), { className: 'tab-pic' }), tab.firstChild)).innerHTML = picHTML(picFor(a), a); tab.classList.add('has-pic'); }
  else { if (old) old.remove(); tab.classList.remove('has-pic'); }
  $('#acct-name').textContent = a.username || 'Athlete';
  $('#acct-sub').textContent = signedIn ? (a.email ? `Signed in · ${a.email}` : 'Signed in') : authEnabled() ? 'Not signed in · saved on this device' : 'Saved on this device';
  if (document.activeElement !== $('#acct-username')) $('#acct-username').value = a.username || '';
  $('#acct-remove-photo').hidden = !picFor(a);
  $('#acct-signout').hidden = !signedIn;
  $('#acct-signin').hidden = signedIn || !authEnabled();
}
let gateMode = 'in';
function openGate() {
  const c = clerkInstance(); if (!c) return;
  $('#auth-gate').hidden = false;
  document.body.classList.add('gated');
  mountAuthForm($('#auth-form'), gateMode);
}
function closeGate() {
  $('#auth-gate').hidden = true;
  document.body.classList.remove('gated');
  renderAccount();
  const a = account.get();
  if (a.username) toast(`Welcome, ${a.username}`);
}
async function startAuth() {
  renderAccount();
  account.onChange(renderAccount);
  $('#me-btn').addEventListener('click', () => showView('profile'));
  $('#acct-save').addEventListener('click', async () => {
    const v = $('#acct-username').value.trim();
    if (!v) { toast('Type a username first'); return; }
    const r = await saveUsername(v);
    toast(r.synced ? 'Username saved to your account' : 'Username saved');
    renderHome();
  });
  $('#acct-username').addEventListener('keydown', e => { if (e.key === 'Enter') $('#acct-save').click(); });
  $('#acct-file').addEventListener('change', async e => {
    const f = e.target.files && e.target.files[0]; e.target.value = '';
    if (!f) return;
    try { const r = await savePhoto(f); toast(r.synced ? 'Profile picture saved to your account' : 'Profile picture saved'); }
    catch (err) { toast(err.message || 'Could not use that picture'); }
  });
  armConfirm($('#acct-remove-photo'), 'Tap again', async () => { await removePhoto(); toast('Photo removed'); });
  armConfirm($('#acct-signout'), 'Tap again to sign out', async () => { await signOut(); renderAccount(); if (clerkInstance()) openGate(); });
  $('#acct-signin').addEventListener('click', async () => { const c = await loadClerk(); if (c) openGate(); else toast('Connect to the internet to sign in'); });
  $$('[data-authmode]').forEach(b => b.addEventListener('click', () => {
    gateMode = b.dataset.authmode;
    $$('[data-authmode]').forEach(x => x.classList.toggle('active', x === b));
    $('#auth-title').textContent = gateMode === 'up' ? 'Create your account' : 'Welcome back';
    mountAuthForm($('#auth-form'), gateMode);
  }));
  if (!authEnabled()) return;
  const c = await loadClerk();
  if (!c) { renderAccount(); return; } // offline / blocked: a remembered user (or a guest) carries on
  c.addListener(({ user }) => { if (user) { syncFromClerk(user); if (!$('#auth-gate').hidden) closeGate(); } renderAccount(); });
  if (c.user) { syncFromClerk(c.user); renderAccount(); return; } // remembered: straight in
  openGate();
}

/* =========================================================
   16c. COACH LAB: nutrition, recovery, best exercises, coach chat (offline)
   ========================================================= */

const lab = { tab: 'fuel', muscle: 'chest', busy: false };
const KIND_OF = { cardio: 'conditioning', mobility: 'mobility' };

/** Sessions on a date (planned or done) as { minutes, kind } for the fuel planner. */
function trainingOn(date) {
  return eventsOn(date).map(e => findSession(e.sid)).filter(Boolean)
    .map(s => ({ minutes: estimateMinutes(s.w), kind: KIND_OF[sessionCategory(s.w)] || 'strength', title: s.w.session_title }));
}
/** Completed sessions in the last 28 days with sets per region. */
function recentTraining() {
  const today = localDate();
  return getEvents().filter(e => e.done && e.date <= today && daysBetween(e.date, today) < 28).map(e => {
    const s = findSession(e.sid); if (!s) return null;
    const regions = { push: 0, pull: 0, lower: 0, core: 0 };
    let rpe = 0, n = 0;
    s.w.exercises.forEach(ex => {
      const g = muscleGroup(ex);
      if (regions[g] != null) regions[g] += ex.sets || 0;
      else if (g === 'cardio') { regions.lower += (ex.sets || 0) * 0.5; regions.core += (ex.sets || 0) * 0.3; }
      if (ex.difficulty_rpe) { rpe += ex.difficulty_rpe; n++; }
    });
    return { daysAgo: daysBetween(e.date, today), minutes: estimateMinutes(s.w), rpe: n ? rpe / n : 7, regions };
  }).filter(Boolean);
}
const labConditions = () => (profile.body.conditions || []).filter(c => c !== 'none');
const labNutrition = () => nutritionPlan({ ...profile.body, goal: profile.goal, diet: profile.diet, training: trainingOn(localDate()), conditions: labConditions() });
const labRecovery = () => recoveryPlan({ sessions: recentTraining(), streak: getStats().streak, goal: profile.goal, age: profile.body.age, conditions: labConditions() });
const labAdvisor = muscle => bestExercises({ muscle, goal: profile.goal, equipment: profile.equipment, conditions: labConditions(), level: profile.level });

function renderLab() {
  if ($('#lab-goals')) $('#lab-goals').innerHTML = Object.entries(COACH_GOALS).map(([k, g]) =>
    `<button class="chip-opt" data-labgoal="${k}" aria-pressed="${k === profile.goal}">${esc(g.label)}</button>`).join('');
  $$('[data-labtab]').forEach(b => b.classList.toggle('active', b.dataset.labtab === lab.tab));
  ['fuel', 'recover', 'moves', 'posture', 'chat'].forEach(t => { $('#lab-' + t).hidden = t !== lab.tab; });
  ({ fuel: renderFuel, recover: renderRecover, moves: renderMoves, posture: renderPosture, chat: renderChat })[lab.tab]();
}

function renderFuel() {
  const n = labNutrition();
  $('#lab-diet').value = profile.diet || 'omnivore';
  if (n.missing) {
    $('#fuel-day').textContent = '';
    $('#fuel-body').innerHTML = `<p class="hint" style="margin:0">Add your age, sex, height and weight to get exact calories and macros.</p>
      <button class="btn btn-primary btn-block" data-goto="profile" style="margin-top:12px">Open Profile → About you</button>`;
    $('#fuel-meals').hidden = true;
    return;
  }
  $('#fuel-meals').hidden = false;
  const tr = trainingOn(localDate());
  $('#fuel-day').textContent = tr.length ? `Training day · ${n.trainMin} min` : 'Rest day';
  const kc = { p: n.protein * 4, c: n.carbs * 4, f: n.fat * 9 }, tot = kc.p + kc.c + kc.f || 1;
  $('#fuel-body').innerHTML = `
    <div class="macro-hero"><b>${fmtNum(n.kcal)}</b><span>kcal today · ${esc(n.goalLabel.toLowerCase())}</span></div>
    ${(() => { const m = mealsToday(); if (!m.length) return '<p class="hint" style="margin:4px 0 10px">Snap a meal in Coach → Ask to track what you eat.</p>'; const t = sumMeals(m);
      return `<p class="hint" style="margin:4px 0 10px"><b style="color:var(--accent)">Logged so far: ${fmtNum(t.kcal)} kcal · ${t.protein} g protein</b> (${m.length} item${m.length === 1 ? '' : 's'} from photos)</p>`; })()}
    <div class="macros">
      <div class="macro" style="--mc:var(--accent)"><b>${n.protein} g</b><small>Protein · ${n.perKg.protein} g/kg</small><div class="bar" style="width:${Math.round(kc.p / tot * 100)}%"></div></div>
      <div class="macro" style="--mc:var(--ember)"><b>${n.carbs} g</b><small>Carbs · ${n.perKg.carbs} g/kg</small><div class="bar" style="width:${Math.round(kc.c / tot * 100)}%"></div></div>
      <div class="macro" style="--mc:#FFB020"><b>${n.fat} g</b><small>Fat · ${n.perKg.fat} g/kg</small><div class="bar" style="width:${Math.round(kc.f / tot * 100)}%"></div></div>
      <div class="macro" style="--mc:var(--rest)"><b>${n.water} L</b><small>Water</small><div class="bar" style="width:100%"></div></div>
    </div>
    <p class="hint" style="margin:10px 0 0">Resting burn ${fmtNum(n.bmr)} kcal${n.trainKcal ? ` + about ${fmtNum(n.trainKcal)} kcal of training` : ''}. Adjust by 100–200 kcal if your weight moves faster or slower than planned over 2 weeks.</p>
    ${n.notes.map(t => `<div class="lab-note">${esc(t)}</div>`).join('')}`;
  $('#fuel-meals').innerHTML = `
    <div class="card-head"><h2>Meal timing</h2></div>
    <ul class="lab-list">${n.timing.map(t => `<li>${esc(t)}</li>`).join('')}</ul>
    ${(() => { const k = kitchenMeals(pantry(), profile.diet); return k.length ? `<div class="card-head" style="margin-top:16px"><h2>From your kitchen</h2><span class="label">With what you have</span></div>
    <ul class="lab-list" id="fuel-kitchen">${k.map(m => `<li><b>${esc(m.text)}</b><small>about ${m.protein} g protein</small></li>`).join('')}</ul>` : ''; })()}
    <div class="card-head" style="margin-top:16px"><h2>Pre-workout ideas</h2><span class="label">1–3 h before</span></div>
    <ul class="lab-list">${n.pre.map(m => `<li><b>${esc(m.text)}</b><small>about ${m.protein} g protein</small></li>`).join('')}</ul>
    <div class="card-head" style="margin-top:16px"><h2>Post-workout ideas</h2><span class="label">Within 2 h</span></div>
    <ul class="lab-list">${n.post.map(m => `<li><b>${esc(m.text)}</b><small>about ${m.protein} g protein</small></li>`).join('')}</ul>`;
}

const FAT_COLOR = { fresh: 'var(--accent)', recovering: '#FFB020', fatigued: 'var(--danger)' };
function renderRecover() {
  const r = labRecovery();
  const rc = r.readiness >= 70 ? 'var(--accent)' : r.readiness >= 40 ? '#FFB020' : 'var(--danger)';
  $('#rec-top').innerHTML = `<div class="readiness"><div class="rd-ring" style="--p:${r.readiness};--rc:${rc}"><b>${r.readiness}</b></div>
    <div><span class="label">Readiness today</span><p>${esc(r.today)}</p></div></div>
    <p class="hint" style="margin:12px 0 0">${r.sessions7} session${r.sessions7 === 1 ? '' : 's'} in the last 7 days · ${r.hard7} hard (RPE 8+)${r.consecutive > 1 ? ` · ${r.consecutive} days in a row` : ''}</p>`;
  $('#rec-fatigue').innerHTML = Object.entries(r.fatigue).map(([k, f]) => `<div class="fat-row" style="--fc:${FAT_COLOR[f.status]}">
    <span>${esc(REGION_LABEL[k])}</span><div class="track"><i style="width:${Math.max(3, f.score)}%"></i></div><span>${f.status}</span></div>`).join('');
  $('#rec-plan').innerHTML = `
    <div class="card-head"><h2>Rest &amp; recovery plan</h2></div>
    <ul class="lab-list">
      <li><b>Between sets: ${esc(r.rest.between)}</b><small>${esc(r.rest.note)}</small></li>
      <li><b>Between sessions</b><small>${esc(r.rest.muscle)}</small></li>
      <li><b>Deload: ${r.deload.due ? 'this week' : 'not yet'}</b><small>${esc(r.deload.why)} ${esc(r.deload.how)}</small></li>
      <li><b>Sleep: ${esc(r.sleep.hours)} hours</b><small>${r.sleep.tips.map(esc).join(' ')}</small></li>
    </ul>`;
  lab.mobility = r.mobility;
  $('#rec-mob-min').textContent = `about ${Math.max(1, Math.round(r.mobility.reduce((a, m) => a + (m.secs + 10) * m.sides, 0) / 60))} min`;
  $('#rec-mob').innerHTML = r.mobility.map(m => `<li><b>${esc(m.name)} · ${m.secs} s${m.sides === 2 ? ' each side' : ''}</b><small>${esc(m.cue)}</small></li>`).join('');
}
function startMobility() {
  const list = lab.mobility || labRecovery().mobility;
  const w = normalizeWorkout({
    session_title: 'Recovery mobility', category: 'mobility',
    exercises: list.map(m => ({ name: m.name, sets: m.sides || 1, work_type: 'timed', work_value: m.secs, suggested_weight: 'Bodyweight', difficulty_rpe: 3, coaching_cue: m.cue, rest_sec: 10 })),
  });
  startWorkout(w);
}

function renderMoves() {
  const ML = Object.fromEntries(MUSCLES);
  $('#mv-muscles').innerHTML = MUSCLE_SECTIONS.map(([title, keys]) => `<div class="mv-sec"><span class="label">${esc(title)}</span><div class="mv-chips">${keys.map(k => `<button class="chip-opt" data-muscle="${k}" aria-pressed="${k === lab.muscle}">${esc(ML[k])}</button>`).join('')}</div></div>`).join('');
  const list = labAdvisor(lab.muscle);
  const G = COACH_GOALS[profile.goal] || COACH_GOALS.hypertrophy;
  $('#mv-list').innerHTML = list.length ? list.map((x, i) => `<div class="card mv-card">
      <div class="mv-top"><h3>${i + 1}. ${esc(x.name)}</h3><span class="rank">${i === 0 ? 'Top pick' : ''}</span></div>
      <p><b>Why it works:</b> ${esc(x.why)}${x.other.length ? ` Also trains ${esc(x.other.join(' and ').toLowerCase())}.` : ''}</p>
      <p><b>Joint-safe setup:</b> ${esc(x.setup)}</p>
      ${x.caution ? `<div class="lab-note">${esc(x.caution)}</div>` : ''}
      <div class="rx"><span>${esc(x.rx.sets)} sets</span><span>${esc(x.rx.reps)}${x.timed ? '' : ' reps'}</span><span>Rest ${esc(x.rx.rest)}</span><span>RPE ${esc(x.rx.rpe)}</span>${x.load ? `<span>${esc(x.load)}</span>` : ''}</div>
    </div>`).join('') + `<p class="hint">${esc(G.label)}: ${esc(G.sets)} sets of ${esc(G.reps)}, about 10–20 hard sets per muscle a week. Add a rep or a little weight each week.</p>`
    : `<div class="card"><p class="hint" style="margin:0">No good option with your current equipment. Add equipment in Profile.</p></div>`;
}

const CHAT_SUGGEST = ['What should I eat after training?', 'How much protein do I need?', 'Should I train today?', 'Best exercise for glutes?', 'Do I need a deload?', 'How can I sleep better?'];
const getChat = () => store.get('ic.chat', []);
const saveChat = c => store.set('ic.chat', c.slice(-40));
function renderChat() {
  const log = getChat();
  $('#chat-log').innerHTML = (log.length ? log : [{ role: 'assistant', content: "Hi, I'm your coach. Ask me anything about training, food, recovery or sleep. I use your profile, equipment and recent workouts, and I work offline." }])
    .map((m, i) => `<div class="msg ${m.role === 'user' ? 'me' : 'coach'}">${m.img ? `<img class="msg-photo" src="${esc(m.img)}" alt="">` : ''}${esc(m.content)}${m.act && !m.act.done
      ? `<div class="msg-act"><button class="btn btn-go" type="button" data-chatact="${i}">${m.act.type === 'equip' ? 'Save to my equipment' : 'Log this meal'}</button></div>`
      : m.act && m.act.done ? `<div class="msg-done">${m.act.type === 'equip' ? 'Saved to your equipment ✓' : 'Logged ✓'}</div>` : ''}</div>`).join('');
  $('#chat-suggest').innerHTML = CHAT_SUGGEST.map(q => `<button class="chip" data-ask="${esc(q)}">${esc(q)}</button>`).join('');
  $('#chat-engine').textContent = ai.state === 'ready' ? 'Answers from your on-device AI, grounded in your data.' : 'Instant answers from the built-in sports-science engine. Install the on-device AI in Profile for open-ended chat.';
  const el = $('#chat-log'); el.scrollTop = el.scrollHeight;
}
function coachContext() {
  const n = labNutrition(), r = labRecovery();
  const eq = profile.equipment.map(id => (EQUIPMENT.find(e => e[0] === id) || [id, id])[1]).join(', ');
  return [`Profile: ${athleteSummary() || 'not filled in'}`, `Goal: ${(COACH_GOALS[profile.goal] || COACH_GOALS.hypertrophy).label}. Level: ${profile.level}. Unit: ${profile.unit}. Equipment: ${eq}${profile.equipment.includes('other') && profile.equipOther ? ` (${profile.equipOther})` : ''}.`,
    n.missing ? 'Nutrition: body data missing.' : `Today's targets: ${n.kcal} kcal, ${n.protein} g protein, ${n.carbs} g carbs, ${n.fat} g fat, ${n.water} L water${n.trainMin ? `, ${n.trainMin} min training planned` : ', rest day'}.`,
    pantry().length ? `Food at home: ${pantry().slice(0, 40).join(', ')}. Suggest meals from these first.` : 'Food at home: not listed.',
    `Recovery: readiness ${r.readiness}/100; fatigue ${Object.entries(r.fatigue).map(([k, f]) => `${REGION_LABEL[k]} ${f.status}`).join(', ')}; ${r.sessions7} sessions in 7 days; deload ${r.deload.due ? 'due' : 'not due'}.`,
    `Recent loads: ${recentLoadsSummary() || 'none yet'}.`].join('\n');
}
async function askCoach(q) {
  q = q.trim(); if (!q || lab.busy) return;
  const log = getChat(); log.push({ role: 'user', content: q }); saveChat(log); renderChat();
  $('#chat-input').value = '';
  const bubble = document.createElement('div'); bubble.className = 'msg coach typing'; bubble.innerHTML = `${coachScene}<span>Thinking about it</span>`;
  $('#chat-log').append(bubble); $('#chat-log').scrollTop = 1e9;
  lab.busy = true;
  let answer = '';
  try {
    if (ai.state === 'ready') {
      answer = await chatStream({ context: coachContext(), history: log.slice(0, -1).slice(-6), question: q,
        onToken: t => { bubble.classList.remove('typing'); bubble.textContent = t; $('#chat-log').scrollTop = 1e9; } });
    }
  } catch (e) { console.warn('chat model failed', e); }
  if (!answer && pantry().length && /\b(cook|make|eat|meal|recipe|snack|dinner|lunch|breakfast)\b/i.test(q) && /\b(have|got|home|kitchen|fridge|cupboard|pantry)\b/i.test(q)) {
    const m = kitchenMeals(pantry(), profile.diet);
    if (m.length) answer = `From the food you have at home:\n${m.map(x => `• ${x.text} (about ${x.protein} g protein)`).join('\n')}`;
  }
  if (!answer) answer = answerQuestion(q, { nutrition: labNutrition(), recovery: labRecovery(), advisor: labAdvisor });
  lab.busy = false;
  log.push({ role: 'assistant', content: answer }); saveChat(log); renderChat();
}

/* ---- Photos in the coach chat: show your equipment or your meal (needs internet; read by Cloudflare's vision AI) ---- */
const MEALS_KEY = 'agon_meals';
const mealsToday = () => { try { return (JSON.parse(localStorage.getItem(MEALS_KEY)) || {})[localDate()] || []; } catch { return []; } };
function logMeal(items) {
  let all = {}; try { all = JSON.parse(localStorage.getItem(MEALS_KEY)) || {}; } catch { /* fresh */ }
  const day = localDate(), keep = {}; Object.keys(all).sort().slice(-13).forEach(k => { keep[k] = all[k]; });   // two weeks is plenty
  keep[day] = [...(keep[day] || []), ...items.map(x => ({ name: x.name, kcal: x.kcal, protein: x.protein, carbs: x.carbs, fat: x.fat, t: Date.now() }))];
  try { localStorage.setItem(MEALS_KEY, JSON.stringify(keep)); } catch { /* full */ }
}
const sumMeals = list => list.reduce((a, x) => ({ kcal: a.kcal + (+x.kcal || 0), protein: a.protein + (+x.protein || 0), carbs: a.carbs + (+x.carbs || 0), fat: a.fat + (+x.fat || 0) }), { kcal: 0, protein: 0, carbs: 0, fat: 0 });

/** Shrink a photo so it uploads fast: longest side 1024 px, JPEG. Also a small thumbnail for the chat. */
function readPhoto(file) {
  return new Promise((ok, no) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const draw = (max, q) => { const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', q); };
      const out = { full: draw(1024, 0.8), thumb: draw(240, 0.7) }; URL.revokeObjectURL(url); ok(out);
    };
    img.onerror = () => { URL.revokeObjectURL(url); no(new Error("Couldn't open that photo")); };
    img.src = url;
  });
}
/** Send one photo to be read. Throws 'offline' | 'quota' | 'off' (server part not switched on) | 'failed'. */
async function readWithAI(mode, image) {
  if (!navigator.onLine) throw new Error('offline');
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 45000);
  try {
    const r = await fetch(`${BOARD_URL}/vision`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ctl.signal,
      body: JSON.stringify({ mode, image, ids: EQUIPMENT.filter(e => e[0] !== 'other' && e[0] !== 'bodyweight').map(e => [e[0], e[1]]) }) });
    const j = await r.json().catch(() => ({}));
    if (r.status === 429 || j.error === 'quota') throw new Error('quota');
    if (r.ok && j.service && !j.result) throw new Error('off');
    if (!r.ok || !j.result) throw new Error('failed');
    return j.result;
  } catch (e) { throw ['quota', 'off'].includes(e.message) ? e : new Error('failed'); }
  finally { clearTimeout(timer); }
}
const PHOTO_ERR = {
  offline: 'Reading photos needs internet. Try again when you are online.',
  quota: "The free photo AI is used up for now. Try again later today or tomorrow, or add things by typing.",
  off: "Photo reading isn't switched on yet. You can add things by typing for now.",
  failed: "I couldn't read that photo. Try again with a clearer, well-lit shot.",
};
let photoMode = 'meal';
function askPhoto(mode) { photoMode = mode; const f = $('#chat-photo'); f.value = ''; f.click(); }
async function sendPhoto(file) {
  if (!file || lab.busy) return;
  const log = getChat(), mode = photoMode;
  let pic;
  try { pic = await readPhoto(file); } catch (e) { toast(e.message); return; }
  log.push({ role: 'user', content: mode === 'equipment' ? 'Here is my gym equipment.' : 'What is in this meal?', img: pic.thumb }); saveChat(log); renderChat();
  const bubble = document.createElement('div'); bubble.className = 'msg coach typing'; bubble.hidden = true; const mk = making('photo'); mk.say(mode === 'equipment' ? 'Looking for your equipment' : 'Working out what is on your plate');
  $('#chat-log').append(bubble); $('#chat-log').scrollTop = 1e9;
  lab.busy = true;
  let reply;
  try {
    const res = await readWithAI(mode, pic.full);
    reply = mode === 'equipment' ? equipmentReply(res) : mealReply(res);
  } catch (e) {
    reply = { role: 'assistant', content: PHOTO_ERR[e.message] || PHOTO_ERR.failed };
  }
  await mk.done(); mk.close();
  lab.busy = false;
  log.push(reply); saveChat(log); renderChat();
}
function equipmentReply(res) {
  const known = new Set(EQUIPMENT.map(e => e[0]));
  const ids = [...new Set([...(res.found || []), ...(res.maybe || [])].filter(id => known.has(id) && id !== 'other'))];
  const other = (res.other || []).map(String).filter(Boolean).slice(0, 8);
  const names = ids.map(id => EQUIPMENT.find(e => e[0] === id)[1]);
  if (!names.length && !other.length) return { role: 'assistant', content: res.note || "I couldn't spot any training equipment in that photo. Try a wider shot of your space." };
  const text = `I can see: ${[...names, ...other].join(', ')}.${res.note ? ` ${res.note}` : ''}\nSave it and I'll build your sessions around it.`;
  return { role: 'assistant', content: text, act: { type: 'equip', ids, other } };
}
function mealReply(res) {
  const items = (res.items || []).filter(x => x && x.name).slice(0, 12).map(x => ({ name: String(x.name).slice(0, 40), grams: Math.round(+x.grams || 0), kcal: Math.round(+x.kcal || 0), protein: Math.round(+x.protein || 0), carbs: Math.round(+x.carbs || 0), fat: Math.round(+x.fat || 0) }));
  if (!items.length) return { role: 'assistant', content: res.note || "I couldn't see any food in that photo." };
  const t = sumMeals(items), n = labNutrition(), sofar = sumMeals(mealsToday());
  const lines = items.map(x => `• ${x.name}${x.grams ? ` (~${x.grams} g)` : ''}: ${x.kcal} kcal, ${x.protein} g protein`).join('\n');
  const left = n.missing ? '' : `\nAfter this you'd be at ${fmtNum(sofar.kcal + t.kcal)} of ${fmtNum(n.kcal)} kcal and ${sofar.protein + t.protein} of ${n.protein} g protein today.`;
  return { role: 'assistant', content: `${lines}\nTotal: about ${fmtNum(t.kcal)} kcal · ${t.protein} g protein · ${t.carbs} g carbs · ${t.fat} g fat.${left}${res.note ? `\n${res.note}` : ''}\nPhoto estimates can be off by 20% or so.`, act: { type: 'meal', items } };
}
function addGear(ids, other) {
  const set = new Set(profile.equipment);
  ids.forEach(id => set.add(id));
  if (other.length) { set.add('other'); profile.equipOther = mergeNames((profile.equipOther || '').split(','), other).join(', '); }
  profile.equipment = [...set]; saveProfile();
  $$('#equip-list input').forEach(c => { c.checked = set.has(c.value); });      // keep the tick list in step
  $('#equip-other-wrap').hidden = !set.has('other'); $('#equip-other').value = profile.equipOther || '';
}
/** Join two name lists, tidy them and drop repeats (ignoring capitals and a plural s). */
function mergeNames(a, b) {
  const seen = new Set(), key = x => (x.length > 3 ? x.toLowerCase().replace(/s$/, '') : x.toLowerCase());
  return [...a, ...b].map(x => String(x).replace(/[<>,]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40)).filter(x => x && !seen.has(key(x)) && seen.add(key(x)));
}

/* ---- Profile: photos of your gear and food → you check the list → saved ---- */
const have = { mode: 'equipment', shots: [], items: [], busy: false, run: 0, note: '' };
const pantry = () => Array.isArray(profile.pantry) ? profile.pantry : [];
function renderHave() {
  $$('[data-have]').forEach(b => b.setAttribute('aria-pressed', b.dataset.have === have.mode));
  const food = have.mode === 'kitchen';
  $('#have-title').textContent = food ? 'Add photos of your fridge or cupboard' : 'Add photos of your gear';
  $('#have-thumbs').hidden = !have.shots.length;
  $('#have-thumbs').innerHTML = have.shots.map(x => `<span class="${x.state}"><img src="${x.thumb}" alt=""></span>`).join('');
  const msg = have.busy ? 'Looking at your photos…' : have.note;
  $('#have-status').hidden = !msg; $('#have-status').textContent = msg;
  $('#have-review').hidden = have.busy || !have.items.length;
  $('#have-found').innerHTML = have.items.map((x, i) => `<button class="chip-opt${x.maybe ? ' maybe' : ''}" type="button" data-havei="${i}" aria-pressed="${x.on}">${esc(x.name)}${x.maybe ? '<small>not sure</small>' : ''}</button>`).join('');
  $('#have-food').hidden = !food;
  $('#food-list').innerHTML = pantry().length ? pantry().map((f, i) => `<button class="chip-opt" type="button" data-foodx="${i}" aria-label="Remove ${esc(f)}">${esc(f)}<small>✕</small></button>`).join('') : '<p class="hint" style="margin:0">Nothing saved yet.</p>';
}
function resetHave() { have.run++; have.shots = []; have.items = []; have.busy = false; have.note = ''; }
const GEAR_WORDS = [['kettlebell', /^kettle ?bells?$/i], ['dumbbells', /^(adjustable )?dumb ?bells?$/i], ['barbell', /^(barbells?|squat rack|power rack|barbell (and|&) rack)$/i], ['bands', /^(resistance|exercise|loop) bands?$|^bands?$/i],
  ['pullup_bar', /^(pull|chin)[- ]?up bar$/i], ['bench', /^(weight |workout |adjustable )?bench$/i], ['cables', /^cable (machine|tower)$|^cables$/i], ['machines', /^(gym|weight) machines?$/i], ['backpack', /^(weighted )?(backpack|vest)$/i], ['bodyweight', /^bodyweight$/i]];
function addFound(name, on, maybe, id) {
  name = String(name).replace(/<[^>]*>/g, ' ').trim();
  if (!id && have.mode === 'equipment') { const g = GEAR_WORDS.find(w => w[1].test(name)); if (g) { id = g[0]; name = EQUIPMENT.find(e => e[0] === id)[1]; } }
  const key = id || mergeNames([name], [])[0]; if (!key) return;
  const old = have.items.find(x => id ? x.id === id : !x.id && mergeNames([x.name], [key]).length === 1);
  if (old) { if (on) { old.on = true; old.maybe = false; } return; }              // seen clearly in one photo beats "not sure" in another
  have.items.push({ id: id || null, name: id ? name : key.replace(/^\w/, c => c.toUpperCase()), on, maybe });
}
async function takePhotos(files) {
  const list = [...files].filter(f => f && (/^image\//.test(f.type) || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name || ''))).slice(0, 6);
  if (!list.length) { toast("That isn't a picture I can open"); return; }
  if (have.busy) { toast('Still reading the last photos'); return; }
  const mode = have.mode, run = ++have.run, errs = []; let notes = '';
  have.busy = true; have.note = '';
  const mk = making('photo'); mk.say(mode === 'equipment' ? 'Looking for your gear' : 'Looking for food');
  try {
  const label = new Map(EQUIPMENT);
  for (const f of list) {
    let pic; try { pic = await readPhoto(f); } catch { errs.push('failed'); continue; }
    if (run !== have.run) return;
    const shot = { thumb: pic.thumb, state: 'busy' }; have.shots.push(shot); renderHave();
    try {
      const res = await readWithAI(mode, pic.full); if (run !== have.run) return;
      const names = v => (Array.isArray(v) ? v : []).map(x => String(x && x.name || x)).slice(0, 40);
      if (mode === 'equipment') {
        names(res.found).forEach(id => label.has(id) && id !== 'other' && addFound(label.get(id), true, false, id));
        names(res.maybe).forEach(id => label.has(id) && id !== 'other' && addFound(label.get(id), false, true, id));
        names(res.other).forEach(n => addFound(n, true, false));
      } else {
        names(res.items).forEach(n => addFound(n, true, false));
        names(res.maybe).forEach(n => addFound(n, false, true));
      }
      notes = String(res.note || ''); shot.state = 'ok';
    } catch (e) { if (run !== have.run) return; errs.push(e.message); shot.state = 'bad'; if (e.message !== 'failed') { renderHave(); break; } }
    renderHave();
  }
  await mk.done();
  } finally { mk.close(); }
  have.busy = false;
  have.note = errs.length ? (PHOTO_ERR[errs[errs.length - 1]] || PHOTO_ERR.failed) : have.items.length ? '' : notes || (mode === 'equipment' ? "I couldn't spot any gear in that photo. Try a wider shot." : "I couldn't spot any food in that photo. Try a closer shot.");
  renderHave();
}
async function pastePhoto() {
  try {
    const out = [];
    for (const it of await navigator.clipboard.read()) { const t = it.types.find(x => x.startsWith('image/')); if (t) out.push(new File([await it.getType(t)], 'pasted', { type: t })); }
    if (out.length) takePhotos(out); else toast('Copy a picture first, then tap Paste');
  } catch { toast('Copy a picture first, then tap Paste and allow it'); }
}
function saveHave() {
  const on = have.items.filter(x => x.on);
  if (!on.length) { toast('Nothing is switched on to save'); return; }
  if (have.mode === 'equipment') { addGear(on.filter(x => x.id).map(x => x.id), on.filter(x => !x.id).map(x => x.name)); toast('Gear saved. New sessions will use it.'); }
  else { profile.pantry = mergeNames(pantry(), on.map(x => x.name)).slice(0, 80); saveProfile(); toast('Food saved. See Coach → Fuel for meal ideas.'); }
  resetHave(); renderHave();
}
function bindHave() {
  const card = $('#have-card'), drop = $('#have-drop'), shown = () => card.offsetParent !== null;
  $$('[data-have]').forEach(b => b.addEventListener('click', () => { if (b.dataset.have === have.mode) return; have.mode = b.dataset.have; resetHave(); renderHave(); }));
  $('#have-pick').addEventListener('click', () => { const f = $('#have-file'); f.value = ''; f.click(); });
  $('#have-file').addEventListener('change', e => { if (e.target.files.length) takePhotos(e.target.files); });
  $('#have-paste').addEventListener('click', pastePhoto);
  document.addEventListener('paste', e => { const f = [...(e.clipboardData?.files || [])].filter(x => /^image\//.test(x.type)); if (shown() && f.length) { e.preventDefault(); takePhotos(f); } });
  const hasFile = e => e.dataTransfer && [...e.dataTransfer.types].some(t => t === 'Files' || t === 'text/uri-list');
  document.addEventListener('dragover', e => { if (!shown() || !hasFile(e)) return; e.preventDefault(); drop.classList.toggle('over', card.contains(e.target)); });
  document.addEventListener('dragleave', e => { if (!e.relatedTarget) drop.classList.remove('over'); });
  document.addEventListener('drop', e => {
    drop.classList.remove('over'); if (!shown() || !hasFile(e)) return;
    e.preventDefault();                                             // a missed drop must not replace the app with the picture
    if (!card.contains(e.target)) return;
    if (e.dataTransfer.files.length) takePhotos(e.dataTransfer.files); else toast('Save that picture first, then add it here');
  });
  $('#have-found').addEventListener('click', e => { const b = e.target.closest('[data-havei]'); if (!b) return; const x = have.items[+b.dataset.havei]; x.on = !x.on; renderHave(); });
  $('#have-add').addEventListener('submit', e => { e.preventDefault(); const t = $('#have-add-text'); t.value.split(',').forEach(n => { if (n.trim()) addFound(n, true, false); }); t.value = ''; renderHave(); });
  $('#have-save').addEventListener('click', saveHave);
  $('#have-cancel').addEventListener('click', () => { resetHave(); renderHave(); });
  $('#food-add').addEventListener('submit', e => { e.preventDefault(); const t = $('#food-add-text'); if (!t.value.trim()) return; profile.pantry = mergeNames(pantry(), t.value.split(',').map(x => x.trim().replace(/^\w/, c => c.toUpperCase()))).slice(0, 80); saveProfile(); t.value = ''; renderHave(); });
  $('#food-list').addEventListener('click', e => { const b = e.target.closest('[data-foodx]'); if (!b) return; profile.pantry = pantry().filter((_, i) => i !== +b.dataset.foodx); saveProfile(); renderHave(); });
  renderHave();
}
function chatAction(i) {
  const log = getChat(), m = log[i]; if (!m || !m.act || m.act.done) return;
  if (m.act.type === 'equip') {
    addGear(m.act.ids, m.act.other);
    if (typeof renderAll === 'function') renderAll();
    toast('Equipment saved. New sessions will use it.');
  } else {
    logMeal(m.act.items);
    const s = sumMeals(mealsToday()), n = labNutrition();
    toast(n.missing ? `Logged. ${fmtNum(s.kcal)} kcal today.` : `Logged. ${fmtNum(s.kcal)} of ${fmtNum(n.kcal)} kcal today.`);
  }
  m.act.done = true; saveChat(log); renderChat(); if (typeof renderFuel === 'function') renderFuel();
}

/* ---- Posture: a photo is measured on this phone and never sent anywhere ---- */
const pos = { side: null, front: null, result: null, msg: '' };
function renderPosture() {
  const slot = (v, t, sub) => `<button class="pos-slot${pos[v] ? ' has' : ''}" type="button" data-pos="${v}">${pos[v] ? `<img src="${pos[v].thumb}" alt="Your ${v} photo">` : `<svg viewBox="0 0 60 96" aria-hidden="true">${v === 'side'
    ? '<circle cx="31" cy="13" r="8"/><path d="M29 24q-7 14-1 27t-1 35M28 32q5 10 3 20" />' : '<circle cx="30" cy="13" r="8"/><path d="M18 28h24M30 24v28M18 28l-4 24M42 28l4 24M24 52h12M24 52v34M36 52v34"/>'}</svg>`}<b>${t}</b><small>${pos[v] ? 'Tap to change' : sub}</small></button>`;
  const r = pos.result, h = posture.history(), prev = h.length > 1 ? h[h.length - 2].score : null;
  $('#pos-slots').innerHTML = slot('side', 'From the side', 'Take or add a photo') + slot('front', 'From the front', 'Optional');
  $('#pos-msg').hidden = !pos.msg; $('#pos-msg').textContent = pos.msg;
  $('#pos-go').disabled = !(pos.side || pos.front);
  $('#pos-last').textContent = !r && h.length ? `Last score: ${h[h.length - 1].score}` : '';
  $('#pos-out').hidden = !r; if (!r) return;
  $('#pos-out').innerHTML = `<div class="card pos-res"><div class="pos-score" style="--p:${r.score}"><b class="num">${r.score}</b><small>of 100</small></div><div><h2>${esc(r.word)}</h2><p>${r.good ? 'Good posture. Nothing to improve.' : `${r.bad.length} thing${r.bad.length > 1 ? 's' : ''} to work on.`}${prev != null && prev !== r.score ? ` ${r.score > prev ? 'Up' : 'Down'} ${Math.abs(r.score - prev)} since last time.` : ''}</p></div></div>
    <div class="card"><div class="pos-pics">${r.pics.map(p => `<img src="${p}" alt="Your photo with your joints and a straight line drawn on it">`).join('')}</div><ul class="pos-list">${r.items.map(x => `<li class="g${x.grade}"><b>${esc(x.label)}</b><span>${esc(x.grade ? x.bad : x.good)}</span></li>`).join('')}</ul></div>
    ${r.good ? '' : `<div class="card"><div class="card-head"><h2>Exercises for you</h2><span class="label">3 to 4 days a week</span></div><ul class="pos-ex">${r.plan.map(x => `<li><b>${esc(x.name)}</b><span>${x.sets} × ${x.work_type === 'timed' ? `${x.work_value}s` : x.work_value}</span><small>${esc(x.coaching_cue)}</small></li>`).join('')}</ul>
      <button class="btn btn-go btn-block" id="pos-start" type="button"><svg class="ic"><use href="#g-play"/></svg><span>Start this session</span></button><p class="hint">Check again in about 4 weeks, with the same distance and light.</p></div>`}
    <p class="hint">This is an estimate from a photo, not a medical check. If you have pain, numbness or a clear difference between your sides, see a doctor or physiotherapist.</p>`;
}
async function checkPosture() {
  if (lab.busy || !(pos.side || pos.front)) return;
  lab.busy = true; pos.msg = ''; pos.result = null;
  const mk = making('posture');
  try {
    const got = [], pics = [];
    for (const v of ['side', 'front']) if (pos[v]) { const b = await posture.findBody(pos[v].file, t => mk.say(t)), m = posture.measure(b.pts, v, num(profile.body?.heightCm) || 0); got.push(m); pics.push(posture.paint(b, m)); }
    const r = posture.rate(got); r.pics = pics; r.plan = posture.plan(r.bad, n => safeFor({ n }) && (n !== 'Band Pull-Apart' || profile.equipment.includes('bands')));
    await mk.done(); posture.remember(r); pos.result = r;
  } catch (e) { if (!posture.WHY[e.message]) console.error('Posture check failed', e); pos.msg = posture.WHY[e.message] || "That didn't work. Try another photo."; }
  finally { mk.close(); lab.busy = false; renderPosture(); }
  if (pos.result) $('#pos-out').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function bindPosture() {
  let want = 'side';
  $('#pos-slots').addEventListener('click', e => { const b = e.target.closest('[data-pos]'); if (!b || lab.busy) return; want = b.dataset.pos; const f = $('#pos-file'); f.value = ''; f.click(); });
  $('#pos-file').addEventListener('change', async e => {
    const file = e.target.files[0]; if (!file) return;
    try { pos[want] = { file, thumb: (await readPhoto(file)).thumb }; pos.msg = ''; pos.result = null; } catch { pos.msg = posture.WHY.open; }
    renderPosture();
  });
  $('#pos-go').addEventListener('click', checkPosture);
  $('#pos-out').addEventListener('click', e => {
    if (!e.target.closest('#pos-start') || !pos.result) return;
    const w = normalizeWorkout({ session_title: 'Posture Session', exercises: pos.result.plan.map(x => ({ ...x })) }); w.category = 'mobility';
    startWorkout(w, upsertSession(w, 'custom'));
  });
}

/* ---- After a session: how it really felt. Shapes the next sessions. ---- */
let check = null;
function renderCheck(w) {
  if (w) check = { t: Date.now(), level: w.level || null, name: w.session_title };
  const c = check, row = (k, list) => `<div class="chips chips-pick">${list.map(([v, l]) => `<button class="chip-opt" type="button" data-ck="${k}" data-v="${v}" aria-pressed="${c[k] === v}">${l}</button>`).join('')}</div>`;
  const part = { knee: 'knees', back: 'back', shoulder: 'shoulders', wrist: 'wrists and elbows' }[c.pain];
  const next = !c.effort ? '' : c.effort === 'short' ? 'Next time will be a little easier.' : c.effort === 'none' || (c.level === 'easy' && c.effort === 'few') ? 'Good. The level fits you.' : 'Next time will ask for more.';
  $('#rw-check').innerHTML = `<h2>How did it go?</h2><p class="ck-q">How many good reps did you have left at the end?</p>${row('effort', [['lots', 'A lot'], ['few', 'A few'], ['none', 'None'], ['short', "Couldn't finish"]])}${next ? `<p class="ck-note">${next}</p>` : ''}
    <p class="ck-q">Did anything hurt? Normal muscle burn doesn't count.</p>${row('pain', [['no', 'No'], ['knee', 'Knee'], ['back', 'Back'], ['shoulder', 'Shoulder'], ['wrist', 'Wrist or elbow'], ['heart', 'Chest pain or dizzy']])}
    ${c.pain === 'heart' ? "<p class=\"ck-stop\" role=\"alert\"><b>Stop exercising and get help now.</b> Chest pain, fainting or trouble breathing can be an emergency. Call your local emergency number. Agōn will keep every session Easy for a week. Don't train again until a doctor says it's safe.</p>"
      : part ? `<p class="ck-note">Agōn will leave out exercises that load your ${part} for 7 days. See a doctor or physiotherapist if the pain is sharp, there is swelling, or it doesn't get better.</p>` : ''}
    ${c.level === 'hard' || c.level === 'impossible' ? `<p class="hint">${AFTER_HARD}</p>` : ''}`;
}
const bindCheck = () => $('#rw-check').addEventListener('click', e => { const b = e.target.closest('[data-ck]'); if (!b || !check) return; check[b.dataset.ck] = b.dataset.v; saveCheck(check); renderCheck(); });

function bindLab() {
  bindPosture(); bindCheck();
  bindHave();
  if ($('#lab-goals')) $('#lab-goals').addEventListener('click', e => { const b = e.target.closest('[data-labgoal]'); if (!b) return; profile.goal = b.dataset.labgoal; saveProfile(); renderLab(); });
  $$('[data-labtab]').forEach(b => b.addEventListener('click', () => { lab.tab = b.dataset.labtab; renderLab(); }));
  $('#lab-diet').addEventListener('change', e => { profile.diet = e.target.value; saveProfile(); renderFuel(); });
  $('#mv-muscles').addEventListener('click', e => { const b = e.target.closest('[data-muscle]'); if (!b) return; lab.muscle = b.dataset.muscle; renderMoves(); });
  $('#rec-mob-go').addEventListener('click', startMobility);
  $('#chat-form').addEventListener('submit', e => { e.preventDefault(); askCoach($('#chat-input').value); });
  $('#chat-suggest').addEventListener('click', e => { const b = e.target.closest('[data-ask]'); if (b) askCoach(b.dataset.ask); });
  $('#chat-cam').addEventListener('click', () => { const m = $('#chat-cam-menu'); m.hidden = !m.hidden; });
  $('#chat-cam-menu').addEventListener('click', e => { const b = e.target.closest('[data-photo]'); if (!b) return; $('#chat-cam-menu').hidden = true; askPhoto(b.dataset.photo); });
  $('#chat-photo').addEventListener('change', e => sendPhoto(e.target.files && e.target.files[0]));
  $('#chat-log').addEventListener('click', e => { const b = e.target.closest('[data-chatact]'); if (b) chatAction(+b.dataset.chatact); });
}

/* =========================================================
   17. NAVIGATION & STARTUP
   ========================================================= */

const TABS = ['home', 'calendar', 'coach', 'player', 'board', 'profile'];
let currentView = 'home';

function showView(name) {
  if (name !== 'calendar' && cal.editId) { cal.editId = null; renderCalendar(); }   // leaving the Routine tab ends editing a saved routine
  currentView = name;
  if (orbit.set) orbit.set(name === 'home');
  replayFly($('.page-bg'));
  $('#scenery').dataset.scene = ({ home: 'home', calendar: 'routine', coach: 'coach', fuel: 'coach', player: 'session', board: 'ranks', streak: 'ranks', focus: 'ranks', profile: 'profile' })[name] || 'session';
  $$('.view').forEach(v => v.classList.toggle('active', v.id === `view-${name}`));
  { const tabFor = TABS.includes(name) ? name : ({ focus: 'home', fuel: 'home', streak: 'home' })[name]; if (tabFor) $$('.tab').forEach(t => t.classList.toggle('active', t.dataset.goto === tabFor)); }   // header pages light up Home
  window.scrollTo({ top: 0 });
  if (name === 'calendar') { renderCalendar(); if (!cal.scrolled) { scrollCalendarToNow(); cal.scrolled = true; } }
  if (name === 'profile') { refreshStorage(); renderModelList(); }
  if (name === 'coach') renderLab();
  if (name === 'streak') renderStreakView();
  if (name === 'focus' || name === 'fuel' || name === 'home') renderHeaderPills();
  if (cal.zoom && !cal.keepDay) closeDayInstant();         // leaving or re-tapping Routine shows the week again
  if (name === 'board') { renderBoard(); pullBoard(); }
  if (name === 'player' && !player.timer && $('#player').hidden) { $('#reward').hidden = true; $('#player-empty').hidden = false; renderLibrary(); }
  if (name === 'player' && $('#reward').hidden === false) $('#player-empty').hidden = true;
  syncAthlete();
}

function renderAll() { renderHome(); renderCalendar(); renderLibrary(); }
/* ---------- Header row 2: today's focus + fuel (full cards open on their own pages) ---------- */
const FOCUS_NAME = { 'Build Raw Strength': 'Strength', 'Lean Muscle': 'Muscle', 'Calisthenics Tricks': 'Skills', 'Fat Loss & Conditioning': 'Cardio' };
function renderHeaderPills() {
  let ap = {}; try { ap = JSON.parse(localStorage.getItem('agon_profile') || '{}') || {}; } catch { /* none */ }
  const mins = ap.minutes || profile.duration || 45;
  $('#hdr-focus-v').textContent = FOCUS_NAME[ap.goal] || 'Full body';
  $('#hdr-focus').setAttribute('aria-label', `Today's focus: ${FOCUS_NAME[ap.goal] || 'Full body'}, ${mins} minutes`); 
  // the same numbers as Coach Lab → Fuel (one source of truth for calories)
  let fuel = '—';
  try { const n = labNutrition(); if (!n.missing) fuel = fmtNum(n.kcal); } catch { /* profile not ready */ }
  $('#hdr-fuel-v').textContent = fuel;
}
function bindHeaderPills() {
  $('#hdr-focus').addEventListener('click', () => { window.injectSimpleHomeBar?.(); showView('focus'); });
  $('#hdr-fuel').addEventListener('click', () => { lab.tab = 'fuel'; showView('coach'); renderLab(); });   // today's calories & macros
  ['agon:onboarded', 'agon:profile-updated'].forEach(ev => document.addEventListener(ev, () => setTimeout(renderHeaderPills, 50)));
  $('#fuel-slot').addEventListener('click', () => setTimeout(renderHeaderPills, 60));   // train/rest toggle, weight log
  setTimeout(renderHeaderPills, 600);
}
/** First run of the library: an existing repeating week becomes the first saved routine. */
function migrateRoutines() {
  if (store.get('ic.routines', null) !== null) return;
  const R = getRoutine();
  if (R.days.some(d => d.length)) {
    const id = uid();
    saveRoutines([{ id, name: 'My weekly routine', days: normDays(R.days), ts: Date.now() }]);
    saveRoutine({ ...R, activeId: id });
  } else saveRoutines([]);
}

/** Hooks for the add-on modules (simple-ux.js "Start today's workout"). */
window.AgonApp = { startTodayWorkout: () => startToday() };
function startToday() {
  const next = eventsOn(localDate()).find(e => !e.done && findSession(e.sid));
  if (next) { const s = findSession(next.sid); startWorkout(s.w, s.id, next.id); }
  else { toast('Nothing scheduled today'); openCreate('quick'); }
}

function bindNav() {
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-goto]');
    if (b) { if (b.hasAttribute('data-back')) { pendingSlot = null; routineDayPending = null; } closeSheets(); showView(b.dataset.goto); return; }
    if (e.target.closest('[data-close]') || e.target.id === 'backdrop') { closeSheets(); return; }
    const nk = e.target.closest('[data-newkind]');
    if (nk) { startNew(nk.dataset.newkind); return; }
    const c = e.target.closest('[data-create]');
    if (c) { openCreate(c.dataset.create); return; }
    const o = e.target.closest('[data-open]');
    if (o) { openCreate(o.dataset.open); return; }
    const n = e.target.closest('.next-row[data-eid]');
    if (n) openSessionSheet({ eid: n.dataset.eid });
  });
  $('#fab').addEventListener('click', () => { if ($('#plus-sheet').classList.contains('open')) closeSheets(); else openPlusSheet(null); });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && $('.sheet.open')) { closeSheets(); return; }
    // Command palette shortcuts: 1 / 2 / 3
    if ($('#plus-sheet').classList.contains('open') && e.key === '4') { closeSheets(); showView('coach'); return; }
    if ($('#plus-sheet').classList.contains('open') && ['1', '2', '3'].includes(e.key)) {
      const kind = { 1: 'quick', 2: 'week', 3: 'custom' }[e.key];
      if (!(kind === 'week' && pendingSlot)) openCreate(kind);
    }
  });
  $('#empty-start-today').addEventListener('click', startToday);
}

function bindPlayer() {
  $('#btn-done').addEventListener('click', () => { if (player.running && !player.paused) advance(true); });
  $('#btn-next').addEventListener('click', () => { if (player.running) advance(false); });
  $('#btn-prev').addEventListener('click', () => { if (player.running) enterStep(player.i - 1); });
  $('#btn-pause').addEventListener('click', togglePause);
  $('#btn-add15').addEventListener('click', () => { player.endAt += 15000; renderClock(); toast('+15 seconds'); });
  $('#p-wminus').addEventListener('click', () => changeLoad(-1));
  $('#p-wplus').addEventListener('click', () => changeLoad(1));
  $('#btn-voice').addEventListener('click', () => {
    profile.voice = !profile.voice;
    saveProfile();
    if (!profile.voice) stopVoice();
    const cb = $('[data-pf="voice"]');
    if (cb) cb.checked = profile.voice;
    renderVoiceBtn();
  });
  $('#btn-wake').addEventListener('click', () => setWakeLock(!wakeSentinel));
  armConfirm($('#btn-end'), 'Tap again to finish', () => { if (player.running) finishWorkout(); });
  document.addEventListener('keydown', e => {
    if (!player.running || currentView !== 'player' || e.target.matches('input, textarea, select')) return;
    if (e.code === 'Space') { e.preventDefault(); togglePause(); }
    else if (e.key === 'Enter' && cur().kind === 'work') { e.preventDefault(); advance(true); }
    else if (e.key === 'ArrowRight') advance(false);
    else if (e.key === 'ArrowLeft') enterStep(player.i - 1);
  });
}

function updateNet() {
  const p = $('#pill-net');
  p.textContent = navigator.onLine ? 'Online' : 'Offline';
  p.className = navigator.onLine ? 'pill' : 'pill pill-ok';
}

/* ---------- 14. Schedule alarms: a minute before anything on today's schedule, your coach calls you over ----------
   Works while Agōn is open (on screen or in the background with audio unlocked). On iPhone the audio session is
   switched to "playback" for the alarm, so it sounds even with the silent switch on, the way media does.
   A task name with rude words gets a scary sound instead of the coach. */
const RUDE = ['fuck', 'fck', 'fuk', 'bitch', 'cunt', 'pussy', 'asshole', 'arsehole', 'bastard', 'slut', 'whore', 'wank', 'twat', 'bollock',
  'motherf', 'nigg', 'fag', 'retard', 'goddamn', 'porn', 'dildo', 'jizz', 'nazi', 'horny', 'piss', 'btch'];          // any word starting with these
const RUDE_EXACT = ['ass', 'arse', 'hell', 'tit', 'tits', 'hoe', 'hoes', 'cum', 'kys', 'wtf', 'stfu', 'gtfo', 'milf', 'dafuq', 'damn', 'dammit',
  'damned', 'shit', 'shits', 'shitty', 'shithead', 'shitting', 'bullshit', 'dick', 'dicks', 'dickhead', 'cock', 'cocks', 'crap', 'crappy',
  'sex', 'sexy', 'boob', 'boobs', 'nude', 'nudes', 'prick', 'pricks', 'sht', 'bullsht'];                                      // whole words only
const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', '@': 'a', $: 's', '!': 'i', '|': 'i', '+': 't' };
const rudeRx = new RegExp(`\\b(?:${RUDE.map(w => [...w].map(ch => `${ch}+`).join('')).join('|')})|\\b(?:${RUDE_EXACT.map(w => [...w].map(ch => `${ch}+`).join('')).join('|')})\\b`);
/** True when the text has a swear word or slur, including spaced-out, stretched and l33t spellings. */
function isRude(text) {
  let t = String(text || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  t = t.replace(/[0134578@$!|+]/g, ch => LEET[ch] || ch).replace(/[*#_.\-]/g, '');
  t = t.replace(/\b(?:[a-z] ){2,}[a-z]\b/g, m => m.replace(/ /g, ''));       // "f u c k" → "fuck"
  return rudeRx.test(t);
}

/** Today's schedule: workouts on the calendar (routine ones included) and the routine's everyday tasks. */
function todaysSchedule() {
  const date = localDate(), seen = new Set(), out = [];
  const add = (start, title, kind) => { const key = `${date}|${start}|${title}`; if (!seen.has(key)) { seen.add(key); out.push({ key, start, title, kind }); } };
  eventsOn(date).filter(e => !e.done).forEach(e => { const s = findSession(e.sid); if (s) add(e.start, s.w.session_title, 'workout'); });
  const i = weekdayIdx(date), done = tasksDone(date);
  dayItems(i).filter(x => x.task && !done.has(taskKey(i, x.slot))).forEach(x => add(x.slot.start, x.task.name, 'task'));
  return out.sort((a, b) => a.start - b.start);
}

const alarm = { on: null, timer: null };
const alarmsFired = () => store.get('agon_alarms_fired', {});
function markFired(key) {
  const all = alarmsFired(), d = localDate();
  Object.keys(all).forEach(k => { if (k !== d) delete all[k]; });
  (all[d] ||= []).push(key);
  store.set('agon_alarms_fired', all);
}
/** Every few seconds: anything starting in the next minute that hasn't rung yet? */
function checkAlarms() {
  if (profile.alarms === false || alarm.on || player.running) return;
  if (isNative() && NATIVE.st && NATIVE.st.allowed) return;   // the iPhone app rings a real alarm instead
  const now = new Date(), m = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60, fired = new Set(alarmsFired()[localDate()] || []);
  const due = todaysSchedule().find(x => !fired.has(x.key) && m >= x.start - 1 && m < x.start);
  if (due) { markFired(due.key); ringAlarm(due); }
}

/** Ignore the silent switch while the alarm rings (Safari 16.4+), then hand the audio session back. */
function loudSession(on) { try { if (navigator.audioSession) navigator.audioSession.type = on ? 'playback' : 'auto'; } catch { /* older browsers */ } }

function ringAlarm(item, { test = false } = {}) {
  const rude = isRude(item.title);
  const el = document.getElementById('alarm') || Object.assign(document.createElement('div'), { id: 'alarm' });
  el.className = `alarm${rude ? ' scary' : ''}`;
  el.setAttribute('role', 'alertdialog');
  el.innerHTML = rude
    ? `<div class="al-box"><p class="al-kicker">${fmtHM(item.start)}</p><h2 class="al-title">That's not a nice name.</h2><p class="al-sub">Rename it, and your coach will call you next time.</p><button class="btn btn-primary btn-block" id="al-ok">Okay, okay</button></div>`
    : `<div class="al-box"><div class="al-ring" aria-hidden="true"></div><p class="al-kicker">In 1 minute · ${fmtHM(item.start)}</p><h2 class="al-title">${esc(timeFor(item.title))}</h2>
       <p class="al-sub">${esc(COACH_VOICES[profile.coachVoice]?.name || 'Your coach')} is calling you.</p><button class="btn btn-primary btn-block" id="al-ok">I'm on it</button></div>`;
  if (!el.isConnected) document.body.appendChild(el);
  alarm.on = item;
  el.querySelector('#al-ok').addEventListener('click', stopAlarm);
  loudSession(true);
  unlockAudio();
  if (navigator.vibrate) navigator.vibrate(rude ? [600, 120, 600, 120, 900] : [300, 200, 300]);
  if (rude) { scarySound(); alarm.timer = setTimeout(stopAlarm, 9000); return; }
  // one call, like a person reminding you (the card stays until you tap it, or a minute passes)
  alarm.timer = setTimeout(stopAlarm, test ? 15000 : 60000);
  cachedClip(profile.coachVoice, item.title).then(buf => (buf ? playClip(buf) : false))
    .then(ok => { if (!ok && alarm.on) say(LINES.alarm(charOf()), { force: true }); });
}
function stopAlarm() {
  clearTimeout(alarm.timer); alarm.on = null;
  stopVoice();
  document.getElementById('alarm')?.remove();
  setTimeout(() => { if (!alarm.on) loudSession(false); }, 400);
}

/** A jump-scare: a distorted sub drone, a dissonant screech sliding down and a burst of noise. */
function scarySound() {
  const c = audioCtx();
  if (!c) return;
  const t = c.currentTime + 0.02, out = c.createGain(), comp = c.createDynamicsCompressor();
  out.gain.value = 0.9; out.connect(comp).connect(c.destination);
  const shaper = c.createWaveShaper(), k = 60, curve = new Float32Array(1024);
  for (let i = 0; i < 1024; i++) { const x = i / 512 - 1; curve[i] = ((1 + k) * x) / (1 + k * Math.abs(x)); }
  shaper.curve = curve; shaper.connect(out);
  const env = (g, a, peak, hold, rel) => { g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + a); g.gain.setValueAtTime(peak, t + a + hold); g.gain.exponentialRampToValueAtTime(0.0001, t + a + hold + rel); };
  [41.2, 43.65, 61.7].forEach(f => {                                    // rumble
    const o = c.createOscillator(), g = c.createGain(); o.type = 'sawtooth'; o.frequency.value = f;
    env(g, 0.04, 0.5, 2.6, 1.6); o.connect(g).connect(shaper); o.start(t); o.stop(t + 4.5);
  });
  const lfo = c.createOscillator(), lg = c.createGain(); lfo.frequency.value = 11; lg.gain.value = 60; lfo.connect(lg); lfo.start(t); lfo.stop(t + 4.5);
  [1661, 1760, 2349, 2489].forEach((f, i) => {                          // screech, sliding down
    const o = c.createOscillator(), g = c.createGain(); o.type = i % 2 ? 'square' : 'sawtooth';
    o.frequency.setValueAtTime(f, t + 0.15); o.frequency.exponentialRampToValueAtTime(f * 0.45, t + 3.2); lg.connect(o.frequency);
    env(g, 0.02, 0.16, 1.9, 1.2); o.connect(g).connect(out); o.start(t + 0.15); o.stop(t + 4.5);
  });
  const n = c.createBuffer(1, c.sampleRate * 1.5, c.sampleRate), d = n.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 2);
  const src = c.createBufferSource(), bp = c.createBiquadFilter(), g = c.createGain();
  src.buffer = n; bp.type = 'bandpass'; bp.Q.value = 2; bp.frequency.setValueAtTime(3000, t); bp.frequency.exponentialRampToValueAtTime(300, t + 1.4);
  g.gain.value = 0.8; src.connect(bp).connect(g).connect(out); src.start(t);
}
window.AgonAlarm = { ring: (title, start) => ringAlarm({ key: 'test', title, start: start ?? (new Date().getHours() * 60 + new Date().getMinutes() + 1) }, { test: true }), stop: stopAlarm, isRude, todaysSchedule };

/* The coach says the actual name ("Time to walk the dog"): recorded once in the coach's voice while online,
   kept on the phone, and played offline from then on. Until it's recorded, the coach's stock alarm line plays. */
const VOICE_API = 'https://agon-voice.willverwey.workers.dev';
const VERBS = new Set(('walk go read study do call take clean cook eat run meditate stretch practice write work pick feed water buy pay check wash make get start finish ' +
  'prepare pack drink sleep wake play train review send visit meet learn journal brush shower lift jog swim ride drive leave hit tidy plan file vacuum fold ' +
  'empty open close watch listen pray stand sit text email reply book order collect drop charge change fix help finish tidy update').split(' '));
/** "Time to walk the dog" for things you do, "Time for leg day" for everything else. */
function timeFor(title) {
  const t = String(title || '').trim().replace(/^[A-Z](?=[a-z ])/, ch => ch.toLowerCase());
  return `${VERBS.has(t.split(/\s+/)[0].toLowerCase()) ? 'Time to' : 'Time for'} ${t}`;
}
const ALARM_SAY = {
  coach: t => `Heads up. ${timeFor(t)}.`,
  mentor: t => `Just a gentle reminder. It's almost ${timeFor(t).replace(/^T/, 't')}.`,
  sergeant: t => `On your feet! ${timeFor(t)}! Move it!`,
  hype: t => `Yo! ${timeFor(t)}! Let's go!`,
  cheer: t => `Hey hey! ${timeFor(t)}! You've got this!`,
  pro: t => `One minute out. ${timeFor(t)}.`,
};
const alarmText = (key, title) => (ALARM_SAY[key] || ALARM_SAY.coach)(title);
const alarmVoice = key => (VOICE_PACKS[key] || VOICE_PACKS.coach).voice;
const clipUrl = (key, title) => `${VOICE_API}/speak?voice=${alarmVoice(key)}&text=${encodeURIComponent(alarmText(key, title))}`;
async function cachedClip(key, title) {
  try { const c = await caches.open('voice-alarms'); const r = await c.match(clipUrl(key, title)); return r ? await r.arrayBuffer() : null; } catch { return null; }
}
/** Record (once) the name lines for what's coming up, in the chosen coach's voice. Quietly retries later if offline. */
let prefetching = false;
async function prefetchAlarmClips() {
  if (prefetching || !navigator.onLine || profile.alarms === false || !('caches' in window)) return;
  prefetching = true;
  try {
    const c = await caches.open('voice-alarms'), key = profile.coachVoice, titles = [...new Set(upcomingSchedule(7).map(x => x.title))].filter(t => !isRude(t)).slice(0, 40);
    for (const t of titles) {
      const url = clipUrl(key, t);
      if (await c.match(url)) continue;
      const r = await fetch(url).catch(() => null);
      if (!r || !r.ok || !/audio/.test(r.headers.get('Content-Type') || '')) break;   // the voice service is busy or out for today: try again later
      await c.put(url, r);
    }
  } finally { prefetching = false; }
}
async function playClip(buf) {
  const c = audioCtx();
  if (!c || !buf) return false;
  try {
    if (c.state === 'suspended') await c.resume().catch(() => null);
    const b = await c.decodeAudioData(buf.slice(0)), src = c.createBufferSource();
    src.buffer = b; src.connect(c.destination); src.start();
    return await new Promise(res => { src.onended = () => res(true); setTimeout(() => res(true), b.duration * 1000 + 500); });
  } catch { return false; }
}

/** The schedule for the next few days, with real times (for reminders while Agōn is closed). */
function upcomingSchedule(days = 7) {
  const today = localDate(), out = [], R = getRoutine(), skips = new Set(R.skips || []);
  for (let k = 0; k < days; k++) {
    const date = addDays(today, k), i = weekdayIdx(date), done = k === 0 ? tasksDone(date) : new Set();
    const at = start => new Date(`${date}T00:00:00`).getTime() + start * 60000;
    eventsOn(date).filter(e => !e.done).forEach(e => { const s = findSession(e.sid); if (s) out.push({ at: at(e.start), start: e.start, title: s.w.session_title }); });
    if (!skips.has(date)) dayItems(i, R).filter(x => x.task && !done.has(taskKey(i, x.slot))).forEach(x => out.push({ at: at(x.slot.start), start: x.slot.start, title: x.task.name }));
  }
  const now = Date.now();
  return out.filter(x => x.at > now).sort((a, b) => a.at - b.at);
}

/* ---- Reminders while Agōn is closed: a phone notification a minute before (Web Push). ----
   iPhone: works once Agōn is on the Home Screen (iOS 16.4+). Uses the phone's normal notification sound. */
const push = { key: undefined };
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
async function pushKey() {
  if (push.key !== undefined) return push.key;
  try { const r = await fetch(`${VOICE_API}/push/key`); push.key = r.ok ? (await r.json()).key || null : null; } catch { push.key = null; }
  return push.key;
}
const b64uToBytes = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), ch => ch.charCodeAt(0));
function pushItems() {
  const coach = COACH_VOICES[profile.coachVoice]?.name || 'Your coach';
  return upcomingSchedule(7).slice(0, 150).map(x => isRude(x.title)
    ? { at: x.at, title: 'Something on your schedule', body: `Starts at ${fmtHM(x.start)}. Maybe give it a nicer name.`, tag: `agon-${x.at}` }
    : { at: x.at, title: timeFor(x.title), body: `${coach}: it starts in 1 minute (${fmtHM(x.start)}).`, tag: `agon-${x.at}` });
}
async function pushPost(body) {
  const r = await fetch(`${VOICE_API}/push/sync`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return r.ok ? r.json() : Promise.reject(new Error(`sync ${r.status}`));
}
/** Send the schedule to the reminder service when it has changed (so it can notify while Agōn is closed). */
async function syncPush(force = false) {
  if (!profile.pushOn || !pushSupported() || Notification.permission !== 'granted' || !navigator.onLine) return;
  try {
    const reg = await navigator.serviceWorker.ready, sub = await reg.pushManager.getSubscription();
    if (!sub) return;
    const items = pushItems(), sig = JSON.stringify([sub.endpoint, items]);
    if (!force && localStorage.getItem('agon_push_sig') === sig) return;
    await pushPost({ sub: sub.toJSON(), items });
    localStorage.setItem('agon_push_sig', sig);
  } catch { /* try again next time */ }
}
async function enablePush() {
  if (!pushSupported()) return toast(isIOS() && !isStandalone() ? 'Add Agōn to your Home Screen first (Share → Add to Home Screen), then open it from there.' : "This browser can't show reminders.");
  const key = await pushKey();
  if (!key) return toast("Reminders aren't switched on yet. Your in-app alarm still works.");
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return toast('Notifications are blocked. Allow them in your phone settings to get reminders.');
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(key) });
    profile.pushOn = true; saveProfile();
    await pushPost({ sub: sub.toJSON(), items: pushItems(), test: true });
    localStorage.removeItem('agon_push_sig');
    toast("Reminders are on. You'll get a heads-up a minute before each thing on your schedule.");
  } catch { toast("Couldn't switch reminders on. Try again in a moment."); }
  renderPushBtn();
}
async function disablePush() {
  profile.pushOn = false; saveProfile();
  try { const reg = await navigator.serviceWorker.ready, sub = await reg.pushManager.getSubscription(); if (sub) { await pushPost({ sub: sub.toJSON(), off: true }).catch(() => null); await sub.unsubscribe(); } } catch { /* fine */ }
  localStorage.removeItem('agon_push_sig');
  renderPushBtn();
}
function renderPushBtn() {
  const b = $('#btn-push');
  if (!b) return;
  const on = !!profile.pushOn && pushSupported() && Notification.permission === 'granted';
  b.querySelector('span').textContent = on ? 'Reminders when Agōn is closed: on' : 'Remind me when Agōn is closed';
  b.classList.toggle('is-on', on);
}

/* ---------- Alarms in the phone's Clock app ----------
   iPhone: a one-time Shortcut ("AgonWeekly") turns today's schedule into Clock alarms, which ring on silent with Agōn
   closed. Android: each item opens the Clock app with the alarm filled in. The coach's voice can be downloaded as a
   sound file to pick as the alarm tone. */
const isAndroid = () => /Android/i.test(navigator.userAgent);
const SHORTCUT = 'AgonWeekly'; // must equal the .shortcut file name
function clockItems() {
  const now = nowMinutes();
  return todaysSchedule().map(x => {
    const at = Math.max(0, x.start - 1);
    return { at, title: x.title, label: isRude(x.title) ? 'Agōn: something on your schedule' : `Agōn: ${timeFor(x.title)}` };
  }).filter(x => x.at > now);
}
function androidAlarmUrl(x) {
  const q = ['action=android.intent.action.SET_ALARM', `i.android.intent.extra.alarm.HOUR=${Math.floor(x.at / 60)}`, `i.android.intent.extra.alarm.MINUTES=${x.at % 60}`,
    `S.android.intent.extra.alarm.MESSAGE=${encodeURIComponent(x.label)}`, 'B.android.intent.extra.alarm.SKIP_UI=false'];
  return `intent:#Intent;${q.join(';')};end`;
}
/** Agōn Alarms (the companion iPhone app): real alarms for the next 7 days, a minute before each item. */
function agonAlarmUrl() {
  const pad = n => String(n).padStart(2, '0');
  const q = upcomingSchedule(7).map(x => {
    const d = new Date(x.at - 60000);
    if (d.getTime() <= Date.now()) return '';
    const when = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const label = isRude(x.title) ? 'Something on your schedule' : timeFor(x.title);
    return 'a=' + encodeURIComponent(`${when}|${label}`);
  }).filter(Boolean);
  return { url: `agonalarm://set?${q.join('&')}`, n: q.length };
}
const AGON_ALARMS_GET = 'https://github.com/WantingNest/agon-alarms/releases/latest';

/* ---- Auto-update: Agōn uploads the next week; the Agōn Alarms app pulls it and resets its alarms. ---- */
const AA = { key: 'agon_aa_code', tut: 'agon_aa_tut', sig: '' };
const aaCode = () => { try { return localStorage.getItem(AA.key); } catch { return null; } };
function aaItems() {
  // two settings rows first (tiny times, ignored as alarms): the coach's voice and how they phrase it
  const key = profile.coachVoice, fake = 'zzqx', tf = timeFor(fake);
  const tpl = alarmText(key, fake).replace(tf, '{t}').replace(tf.replace(/^T/, 't'), '{tl}');
  const items = upcomingSchedule(7).map(x => [x.at - 60000, isRude(x.title) ? 'Something on your schedule' : timeFor(x.title)]).filter(x => x[0] > Date.now());
  return [[1, `v:${alarmVoice(key)}`], [2, `s:${tpl}`], ...items];
}
async function aaSync(force = false) {
  const code = aaCode();
  if (!code || !navigator.onLine) return false;
  const items = aaItems(), sig = JSON.stringify(items);
  if (!force && sig === AA.sig) return true;   // nothing changed since the last upload
  try {
    const r = await fetch(`${BOARD_URL}/sched`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, items }) });
    if (r.ok) AA.sig = sig;
    return r.ok;
  } catch { return false; }
}
async function aaConnect() {
  let code = aaCode();
  if (!code) {
    const a = new Uint8Array(18); crypto.getRandomValues(a);
    code = [...a].map(b => b.toString(16).padStart(2, '0')).join('');
    try { localStorage.setItem(AA.key, code); } catch { /* private mode */ }
  }
  const ok = await aaSync(true);
  renderAALink();
  if (!ok) toast?.("Couldn't reach the internet — connect again when you're online.");
  location.href = `agonalarm://link?code=${code}`;
}
function aaDisconnect() {
  try { localStorage.removeItem(AA.key); } catch { /* ignore */ }
  AA.sig = ''; renderAALink();
  toast?.('Disconnected. Open Agōn Alarms and tap “Clear all” to remove its alarms.');
}
function renderAALink() {
  const el = $('#aa-link'); if (!el) return;
  if (isNative()) {
    const st = NATIVE.st;
    const next = st && st.next ? new Date(st.next).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : '';
    el.innerHTML = !st ? '<p class="hint" style="margin:10px 0 0">Checking alarms…</p>'
      : st.allowed
        ? `<p class="hint" style="margin:10px 0 6px"><b style="color:var(--accent)">Real alarms are on.</b> They follow your routine by themselves. ${st.count ? `${st.count} set${st.voiced ? `, ${st.voiced} in your coach's voice` : ''}${next ? ` · next ${esc(next)}` : ''}.` : 'Add things to your routine and they appear here.'}</p>
           <button class="btn btn-secondary btn-block" type="button" data-aa="ntest">Test an alarm in 1 minute</button>`
        : `<button class="btn btn-go btn-block" type="button" data-aa="nallow" style="margin-top:10px">Turn on real alarms</button>
           <p class="hint" style="margin:6px 0 0">If nothing pops up: Settings → Apps → Agōn → turn on Alarms.</p>`;
    return;
  }
  el.innerHTML = `<p class="hint" style="margin:10px 0 6px">Want alarms that ring with Agōn closed and on silent? Use the <b>Agōn iPhone app</b>: open it once, tap <b>Allow</b>, and your alarms follow your routine by themselves.</p>
    <button class="btn btn-secondary btn-block" type="button" data-aa="tut">How to get the Agōn app</button>`;
}
function openAATutorial() {
  try { localStorage.setItem(AA.tut, '1'); } catch { /* ignore */ }
  let el = $('#aa-tut');
  if (!el) {
    el = document.createElement('div');
    el.className = 'sheet palette'; el.id = 'aa-tut'; el.inert = true;
    el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-labelledby', 'aa-tut-title');
    document.body.appendChild(el);
    el.addEventListener('click', e => {
      if (e.target.closest('[data-close]')) closeSheets();
      const b = e.target.closest('[data-aa]');
      if (b && b.dataset.aa === 'connect') { closeSheets(); aaConnect(); }
    });
  }
  const step = (n, t, d) => `<li class="aa-step"><span class="aa-n">${n}</span><div><b>${t}</b><p class="hint" style="margin:2px 0 0">${d}</p></div></li>`;
  el.innerHTML = `<div class="grabber"></div>
    <div class="sheet-head"><div><span class="label">New · real alarms</span><h2 id="aa-tut-title">Your coach, as an alarm</h2></div>
      <button class="icon-btn" data-close aria-label="Close"><svg class="ic"><use href="#g-close"/></svg></button></div>
    <p class="hint" style="margin:0 0 12px">The Agōn iPhone app sets real alarms a minute before everything in your routine. They ring on silent, on the lock screen and with Agōn closed, and update by themselves when you change your routine.</p>
    <ol class="aa-steps">
      ${step(1, 'Get the Agōn iPhone app', `Install it once from your computer with Sideloadly. <a href="${AGON_ALARMS_GET}" target="_blank" rel="noopener">Download</a> · needs iOS 26.`)}
      ${step(2, 'Open it and tap Allow', 'The first time, iPhone asks if Agōn can set alarms. Tap <b>Allow</b>. That\'s it.')}
      ${step(3, 'Change your routine anytime', 'Alarms follow along by themselves, in your coach\'s voice.')}
    </ol>
    <a class="btn btn-go btn-block" href="${AGON_ALARMS_GET}" target="_blank" rel="noopener">Download Agōn for iPhone</a>
    <button class="btn btn-secondary btn-block" type="button" data-close style="margin-top:8px">Later</button>`;
  openSheet('#aa-tut');
}
/* ---- Inside the Agōn iPhone app: alarms are built in, the routine goes straight to them. ---- */
const NATIVE = { sig: '', st: null };
function isNative() { return !!(window.AgonNative && window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.agonAlarms); }
function nativePost(msg) { try { window.webkit.messageHandlers.agonAlarms.postMessage(msg); return true; } catch { return false; } }
function nativeSync(force = false) {
  if (!isNative()) return;
  const rows = profile.alarms === false ? [] : aaItems(), sig = JSON.stringify(rows);   // alarms switched off: clear them
  if (!force && sig === NATIVE.sig) return;
  if (nativePost({ type: 'set', rows })) NATIVE.sig = sig;
}
if (typeof window !== 'undefined') {
  window.AgonNative = window.AgonNative || null;
  if (window.AgonNative) window.AgonNative.onStatus = st => { NATIVE.st = st; renderAALink(); };
}
function maybeAATutorial() {
  if (isNative()) return;   // the iPhone app asks for alarm permission itself
  try { if (localStorage.getItem(AA.tut) || aaCode()) return; } catch { return; }
  if (!isIOS() || !profileComplete() || document.querySelector('.sheet.open, .onboard:not([hidden])')) return;
  openAATutorial();
}
/** The whole weekly routine as repeating alarms: same time + label → one alarm on several weekdays. */
function weekClockItems() {
  const map = new Map(), R = getRoutine();
  for (let i = 0; i < 7; i++) dayItems(i, R).forEach(x => {
    const at = Math.max(0, x.slot.start - 1), label = isRude(x.title) ? 'Agōn: something on your schedule' : `Agōn: ${timeFor(x.title)}`;
    const k = `${at}|${label}`; if (!map.has(k)) map.set(k, { at, label, days: [] });
    const d = map.get(k).days; if (!d.includes(DAYS_LONG[i])) d.push(DAYS_LONG[i]);
  });
  return [...map.values()].sort((a, b) => a.at - b.at).slice(0, 60);
}
/** Home-screen app → hand the download to real Safari (it has the downloads list); already in a browser → plain link. */
function shortcutLink() {
  const url = new URL('./AgonWeekly.shortcut', location.href).href;
  return navigator.standalone && url.startsWith('https:') ? `x-safari-${url}` : url;
}
/** Weekday sets the Shortcut knows; anything else is split into these (Mon+Tue → mon, tue). */
function dayCodes(days) {
  let left = new Set(days.map(d => d.slice(0, 3).toLowerCase())); const out = [];
  for (const [code, set] of [['daily', 'mon tue wed thu fri sat sun'], ['weekdays', 'mon tue wed thu fri'], ['mwf', 'mon wed fri'], ['tth', 'tue thu'], ['weekend', 'sat sun']]) {
    const need = set.split(' ');
    if (need.every(d => left.has(d))) { out.push(code); need.forEach(d => left.delete(d)); }
  }
  return [...out, ...left];
}
/** Runs the "AgonWeekly" Shortcut: adds this week's repeating alarms, then deletes the previous Agōn ones. */
/* The Clock app only changes when its Shortcut runs, so Agōn keeps track of what it was last given and offers a one-tap swap. */
const WEEK_KEY = 'agon_week_alarms';
const clockSet = () => { const v = store.get(WEEK_KEY); if (!v) return null; try { return typeof v === 'string' ? JSON.parse(v) : v; } catch { return null; } };
const weekSig = w => (w || []).map(x => `${x.at}|${x.label}|${[...x.days].sort()}`).sort().join('\n');
const markClockSet = week => { store.set(WEEK_KEY, JSON.stringify(week)); setTimeout(checkClockAlarms, 300); };
const clockOutdated = () => { const was = clockSet(); return !!was && weekSig(was) !== weekSig(weekClockItems()); };
let clockLater = '', clockSeen = '';
function checkClockAlarms() {
  let bar = $('#clock-bar');
  const week = isIOS() && !isNative() && clockOutdated() ? weekClockItems() : null, sig = week && weekSig(week) + '#';
  const busy = player.running || makingNow() || document.querySelector('.sheet.open, .onboard:not([hidden])');
  const settled = sig === clockSeen; clockSeen = sig;                    // wait until you've stopped editing
  if (!week || sig === clockLater || busy || !settled) { if (bar) bar.hidden = true; return; }
  if (!bar) {
    bar = document.createElement('div'); bar.id = 'clock-bar'; bar.className = 'clock-bar'; bar.setAttribute('role', 'status'); document.body.append(bar);
    bar.addEventListener('click', e => {
      if (e.target.closest('[data-cb-later]')) { clockLater = clockSeen; bar.hidden = true; }
      else if (e.target.closest('[data-cb-go]')) { markClockSet(weekClockItems()); bar.hidden = true; }
    });
  }
  if (bar.dataset.sig !== sig) {
    bar.dataset.sig = sig;
    bar.innerHTML = `<p><b>Your routine changed</b><span>${week.length ? 'Swap your old Clock alarms for the new ones.' : 'Your routine is empty. Remove its old Clock alarms.'}</span></p><div><button class="btn btn-secondary" type="button" data-cb-later>Later</button><a class="btn btn-go" href="${iosShortcutUrl(week)}" data-cb-go>${week.length ? 'Update alarms' : 'Remove alarms'}</a></div>`;
  }
  bar.hidden = false;
}
function iosShortcutUrl(items) {
  const text = !items.length ? '-' : items.flatMap(x => dayCodes(x.days).map(c => `${fmtHM(x.at)}|${x.label.replace(/\s*[|\n]\s*/g, ' / ')}|${c}`)).join('\n');
  return `shortcuts://run-shortcut?name=${encodeURIComponent(SHORTCUT)}&input=text&text=${encodeURIComponent(text)}`;
}
function ensureClockSheet() {
  if ($('#clock-sheet')) return $('#clock-sheet');
  const el = document.createElement('div');
  el.className = 'sheet palette'; el.id = 'clock-sheet'; el.inert = true;
  el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-labelledby', 'clock-title');
  document.body.appendChild(el);
  el.addEventListener('click', e => {
    if (e.target.closest('[data-close]')) closeSheets();
    if (e.target.closest('#clock-sound')) downloadAlarmSound();
  });
  return el;
}
function openClockSheet() {
  const el = ensureClockSheet(), items = clockItems(), week = weekClockItems(), ios = isIOS(), android = isAndroid();
  const list = items.length
    ? `<ul class="clk-list">${items.map(x => `<li><span class="num">${fmtHM(x.at)}</span><b>${esc(x.label.replace(/^Agōn: /, ''))}</b>${android ? `<a class="btn btn-secondary clk-add" href="${androidAlarmUrl(x)}">Add</a>` : ''}</li>`).join('')}</ul>`
    : '';
  el.innerHTML = `<div class="grabber"></div>
    <div class="sheet-head"><div><span class="label">Alarms a minute before</span><h2 id="clock-title">Add to your Clock app</h2></div>
      <button class="icon-btn" data-close aria-label="Close"><svg class="ic"><use href="#g-close"/></svg></button></div>
    <p class="hint" style="margin:0 0 10px">Clock alarms ring even on silent and with Agōn closed.</p>
    ${list}
    ${ios ? `<ol class="clk-steps">
        <li><span class="aa-n">1</span><div><b>First time only:</b> add the Shortcut. No Files app needed.
          <a class="btn btn-secondary btn-block" style="margin-top:8px" href="${shortcutLink()}">Get the Shortcut in Safari</a>
          <span class="hint" style="display:block;margin-top:8px">In Safari: tap <b>Download</b>, tap the <b>download arrow</b> by the address bar, tap <b>AgonWeekly</b>, then <b>Add Shortcut</b>.</span>
          <a class="hint" style="display:block;padding:8px 0 2px;text-decoration:underline" href="./AgonWeekly.shortcut" target="_blank" rel="noopener">Safari didn't open? Use this link</a></div></li>
        <li><span class="aa-n">2</span><div>Come back here and tap <b>Set my weekly alarms</b>. Tap <b>Allow</b> when iPhone asks.
          ${week.length ? `<a class="btn btn-go btn-block" style="margin-top:8px" href="${iosShortcutUrl(week)}" data-weekset>Set my weekly alarms (${week.length})</a>` : (clockSet() || []).length ? `<a class="btn btn-go btn-block" style="margin-top:8px" href="${iosShortcutUrl([])}" data-weekset>Remove old Agōn alarms</a>` : '<span class="hint">Your weekly routine is empty.</span>'}</div></li>
      </ol>
      <p class="hint" style="margin:6px 0 0">They repeat every week. When you change your routine, Agōn asks you to update: one tap deletes all the old Agōn alarms and sets the new ones. Alarms you made yourself are never touched.</p>` : android ? '<p class="hint" style="margin:8px 0 0">Tap <b>Add</b> on each one: your Clock app opens with the alarm filled in. Tap <b>Save</b>.</p>'
      : '<p class="hint" style="margin:8px 0 0">Open Agōn on your phone to add these to its Clock app.</p>'}
    <div class="clk-sound">
      <button class="btn btn-secondary btn-block" id="clock-sound" type="button">Download your coach's alarm sound</button>
      <p class="hint" style="margin:6px 0 0">${ios ? "Then make it a ringtone: open the file in <b>GarageBand</b> → Share → <b>Ringtone</b>. In Clock, edit an alarm → <b>Sound</b> → pick it."
        : "Then in your Clock app: edit an alarm → <b>Sound</b> / <b>Ringtone</b> → <b>Add</b> or <b>From files</b> → pick the downloaded file."}</p>
    </div>`;
  el.querySelector('[data-weekset]')?.addEventListener('click', () => markClockSet(week));
  openSheet('#clock-sheet');
}
/** Your coach's alarm lines, three times over, as a WAV file to use as the alarm tone. */
async function downloadAlarmSound() {
  const c = charOf(), btn = $('#clock-sound');
  try {
    btn.disabled = true; btn.textContent = 'Making the sound…';
    const pack = c.pack || profile.coachVoice;
    const [idx, mp3] = await Promise.all([fetch(`./voices/${pack}.json`).then(r => r.json()), fetch(`./voices/${pack}.mp3`).then(r => r.arrayBuffer())]);
    const ctx = audioCtx() || new AudioContext();
    const lines = LINES.alarm(c).filter(t => t && idx[t]);
    const bufs = [];
    for (const t of lines) { const [o, l] = idx[t]; bufs.push(await ctx.decodeAudioData(mp3.slice(o, o + l))); }
    if (!bufs.length) throw new Error('no clips');
    const sr = bufs[0].sampleRate, gap = Math.round(sr * 0.35), rest = Math.round(sr * 1.2);
    const one = bufs.reduce((n, b) => n + b.length + gap, 0), total = (one + rest) * 3;
    const out = new Float32Array(total);
    let at = 0;
    for (let r = 0; r < 3; r++) { for (const b of bufs) { out.set(b.getChannelData(0), at); at += b.length + gap; } at += rest; }
    const wav = new DataView(new ArrayBuffer(44 + total * 2)), str = (o, v) => [...v].forEach((ch, i) => wav.setUint8(o + i, ch.charCodeAt(0)));
    str(0, 'RIFF'); wav.setUint32(4, 36 + total * 2, true); str(8, 'WAVEfmt '); wav.setUint32(16, 16, true); wav.setUint16(20, 1, true); wav.setUint16(22, 1, true);
    wav.setUint32(24, sr, true); wav.setUint32(28, sr * 2, true); wav.setUint16(32, 2, true); wav.setUint16(34, 16, true); str(36, 'data'); wav.setUint32(40, total * 2, true);
    for (let i = 0; i < total; i++) wav.setInt16(44 + i * 2, Math.max(-1, Math.min(1, out[i] * 0.98)) * 0x7fff, true);
    const name = `Agon alarm - ${(COACH_VOICES[profile.coachVoice]?.name || 'Coach').replace(/[^\w ]/g, '')}.wav`;
    const file = new File([wav.buffer], name, { type: 'audio/wav' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) await navigator.share({ files: [file], title: name }).catch(() => null);
    else { const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }
    toast('Alarm sound ready');
  } catch { toast("Couldn't make the sound. Try again in a moment."); }
  finally { if (btn) { btn.disabled = false; btn.textContent = "Download your coach's alarm sound"; } }
}

/** Accessibility: segmented controls inside a tablist are tabs, and say which one is selected. */
function syncTabRoles(root = document) {
  root.querySelectorAll('[role="tablist"] > button, [role="tablist"] > .seg-btn').forEach(b => {
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-selected', b.classList.contains('active') || b.getAttribute('aria-pressed') === 'true' ? 'true' : 'false');
  });
}
function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('./sw.js').then(reg => {
    // look for a new version whenever Agōn comes back to the screen (home-screen apps rarely reload)
    document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
    setInterval(() => reg.update().catch(() => {}), 30 * 60000);
  }).catch(e => console.warn('Service worker registration failed', e));
  // a new version took over: reload once so you're on it, but only at a quiet moment (never while you're making or doing something)
  let waiting = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || waiting) return;
    waiting = true;
    let touched = performance.now();
    ['pointerdown', 'keydown', 'scroll'].forEach(n => document.addEventListener(n, () => { touched = performance.now(); }, { capture: true, passive: true }));
    const go = () => {
      if (inTheMiddle() || (!document.hidden && performance.now() - touched < 5000)) return;
      clearInterval(timer);
      try { sessionStorage.setItem('agon_back', currentView); } catch { /* opens on Home */ }
      location.reload();
    };
    const timer = setInterval(go, 2000);
    document.addEventListener('visibilitychange', () => { if (document.hidden) go(); });
  });
}
/** Is the user in the middle of something a reload would throw away? */
function inTheMiddle() {
  const a = document.activeElement, shown = q => $$(q).some(e => e.offsetParent !== null || getComputedStyle(e).position === 'fixed' && !e.hidden && getComputedStyle(e).display !== 'none');
  return makingNow() || !!pos.side || !!pos.front || player.running || ai.busy || ai.state === 'loading' || lab.busy || have.busy || have.items.length > 0 || studioOpen || /^create/.test(currentView) || !!cal.zoom || !!cal.editId
    || !!$('.sheet.open') || document.documentElement.classList.contains('life-open') || !$('#reward').hidden
    || !!(a && a.matches('input:not([type=checkbox]), textarea, select, [contenteditable]')) || shown('.ail-modal, .sx-modal, #onboard, #auth-gate, #alarm-screen');
}

/** Resolves when the loading screen has finished. */
const whenLoaded = () => new Promise(r => (!window.__boot || window.__boot.over ? r() : document.addEventListener('agon:loaded', () => r(), { once: true })));

const bootHalf = () => new Promise(r => (!window.__boot || window.__boot.half || window.__boot.over ? r() : ['agon:boot-half', 'agon:loaded'].forEach(e => document.addEventListener(e, () => r(), { once: true }))));

/* Lines. Around the athlete: 3D strands that orbit without stopping, always drawn behind him.
   Everywhere else: flat layers that fly in through 3D when the page opens, lock into place, and stay still. */
const orbit = { raf: 0, last: 0, t: 0, on: false };
function initOrbit() {
  const card = $('.card.cmd'), stage = $('.cmd-stage');
  if (!card || !stage) return;
  const make = cls => { const c = document.createElement('canvas'); c.className = cls; c.setAttribute('aria-hidden', 'true'); return c; };
  const back = make('orbit-back'), g = back.getContext('2d');
  card.prepend(back);
  const OR = '255,122,26', WH = '255,240,228', TAU = Math.PI * 2, D = 3.4;
  // r radius, y height, a up-down swell, k swells per lap, tx/tz tilt, s laps per second (sign = direction), p start. Kept calm: three plain lines, few dots
  const S = [
    { c: OR, r: 1.30, y: -.26, a: .20, k: 2, tx: .30, tz: .16, s: .018, p: 0, w: 1.7, dots: [[.1, .040, 1]] },
    { c: WH, r: 1.52, y: -.02, a: .22, k: 1, tx: -.24, tz: -.24, s: -.014, p: 2, w: 1.3, dots: [[.35, .066, 0], [.35, .026, 1]] },
    { c: OR, r: 1.40, y: .20, a: .18, k: 2, tx: .20, tz: -.12, s: .012, p: 4, w: 1.2, dots: [] }];
  const at = (q, u, t) => {
    const g = u * TAU + t * q.s * TAU, r = q.r * (1 + .13 * Math.sin(2 * g - t * .18 + q.p));
    let x = r * Math.cos(g), z = r * Math.sin(g), y = q.y + q.a * Math.sin(q.k * u * TAU + t * .26 + q.p);
    const tx = q.tx + .13 * Math.sin(t * .11 + q.p), tz = q.tz + .11 * Math.cos(t * .09 + q.p);     // each strand's plane slowly tumbles
    let c = Math.cos(tx), n = Math.sin(tx), y2 = y * c - z * n; z = y * n + z * c; y = y2;
    c = Math.cos(tz); n = Math.sin(tz); const x2 = x * c - y * n; y = x * n + y * c; x = x2;
    const k = D / (D - z); return { x: x * k, y: y * k, z, k };
  };
  let W = 0, H = 0, R = 1, cx = 0, cy = 0, dpr = 1;
  const size = () => {
    const r = back.getBoundingClientRect(), s = stage.getBoundingClientRect(); if (!r.width) return false;
    dpr = Math.min(2, window.devicePixelRatio || 1);
    if (W !== r.width || H !== r.height) { W = r.width; H = r.height; back.width = Math.round(W * dpr); back.height = Math.round(H * dpr); }
    R = Math.min(s.height * .5, W * .46); cx = s.left - r.left + s.width / 2; cy = s.top - r.top + s.height * .5; return true;
  };
  const near = z => Math.max(0, Math.min(1, (z + 1.6) / 3.2));
  orbit.draw = t => {
    if (!size()) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H); g.lineCap = 'butt';
    for (const q of S) {
      let a = at(q, 0, t);
      for (let i = 0; i < 110; i++) {
        const m = at(q, (i + 1) / 110, t), o = near((a.z + m.z) / 2);
        g.strokeStyle = `rgba(${q.c},${(.08 + .44 * o * o).toFixed(3)})`; g.lineWidth = q.w * (.45 + 1.1 * o);      // far = thin and dim, near = thicker and brighter
        g.beginPath(); g.moveTo(cx + a.x * R, cy + a.y * R); g.lineTo(cx + m.x * R, cy + m.y * R); g.stroke();
        a = m;
      }
      for (const [u, r, solid] of q.dots) {
        const d = at(q, u, t), n = near(d.z), X = cx + d.x * R, Y = cy + d.y * R, rad = Math.max(1, r * R * d.k), o = .25 + .75 * n;
        g.beginPath(); g.arc(X, Y, rad, 0, TAU);
        if (solid) { const h = g.createRadialGradient(X - rad * .35, Y - rad * .4, 0, X, Y, rad); h.addColorStop(0, `rgba(255,226,200,${o})`); h.addColorStop(.45, `rgba(255,128,36,${o})`); h.addColorStop(1, `rgba(150,48,6,${o})`); g.fillStyle = h; g.fill(); }
        else { g.strokeStyle = `rgba(${q.c},${(o * .6).toFixed(3)})`; g.lineWidth = .8 + n; g.stroke(); }
      }
    }
  };
  const frame = now => {
    orbit.raf = 0; if (!orbit.on || document.hidden) return;
    orbit.t += Math.min(.05, (now - orbit.last) / 1000); orbit.last = now; orbit.draw(orbit.t);
    orbit.raf = requestAnimationFrame(frame);
  };
  orbit.set = on => {
    orbit.on = on; if (!on) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return requestAnimationFrame(() => orbit.draw(4));
    if (!orbit.raf) { orbit.last = performance.now(); orbit.raf = requestAnimationFrame(frame); }
  };
  document.addEventListener('visibilitychange', () => { if (!document.hidden && orbit.on) orbit.set(true); });
  whenLoaded().then(() => { if (currentView === 'home') orbit.set(true); });
}
const FLY = (body, i, box = '0 0 360 160') => `<svg viewBox="${box}" preserveAspectRatio="xMaxYMid slice" fill="none" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" style="--i:${i}">${body}</svg>`;
function flyLines() {
  const W = o => `rgba(255,255,255,${o})`, O = o => `rgba(255,122,26,${o})`, wrap = h => `<div class="fly" aria-hidden="true">${h}</div>`;
  const L = W(.66), K = 'rgba(60,16,0,.36)', F = W(.95), P = (c, d, x = '') => `<path stroke="${c}" d="${d}" ${x}/>`, C = (x, y, r, c, fill) => `<circle cx="${x}" cy="${y}" r="${r}" ${fill ? `fill="${c}"` : `stroke="${c}"`}/>`;
  const rings = (x, y, list, c, x2 = '') => list.map(r => `<circle cx="${x}" cy="${y}" r="${r}" stroke="${c}" ${x2}/>`).join('');
  const ART = {
    // Routine: a chain of seven round links, one per day
    calendar: [[0, 2, 4, 6].map(n => C(126 + n * 36, 76, 27, L)).join(''), [1, 3, 5].map(n => C(126 + n * 36, 76, 27, K)).join(''), `<path stroke="${K}" stroke-dasharray="1 8" stroke-width="2.4" d="M80 40C150 18 210 58 270 34S340 22 380 34"/>`, C(198, 49, 4, F, 1) + C(270, 49, 5, F, 1) + C(342, 49, 4, F, 1)],
    // Coach: a soft pulse that swells and settles
    coach: [P(L, 'M80 82.0L84 82.0L88 82.0L92 82.0L96 82.0L100 82.0L104 82.0L108 82.0L112 82.0L116 82.0L120 82.0L124 82.0L128 82.1L132 82.1L136 82.1L140 82.1L144 82.0L148 81.8L152 81.6L156 81.3L160 81.1L164 81.0L168 81.2L172 81.9L176 83.1L180 84.7L184 86.5L188 88.1L192 88.6L196 87.7L200 84.7L204 79.7L208 73.2L212 66.5L216 61.1L220 59.1L224 61.6L228 69.3L232 81.5L236 96.1L240 110.3L244 120.7L248 124.6L252 120.5L256 108.8L260 91.6L264 72.4L268 55.2L272 43.5L276 39.4L280 43.3L284 53.7L288 67.9L292 82.5L296 94.7L300 102.4L304 104.9L308 102.9L312 97.5L316 90.8L320 84.3L324 79.3L328 76.3L332 75.4L336 75.9L340 77.5L344 79.3L348 80.9L352 82.1L356 82.8L360 83.0L364 82.9L368 82.7'), P(K, 'M80 82.0L84 82.0L88 82.0L92 82.0L96 82.0L100 82.0L104 82.0L108 82.0L112 82.0L116 82.0L120 82.0L124 82.0L128 82.0L132 82.0L136 82.0L140 81.9L144 81.8L148 81.8L152 81.7L156 81.7L160 81.9L164 82.2L168 82.7L172 83.3L176 83.9L180 84.4L184 84.3L188 83.6L192 81.9L196 79.5L200 76.5L204 73.7L208 71.9L212 71.8L216 74.2L220 79.2L224 86.2L228 94.0L232 101.0L236 105.3L240 105.5L244 101.0L248 92.2L252 80.6L256 68.6L260 58.7L264 53.1L268 52.8L272 57.8L276 67.0L280 78.1L284 88.8L288 97.0L292 101.3L296 101.6L300 98.3L304 92.8L308 86.6L312 81.0L316 77.1L320 75.1L324 74.9L328 76.1L332 78.0L336 80.0L340 81.6L344 82.8L348 83.3L352 83.4L356 83.1L360 82.8L364 82.4L368 82.1'), P(K, 'M80 82.0L84 82.0L88 82.0L92 82.0L96 82.0L100 82.0L104 82.0L108 82.0L112 82.0L116 82.0L120 82.0L124 82.0L128 82.0L132 82.1L136 82.2L140 82.2L144 82.3L148 82.2L152 82.0L156 81.6L160 81.1L164 80.4L168 79.8L172 79.5L176 79.8L180 81.0L184 83.3L188 86.5L192 90.2L196 93.5L200 95.3L204 94.2L208 89.7L212 81.5L216 70.7L220 59.1L224 49.4L228 44.5L232 46.7L236 56.7L240 73.6L244 94.6L248 115.4L252 131.5L256 139.1L260 136.2L264 123.1L268 102.6L272 79.1L276 57.4L280 41.9L284 35.1L288 37.5L292 47.4L296 61.8L300 77.2L304 90.3L308 99.1L312 102.7L316 101.7L320 97.4L324 91.6L328 85.8L332 81.2L336 78.3L340 77.1L344 77.3L348 78.3L352 79.6L356 80.9L360 81.8L364 82.4L368 82.6', 'stroke-dasharray="1 6" stroke-width="2.2"'), C(328, 78, 15, L) + C(328, 78, 5, F, 1)],
    // Session: flowing waves
    player: [P(L, 'M-10 128C40 60 78 60 104 96s56 44 92 2 62-74 104-46 46 52 80 28') + C(196, 98, 7, L), P(K, 'M60 150c30-60 70-78 104-42s66 30 92-14 64-60 130-52'), P(K, 'M150 10c16 40 52 54 84 34s60-30 82-2 40 34 70 20') + C(246, 28, 4, F, 1), C(300, 52, 26, L) + C(300, 52, 8, F, 1)],
    // Ranks: smooth curves sweeping upwards
    board: [P(L, 'M90 142C170 142 190 118 226 90S290 44 380 40'), P(K, 'M90 156C190 156 220 140 254 112S310 74 380 72'), P(K, 'M90 128C150 128 168 98 200 70S262 26 380 18', 'stroke-dasharray="1 7" stroke-width="2.4"'), C(302, 50, 14, L) + C(302, 50, 5, F, 1) + C(226, 90, 5, F, 1) + C(172, 126, 3.5, F, 1)],
    // Profile: rings, like a fingerprint
    profile: [rings(292, 74, [18, 44], L), rings(292, 74, [31, 70], K, 'stroke-dasharray="60 14"'), rings(292, 74, [57, 98], K, 'stroke-dasharray="2 7"') + rings(292, 74, [84], L, 'stroke-dasharray="120 60" stroke-opacity=".7"'), C(292, 74, 7, F, 1) + C(248, 74, 4, F, 1) + C(341, 103, 4, F, 1)],
    // Train now: round speed trails
    go: [P(L, 'M150 170C190 90 250 40 370 22M196 170C226 112 280 70 370 56'), P(K, 'M172 170C208 100 264 54 370 38M128 170C170 78 236 24 370 4', 'stroke-dasharray="24 10 5 10"'), P(L, 'M220 170C246 124 296 88 370 74', 'stroke-dasharray="1 8" stroke-width="2.4"') + P(K, 'M246 170C268 136 310 106 370 94'), C(268, 62, 9, L) + C(268, 62, 3.5, F, 1) + C(296, 78, 4, F, 1)],
  };
  const panel = k => wrap((ART[k] || ART.player).map((b, i) => FLY(b, i)).join(''));
  $$('.cal-head').forEach(h => h.insertAdjacentHTML('afterbegin', panel((h.closest('.view')?.id || '').replace('view-', ''))));
  $('.bt-go')?.insertAdjacentHTML('afterbegin', panel('go'));
  const line = (y, c, dash = '') => `<path stroke="${c}" stroke-width="1.3" ${dash && `stroke-dasharray="${dash}"`} d="M-20 ${y}C60 ${y - 90} 120 ${y + 70} 200 ${y - 10}S330 ${y - 110} 430 ${y - 30}"/>`, B = '0 0 400 800';
  $('.page-bg').innerHTML = wrap([line(150, W(.22)), line(190, O(.5)) + `<circle cx="318" cy="112" r="34" stroke="${W(.22)}"/><circle cx="318" cy="112" r="11" fill="${O(.7)}"/>`, line(235, W(.2), '2 7'), line(560, O(.4), '14 8') + `<circle cx="70" cy="590" r="20" stroke="${W(.18)}"/>`, line(610, W(.12)) + line(640, O(.3), '1 9')].map((b, i) => FLY(b, i, B)).join(''));
}
const replayFly = el => el && el.getAnimations({ subtree: true }).forEach(a => { a.currentTime = 0; a.play(); });

/* Page background, picked in Profile and kept on this device */
const BGS = ['dusk', 'lines', 'mountains', 'black'];
function applyBg(name, save) {
  const bg = BGS.includes(name) ? name : 'dusk';
  document.documentElement.dataset.bg = bg;
  if (save) store.set('agon_bg', bg);
  $$('#bg-pick [data-bg]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.bg === bg)));
}

async function init() {
  applyBg(store.get('agon_bg', 'dusk'));
  flyLines(); initOrbit();
  // after a quiet update, come back to the page you were on
  try { const v = sessionStorage.getItem('agon_back'); sessionStorage.removeItem('agon_back'); if (v && v !== 'home' && TABS.includes(v)) whenLoaded().then(() => { if (currentView === 'home') showView(v); }); } catch { /* Home */ }
  // a new day began while Agōn was open or in the background: refresh everything that depends on the date
  { let day = localDate(); const roll = () => { if (document.hidden || localDate() === day) return; day = localDate(); renderAll(); renderHeaderPills(); if (!player.running && !studioOpen && !/^create/.test(currentView) && !cal.zoom && !$('.sheet.open')) { const y = scrollY; showView(currentView); scrollTo(0, y); } };
    document.addEventListener('visibilitychange', roll); setInterval(roll, 30000); }
  whenLoaded().then(() => { replayFly($('.page-bg')); replayFly($('.bt-go')); });
  $('#bg-pick').addEventListener('click', e => { const b = e.target.closest('[data-bg]'); if (b) applyBg(b.dataset.bg, true); });
  applyHoloColor();
  athlete.init();
  bindNav();
  applyRoutine();
  bindCalendar();
  bindSessionSheet();
  bindQuick();
  bindSpecific();
  bindCustom();
  bindEditor();
  bindWeekBuilder();
  bindLibrary();
  bindHeaderPills();
  bindBodyFat();
  bindDumbbell();
  bindBoard();
  athlete.onPick = g => { if (currentView !== 'home' || studioOpen) return; if (g || muscleSel.g) selectMuscle(g || muscleSel.g); };
  $('#musc-chips').addEventListener('click', e => { const b = e.target.closest('[data-musc]'); if (b) selectMuscle(b.dataset.musc); });
  $('#musc-clear').addEventListener('click', () => selectMuscle(null));
  migrateRoutines();
  if (profile.body && profile.body.fatPct != null) { const b = { ...profile.body }; delete b.fatPct; profile.body = b; saveProfile(); }
  if (!profile.themeOrange) { profile.themeOrange = 1; if (!profile.look || !profile.look.hi || profile.look.hi === 'cyan') { profile.look = { ...(profile.look || {}), hi: 'ember' }; saveProfile(); syncAthlete(); } else saveProfile(); }
  bindPlayer();
  bindSystem();
  bindLab();
  initLife({ toast });
  if (!profileComplete()) openOnboarding();
  updateNet();
  window.addEventListener('online', updateNet);
  window.addEventListener('offline', updateNet);
  $('#ring-fg').style.strokeDasharray = String(RING_C);
  updateWakeUI();
  renderVoiceBtn();
  closeSheets();
  setInterval(() => { if (currentView === 'calendar') renderCalendar(); }, 60000);
  bindSheetSwipe();
  setInterval(checkAlarms, 5000);
  // keep Agōn Alarms in step with the routine (only uploads when something actually changed)
  setInterval(() => { if (isNative()) nativeSync(); else aaSync(); }, 15000);
  setTimeout(() => { if (isNative()) nativeSync(true); }, 2000);
  setTimeout(() => aaSync(), 3000);
  setInterval(() => { if (!document.hidden) checkClockAlarms(); }, 2500);
  document.addEventListener('visibilitychange', () => { if (document.hidden) aaSync(); });
  // first time in: show how real alarms work (iPhone)
  whenLoaded().then(() => setTimeout(maybeAATutorial, 1500));
  document.addEventListener('agon:onboarded', () => setTimeout(maybeAATutorial, 1500));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkAlarms(); else { syncPush(); prefetchAlarmClips(); } });
  setInterval(() => { syncPush(); prefetchAlarmClips(); }, 10 * 60000);
  setTimeout(() => { syncPush(); prefetchAlarmClips(); renderPushBtn(); }, 4000);
  window.addEventListener('online', () => { syncPush(); prefetchAlarmClips(); });
  $('#btn-push')?.addEventListener('click', () => (profile.pushOn && Notification.permission === 'granted' ? disablePush() : enablePush()));
  registerSW();
syncTabRoles();
let tabRaf = 0; new MutationObserver(() => { if (!tabRaf) tabRaf = requestAnimationFrame(() => { tabRaf = 0; syncTabRoles(); }); }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'], childList: true });
  renderAll();
  startAuth();
  window.__boot?.done('app');
  initVoice(audioCtx);
  // get the coach's voice ready once the app has settled (keeps startup smooth)
  // the coach's voice loads behind the loading screen too; if it can't, nobody waits for it
  const voiceIn = () => window.__boot?.done('voice');
  loadPack(charOf().pack).then(voiceIn, voiceIn); setTimeout(voiceIn, 8000);
  whenLoaded().then(() => setTimeout(() => (window.requestIdleCallback || setTimeout)(() => warmVoice(charOf())), 800));
  setAIState('idle');
  refreshStorage();

  await bootHalf(); // the on-device AI starts during the second half of the loading screen
  ai.gpu = await detectWebGPU();
  $('#gpu-status').textContent = ai.gpu.ok ? (ai.gpu.f16 ? 'WebGPU · f16' : 'WebGPU · f32') : 'No WebGPU';
  setAIState(ai.gpu.ok ? 'idle' : 'nogpu', ai.gpu.ok ? undefined : ai.gpu.reason);
  autoStartAI();
  Promise.resolve(ai.loadPromise).finally(() => window.__boot?.done('ai'));   // loaded, not possible, or skipped: either way, let people in
}

init();
