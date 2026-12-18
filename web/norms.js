/* =========================================================
   Agōn — norms.js
   Fitness levels 1–250, compared with people of your age and sex.

   Scale (every test, and the overall levels):
     Level   1  can't do it yet
     Level  25  half the average for your age and sex
     Level  50  the average person your age and sex
     Level  75  clearly fit: roughly the "good / excellent" line in published norms
     Level 100  elite for your age and sex: competition-athlete standard, about the top 0.1%
     Level 150  national-class
     Level 200  world-class
     Level 250  the strongest / fastest / most enduring person ever recorded for your sex,
                scaled to your age (world records at peak age, reduced with the same age curve)
   Between 100 and 250 the scale is logarithmic: each step is the same % improvement.

   Sources (averages are for the general population unless noted):
   - Push-ups: ACSM push-up norms by age and sex (as published by Topend Sports / Mayo Clinic "good" targets).
   - Bodyweight squats to a chair: Mackenzie (2005), reprinted in ACE's squat assessment protocol.
   - Plank: Strand et al., Int J Exerc Sci (college-age medians ~95–106 s); general adults lower,
     so the average here is set below the college median.
   - Resting heart rate: Canadian Health Measures Survey 2007–09 (mean by age and sex).
   - Squat / bench / deadlift: average untrained adults (ExRx-style standards, ~0.7× bodyweight bench for men);
     level 100 = 90th percentile of drug-tested powerlifters aged 18–35 (Latella et al., J Sci Med Sport 2024).
   - Pull-ups: no representative population data exist; average set from published fitness-test guides
     (most untrained men manage a few, most untrained women none). Estimate.
   - 100 m sprint: untrained adults ~15–17 s (men), ~18–20 s (women). Estimate.
   - Continuous jog: no population norms exist. Estimate.
   Level 250 (world records, men / women):
   - Non-stop push-ups: 10,507, Minoru Yoshida 1980 (last non-stop record Guinness kept). Women: no record; scaled estimate.
   - Squats: no non-stop record; 30,000 in 24 h, Andrei Rosu 2025 (Guinness). Women: scaled estimate.
   - Consecutive pull-ups: 1,224, Kenta Adachi 2024 (Guinness). Women: 48, Irina Rudometkina 2014 (recordholders.org).
   - Plank: 9:38:47, Josef Šálek 2023; 4:30:11, DonnaJean Wilde 2024 (Guinness).
   - Raw lifts, best × bodyweight: squat 4.2× (250.5 kg at 60 kg), bench 2.65× (Lamar Gant), deadlift 4.7× (265 kg at 56 kg);
     women squat 3.25× / deadlift 4.13× (Heather Connor 2018), bench 2.0× (estimate).
   - Non-stop run: 24 h (Sorokin 319.6 km, 2022; Webster 278.6 km, 2025).
   - 100 m: 9.58 Usain Bolt 2009; 10.49 Florence Griffith-Joyner 1988.
   - Resting heart rate: 27 bpm, Martin Brady (Guinness). Women: 30 (estimate).
   ========================================================= */

