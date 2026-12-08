// Offline support. App files: network first (so updates show up at once), cache when offline.
// Fonts and the speech library from the CDN: cache first. (The speech model's weights are cached
// by the speech library itself.)
const CACHE = 'immersive-v5';
const SHELL = ['./', 'index.html', 'styles.css', 'js/app.js', 'js/lib.js', 'js/demo.js', 'js/sync.js', 'js/align.js', 'js/asr.js', 'js/decode.js', 'js/sync-worker.js', 'manifest.webmanifest', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const req = e.request; if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const isCdn = /fonts\.(googleapis|gstatic)\.com$|cdn\.jsdelivr\.net$/.test(url.hostname);
  if (url.origin !== location.origin && !isCdn) return;
  if (req.headers.get('range')) return; // let media range requests through untouched
  e.respondWith(caches.open(CACHE).then(async c => {
    if (isCdn) {
      const hit = await c.match(req);
      if (hit) return hit;
      const r = await fetch(req); if (r && (r.ok || r.type === 'opaque')) c.put(req, r.clone()); return r;
    }
    // 'no-cache' checks with the server every time, so the app's files never come from two versions
    try { const r = await fetch(new Request(url.href, { cache: 'no-cache', credentials: 'same-origin' })); if (r && r.ok) c.put(req, r.clone()); return r; }
    catch (err) { const hit = await c.match(req, { ignoreSearch: true }); if (hit) return hit; throw err; }
  }));
});
