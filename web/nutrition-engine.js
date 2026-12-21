/* Agōn nutrition-engine.js: offline sports-nutrition engine + 2-tap fueling card. Vanilla ES6, zero dependencies. */
(() => {
  'use strict';
  const KEYS = { profile: 'agon_profile', app: 'ic.profile', logs: 'agon_weight_logs', adj: 'agon_tdee_adj', meals: 'agon_meals', day: 'agon_day_type' };
  const ACTIVITY = { sedentary: 1.2, light: 1.375, lightly_active: 1.375, moderate: 1.55, moderately_active: 1.55, active: 1.725, very_active: 1.9, athlete: 1.9 };
  const GOAL_KCAL = { strength: 250, muscle: 300, calisthenics: 100, fat_loss: -450, endurance: 200 };
  const GOAL_RATE = { strength: 0.002, muscle: 0.0025, calisthenics: 0.001, fat_loss: -0.0075, endurance: 0.001 }; // fraction of bodyweight per week
  // Onboarding labels ("Lean Muscle", "Fat Loss & Conditioning") and the app's own goals ("hypertrophy") map onto the five engine goals.
  const GOAL_RX = [[/arm\s*wrestl|strength|power/, 'strength'], [/calisthen|skill/, 'calisthenics'],
    [/fat|\bcut\b|shred|lose|weight\s*loss|condition/, 'fat_loss'], [/endur|cardio|marathon/, 'endurance'], [/muscle|hypertroph|bulk|mass|size/, 'muscle']];
  const DEFAULTS = { weightKg: 75, heightCm: 175, age: 30, sex: 'male', activityLevel: 'moderate', goal: 'muscle' };
  const MEALS = ['Meal 1', 'Meal 2', 'Meal 3', 'Post-Workout'];
  const ALPHA = 2 / (7 + 1);   // 7-day EMA smoothing factor
  const CARB_SHIFT = 35;       // g carbs moved onto training days / off rest days

  /* ---------- helpers ---------- */
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage full or blocked */ } }
  };
  const pad = n => String(n).padStart(2, '0');
  const dayKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const dayNum = k => { const [y, m, d] = k.split('-').map(Number); return Date.UTC(y, m - 1, d) / 864e5; };
  const dayDiff = (a, b) => dayNum(b) - dayNum(a);
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const num = (v, d, lo, hi) => { const n = parseFloat(v); return Number.isFinite(n) && n >= lo && n <= hi ? n : d; };
  const slug = s => String(s || '').toLowerCase().trim().replace(/[\s-]+/g, '_');
  const obj = v => (v && typeof v === 'object' ? v : {});

  function resolveGoal(g) {
    const s = slug(g);
    if (s in GOAL_KCAL) return s;
    const t = String(g || '').toLowerCase().replace(/\blean\s+muscle/, 'muscle');
    const hit = GOAL_RX.find(([rx]) => rx.test(t));
    return hit ? hit[1] : DEFAULTS.goal;
  }

  // Order of trust: explicit argument > agon_profile > the app's own profile (body stats, goal) > defaults.
  function readProfile(over) {
    const app = obj(store.get(KEYS.app, {})), base = {};
    ['weightKg', 'heightCm', 'age', 'sex', 'goal'].forEach(k => { if (app[k] != null && app[k] !== '') base[k] = app[k]; });
    const raw = Object.assign(base, obj(store.get(KEYS.profile, {})), over || {});
    const al = raw.activityLevel;
    return {
      weightKg: num(raw.weightKg, DEFAULTS.weightKg, 30, 300),
      heightCm: num(raw.heightCm, DEFAULTS.heightCm, 100, 250),
      age: num(raw.age, DEFAULTS.age, 14, 100),
      sex: /^(f|female|woman)/.test(String(raw.sex || DEFAULTS.sex).toLowerCase()) ? 'female' : 'male',
      activity: Number.isFinite(parseFloat(al)) ? clamp(parseFloat(al), 1.2, 2.2) : (ACTIVITY[slug(al || DEFAULTS.activityLevel)] || 1.55),
      goal: resolveGoal(raw.goal || DEFAULTS.goal)
    };
  }

  /* 7-day EMA over logged scale weights; gaps between logs are handled by scaling alpha. */
  function emaSeries() {
    const logs = obj(store.get(KEYS.logs, {})), out = [];
    let ema = null, prev = null;
    Object.keys(logs).sort().forEach(date => {
      const w = parseFloat(logs[date]);
      if (!(w > 0)) return;
      if (ema === null) ema = w;
      else ema += (1 - Math.pow(1 - ALPHA, Math.max(1, dayDiff(prev, date)))) * (w - ema);
      prev = date;
      out.push({ date, w, ema });
    });
    return out;
  }

  /* ---------- 1. calibrated targets ---------- */
  function calculateTargets(profile) {
    const p = readProfile(profile), s = emaSeries();
    // Use the smoothed trend weight when available, unless the caller passed an explicit weight.
    const w = s.length && !(profile && profile.weightKg) ? s[s.length - 1].ema : p.weightKg;
    const bmr = 10 * w + 6.25 * p.heightCm - 5 * p.age + (p.sex === 'female' ? -161 : 5); // Mifflin-St Jeor
    const tdee = bmr * p.activity;
    const adj = obj(store.get(KEYS.adj, {})).adj || 0;
    const floor = p.sex === 'female' ? 1200 : 1500;
    const target = Math.max(floor, tdee + GOAL_KCAL[p.goal] + adj);
    const protein = Math.round(2.0 * w), fat = Math.round(0.8 * w);
    const carbs = Math.max(0, Math.round((target - protein * 4 - fat * 9) / 4));
    return { kcal: protein * 4 + carbs * 4 + fat * 9, protein, carbs, fat, bmr: Math.round(bmr), tdee: Math.round(tdee), adj, goal: p.goal };
  }

  /* ---------- 2. adaptive TDEE trend engine ---------- */
  function logBodyweight(weightKg) {
    const w = Math.round(parseFloat(weightKg) * 10) / 10;
    if (!Number.isFinite(w) || w < 20 || w > 400) return null;
    const logs = obj(store.get(KEYS.logs, {}));
    logs[dayKey()] = w;
    store.set(KEYS.logs, logs);
    return Object.assign({ weightKg: w }, recalculateAdaptiveTDEE());
  }

  function recalculateAdaptiveTDEE() {
    const series = emaSeries(), st = obj(store.get(KEYS.adj, { adj: 0, at: null }));
    const out = { adj: st.adj || 0, changed: false, emaKg: null, ratePerWeek: null };
    if (!series.length) return out;
    const last = series[series.length - 1];
    out.emaKg = last.ema;
    const then = series.filter(s => dayDiff(s.date, last.date) >= 7).pop();      // newest point at least 7 days back
    if (!then) return out;                                                        // not enough history yet
    out.ratePerWeek = (last.ema - then.ema) / dayDiff(then.date, last.date) * 7;  // kg per week, smoothed
    if (st.at && then.date < st.at) return out;                                   // wait a full week after each adjustment
    const bw = last.ema, goalRate = GOAL_RATE[readProfile().goal] * bw, sign = goalRate >= 0 ? 1 : -1;
    const behind = (goalRate - out.ratePerWeek) * sign;                           // kg/week short of target pace
    let step = 0;
    if (behind > 0.001 * bw) step = sign * (behind > 0.0025 * bw ? 150 : 100);   // stalled → nudge intake toward goal
    else if (-behind > 0.0035 * bw) step = -sign * 100;                           // moving too fast → ease off
    const next = clamp(out.adj + step, -400, 400);
    if (step && next !== out.adj) {
      store.set(KEYS.adj, { adj: next, at: last.date });
      out.adj = next;
      out.changed = true;
    }
    return out;
  }

  /* ---------- 3. workout-day carb cycling ---------- */
  const dayType = () => { const d = obj(store.get(KEYS.day, {})); return d.date === dayKey() ? d.type : 'train'; };

  // ±35 g carbs: weekly calories match when training ~3.5 days/week (average of a 3-4 day split).
  function getTodaysMacros(isWorkoutDay) {
    const t = calculateTargets();
    const train = isWorkoutDay === undefined ? dayType() === 'train' : !!isWorkoutDay;
    const carbs = Math.max(0, t.carbs + (train ? CARB_SHIFT : -CARB_SHIFT));
    return Object.assign({}, t, { carbs, kcal: t.protein * 4 + carbs * 4 + t.fat * 9, isWorkoutDay: train });
  }

  /* ---------- 4. fueling card ---------- */
  const mealsToday = () => {
    const m = obj(store.get(KEYS.meals, {}));
    return m.date === dayKey() && Array.isArray(m.done) ? m.done.slice(0, MEALS.length) : MEALS.map(() => false);
  };
  const toggleMeal = i => {
    const done = mealsToday();
    if (i >= 0 && i < MEALS.length) { done[i] = !done[i]; store.set(KEYS.meals, { date: dayKey(), done }); }
  };

  function injectStyle() {
    if (document.getElementById('agn-nutrition-style')) return;
    const st = document.createElement('style');
    st.id = 'agn-nutrition-style';
    st.textContent = `
.agn-nut{box-sizing:border-box;width:100%;max-width:420px;padding:14px;border-radius:16px;background:#181312;border:1px solid rgba(255,255,255,.07);color:#fbe7d8;font:12px/1.3 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-variant-numeric:tabular-nums}
.agn-nut *{box-sizing:border-box}
.agn-nut button{font:inherit;color:inherit;cursor:pointer;-webkit-tap-highlight-color:transparent}
.agn-top{display:flex;justify-content:space-between;align-items:center;margin-bottom:12px}
.agn-top h3{margin:0;font-size:11px;letter-spacing:.18em;font-weight:600;color:#9b8e85}
.agn-seg{display:flex;padding:2px;border-radius:9px;background:#0c0a09}
.agn-seg button{padding:5px 10px;border:0;border-radius:7px;background:none;font-size:10px;letter-spacing:.1em;color:#9b8e85}
.agn-seg button[aria-pressed=true]{background:#FF7A1A;color:#0c0a09;font-weight:700}
.agn-stats{display:grid;grid-template-columns:repeat(4,1fr);gap:6px}
.agn-stats div{padding:9px 4px;border-radius:10px;background:#0c0a09;text-align:center}
.agn-stats b{display:block;font-size:17px;font-weight:700;letter-spacing:-.02em}
.agn-stats small{display:block;margin-top:3px;font-size:9px;letter-spacing:.1em;color:#9b8e85}
.agn-stats .k b{color:#FF5722}.agn-stats .p b{color:#FF7A1A}
.agn-meals{display:flex;flex-wrap:wrap;gap:6px;margin:12px 0}
.agn-meals button{flex:1 1 auto;min-height:36px;padding:0 10px;border-radius:999px;border:1px solid rgba(255,255,255,.14);background:none;font-size:11px;color:#cabaad}
.agn-meals button[aria-pressed=true]{background:rgba(255,87,34,.15);border-color:#FF5722;color:#FF5722;font-weight:700}
.agn-wt{display:flex;gap:6px;align-items:stretch}
.agn-wt .s{width:40px;border-radius:10px;border:1px solid rgba(255,255,255,.14);background:#0c0a09;font-size:18px}
.agn-wt output{display:flex;align-items:center;justify-content:center;min-width:70px;font-size:15px;font-weight:700}
.agn-wt .log{flex:1;min-height:40px;border-radius:10px;border:1px solid #FF7A1A;background:rgba(255, 122, 26,.08);color:#FF7A1A;font-size:11px;font-weight:700;letter-spacing:.08em}
.agn-wt .log.ok{background:#FF7A1A;color:#0c0a09}
.agn-note{margin:10px 0 0;font-size:10px;color:#9b8e85}
.agn-nut button:focus-visible{outline:2px solid #FF7A1A;outline-offset:2px}`;
    document.head.appendChild(st);
  }

  function renderCard(el) {
    if (!el) return;
    injectStyle();
    const s0 = emaSeries(), logs = obj(store.get(KEYS.logs, {}));
    let wt = logs[dayKey()] || (s0.length ? Math.round(s0[s0.length - 1].w * 10) / 10 : readProfile().weightKg);
    let flash = false;
    const stat = (cls, v, label) => `<div class="${cls}"><b>${Math.round(v).toLocaleString('en-US')}</b><small>${label}</small></div>`;

    const draw = () => {
      const train = dayType() === 'train', m = getTodaysMacros(train), done = mealsToday(), tr = recalculateAdaptiveTDEE();
      let note = 'Log your weight daily to unlock adaptive calories.';
      if (tr.emaKg) {
        note = `Trend ${tr.emaKg.toFixed(1)} kg`;
        if (tr.ratePerWeek !== null) note += ` · ${tr.ratePerWeek >= 0 ? '+' : ''}${tr.ratePerWeek.toFixed(2)} kg/wk`;
        if (tr.adj) note += ` · Adaptive ${tr.adj > 0 ? '+' : ''}${tr.adj} kcal`;
      }
      el.innerHTML = `<section class="agn-nut" aria-label="Today's fueling">
  <div class="agn-top"><h3>FUEL · TODAY</h3><div class="agn-seg" role="group" aria-label="Day type">
    <button type="button" data-act="train" aria-pressed="${train}">TRAIN</button>
    <button type="button" data-act="rest" aria-pressed="${!train}">REST</button></div></div>
  <div class="agn-stats">${stat('k', m.kcal, 'CALORIES')}${stat('p', m.protein, 'PROTEIN g')}${stat('', m.carbs, 'CARBS g')}${stat('', m.fat, 'FATS g')}</div>
  <div class="agn-meals">${MEALS.map((n, i) => `<button type="button" data-act="meal${i}" aria-pressed="${!!done[i]}">${n}</button>`).join('')}</div>
  <div class="agn-wt">
    <button type="button" class="s" data-act="w-" aria-label="Minus 0.1 kg">–</button>
    <output aria-live="polite">${wt.toFixed(1)} kg</output>
    <button type="button" class="s" data-act="w+" aria-label="Plus 0.1 kg">+</button>
    <button type="button" class="log${flash ? ' ok' : ''}" data-act="log">${flash ? 'LOGGED ✓' : "LOG TODAY'S WEIGHT"}</button></div>
  <p class="agn-note">${note}</p></section>`;
    };

    el.onclick = e => {
      const b = e.target.closest('[data-act]');
      if (!b || !el.contains(b)) return;
      const a = b.dataset.act;
      if (a === 'w-' || a === 'w+') wt = clamp(Math.round((wt + (a === 'w+' ? 0.1 : -0.1)) * 10) / 10, 20, 400);
      else if (a === 'log') {
        if (logBodyweight(wt)) { flash = true; setTimeout(() => { flash = false; draw(); }, 1400); }
      } else if (a === 'train' || a === 'rest') store.set(KEYS.day, { date: dayKey(), type: a });
      else if (a.indexOf('meal') === 0) toggleMeal(parseInt(a.slice(4), 10));
      draw();
    };
    draw();
  }

  window.AgonNutrition = { calculateTargets, logBodyweight, getTodaysMacros, renderCard };
})();
