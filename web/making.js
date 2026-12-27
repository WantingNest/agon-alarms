/* Agōn — making.js: a loading scene for each kind of thing Agōn makes, with a couple of quick questions on the way. */
const plate = (x, h, w, d, dir, c) => `<g class="mk-plate" style="--d:${d}s;--from:${dir * 70}px"><rect x="${x}" y="${100 - h / 2}" width="${w}" height="${h}" rx="3" fill="url(#${c})"/><rect x="${x + 1.2}" y="${100 - h / 2 + 3}" width="1.4" height="${h - 6}" rx=".7" fill="#fff" opacity=".35"/></g>`;
const DEFS = `<defs>
  <linearGradient id="mkS" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f4efeb"/><stop offset=".45" stop-color="#9b918a"/><stop offset=".55" stop-color="#5d544f"/><stop offset="1" stop-color="#2b2522"/></linearGradient>
  <linearGradient id="mkO" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffb070"/><stop offset=".5" stop-color="#ff7a1a"/><stop offset="1" stop-color="#a83d00"/></linearGradient>
  <linearGradient id="mkB" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5a504a"/><stop offset=".5" stop-color="#2c2623"/><stop offset="1" stop-color="#120e0d"/></linearGradient>
  <linearGradient id="mkL" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#ff7a1a" stop-opacity="0"/><stop offset=".5" stop-color="#ffb070"/><stop offset="1" stop-color="#ff7a1a" stop-opacity="0"/></linearGradient>
  <radialGradient id="mkG"><stop offset="0" stop-color="#ff7a1a" stop-opacity=".34"/><stop offset="1" stop-color="#ff7a1a" stop-opacity="0"/></radialGradient></defs>`;
