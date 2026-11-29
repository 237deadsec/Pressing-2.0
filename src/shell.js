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
const SCRIPTS = ['app.js', 'print.js'];
const JS = Object.fromEntries(SCRIPTS.map((n) => [n, readPublic(n)]));

const hash = crypto.createHash('sha256').update(RAW_INDEX || '');
for (const n of SCRIPTS) hash.update('\0').update(JS[n] || '');
const APP_VERSION = hash.update('\0').update(SW_JS).digest('hex').slice(0, 12);

let INDEX_HTML = RAW_INDEX;
for (const n of SCRIPTS) {
  const tag = `<script src="/${n}"></script>`;
  if (!INDEX_HTML) break;
  if (!INDEX_HTML.includes(tag)) { console.error(`[shell] balise ${n} introuvable dans index.html`); continue; }
  INDEX_HTML = INDEX_HTML.replace(tag,
    (n === 'app.js' ? `<script>window.APP_VERSION=${JSON.stringify(APP_VERSION)};</script>\n` : '') +
    `<script src="/${n}?v=${APP_VERSION}"></script>`);
}

function sendIndex(_req, res) {
  if (!INDEX_HTML) return res.status(500).send('Application unavailable');
  res.setHeader('Cache-Control', 'no-cache');
  res.type('html').send(INDEX_HTML);
}

const router = express.Router();
router.get(['/', '/index.html'], sendIndex);
for (const n of SCRIPTS) {
  router.get('/' + n, (req, res) => {
    if (!JS[n]) return res.status(404).end();
    // URL versionnée : contenu immuable. URL nue (anciennes pages) : toujours revalider.
    res.setHeader('Cache-Control', req.query.v === APP_VERSION ? 'public, max-age=31536000, immutable' : 'no-cache');
    res.type('application/javascript').send(JS[n]);
  });
}
router.get('/api/version', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ version: APP_VERSION });
});

module.exports = { router, sendIndex, APP_VERSION };
