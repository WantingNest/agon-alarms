/* agon-voice: human-sounding coach voice for Agōn (Deepgram Aura-2 on Workers AI).
   GET /speak?voice=<speaker>&text=<line>  →  audio/mpeg
   Every phrase is stored in KV once, so repeated lines (counts, cues, catchphrases) cost nothing after the first time. */
const SPEAKERS = new Set(['amalthea','andromeda','apollo','arcas','aries','asteria','athena','atlas','aurora','callista','cora','cordelia','delia','draco','electra','harmonia','helena','hera','hermes','hyperion','iris','janus','juno','jupiter','luna','mars','minerva','neptune','odysseus','ophelia','orion','orpheus','pandora','phoebe','pluto','saturn','thalia','theia','vesta','zeus']);
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Max-Age': '86400' };
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...CORS, 'Content-Type': 'application/json' } });

async function synthToKV(env, voice, text) {
  const key = `v1:${voice}:${text.replace(/\s+/g, ' ').trim().toLowerCase()}`.slice(0, 500);
  if (await env.CLIPS.get(key, 'arrayBuffer')) return 'cached';
  const out = await env.AI.run('@cf/deepgram/aura-2-en', { text: text.replace(/\s+/g, ' ').trim(), speaker: voice, encoding: 'mp3' });
  const audio = await new Response(out).arrayBuffer();
  await env.CLIPS.put(key, audio);
  return audio.byteLength;
}

export default {
  /* Pre-records queued lines (KV key "jobs": [{voice, text}]) a few at a time, and reports to "status". */
  async scheduled(event, env, ctx) {
    const jobs = (await env.CLIPS.get('jobs', 'json')) || [];
    if (!jobs.length) return;
    const left = [], log = [];
    let n = 0;
    for (const j of jobs) {
      if (n >= 12) { left.push(j); continue; }
      try { const r = await synthToKV(env, j.voice, j.text); log.push([j.voice, j.text, r]); if (r !== 'cached') n++; }
      catch (e) { left.push(j); log.push([j.voice, j.text, 'ERR ' + String(e && e.message || e).slice(0, 160)]); break; }
    }
    await env.CLIPS.put('jobs', JSON.stringify(left));
    await env.CLIPS.put('status', JSON.stringify({ at: new Date().toISOString(), remaining: left.length, log }));
  },

  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });
    if (url.pathname === '/health') return json({ ok: true, model: 'aura-2-en' });
    if (url.pathname !== '/speak' || request.method !== 'GET') return json({ error: 'not found' }, 404);

    const voice = (url.searchParams.get('voice') || 'apollo').toLowerCase();
    const text = (url.searchParams.get('text') || '').replace(/\s+/g, ' ').trim();
    if (!SPEAKERS.has(voice)) return json({ error: 'unknown voice' }, 400);
    if (!text || text.length > 240) return json({ error: 'text must be 1-240 characters' }, 400);

    // same words + voice → same audio for everyone
    const key = `v1:${voice}:${text.toLowerCase()}`.slice(0, 500);
    const headers = { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'public, max-age=31536000, immutable' };
    const hit = env.CLIPS ? await env.CLIPS.get(key, 'arrayBuffer') : null;
    if (hit) return new Response(hit, { headers: { ...headers, ...CORS, 'X-Cache': 'HIT' } });

    let audio;
    try {
      const out = await env.AI.run('@cf/deepgram/aura-2-en', { text, speaker: voice, encoding: 'mp3' });
      audio = await new Response(out).arrayBuffer();
    } catch (e) {
      return json({ error: 'voice unavailable', detail: String(e && e.message || e).slice(0, 200) }, 503);
    }
    if (env.CLIPS) ctx.waitUntil(env.CLIPS.put(key, audio).catch(() => null));
    return new Response(audio, { headers: { ...headers, ...CORS, 'X-Cache': 'MISS' } });
  },
};
