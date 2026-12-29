/* =========================================================
   Agōn — sw.js (Service Worker)
   Makes the app launch in Airplane Mode.

   - App shell (HTML/CSS/JS/icons): precached on install,
     served from that saved set only. An update is all or nothing:
     every file must match its fingerprint (FILES, written by
     release.py) or the old version simply stays in place.
   - WebLLM library from esm.run / cdn.jsdelivr.net: cached
     the first time it loads, then served from cache.
   - Coach voice packs (voices/*): cached in the background after install.
   - AI model weights (huggingface.co) and WebGPU runtime
     (raw.githubusercontent.com) are NOT touched here: WebLLM
     stores them itself in Cache Storage ("webllm/…" caches).

   Don't edit VERSION or FILES by hand: run release.py.
   ========================================================= */

const VERSION = 'agon-v213';
const APP_CACHE = `${VERSION}-app`;
const CDN_CACHE = `${VERSION}-cdn`;
const VOICE_CACHE = 'agon-voices-app';   // kept between versions: these recordings are big and rarely change

/*FILES*/
const FILES = {
  './agon-master-wire.js': '33f3d087e87d2a9c',
  './ai-engine.js': '0fcfd3ac1d0d3cc2',
  './app.js': 'dbb4c11a559f56a9',
  './auth-config.js': '5e31ea111ec8c9fa',
  './auth.js': '7cd428df4e33ca48',
  './avatar-enhancer.js': '055ca419f1618035',
  './avatar-svg.js': '9c49fdf0bff74bb7',
  './avatar.js': '1d796c6e79134a8e',
  './ble-sensor.js': '915b174a9f15ef8f',
  './custom-select.js': 'fe7fc3082858694c',
  './exercise-db.js': '569d5d81a7589c62',
  './index.html': 'ef307d013d2dcaad',
  './levels.js': '06389a646aa6516a',
  './life-extension.js': '9be75d864fff3da9',
  './making.js': '218ec71cec4b3a09',
  './manifest.json': '00e984d8bfecdc6a',
  './moves.js': '92239e8044c335a1',
  './norms.js': 'bb66cfdc6e588971',
  './nutrition-engine.js': 'e095cc415a200a2e',
  './periodization-engine.js': '9a42b536b808363c',
  './plan-reader.js': '55cc1d5e5e08d83d',
  './posture.js': '1d22ad8dc50bf756',
  './request-reader.js': '8227fa088dd00916',
  './safety.js': 'b67b772b313d89bc',
  './simple-ux.js': '6fca33dbf25b1039',
  './style.css': '6de061aa636fc39d',
  './voice-and-ai-lock.js': 'd8bd08f812404c8f',
  './voice-coach.js': '6d3b2e5f7706917e',
  './art/athlete-f.webp': 'b829d137e3d74cde',
  './art/athlete-m.webp': '1142d2ddfe80d585',
  './art/coach.webp': '4d6c0a9822feeabf',
  './art/home.webp': '98542c995b5a91d0',
  './art/profile.webp': '2af8cd7dbc51d24f',
  './art/ranks.webp': 'd0400287a18f63a1',
  './art/routine.webp': '0a868303441f87da',
  './art/session.webp': '708ab22c50b39e60',
  './fonts/Geist.woff2': '67bf41ef6cef0fc7',
  './fonts/GeistMono.woff2': 'a3046bc79f889894',
  './icons/agon-icon-180.png': '7d15218587ee291e',
  './icons/apple-touch-icon.png': '7d15218587ee291e',
  './icons/icon-192.png': 'f7d0d5540a1d53c2',
  './icons/icon-512.png': 'cae52625edfbc4b9',
  './icons/icon-maskable-512.png': 'bcbdcc15100431c3',
  './models/athlete-female.glb': '3b6b0b8602fa0598',
  './models/athlete-male.glb': '4ae5efbb1569bdde',
  './vendor/BufferGeometryUtils.js': 'b9ea77ef3aacbf82',
  './vendor/DRACOLoader.js': '5250b9d5985899c4',
  './vendor/GLTFLoader.js': 'fc8d3a207d3120c9',
  './vendor/three.module.min.js': 'f7cee3c7533449a1',
  './vendor/draco/draco_decoder.js': '8625489da79a805f',
  './vendor/draco/draco_decoder.wasm': 'a680d927bed9cb86',
  './vendor/draco/draco_wasm_wrapper.js': '8bb2952d2ba7d67e',
};
/*END*/

const CDN_HOSTS = ['esm.run', 'esm.sh', 'cdn.jsdelivr.net'];

// Coach voice packs (human recordings): cached in the background after install so every
// character works in Airplane Mode, without slowing the first install down.
const VOICE_PACKS = ['coach', 'mentor', 'sergeant', 'hype', 'cheer', 'pro'];
const VOICE_FILES = VOICE_PACKS.flatMap(p => [`./voices/${p}.json`, `./voices/${p}.mp3`]);

