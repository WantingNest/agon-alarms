/* Agōn custom dropdowns and time pickers.
   Every <select> in the app gets a styled button and pop-up list; the real <select> stays underneath (hidden),
   so values, 'change' events and code that reads or sets select.value keep working unchanged. */

const CSS = `
.cs{position:relative;display:block;width:100%}
.cs>select{position:absolute!important;inset:0;opacity:0;pointer-events:none;width:100%;height:100%}
.cs-btn{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;min-height:44px;padding:0 12px 0 14px;
  border:1px solid var(--line,rgba(255,255,255,.1));border-radius:12px;background:var(--bg-2,#0f0d0b);color:var(--text,#f2f4f8);
  font:inherit;font-size:.95rem;text-align:left;cursor:pointer;transition:border-color .15s,box-shadow .15s}
.cs-btn:hover{border-color:rgba(255,122,26,.45)}
.cs-btn:focus-visible,.cs.open .cs-btn{outline:none;border-color:var(--accent,#FF7A1A);box-shadow:0 0 0 3px rgba(255,122,26,.18)}
.cs-btn[disabled]{opacity:.5;cursor:not-allowed}
.cs-val{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cs-val.ph{color:var(--muted,#9d9087)}
.cs-chev{flex:none;width:16px;height:16px;color:var(--accent,#FF7A1A);transition:transform .2s}
.cs.open .cs-chev{transform:rotate(180deg)}
.cs-pop{position:fixed;z-index:10000;max-height:min(50vh,340px);overflow-y:auto;overscroll-behavior:contain;padding:6px;margin:0;list-style:none;
  background:#1c1715;border:1px solid rgba(255,255,255,.1);border-radius:14px;box-shadow:0 18px 48px rgba(0,0,0,.55);
  scrollbar-width:thin;scrollbar-color:rgba(255,122,26,.45) transparent;animation:cs-in .14s ease-out}
.cs-pop.up{animation-name:cs-up}
.cs-opt{display:flex;align-items:center;justify-content:space-between;gap:10px;min-height:42px;padding:0 12px;border-radius:9px;
  color:var(--text,#f2f4f8);cursor:pointer;font-size:.95rem;user-select:none}
.cs-opt.act{background:rgba(255,255,255,.06)}
.cs-opt[aria-selected="true"]{color:var(--accent,#FF7A1A);font-weight:600}
.cs-opt[aria-selected="true"]::after{content:'';width:9px;height:5px;margin-right:3px;border:solid currentColor;border-width:0 0 2px 2px;transform:rotate(-45deg) translateY(-2px)}
.cs-opt[aria-disabled="true"]{opacity:.4;cursor:default}
.cs-grp{padding:8px 12px 4px;font-size:.72rem;letter-spacing:.06em;text-transform:uppercase;color:var(--muted,#9d9087)}
.ct-pop{display:flex;gap:6px;padding:8px;max-height:none!important}
.ct-col{list-style:none;margin:0;padding:0;height:224px;width:72px;overflow-y:auto;scroll-snap-type:y proximity;scrollbar-width:none;border-radius:10px;background:rgba(255,255,255,.03)}
.ct-col::-webkit-scrollbar{display:none}
.ct-col li{height:38px;display:grid;place-items:center;border-radius:8px;cursor:pointer;font-variant-numeric:tabular-nums;scroll-snap-align:center;color:var(--text,#f2f4f8)}
.ct-col li:hover{background:rgba(255,255,255,.06)}
.ct-col li[aria-selected="true"]{background:var(--accent,#FF7A1A);color:#111;font-weight:700}
.ct-sep{align-self:center;font-weight:700;color:var(--muted,#9d9087)}
.ct-side{display:flex;flex-direction:column;justify-content:space-between;gap:6px;padding-left:4px}
.ct-side button{border:1px solid rgba(255,255,255,.1);background:transparent;color:var(--text,#f2f4f8);border-radius:9px;padding:8px 10px;font:inherit;font-size:.82rem;cursor:pointer}
.ct-side .ct-done{background:var(--accent,#FF7A1A);border-color:transparent;color:#111;font-weight:700}
.cs-ico{flex:none;width:16px;height:16px;color:var(--accent,#FF7A1A)}
@keyframes cs-in{from{opacity:0;transform:translateY(-4px)}}
@keyframes cs-up{from{opacity:0;transform:translateY(4px)}}
@media (prefers-reduced-motion:reduce){.cs-pop,.cs-chev{animation:none;transition:none}}`;

