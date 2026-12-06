'use strict';
/* ══════════════════════════════════════════════════════════════════
   Applications natives (Android + Windows) — voir docs/APPS-NATIVES.md.

   Les applications n'embarquent pas le code : elles ouvrent cette même
   application en ligne. Ce fichier ne sert que ce dont elles ont besoin :

   /.well-known/assetlinks.json  → prouve à Android que l'APK signé est bien
                                   celui du site (plein écran sans barre
                                   d'adresse + les liens WhatsApp ouvrent l'app)
   /demarrer                     → page d'ouverture de l'APK : personnel ou
                                   client, et proposition de mise à jour
   /app                          → page de téléchargement (lien envoyé aux clients)
   /app/android, /app/windows    → dernière version publiée sur GitHub Releases
   ══════════════════════════════════════════════════════════════════ */
const express = require('express');
const NATIVE = require('../native-apps.json');
const { readCookie, CLIENT_COOKIE } = require('../portal');

const router = express.Router();
const FILES = { android: 'LightPressing.apk', windows: 'LightPressing-Setup.exe' };

router.get('/.well-known/assetlinks.json', (_req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.json([{
    relation: ['delegate_permission/common.handle_all_urls'],
    target: { namespace: 'android_app', package_name: NATIVE.androidPackage, sha256_cert_fingerprints: NATIVE.androidSha256 },
  }]);
});

router.get('/app/:os(android|windows)', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.redirect(302, NATIVE.releasesBase + FILES[req.params.os]);
});

const STYLE = `
*{box-sizing:border-box}body{margin:0;font-family:"Plus Jakarta Sans",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:#eef1f7;color:#0b1020;line-height:1.5}
main{max-width:560px;margin:0 auto;padding:28px 18px 40px}
.logo{display:flex;align-items:center;gap:12px;margin-bottom:18px}.logo img{width:52px;height:52px;border-radius:14px}
h1{font-size:22px;margin:0}h2{font-size:17px;margin:0 0 6px}.sub{color:#4a5368;margin:0}
.card{background:#fff;border-radius:18px;padding:20px;margin:14px 0;box-shadow:0 8px 24px rgba(11,16,32,.06);border:2px solid transparent}
.card.mine{border-color:#2f5df4}
.btn{display:block;text-align:center;background:#2f5df4;color:#fff;text-decoration:none;font-weight:700;border-radius:12px;padding:14px;margin-top:12px;font-size:16px}
.btn.ghost{background:#eef1f7;color:#2f5df4}
ol{padding-left:20px;margin:10px 0 0;color:#4a5368}li{margin:4px 0}.small{font-size:13px;color:#6b7385}
.tag{display:inline-block;background:#e6ecff;color:#2f5df4;border-radius:999px;padding:2px 10px;font-size:12px;font-weight:700;margin-left:6px}
@media (prefers-color-scheme:dark){body{background:#0b1020;color:#eef1f7}.card{background:#151b2e}.sub,ol{color:#b7bfd3}.btn.ghost{background:#1e2640;color:#9db4ff}}`;

