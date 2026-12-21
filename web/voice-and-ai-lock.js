/**
 * voice-and-ai-lock.js — Agōn add-on (vanilla ES module, no dependencies).
 * 1. AgonVoiceFix: unlocks audio on the first tap, falls back to device speech when a voice clip is missing,
 *    and adds a test / mute pill to the top bar.
 * 2. AgonAILock: until the offline AI model is downloaded, Custom / Deep AI features show a glass key lock;
 *    tapping one opens a 1-tap download modal with real progress. Instant rule-based workouts stay unlocked.
 */
const W = window, D = document, LS = W.localStorage;
const ls = { get: (k, d = null) => { try { const v = LS.getItem(k); return v == null ? d : v; } catch { return d; } }, set: (k, v) => { try { LS.setItem(k, v); } catch { /* private mode */ } } };
const el = (tag, cls, html) => { const e = D.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };

/* ---------------- scoped styles ---------------- */
const CSS = `
.avl-pill{display:inline-flex;flex-direction:column;align-self:center;width:30px;height:46px;border-radius:12px;border:1px solid #ffffff1f;background:#181312;overflow:hidden;flex:0 0 auto}
.avl-pill button{all:unset;cursor:pointer;display:grid;place-items:center;width:100%;flex:1;font-size:12px;color:#fbe7d8}
.avl-pill button+button{border-top:1px solid #ffffff14}
.avl-pill button:active{background:color-mix(in srgb,var(--accent,#00E5FF) 18%,transparent)}
.avl-pill.muted [data-avl=mute]{color:#FF5722}
.avl-pill.playing [data-avl=test]{color:var(--accent,#00E5FF);text-shadow:0 0 10px var(--accent,#00E5FF)}
.ail-locked{position:relative!important;overflow:hidden!important}
.ail-locked>.ail-glass{position:absolute;inset:0;overflow:hidden;z-index:5;display:grid;place-items:center;cursor:pointer;
  background:linear-gradient(135deg,#090A0Fcc,#12141Dcc);backdrop-filter:blur(3px);-webkit-backdrop-filter:blur(3px);border-radius:inherit}
.ail-glass span{display:inline-flex;align-items:center;gap:6px;padding:6px 11px;border-radius:999px;font:700 11px/1 system-ui,sans-serif;letter-spacing:.04em;
  color:#fff;background:#12141Df2;border:1px solid color-mix(in srgb,var(--accent,#00E5FF) 50%,transparent);box-shadow:0 0 18px color-mix(in srgb,var(--accent,#00E5FF) 25%,transparent);white-space:nowrap}
.ail-modal{position:fixed;inset:0;z-index:400;display:grid;place-items:end center;background:#090A0Fb3;animation:ailIn .2s ease}
.ail-sheet{width:min(460px,100%);padding:22px 20px calc(22px + env(safe-area-inset-bottom));border-radius:24px 24px 0 0;background:#181312;border:1px solid #ffffff14;color:#fbe7d8;font-family:system-ui,sans-serif}
.ail-sheet h2{margin:0 0 6px;font-size:20px}.ail-sheet p{margin:0 0 16px;color:#bbaca0;font-size:14px;line-height:1.45}
.ail-cta{all:unset;box-sizing:border-box;cursor:pointer;display:block;width:100%;padding:16px;border-radius:16px;text-align:center;font:800 15px/1 system-ui;letter-spacing:.04em;
  background:var(--accent,#00E5FF);color:#0c0a09;box-shadow:0 0 24px color-mix(in srgb,var(--accent,#00E5FF) 40%,transparent)}
.ail-cta[disabled]{opacity:.5;pointer-events:none}.ail-x{all:unset;cursor:pointer;display:block;margin:12px auto 0;color:#bbaca0;font-size:13px}
.ail-bar{height:8px;border-radius:99px;background:#ffffff12;overflow:hidden;margin:0 0 8px}.ail-bar i{display:block;height:100%;width:0;background:linear-gradient(90deg,#FF5722,var(--accent,#00E5FF));transition:width .3s}
.ail-meta{display:flex;justify-content:space-between;font-size:12px;color:#bbaca0;margin-bottom:14px}
@keyframes ailIn{from{opacity:0}}`;
const injectStyles = () => { if (D.getElementById('avl-style')) return; const s = el('style'); s.id = 'avl-style'; s.textContent = CSS; D.head.append(s); };

