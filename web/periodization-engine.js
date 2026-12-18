/* Agōn — periodization-engine.js: goal-specific 4-week block periodization, double progression and auto-regulation.
   Self-contained ES module, no dependencies, 100% offline. Drop-in global: window.AgonScience.
   Reads  localStorage: agon_profile ({ goal, gear|equipment, minutes|sessionMinutes, ... }) and agon_logs ([{ ts, exercise, weight, reps, effort }]).
   Writes localStorage: agon_periodized_plan. Effort labels: 'Easy' | 'Solid' | 'Max' (or a 1-10 RPE number). */
const KEY = 'agon_periodized_plan', STEP = 1.25, DAY = 864e5, CLAMP = (n, a, b) => Math.min(b, Math.max(a, n));
const ls = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked */ } },
};
const snap = (w, s = STEP) => Math.round(w / s) * s;
const day0 = (d = new Date()) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };

/* ---------- exercise library: name|pattern|equipment|role (M main, A accessory, C conditioning)|tendon stress 0-2|joint tags|start kg|goals (s m c f e a) ---------- */
const LIB = `Back Squat|squat|barbell|M|1|knee,back,hip|60|sm;Goblet Squat|squat|dumbbell|M|0|knee|20|smfea;Backpack Squat|squat|backpack|M|0|knee|12|smcfea;Bodyweight Squat|squat|bw|A|0|knee|0|mcfea;Bulgarian Split Squat|squat|dumbbell|A|0|knee|12|msc;Pistol Squat Progression|squat|bw|M|1|knee|0|c;Jump Squat|squat|bw|C|0|knee|0|fe
Deadlift|hinge|barbell|M|1|back,hip|80|sma;Romanian Deadlift|hinge|dumbbell|M|0|back|30|smfa;Backpack Romanian Deadlift|hinge|backpack|M|0|back|15|smcf;Glute Bridge|hinge|bw|A|0||0|smcfea
Bench Press|hpush|barbell|M|1|shoulder|50|sma;Dumbbell Bench Press|hpush|dumbbell|M|0|shoulder|20|smfa;Push-Up|hpush|bw|M|0|wrist|0|mcfea;Backpack Push-Up|hpush|backpack|M|0|wrist|10|smca;Archer Push-Up|hpush|bw|A|1|wrist,shoulder,elbow|0|c;Planche Lean|hpush|bw|A|2|wrist,shoulder|0|c
Overhead Press|vpush|barbell|M|1|shoulder|35|sm;Dumbbell Shoulder Press|vpush|dumbbell|M|0|shoulder|14|smfa;Pike Push-Up|vpush|bw|M|0|shoulder,wrist|0|mcfe;Wall Handstand Hold|vpush|bw|A|2|wrist,shoulder|0|c
Barbell Row|hpull|barbell|M|0|back|50|sma;One-Arm Dumbbell Row|hpull|dumbbell|M|0||24|smfea;Backpack Row|hpull|backpack|M|0|back|12|smcf;Inverted Row|hpull|bar|M|0||0|mcfea
Pull-Up|vpull|bar|M|0|elbow,shoulder|0|smcfa;Chin-Up|vpull|bar|M|1|elbow,shoulder|0|smcf;Front Lever Raise|vpull|bar|A|2|elbow,shoulder|0|c;Dead Hang|vpull|bar|A|1|shoulder|0|ca
Plank|core|bw|A|0|back|0|smcfea;Hanging Knee Raise|core|bar|A|0|shoulder|0|smcfe;Hollow Body Hold|core|bw|A|0||0|mcfe;Dead Bug|core|bw|A|0||0|smfea
Farmer's Carry|carry|dumbbell|A|0|back|20|smfea;Backpack March|carry|backpack|A|0||15|mfe
Burpee|cond|bw|C|0|wrist,knee|0|fe;Mountain Climber|cond|bw|C|0|wrist|0|fe;High Knees|cond|bw|C|0|knee|0|fe;Dumbbell Swing|cond|dumbbell|C|0|back|12|fe;Backpack Thruster|cond|backpack|C|0|knee,shoulder|10|fe;Shadow Boxing|cond|bw|C|0||0|fe
Dumbbell Curl|bi|dumbbell|A|0|elbow|10|m;Backpack Curl|bi|backpack|A|0|elbow|8|m;Diamond Push-Up|tri|bw|A|0|wrist,elbow|0|mc;Overhead Triceps Extension|tri|dumbbell|A|0|elbow|10|m
Heavy Wrist Curl|arm|dumbbell|A|2|wrist,elbow|8|a;Hammer Pronation|arm|dumbbell|A|1|wrist,elbow|5|a;Supination Curl|arm|dumbbell|A|1|elbow|8|a;Radial Deviation Raise|arm|dumbbell|A|2|wrist|5|a;Side-Pressure Wall Push|arm|bw|A|1|shoulder|0|a;Towel Pull-Up|arm|bar|M|2|elbow,wrist|0|a;Back-Pressure Row|arm|dumbbell|M|1|shoulder|20|a`
  .split(/[;\n]/).map(r => { const [name, pat, eq, role, st, tags, kg, goals] = r.split('|'); return { name, pat, eq, role, stress: +st, tags: tags ? tags.split(',') : [], kg: +kg, goals }; });
