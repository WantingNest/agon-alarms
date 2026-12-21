/* Agōn — ble-sensor.js
   Bluetooth heart-rate strap / band (standard Heart Rate Service 0x180D, Measurement 0x2A37).
   Live BPM, zone and HRV (RMSSD from RR intervals), auto-reconnect, and a "recovered" cue during rest.
   Events: agon:hr-update { bpm, zone, hrv }, agon:hr-recovered { bpm, threshold }.
   API:    window.AgonSensor = { connect, disconnect, getStats, setPhase, setAge }. */

const CSS = `
.ag-hr{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 11px;border-radius:999px;border:1px solid rgba(0,229,255,.28);
  background:#181312;color:#00E5FF;font:600 11px/1 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-variant-numeric:tabular-nums;
  letter-spacing:.06em;white-space:nowrap;cursor:pointer;-webkit-tap-highlight-color:transparent;transition:border-color .2s,box-shadow .2s}
.ag-hr:hover{border-color:#00E5FF}
.ag-hr:focus-visible{outline:2px solid #00E5FF;outline-offset:2px}
.ag-hr .h{font-size:12px;line-height:1}
.ag-hr.live{border-color:rgba(255,87,34,.5);color:#ffefdf}
.ag-hr.live .h{animation:ag-beat var(--ag-beat,.8s) ease-in-out infinite}
.ag-hr.live b{color:#FF5722;font-weight:700}
.ag-hr .z{color:#00E5FF}.ag-hr .d{opacity:.45}
.ag-hr.wait{color:#ada095;border-style:dashed}
.ag-hr.wait .h{animation:ag-blink 1s steps(2) infinite}
@keyframes ag-beat{0%,100%{transform:scale(1)}20%{transform:scale(1.28)}40%{transform:scale(.95)}}
@keyframes ag-blink{50%{opacity:.3}}
@media (max-width:480px){.ag-hr .lbl{display:none}.ag-hr{padding:0 8px;gap:4px;height:28px}.ag-hr:not(.live){width:30px;justify-content:center;padding:0}}
@media (prefers-reduced-motion:reduce){.ag-hr .h{animation:none!important}}`;

const ZONES = [0.5, 0.6, 0.7, 0.8, 0.9];           // lower bounds of Z1–Z5, as a share of max HR
const RECOVER_AT = 0.65;                          // rest is "done" once HR drops under 65% of max
const RR_KEEP = 30;                               // RR intervals kept for the rolling RMSSD
const RETRY_MS = [1000, 2000, 4000, 8000, 15000]; // auto-reconnect back-off

const S = {
  device: null, chr: null, bpm: 0, zone: 0, hrv: null, rr: [], age: null, phase: 'idle',
  recovered: false, below: 0, retry: 0, timer: null, manualStop: false, state: 'off', el: null, last: 0,
};

/* ---------- parsing ---------- */
/** Heart Rate Measurement: flags, 8- or 16-bit BPM, optional energy expended, RR intervals in 1/1024 s. */
export function parseHeartRate(view) {
  const flags = view.getUint8(0);
  const wide = flags & 0x01, hasEnergy = flags & 0x08, hasRR = flags & 0x10;
  let i = 1;
  const bpm = wide ? view.getUint16(i, true) : view.getUint8(i);
  i += wide ? 2 : 1;
  if (hasEnergy) i += 2;
  const rr = [];
  if (hasRR) for (; i + 1 < view.byteLength; i += 2) rr.push(Math.round((view.getUint16(i, true) / 1024) * 1000));
  return { bpm, rr, contact: (flags & 0x06) === 0x04 ? false : true };
}

/** Root mean square of successive RR differences (ms), from the last RR_KEEP clean beats. */
function rmssd(list) {
  if (list.length < 3) return null;
  let sum = 0;
  for (let k = 1; k < list.length; k++) sum += (list[k] - list[k - 1]) ** 2;
  return Math.round(Math.sqrt(sum / (list.length - 1)));
}