/* ================= 1. AgonVoiceFix ================= */
const PERSONA = {   // pitch / rate for the device-speech fallback, matched to each coach
  coach: [1, 1], mentor: [1.05, .92], sergeant: [.7, 1.05], hype: [1.15, 1.18], cheer: [1.3, 1.1], pro: [.9, 1],
};
const CUE_TEXT = { set_start: 'Go!', set_complete: 'Set complete.', pr_hit: 'New personal record!', rest: 'Rest.', done: 'Workout complete. Great job.' };
const persona = () => { try { return (JSON.parse(ls.get('ic.profile', '{}')) || {}).coachVoice || 'coach'; } catch { return 'coach'; } };
const muted = () => ls.get('agon_voice_muted') === '1';
let ctx = null, unlocked = false;
const packCache = {};

async function packHas(id) {   // is this cue id in voices/{persona}.json?
  const p = persona();
  if (!(p in packCache)) packCache[p] = fetch(`voices/${p}.json`).then(r => (r.ok ? r.json() : {})).catch(() => ({}));
  const pack = await packCache[p];
  return !!pack && Object.prototype.hasOwnProperty.call(pack.phrases || pack, id);
}
/** Human-readable text for a cue: ids map to phrases; arrays are [id, line, loudLine]. */
function cueText(cue) {
  if (Array.isArray(cue)) return cue.slice(1).find(t => typeof t === 'string' && /\s/.test(t)) || CUE_TEXT[cue[0]] || String(cue[0] || '');
  return CUE_TEXT[cue] || String(cue || '').replace(/[_-]+/g, ' ');
}
function speak(text) {
  const S = W.speechSynthesis;
  if (!S || !text || muted()) return false;
  const [pitch, rate] = PERSONA[persona()] || PERSONA.coach;
  const u = new SpeechSynthesisUtterance(text);
  const voices = S.getVoices().filter(v => /^en/i.test(v.lang));
  u.voice = voices.find(v => /natural|neural|premium|enhanced/i.test(v.name)) || voices.find(v => v.localService) || voices[0] || null;
  u.pitch = pitch; u.rate = rate; u.volume = 1;
  S.cancel(); S.speak(u);
  return true;
}
function unlockAudio() {
  if (unlocked) return; unlocked = true;
  try {
    const AC = W.AudioContext || W.webkitAudioContext;
    if (AC) { ctx = ctx || new AC(); ctx.resume?.(); const b = ctx.createBuffer(1, 1, 22050), s = ctx.createBufferSource(); s.buffer = b; s.connect(ctx.destination); s.start(0); }
  } catch { /* no Web Audio */ }
  try { const S = W.speechSynthesis; if (S) { S.getVoices(); const u = new SpeechSynthesisUtterance(' '); u.volume = 0; S.speak(u); } } catch { /* no speech */ }
  try { W.AgonVoice?.unlockAudio?.(); } catch { /* optional */ }
  ['pointerdown', 'touchstart', 'keydown'].forEach(t => W.removeEventListener(t, unlockAudio, true));
}
/** Wrap AgonVoice.playCue / playSequence: honour mute, and speak locally when a clip is missing or fails. */
function wrapVoice(V) {
  if (!V || V.__avlWrapped) return; V.__avlWrapped = true;
  const guard = (fn, toText) => async function (...args) {
    if (muted()) return false;
    const cue = args[0], id = Array.isArray(cue) ? cue[0] : cue;
    if (typeof id === 'string' && !(await packHas(id))) return speak(toText(...args));
    try { const r = await fn.apply(V, args); if (r === false) return speak(toText(...args)); return r; } catch { return speak(toText(...args)); }
  };
  if (typeof V.playCue === 'function') V.playCue = guard(V.playCue, c => cueText(c));
  if (typeof V.playSequence === 'function') V.playSequence = guard(V.playSequence, seq => (Array.isArray(seq) ? seq.map(cueText).join('. ') : cueText(seq)));
}
function watchVoice() {   // AgonVoice may load after this module
  wrapVoice(W.AgonVoice);
  let cur = W.AgonVoice;
  try { Object.defineProperty(W, 'AgonVoice', { configurable: true, get: () => cur, set: v => { cur = v; wrapVoice(v); } }); } catch { /* already locked down */ }
}
function mountPill() {
  if (D.querySelector('.avl-pill')) return;
  const host = D.querySelector('.topbar .pills') || D.querySelector('.topbar');
  if (!host) return;
  const pill = el('div', 'avl-pill', '<button data-avl="test" aria-label="Test coach voice">🔊</button><button data-avl="mute" aria-label="Mute coach voice"></button>');
  const sync = () => { pill.classList.toggle('muted', muted()); pill.querySelector('[data-avl=mute]').textContent = muted() ? '🔇' : '🔈'; pill.querySelector('[data-avl=mute]').setAttribute('aria-pressed', String(muted())); };
  pill.addEventListener('click', async e => {
    const b = e.target.closest('[data-avl]'); if (!b) return;
    unlockAudio();
    if (b.dataset.avl === 'mute') { ls.set('agon_voice_muted', muted() ? '0' : '1'); if (muted()) W.speechSynthesis?.cancel(); sync(); return; }
    if (muted()) { ls.set('agon_voice_muted', '0'); sync(); }
    pill.classList.add('playing'); setTimeout(() => pill.classList.remove('playing'), 1600);
    const ok = W.AgonVoice?.test ? await W.AgonVoice.test().catch(() => false) : false;
    if (!ok) speak("Let's go. I'm your coach, and I've got you.");
  });
  sync();
  host.prepend(pill);
}
export const AgonVoiceFix = { unlock: unlockAudio, speak, isMuted: muted, mount: mountPill };

