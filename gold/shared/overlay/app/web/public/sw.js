const CACHE = 'yanan-shell-v2';
const CORE = ['/', '/index.html', '/manifest.webmanifest', '/icon.svg'];

async function cacheShell() {
  const cache = await caches.open(CACHE);
  const assets = [];
  try {
    const res = await fetch('/index.html', { cache: 'reload' });
    if (res.ok) {
      const copy = res.clone();
      const text = await res.text();
      await cache.put('/index.html', copy);
      await cache.put('/', copy.clone());
      const matches = text.match(/(?:src|href)="(\/assets\/[^"]+)"/g) || [];
      for (const m of matches) {
        const url = m.slice(m.indexOf('"') + 1, m.lastIndexOf('"'));
        assets.push(url);
      }
    }
  } catch (err) { /* offline during install: core fallback below */ }
  for (const url of CORE.concat(assets)) {
    try { if (!(await cache.match(url))) await cache.add(url); } catch (err) { /* skip one asset */ }
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(cacheShell().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;
  event.respondWith((async () => {
    const cached = await caches.match(request);
    if (cached) return cached;
    try {
      const response = await fetch(request);
      if (response && response.ok) {
        const cache = await caches.open(CACHE);
        cache.put(request, response.clone());
      }
      return response;
    } catch (err) {
      const fallback = await caches.match('/index.html');
      if (fallback) return fallback;
      return new Response('离线且无缓存', { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' } });
    }
  })());
});
