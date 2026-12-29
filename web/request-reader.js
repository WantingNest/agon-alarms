/* Agōn — request-reader.js: reads what you typed for a workout and pulls out exactly what you asked for:
   which exercises (with your own sets, reps, time, weight), and what you said you do NOT want. No DOM here. */
import { readScheme } from './plan-reader.js';

const up = s => s.replace(/(^|[\s-])([a-z])/g, (m, a, b) => a + b.toUpperCase());
const SAME = [
  [/[’`]/g, "'"], [/×/g, 'x'], [/[–—]/g, '-'], [/\bdumb?bb?[ea]ll?(s?)\b/g, 'dumbbell'], [/\bbar ?bells?\b|\bbarbel\b/g, 'barbell'], [/\bkettle ?bells?\b/g, 'kettlebell'], [/\bbench ?pres+(es)?\b/g, 'bench press'],
  [/\bpull[- ]?downs?\b/g, 'pulldown'], [/\bpush[- ]?downs?\b/g, 'pushdown'], [/\bpush[- ]?ups?\b|\bpress[- ]ups?\b/g, 'push-up'], [/\bpull[- ]?ups?\b/g, 'pull-up'], [/\bchin[- ]?ups?\b/g, 'chin-up'], [/\bsit[- ]?ups?\b/g, 'sit-up'], [/\bstep[- ]?ups?\b/g, 'step-up'], [/\bmuscle[- ]?ups?\b/g, 'muscle-up'],
  [/\brdl'?s?\b/g, 'romanian deadlift'], [/\bohp\b/g, 'overhead press'], [/\bdead ?lifts?\b/g, 'deadlift'], [/\bbulgarian splits?\b(?! squat)/g, 'bulgarian split squat'], [/\bbulgarians\b/g, 'bulgarian split squat'], [/\bfly(?:e?s|es|e)\b|\bflies\b/g, 'fly'], [/\bskull ?crushers?\b/g, 'skullcrusher'],
  [/\bjumping jacks?\b/g, 'jumping jack'], [/\bclean (?:and|&) (jerk|press)/g, 'clean-and-$1'], [/\bdb\b/g, 'dumbbell'], [/\bbb\b/g, 'barbell'], [/\bkb\b/g, 'kettlebell'], [/\btricep'?s?\b/g, 'triceps'], [/\bbicep'?s?\b/g, 'biceps'],
];
// everyday gym words → [pattern, name, [equipment, best first], load, what it trains, timed]
const D = 'dumbbells', B = 'barbell', C = 'cables', M = 'machines', W = 'bodyweight', K = 'kettlebell', N = 'bands';
export const COMMON = [
  ['bench press|bench(?! dips?)', 'Bench Press', [B, D, M], 'heavy', 'push'], ['incline (?:bench )?press|incline bench', 'Incline Bench Press', [B, D, M], 'medium', 'push'], ['dumbbell (?:bench )?press', 'Dumbbell Bench Press', [D], 'medium', 'push'], ['incline dumbbell (?:bench )?press', 'Incline Dumbbell Press', [D], 'medium', 'push'],
  ['cable (?:chest )?fly|cable crossovers?', 'Cable Fly', [C], 'light', 'push'], ['dumbbell fly', 'Dumbbell Fly', [D], 'light', 'push'], ['chest fly|fly|pec deck', 'Chest Fly', [D, C, M, N], 'light', 'push'], ['chest press', 'Chest Press', [M, D, B], 'medium', 'push'],
  ['overhead press|shoulder press|military press', 'Overhead Press', [B, D, M, K], 'medium', 'push'], ['arnold press', 'Arnold Press', [D], 'light', 'push'], ['(?:side |dumbbell |cable )?lateral raises?|side raises?|lat raises?', 'Lateral Raise', [D, C, N], 'light', 'push'], ['front raises?', 'Front Raise', [D, C, N], 'light', 'push'],
  ['rear delt (?:fly|raises?)|reverse fly', 'Rear Delt Fly', [D, C, N], 'light', 'pull'], ['face pulls?', 'Face Pull', [C, N], 'light', 'pull'], ['upright rows?', 'Upright Row', [B, D, C], 'light', 'pull'], ['shrugs?', 'Shrug', [D, B], 'medium', 'pull'],
  ['(?:bent[- ]?over |barbell |dumbbell )?rows?', 'Bent-Over Row', [B, D, K, N], 'medium', 'pull'], ['(?:seated )?cable rows?|seated rows?', 'Seated Cable Row', [C, M], 'medium', 'pull'], ['(?:one|single)[- ]arm rows?', 'One-Arm Dumbbell Row', [D], 'medium', 'pull'], ['t[- ]?bar rows?', 'T-Bar Row', [B], 'medium', 'pull'], ['(?:lat )?pulldown', 'Lat Pulldown', [M, C, N], 'medium', 'pull'],
  ['(?:dumbbell )?(?:biceps )?curls?', 'Biceps Curl', [D, B, C, N], 'light', 'pull'], ['barbell curls?', 'Barbell Curl', [B], 'light', 'pull'], ['hammer curls?', 'Hammer Curl', [D], 'light', 'pull'], ['preacher curls?', 'Preacher Curl', [B, D], 'light', 'pull'], ['concentration curls?', 'Concentration Curl', [D], 'light', 'pull'],
  ['(?:triceps )?pushdown', 'Triceps Pushdown', [C, N], 'light', 'push'], ['(?:triceps|overhead triceps|overhead) extensions?', 'Overhead Triceps Extension', [D, C, N], 'light', 'push'], ['skullcrusher', 'Skullcrusher', [B, D], 'light', 'push'], ['(?:triceps )?kickbacks?', 'Triceps Kickback', [D, C], 'light', 'push'], ['bench dips?', 'Bench Dip', [W], '', 'push'], ['dips?', 'Dip', [W], '', 'push'],
  ['push-up', 'Push-Up', [W], '', 'push'], ['pull-up', 'Pull-Up', ['pullup_bar'], '', 'pull'], ['chin-up', 'Chin-Up', ['pullup_bar'], '', 'pull'], ['muscle-up', 'Muscle-Up', ['pullup_bar'], '', 'pull'],
  ['squats?', 'Squat', [W], '', 'lower'], ['bodyweight squats?|air squats?', 'Bodyweight Squat', [W], '', 'lower'], ['back squats?|barbell squats?', 'Barbell Back Squat', [B], 'heavy', 'lower'], ['front squats?', 'Front Squat', [B, D, K], 'medium', 'lower'], ['goblet squats?', 'Goblet Squat', [D, K], 'medium', 'lower'], ['split squats?', 'Split Squat', [W], '', 'lower'], ['bulgarian split squats?', 'Bulgarian Split Squat', [W], '', 'lower'], ['pistol squats?|pistols', 'Pistol Squat', [W], '', 'lower'], ['jump squats?|squat jumps?', 'Jump Squat', [W], '', 'lower'],
  ['romanian deadlift', 'Romanian Deadlift', [B, D, K], 'medium', 'lower'], ['sumo deadlift', 'Sumo Deadlift', [B, K, D], 'heavy', 'lower'], ['deadlift', 'Deadlift', [B, D, K], 'heavy', 'lower'], ['(?:walking |forward )?lunges?', 'Lunge', [W], '', 'lower'], ['reverse lunges?', 'Reverse Lunge', [W], '', 'lower'], ['leg press(?:es)?', 'Leg Press', [M], 'heavy', 'lower'], ['leg extensions?', 'Leg Extension', [M], 'medium', 'lower'], ['(?:leg|hamstring) curls?', 'Leg Curl', [M, N], 'medium', 'lower'],
  ['(?:standing )?calf raises?', 'Calf Raise', [W], '', 'lower'], ['hip thrusts?', 'Hip Thrust', [B, D, W], 'medium', 'lower'], ['glute bridges?', 'Glute Bridge', [W], '', 'lower'], ['box jumps?', 'Box Jump', [W], '', 'lower'], ['wall sits?', 'Wall Sit', [W], '', 'lower', 1],
  ['planks?', 'Plank', [W], '', 'core', 1], ['side planks?', 'Side Plank', [W], '', 'core', 1], ['crunch(?:es)?', 'Crunch', [W], '', 'core'], ['sit-up', 'Sit-Up', [W], '', 'core'], ['(?:hanging )?leg raises?', 'Leg Raise', [W], '', 'core'], ['hanging knee raises?', 'Hanging Knee Raise', ['pullup_bar'], '', 'core'], ['russian twists?', 'Russian Twist', [W], '', 'core'], ['mountain climbers?', 'Mountain Climber', [W], '', 'core', 1], ['dead bugs?', 'Dead Bug', [W], '', 'core'],
  ['burpees?', 'Burpee', [W], '', 'cardio'], ['kettlebell swings?|swings?', 'Kettlebell Swing', [K, D], 'medium', 'lower'], ['wall balls?', 'Wall Ball', ['other'], '', 'cardio'], ['thrusters?', 'Thruster', [B, D, K], 'light', 'cardio'], ['farmer\'?s? (?:carry|carries|walks?)', "Farmer's Carry", [D, K], 'heavy', 'grip', 1], ['jump(?:ing)? rope|skipping', 'Jump Rope', [W], '', 'cardio', 1], ['jumping jack', 'Jumping Jack', [W], '', 'cardio', 1], ['high knees', 'High Knees', [W], '', 'cardio', 1],
  ['(?:treadmill )?(?:run|running|jog|jogging)', 'Run', [W], '', 'cardio', 1], ['sprints?', 'Sprint', [W], '', 'cardio', 1], ['(?:exercise |stationary )?(?:bike|cycling)', 'Exercise Bike', [M], '', 'cardio', 1], ['rowing(?: machine)?', 'Rowing Machine', [M], '', 'cardio', 1],
].map(r => ({ re: new RegExp(`(?:^|[^a-z-])((?:${r[0]}))(?![a-z-])`, 'g'), n: r[1], eqs: r[2], load: r[3] || undefined, t: [r[4]], mode: r[5] ? 'timed' : undefined }));

const NOT = /\b(?:no(?! (?:more|less|longer) than)|not(?! (?:only|just|more|less|longer))|without|avoid(?:ing)?|skip|never|(?:don'?t|do not|didn'?t|doesn'?t) (?:want|like|give|add|include|do|need|put|use|make|wanna)|stop|instead of|rather than|except(?: for)?|i hate|(?:sick|tired) of|(?:always|keeps?|kept) (?:end\w*|giv\w*|mak\w*|turn\w*|add\w*))\b.*?(?=[.,;!?\n]|\bbut\b|\bjust\b|\bonly\b|\bthen\b|\band (?:give|add|make|include|do|want|i)\b|$)/g;
const NOISE = new Set('a an the of my some any at to in on for me i it is be with and or then first last start end finish finally heavy light slow slowly fast hard easy each every all set sets rep reps x times time next also plus please maybe really good more few couple exercise exercises move moves by as per seconds second sec secs minutes minute min mins kg kgs lb lbs pounds side sides arm leg hand both do doing want that this have having include including like just only add give make create workout session routine today'.split(' '));
const NOT_MOVES = new Set('chest back shoulder shoulders arm arms leg legs biceps triceps abs core glutes glute body full upper lower muscle muscles push pull cardio strength day days week home gym barbell dumbbell kettlebell cable machine bands band bodyweight weight weights warm warm-up up down cool stretch stretches stretching mobility rest hip hips'.split(' '));
const KG = /(\+?\d+(?:\.\d+)?)\s*(kg|kgs|kilos?|lbs?|pounds)\b/;
const singular = w => (/(ss|us|is)$/i.test(w) || w.length < 4 ? w : /(ches|shes|sses)$/.test(w) ? w.slice(0, -2) : w.replace(/s$/, ''));

/**
 * @param text what you typed
 * @param o.has  equipment ids you own · o.known(text) → [{ item, idx, len }] full names from the big list · o.words Set of every word used in exercise names
 * @returns {{ items: object[], exact: boolean, stretch: 'no'|'only'|'end'|'yes', text: string, without: RegExp[], durText: string }}
 */
export function readRequest(text, { has = new Set(), known = () => [], words = new Set() } = {}) {
  let t = ` ${String(text).toLowerCase()} `; for (const [a, b] of SAME) t = t.replace(a, b);
  const refused = []; const yes = t.replace(NOT, m => { refused.push(m); return ' , '; });
  const without = [...new Set(refused.join(' ').split(/[^a-z-]+/).map(singular))].filter(w => w.length > 2 && words.has(w) && !NOISE.has(w) && !NOT_MOVES.has(w)).map(w => new RegExp(`\\b${w.replace('-', '[- ]?')}`, 'i'));
  const hitsIn = s => {
    const hits = [];
    for (const c of COMMON) { c.re.lastIndex = 0; let m; while ((m = c.re.exec(s))) { hits.push({ c, idx: m.index + m[0].length - m[1].length, len: m[1].length }); if (!m[0]) break; } }
    for (const k of known(s)) if (!k.item.t.includes('mobility') || /stretch|pose|circle/i.test(s)) hits.push(k);
    hits.sort((a, b) => b.len - a.len || (a.c ? 0 : 1) - (b.c ? 0 : 1));
    const kept = []; for (const h of hits) if (!kept.some(k => h.idx < k.idx + k.len && k.idx < h.idx + h.len)) kept.push(h);
    return kept.sort((a, b) => a.idx - b.idx);
  };
  const items = [], all = {}; let durText = yes;
  const segs = yes.split(/[,;\n!?:]|\.(?!\d)|\s(?:and|then|plus|followed by|&|\+)\s/);
  for (let raw of segs) {
    let s = raw.replace(/\s+/g, ' ').trim().replace(/^\d+[.)]\s+/, ''); if (!s) continue;
    // numbers first
    const x = {}; let m = readScheme(s);
    const wr = s.match(/\b(\d{2})\s*\/\s*\d{1,2}\b/); if (wr) { all.value = +wr[1]; all.timed = true; s = s.replace(wr[0], ' '); }          // 40/20
    if (m) { x.sets = m.sets; x.value = m.value; x.timed = m.timed; s = `${s.slice(0, m.at)} ${s.slice(m.end)}`; }
    else {
      if ((m = s.match(/(\d+)\s*(?:sets?|rounds?)\b/))) { if (/round/.test(m[0])) all.sets = +m[1]; else x.sets = +m[1]; s = s.replace(m[0], ' '); }
      if ((m = s.match(/(\d+)(?:\s*-\s*\d+)?\s*reps?\b/))) { x.value = +m[1]; s = s.replace(m[0], ' '); }
      else if ((m = s.match(/(\d+)\s*-?\s*(?:s|secs?|seconds?)\b(?!\s*(?:of )?(?:rest|break|off))/)) && !/\brest\b/.test(s)) { x.value = +m[1]; x.timed = true; s = s.replace(m[0], ' '); }
    }
    if ((m = s.match(KG))) { x.weight = `${m[1]} ${/^k/.test(m[2]) ? 'kg' : 'lbs'}`; s = s.replace(m[0], ' '); }
    const min = s.match(/(\d+(?:\.\d+)?)\s*-?\s*(?:min|mins|minutes?)\b/); if (min) s = s.replace(min[0], ' ');
    const hits = hitsIn(` ${s} `), rest = /\brest\b|\bbreak\b/.test(s);
    if (min && x.value == null && hits.length === 1 && (hits[0].c || hits[0].item).mode === 'timed') { x.value = Math.round(+min[1] * 60); x.timed = true; durText = durText.replace(min[0], ' '); }
    if (!hits.length) {
      const ws = s.replace(/^.*\b(?:with|include|including|do|doing|give me|add|want|need|just|only|like)\s+/, '').split(/[^a-z0-9'-]+/).filter(w => w && !NOISE.has(w) && !/^\d/.test(w));
      if (!/\b(workout|session|day|routine|training|week)\b/.test(s) && ws.length && ws.length <= 4 && ws.some(w => words.has(singular(w)) && !NOT_MOVES.has(w) && !NOT_MOVES.has(singular(w))) && ws.every(w => words.has(singular(w)) || words.has(w)))
        items.push({ item: { n: up(ws.map((w, i) => (i === ws.length - 1 ? singular(w) : w)).join(' ')), eq: 'other', t: [], k: [], c: '' }, ...x });
      else if (!rest) { if (x.sets) all.sets = x.sets; if (x.value && !x.timed) all.value = x.value; }
      continue;
    }
    for (const h of hits) {
      let item = h.item;
      if (h.c) { const eq = h.c.eqs.find(e => has.has(e)) || h.c.eqs[0]; const swap = h.c.eqs[0] === B && eq === D && !x.weight && !/dumbbell|skull|preacher/i.test(h.c.n); item = { n: swap ? `Dumbbell ${h.c.n}` : h.c.n, eq: x.weight && h.c.eqs[0] === B && !/dumbbell/.test(s) ? B : eq, t: h.c.t, k: [], load: h.c.load, mode: h.c.mode, common: true }; } else if (/\s-\s/.test(item.n)) item = { ...item, n: item.n.split(/\s-\s/)[0] };
      if (!h.c && !/(biceps|triceps|abs)$/i.test(item.n)) item = { ...item, n: item.n.replace(/\w+$/, singular) };
      if (hits.length === 1) {                                              // "archer pull-up", "landmine press": keep the words that make it that exercise
        const near = ` ${s} `.slice(0, h.idx).split(/[^a-z'-]+/).filter(Boolean), keep = [];
        while (near.length) { const w = near.pop(); if (NOISE.has(w) || NOT_MOVES.has(w) && !/^(barbell|dumbbell|kettlebell|cable|machine|band)$/.test(w) || !(words.has(w) || words.has(singular(w)))) break; keep.unshift(w); }
        if (keep.length && !keep.every(w => item.n.toLowerCase().includes(w))) item = { ...item, n: `${up(keep.join(' '))} ${item.n.replace(/^(Barbell |Dumbbell |Bent-Over |Biceps )+/, '')}`, eq: { barbell: B, dumbbell: D, kettlebell: K, cable: C, machine: M, band: N }[keep[0]] || item.eq };
      }
      if (/\bstretch/i.test(item.n) || !items.some(i => i.item.n === item.n)) items.push({ item, ...(hits.length === 1 || h === hits[0] ? x : {}) });
    }
  }
  // plain "squats": with a bar when you have one and this is clearly a lifting session
  const lifting = items.some(i => i.item.eq === B || i.weight) || /\bheavy|strength\b/.test(yes);
  for (const i of items) if (i.item.n === 'Squat') i.item = lifting && has.has(B) ? { ...i.item, n: 'Barbell Back Squat', eq: B, load: 'heavy' } : { ...i.item, n: i.weight ? 'Barbell Back Squat' : 'Bodyweight Squat', eq: i.weight ? B : W };
  // "20 push-ups"
  for (const i of items) if (i.value == null && !i.timed) { const q = yes.match(new RegExp(`(\\d{1,3})\\s+(?:[a-z]+\\s+)?${i.item.n.toLowerCase().replace(/[^a-z]+/g, '[- ]?')}`)); if (q && +q[1] <= 200) i.value = +q[1]; }
  for (const i of items) { if (i.sets == null) i.sets = all.sets; if (i.value == null && all.value) { i.value = all.value; i.timed = all.timed; } }
  const wants = /\b(stretch\w*|mobility|yoga|flexib\w*|active recovery|recovery (?:session|day|workout))\b/.test(yes), end = /\bstretch\w*.{0,20}\b(?:end|after|finish)|(?:finish|end|cool[- ]?down|then).{0,20}\bstretch/.test(yes);
  const stretch = !wants ? 'no' : items.some(i => !i.item.t.includes('mobility')) ? (end ? 'end' : 'no') : 'only';
  const open = /\b(?:includ\w+|at least|other exercises|more exercises|fill (?:in|up|the)|etc|among|as well as)\b/.test(yes), only = /\b(?:just|only|exactly|nothing else)\b/.test(yes);
  return { items: items.slice(0, 14), exact: items.length > 0 && (only || !open && (items.length > 1 || items[0].sets != null || items[0].value != null)), stretch, text: yes, without, durText };
}
