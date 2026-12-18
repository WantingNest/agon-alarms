/**
 * agon-master-wire.js — closed-loop glue for Agōn (offline PWA). Defensive: every module call is optional,
 * so a missing or failing module never throws. Loads once; safe to include before or after the engines.
 * Modules (all on window): AgonScience, AgonNutrition, AgonVoice, AgonSimpleLogger, AgonAvatarFX.
 */
(() => {
  'use strict';
  if (window.__agonMasterWire) return;
  window.__agonMasterWire = true;
  const W = window, D = document;
  const KEY = { xp: 'agon_xp', prs: 'agon_pr_map', profile: 'agon_profile', day: 'agon_day_type' };
  const HOME = ['#view-home', '[data-view="home"]', '#home', '#dashboard'];
  const SLOT = 'agon-nutrition-slot';
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } },
  };
  const safe = fn => { try { return fn(); } catch (e) { console.warn('[AgonWire]', e); } };
  const level = xp => 1 + Math.floor(Math.sqrt(Math.max(0, xp) / 100));
  const pad = n => String(n).padStart(2, '0');
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const exOf = d => {
    const e = d?.exercise ?? d?.log?.exercise ?? d?.name;
    return e && typeof e === 'object' ? e : { name: e || '' };
  };

  /* ---------- 1a. profile / onboarding -> plan + nutrition targets + physique + dashboard card ---------- */
  let queued = false;
  function onProfile(e) {
    const profile = e?.detail && typeof e.detail === 'object' && Object.keys(e.detail).length ? e.detail : store.get(KEY.profile, {});
    if (queued) return;                                     // onboarding + profile-updated in one tick run the chain once
    queued = true;
    Promise.resolve().then(() => {
      queued = false;
      safe(() => W.AgonScience?.generateSmartPlan?.(profile));
      safe(() => W.AgonNutrition?.calculateTargets?.(profile));
      safe(() => W.AgonAvatarFX?.updatePhysiqueFromStats?.());
      safe(() => mountNutrition(true));
    });
  }

  /* ---------- 1b. new exercise -> light up the muscles and speak the cue ---------- */
  function onExerciseChange(e) {
    const ex = exOf(e?.detail);
    safe(() => W.AgonAvatarFX?.highlightMuscleGroup?.(ex.pattern || ex.name));
    safe(() => W.AgonVoice?.playCue?.('set_start'));
  }

  /* ---------- 1c. set complete -> XP, physique, and PR / level-up celebration ---------- */
  const lastLog = {};                                        // latest logged set per exercise (weight, reps, effort)
  function onSetLogged(e) {
    const log = e?.detail?.log;
    if (log?.exercise) lastLog[log.exercise] = log;
  }
  function detectPR(d, name) {
    if (d?.pr || d?.isPR || d?.personalRecord) return true;
    const s = { ...(lastLog[name] || {}), ...(d || {}) };
    const w = +(s.weight ?? s.kg), r = +s.reps;
    if (!(w > 0) || !(r > 0) || !name) return false;
    const e1 = safe(() => W.AgonScience?.calculateE1RM?.(w, r, s.effort)) || w * (1 + r / 30);
    const prs = store.get(KEY.prs, {}), best = prs[name];
    if (!(best > 0) || e1 > best) { prs[name] = Math.round(e1 * 10) / 10; store.set(KEY.prs, prs); }
    return best > 0 && e1 > best;
  }
  function onSetComplete(e) {
    const d = e?.detail || {}, name = exOf(d).name;
    const pr = !!safe(() => detectPR(d, name));
    const before = +store.get(KEY.xp, 0) || 0;
    const gain = Number.isFinite(+d.xp) && +d.xp > 0 ? +d.xp : 10 + (pr ? 15 : 0);
    const after = before + gain;
    store.set(KEY.xp, after);
    const levelUp = !!d.levelUp || level(after) > level(before);
    safe(() => W.AgonAvatarFX?.updatePhysiqueFromStats?.());
    if (pr || levelUp) {
      safe(() => W.AgonAvatarFX?.pulseLevelUp?.());
      safe(() => W.AgonVoice?.playCue?.('pr_hit'));
    }
  }

  /* ---------- 2. dashboard: mount the nutrition card once, keep it mounted ---------- */
  function mountNutrition(force) {
    const N = W.AgonNutrition;
    if (typeof N?.renderCard !== 'function') return false;
    const home = HOME.map(s => D.querySelector(s)).find(Boolean);
    if (!home) return false;
    let host = D.getElementById('agn-fuel') || D.getElementById(SLOT);   // reuse the Simple UX fuel card so it shows once
    if (host?.isConnected && host.childElementCount && !force) return true;   // already rendered
    if (!host) { host = D.createElement('div'); host.id = SLOT; host.style.margin = '12px 0'; }
    if (!host.isConnected) home.appendChild(host);
    const isWorkoutDay = !W.AgonScience?.getTodaysSession?.()?.rest;
    const set = store.get(KEY.day, {});
    if (!set || set.date !== today()) store.set(KEY.day, { date: today(), type: isWorkoutDay ? 'train' : 'rest' });
    safe(() => N.renderCard(host, { isWorkoutDay }));
    if (!home.__agonWatch && W.MutationObserver) {           // survive home re-renders
      home.__agonWatch = new MutationObserver(() => { if (!host.isConnected) safe(() => mountNutrition(true)); });
      home.__agonWatch.observe(home, { childList: true });
    }
    return true;
  }
  function mountWhenReady(tries = 0) {
    if (mountNutrition(false) || tries > 40) return;
    setTimeout(() => mountWhenReady(tries + 1), 500);        // the dashboard is built asynchronously
  }

  /* ---------- 3. offline health check ---------- */
  W.AgonHealthCheck = async () => {
    const sw = await (safe(async () => {
      const regs = (await navigator.serviceWorker?.getRegistrations?.()) || [];
      const reg = regs.find(r => r.active);
      const keys = (await W.caches?.keys?.()) || [];
      let files = 0;
      for (const k of keys) files += (await (await W.caches.open(k)).keys()).length;
      return { ok: !!reg && files > 0, note: reg ? `${keys.length} cache(s), ${files} file(s)${navigator.serviceWorker.controller ? '' : ', reload to take control'}` : 'not registered' };
    }) || Promise.resolve(null)).catch(() => null) || { ok: false, note: 'unavailable' };
    const mod = (name, api, extra) => {
      const m = W[`Agon${name}`] || (name === 'SimpleUX' ? W.AgonSimpleLogger : null);
      const ready = !!m && api.every(f => typeof m[f] === 'function');
      return { Module: name, Active: !!m, Ready: ready, Offline: ready ? '✔' : '✖', Notes: m ? (extra?.(m, ready) || '') : 'not loaded' };
    };
    const rows = [
      mod('Science', ['generateSmartPlan', 'getTodaysSession', 'calculateE1RM'], () => (store.get('agon_periodized_plan', null) ? 'plan stored' : 'no plan yet')),
      mod('Nutrition', ['calculateTargets', 'renderCard'], () => (D.getElementById(SLOT)?.childElementCount ? 'card mounted' : 'card not mounted')),
      mod('Voice', ['init', 'playCue', 'playSequence', 'stop'], () => 'packs load from voices/ via the service worker'),
      mod('SimpleUX', ['open', 'close']),
      mod('AvatarFX', ['updatePhysiqueFromStats', 'highlightMuscleGroup', 'pulseLevelUp']),
      { Module: 'ServiceWorker', Active: sw.ok, Ready: sw.ok, Offline: sw.ok ? '✔' : '✖', Notes: sw.note },
    ];
    console.log('%cAgōn offline health check', 'font-weight:bold;color:#FF7A1A');
    console.table(rows);
    return rows;
  };

  /* ---------- wiring ---------- */
  const on = (ev, fn) => D.addEventListener(ev, e => safe(() => fn(e)));
  on('agon:onboarded', onProfile);
  on('agon:profile-updated', onProfile);
  on('agon:exercise-change', onExerciseChange);
  on('agon:set-logged', onSetLogged);
  on('agon:set-complete', onSetComplete);
  on('agon:avatar-ready', () => mountNutrition(false));
  D.addEventListener('visibilitychange', () => { if (D.visibilityState === 'visible') safe(() => mountNutrition(false)); });
  if (D.readyState === 'loading') D.addEventListener('DOMContentLoaded', () => mountWhenReady());
  else mountWhenReady();
})();