/** Average (level 50) at age 25 and elite (level 100) at age 25, per sex, plus how fast the average falls with age. */
export const NORMS = {
  pushups:  { label: 'Push-ups', unit: 'reps', m: [22, 80], f: [10, 45], decline: 0.018, r: [10507, 5900], rEst: 'f', src: 'ACSM' },
  squats:   { label: 'Bodyweight squats', unit: 'reps', m: [36, 100], f: [30, 90], decline: 0.014, r: [30000, 27000], rEst: 'mf', src: 'ACE / Mackenzie' },
  pullups:  { label: 'Pull-ups', unit: 'reps', m: [4, 25], f: [1, 15], decline: 0.015, r: [1224, 48], src: 'estimate' },
  plank:    { label: 'Plank', unit: 's', m: [75, 300], f: [65, 270], decline: 0.012, r: [34727, 16211], src: 'Strand et al.' },
  squatX:   { label: 'Squat', unit: '× bodyweight', m: [0.75, 2.83], f: [0.6, 2.26], decline: 0.01, r: [4.2, 3.25], src: 'Latella 2024' },
  benchX:   { label: 'Bench press', unit: '× bodyweight', m: [0.7, 1.95], f: [0.4, 1.35], decline: 0.011, r: [2.65, 2.0], rEst: 'f', src: 'Latella 2024' },
  deadX:    { label: 'Deadlift', unit: '× bodyweight', m: [1.0, 3.25], f: [0.6, 2.66], decline: 0.01, r: [4.7, 4.13], src: 'Latella 2024' },
  jog:      { label: 'Non-stop jog', unit: 'min', m: [12, 120], f: [10, 120], decline: 0.01, r: [1440, 1440], src: 'estimate' },
  sprint:   { label: '100 m sprint', unit: 's', m: [16, 11.0], f: [19, 12.5], decline: 0.006, lower: true, worst: { m: 30, f: 34 }, r: [9.58, 10.49], src: 'estimate' },
  rhr:      { label: 'Resting heart rate', unit: 'bpm', lower: true, r: [27, 30], rEst: 'f', worst: { m: 100, f: 100 }, src: 'CHMS 2007–09' },
};

/** Resting heart rate means by age (Canadian Health Measures Survey). Elite ≈ 40 bpm. */
function rhrAverage(age, sex) {
  const m = sex === 'female' ? [71, 68, 67] : [68, 66, 65];
  return age < 40 ? m[0] : age < 60 ? m[1] : m[2];
}

/** Age multiplier for performance: peak 20–30, gentle rise in the teens, steady decline after 30. */
function ageFactor(age, decline) {
  if (age < 20) return 0.82 + (age - 13) * 0.026;
  if (age <= 30) return 1;
  return Math.max(0.3, 1 - decline * (age - 30));
}

/** Average and elite values for a test at this age and sex. */
export function reference(key, age, sex) {
  const N = NORMS[key], s = sex === 'female' ? 'f' : 'm';
  const rec0 = N.r[s === 'f' ? 1 : 0];
  if (key === 'rhr') return { avg: rhrAverage(age, sex), elite: 40, worst: 100, record: rec0 };
  const k = ageFactor(age, N.decline);
  const [avg25, elite25] = N[s];
  if (N.lower) return { avg: avg25 / k, elite: elite25 / Math.max(k, 0.75), worst: N.worst[s], record: rec0 / Math.max(k, 0.75) };
  return { avg: avg25 * k, elite: elite25 * k, worst: 0, record: rec0 * k };
}

const clamp = (n, a, b) => Math.min(b, Math.max(a, n));

export const MAX_LEVEL = 250;

/** Level 1–250 for one result. */
export function levelFor(key, value, age, sex) {
  if (value == null || Number.isNaN(value)) return null;
  const { avg, elite, worst, record } = reference(key, age, sex);
  const lower = !!NORMS[key].lower || key === 'rhr';
  // beyond elite: logarithmic climb to the world record (level 250)
  const past = lower ? value < elite : value > elite;
  if (past) {
    const r = lower ? elite / value : value / elite, R = lower ? elite / record : record / elite;
    return clamp(Math.round(100 + 150 * Math.log(r) / Math.log(R)), 100, MAX_LEVEL);
  }
  // turn "lower is better" into "higher is better"
  const v = lower ? worst - value : value, a = lower ? worst - avg : avg, e = lower ? worst - elite : elite;
  if (v <= 0) return 1;
  if (v <= a) return clamp(Math.round(1 + 49 * (v / a)), 1, 50);
  return clamp(Math.round(50 + 50 * Math.pow((v - a) / (e - a), 0.75)), 50, 100);
}

/** The value someone of this age/sex would need for a given level (used for "next level" targets). */
export function valueForLevel(key, level, age, sex) {
  const { avg, elite, worst, record } = reference(key, age, sex);
  const lower = !!NORMS[key].lower || key === 'rhr';
  if (level > 100) {
    const t = (level - 100) / 150, R = lower ? elite / record : record / elite, m = Math.pow(R, t);
    return lower ? elite / m : elite * m;
  }
  const a = lower ? worst - avg : avg, e = lower ? worst - elite : elite;
  const v = level <= 50 ? a * (level - 1) / 49 : a + (e - a) * Math.pow((level - 50) / 50, 1 / 0.75);
  return lower ? worst - v : v;
}

