// Agōn leaderboard — Cloudflare Worker + D1 (binding: DB).
// POST /score  { key, name, xp, level, strength, fitness, streak, sessions }  → { id, ranks }
// GET  /board?by=xp|strength|fitness&id=<your id>                              → { top, me, total }
// "key" is a random secret kept on the phone; only its hash (the public id) is stored.
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' };
const json = (b, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const COLS = { xp: 'xp', strength: 'strength', fitness: 'fitness' };
const int = (v, lo, hi) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : null; };
async function idFor(key) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('agon:' + key));
  return [...new Uint8Array(d)].slice(0, 9).map(b => b.toString(16).padStart(2, '0')).join('');
}
async function rankOf(env, col, id) {
  const me = await env.DB.prepare(`SELECT ${col} AS v FROM players WHERE id = ?`).bind(id).first();
  if (!me || me.v == null) return null;
  const r = await env.DB.prepare(`SELECT COUNT(*) AS n FROM players WHERE ${col} > ?`).bind(me.v).first();
  return r.n + 1;
}
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
    try {
      if (url.pathname === '/score' && req.method === 'POST') {
        const b = await req.json();
        if (typeof b.key !== 'string' || b.key.length < 20 || b.key.length > 80) return json({ error: 'bad key' }, 400);
        const id = await idFor(b.key);
        const name = String(b.name || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 20) || 'Athlete';
        const row = [id, name, int(b.xp, 0, 1e7) ?? 0, int(b.level, 1, 999) ?? 1, int(b.strength, 1, 250), int(b.fitness, 1, 250), int(b.streak, 0, 3650) ?? 0, int(b.sessions, 0, 1e5) ?? 0, Date.now()];
        await env.DB.prepare(`INSERT INTO players (id,name,xp,level,strength,fitness,streak,sessions,updated) VALUES (?,?,?,?,?,?,?,?,?)
          ON CONFLICT(id) DO UPDATE SET name=excluded.name, xp=excluded.xp, level=excluded.level, strength=excluded.strength, fitness=excluded.fitness, streak=excluded.streak, sessions=excluded.sessions, updated=excluded.updated`).bind(...row).run();
        return json({ id });
      }
      if (url.pathname === '/score' && req.method === 'DELETE') {
        const key = url.searchParams.get('key') || '';
        if (key.length < 20) return json({ error: 'bad key' }, 400);
        await env.DB.prepare('DELETE FROM players WHERE id = ?').bind(await idFor(key)).run();
        return json({ ok: true });
      }
      if (url.pathname === '/board') {
        const col = COLS[url.searchParams.get('by')] || 'xp';
        const id = (url.searchParams.get('id') || '').slice(0, 32);
        const top = await env.DB.prepare(`SELECT id,name,xp,level,strength,fitness,streak FROM players WHERE ${col} IS NOT NULL ORDER BY ${col} DESC, updated ASC LIMIT 50`).all();
        const total = (await env.DB.prepare(`SELECT COUNT(*) AS n FROM players WHERE ${col} IS NOT NULL`).first()).n;
        let me = null;
        if (id) { const rank = await rankOf(env, col, id); if (rank) me = { rank }; }
        return json({ by: col, total, me, top: top.results });
      }
      return json({ ok: true, service: 'agon-board' });
    } catch (e) { return json({ error: String(e && e.message || e) }, 500); }
  },
};