const HOLD = /Hold|Plank|Lean|Hang/;
const GCODE = { strength: 's', muscle: 'm', calisthenics: 'c', fat_loss: 'f', endurance: 'e', armwrestling: 'a' };
const TPL = {   // session templates, rotated across the training days
  strength: [['squat', 'hpush', 'hpull', 'core'], ['hinge', 'vpush', 'vpull', 'carry'], ['squat', 'hpush', 'vpull', 'core'], ['hinge', 'vpush', 'hpull', 'carry']],
  muscle: [['hpush', 'hpull', 'squat', 'bi', 'tri', 'core'], ['vpush', 'vpull', 'hinge', 'tri', 'bi', 'core'], ['squat', 'hpush', 'hpull', 'hinge', 'bi', 'core']],
  calisthenics: [['hpush', 'vpull', 'squat', 'core'], ['vpush', 'hpull', 'hinge', 'core'], ['hpush', 'vpull', 'squat', 'core']],
  fat_loss: [['cond', 'squat', 'cond', 'hpush', 'cond', 'hpull', 'core'], ['cond', 'hinge', 'cond', 'vpush', 'cond', 'vpull', 'core']],
  endurance: [['cond', 'squat', 'cond', 'hinge', 'cond', 'core'], ['cond', 'hpush', 'cond', 'hpull', 'cond', 'carry']],
  armwrestling: [['arm', 'arm', 'vpull', 'hpull', 'core'], ['arm', 'arm', 'hpush', 'bi', 'core'], ['arm', 'arm', 'hinge', 'hpull', 'core']],
};
const ALLPAT = ['core', 'hpull', 'squat', 'hinge', 'hpush', 'vpull', 'vpush', 'carry'], EXTRA = { strength: ['core', 'carry', 'hpull', 'vpull'], muscle: ['core', 'bi', 'tri', 'carry'], calisthenics: ['core', 'hpull', 'squat'], fat_loss: ['cond', 'core', 'cond'], endurance: ['cond', 'core', 'cond'], armwrestling: ['core', 'hpull', 'bi'] };
const REPS = { strength: { M: [3, 5], A: [6, 10] }, muscle: { M: [6, 10], A: [10, 15] }, calisthenics: { M: [5, 8], A: [8, 12] }, fat_loss: { M: [10, 15], A: [12, 15] }, endurance: { M: [15, 20], A: [15, 20] }, armwrestling: { M: [4, 6], A: [6, 10] } };
const SPREAD = { 2: [0, 3], 3: [0, 2, 4], 4: [0, 1, 3, 4], 5: [0, 1, 2, 4, 5], 6: [0, 1, 2, 3, 4, 5] };
const WEEKS = [{ phase: 'Accumulation', rpe: 7 }, { phase: 'Progression', rpe: 8 }, { phase: 'Intensification', rpe: 9 }, { phase: 'Deload', rpe: 6 }];
const EXP = { beginner: 0.6, intermediate: 1, advanced: 1.25 };