const CHEV = '<svg class="cs-chev" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
let uid = 0, openOne = null;

function enhance(sel) {
  if (sel._cs || sel.multiple || sel.size > 1 || sel.closest('.cs')) return;
  const wrap = document.createElement('span'), btn = document.createElement('button'), id = `cs-${++uid}`;
  wrap.className = 'cs';
  btn.type = 'button'; btn.className = 'cs-btn';
  btn.setAttribute('aria-haspopup', 'listbox'); btn.setAttribute('aria-expanded', 'false');
  const label = sel.getAttribute('aria-label') || sel.closest('label')?.querySelector('span')?.textContent;
  // the spoken name is "Label: value", so voice control can use the text you see
  btn.innerHTML = `<span class="cs-val"></span>${CHEV}`;
  if (label) btn.insertAdjacentHTML('afterbegin', `<span class="cs-sr">${label.replace(/[<&]/g, '')}: </span>`);
  sel.parentNode.insertBefore(wrap, sel);
  wrap.append(btn, sel);
  sel.tabIndex = -1; sel.setAttribute('aria-hidden', 'true');

  const st = { wrap, btn, pop: null, act: -1 };
  const opts = () => [...sel.options];
  const sync = () => {
    const o = sel.options[sel.selectedIndex], v = btn.querySelector('.cs-val');
    v.textContent = o ? o.textContent : '';
    v.classList.toggle('ph', !o || o.value === '');
    btn.disabled = sel.disabled;
  };
  const choose = i => {
    const o = sel.options[i];
    if (!o || o.disabled) return;
    if (sel.selectedIndex !== i) {
      sel.selectedIndex = i;
      sel.dispatchEvent(new Event('input', { bubbles: true }));
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    }
    sync(); close(); btn.focus();
  };
  const mark = i => {
    st.act = i;
    st.pop?.querySelectorAll('.cs-opt').forEach(li => { const on = +li.dataset.i === i; li.classList.toggle('act', on); if (on) { li.scrollIntoView({ block: 'nearest' }); btn.setAttribute('aria-activedescendant', li.id); } });
  };
  const step = (from, d) => { const o = opts(); for (let i = from + d; i >= 0 && i < o.length; i += d) if (!o[i].disabled) return i; return from; };
  function open() {
    if (sel.disabled || st.pop) return;
    if (openOne && openOne !== close) openOne();
    const pop = document.createElement('ul');
    pop.className = 'cs-pop'; pop.id = id; pop.setAttribute('role', 'listbox');
    let lastGroup = null;
    opts().forEach((o, i) => {
      const g = o.parentElement.tagName === 'OPTGROUP' ? o.parentElement : null;
      if (g && g !== lastGroup) { const h = document.createElement('li'); h.className = 'cs-grp'; h.setAttribute('role', 'presentation'); h.textContent = g.label; pop.append(h); }
      lastGroup = g;
      const li = document.createElement('li');
      li.className = 'cs-opt'; li.id = `${id}-${i}`; li.dataset.i = i; li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', i === sel.selectedIndex); if (o.disabled) li.setAttribute('aria-disabled', 'true');
      li.textContent = o.textContent;
      pop.append(li);
    });
    pop.addEventListener('pointerdown', e => e.preventDefault());              // keep focus on the button
    pop.addEventListener('click', e => { const li = e.target.closest('.cs-opt'); if (li) choose(+li.dataset.i); });
    pop.addEventListener('pointermove', e => { const li = e.target.closest('.cs-opt'); if (li && +li.dataset.i !== st.act) mark(+li.dataset.i); });
    document.body.append(pop);
    st.pop = pop; place();
    btn.setAttribute('aria-expanded', 'true'); btn.setAttribute('aria-controls', id); wrap.classList.add('open');
    mark(Math.max(0, sel.selectedIndex));
    openOne = close;
  }
  function place() {
    const r = btn.getBoundingClientRect(), pop = st.pop, gap = 6, vh = window.innerHeight;
    pop.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - Math.max(r.width, 180) - 8))}px`;
    pop.style.minWidth = `${Math.max(r.width, 180)}px`;
    const h = Math.min(pop.scrollHeight, 340), below = vh - r.bottom - gap - 8, up = below < Math.min(h, 200) && r.top > below;
    pop.classList.toggle('up', up);
    pop.style.maxHeight = `${Math.max(140, Math.min(340, (up ? r.top - 8 : below) - gap))}px`;
    pop.style.top = up ? '' : `${r.bottom + gap}px`;
    pop.style.bottom = up ? `${vh - r.top + gap}px` : '';
  }
  function close() {
    if (!st.pop) return;
    st.pop.remove(); st.pop = null;
    btn.setAttribute('aria-expanded', 'false'); btn.removeAttribute('aria-activedescendant'); wrap.classList.remove('open');
    if (openOne === close) openOne = null;
  }
  btn.addEventListener('click', e => { e.preventDefault(); st.pop ? close() : open(); });
  let typed = '', typedAt = 0;
  btn.addEventListener('keydown', e => {
    const k = e.key;
    if (!st.pop && ['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(k)) { e.preventDefault(); open(); return; }
    if (!st.pop) return;
    if (k === 'Escape' || k === 'Tab') { close(); if (k === 'Escape') e.preventDefault(); return; }
    if (k === 'ArrowDown') { e.preventDefault(); mark(step(st.act, 1)); }
    else if (k === 'ArrowUp') { e.preventDefault(); mark(step(st.act, -1)); }
    else if (k === 'Home') { e.preventDefault(); mark(step(-1, 1)); }
    else if (k === 'End') { e.preventDefault(); mark(step(opts().length, -1)); }
    else if (k === 'Enter' || k === ' ') { e.preventDefault(); choose(st.act); }
    else if (k.length === 1) {                                                    // type to jump
      typed = Date.now() - typedAt > 700 ? k.toLowerCase() : typed + k.toLowerCase(); typedAt = Date.now();
      const i = opts().findIndex(o => o.textContent.trim().toLowerCase().startsWith(typed));
      if (i >= 0) mark(i);
    }
  });
  btn.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== btn) close(); }, 120));
  new MutationObserver(sync).observe(sel, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
  sel.addEventListener('change', sync);
  sel._cs = { sync, close, place };
  sync();
}

/* code that sets select.value / selectedIndex directly updates the button too */
for (const prop of ['value', 'selectedIndex']) {
  const d = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, prop);
  Object.defineProperty(HTMLSelectElement.prototype, prop, { ...d, set(v) { d.set.call(this, v); this._cs?.sync(); } });
}


/* ---------- time picker: hours and minutes you can scroll and tap, any minute of the day ---------- */
const CLOCK = '<svg class="cs-ico" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 4.6V8l2.4 1.6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
const pad = n => String(n).padStart(2, '0');
function enhanceTime(inp) {
  if (inp._cs || inp.closest('.cs')) return;
  const wrap = document.createElement('span'), btn = document.createElement('button');
  wrap.className = 'cs'; btn.type = 'button'; btn.className = 'cs-btn';
  btn.setAttribute('aria-haspopup', 'dialog'); btn.setAttribute('aria-expanded', 'false');
  const label = inp.getAttribute('aria-label') || inp.closest('label')?.querySelector('span')?.textContent;
  btn.innerHTML = `<span class="cs-val num"></span>${CLOCK}`;
  if (label) btn.insertAdjacentHTML('afterbegin', `<span class="cs-sr">${label.replace(/[<&]/g, '')}: </span>`);
  inp.parentNode.insertBefore(wrap, inp); wrap.append(btn, inp);
  inp.tabIndex = -1; inp.setAttribute('aria-hidden', 'true');
  inp.style.cssText += ';position:absolute;inset:0;opacity:0;pointer-events:none;width:100%;height:100%';
  let pop = null;
  const sync = () => { const v = btn.querySelector('.cs-val'); v.textContent = inp.value || '--:--'; v.classList.toggle('ph', !inp.value); btn.disabled = inp.disabled; };
  const get = () => { const [h, m] = (inp.value || '18:00').split(':').map(Number); return { h: h || 0, m: m || 0 }; };
  const set = (h, m) => {
    const v = `${pad(h)}:${pad(m)}`;
    if (inp.value !== v) { setVal.call(inp, v); inp.dispatchEvent(new Event('input', { bubbles: true })); inp.dispatchEvent(new Event('change', { bubbles: true })); }
    sync(); mark();
  };
  const mark = () => {
    if (!pop) return;
    const { h, m } = get();
    pop.querySelectorAll('[data-h]').forEach(li => li.setAttribute('aria-selected', +li.dataset.h === h));
    pop.querySelectorAll('[data-m]').forEach(li => li.setAttribute('aria-selected', +li.dataset.m === m));
  };
  const centre = () => pop.querySelectorAll('[aria-selected="true"]').forEach(li => { li.parentElement.scrollTop = li.offsetTop - li.parentElement.clientHeight / 2 + li.offsetHeight / 2; });
  function open() {
    if (inp.disabled || pop) return;
    if (openOne) openOne();
    pop = document.createElement('div');
    pop.className = 'cs-pop ct-pop'; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', label || 'Pick a time');
    pop.innerHTML = `<ul class="ct-col" aria-label="Hour">${Array.from({ length: 24 }, (_, h) => `<li data-h="${h}" role="option">${pad(h)}</li>`).join('')}</ul>
      <span class="ct-sep">:</span><ul class="ct-col" aria-label="Minute">${Array.from({ length: 60 }, (_, m) => `<li data-m="${m}" role="option">${pad(m)}</li>`).join('')}</ul>
      <div class="ct-side"><button type="button" data-now>Now</button><button type="button" class="ct-done" data-done>Done</button></div>`;
    pop.addEventListener('pointerdown', e => e.preventDefault());
    pop.addEventListener('click', e => {
      const t = e.target, { h, m } = get();
      if (t.dataset.h != null) set(+t.dataset.h, m);
      else if (t.dataset.m != null) set(h, +t.dataset.m);
      else if (t.closest('[data-now]')) { const d = new Date(); set(d.getHours(), d.getMinutes()); centre(); }
      else if (t.closest('[data-done]')) { close(); btn.focus(); }
    });
    document.body.append(pop);
    const r = btn.getBoundingClientRect(), w = pop.offsetWidth, ht = pop.offsetHeight, vh = window.innerHeight;
    pop.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - w - 8))}px`;
    const up = vh - r.bottom < ht + 16 && r.top > ht + 16;
    pop.classList.toggle('up', up);
    pop.style.top = up ? '' : `${r.bottom + 6}px`; pop.style.bottom = up ? `${vh - r.top + 6}px` : '';
    btn.setAttribute('aria-expanded', 'true'); wrap.classList.add('open');
    mark(); centre();
    openOne = close;
  }
  function close() {
    if (!pop) return;
    pop.remove(); pop = null; btn.setAttribute('aria-expanded', 'false'); wrap.classList.remove('open');
    if (openOne === close) openOne = null;
  }
  btn.addEventListener('click', e => { e.preventDefault(); pop ? close() : open(); });
  btn.addEventListener('keydown', e => {
    const { h, m } = get();
    if (e.key === 'Escape') { close(); return; }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); const t = (h * 60 + m + (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 15 : 1) + 1440) % 1440; set(Math.floor(t / 60), t % 60); if (pop) centre(); }
  });
  btn.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== btn) close(); }, 150));
  inp.addEventListener('change', sync);
  new MutationObserver(sync).observe(inp, { attributes: true, attributeFilter: ['disabled'] });
  inp._cs = { sync, close };
  sync();
}
const valDesc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value'), setVal = valDesc.set;
Object.defineProperty(HTMLInputElement.prototype, 'value', { ...valDesc, set(v) { setVal.call(this, v); if (this._cs) this._cs.sync(); } });

function scan(root = document) { root.querySelectorAll?.('select').forEach(enhance); root.querySelectorAll?.('input[type="time"]').forEach(enhanceTime); }
function init() {
  const style = document.createElement('style'); style.textContent = CSS; document.head.append(style);
  scan();
  new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(n => { if (n.nodeType !== 1) return; if (n.tagName === 'SELECT') enhance(n); else if (n.tagName === 'INPUT' && n.type === 'time') enhanceTime(n); else scan(n); })))
    .observe(document.body, { childList: true, subtree: true });
  window.addEventListener('resize', () => openOne && openOne());
  document.addEventListener('scroll', e => { if (openOne && !(e.target.closest && e.target.closest('.cs-pop'))) openOne(); }, true);
  document.addEventListener('pointerdown', e => { if (openOne && !e.target.closest('.cs-pop, .cs-btn')) openOne(); });
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
