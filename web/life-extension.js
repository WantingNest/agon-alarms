/* Agōn Life: a standalone Goal Setter & Everyday Calendar drawer.
   Independent of the fitness tracker. Everything stays on this device in localStorage:
     agon_life_calendar  → { events: [{ id, date, title, start, end, cat }] }
     agon_life_goals     → { goals: [{ id, title, deadline, term, created, steps: [{ id, text, done }] }] }
     agon_life_focus     → { date, items: [{ kind: 'step', goalId, stepId } | { kind: 'task', id, text, done }] }
   It sits under the app. A blue extension hides behind the bottom bar's right end, peeking out: tap it
   (or the header button, or swipe in from the right edge) and the app slides off to the left while the main bottom
   bar stays, shortens, and the blue extension slides out of its right end with Calendar and Goals tabs. Swipe right or tap × to bring the app back. */

const KEY_CAL = 'agon_life_calendar', KEY_GOALS = 'agon_life_goals', KEY_FOCUS = 'agon_life_focus';
const MAX_FOCUS = 3;
export const LIFE_CATS = {
  study: { label: 'Study / Work', color: '#FF7A1A' },
  personal: { label: 'Personal', color: '#FFB070' },
  project: { label: 'Project', color: '#E8590C' },
  deadline: { label: 'Deadline', color: '#FF6B4A' },
};
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/* ---------- helpers ---------- */
const $ = (s, r = document) => r.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => ymd(new Date());
const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const daysUntil = s => Math.round((parse(s) - parse(today())) / 86400000);
const fmtDay = s => parse(s).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const fmtShort = s => parse(s).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
function fmtTime(t) {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  return new Date(2000, 0, 1, h, m).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}
function load(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key)); return v && typeof v === 'object' ? v : fallback; } catch { return fallback; }
}
function save(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* storage full or blocked */ } }

/* ---------- data ---------- */
const cal = () => { const c = load(KEY_CAL, { events: [] }); if (!Array.isArray(c.events)) c.events = []; return c; };
const goalsData = () => { const g = load(KEY_GOALS, { goals: [] }); if (!Array.isArray(g.goals)) g.goals = []; return g; };
function focusData() {
  const f = load(KEY_FOCUS, { date: today(), items: [] });
  if (f.date !== today() || !Array.isArray(f.items)) return { date: today(), items: [] };   // pins are for today only
  return f;
}
const progress = g => (g.steps.length ? Math.round((g.steps.filter(s => s.done).length / g.steps.length) * 100) : 0);

/* ---------- state ---------- */
const S = { open: false, tab: 'calendar', month: null, day: today(), adding: false, newGoal: false, cat: 'study', armed: null, toast: () => {} };
let shell, drawer, scrim, savedScroll = 0;

/* ======================= drawer motion ======================= */
function setProgress(p, animate) {
  document.documentElement.style.setProperty('--life-p', p.toFixed(4));
  document.documentElement.classList.toggle('life-anim', !!animate);
}
function lockShell() {
  if (shell.classList.contains('life-locked')) return;
  savedScroll = window.scrollY;
  shell.classList.add('life-locked');
  shell.scrollTop = savedScroll;
}
function unlockShell() {
  const y = shell.scrollTop;
  shell.classList.remove('life-locked');
  window.scrollTo(0, y);
}
export function openLife() {
  if (S.open) return;
  S.open = true;
  lockShell();
  document.documentElement.classList.add('life-open');
  drawer.setAttribute('aria-hidden', 'false');
  shell.inert = true;
  render();
  requestAnimationFrame(() => setProgress(1, true));
  setTimeout(() => $('#life-close').focus({ preventScroll: true }), 380);
}
export function closeLife() {
  if (!S.open) return;
  S.open = false;
  setProgress(0, true);
  drawer.setAttribute('aria-hidden', 'true');
  shell.inert = false;
  const done = () => { if (!S.open) { document.documentElement.classList.remove('life-open'); unlockShell(); $('#life-btn').focus({ preventScroll: true }); } };
  setTimeout(done, 560);
}