/* ---------- input normalisation ---------- */
const GOAL_ALIAS = [[/strength/i, 'strength'], [/muscle|hypertroph/i, 'muscle'], [/calisthen|skill/i, 'calisthenics'], [/arm.?wrestl/i, 'armwrestling'], [/endur|cardio|stamina/i, 'endurance'], [/fat|condition|weight/i, 'fat_loss']];
const normGoal = g => GCODE[g] ? g : (GOAL_ALIAS.find(([re]) => re.test(g || '')) || [0, 'muscle'])[1];
const gear = list => {
  const s = new Set(['bw']);
  [].concat(list || []).forEach(x => { const k = String(x).toLowerCase(); if (['barbell', 'dumbbell', 'backpack', 'bar'].includes(k)) s.add(k);
    else { if (/gym|barbell/.test(k)) ['barbell', 'dumbbell', 'bar'].forEach(e => s.add(e)); if (/dumbbell/.test(k)) s.add('dumbbell'); if (/backpack/.test(k)) s.add('backpack'); if (/pull.?up|\bbar\b/.test(k)) s.add('bar'); } });
  return s;
};
const INJ = [[/knee/, 'knee'], [/back|spine|lumbar/, 'back'], [/shoulder/, 'shoulder'], [/wrist|hand|arm|grip/, 'wrist'], [/elbow|tendon/, 'elbow'], [/hip/, 'hip']];
const injuries = list => { const raw = [].concat(list || []).map(x => String(x).toLowerCase()); return { tags: new Set(INJ.filter(([re]) => raw.some(r => re.test(r))).map(i => i[1])), raw }; };

/* ---------- strength maths ---------- */
const RIR = { easy: 3, solid: 1, max: 0 };
export function calculateE1RM(weight, reps, effort = 'Solid') {   // Epley, with reps-in-reserve from the effort label (or 10 - RPE)
  const e = typeof effort === 'number' ? 10 - effort : RIR[String(effort).toLowerCase()] ?? 1;
  return +(weight * (1 + (Math.min(+reps, 12) + CLAMP(e, 0, 4)) / 30)).toFixed(1);
}
const loadFor = (e1rm, reps, rir) => e1rm / (1 + (reps + rir) / 30);
const nameOf = x => String(x?.exercise ?? x?.name ?? '').toLowerCase();
const bestE1RM = (logs, name) => Math.max(0, ...(logs || []).filter(l => nameOf(l) === name.toLowerCase() && +l.weight > 0).slice(-40).map(l => calculateE1RM(+l.weight, +l.reps, l.effort)));
export function getWarmupSets(weight) {   // heavy compounds only
  return weight >= 40 ? [[0.5, 6], [0.75, 3], [0.9, 1]].map(([p, reps]) => ({ pct: p * 100, weight: snap(weight * p), reps })) : [];
}

/* ---------- double progression + auto-regulation ---------- */
export function autoRegulate(historyLogs, currentExercise = {}) {
  const logs = historyLogs || ls.get('agon_logs', []), ex = currentExercise, name = nameOf(ex);
  const [lo, hi] = ex.repRange || [8, 12], sets = ex.sets || 3, base = +ex.weight || 0;
  const out = (weight, reps, bumped, reason, e1rm = 0, repRange = [lo, hi]) => ({ name: ex.name || ex.exercise, weight: +weight.toFixed(2), reps, repRange, sets, bumped, e1rm, reason, warmup: getWarmupSets(weight) });
  const mine = logs.filter(l => nameOf(l) === name && l.reps != null);
  if (!mine.length) return out(base, lo, false, 'No history yet: start at the prescribed load.');
  const key = l => day0(l.ts ?? l.date).getTime(), last = Math.max(...mine.map(key)), session = mine.filter(l => key(l) === last);
  const w = Math.max(...session.map(l => +l.weight || 0)), top = session.filter(l => (+l.weight || 0) === w);
  const e1rm = Math.max(...session.map(l => calculateE1RM(+l.weight, +l.reps, l.effort)));
  const hitTop = top.length >= sets && top.every(l => +l.reps >= hi && /^(easy|solid)$/i.test(l.effort));
  if (hitTop && w === 0) return out(0, hi + 1, true, `Bodyweight: all sets at ${hi}+ reps. Add reps or use a harder variation.`, e1rm, [lo, hi + 2]);
  if (hitTop) { const inc = w >= 40 ? 2.5 : 1.25; return out(w + inc, lo, true, `Hit ${hi} reps on all ${sets} sets at ${top[0].effort}: +${inc} kg, reps reset to ${lo}.`, e1rm); }
  if (top.every(l => +l.reps < lo) && top.some(l => /max/i.test(l.effort))) return out(snap(w * 0.95), lo, false, 'Below the rep range at max effort: weight trimmed 5%.', e1rm);
  const next = CLAMP(Math.min(...top.map(l => +l.reps)) + 1, lo, hi);
  return out(w, next, false, next === hi && top.every(l => +l.reps >= hi) ? 'Top of the range but not yet easy: repeat this weight until it feels Solid.' : 'Keep the weight and add a rep.', e1rm);
}

