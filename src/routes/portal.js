'use strict';
/* API de l'espace client : /api/portal/*
   Lecture seule pour le client : ses commandes, leur avancement, et
   l'abonnement aux notifications. Aucune donnée du personnel n'en sort
   (pas de created_by, pas de paiements détaillés, pas d'autres clients). */
const { Router } = require('../router');
const { q, q1, qAll } = require('../db');
const { fail } = require('../config');
const { publicSettings } = require('../helpers');
const { clientIp } = require('../middleware');
const { isBlocked, recordFailure, clearFailures } = require('../loginAttempts');
const P = require('../portal');

const router = Router();

// Anti-bruteforce : par IP et par lien ('u:lien:<id client>').
const limiterKey = (clientId) => 'lien:' + clientId;

/* POST /api/portal/login { token, phone }
   Le lien personnel est le secret ; le numéro confirme que c'est bien le
   client (un lien transféré ou vu par-dessus l'épaule ne suffit pas). */
router.post('/login', async (req, res) => {
  const token = String(req.body?.token || '');
  const key = P.phoneKey(req.body?.phone);
  // IP préfixée : des essais sur l'espace client ne bloquent jamais la
  // connexion du personnel depuis la même adresse (wifi du pressing).
  const ip = 'portail:' + clientIp(req);
  const c = P.PORTAL_TOKEN_RE.test(token)
    ? await q1('SELECT id, name, phone, portal_token FROM clients WHERE portal_token=$1', [token]) : null;
  if (await isBlocked(ip, c ? limiterKey(c.id) : null))
    return fail(res, 'Trop d’essais. Réessayez dans 5 minutes.', 429);
  if (!c) {
    await recordFailure(ip, null);
    return fail(res, 'Ce lien n’est plus valable. Demandez un nouveau lien au pressing.', 404);
  }
  if (!key || key !== P.phoneKey(c.phone)) {
    await recordFailure(ip, limiterKey(c.id));
    return fail(res, 'Ce numéro ne correspond pas à ce lien', 401);
  }
  await clearFailures(ip, limiterKey(c.id));
  P.setClientCookie(res, P.makeClientToken(c.id, c.portal_token), P.CLIENT_SESSION_DAYS * 86400);
  res.json({ ok: true, name: c.name });
});

/* GET /api/portal/link/:token — avant connexion : le lien est-il valable ?
   Ne renvoie que le prénom affiché à l'accueil et le numéro masqué. */
router.get('/link/:token', async (req, res) => {
  const token = String(req.params.token);
  const c = P.PORTAL_TOKEN_RE.test(token) ? await q1('SELECT name, phone FROM clients WHERE portal_token=$1', [token]) : null;
  if (!c) return fail(res, 'Ce lien n’est plus valable. Demandez un nouveau lien au pressing.', 404);
  const s = await publicSettings();
  res.setHeader('Cache-Control', 'no-store');
  res.json({ first_name: String(c.name).trim().split(/\s+/)[0], phone_hint: '••• ' + String(P.phoneKey(c.phone)).slice(-2), shop: s.shop_name });
});

router.post('/logout', async (req, res) => {
  const d = P.readClientToken(P.readCookie(req, P.CLIENT_COOKIE));
  const endpoint = String(req.body?.endpoint || '');
  // Se déconnecter sur un téléphone = ne plus y recevoir de notifications.
  if (d && endpoint) await q('DELETE FROM push_subscriptions WHERE endpoint=$1', [endpoint]);
  P.setClientCookie(res, '', 0);
  res.json({ ok: true });
});

// Session client obligatoire pour la suite. Le lien doit être toujours le
// même qu'à la connexion : un lien régénéré ou révoqué coupe la session.
router.use(async (req, res, next) => {
  const d = P.readClientToken(P.readCookie(req, P.CLIENT_COOKIE));
  if (!d) return fail(res, 'Non connecté', 401);
  const c = await q1('SELECT id, name, phone, portal_token FROM clients WHERE id=$1', [d.c]);
  const key = c && P.phoneKey(c.phone);
  if (!c || !c.portal_token || P.tokenPrint(c.portal_token) !== d.v || !key) {
    P.setClientCookie(res, '', 0);
    return fail(res, 'Non connecté', 401);
  }
  req.portalClient = c;
  req.phoneKey = key;
  next();
});

const STEP_OF = { depose: 0, traitement: 1, pret: 2, livre: 3 };

/* GET /api/portal/me — profil + commandes (50 dernières).
   Commandes de ce numéro (toutes fiches confondues) et de cette fiche (même
   saisies sans numéro ou avec un numéro changé depuis). */