/* Swipe in from the right edge to open; swipe right on the drawer to close. The page follows the finger. */
function bindGestures() {
  let g = null;
  const W = () => drawer.getBoundingClientRect().width || Math.min(440, innerWidth * 0.88);
  const blocked = () => document.querySelector('.sheet.open, .studio:not([hidden]), .onboard:not([hidden]), .auth-gate:not([hidden]), .player-full, dialog[open]');
  document.addEventListener('touchstart', e => {
    const t = e.touches[0];
    if (e.touches.length !== 1) return;
    if (!S.open && t.clientX > innerWidth - 24 && !blocked()) g = { x: t.clientX, y: t.clientY, mode: 'open', moved: false };
    else if (S.open && drawer.contains(e.target) && !e.target.closest('input, textarea, select')) g = { x: t.clientX, y: t.clientY, mode: 'close', moved: false };
  }, { passive: true });
  document.addEventListener('touchmove', e => {
    if (!g) return;
    const t = e.touches[0], dx = t.clientX - g.x, dy = t.clientY - g.y;
    if (!g.moved) {
      if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 8) { g = null; return; }   // a scroll, not a swipe
      if (Math.abs(dx) < 8) return;
      g.moved = true;
      if (g.mode === 'open') { lockShell(); document.documentElement.classList.add('life-open'); render(); }
    }
    const p = g.mode === 'open' ? Math.min(1, Math.max(0, -dx / W())) : Math.min(1, Math.max(0, 1 - dx / W()));
    g.p = p;
    setProgress(p, false);
  }, { passive: true });
  document.addEventListener('touchend', () => {
    if (!g) return;
    const { mode, moved, p = mode === 'open' ? 0 : 1 } = g;
    g = null;
    if (!moved) return;
    if (mode === 'open') {
      if (p > 0.3) { S.open = false; openLife(); }
      else { setProgress(0, true); setTimeout(() => { if (!S.open) { document.documentElement.classList.remove('life-open'); unlockShell(); } }, 560); }
    } else if (p < 0.7) closeLife();
    else setProgress(1, true);
  });
}

/* ======================= rendering ======================= */
function render() {
  if (!drawer) return;
  if (!S.month) { const d = new Date(); S.month = [d.getFullYear(), d.getMonth()]; }
  document.querySelectorAll('[data-lifetab]').forEach(b => {
    const on = b.dataset.lifetab === S.tab;
    b.classList.toggle('active', on); b.setAttribute('aria-selected', on);
  });
  $('#life-pane-calendar').hidden = S.tab !== 'calendar';
  $('#life-pane-goals').hidden = S.tab !== 'goals';
  renderFocus();
  if (S.tab === 'calendar') renderCalendar(); else renderGoals();
}

/* ---- Today's focus ---- */
function focusItems() {
  const f = focusData(), G = goalsData().goals;
  return f.items.map(it => {
    if (it.kind === 'task') return { ...it, label: it.text, sub: 'Focus task' };
    const g = G.find(x => x.id === it.goalId), s = g && g.steps.find(x => x.id === it.stepId);
    return s ? { ...it, label: s.text, sub: g.title, done: s.done } : null;
  }).filter(Boolean);
}
function renderFocus() {
  const items = focusItems();
  $('#life-focus-count').textContent = `${items.filter(i => i.done).length}/${items.length || 0}`;
  $('#life-focus-list').innerHTML = items.length
    ? items.map(i => `<li class="lf-item${i.done ? ' done' : ''}">
        <button class="lf-check" data-focus-toggle="${esc(i.kind === 'task' ? i.id : i.goalId + ':' + i.stepId)}" aria-pressed="${!!i.done}" aria-label="Mark ${esc(i.label)} done"><svg><use href="#g-check"/></svg></button>
        <span class="lf-text"><b>${esc(i.label)}</b><small>${esc(i.sub)}</small></span>
        <button class="lf-x" data-focus-unpin="${esc(i.kind === 'task' ? i.id : i.goalId + ':' + i.stepId)}" aria-label="Unpin"><svg><use href="#g-close"/></svg></button>
      </li>`).join('')
    : `<li class="lf-empty">Pin up to 3 things that matter most today: star a goal step, or add one below.</li>`;
  $('#life-focus-form').hidden = items.length >= MAX_FOCUS;
}
function isPinned(goalId, stepId) { return focusData().items.some(i => i.kind === 'step' && i.goalId === goalId && i.stepId === stepId); }
function togglePin(goalId, stepId) {
  const f = focusData();
  const at = f.items.findIndex(i => i.kind === 'step' && i.goalId === goalId && i.stepId === stepId);
  if (at >= 0) f.items.splice(at, 1);
  else if (f.items.length >= MAX_FOCUS) { S.toast(`You can pin ${MAX_FOCUS} focus items a day`); return; }
  else f.items.push({ kind: 'step', goalId, stepId });
  save(KEY_FOCUS, f); render();
}