/* ---------- plan generation ---------- */
const restFor = (goal, it) => (it.e.role === 'C' || goal === 'fat_loss' || goal === 'endurance') ? 45 : ((goal === 'strength' || goal === 'armwrestling') && it.e.role === 'M') ? 180 : 90;
const unit = (goal, e) => e.role === 'C' ? [30, 40] : HOLD.test(e.name) ? [20, 40] : REPS[goal][e.role];
const setSec = it => { const m = (it.reps[0] + it.reps[1]) / 2; return it.timed ? m : m * 3 + 15; };   // 3 s per rep + 15 s setup
const sessionSec = (items, mins) => Math.min(300, mins * 9) + items.reduce((t, it) => t + (it.heavy ? 255 : 0) + 30 + it.sets * (setSec(it) + it.rest) - it.rest, 0);   // 5 min warm-up, ramp sets, 30 s changeovers

function buildSession(goal, off, idx, ctx) {
  const { eq, inj, mins, logs, lvl, tendonDays } = ctx, ok = (e, any) => (any || e.goals.includes(GCODE[goal])) && eq.has(e.eq) && !e.tags.some(t => inj.tags.has(t)) && !inj.raw.some(r => r.length > 3 && e.name.toLowerCase().includes(r));
  const gaps = tendonDays.every(o => Math.min(Math.abs(off - o), 7 - Math.abs(off - o)) >= 2);   // >= 48 h from every other tendon session
  let tendon = false; const used = new Set(), items = [];
  const add = (pat, k) => {
    let c = LIB.filter(e => e.pat === pat && ok(e) && !used.has(e.name));
    if (!c.length) c = LIB.filter(e => e.pat === pat && ok(e, true) && !used.has(e.name));   // goal pool exhausted: any safe movement of that pattern
    const hard = c.filter(e => e.stress === 2); c = c.filter(e => e.stress < 2);
    if (gaps && !tendon && hard.length && (goal === 'calisthenics' || goal === 'armwrestling' || !c.length)) c = hard.concat(c);   // at most one high-stress movement per session
    const e = c[(idx + k) % (c.length || 1)]; if (!e) return false;
    if (e.stress === 2) tendon = true;
    const reps = unit(goal, e), timed = e.role === 'C' || HOLD.test(e.name), e1 = timed ? 0 : bestE1RM(logs, e.name), mid = Math.round((reps[0] + reps[1]) / 2);
    const w1 = e.kg > 0 || e1 > 0 ? Math.max(0, snap(e1 ? loadFor(e1, mid, 3) : e.kg * EXP[lvl])) : 0;   // from logged e1RM (RPE 7), else a scaled starter load
    used.add(e.name); const it = { e, sets: e.role === 'M' ? 3 : 2, reps, timed, w1, heavy: e.role === 'M' && w1 >= 40 }; it.rest = restFor(goal, it); items.push(it); return true;
  };
  TPL[goal][idx % TPL[goal].length].forEach(add);
  const pats = EXTRA[goal].concat(ALLPAT); let xi = 0, guard = 0;
  while (guard++ < 300) {   // fit the session to the time budget (+/- 3 min): add sets, then movements; or trim
    const t = sessionSec(items, mins);
    if (t > mins * 60 + 180) { const it = [...items].reverse().find(i => i.sets > 2); if (it) it.sets--; else if (items.length > 2) items.pop(); else { const o = items.find(i => i.sets > 1); if (o) o.sets--; else if (items.length > 1) items.pop(); else break; } }
    else if (t < mins * 60 - 180) {
      const low = items.find(i => i.sets < 3), more = xi < pats.length && items.length < 12, cap = items.find(i => i.sets < (i.timed ? 8 : 6) && i.sets <= Math.min(...items.map(x => x.sets)));
      if (low) low.sets++; else if (more) add(pats[xi], items.length + xi++); else if (cap) cap.sets++; else break;   // sets to 3, then movements, then more sets
    }
    else break;
  }
  if (tendon) tendonDays.push(off);
  return { off, items, tpl: TPL[goal][idx % TPL[goal].length], mins };
}

