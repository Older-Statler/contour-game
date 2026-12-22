// Offline support: keeps a copy of every game file so it runs with no internet (e.g. in a scout hut).
// Online, each file is fetched fresh (so updates show straight away) and the copy is refreshed;
// offline, or if the network is slow, the saved copy is used.
// Bump VERSION on each release so old copies are cleared.
const VERSION = 'contour-v9';
const FILES = [
  './', 'index.html', 'manifest.webmanifest', 'css/style.css',
  'js/game.js', 'js/terrain.js', 'js/rounds.js', 'js/map.js', 'js/view3d.js', 'js/explain.js',
  'js/levels.js', 'js/teams.js', 'js/rng.js', 'js/worksheet.js', 'js/lesson-pics.js',
  'vendor/three.module.min.js', 'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const network = fetch(req).then((res) => {
      if (res.ok) cache.put(req, res.clone());
      return res;
    });
    // give the network 4 seconds, then fall back to the saved copy
    const timeout = new Promise((resolve) => setTimeout(resolve, 4000));
    try {
      const res = await Promise.race([network, timeout]);
      if (res) return res;
    } catch { /* offline */ }
    const saved = await cache.match(req, { ignoreSearch: true }) || (req.mode === 'navigate' ? await cache.match('index.html') : null);
    if (saved) return saved;
    return network; // nothing saved: wait for the network after all
  })());
});