const wrap = inner => `<svg class="mk-svg" viewBox="0 0 320 200" aria-hidden="true">${DEFS}<ellipse class="mk-glow" cx="160" cy="104" rx="140" ry="80" fill="url(#mkG)"/>${inner}</svg>`;
const SCENE = {
  // a bar gets loaded plate by plate, then lifted
  session: () => wrap(`<g class="mk-bar"><rect x="30" y="97" width="260" height="6" rx="3" fill="url(#mkS)"/>${Array.from({ length: 22 }, (_, i) => `<path d="M${120 + i * 3.7} 97.6v4.8" stroke="#1c1715" stroke-width=".7" opacity=".55"/>`).join('')}
    <rect x="103" y="93" width="6" height="14" rx="2" fill="url(#mkS)"/><rect x="211" y="93" width="6" height="14" rx="2" fill="url(#mkS)"/>
    ${plate(90, 104, 12, 0.1, -1, 'mkO')}${plate(218, 104, 12, 0.1, 1, 'mkO')}${plate(77, 84, 12, 0.55, -1, 'mkB')}${plate(231, 84, 12, 0.55, 1, 'mkB')}${plate(66, 60, 10, 1, -1, 'mkO')}${plate(244, 60, 10, 1, 1, 'mkO')}
    <g class="mk-plate" style="--d:1.4s;--from:-60px"><rect x="55" y="92" width="9" height="16" rx="3" fill="url(#mkS)"/></g><g class="mk-plate" style="--d:1.4s;--from:60px"><rect x="256" y="92" width="9" height="16" rx="3" fill="url(#mkS)"/></g></g>
    <ellipse class="mk-shadow" cx="160" cy="172" rx="112" ry="6" fill="#000" opacity=".5"/>`),
  // seven days fill up with sessions
  week: () => wrap(Array.from({ length: 7 }, (_, i) => { const x = 26 + i * 39, on = ![2, 5].includes(i), h = [58, 40, 0, 66, 46, 0, 52][i];
    return `<rect x="${x}" y="34" width="34" height="132" rx="8" fill="#191412" stroke="#3a302a"/><text x="${x + 17}" y="50" text-anchor="middle" class="mk-day">${'MTWTFSS'[i]}</text>${on
      ? `<g class="mk-block" style="--d:${0.15 + i * 0.22}s"><rect x="${x + 4}" y="${158 - h}" width="26" height="${h}" rx="5" fill="url(#${i % 2 ? 'mkB' : 'mkO'})"/><rect x="${x + 8}" y="${164 - h}" width="13" height="2.4" rx="1.2" fill="#fff" opacity=".7"/><rect x="${x + 8}" y="${169 - h}" width="8" height="2" rx="1" fill="#fff" opacity=".4"/></g>`
      : `<path class="mk-rest" style="--d:${0.15 + i * 0.22}s" d="M${x + 12} 104h10" stroke="#8a7d75" stroke-width="2.4" stroke-linecap="round"/>`}`; }).join('') + '<rect class="mk-sweep" x="20" y="30" width="4" height="140" rx="2" fill="#ffb070"/>'),
  // a photo is scanned and things in it get found
  photo: () => wrap(`<rect x="70" y="26" width="180" height="148" rx="16" fill="#14100e"/><g opacity=".9"><rect x="98" y="118" width="54" height="6" rx="3" fill="url(#mkS)"/><rect x="94" y="106" width="10" height="30" rx="3" fill="url(#mkB)"/><rect x="146" y="106" width="10" height="30" rx="3" fill="url(#mkB)"/>
    <path d="M187 78a13 13 0 0 1 26 0" fill="none" stroke="url(#mkS)" stroke-width="5"/><circle cx="200" cy="96" r="19" fill="url(#mkB)"/><rect x="104" y="56" width="42" height="28" rx="5" fill="url(#mkB)"/></g>
    ${[[88, 100, 74, 42, 0.9], [176, 56, 48, 64, 1.7], [98, 50, 54, 40, 2.5]].map(b => `<g class="mk-find" style="--d:${b[4]}s"><rect x="${b[0]}" y="${b[1]}" width="${b[2]}" height="${b[3]}" rx="7" fill="none" stroke="#ff7a1a" stroke-width="2"/><circle cx="${b[0] + b[2]}" cy="${b[1]}" r="7" fill="#ff7a1a"/><path d="M${b[0] + b[2] - 3} ${b[1]}l2.2 2.4 4-4.6" fill="none" stroke="#170a00" stroke-width="1.8" stroke-linecap="round"/></g>`).join('')}
    <g class="mk-scan"><rect x="66" y="0" width="188" height="3" fill="url(#mkL)"/><rect x="74" y="-26" width="172" height="26" fill="url(#mkG)" opacity=".8"/></g>
    <path d="M70 56V42a16 16 0 0 1 16-16h14M220 26h14a16 16 0 0 1 16 16v14M250 144v14a16 16 0 0 1-16 16h-14M100 174H86a16 16 0 0 1-16-16v-14" fill="none" stroke="#ffb070" stroke-width="3" stroke-linecap="round"/>`),
  // a slouched spine lines up with the plumb line
  posture: () => {
    const an = (at, a, b) => `<animate attributeName="${at}" dur="4.2s" repeatCount="indefinite" calcMode="spline" keyTimes="0;.16;.5;.86;1" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1" values="${a};${a};${b};${b};${a}"/>`;
    const P = (a, b, attr) => `<path d="${a}" ${attr}>${an('d', a, b)}</path>`, dot = (a, b) => `<circle cx="${a[0]}" cy="${a[1]}" r="3.6" fill="#ff7a1a" stroke="#0b0908" stroke-width="1.4">${an('cx', a[0], b[0])}${an('cy', a[1], b[1])}</circle>`;
    const B = [[181, 40], [168, 66], [152, 112], [161, 146], [153, 181]], G = [[161, 32], [160, 60], [160, 110], [161, 146], [160, 181]], line = q => 'M' + q.map(x => x.join(' ')).join('L');
    return wrap(`<g stroke-linecap="round" stroke-linejoin="round">
      ${P('M152 114L161 146L152 182L169 185', 'M160 114L161 146L158 182L175 185', 'fill="none" stroke="#6d5c53" stroke-width="15"')}
      ${P('M170 62L176 50', 'M160 58L161 44', 'fill="none" stroke="#85736a" stroke-width="12"')}
      ${P('M156 58C142 68 140 84 144 96C139 104 139 114 143 124L165 124C169 112 168 102 172 92C180 82 183 70 176 58Z', 'M150 52C144 64 146 82 150 94C146 102 146 112 149 122L171 122C174 110 171 102 172 90C177 78 176 64 170 52Z', 'fill="#85736a"')}
      <g>${`<ellipse cx="182" cy="36" rx="13" ry="16" fill="#9c897e">${an('cx', 182, 162)}${an('cy', 36, 28)}</ellipse>`}${P('M193 32L198 40L192 42Z', 'M173 24L178 32L172 34Z', 'fill="#9c897e"')}</g>
      ${P('M168 68L166 94L177 116', 'M160 62L158 90L163 114', 'fill="none" stroke="#b09c90" stroke-width="9"')}</g>
      <path d="M160 6V190" stroke="#fff" stroke-width="1.4" stroke-dasharray="4 5" opacity=".75"/>
      ${P(line(B), line(G), 'fill="none" stroke="#ff7a1a" stroke-width="2.4" stroke-linejoin="round"')}${B.map((b, k) => dot(b, G[k])).join('')}
      <g class="mk-scan"><rect x="96" y="0" width="128" height="2.4" fill="url(#mkL)"/></g>`); },
};
export const coachScene = `<span class="mk-mini" aria-hidden="true"><i></i><i></i><i></i></span>`;
const TITLE = { session: 'Creating your session', week: 'Planning your week', photo: 'Reading your photo', posture: 'Checking your posture' };
const STEPS = {
  session: ['Picking exercises that fit you', 'Setting your reps and rest', 'Checking it is safe for you'], week: ['Spreading out hard and easy days', 'Writing each session', 'Placing your rest days'],
  photo: ['Looking around the photo', 'Naming what I can see'], posture: ['Finding your joints', 'Comparing you to a straight line', 'Choosing exercises'],
};
const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
let live = null;
export const makingNow = () => !!live;
/** Open the scene. `questions`: [{ id, text, options: [[value, label]] }]. Then await done() before showing the result. */
export function making(kind, { questions = [], min = 1900 } = {}) {
  if (live) live.close();
  const el = document.createElement('div'); el.className = 'mk'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', TITLE[kind]);
  el.innerHTML = `<div class="mk-in">${SCENE[kind]()}<h2>${TITLE[kind]}</h2><p class="mk-step" aria-live="polite">${STEPS[kind][0]}</p><div class="mk-line"><i></i></div><div class="mk-q"></div></div>`;
  document.body.append(el); document.documentElement.classList.add('mk-open'); requestAnimationFrame(() => el.classList.add('on'));
  const t0 = performance.now(), answers = {}, box = el.querySelector('.mk-q'), step = el.querySelector('.mk-step');
  let at = 0, ready = false, skip = false, go = null, idle = 0, fixed = false, n = 0;
  const tick = setInterval(() => { if (!fixed && !ready) step.textContent = STEPS[kind][++n % STEPS[kind].length]; }, 1500);
  const more = () => at < questions.length && !skip;
  const check = () => { clearTimeout(idle); if (!ready || !go) return; if (more()) { idle = setTimeout(() => { skip = true; check(); }, 12000); return; } const f = go; go = null; setTimeout(f, Math.max(0, (skip ? 700 : min) - (performance.now() - t0))); };
  const ask = () => {
    if (!more()) { box.innerHTML = questions.length && !skip ? '<p class="mk-ok">Got it. Using that now.</p>' : ''; return; }
    const q = questions[at];
    box.innerHTML = `<div class="mk-card"><small>Quick question ${at + 1} of ${questions.length}</small><b>${esc(q.text)}</b><div class="mk-opts">${q.options.map(([v, l]) => `<button type="button" class="chip-opt" data-mkv="${esc(v)}">${esc(l)}</button>`).join('')}</div><button type="button" class="mk-skip" data-mk-skip>Skip questions</button></div>`;
  };
  box.addEventListener('click', e => {
    const b = e.target.closest('[data-mkv]'); if (b) { answers[questions[at].id] = b.dataset.mkv; at++; ask(); check(); return; }
    if (e.target.closest('[data-mk-skip]')) { skip = true; ask(); check(); }
  });
  ask();
  const me = {
    answers,
    say(t) { fixed = true; step.textContent = t; },
    /** The work is finished: resolves with the answers once the questions are answered or skipped. */
    done() { ready = true; if (!fixed) step.textContent = more() ? 'Almost ready. Your answers shape it.' : 'Ready'; return new Promise(r => { go = () => r(answers); check(); }); },
    close() { clearInterval(tick); clearTimeout(idle); if (live !== me) return; live = null; document.documentElement.classList.remove('mk-open'); el.classList.remove('on'); setTimeout(() => el.remove(), 320); },
  };
  live = me; return me;
}