/* ---- Calendar ---- */
function eventsOn(date) {
  return cal().events.filter(e => e.date === date).sort((a, b) => (a.start || '').localeCompare(b.start || ''));
}
function deadlinesOn(date) { return goalsData().goals.filter(g => g.deadline === date); }
function renderCalendar() {
  const [y, m] = S.month;
  $('#lc-title').textContent = `${MONTHS[m]} ${y}`;
  const first = new Date(y, m, 1), startDow = first.getDay(), days = new Date(y, m + 1, 0).getDate();
  const evs = cal().events, goals = goalsData().goals, t = today();
  const cells = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(y, m, 1 - startDow + i), key = ymd(d), inMonth = d.getMonth() === m;
    if (i >= 35 && d.getMonth() !== m && i % 7 === 0) break;   // drop an all-next-month last row
    const cats = [...new Set(evs.filter(e => e.date === key).map(e => e.cat))].slice(0, 3);
    const due = goals.some(g => g.deadline === key);
    cells.push(`<button class="lc-day${inMonth ? '' : ' out'}${key === t ? ' today' : ''}${key === S.day ? ' sel' : ''}" data-day="${key}"
      aria-label="${esc(fmtDay(key))}${cats.length ? `, ${cats.length} event type${cats.length > 1 ? 's' : ''}` : ''}${due ? ', goal deadline' : ''}">
      <span>${d.getDate()}</span><i class="lc-dots">${cats.map(c => `<b style="--c:${(LIFE_CATS[c] || LIFE_CATS.personal).color}"></b>`).join('')}${due ? '<b class="lc-goal"></b>' : ''}</i></button>`);
  }
  $('#lc-grid').innerHTML = DOW.map(d => `<span class="lc-dow">${d[0]}</span>`).join('') + cells.join('');
  void days;
  // agenda
  $('#la-title').textContent = S.day === t ? `Today · ${fmtDay(S.day)}` : fmtDay(S.day);
  const list = eventsOn(S.day), due = deadlinesOn(S.day);
  $('#la-list').innerHTML = [
    ...due.map(g => `<li class="la-item la-goal" style="--c:#FFB020"><span class="la-bar"></span>
      <span class="la-time">Goal</span><span class="la-text"><b>${esc(g.title)}</b><small>Deadline · ${progress(g)}% done</small></span>
      <button class="la-open" data-open-goal="${g.id}" aria-label="Open goal"><svg><use href="#g-chev"/></svg></button></li>`),
    ...list.map(e => {
      const c = LIFE_CATS[e.cat] || LIFE_CATS.personal, armed = S.armed === 'ev:' + e.id;
      return `<li class="la-item" style="--c:${c.color}"><span class="la-bar"></span>
        <span class="la-time">${e.start ? `${esc(fmtTime(e.start))}${e.end ? `<small>${esc(fmtTime(e.end))}</small>` : ''}` : 'All day'}</span>
        <span class="la-text"><b>${esc(e.title)}</b><small>${esc(c.label)}</small></span>
        <button class="la-del${armed ? ' armed' : ''}" data-del-event="${e.id}" aria-label="${armed ? 'Tap again to delete' : 'Delete event'}">${armed ? 'Delete?' : '<svg><use href="#g-trash"/></svg>'}</button></li>`;
    }),
  ].join('') || `<li class="la-empty">Nothing planned. Tap + to add something.</li>`;
  $('#la-form').hidden = !S.adding;
  $('#la-add').setAttribute('aria-expanded', S.adding);
  $('#la-cats').innerHTML = Object.entries(LIFE_CATS).map(([k, c]) =>
    `<button type="button" class="la-cat" data-cat="${k}" aria-pressed="${k === S.cat}" style="--c:${c.color}">${esc(c.label)}</button>`).join('');
}

