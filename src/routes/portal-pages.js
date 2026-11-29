'use strict';
/* Pages de l'espace client, servies depuis la mémoire (comme src/shell.js :
   express.static ne marche pas de façon fiable sur Vercel).

   /client/                 → accueil (déjà connecté, ou lien manquant)
   /client/<jeton>          → lien personnel envoyé par WhatsApp
   /client/manifest.webmanifest?t=<jeton> → manifeste PWA ; avec le jeton,
       l'application installée s'ouvre sur le lien du client. Indispensable
       sur iPhone : l'app installée n'a pas les cookies de Safari, elle doit
       pouvoir redemander le numéro sur son propre lien.
   /client/sw.js            → service worker (portée /client/) : hors ligne
                              + notifications push. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { PORTAL_TOKEN_RE } = require('../portal');
// Jetons de design partagés (/css/tokens.css), servis et versionnés par src/shell.js.
const { APP_VERSION } = require('../shell');

function read(name) {
  for (const dir of [path.join(__dirname, '..', '..', 'public', 'client'), path.resolve('public', 'client')]) {
    try { return fs.readFileSync(path.join(dir, name), 'utf8'); } catch { /* essai suivant */ }
  }
  console.error('[portail] fichier introuvable :', name);
  return null;
}

const JS = read('app.js'), CSS = read('style.css'), SW = read('sw.js'), RAW_HTML = read('index.html');
const VERSION = crypto.createHash('sha256').update(String(JS)).update(String(CSS)).update(String(RAW_HTML)).update(String(SW)).update(APP_VERSION)
  .digest('hex').slice(0, 10);
const HTML = RAW_HTML && RAW_HTML.replace(/__V__/g, VERSION).replace(/__APPV__/g, APP_VERSION);

const router = express.Router();

// Sans routage strict, '/client' correspond aussi à '/client/' : on ne
// redirige que l'URL sans barre finale.
router.get('/client', (req, res, next) => (req.path === '/client' ? res.redirect(301, '/client/') : next()));

router.get('/client/app.js', (req, res) => {
  res.setHeader('Cache-Control', req.query.v === VERSION ? 'public, max-age=31536000, immutable' : 'no-cache');
  res.type('application/javascript').send(JS);
});
router.get('/client/style.css', (req, res) => {
  res.setHeader('Cache-Control', req.query.v === VERSION ? 'public, max-age=31536000, immutable' : 'no-cache');
  res.type('text/css').send(CSS);
});
router.get('/client/sw.js', (_req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.type('application/javascript').send(SW.replace(/__V__/g, VERSION).replace(/__APPV__/g, APP_VERSION));
});
router.get('/client/manifest.webmanifest', (req, res) => {
  const t = String(req.query.t || '');
  const start = PORTAL_TOKEN_RE.test(t) ? `/client/${t}` : '/client/';
  res.setHeader('Cache-Control', 'no-cache');
  res.type('application/manifest+json').send(JSON.stringify({
    id: '/client/', name: 'Light Pressing — Suivi de mes vêtements', short_name: 'Mon pressing',
    description: 'Suivez vos commandes au pressing, étape par étape.',
    start_url: start, scope: '/client/', display: 'standalone', orientation: 'portrait',
    background_color: '#eef1f7', theme_color: '#2f5df4', lang: 'fr',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }));
});

function sendPage(req, res) {
  if (!HTML) return res.status(500).send('Indisponible');
  const t = PORTAL_TOKEN_RE.test(req.params.token || '') ? req.params.token : '';
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Referrer-Policy', 'no-referrer'); // le jeton est dans l'URL
  res.type('html').send(HTML.replace('__MANIFEST__', '/client/manifest.webmanifest' + (t ? '?t=' + t : '')));
}
router.get('/client/', sendPage);
router.get('/client/:token', (req, res, next) => (PORTAL_TOKEN_RE.test(req.params.token) ? sendPage(req, res) : next()));

module.exports = { router, VERSION };
