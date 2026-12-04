'use strict';
/* ══════════════════════════════════════════════════════════════════
   Espace client (/client/) : outils partagés.

   • phoneKey()        : 9 derniers chiffres du numéro. « 696 52 86 10 »,
                         « +237696528610 » et « 00237 696-52-86-10 » donnent
                         la même clé. C'est elle qui relie commandes, fiches
                         client et abonnements aux notifications.
   • ensurePortalToken(): jeton du lien personnel /client/<jeton>, créé au
                         premier passage du client, envoyé par WhatsApp.
   • jeton de session  : cookie pp_client signé (HMAC), distinct du jeton du
                         personnel (préfixe de signature différent). Il porte
                         une empreinte du lien : régénérer ou révoquer le lien
                         déconnecte aussitôt tous les appareils du client.
   • notifyStatus()    : Web Push à chaque changement de statut.
   ══════════════════════════════════════════════════════════════════ */
const crypto = require('crypto');
const webPush = require('web-push');
const { q, q1, qAll } = require('./db');
const { SESSION_SECRET, IS_PROD } = require('./config');

const CLIENT_COOKIE = 'pp_client';
const CLIENT_SESSION_DAYS = 90;

function phoneKey(phone) {
  const d = String(phone || '').replace(/\D/g, '');
  return d.length >= 8 ? d.slice(-9) : null;
}
// Même calcul côté SQL, pour comparer aux numéros saisis librement à la caisse.
const SQL_PHONE_KEY = (col) => `right(regexp_replace(${col}, '\\D', '', 'g'), 9)`;

const newPortalToken = () => crypto.randomBytes(18).toString('base64url'); // 24 caractères
const tokenPrint = (t) => crypto.createHash('sha256').update(String(t)).digest('base64url').slice(0, 16);
const PORTAL_TOKEN_RE = /^[\w-]{24}$/;
// Marque d'un lien révoqué (« ! » n'existe pas en base64url : aucun jeton ne peut y correspondre).
const REVOKED = '!revoked';

// Renvoie { token, created } ; token null si la fiche n'a pas de numéro
// exploitable (sans numéro, pas d'espace client).
async function ensurePortalToken(clientId, db = { query: q }) {
  if (!clientId) return { token: null, created: false };
  const c = (await db.query('SELECT phone, portal_token FROM clients WHERE id=$1', [clientId])).rows[0];
  if (!c || !phoneKey(c.phone)) return { token: null, created: false };
  // Lien révoqué par le gérant : il ne revient pas tout seul (seul
  // « Régénérer » en crée un nouveau).
  if (c.portal_token && c.portal_token.startsWith(REVOKED)) return { token: null, created: false, revoked: true };
  if (c.portal_token) return { token: c.portal_token, created: false };
  const t = newPortalToken();
  const r = (await db.query(
    'UPDATE clients SET portal_token = $1 WHERE id=$2 AND portal_token IS NULL RETURNING portal_token', [t, clientId])).rows[0];
  if (r) return { token: r.portal_token, created: true };
  const again = (await db.query('SELECT portal_token FROM clients WHERE id=$1', [clientId])).rows[0];
  return { token: again && again.portal_token, created: false };
}

// URL publique de l'application, vue depuis la requête du personnel.
function baseUrl(req) {
  const proto = process.env.VERCEL ? 'https' : req.protocol;
  return `${proto}://${req.get('host')}`;
}
const portalUrl = (req, token) => (token ? `${baseUrl(req)}/client/${token}` : null);

// ── Jeton de session client ─────────────────────────────────────
const signClient = (p) => crypto.createHmac('sha256', SESSION_SECRET).update('client.' + p).digest('base64url');

function makeClientToken(clientId, portalToken) {
  const p = Buffer.from(JSON.stringify({ c: clientId, v: tokenPrint(portalToken), exp: Date.now() + CLIENT_SESSION_DAYS * 864e5 })).toString('base64url');
  return p + '.' + signClient(p);
}

function readClientToken(t) {
  if (!t) return null;
  const [p, s] = String(t).split('.');
  if (!p || !s) return null;
  const a = Buffer.from(signClient(p)), b = Buffer.from(s);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const d = JSON.parse(Buffer.from(p, 'base64url').toString());
    return d.exp > Date.now() && Number.isInteger(d.c) && typeof d.v === 'string' ? d : null;
  } catch { return null; }
}

function readCookie(req, name) {
  for (const x of (req.headers.cookie || '').split(';')) {
    const i = x.indexOf('=');
    if (i > 0 && x.slice(0, i).trim() === name) return x.slice(i + 1).trim();
  }
  return null;
}