function page(title, body) {
  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#2f5df4">
<title>${title}</title><link rel="icon" href="/icons/icon-192.png"><style>${STYLE}</style></head>
<body><main><div class="logo"><img src="/icons/icon-192.png" alt=""><div><h1>Light Pressing</h1><p class="sub">${title}</p></div></div>
${body}</main></body></html>`;
}

/* Page de téléchargement : met en avant la bonne carte selon l'appareil. */
router.get('/app', (req, res) => {
  const ua = String(req.headers['user-agent'] || '');
  const os = /android/i.test(ua) ? 'android' : /iphone|ipad|ipod|macintosh.*mobile/i.test(ua) ? 'ios' : /windows/i.test(ua) ? 'windows' : '';
  const mine = (k) => (os === k ? ' mine' : '');
  const cards = {
    android: `<section class="card${mine('android')}"><h2>Android<span class="tag">téléphone et tablette</span></h2>
<p class="sub">Suivez vos commandes et recevez une notification quand votre linge est prêt. Le personnel s'y connecte aussi avec son compte.</p>
<a class="btn" href="/app/android">Télécharger l'application (APK)</a>
<ol><li>Ouvrez le fichier téléchargé.</li><li>Si Android le demande, autorisez l'installation « depuis cette source », puis revenez et touchez <b>Installer</b>.</li>
<li>Ensuite, le lien de suivi reçu sur WhatsApp ouvre directement l'application.</li></ol>
<p class="small">Version ${NATIVE.version}. Application officielle du pressing, hors Play Store : c'est pourquoi Android demande cette autorisation.</p></section>`,
    ios: `<section class="card${mine('ios')}"><h2>iPhone / iPad</h2>
<p class="sub">Pas d'application à télécharger : ouvrez le lien de suivi reçu sur WhatsApp, puis dans Safari touchez <b>Partager</b> → <b>Sur l'écran d'accueil</b>. L'icône Light Pressing apparaît comme une application.</p></section>`,
    windows: `<section class="card${mine('windows')}"><h2>Ordinateur Windows<span class="tag">caisse et gestion</span></h2>
<p class="sub">Application pour le personnel du pressing. Elle se met à jour toute seule.</p>
<a class="btn ghost" href="/app/windows">Télécharger pour Windows</a>
<p class="small">Au premier lancement, Windows peut afficher « Windows a protégé votre ordinateur » : cliquez sur <b>Informations complémentaires</b> puis <b>Exécuter quand même</b>.</p></section>`,
  };
  const order = [os, 'android', 'ios', 'windows'].filter((k, i, a) => k && a.indexOf(k) === i);
  res.setHeader('Cache-Control', 'no-cache');
  res.type('html').send(page("Installer l'application", order.map((k) => cards[k]).join('\n')));
});

/* Ouverture de l'APK (adresse de lancement : /demarrer?source=android&apk=<versionCode>). */
router.get('/demarrer', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const apk = parseInt(req.query.apk, 10);
  const staff = !!readCookie(req, 'pp_session');
  const client = !!readCookie(req, CLIENT_COOKIE);
  const next = staff ? '/' : client ? '/client/' : '';
  const outdated = Number.isFinite(apk) && apk < NATIVE.androidVersionCode;
  if (next && !outdated) return res.redirect(302, next);
  // Le cookie du personnel est SameSite=Strict : à l'ouverture depuis l'icône Android
  // (navigation venue d'une autre app), il peut manquer. Un 2e passage interne l'apporte.
  if (!next && !outdated && !req.query.again) {
    const again = '/demarrer?again=1' + (Number.isFinite(apk) ? '&apk=' + apk : '');
    return res.type('html').send(`<!DOCTYPE html><meta charset="utf-8"><script>location.replace(${JSON.stringify(again)})</script>` +
      `<noscript><meta http-equiv="refresh" content="0;url=${again}"></noscript>`);
  }

  const update = outdated ? `<section class="card mine"><h2>Nouvelle version disponible</h2>
<p class="sub">La version ${NATIVE.version} de l'application est prête. Installez-la par-dessus l'ancienne : vos données sont conservées.</p>
<a class="btn" href="/app/android">Mettre à jour</a>${next ? `<a class="btn ghost" href="${next}">Plus tard</a>` : ''}</section>` : '';
  const choose = next ? '' : `<section class="card"><h2>Je suis client</h2>
<p class="sub">Ouvrez le lien de suivi que le pressing vous a envoyé sur WhatsApp : il ouvre votre espace dans cette application. Il suffit de le faire une fois.</p>
<a class="btn" href="/client/">J'ai déjà ouvert mon lien</a></section>
<section class="card"><h2>Personnel du pressing</h2>
<p class="sub">Direction, gérants, caisse : connectez-vous avec votre identifiant.</p>
<a class="btn ghost" href="/">Se connecter</a></section>`;
  res.type('html').send(page('Bienvenue', update + choose));
});

module.exports = router;
