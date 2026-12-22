/* =========================================================
   Agōn — sw.js (Service Worker)
   Makes the app launch in Airplane Mode.

   - App shell (HTML/CSS/JS/icons): precached on install,
     served cache-first and refreshed in the background.
   - WebLLM library from esm.run / cdn.jsdelivr.net: cached
     the first time it loads, then served from cache.
   - Coach voice packs (voices/*): cached in the background after install.
   - AI model weights (huggingface.co) and WebGPU runtime
     (raw.githubusercontent.com) are NOT touched here: WebLLM
     stores them itself in Cache Storage ("webllm/…" caches).

   Bump VERSION whenever you change any app file.
   ========================================================= */

const VERSION = 'agon-v198';
const APP_CACHE = `${VERSION}-app`;
const CDN_CACHE = `${VERSION}-cdn`;

const APP_SHELL = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './norms.js',
  './auth.js',
  './auth-config.js',
  './voice-coach.js',
  './life-extension.js',
  './simple-ux.js',
  './periodization-engine.js',
  './avatar-enhancer.js',
  './nutrition-engine.js',
  './agon-master-wire.js',
  './voice-and-ai-lock.js',
  './ble-sensor.js',
  './custom-select.js',
  './plan-reader.js',
  './fonts/Geist.woff2',
  './fonts/GeistMono.woff2',
  './avatar.js',
  './art/home.webp',
  './art/routine.webp',
  './art/coach.webp',
  './art/session.webp',
  './art/ranks.webp',
  './art/profile.webp',
  './avatar-svg.js',
  './vendor/three.module.min.js',
  './vendor/GLTFLoader.js',
  './models/athlete-male.glb',
  './models/athlete-female.glb',
  './vendor/DRACOLoader.js',
  './vendor/BufferGeometryUtils.js',
  './vendor/draco/draco_wasm_wrapper.js',
  './vendor/draco/draco_decoder.wasm',
  './vendor/draco/draco_decoder.js',
  './ai-engine.js',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
];

const CDN_HOSTS = ['esm.run', 'esm.sh', 'cdn.jsdelivr.net'];

// Coach voice packs (human recordings): cached in the background after install so every
// character works in Airplane Mode, without slowing the first install down.
const VOICE_PACKS = ['coach', 'mentor', 'sergeant', 'hype', 'cheer', 'pro'];
const VOICE_FILES = VOICE_PACKS.flatMap(p => [`./voices/${p}.json`, `./voices/${p}.mp3`]);

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(APP_CACHE)
      .then(cache => cache.addAll(APP_SHELL).then(() =>
        // optional custom model: cached when present, silently skipped when not
        fetch('./athlete.glb').then(r => (r.ok && !/text\/html/.test(r.headers.get('content-type') || '') ? cache.put('./athlete.glb', r) : null)).catch(() => null)))
      .then(() => self.skipWaiting())
  );
  // not awaited: the app works while these download, and a failure here never blocks the install
  caches.open(APP_CACHE).then(cache => Promise.all(VOICE_FILES.map(u =>
    cache.match(u).then(hit => hit || fetch(u).then(r => (r.ok ? cache.put(u, r) : null))).catch(() => null))));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    // Remove old versions of OUR caches only (never WebLLM's model caches).
    const keys = await caches.keys();
    await Promise.all(
      keys.filter(k => (k.startsWith('agon-') || k.startsWith('ironcoach-')) && !k.startsWith(VERSION)).map(k => caches.delete(k))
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
    event.respondWith(staleWhileRevalidate(event, APP_CACHE, true));
  } else if (CDN_HOSTS.includes(url.hostname)) {
    event.respondWith(staleWhileRevalidate(event, CDN_CACHE, false));
  }
  // Anything else: let the browser (and WebLLM's own cache) handle it.
});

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