/** Which tests feed each level. */
export const GROUPS = {
  strength: ['pushups', 'squats', 'pullups', 'squatX', 'benchX', 'deadX'],
  stamina: ['jog', 'plank', 'rhr'],
  speed: ['sprint'],
};

/**
 * All levels from a baseline: per-test levels, strength / stamina / speed levels and an overall fitness level.
 * baseline: { pushups, squats, pullups, plank, jogMin, sprint100, restingHR, squatKg, benchKg, deadliftKg }
 */
export function computeLevels(baseline, body) {
  if (!body || !body.age || !body.sex) return null;
  const B = baseline || {}, bw = body.weightKg;
  const values = {
    pushups: B.pushups, squats: B.squats, pullups: B.pullups, plank: B.plank, jog: B.jogMin,
    sprint: B.sprint100, rhr: B.restingHR,
    squatX: B.squatKg && bw ? B.squatKg / bw : null,
    benchX: B.benchKg && bw ? B.benchKg / bw : null,
    deadX: B.deadliftKg && bw ? B.deadliftKg / bw : null,
  };
  const tests = {};
  Object.keys(NORMS).forEach(k => {
    const lv = levelFor(k, values[k], body.age, body.sex);
    const ref = reference(k, body.age, body.sex);
    tests[k] = { value: values[k], level: lv, avg: ref.avg, elite: ref.elite, record: ref.record };
  });
  const avgOf = keys => {
    const ls = keys.map(k => tests[k].level).filter(l => l != null);
    return ls.length ? Math.round(ls.reduce((s, l) => s + l, 0) / ls.length) : null;
  };
  const strength = avgOf(GROUPS.strength), stamina = avgOf(GROUPS.stamina), speed = avgOf(GROUPS.speed);
  const parts = [[strength, 2], [stamina, 2], [speed, 1]].filter(([l]) => l != null);
  const overall = parts.length ? Math.round(parts.reduce((s, [l, w]) => s + l * w, 0) / parts.reduce((s, [, w]) => s + w, 0)) : null;
  return { tests, strength, stamina, speed, overall };
}

/** Plain-English band for a level. */
export function levelBand(l) {
  if (l == null) return '';
  return l >= 245 ? 'World record' : l >= 200 ? 'World-class' : l >= 150 ? 'National-class' : l >= 95 ? 'Elite' : l >= 80 ? 'Excellent' : l >= 65 ? 'Above average' : l >= 45 ? 'Average' : l >= 25 ? 'Below average' : 'Starting out';
}

/** Format a value with its unit. */
export function fmtValue(key, v, unitPref = 'kg', bwKg = null) {
  if (v == null) return '—';
  const N = NORMS[key];
  if (N.unit === '× bodyweight') {
    if (bwKg) {
      const kg = v * bwKg;
      return unitPref === 'lbs' ? `${Math.round(kg / 0.4536)} lbs` : `${Math.round(kg)} kg`;
    }
    return `${v.toFixed(2)}×`;
  }
  if (N.unit === 's' && key === 'plank' && v < 3600) return v >= 60 ? `${Math.floor(v / 60)}:${String(Math.round(v % 60)).padStart(2, '0')}` : `${Math.round(v)} s`;
  if (N.unit === 's' && key === 'plank' && v >= 3600) return `${Math.floor(v / 3600)}h ${String(Math.floor(v % 3600 / 60)).padStart(2, '0')}m`;
  if (key === 'sprint') return `${v < 11 ? v.toFixed(2) : v.toFixed(1)} s`;
  if (key === 'jog' && v >= 120) return `${Math.round(v / 60)} h`;
  if (v >= 10000) return `${(v / 1000).toFixed(1)}k ${N.unit}`;
  return `${Math.round(v)} ${N.unit}`;
}
