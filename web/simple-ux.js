/* simple-ux.js — Agōn beginner-first UX layer. Vanilla ES6, self-contained, additive (removes nothing).
   Loads as a classic <script src>; exposes window.checkOnboarding, window.injectSimpleHomeBar, window.AgonSimpleLogger. */
(() => {
'use strict';
const LS = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
const h = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmtKg = n => n.toFixed(2).replace(/\.?0+$/, '');
const fmtTime = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

const CSS = `
.sx-modal,.sx-hud,.sx-hero{--m:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;--cy:#FF7A1A;--em:#FF5722;--cd:#181312;--bg:#0c0a09;font-family:Inter,system-ui,-apple-system,sans-serif;color:#ffedde;-webkit-tap-highlight-color:transparent}
.sx-modal,.sx-hud{position:fixed;inset:0;z-index:99990;display:flex;align-items:flex-end;justify-content:center;background:rgba(12, 10, 9,.86);backdrop-filter:blur(12px)}
.sx-hud{background:rgba(12, 10, 9,.6)}
.sx-sheet{width:min(480px,100%);background:var(--cd);border:1px solid #ffffff14;border-radius:26px 26px 0 0;padding:20px 18px calc(20px + env(safe-area-inset-bottom,0px));box-shadow:0 -24px 70px #FF7A1A14;animation:sx-up .28s cubic-bezier(.2,.8,.2,1)}
@keyframes sx-up{from{transform:translateY(36px);opacity:0}}
@keyframes sx-glow{50%{box-shadow:0 0 44px #FF5722aa,0 0 0 1px #FF572288 inset}}
.sx-sheet h2{margin:12px 0 2px;font-size:24px;letter-spacing:-.02em}
.sx-eyebrow,.sx-sub{margin:0 0 12px;font:600 11px var(--m);letter-spacing:.14em;text-transform:uppercase;color:#8c8078}
.sx-dots{display:flex;gap:6px}.sx-dots i{flex:1;height:3px;border-radius:2px;background:#ffffff1a}.sx-dots i.on{background:var(--cy);box-shadow:0 0 10px #FF7A1A88}
.sx-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:6px 0 16px}
.sx-tap{display:flex;flex-direction:column;gap:8px;min-height:84px;padding:14px;border-radius:18px;border:1px solid #ffffff14;background:#120e0d;color:inherit;font-size:15px;font-weight:650;text-align:left;cursor:pointer;transition:.15s}
.sx-tap span{font-size:22px}.sx-tap:active{transform:scale(.97)}
.sx-tap.on{border-color:var(--cy);background:#FF7A1A14;box-shadow:0 0 0 1px var(--cy) inset,0 0 20px #FF7A1A30}
.sx-tap.big{align-items:center;justify-content:center;font:700 30px var(--m);min-height:96px}
.sx-cta,.sx-go{width:100%;min-height:62px;border:0;border-radius:18px;background:var(--em);color:#fff;font-size:16px;font-weight:800;letter-spacing:.07em;cursor:pointer;box-shadow:0 0 28px #FF572266;transition:.15s}
.sx-cta:active,.sx-go:active{transform:scale(.98)}.sx-cta:disabled{opacity:.3;box-shadow:none;cursor:default}
.sx-go{min-height:76px;font-size:18px;animation:sx-glow 2.4s ease-in-out infinite}
.sx-hero{margin:12px 14px;padding:20px;border-radius:26px;border:1px solid #ffffff14;background:radial-gradient(120% 130% at 0 0,#FF7A1A22,transparent 55%),var(--cd)}
.sx-hero h1{margin:2px 0 12px;font-size:30px;line-height:1.05;letter-spacing:-.03em}
.sx-meta{display:flex;gap:16px;margin-bottom:18px;font:600 13px var(--m);color:#bbaca0}.sx-meta b{color:var(--cy)}
.sx-more{display:block;margin:12px auto 0;background:none;border:0;color:#8c8078;font:600 12px var(--m);letter-spacing:.1em;text-transform:uppercase;cursor:pointer;padding:8px}
.sx-tools{display:none;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:6px}.sx-tools.open{display:grid}
.sx-tools button{padding:12px 6px;border-radius:12px;border:1px solid #ffffff14;background:#120e0d;color:#ddcbbe;font-size:12px;cursor:pointer}
.sx-ex{font-size:21px;font-weight:700;letter-spacing:-.02em;margin-bottom:12px}
.sx-row{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.sx-stat{background:#120e0d;border:1px solid #ffffff10;border-radius:20px;padding:12px 10px;text-align:center}
.sx-num{font:700 46px/1.1 var(--m);font-variant-numeric:tabular-nums;letter-spacing:-.04em}
.sx-stat .sx-eyebrow{margin-bottom:2px}
.sx-step{display:flex;gap:8px;justify-content:center;margin-top:8px}
.sx-step button{flex:1;height:46px;border-radius:12px;border:1px solid #ffffff1f;background:var(--cd);color:#fff;font-size:24px;cursor:pointer}
.sx-eff{display:flex;gap:8px;margin:12px 0}
.sx-eff button{flex:1;height:46px;border-radius:999px;border:1px solid #ffffff1f;background:transparent;color:#bbaca0;font-weight:700;cursor:pointer}
.sx-eff button.on{background:var(--cy);border-color:var(--cy);color:#1A0A00;box-shadow:0 0 18px #FF7A1A55}
.sx-rest{text-align:center}.sx-rest .sx-num{font-size:78px;color:var(--cy);text-shadow:0 0 30px #FF7A1A55}
`;
function injectStyles() {
  if (document.getElementById('sx-style')) return;
  const s = h('style'); s.id = 'sx-style'; s.textContent = CSS; document.head.append(s);
}

/* ---------- 1. Onboarding (3 taps, 30 seconds) ---------- */
const GOALS = [['Build Raw Strength', '🏋️'], ['Lean Muscle', '💪'], ['Calisthenics Tricks', '🤸'], ['Fat Loss & Conditioning', '🔥']];
const GEAR = [['Gym / Barbell', '🏋️'], ['Dumbbells', '💪'], ['Heavy Backpack', '🎒'], ['Pull-Up Bar', '🧗'], ['Bodyweight Only', '🤸']];
const TIMES = [20, 30, 45, 60];

function checkOnboarding() {
  if (localStorage.getItem('agon_onboarded')) return;
  if (document.querySelector('.sx-modal')) return;
  injectStyles();
  // No goal question up front: the goal comes from the app profile (set later in Coach Lab).
  const appGoal = (LS.get('ic.profile', {}) || {}).goal;
  const GOAL_OF = { strength: 'Build Raw Strength', hypertrophy: 'Lean Muscle', muscle: 'Lean Muscle', calisthenics: 'Calisthenics Tricks', fatloss: 'Fat Loss & Conditioning', fat_loss: 'Fat Loss & Conditioning', conditioning: 'Fat Loss & Conditioning', endurance: 'Fat Loss & Conditioning' };
  // No gear question either: gear comes from the app's equipment list (set in Profile).
  const eq = (LS.get('ic.profile', {}) || {}).equipment || ['bodyweight', 'dumbbells'];
  const GEAR_OF = { barbell: 'Gym / Barbell', bench: 'Gym / Barbell', machines: 'Gym / Barbell', cables: 'Gym / Barbell', dumbbells: 'Dumbbells', kettlebell: 'Dumbbells', pullup_bar: 'Pull-Up Bar', bands: 'Heavy Backpack' };
  const gear = new Set(eq.map(e => GEAR_OF[e]).filter(Boolean));
  if (!gear.size) gear.add('Bodyweight Only');
  // No pop-up at all now: the time also comes from the app profile (session length in Profile).
  const mins = +((LS.get('ic.profile', {}) || {}).duration) || 45;
  const auto = { goal: GOAL_OF[appGoal] || 'Lean Muscle', gear: [...gear], minutes: mins, created: Date.now() };
  LS.set('agon_profile', auto);
  localStorage.setItem('agon_onboarded', '1');
  document.dispatchEvent(new CustomEvent('agon:onboarded', { detail: auto }));
  return;
  /* eslint-disable no-unreachable */
  const st = { goal: auto.goal, gear, mins: null };
  let step = 2;
  const root = h('div', 'sx-modal'), card = h('div', 'sx-sheet');
  root.append(card);
  const titles = ['Pick your goal', 'Pick your gear', 'Daily time limit'];
  const ready = () => [!!st.goal, st.gear.size > 0, !!st.mins][step];
  const items = () => step === 0 ? GOALS.map(([k, i]) => ({ k, i })) : step === 1 ? GEAR.map(([k, i]) => ({ k, i })) : TIMES.map(k => ({ k, l: k + 'm' }));
  const isOn = k => step === 0 ? st.goal === k : step === 1 ? st.gear.has(k) : st.mins === k;
  const pick = k => {
    if (step === 0) st.goal = k;
    else if (step === 2) st.mins = k;
    else if (st.gear.has(k)) st.gear.delete(k);
    else { if (k === 'Bodyweight Only') st.gear.clear(); else st.gear.delete('Bodyweight Only'); st.gear.add(k); }
  };
  const render = () => {
    card.innerHTML = `<h2>${titles[step]}</h2><p class="sx-sub">How long can you train most days?</p>
      <div class="sx-grid">${items().map(o => `<button class="sx-tap${step === 2 ? ' big' : ''}${isOn(o.k) ? ' on' : ''}" data-k="${esc(o.k)}">${o.i ? `<span>${o.i}</span>` : ''}${esc(o.l || o.k)}</button>`).join('')}</div>
      <button class="sx-cta" data-next ${ready() ? '' : 'disabled'}>${step === 2 ? 'LAUNCH MY PLAN' : 'NEXT'}</button>`;
  };
  card.addEventListener('click', e => {
    const t = e.target.closest('[data-k]'), n = e.target.closest('[data-next]');
    if (t) { pick(step === 2 ? +t.dataset.k : t.dataset.k); render(); }
    else if (n && ready()) {
      if (step < 2) { step++; render(); return; }
      const profile = { goal: st.goal, gear: [...st.gear], minutes: st.mins, created: Date.now() };
      LS.set('agon_profile', profile);
      localStorage.setItem('agon_onboarded', '1');
      root.remove();
      document.dispatchEvent(new CustomEvent('agon:onboarded', { detail: profile }));
      injectSimpleHomeBar();
    }
  });
  render();
  document.body.append(root);
}

/* ---------- 2. Zero-confusion quick-start bar ---------- */
const FOCUS = { 'Build Raw Strength': 'Heavy Compound Lifts', 'Lean Muscle': 'Muscle-Building Volume', 'Calisthenics Tricks': 'Skill & Body Control', 'Fat Loss & Conditioning': 'Metabolic Conditioning' };
const clickByText = re => { const b = [...document.querySelectorAll('button,a,[role=button]')].find(x => re.test(x.textContent || '')); return b ? (b.click(), true) : false; };

function startWorkout() {
  const app = window.AgonApp || {};
  for (const fn of ['startTodayWorkout', 'startWorkout', 'startSession']) if (typeof app[fn] === 'function') return app[fn]();
  const btn = document.querySelector('[data-start-session],#btn-start-session,[data-action="start-today"]');
  if (btn) return btn.click();
  if (!document.dispatchEvent(new CustomEvent('agon:start-today', { cancelable: true }))) return;
  document.querySelector('.fab,#fab,[aria-label*="reate" i],[data-nav="create"]')?.click();
  setTimeout(() => { clickByText(/instant ai session|quick session/i); setTimeout(() => document.querySelector('#btn-q-gen')?.click(), 300); }, 250);
}

function injectSimpleHomeBar() {
  if (!document.body) return;
  injectStyles();
  // the full focus card lives on its own page (opened from the header pill)
  const main = document.getElementById('sx-focus-slot') || document.querySelector('#view-home,#home,[data-view="home"],.view.active,main');
  if (!main) return;
  const profile = LS.get('agon_profile', {}) || {}, logs = LS.get('agon_logs', []) || [];
  const xp = logs.length * 10, level = 1 + Math.floor(xp / 250);
  const html = `<div class="sx-eyebrow">Today's Focus</div><h1>${esc(FOCUS[profile.goal] || 'Full-Body Starter')}</h1>
    <div class="sx-meta"><span>⏱ <b>~${profile.minutes || 30}</b> min</span><span>LVL <b>${level}</b></span><span><b>${xp}</b> XP</span></div>
    <button class="sx-go" data-go>START TODAY'S WORKOUT</button>
    <button class="sx-more" data-more>More Tools ▾</button><div class="sx-tools" data-tools></div>`;
  let hero = document.getElementById('sx-hero');
  if (!hero) { hero = h('section', 'sx-hero'); hero.id = 'sx-hero'; main.prepend(hero); hero.addEventListener('click', onHero); }
  hero.innerHTML = html;
  let fuel = document.getElementById('agn-fuel');   // nutrition card (nutrition-engine.js), sits right under the hero
  if (!fuel) {
    fuel = h('div'); fuel.id = 'agn-fuel'; fuel.style.cssText = 'display:flex;justify-content:center;margin:12px 0';
    const slot = document.getElementById('fuel-slot');   // the fuel card has its own page too
    if (slot) slot.append(fuel); else hero.after(fuel);
  }
  window.AgonNutrition?.renderCard?.(fuel);
}
function onHero(e) {
  if (e.target.closest('[data-go]')) return startWorkout();
  if (!e.target.closest('[data-more]')) return;
  const tools = e.currentTarget.querySelector('[data-tools]');
  if (!tools.children.length) {
    const navs = [...document.querySelectorAll('nav button,nav a,.tabbar button,[role=tablist] button')].filter(b => (b.textContent || '').trim());
    navs.forEach(b => { const c = h('button', '', esc(b.textContent.trim())); c.onclick = () => b.click(); tools.append(c); });
    if (!navs.length) tools.innerHTML = '<p class="sx-sub" style="grid-column:1/-1">All tools are in the bottom menu.</p>';
  }
  tools.classList.toggle('open');
}

/* ---------- 3. 2-tap set logger HUD ---------- */
let S = null, root = null, card = null;
const view = () => {
  const { exercise, weight, reps, effort, set, sets } = S;
  card.innerHTML = `<p class="sx-eyebrow">Set ${Math.min(set, sets)} / ${sets}</p><div class="sx-ex">${esc(exercise)}</div>
    <div class="sx-row">
      <div class="sx-stat"><div class="sx-eyebrow">Weight kg</div><div class="sx-num">${fmtKg(weight)}</div><div class="sx-step"><button data-a="w-">−</button><button data-a="w+">+</button></div></div>
      <div class="sx-stat"><div class="sx-eyebrow">Reps</div><div class="sx-num">${reps}</div><div class="sx-step"><button data-a="r-">−</button><button data-a="r+">+</button></div></div>
    </div>
    <div class="sx-eff">${['Easy', 'Solid', 'Max'].map(x => `<button data-e="${x}" class="${x === effort ? 'on' : ''}">${x}</button>`).join('')}</div>
    <button class="sx-cta" data-a="done">DONE — NEXT SET</button>`;
};
const rest = () => {
  let t = S.rest;
  const draw = () => { card.innerHTML = `<div class="sx-rest"><p class="sx-eyebrow">Rest · next up</p><div class="sx-num">${fmtTime(t)}</div>
    <p class="sx-sub">Set ${S.set} / ${S.sets} · ${fmtKg(S.weight)} kg × ${S.reps}</p><button class="sx-cta" data-a="skip">SKIP REST</button></div>`; };
  clearInterval(S.tm); draw();
  S.tm = setInterval(() => { if (--t <= 0) { clearInterval(S.tm); view(); } else draw(); }, 1000);
  window.AgonRest?.start?.(S.rest);
};
function done() {
  const { exercise, weight, reps, effort, set } = S;
  const log = { ts: Date.now(), exercise, weight, reps, effort, set };
  const logs = LS.get('agon_logs', []) || []; logs.push(log); LS.set('agon_logs', logs);
  const next = Math.max(0, +(weight + { Easy: 2.5, Solid: 0, Max: -2.5 }[effort]).toFixed(2));
  window.AgonVoice?.playCue?.(['set_complete', `Rest ${S.rest} seconds.`, `Rest ${S.rest} seconds!`]);
  document.dispatchEvent(new CustomEvent('agon:set-logged', { detail: { log, nextWeight: next } }));
  S.onDone?.(log, next);
  S.weight = next; S.set++; S.effort = 'Solid';
  if (S.set > S.sets) { document.dispatchEvent(new CustomEvent('agon:exercise-done', { detail: { exercise } })); S.onFinish?.(); return window.AgonSimpleLogger.close(); }
  rest();
}
window.AgonSimpleLogger = {
  open(o = {}) {
    injectStyles();
    S = { exercise: 'Exercise', weight: 20, reps: 8, effort: 'Solid', set: 1, sets: 3, rest: 90, ...o };
    if (!root) {
      root = h('div', 'sx-hud'); card = h('div', 'sx-sheet'); root.append(card);
      card.addEventListener('click', e => {
        const a = e.target.closest('[data-a]')?.dataset.a, ef = e.target.closest('[data-e]')?.dataset.e;
        if (ef) S.effort = ef;
        else if (a === 'w-' || a === 'w+') S.weight = Math.max(0, +(S.weight + (a === 'w+' ? 1.25 : -1.25)).toFixed(2));
        else if (a === 'r-' || a === 'r+') S.reps = Math.max(0, S.reps + (a === 'r+' ? 1 : -1));
        else if (a === 'done') return done();
        else if (a === 'skip') { clearInterval(S.tm); }
        else return;
        view();
      });
    }
    document.body.append(root); view();
  },
  close() { if (S) clearInterval(S.tm); root?.remove(); },
};

/* ---------- boot ---------- */
window.checkOnboarding = checkOnboarding;
window.injectSimpleHomeBar = injectSimpleHomeBar;
const init = () => {
  injectStyles(); checkOnboarding(); injectSimpleHomeBar();
  new MutationObserver(() => { if (!document.getElementById('sx-hero')) injectSimpleHomeBar(); }).observe(document.body, { childList: true, subtree: true });
};
document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', init) : init();
})();
