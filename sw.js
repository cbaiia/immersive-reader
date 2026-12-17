// The app starts from the copy saved on the phone, never from the network, so it opens offline and
// when GitHub is down. Each version is saved as one complete set; a new version (a changed CACHE
// below) downloads in the background and takes over only when every file has arrived.
// RELEASING: bump CACHE every time any app file changes, and upload this file last.
const CACHE = 'immersive-v10';
const LIBS = 'immersive-libs'; // fonts, speech library, word list: kept across versions
const SHELL = ['./', 'index.html', 'styles.css', 'js/app.js', 'js/lib.js', 'js/demo.js', 'js/sync.js', 'js/align.js', 'js/asr.js', 'js/decode.js', 'js/sync-worker.js', 'manifest.webmanifest', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const got = await Promise.all(SHELL.map(async u => {
      const r = await fetch(u + '?v=' + CACHE, { cache: 'reload' });
      if (!r.ok) throw new Error(u + ' ' + r.status); // keep the old version, try again next time
      // read each file fully here: unread responses hold their connections and stall the others
      return [u, new Response(await r.blob(), { headers: { 'Content-Type': r.headers.get('Content-Type') || 'application/octet-stream' } })];
    }));
    const c = await caches.open(CACHE);
    await Promise.all(got.map(([u, r]) => c.put(u, r)));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', e => {
  // only this app's old versions: the speech model lives in its own cache and must survive updates
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => /^immersive-v/.test(k) && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request; if (req.method !== 'GET' || req.headers.get('range')) return;
  const url = new URL(req.url);
  const isLib = /fonts\.(googleapis|gstatic)\.com$|cdn\.jsdelivr\.net$/.test(url.hostname) || (url.hostname === 'huggingface.co' && url.pathname.endsWith('/vocab.json'));
  if (isLib) {
    e.respondWith((async () => {
      const c = await caches.open(LIBS); const hit = await c.match(req.url); if (hit) return hit;
      const r = await fetch(req); if (r.ok || r.type === 'opaque') e.waitUntil(c.put(req.url, r.clone()).catch(() => {}));
      return r;
    })());
    return;
  }
  if (url.origin !== location.origin || !url.href.startsWith(self.registration.scope)) return;
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    const hit = await c.match(req, { ignoreSearch: true }) || (req.mode === 'navigate' && await c.match('./'));
    if (hit) return hit;
    // missing (iOS may clear saved files when the phone is low on space): fetch it and save it again
    const r = await fetch(req); const name = url.href.slice(self.registration.scope.length).split(/[?#]/)[0] || './';
    if (r.ok && SHELL.includes(name)) e.waitUntil(c.put(name, r.clone()).catch(() => {}));
    return r;
  })());
});