/* ---- Goals ---- */
function renderGoals() {
  const G = goalsData().goals.slice().sort((a, b) => (progress(a) === 100) - (progress(b) === 100) || (a.deadline || '9').localeCompare(b.deadline || '9'));
  $('#lg-form').hidden = !S.newGoal;
  $('#lg-new').setAttribute('aria-expanded', S.newGoal);
  $('#lg-list').innerHTML = G.length ? G.map(g => {
    const p = progress(g), left = g.deadline ? daysUntil(g.deadline) : null, armed = S.armed === 'goal:' + g.id;
    const due = g.deadline ? (p === 100 ? `Done · due ${fmtShort(g.deadline)}` : left < 0 ? `${-left} day${left === -1 ? '' : 's'} overdue` : left === 0 ? 'Due today' : `${left} day${left === 1 ? '' : 's'} left · ${fmtShort(g.deadline)}`) : 'No deadline';
    return `<article class="lg-card${p === 100 ? ' complete' : ''}${left !== null && left < 0 && p < 100 ? ' late' : ''}" id="goal-${g.id}">
      <header><div><span class="lg-term">${g.term === 'long' ? 'Long-term' : 'Short-term'}</span><h3>${esc(g.title)}</h3></div>
        <button class="lg-del${armed ? ' armed' : ''}" data-del-goal="${g.id}" aria-label="${armed ? 'Tap again to delete goal' : 'Delete goal'}">${armed ? 'Delete?' : '<svg><use href="#g-trash"/></svg>'}</button></header>
      <div class="lg-meta"><span>${esc(due)}</span><b>${p}%</b></div>
      <div class="lg-bar" role="progressbar" aria-valuenow="${p}" aria-valuemin="0" aria-valuemax="100"><i style="width:${p}%"></i></div>
      <ul class="lg-steps">${g.steps.map(s => `<li class="${s.done ? 'done' : ''}">
          <button class="lf-check" data-step-toggle="${g.id}:${s.id}" aria-pressed="${s.done}" aria-label="Mark ${esc(s.text)} ${s.done ? 'not done' : 'done'}"><svg><use href="#g-check"/></svg></button>
          <span>${esc(s.text)}</span>
          <button class="lg-star${isPinned(g.id, s.id) ? ' on' : ''}" data-step-pin="${g.id}:${s.id}" aria-pressed="${isPinned(g.id, s.id)}" aria-label="Pin to today's focus"><svg><use href="#l-star"/></svg></button>
          <button class="lf-x" data-step-del="${g.id}:${s.id}" aria-label="Remove step"><svg><use href="#g-close"/></svg></button></li>`).join('')}</ul>
      <form class="lg-addstep" data-addstep="${g.id}"><input type="text" placeholder="Add a milestone or step" aria-label="New step for ${esc(g.title)}" maxlength="120"><button class="btn btn-secondary" type="submit" aria-label="Add step"><svg class="ic"><use href="#g-plus"/></svg></button></form>
    </article>`;
  }).join('') : `<div class="lg-empty"><svg><use href="#l-flag"/></svg><p>Set a goal for anything: a grade, a business milestone, a new skill, a habit. Break it into steps and watch the bar fill.</p></div>`;
}

