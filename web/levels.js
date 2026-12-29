/* Agōn — levels.js: the four effort levels, and what you tell Agōn after a session. No DOM here. */
import { moveFor, parsePose } from './moves.js';

export const LEVELS = {
  easy: { name: 'Easy', rpe: 6, color: '#FFC078', short: 'A third left', desc: 'Stop with about a third of your reps still in you.' },
  inter: { name: 'Intermediate', rpe: 10, color: '#FF9A4D', short: 'To failure', desc: "Each set goes until you can't do another clean rep." },
  hard: { name: 'Hard', rpe: 10, color: '#FF7A1A', short: 'Sore tomorrow', desc: 'To failure with slow lowering and more sets. Expect sore muscles tomorrow.' },
  impossible: { name: 'Impossible', rpe: 10, color: '#FF4B1F', short: 'Past your limit', desc: 'Past what Agōn thinks you can do. Expect strong muscle soreness for a few days.' },
};
export const LEVEL_KEYS = Object.keys(LEVELS);
export const below = k => LEVEL_KEYS[Math.max(0, LEVEL_KEYS.indexOf(k) - 1)];
const WARM = /warm-up|prep|circles/i;
const CALM = new Set('catcow childpose cobra downdog fold butterfly quadstretch hipflexor greatest figure4 kneehug legup lietwist sidestretch chestopen crossarm tristretch seattwist necktilt calfwall hipcircle legswing toetap foamroll breathe armcircle halo'.split(' '));
const CARDIO = new Set('run jumprope boxing ropes rower bike stairs walk sled shuffle hop swim skater jack burpee climber2 bearcrawl'.split(' '));
// lifts where failing can trap you under the bar or drop it on you: always one clean rep left, whatever the level
const TRAP = new Set('bsquat bench press2 stpress lunge2 goodam deadlift skull hack bulgarian stepup'.split(' '));
const SKILL = new Set('olift getup windmill boxjump broadjump jumpsquat splitjump hspu muscleup tire cuban throwup'.split(' '));
export function kindOf(name) {
  const id = String(moveFor(name)), p = parsePose(id), key = p ? p.key : id.split(/[|:]/)[0], bar = /\|barbell/.test(id) || /barbell/i.test(name);
  if (WARM.test(name) || CALM.has(key)) return 'calm';
  if (SKILL.has(key) || (bar && TRAP.has(key))) return 'guard';
  if (key === 'walk' && !/\|bodyweight/.test(id)) return 'normal';          // loaded carries are strength, not cardio
  return CARDIO.has(key) ? 'cardio' : 'normal';
}
/** The most clean reps (or seconds) Agōn thinks you can do in one set. */
export function predictMax(ex, base = {}, cal = 1) {
  const n = ex.name, own = /^push-?ups?$/i.test(n) ? base.pushups : /^(pull|chin)-?ups?$/i.test(n) ? base.pullups : /^(bodyweight |air )?squats?$/i.test(n) ? base.squats : /^plank$/i.test(n) ? base.plank : null;
  const timed = ex.work_type === 'timed';
  const m = own > 0 ? own * 0.85 : timed ? ex.work_value * 1.3 : ex.work_value + 2;       // plans are written with about two reps to spare
  return Math.max(timed ? 10 : 2, Math.min(timed ? 300 : 60, Math.round(m * cal)));
}
const five = v => Math.max(5, Math.round(v / 5) * 5);
/** Rewrite a session for a level. `estimate(w)` returns its length in minutes. */
export function applyLevel(w, key, { baseline, cal = 1, minutes = 0, estimate, fewer = false } = {}) {
  const L = LEVELS[key]; if (!L) return w;
  w.level = key;
  const main = [];
  for (const ex of w.exercises) {
    const kind = kindOf(ex.name); delete ex.how; delete ex.slack;
    if (kind === 'calm' || ex.difficulty_rpe <= 4) continue;
    if (ex.fixed) { ex.difficulty_rpe = Math.min(L.rpe, kind === 'guard' ? 9 : 10); continue; }        // your own sets and reps stay as you wrote them
    main.push(ex);
    const timed = ex.work_type === 'timed', max = predictMax(ex, baseline, cal), u = timed ? 's' : '';
    ex.difficulty_rpe = L.rpe;
    if (kind === 'cardio' && timed) {
      ex.work_value = five(ex.work_value * { easy: 0.7, inter: 1, hard: 1.15, impossible: 1.3 }[key]); ex.difficulty_rpe = { easy: 6, inter: 8, hard: 9, impossible: 10 }[key];
      ex.how = { easy: 'You should still be able to talk.', inter: 'Fast enough that talking is hard.', hard: 'Push close to your fastest pace.', impossible: 'Hold your fastest pace past the point you want to quit.' }[key]; continue;
    }
    const third = Math.max(1, Math.round(max / 3));
    if (key === 'easy') { ex.work_value = timed ? five(max * 2 / 3) : Math.max(1, max - third); ex.how = timed ? `Stop while you could still hold about ${five(max / 3)} more seconds.` : `Stop at ${ex.work_value}. You should have about ${third} left.`; continue; }
    if (kind === 'guard') {                                               // never to failure
      ex.difficulty_rpe = 9; ex.work_value = timed ? five(max * 0.9) : Math.max(1, max - 1);
      ex.how = 'Stop with one clean rep left. This one is not safe to fail on your own.';
      if (key !== 'inter' && ex.sets < 5) ex.sets++;
      continue;
    }
    ex.work_value = timed ? five(max) : max; ex.slack = 1.45;
    if (key === 'inter') ex.how = timed ? `Hold until your form goes. Agōn expects about ${ex.work_value} seconds.` : `Until you can't do another clean rep. Agōn expects about ${max}.`;
    if (key === 'hard') { if (ex.sets < 5) ex.sets++; ex.slack = 1.6; ex.how = timed ? 'Hold until your form goes.' : 'Until failure. Take 3 seconds to lower every rep.'; }
    if (key === 'impossible') {
      const goal = timed ? five(max * 1.2) : Math.max(max + 2, Math.round(max * 1.2)); if (ex.sets < 4) ex.sets++;
      ex.work_value = goal; ex.slack = 1.8;
      ex.how = timed ? `Agōn thinks you can hold ${five(max)}${u}. When you break, breathe for 10 seconds and go on to ${goal}.` : `Agōn thinks you can do ${max}. When you fail, breathe for 15 seconds, then go on to ${goal}. Clean reps only.`;
    }
  }
  if (fewer) main.forEach(ex => { if (ex.sets > 1) ex.sets--; });
  if (minutes && estimate) for (let i = 0; i < 30 && estimate(w) > minutes * 1.12; i++) {      // same length you asked for: fewer exercises before fewer sets
    const top = main.reduce((a, b) => (b.sets > a.sets ? b : a), main[0]);
    const x = main.filter(e => !e.asked).pop(); if (main.length > 3 && x) { main.splice(main.indexOf(x), 1); w.exercises.splice(w.exercises.indexOf(x), 1); } else if (top && top.sets > 1) top.sets--; else break;
  }
  if (estimate) w.estimated_minutes = estimate(w);
  return w;
}
/** Rough odds of sore muscles the next day. An estimate, never a promise. */
export function soreness(w, { known = {}, daysOff = 2, cal = 0 } = {}) {
  if (!w.level) return null;
  const main = w.exercises.filter(e => e.how), sets = main.reduce((a, e) => a + e.sets, 0), fresh = main.filter(e => !known[e.name]).length / (main.length || 1);
  let p = { easy: 8, inter: 42, hard: 72, impossible: 92 }[w.level] + Math.min(10, sets * 0.5) + (w.level === 'easy' ? 4 : 8) * fresh + (daysOff > 7 ? 8 : 0) + cal;
  p = Math.max(5, Math.min(95, Math.round(p / 5) * 5));
  return { p, word: p >= 85 ? 'almost certain' : p >= 65 ? 'likely' : p >= 35 ? 'possible' : 'unlikely' };
}