/* ---------- heart-rate maths ---------- */
function age() {
  if (S.age) return S.age;
  try { const p = JSON.parse(localStorage.getItem('ic.profile') || '{}'); return +(p.body && p.body.age) || 30; } catch { return 30; }
}
const maxHR = () => 220 - age();
const zoneOf = bpm => { const r = bpm / maxHR(); let z = 0; ZONES.forEach((lo, k) => { if (r >= lo) z = k + 1; }); return z; };

function onMeasurement(ev) {
  const { bpm, rr, contact } = parseHeartRate(ev.target.value);
  if (!bpm || !contact) return;
  rr.filter(v => v > 270 && v < 2000).forEach(v => {                 // 30–220 BPM worth of beats only
    const prev = S.rr[S.rr.length - 1];
    if (!prev || Math.abs(v - prev) / prev < 0.3) S.rr.push(v);       // drop ectopic / missed beats
    if (S.rr.length > RR_KEEP) S.rr.shift();
  });
  S.bpm = bpm; S.zone = zoneOf(bpm); S.hrv = rmssd(S.rr); S.last = Date.now();
  if (S.state !== 'live') S.state = 'live';
  checkRecovery();
  render();
  document.dispatchEvent(new CustomEvent('agon:hr-update', { detail: { bpm, zone: S.zone, hrv: S.hrv } }));
}

/* ---------- smart rest recovery ---------- */
function checkRecovery() {
  if (S.phase !== 'rest' || S.recovered) return;
  const threshold = Math.round(maxHR() * RECOVER_AT);
  S.below = S.bpm < threshold ? S.below + 1 : 0;
  if (S.below < 3) return;                                            // three readings in a row, not one dip
  S.recovered = true;
  document.dispatchEvent(new CustomEvent('agon:hr-recovered', { detail: { bpm: S.bpm, threshold } }));
  try { window.AgonVoice?.playCue?.('rest_end'); } catch { /* voice is optional */ }
}
function setPhase(phase) {
  S.phase = phase === 'rest' ? 'rest' : phase === 'work' ? 'work' : 'idle';
  S.recovered = false; S.below = 0;
}
document.addEventListener('agon:phase', e => setPhase(e.detail && e.detail.kind));

/* ---------- connection ---------- */
const supported = () => typeof navigator !== 'undefined' && !!navigator.bluetooth;
function unsupportedMessage() {
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent);
  return ios
    ? 'Heart-rate bands need Web Bluetooth, which Safari on iPhone does not support. Try Chrome on Android, Mac or Windows, or the Bluefy browser on iPhone.'
    : 'This browser does not support Web Bluetooth. Try Chrome or Edge.';
}

async function connect() {
  if (!supported()) { notify(unsupportedMessage()); return { ok: false, error: 'unsupported' }; }
  try {
    S.manualStop = false;
    if (!S.device) {
      S.device = await navigator.bluetooth.requestDevice({ filters: [{ services: ['heart_rate'] }] });
      S.device.addEventListener('gattserverdisconnected', onDrop);
    }
    await attach();
    return { ok: true, name: S.device.name || 'Heart-rate band' };
  } catch (e) {
    setState('off');
    if (e && e.name === 'NotFoundError') return { ok: false, error: 'cancelled' };   // user closed the picker
    notify("Couldn't connect to the band. Make sure it's on and worn, then try again.");
    return { ok: false, error: String(e && e.message || e) };
  }
}

async function attach() {
  setState('wait');
  const server = await S.device.gatt.connect();
  const svc = await server.getPrimaryService('heart_rate');
  S.chr = await svc.getCharacteristic('heart_rate_measurement');
  S.chr.addEventListener('characteristicvaluechanged', onMeasurement);
  await S.chr.startNotifications();
  S.retry = 0;
  setState('live');
}

function onDrop() {
  if (S.chr) S.chr.removeEventListener('characteristicvaluechanged', onMeasurement);
  S.chr = null;
  if (S.manualStop || !S.device) return setState('off');
  setState('wait');
  clearTimeout(S.timer);
  const wait = RETRY_MS[Math.min(S.retry, RETRY_MS.length - 1)];
  S.retry++;
  S.timer = setTimeout(() => attach().catch(() => (S.retry <= 12 ? onDrop() : setState('off'))), wait);
}