/* ======================= actions ======================= */
function bindActions() {
  drawer.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const d = b.dataset;
    if (b.id === 'life-close') return closeLife();
    if (d.lifetab) { S.tab = d.lifetab; S.armed = null; return render(); }
    if (b.id === 'lc-prev' || b.id === 'lc-next') {
      let [y, m] = S.month; m += b.id === 'lc-next' ? 1 : -1;
      if (m < 0) { m = 11; y--; } if (m > 11) { m = 0; y++; }
      S.month = [y, m]; return renderCalendar();
    }
    if (b.id === 'lc-today') { const n = new Date(); S.month = [n.getFullYear(), n.getMonth()]; S.day = today(); return renderCalendar(); }
    if (d.day) { S.day = d.day; const dd = parse(d.day); S.month = [dd.getFullYear(), dd.getMonth()]; S.armed = null; return renderCalendar(); }
    if (b.id === 'la-add') { S.adding = !S.adding; renderCalendar(); if (S.adding) $('#la-title-in').focus(); return; }
    if (d.cat) { S.cat = d.cat; return renderCalendar(); }
    if (d.delEvent) {
      if (S.armed !== 'ev:' + d.delEvent) { S.armed = 'ev:' + d.delEvent; return renderCalendar(); }
      const c = cal(); c.events = c.events.filter(x => x.id !== d.delEvent); save(KEY_CAL, c); S.armed = null; return renderCalendar();
    }
    if (d.openGoal) { S.tab = 'goals'; render(); const el = $('#goal-' + d.openGoal); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
    if (b.id === 'lg-new') { S.newGoal = !S.newGoal; renderGoals(); if (S.newGoal) $('#lg-title-in').focus(); return; }
    if (d.term) { drawer.querySelectorAll('[data-term]').forEach(x => x.setAttribute('aria-pressed', x === b)); return; }
    if (d.delGoal) {
      if (S.armed !== 'goal:' + d.delGoal) { S.armed = 'goal:' + d.delGoal; return renderGoals(); }
      const g = goalsData(); g.goals = g.goals.filter(x => x.id !== d.delGoal); save(KEY_GOALS, g);
      const f = focusData(); f.items = f.items.filter(i => i.goalId !== d.delGoal); save(KEY_FOCUS, f);
      S.armed = null; return render();
    }
    if (d.stepToggle || d.stepPin || d.stepDel) {
      const [gid, sid] = (d.stepToggle || d.stepPin || d.stepDel).split(':');
      if (d.stepPin) return togglePin(gid, sid);
      const data = goalsData(), g = data.goals.find(x => x.id === gid); if (!g) return;
      if (d.stepToggle) { const s = g.steps.find(x => x.id === sid); if (s) s.done = !s.done; if (progress(g) === 100) S.toast(`Goal complete: ${g.title}`); }
      else { g.steps = g.steps.filter(x => x.id !== sid); const f = focusData(); f.items = f.items.filter(i => !(i.goalId === gid && i.stepId === sid)); save(KEY_FOCUS, f); }
      save(KEY_GOALS, data); return render();
    }
    if (d.focusToggle) {
      const f = focusData();
      if (d.focusToggle.includes(':')) {
        const [gid, sid] = d.focusToggle.split(':'), data = goalsData(), g = data.goals.find(x => x.id === gid), s = g && g.steps.find(x => x.id === sid);
        if (s) { s.done = !s.done; save(KEY_GOALS, data); }
      } else { const t = f.items.find(i => i.id === d.focusToggle); if (t) { t.done = !t.done; save(KEY_FOCUS, f); } }
      return render();
    }
    if (d.focusUnpin) {
      const f = focusData();
      f.items = f.items.filter(i => (i.kind === 'task' ? i.id : i.goalId + ':' + i.stepId) !== d.focusUnpin);
      save(KEY_FOCUS, f); return render();
    }
  });

  $('#la-form').addEventListener('submit', e => {
    e.preventDefault();
    const title = $('#la-title-in').value.trim(); if (!title) { $('#la-title-in').focus(); return; }
    let start = $('#la-start').value, end = $('#la-end').value;
    if (start && end && end < start) [start, end] = [end, start];
    const c = cal(); c.events.push({ id: uid(), date: S.day, title, start, end, cat: S.cat }); save(KEY_CAL, c);
    $('#la-title-in').value = ''; $('#la-start').value = ''; $('#la-end').value = '';
    S.adding = false; renderCalendar();
  });
  $('#lg-form').addEventListener('submit', e => {
    e.preventDefault();
    const title = $('#lg-title-in').value.trim(); if (!title) { $('#lg-title-in').focus(); return; }
    const term = (drawer.querySelector('[data-term][aria-pressed="true"]') || {}).dataset?.term || 'short';
    const steps = $('#lg-steps-in').value.split('\n').map(s => s.trim()).filter(Boolean).slice(0, 30).map(text => ({ id: uid(), text, done: false }));
    const g = goalsData(); g.goals.push({ id: uid(), title, deadline: $('#lg-deadline').value || '', term, created: today(), steps }); save(KEY_GOALS, g);
    $('#lg-title-in').value = ''; $('#lg-deadline').value = ''; $('#lg-steps-in').value = '';
    S.newGoal = false; render();
    if (g.goals.at(-1).deadline) S.toast(`Deadline pinned to your calendar: ${fmtShort(g.goals.at(-1).deadline)}`);
  });
  drawer.addEventListener('submit', e => {
    const f = e.target.closest('[data-addstep]'); if (!f) return;
    e.preventDefault();
    const inp = f.querySelector('input'), text = inp.value.trim(); if (!text) return;
    const data = goalsData(), g = data.goals.find(x => x.id === f.dataset.addstep); if (!g) return;
    g.steps.push({ id: uid(), text, done: false }); save(KEY_GOALS, data); renderGoals();
    const again = drawer.querySelector(`[data-addstep="${g.id}"] input`); if (again) again.focus();
  });
  $('#life-focus-form').addEventListener('submit', e => {
    e.preventDefault();
    const inp = $('#life-focus-in'), text = inp.value.trim(); if (!text) return;
    const f = focusData(); if (f.items.length >= MAX_FOCUS) return;
    f.items.push({ kind: 'task', id: uid(), text, done: false }); save(KEY_FOCUS, f); inp.value = ''; render();
  });
}

