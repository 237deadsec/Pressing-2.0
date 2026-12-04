'use strict';
/* ══════════════════════════════════════════════════════════════════
   Coquille de l'application (index.html + app.js), servie depuis la mémoire.

   Pourquoi : sur Vercel tous les fichiers ont la même date (20/10/2018), donc
   l'ETag d'express.static (taille + date) ne change presque pas d'un déploiement
   à l'autre, et l'ancien service worker (pp-v1, cache-first) continuait à servir
   l'ancien app.js. Résultat : une correction déployée n'arrivait pas dans le
   navigateur du pressing.

   Ici :
   • APP_VERSION = empreinte du contenu de index.html + app.js + print.js + sw.js ;
   • index.html charge /app.js?v=APP_VERSION (et /print.js?v=…) : une nouvelle version = une nouvelle
     URL, qu'aucun cache (navigateur ou ancien service worker) ne connaît ;
   • index.html n'est jamais mis en cache (no-cache) ;
   • /api/version permet à une page restée ouverte de savoir qu'elle est périmée.
   ══════════════════════════════════════════════════════════════════ */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');

function readPublic(name) {
  for (const dir of [path.join(__dirname, '..', 'public'), path.resolve('public')]) {
    try { return fs.readFileSync(path.join(dir, name), 'utf8'); } catch { /* essai suivant */ }
  }
  console.error('[shell] fichier introuvable :', name);
  return null;
}

const RAW_INDEX = readPublic('index.html');
const SW_JS = readPublic('sw.js') || '';
// Scripts de l'application servis versionnés. print.js = rendu des bons et
// factures (impression Epson), séparé d'app.js pour limiter les conflits.
const SCRIPTS = ['offline.js', 'app.js', 'print.js', 'ironing.js'];
const JS = Object.fromEntries(SCRIPTS.map((n) => [n, readPublic(n)]));
// Feuilles de style servies et versionnées comme les scripts (même problème de cache).
const CSS = {};
for (const f of ['tokens.css', 'app.css']) CSS[f] = readPublic('css/' + f) || '';
let FONT = null;
for (const dir of [path.join(__dirname, '..', 'public'), path.resolve('public')]) {
  try { FONT = fs.readFileSync(path.join(dir, 'fonts', 'jakarta.woff2')); break; } catch { /* essai suivant */ }
}

const hash = crypto.createHash('sha256').update(RAW_INDEX || '');
for (const n of SCRIPTS) hash.update('\0').update(JS[n] || '');
for (const f of Object.keys(CSS)) hash.update('\0').update(CSS[f]);
const APP_VERSION = hash.update('\0').update(SW_JS).digest('hex').slice(0, 12);

let INDEX_HTML = RAW_INDEX;
for (const n of SCRIPTS) {
  const tag = `<script src="/${n}"></script>`;
  if (!INDEX_HTML) break;
  if (!INDEX_HTML.includes(tag)) { console.error(`[shell] balise ${n} introuvable dans index.html`); continue; }
  INDEX_HTML = INDEX_HTML.replace(tag,
    (n === SCRIPTS[0] ? `<script>window.APP_VERSION=${JSON.stringify(APP_VERSION)};</script>\n` : '') +
    `<script src="/${n}?v=${APP_VERSION}"></script>`);
}
if (INDEX_HTML) INDEX_HTML = INDEX_HTML.replace(/href="\/css\/(tokens|app)\.css"/g, (_m, f) => `href="/css/${f}.css?v=${APP_VERSION}"`);

function sendIndex(_req, res) {
  if (!INDEX_HTML) return res.status(500).send('Application unavailable');
  res.setHeader('Cache-Control', 'no-cache');
  res.type('html').send(INDEX_HTML);
}

// URL versionnée : contenu immuable, gardé aussi par le CDN de Vercel (servi
// depuis le point de présence le plus proche, sans réveiller la fonction à Paris).
// URL nue (anciennes pages) : toujours revalider.
function setAssetCache(req, res) {
  if (req.query.v === APP_VERSION) {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('CDN-Cache-Control', 'public, max-age=31536000, immutable');
  } else res.setHeader('Cache-Control', 'no-cache');
}

const router = express.Router();
router.get(['/', '/index.html'], sendIndex);
for (const n of SCRIPTS) {
  router.get('/' + n, (req, res) => {
    if (!JS[n]) return res.status(404).end();
    // URL versionnée : contenu immuable. URL nue (anciennes pages) : toujours revalider.
    setAssetCache(req, res);
    res.type('application/javascript').send(JS[n]);
  });
}
router.get('/css/:file', (req, res, next) => {
  const css = Object.prototype.hasOwnProperty.call(CSS, req.params.file) ? CSS[req.params.file] : undefined;
  if (css === undefined) return next();
  setAssetCache(req, res);
  res.type('text/css').send(css);
});
router.get('/fonts/jakarta.woff2', (_req, res) => {
  if (!FONT) return res.status(404).end();
  // Le fichier ne change jamais sous ce nom (en changer = changer de nom).
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.setHeader('CDN-Cache-Control', 'public, max-age=31536000, immutable');
  res.type('font/woff2').send(FONT);
});
router.get('/api/version', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ version: APP_VERSION });
});

module.exports = { router, sendIndex, APP_VERSION };
