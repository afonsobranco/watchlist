/* Watchlist service worker. Scoped to its own folder (registered as ./sw.js).
   - App shell: network first with a short timeout, falling back to the cache (works offline, picks up new versions).
   - TMDB API answers: network first, cached copy when offline or slow, so titles you've opened still open offline.
   - Posters and provider logos (image.tmdb.org): cache first; fetched in CORS mode so they can be stored without
     opaque-response padding. Both runtime caches are trimmed to a fixed number of entries.
   Library data lives in localStorage, not here. Bump VERSION when the shell changes. */
const VERSION = 'v1';
const CACHE = 'watchlist-' + VERSION;
const API_CACHE = 'watchlist-tmdb';
const IMG_CACHE = 'watchlist-img';
const API_MAX = 400, IMG_MAX = 600;
const SHELL = ['./', './index.html', './app.js', './core.js', './tmdb.js', './manifest.webmanifest',
  './icons/favicon.svg', './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png', './icons/apple-touch-icon.png'];
// The shared Drive sync module on the hub. Best effort: if it can't be fetched, the app still installs and works without sync.
const SYNC = ['/sync/v1/tuna-sync.js', '/sync/v1/config.js'];

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(SHELL);
    await Promise.all(SYNC.map(u => cache.add(u).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('watchlist-v') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

function fromNetwork(req, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    fetch(req).then(res => { clearTimeout(timer); resolve(res); }, err => { clearTimeout(timer); reject(err); });
  });
}
async function trim(name, max) {
  const c = await caches.open(name); const keys = await c.keys();
  for (let i = 0; i < keys.length - max; i++) await c.delete(keys[i]);
}
let trimTimer = null;
const scheduleTrim = () => { clearTimeout(trimTimer); trimTimer = setTimeout(() => { trim(API_CACHE, API_MAX); trim(IMG_CACHE, IMG_MAX); }, 5000); };

async function tmdbApi(req) {
  const cache = await caches.open(API_CACHE);
  try {
    const res = await fromNetwork(req, 6000);
    if (res.ok) { cache.put(req.url, res.clone()); scheduleTrim(); }
    return res;
  } catch (err) {
    const hit = await cache.match(req.url);
    if (hit) return hit;
    throw err;
  }
}
async function tmdbImage(req) {
  const cache = await caches.open(IMG_CACHE);
  const hit = await cache.match(req.url);
  if (hit) return hit;
  try {
    const res = await fetch(req.url, { mode: 'cors', credentials: 'omit' });
    if (res.ok) { cache.put(req.url, res.clone()); scheduleTrim(); }
    return res;
  } catch (e) {
    return fetch(req); // no CORS for some reason: show it, uncached
  }
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // TMDB (and, on localhost, the dev server's mock at /__tmdb/).
  if (url.hostname === 'api.themoviedb.org' || (url.origin === location.origin && url.pathname.startsWith('/__tmdb/3/'))) { e.respondWith(tmdbApi(req)); return; }
  if (url.hostname === 'image.tmdb.org' || (url.origin === location.origin && url.pathname.startsWith('/__tmdb/img/'))) { e.respondWith(tmdbImage(req)); return; }
  if (url.origin !== location.origin) return;
  const inScope = url.pathname.startsWith(new URL(self.registration.scope).pathname);
  const isSync = url.pathname.startsWith('/sync/v1/') && !url.pathname.endsWith('.html'); // network first too, so config changes arrive
  if (!inScope && !isSync) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await fromNetwork(req, 3500);
      if (res.ok && !url.search) cache.put(req, res.clone());
      return res;
    } catch (err) {
      const hit = await cache.match(req, { ignoreSearch: true });
      if (hit) return hit;
      if (req.mode === 'navigate') return (await cache.match('./index.html')) || (await cache.match('./'));
      return Response.error();
    }
  })());
});