function weekOf(base, w, mins) {
  const items = base.items.map(it => ({ ...it }));
  if (w === 3) { let over = items.reduce((a, it) => a + it.sets, 0) - Math.ceil(items.reduce((a, it) => a + it.sets, 0) / 2); for (let k = items.length - 1; over > 0; k = (k + items.length - 1) % items.length) if (items[k].sets > 1) { items[k].sets--; over--; } else if (items.every(i => i.sets === 1)) break; }   // deload: exactly half the sets
  const exercises = items.map(it => {
    const [lo, hi] = it.reps, mid = Math.round((lo + hi) / 2), loaded = it.w1 > 0; let weight = it.w1, reps = mid;
    if (w === 1) { if (loaded && snap(it.w1 * 1.025) > it.w1) weight = snap(it.w1 * 1.025); else reps = Math.min(hi, mid + 1); }   // +2.5% load, or +1 rep when the load can't move
    if (w === 2) { reps = hi; if (loaded) weight = Math.max(snap(it.w1 * 1.05), snap(it.w1 * 1.025)); }
    if (w === 3 && loaded) weight = snap(it.w1 * 0.9);
    return { name: it.e.name, pattern: it.e.pat, sets: it.sets, repRange: [lo, hi], reps, weight, rpe: WEEKS[w].rpe, restSec: it.rest, timed: it.timed, tendon: it.e.stress === 2, warmup: it.heavy ? getWarmupSets(weight) : [] };
  });
  let total = sessionSec(items, mins);
  if (w === 3 && total < mins * 60 - 180) {   // deload keeps the session length: the freed time becomes low-stress mobility and prehab
    const sec = Math.max(60, Math.round((mins * 60 - total - 30) / 30) * 30);
    exercises.push({ name: 'Mobility & tendon prehab flow', pattern: 'mobility', sets: 1, timed: true, durationSec: sec, reps: sec, repRange: [sec, sec], weight: 0, rpe: 3, restSec: 0, tendon: false, warmup: [] }); total += 30 + sec;
  }
  return { day: base.off, focus: base.tpl.slice(0, 3).join(' + '), week: w + 1, phase: WEEKS[w].phase, deload: w === 3, estMinutes: Math.round(total / 60), exercises };
}

export function generateSmartPlan(profile = {}) {
  const p = { ...ls.get('agon_profile', {}), ...profile }, goal = normGoal(p.goal), days = CLAMP(Math.round(+p.daysPerWeek || 3), 2, 6);
  const ctx = { eq: gear(p.equipment || p.gear), inj: injuries(p.injuries), mins: CLAMP(+(p.sessionMinutes || p.minutes) || 45, 15, 120), logs: ls.get('agon_logs', []), tendonDays: [], lvl: EXP[p.experienceLevel] ? p.experienceLevel : 'beginner' };
  const bases = SPREAD[days].map((off, i) => buildSession(goal, off, i, ctx));
  const plan = { version: 1, goal, daysPerWeek: days, sessionMinutes: ctx.mins, experienceLevel: ctx.lvl, startDate: day0().toISOString(), createdAt: Date.now(),
    weeks: WEEKS.map((wk, w) => ({ week: w + 1, phase: wk.phase, sessions: bases.map(b => weekOf(b, w, ctx.mins)) })) };
  ls.set(KEY, plan);
  return plan;
}

export function getTodaysSession(plan = ls.get(KEY, null) || (ls.get('agon_profile', null) ? generateSmartPlan() : null)) {   // builds a plan on first use
  if (!plan) return null;
  const since = Math.floor((day0() - day0(plan.startDate)) / DAY); if (since < 0) return null;
  const w = Math.floor(since / 7) % 4, s = plan.weeks[w].sessions.find(x => x.day === since % 7);
  if (!s) return { rest: true, week: w + 1, phase: plan.weeks[w].phase };
  const logs = ls.get('agon_logs', []);
  return { ...s, exercises: s.exercises.map(ex => {
    if (s.deload || ex.timed) return ex;
    const r = autoRegulate(logs, ex); return r.bumped ? { ...ex, weight: r.weight, reps: r.reps, repRange: r.repRange, warmup: r.warmup, note: r.reason } : ex;   // live double progression
  }) };
}

if (typeof window !== 'undefined') window.AgonScience = { generateSmartPlan, autoRegulate, calculateE1RM, getWarmupSets, getTodaysSession };
if (typeof document !== 'undefined') document.addEventListener('agon:onboarded', e => generateSmartPlan(e.detail || {}));   // new profile from onboarding -> fresh 4-week block