router.get('/me', async (req, res) => {
  const key = req.phoneKey;
  const orders = await qAll(
    `SELECT id, code, type, client_name, items, weight, price_kg, kilo_items, subtotal, discount, total,
            status, promise_date, created_at, delivered_at, invoice_no, service, stained, stage
       FROM orders WHERE ${P.SQL_PHONE_KEY('phone')}=$1 OR client_id=$2 ORDER BY id DESC LIMIT 50`, [key, req.portalClient.id]);
  const ids = orders.map((o) => o.id);
  const [paid, hist] = ids.length ? await Promise.all([
    qAll('SELECT order_id, COALESCE(SUM(amount),0)::int t FROM payments WHERE order_id = ANY($1) GROUP BY order_id', [ids]),
    qAll('SELECT order_id, new_status, changed_at FROM status_history WHERE order_id = ANY($1) ORDER BY id', [ids]),
  ]) : [[], []];
  const paidOf = new Map(paid.map((p) => [p.order_id, p.t]));
  const histOf = new Map();
  const byId = new Map(orders.map((o) => [o.id, o]));
  for (const h of hist) {
    if (!histOf.has(h.order_id)) histOf.set(h.order_id, []);
    histOf.get(h.order_id).push({ status: P.historyStatus(byId.get(h.order_id), h.new_status), at: h.changed_at });
  }
  const s = await publicSettings();
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    name: req.portalClient.name,
    link: req.portalClient.portal_token,
    phone: '••• ' + key.slice(-4),
    shop: { name: s.shop_name, phone: s.shop_phone, address: s.shop_address, logo: s.invoice_logo },
    push: { enabled: P.pushEnabled(), public_key: P.VAPID_PUBLIC_KEY },
    orders: orders.map((o) => {
      const paidTotal = paidOf.get(o.id) || 0;
      return {
        code: o.code, type: o.type, status: o.status, step: STEP_OF[o.status] ?? -1,
        service: o.service || 'nettoyage', stage: o.stage || null,
        items: typeof o.items === 'string' ? JSON.parse(o.items) : o.items,
        weight: o.weight ? Number(o.weight) : null, price_kg: o.price_kg, kilo_items: o.kilo_items,
        subtotal: o.subtotal, discount: o.discount, total: o.total,
        paid_total: paidTotal, balance: o.total - paidTotal,
        promise_date: o.promise_date, created_at: o.created_at, delivered_at: o.delivered_at,
        invoice_no: o.invoice_no, history: histOf.get(o.id) || [],
      };
    }),
  });
});

/* POST /api/portal/push { endpoint, keys: { p256dh, auth } } */
router.post('/push', async (req, res) => {
  if (!P.pushEnabled()) return fail(res, 'Notifications non configurées', 503);
  const b = req.body || {};
  const endpoint = String(b.endpoint || '');
  const p256dh = String(b.keys?.p256dh || ''), authKey = String(b.keys?.auth || '');
  let u;
  try { u = new URL(endpoint); } catch { return fail(res, 'Abonnement invalide'); }
  const local = ['127.0.0.1', 'localhost'].includes(u.hostname) && !process.env.VERCEL;
  if ((u.protocol !== 'https:' && !local) || endpoint.length > 1000 || !/^[\w-]{20,200}$/.test(p256dh) || !/^[\w-]{8,100}$/.test(authKey))
    return fail(res, 'Abonnement invalide');
  // Un appareil = un abonnement. S'il était lié à un autre numéro (téléphone
  // prêté, autre client connecté), il passe au numéro connecté maintenant.
  await q(`INSERT INTO push_subscriptions(phone_key, endpoint, p256dh, auth) VALUES($1,$2,$3,$4)
           ON CONFLICT (endpoint) DO UPDATE SET phone_key=EXCLUDED.phone_key, p256dh=EXCLUDED.p256dh, auth=EXCLUDED.auth`,
    [req.phoneKey, endpoint, p256dh, authKey]);
  // Pas plus de 10 appareils par numéro : on garde les plus récents.
  await q(`DELETE FROM push_subscriptions WHERE phone_key=$1 AND id NOT IN
           (SELECT id FROM push_subscriptions WHERE phone_key=$1 ORDER BY id DESC LIMIT 10)`, [req.phoneKey]);
  res.json({ ok: true });
});

router.delete('/push', async (req, res) => {
  await q('DELETE FROM push_subscriptions WHERE endpoint=$1 AND phone_key=$2', [String(req.body?.endpoint || ''), req.phoneKey]);
  res.json({ ok: true });
});

module.exports = router;
