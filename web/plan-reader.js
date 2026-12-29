/* =====================================================================
   PLAN READER — turns a workout you wrote (or pasted) into sessions,
   exactly as written. Offline, instant, no AI: it reads exercise names,
   sets × reps or holds, kg, rest, effort ("2 reps in reserve" → RPE 8)
   and cues, and splits "Day A / Day B" plans into two sessions.
   ===================================================================== */

const DASH = /\s*[—–]\s*|\s+-\s+/;          // "Primer — Broad Jumps", "Day A - Deadlift"
const clean = s => s.replace(/\s+/g, ' ').replace(/^[\s•*·▪►\-–—]+/, '').trim();

/** "3 sets × 8 reps", "2 sets x 20–25 sec/hand", "5x5", "5 sets of 5" … */
export function readScheme(t) {
  const s = t.replace(/×/g, 'x').replace(/[–—]/g, '-');
  const m = s.match(/(\d+)\s*(?:sets?|rounds?)\s*(?:x|of)\s*(\d+)(?:\s*-\s*(\d+))?\s*(slow\s+)?(reps?|sec(?:onds?)?|s\b|min(?:utes?)?|m\b)?/i)
    || s.match(/\b(\d+)\s*x\s*(\d+)(?:\s*-\s*(\d+))?\s*(slow\s+)?(reps?|sec(?:onds?)?|s\b|min(?:utes?)?)?/i);
  if (!m) return null;
  const sets = +m[1], lo = +m[2], hi = m[3] ? +m[3] : lo, unit = (m[5] || '').toLowerCase();
  const timed = /^(s|sec|min|m$)/.test(unit) || /\bhold\b/i.test(s.slice(m.index, m.index + m[0].length + 8));
  const mult = /^min|^m$/.test(unit) ? 60 : 1;
  if (!sets || sets > 20 || !lo) return null;
  const side = (s.slice(m.index + m[0].length).match(/^\s*\/\s*(arm|hand|leg|side)/i) || [])[1];
  return { sets, value: Math.round((timed ? hi : lo) * mult), hi: Math.round(hi * mult), timed, side, at: m.index, end: m.index + m[0].length };
}

const readRest = t => {
  const m = t.replace(/[–—]/g, '-').match(/rest[:\s]*(\d+(?:\.\d+)?)\s*(?:-\s*\d+\s*)?(sec(?:onds?)?|s\b|min(?:utes?)?|m\b)?/i)
    || t.match(/(\d+)\s*(sec|s)\s*rest/i);
  if (!m) return null;
  return Math.round(+m[1] * (/^m/i.test(m[2] || '') ? 60 : 1));
};

function readRPE(t) {
  const s = t.replace(/[–—]/g, '-');
  const rir = s.match(/(\d)(?:\s*-\s*(\d))?\s*reps?\s*in\s*reserve/i);
  if (rir) return Math.max(5, Math.min(10, Math.floor(10 - (rir[2] ? (+rir[1] + +rir[2]) / 2 : +rir[1]))));
  const rpe = s.match(/\brpe\s*(\d{1,2})/i);
  if (rpe) return Math.min(10, +rpe[1]);
  if (/max\s*(speed|velocity|power)/i.test(s)) return 7;          // explosive: fast and crisp, not to failure
  if (/\bmax\b|all.?out|to failure/i.test(s)) return 9;
  if (/before shaking|easy|light/i.test(s)) return 7;
  return null;
}

const readKg = t => {
  const m = t.replace(/[–—]/g, '-').match(/(\+?\d+(?:\.\d+)?(?:\s*-\s*\d+(?:\.\d+)?)?)\s*kg(\s*(?:per hand|each|in one hand))?/i);
  if (m) return `${m[1].replace(/\s+/g, '')} kg${m[2] ? ' ' + m[2].trim() : ''}`;
  return /bodyweight|body weight/i.test(t) ? 'Bodyweight' : '';
};

/** Strip a role label ("Primer —", "Main Lift —") and pull out Day A / Day B variants. */
function readNames(head) {
  let h = clean(head);
  let day = null;
  const d = h.match(/^day\s*([ab12])\s*[—–:\-]\s*/i);
  if (d) { day = /[a1]/i.test(d[1]) ? 'A' : 'B'; h = h.slice(d[0].length); }
  // "Primer — Broad Jumps (Day A) or …": drop the short label before the dash
  const parts = h.split(DASH);
  if (parts.length > 1 && parts[0].split(' ').length <= 3 && !/\(/.test(parts[0]) && !/kg/i.test(parts[0])) h = parts.slice(1).join(' — ');
  // "X (Day A …) or Y (Day B …)"
  const ab = h.match(/^(.+?)\(\s*day\s*a\b([^)]*)\)\s*or\s*(.+?)\(\s*day\s*b\b([^)]*)\)/i);
  if (ab) return [{ day: 'A', name: ab[1], extra: ab[2] }, { day: 'B', name: ab[3], extra: ab[4] }];
  // "X (45–65 kg) or Y (+20 kg)": a choice of two, keep the first and offer the second in the cue
  const or = h.match(/^(.+?\))\s*or\s*(.+)$/i);
  if (or) return [{ day, name: or[1], alt: or[2] }];
  return [{ day, name: h }];
}