function setClientCookie(res, value, maxAgeSec) {
  const parts = [`${CLIENT_COOKIE}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSec}`];
  if (IS_PROD) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

// ── Web Push ────────────────────────────────────────────────────
// Actif seulement si les clés VAPID sont définies (variables d'environnement
// VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY). Sans elles, l'espace client marche,
// simplement sans notifications push (il se rafraîchit tout seul quand il
// est ouvert).
const VAPID_PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY || '';
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY || '';
const pushEnabled = () => !!(VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY);

function vapidSubject() {
  if (process.env.VAPID_SUBJECT) return process.env.VAPID_SUBJECT;
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return host ? `https://${host}` : 'mailto:contact@pressing.invalid';
}

const STATUS_TEXT = {
  depose: ['Dépôt enregistré', 'Nous avons bien reçu vos vêtements.'],
  traitement: ['En traitement', 'Vos vêtements sont en cours de nettoyage.'],
  pret: ['Prêt à retirer', 'Votre commande vous attend au pressing.'],
  livre: ['Commande retirée', 'Merci et à bientôt !'],
  annule: ['Commande annulée', 'Contactez le pressing pour plus d’informations.'],
};

// Envoie une notification à tous les appareils abonnés pour ce numéro.
// Les requêtes partent avec fetch (et non https.request de web-push) pour
// garder un délai maximal court : sur Vercel, la fonction s'arrête avec la
// réponse, on attend donc les envois, mais jamais plus de PUSH_TIMEOUT_MS.
const PUSH_TIMEOUT_MS = 4000;

async function sendToPhone(phone, payloadObj) {
  if (!pushEnabled()) return { sent: 0, skipped: 'disabled' };
  const key = phoneKey(phone);
  if (!key) return { sent: 0, skipped: 'no-phone' };
  const subs = await qAll('SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE phone_key=$1', [key]);
  if (!subs.length) return { sent: 0 };
  const payload = JSON.stringify(payloadObj);
  let sent = 0;
  await Promise.allSettled(subs.map(async (s) => {
    try {
      const d = webPush.generateRequestDetails(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload,
        { TTL: 4 * 3600, vapidDetails: { subject: vapidSubject(), publicKey: VAPID_PUBLIC_KEY, privateKey: VAPID_PRIVATE_KEY }, headers: { Urgency: 'high' } });
      const r = await fetch(d.endpoint, { method: d.method, headers: d.headers, body: d.body, signal: AbortSignal.timeout(PUSH_TIMEOUT_MS) });
      if (r.status === 404 || r.status === 410) {
        // Abonnement expiré ou révoqué par le navigateur : on l'oublie.
        await q('DELETE FROM push_subscriptions WHERE id=$1', [s.id]);
      } else if (r.ok) {
        sent++;
        await q('UPDATE push_subscriptions SET last_ok_at=now() WHERE id=$1', [s.id]);
      } else {
        console.error('[push]', r.status, (await r.text().catch(() => '')).slice(0, 200));
      }
    } catch (e) { console.error('[push] envoi impossible :', e.message); }
  }));
  return { sent };
}

// Numéro à prévenir : celui de la commande, sinon celui de la fiche client.
async function orderPhone(order) {
  if (phoneKey(order.phone) || !order.client_id) return order.phone;
  const c = await q1('SELECT phone FROM clients WHERE id=$1', [order.client_id]);
  return c && c.phone;
}

// Repassage seul : l'étape du traitement remplace « nettoyage ».
const IRONING_TEXT = {
  detachage: ['Détachage en cours', 'Nous enlevons les taches avant le repassage.'],
  repassage: ['Repassage en cours', 'Vos vêtements sont en cours de repassage.'],
};

// Historique affiché au client : pour le repassage, le passage en traitement
// est le début du détachage (vêtements tachés) ou du repassage.
const historyStatus = (order, status) => (order.service === 'repassage' && status === 'traitement'
  ? (order.stained ? 'detachage' : 'repassage') : status);

async function notifyStatus(order, status) {
  const [title, body] = (status === 'traitement' && order.service === 'repassage' && IRONING_TEXT[order.stage])
    || STATUS_TEXT[status] || ['Mise à jour', ''];
  return sendToPhone(await orderPhone(order), {
    title: `${title} · ${order.code}`, body, status, code: order.code,
    url: '/client/#' + encodeURIComponent(order.code),
  });
}

// Ne doit jamais faire échouer la requête du personnel.
async function notifyStatusSafe(order, status) {
  try { return await notifyStatus(order, status); }
  catch (e) { console.error('[push]', e.message); return { sent: 0, error: true }; }
}

module.exports = {
  CLIENT_COOKIE, CLIENT_SESSION_DAYS, phoneKey, SQL_PHONE_KEY, ensurePortalToken, newPortalToken,
  tokenPrint, PORTAL_TOKEN_RE, REVOKED, portalUrl,
  makeClientToken, readClientToken, readCookie, setClientCookie,
  VAPID_PUBLIC_KEY, pushEnabled, notifyStatus: notifyStatusSafe, STATUS_TEXT, baseUrl, historyStatus,
  notifyCustom: async (phone, payload) => {
    try { return await sendToPhone(phone, payload); }
    catch (e) { console.error('[push]', e.message); return { sent: 0, error: true }; }
  },
};