/* ======================= init ======================= */
/** Add a goal from elsewhere in the app (e.g. a goal session). Skips one that's already on the list. Returns it, or null. */
export function addLifeGoal({ title, deadline = '', term = 'short', steps = [] } = {}) {
  if (!title) return null;
  const data = goalsData();
  if (data.goals.some(g => g.title.toLowerCase() === title.toLowerCase() && progress(g) < 100)) return null;
  const goal = { id: uid(), title: String(title).slice(0, 80), deadline, term, created: today(), steps: steps.slice(0, 30).map(text => ({ id: uid(), text, done: false })) };
  data.goals.push(goal); save(KEY_GOALS, data);
  try { render(); } catch { /* drawer not built yet */ }
  return goal;
}
export function initLife({ toast } = {}) {
  shell = $('#app-shell'); drawer = $('#life-drawer'); scrim = $('#life-scrim');
  if (!shell || !drawer) return;
  if (toast) S.toast = toast;
  $('#life-btn').addEventListener('click', () => (S.open ? closeLife() : openLife()));
  // the main bar stays on screen with Goals open: using it brings the app back first
  $('.tabbar').addEventListener('click', e => { if (S.open && e.target.closest('button')) closeLife(); }, true);
  $('#lifebar').addEventListener('click', e => {
    if (!S.open) return openLife();                    // tapping the peeking blue edge pulls Goals & calendar out
    const b = e.target.closest('[data-lifetab]'); if (!b) return;
    S.tab = b.dataset.lifetab; S.armed = null; render();
    drawer.querySelector('.life-body').scrollTop = 0;
  });
  scrim.addEventListener('click', closeLife);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && S.open) closeLife(); });
  bindActions();
  bindGestures();
  setProgress(0, false);
  // a new day clears yesterday's pins; refresh when the app comes back to the front
  document.addEventListener('visibilitychange', () => { if (!document.hidden && S.open) render(); });
}
