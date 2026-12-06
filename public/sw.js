/* ═══════════════════════════════════════════════════════════════
   PressingPro — Service Worker (P3.4)
   Strategy:
     • STATIC_CACHE  → network-first (shell: HTML, JS, manifest) — le cache ne sert
                       qu'hors ligne, sinon une correction déployée n'arrivait jamais
     • RUNTIME_CACHE → stale-while-revalidate (fonts, images, misc assets)
     • API calls     → network-only  (no offline API caching)
     • Offline fallback → copie locale de l'application (cache « lp-shell », remplie
                          par public/offline.js), sinon /offline.html
   ═══════════════════════════════════════════════════════════════ */
'use strict';

const CACHE_VERSION = 'pp-v5';
// Copie de l'application pour démarrer sans Internet : gérée par la page (offline.js).
const SHELL_COPY = 'lp-shell';
const STATIC_CACHE  = `static-${CACHE_VERSION}`;
const RUNTIME_CACHE = `runtime-${CACHE_VERSION}`;

// App shell — cached on install
const SHELL_URLS = [
  '/',
  '/app.js',
  '/print.js',
  '/offline.js',
  '/manifest.json',
  '/offline.html'
];

/* ── INSTALL ── */
self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(STATIC_CACHE)
      .then(c => c.addAll(SHELL_URLS))
      .then(() => self.skipWaiting())
  );
});

/* ── ACTIVATE — purge old caches ── */
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys
          .filter(k => k !== STATIC_CACHE && k !== RUNTIME_CACHE && k !== SHELL_COPY)
          .map(k => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

/* ── FETCH ── */
self.addEventListener('fetch', e => {
  const { request } = e;
  const url = new URL(request.url);

  // Skip non-GET and cross-origin
  if (request.method !== 'GET') return;
  if (url.origin !== self.location.origin) return;

  // API calls → network only (no cache)
  if (url.pathname.startsWith('/api/')) return;

  // Navigation requests → network first, offline fallback
  if (request.mode === 'navigate') {
    // Sans réseau, la caisse s'ouvre quand même : on sert la copie locale de l'appli.
    const isApp = url.pathname === '/' || url.pathname === '/index.html';
    // /demarrer = ouverture de l'application Android. Hors ligne : la caisse si
    // ce téléphone l'a déjà ouverte, sinon l'espace client déjà visité.
    const isLaunch = url.pathname === '/demarrer';
    e.respondWith(
      fetch(request)
        .catch(() => (isApp || isLaunch ? caches.match('/', { ignoreSearch: true }) : Promise.resolve(null))
          .then(r => r || (isLaunch ? caches.match('/client/', { ignoreSearch: true }) : null))
          .then(r => r || caches.match('/offline.html')))
    );
    return;
  }

  // Shell assets → network first, cache only when offline.
  // (En cache-first, app.js restait figé sur l'ancienne version après un déploiement.)
  if (SHELL_URLS.includes(url.pathname)) {
    e.respondWith(
      fetch(request).then(resp => {
        if (resp.ok) {
          const clone = resp.clone();
          caches.open(STATIC_CACHE).then(c => c.put(request, clone));
        }
        return resp;
      }).catch(() => caches.match(request).then(r => r || caches.match(request, { ignoreSearch: true })))
    );
    return;
  }

  // Other assets → stale-while-revalidate
  e.respondWith(
    caches.match(request).then(cached => {
      const fetchPromise = fetch(request).then(resp => {
        if (resp.ok) {
          const clone = resp.clone();
          caches.open(RUNTIME_CACHE).then(c => c.put(request, clone));
        }
        return resp;
      }).catch(() => cached);

      return cached || fetchPromise;
    })
  );
});

/* ── MESSAGE — force update ── */
self.addEventListener('message', e => {
  if (e.data === 'SKIP_WAITING') self.skipWaiting();
});