/* ================= 2. AgonAILock ================= */
const LOCK_SEL = ['[data-create="custom"]', '[data-labtab="chat"]', '[data-ai-lock]', '[data-deep-ai]'];
const aiReady = () => ls.get('agon_ai_downloaded') === 'true' || W.AgonAI?.state === 'ready';
let modal = null;

function lockAll() {
  if (aiReady()) return unlockAll();
  D.querySelectorAll(LOCK_SEL.join(',')).forEach(t => {
    if (t.classList.contains('ail-locked')) return;
    t.classList.add('ail-locked');
    const small = t.matches('.seg-btn, [data-labtab], .chip');   // tabs and chips: just the key, the full label won't fit
    const g = el('div', 'ail-glass', small ? '<span aria-label="Locked: download offline AI to unlock"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M7.5 11V8a4.5 4.5 0 0 1 9 0v3" fill="none" stroke="currentColor" stroke-width="2.2"/><rect x="5" y="11" width="14" height="9.5" rx="2.5" fill="currentColor"/></svg></span>' : '<span><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M7.5 11V8a4.5 4.5 0 0 1 9 0v3" fill="none" stroke="currentColor" stroke-width="2.2"/><rect x="5" y="11" width="14" height="9.5" rx="2.5" fill="currentColor"/></svg> Download Offline AI to Unlock</span>');
    g.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); openModal(); }, true);
    t.append(g);
  });
}
function unlockAll() {
  D.querySelectorAll('.ail-locked').forEach(t => { t.classList.remove('ail-locked'); t.querySelector(':scope > .ail-glass')?.remove(); });
}
function markReady() { ls.set('agon_ai_downloaded', 'true'); unlockAll(); closeModal(); }
function closeModal() { modal?.remove(); modal = null; }
function openModal() {
  if (aiReady()) return unlockAll();
  closeModal();
  modal = el('div', 'ail-modal', `<div class="ail-sheet" role="dialog" aria-modal="true" aria-labelledby="ail-h">
    <h2 id="ail-h">Unlock Custom AI</h2>
    <p>Custom directives and coach chat run on an AI model stored on this phone. Download it once (Wi-Fi recommended) and it works offline. Instant workouts stay free and unlocked.</p>
    <div class="ail-bar" hidden><i></i></div><div class="ail-meta" hidden><span data-t>Preparing…</span><b data-p>0%</b></div>
    <button class="ail-cta" data-go>DOWNLOAD OFFLINE AI (~1.1 GB)</button><button class="ail-x" data-x>Not now</button></div>`);
  modal.addEventListener('click', e => { if (e.target === modal || e.target.closest('[data-x]')) closeModal(); if (e.target.closest('[data-go]')) startDownload(); });
  D.body.append(modal);
}
function showProgress(frac, text) {
  if (!modal) return;
  const pct = Math.round(Math.max(0, Math.min(1, frac || 0)) * 100);
  modal.querySelector('.ail-bar').hidden = modal.querySelector('.ail-meta').hidden = false;
  modal.querySelector('.ail-bar i').style.width = `${pct}%`;
  modal.querySelector('[data-p]').textContent = `${pct}%`;
  if (text) modal.querySelector('[data-t]').textContent = String(text).slice(0, 60);
}
async function startDownload() {
  const go = modal?.querySelector('[data-go]'); if (go) { go.disabled = true; go.textContent = 'DOWNLOADING…'; }
  showProgress(0, 'Starting download…');
  try {
    if (W.AgonAI?.download) { await W.AgonAI.download(); return; }   // the app's own engine reports through events
    const webllm = await import('https://esm.run/@mlc-ai/web-llm');
    await webllm.CreateMLCEngine('Llama-3.2-1B-Instruct-q4f16_1-MLC', { initProgressCallback: r => showProgress(r.progress, r.text) });
    markReady();
  } catch (err) {
    if (go) { go.disabled = false; go.textContent = 'TRY AGAIN'; }
    showProgress(0, 'Download failed. Check your connection.');
  }
}
function listenAI() {
  D.addEventListener('agon:ai-progress', e => showProgress(e.detail?.frac, e.detail?.text));
  ['agon:ai-ready', 'webllm:ready', 'agon:ai-downloaded'].forEach(t => D.addEventListener(t, markReady));
  D.addEventListener('agon:ai-state', e => { if (e.detail?.state === 'ready') markReady(); });
  W.addEventListener('storage', e => { if (e.key === 'agon_ai_downloaded') (aiReady() ? unlockAll : lockAll)(); });
  let queued = false;   // re-lock features that render later, at most once per frame
  new MutationObserver(() => { if (queued || aiReady()) return; queued = true; requestAnimationFrame(() => { queued = false; lockAll(); }); }).observe(D.body, { childList: true, subtree: true });
}
export const AgonAILock = { isReady: aiReady, lock: lockAll, unlock: unlockAll, open: openModal };

/* ---------------- boot ---------------- */
function init() {
  injectStyles();
  ['pointerdown', 'touchstart', 'keydown'].forEach(t => W.addEventListener(t, unlockAudio, { capture: true, passive: true }));
  watchVoice();   // (no speaker pill in the header: mute and voice live in the workout player and Locker)
  listenAI(); lockAll();
  W.AgonVoiceFix = AgonVoiceFix; W.AgonAILock = AgonAILock;
}
if (D.readyState === 'loading') D.addEventListener('DOMContentLoaded', init, { once: true }); else init();