/* ---- what you say after a session ---- */
const KEY = 'agon_checks';
export const getChecks = () => { try { const c = JSON.parse(localStorage.getItem(KEY)); return Array.isArray(c) ? c : []; } catch { return []; } };
export function saveCheck(c) { const l = getChecks(), i = l.findIndex(x => x.t === c.t); if (i >= 0) l[i] = c; else l.push(c); try { localStorage.setItem(KEY, JSON.stringify(l.slice(-60))); } catch { /* full */ } }
const STEP = { easy: { lots: 0.03, few: 0, none: -0.06, short: -0.1 }, other: { lots: 0.08, few: 0.04, none: 0, short: -0.08 } };
/** How far your real limit is from the prediction, learned from your answers (1 = spot on). */
export const calibration = () => Math.max(0.7, Math.min(1.5, getChecks().slice(-15).reduce((c, x) => c + ((STEP[x.level] || STEP.other)[x.effort] || 0), 1)));
export const soreCal = () => Math.max(-20, Math.min(20, getChecks().slice(-8).reduce((c, x) => c + ({ no: -5, bit: 0, very: 5 }[x.after] || 0), 0)));
/** Body parts that hurt in the last week. */
export const painNow = (now = Date.now()) => [...new Set(getChecks().filter(x => x.pain && x.pain !== 'no' && now - x.t < 7 * 864e5).map(x => x.pain))];
/** The level to really use, and why, when the one you picked isn't wise today. */
export function allowed(key, { cap = 10, age = null, hours = Infinity, sore = null } = {}) {
  if (cap < 9 && key !== 'easy') return { key: 'easy', why: 'Kept Easy because of what you told Agōn about your health.' };
  if (key === 'impossible' && age != null && age < 18) return { key: 'inter', why: 'Impossible is for adults, so this one goes to failure and no further.' };
  if (key === 'impossible' && hours < 72) return { key: 'inter', why: 'You did an Impossible session in the last 3 days. Your muscles need longer, so this one is Intermediate.' };
  if (sore === 'very' && key !== 'easy') return { key: 'easy', why: "You're very sore, so this one is Easy to let you recover." };
  if (sore === 'bit' && key === 'impossible') return { key: 'hard', why: "You're still a bit sore, so this one is Hard, not Impossible." };
  return { key, why: '' };
}