async function disconnect() {
  S.manualStop = true;
  clearTimeout(S.timer);
  try { if (S.chr) { S.chr.removeEventListener('characteristicvaluechanged', onMeasurement); await S.chr.stopNotifications(); } } catch { /* already gone */ }
  try { if (S.device && S.device.gatt.connected) S.device.gatt.disconnect(); } catch { /* fine */ }
  if (S.device) S.device.removeEventListener('gattserverdisconnected', onDrop);
  Object.assign(S, { device: null, chr: null, bpm: 0, zone: 0, hrv: null, rr: [], retry: 0 });
  setState('off');
}

const getStats = () => ({
  connected: S.state === 'live', state: S.state, bpm: S.bpm || null, zone: S.zone || null, hrv: S.hrv,
  maxHR: maxHR(), recoverAt: Math.round(maxHR() * RECOVER_AT), phase: S.phase, device: S.device ? S.device.name || 'Heart-rate band' : null,
});

/* ---------- top-bar pill ---------- */
function setState(st) { S.state = st; render(); }
function render() {
  const el = S.el;
  if (!el) return;
  el.className = `ag-hr${S.state === 'live' && S.bpm ? ' live' : S.state === 'wait' ? ' wait' : ''}`;
  if (S.state === 'live' && S.bpm) {
    el.style.setProperty('--ag-beat', `${Math.max(0.3, 60 / S.bpm)}s`);
    el.innerHTML = `<span class="h" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16"><path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.3a4.3 4.3 0 0 1 7.5 2.5C19.5 15.4 12 20 12 20z" fill="#FF7A1A"/></svg></span><b>${S.bpm}</b><span class="lbl">&nbsp;BPM</span><span class="d">•</span><span class="z">Z${S.zone || 1}</span>` +
      (S.hrv != null ? `<span class="d lbl">•</span><span class="lbl">HRV ${S.hrv}ms</span>` : '');
    el.setAttribute('aria-label', `Heart rate ${S.bpm} beats per minute, zone ${S.zone || 1}${S.hrv != null ? `, HRV ${S.hrv} milliseconds` : ''}. Tap to disconnect.`);
  } else if (S.state === 'wait') {
    el.innerHTML = '<span class="h" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16"><path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.3a4.3 4.3 0 0 1 7.5 2.5C19.5 15.4 12 20 12 20z" fill="#FF7A1A"/></svg></span><span class="lbl">LINKING…</span>';
    el.setAttribute('aria-label', 'Connecting to heart-rate band');
  } else {
    el.innerHTML = '<span class="h" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16"><path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.3a4.3 4.3 0 0 1 7.5 2.5C19.5 15.4 12 20 12 20z" fill="#FF7A1A"/></svg></span><span class="lbl">PAIR BAND</span>';
    el.setAttribute('aria-label', 'Pair a heart-rate band');
  }
}
function notify(msg) {
  if (typeof window.toast === 'function') return window.toast(msg);
  document.dispatchEvent(new CustomEvent('agon:toast', { detail: { msg } }));
  console.info('[AgonSensor]', msg);
}
function mount() {
  if (S.el || typeof document === 'undefined') return;
  const style = document.createElement('style');
  style.id = 'ag-hr-style'; style.textContent = CSS;
  document.head.appendChild(style);
  const el = document.createElement('button');
  el.type = 'button'; el.id = 'ag-hr-pill';
  el.addEventListener('click', () => (S.state === 'off' ? connect() : disconnect()));
  const host = document.querySelector('.topbar .pills') || document.querySelector('.topbar') || document.body;
  host.prepend(el);
  S.el = el;
  render();
}
// a reading older than 10 s means the band stopped sending: show it as reconnecting
setInterval(() => { if (S.state === 'live' && S.last && Date.now() - S.last > 10000) { S.bpm = 0; setState('wait'); } }, 3000);

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
window.AgonSensor = { connect, disconnect, getStats, setPhase, setAge: a => { S.age = +a || null; } };
export { connect, disconnect, getStats, setPhase };
