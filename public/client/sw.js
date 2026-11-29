/* Service worker de l'espace client (portée /client/).
   • Coquille en réseau d'abord, cache seulement hors ligne (une mise à jour
     déployée arrive toujours).
   • API jamais en cache.
   • Notifications push : une par changement de statut. */
'use strict';
const CACHE = 'pt-__V__';
const SHELL = ['/client/', '/client/app.js?v=__V__', '/client/style.css?v=__V__', '/css/tokens.css?v=__APPV__', '/fonts/jakarta.woff2', '/icons/icon-192.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('pt-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  if (req.mode === 'navigate') {
    // Toutes les pages /client/... partagent la même coquille.
    e.respondWith(fetch(req).catch(() => caches.match('/client/')));
    return;
  }
  e.respondWith(fetch(req).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
    return r;
  }).catch(() => caches.match(req)));
});

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: 'Mon pressing', body: e.data && e.data.text() }; }
  e.waitUntil((async () => {
    await self.registration.showNotification(d.title || 'Mon pressing', {
      body: d.body || '', tag: d.code || 'pt', renotify: true,
      icon: '/icons/icon-192.png', badge: '/icons/icon-192.png',
      data: { url: d.url || '/client/' },
    });
    // Page ouverte : elle se met à jour tout de suite.
    for (const c of await self.clients.matchAll({ type: 'window' })) c.postMessage('pt-refresh');
  })());
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const target = new URL((e.notification.data && e.notification.data.url) || '/client/', self.location.origin);
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const w = wins.find((c) => new URL(c.url).pathname.startsWith('/client/'));
    if (w) { await w.focus(); w.postMessage('pt-refresh'); return; }
    // /client/ redirige vers le lien enregistré sur l'appareil.
    await self.clients.openWindow(target.pathname + target.hash);
  })());
});