function tidyName(n) {
  let s = n.replace(/\([^)]*\)/g, ' ').replace(/[—–:]+\s*$/, '').replace(/\s+/g, ' ').trim();
  s = s.replace(/\s*\/\s*/g, ' / ').replace(/^(the|a)\s+/i, '');
  return s.length > 60 ? s.slice(0, 60).trim() : s;
}

/**
 * Read a written plan. Returns null unless it clearly lists at least two exercises.
 * @returns {{title:string, days:{A?:object[], B?:object[], all?:object[]}, tips:string[]}}
 */
export function readPlan(text) {
  const lines = String(text || '').split(/\r?\n|(?<=\.)\s+(?=•)/).map(l => l.trim()).filter(Boolean);
  const out = { title: '', A: [], B: [], shared: [], tips: [] };
  let last = [], inTips = false, firstLine = true;
  for (const raw of lines) {
    const line = clean(raw);
    if (!line) continue;
    if (firstLine) { firstLine = false; if (!readScheme(line) && line.length <= 48 && !/^\d+\./.test(line)) { out.title = line.replace(/[:.]+$/, ''); continue; } }
    if (/^(how to|to keep|keep scaling|progress(ion)?\b|scaling\b)/i.test(line)) { inTips = true; continue; }
    if (inTips) { const t = line.replace(/^\d+[.)]\s*/, ''); if (!/^once you/i.test(t) && t.length > 8) out.tips.push(t); continue; }
    const cue = line.match(/^(setup cue|cue|form|technique|tip)\s*:\s*(.+)$/i);
    if (cue) { last.forEach(ex => { ex.coaching_cue = [ex.coaching_cue, cue[2].trim()].filter(Boolean).join(' '); }); continue; }
    if (/^why\b/i.test(line)) continue;
    const sc = readScheme(line);
    if (!sc) continue;                                   // section headers, notes, chatter
    // name = before the colon that leads into the scheme, else before / after the numbers
    const colon = line.lastIndexOf(':', sc.at);
    let head = colon > 0 ? line.slice(0, colon) : line.slice(0, sc.at);
    if (!clean(head).replace(/[^a-z]/gi, '')) head = line.slice(sc.end).split(/[|,;(]/)[0];   // "5 sets of 5 goblet squats"
    const tail = line.slice(sc.end);
    const rest = readRest(tail) ?? readRest(line);
    const rpe = readRPE(tail);
    const effort = (tail.match(/effort\s*:\s*([^|]+)/i) || [])[1];
    const note = (tail.match(/^\s*(?:\/\w+)?\s*\(([^)]+)\)/) || [])[1];
    last = [];
    for (const v of readNames(head)) {
      const name = tidyName(v.name);
      if (!name || name.length < 3) continue;
      const kg = readKg(v.extra || '') || readKg(v.name) || '';
      const cueBits = [];
      if (sc.side) cueBits.push(`${sc.timed ? `${sc.value} s` : `${sc.value} reps`} each ${sc.side}.`);
      if (!sc.timed && sc.hi > sc.value) cueBits.push(`Aim for ${sc.value}–${sc.hi} reps.`);
      if (note && !/^or\b/i.test(note)) cueBits.push(note.charAt(0).toUpperCase() + note.slice(1) + '.');
      if (effort && !/reps? in reserve/i.test(effort)) cueBits.push(effort.trim().replace(/\.?$/, '.'));
      if (v.alt) cueBits.push(`Or: ${tidyName(v.alt)}${readKg(v.alt) ? ` (${readKg(v.alt)})` : ''}.`);
      const ex = {
        name, sets: sc.sets, work_type: sc.timed ? 'timed' : 'reps', work_value: sc.value,
        suggested_weight: kg || 'Bodyweight', difficulty_rpe: rpe ?? 8,
        coaching_cue: cueBits.join(' '), rest_sec: rest ?? 60,
      };
      (v.day === 'A' ? out.A : v.day === 'B' ? out.B : out.shared).push({ ex, order: out.A.length + out.B.length + out.shared.length });
      last.push(ex);
    }
  }
  const total = out.A.length + out.B.length + out.shared.length;
  if (total < 2) return null;
  const merge = side => [...out.shared, ...side].sort((a, b) => a.order - b.order).map(x => x.ex);
  const split = out.A.length && out.B.length;
  return {
    title: out.title,
    days: split ? { A: merge(out.A), B: merge(out.B) } : { all: merge([...out.A, ...out.B]) },
    tips: out.tips.slice(0, 5),
  };
}
