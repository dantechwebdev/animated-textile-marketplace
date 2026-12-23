// Cache static shell only — never prices, inventory or payment data.
const CACHE = 'aso-shell-v1';
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(['/', '/styles.css', '/app.js']))));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (url.pathname.startsWith('/api/')) return; // always fresh commercial data
  e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request)));
});