const digest = async buf => [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].slice(0, 8).map(b => b.toString(16).padStart(2, '0')).join('');

/** The exact file this version was built with: reused from an older version when unchanged, otherwise downloaded and checked. */
async function exactFile(path, want, olds) {
  for (const c of olds) {
    const hit = await c.match(path);
    if (hit && await digest(await hit.clone().arrayBuffer()) === want) return hit;
  }
  for (const q of ['', `?v=${VERSION}`]) {                    // second try: a fresh address, in case a server on the way still has the old file
    const res = await fetch(new Request(path + q, { cache: 'reload' }));
    if (!res.ok) continue;
    if (await digest(await res.clone().arrayBuffer()) === want) return new Response(await res.arrayBuffer(), { headers: { 'Content-Type': res.headers.get('Content-Type') || '' } });
  }
  throw new Error(`${path} is not the ${VERSION} file yet`);  // cancels this install; the browser tries again later
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const olds = await Promise.all((await caches.keys()).filter(k => /^agon-v\d+-app$/.test(k)).map(k => caches.open(k)));
    const cache = await caches.open(APP_CACHE), todo = Object.entries(FILES);
    await Promise.all(Array.from({ length: 4 }, async () => {
      for (let f; (f = todo.shift());) await cache.put(f[0], await exactFile(f[0], f[1], olds));
    }));
    await cache.put('./', await cache.match('./index.html'));
    await self.skipWaiting();
  })().catch(async e => { await caches.delete(APP_CACHE); throw e; }));
  // not awaited: the app works while these download, and a failure here never blocks the install
  caches.open(VOICE_CACHE).then(cache => Promise.all(VOICE_FILES.map(u =>
    cache.match(u).then(hit => hit || fetch(u).then(r => (r.ok ? cache.put(u, r) : null))).catch(() => null))));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    // Remove old versions of OUR caches only (never WebLLM's model caches).
    const keys = await caches.keys();
    await Promise.all(
      keys.filter(k => (k.startsWith('agon-') || k.startsWith('ironcoach-')) && !k.startsWith(VERSION) && k !== VOICE_CACHE).map(k => caches.delete(k))
    );
    // Take control immediately so the WebLLM import on first visit is cached.
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.pathname.endsWith('.shortcut')) return; // a real download: never answer it with the app page or an old copy

  if (url.origin === self.location.origin) {
    event.respondWith(url.pathname.includes('/voices/') ? staleWhileRevalidate(event, VOICE_CACHE, true) : appFile(req));
  } else if (CDN_HOSTS.includes(url.hostname)) {
    event.respondWith(staleWhileRevalidate(event, CDN_CACHE, false));
  }
  // Anything else: let the browser (and WebLLM's own cache) handle it.
});

/** App files come only from this version's checked set, so old and new files can never mix. */
async function appFile(req) {
  const cache = await caches.open(APP_CACHE);
  const hit = await cache.match(req, { ignoreSearch: true }) || (req.mode === 'navigate' ? await cache.match('./index.html') : null);
  if (hit) return hit;
  try { return await fetch(req); } catch { return new Response('Offline and not saved yet.', { status: 503, statusText: 'Offline' }); }
}

/**
 * Serve from cache instantly if we have it, update the cache from the
 * network in the background, and fall back to the network on a miss.
 */
async function staleWhileRevalidate(event, cacheName, isAppShell) {
  const req = event.request;
  const cache = await caches.open(cacheName);

  let cached = await cache.match(req, { ignoreSearch: isAppShell });
  if (!cached && isAppShell && req.mode === 'navigate') {
    cached = await cache.match('./index.html');
  }

  const network = fetch(req)
    .then(res => {
      if (res && (res.ok || res.type === 'opaque')) cache.put(req, res.clone());
      return res;
    })
    .catch(() => undefined);

  if (cached) {
    event.waitUntil(network); // keep the SW alive while refreshing
    return cached;
  }
  const res = await network;
  return res || new Response('Offline and not cached yet.', { status: 503, statusText: 'Offline' });
}

/* Reminders while Agōn is closed: show the notification the reminder service sends, open Agōn on tap. */
self.addEventListener('push', event => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch { d = { title: event.data && event.data.text() }; }
  event.waitUntil(self.registration.showNotification(d.title || 'Agōn', {
    body: d.body || '', tag: d.tag || 'agon', renotify: true, requireInteraction: true,
    icon: './icon-192.png', badge: './icon-192.png', vibrate: [300, 150, 300], data: { url: './' },
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const open = list.find(c => 'focus' in c);
    return open ? open.focus() : self.clients.openWindow((event.notification.data && event.notification.data.url) || './');
  }));
});
