// Relances des commandes prêtes non retirées (P4.8).
//
// - Liste des commandes au statut « prêt », depuis combien de jours, solde dû,
//   relances déjà faites.
// - Relance manuelle : lien WhatsApp préparé (le message part du téléphone de
//   la boutique) ou notification push si le client a activé son espace client.
// - Relance automatique par notification : après N jours, puis tous les N
//   jours, au plus M fois. Pas de serveur de tâches planifiées : la tournée
//   est lancée au plus toutes les 6 heures quand le personnel ouvre l'appli.
const { Router } = require('../router');
const { pool, q, q1, qAll } = require('../db');
const { fail, localDate } = require('../config');
const { auth } = require('../middleware');
const { getS, setS, logActivity } = require('../helpers');
const portal = require('../portal');

const router = Router();

const DEFAULTS = { reminder_auto: '1', reminder_after_days: '3', reminder_every_days: '3', reminder_max: '3' };
const clampInt = (v, lo, hi, d) => { const n = Math.floor(+v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };

async function reminderSettings() {
  const out = { ...DEFAULTS };
  for (const r of await qAll('SELECT key, value FROM settings WHERE key = ANY($1)', [Object.keys(DEFAULTS)]))
    if (r.value != null) out[r.key] = r.value;
  return {
    auto: out.reminder_auto === '1',
    after: clampInt(out.reminder_after_days, 1, 60, 3),
    every: clampInt(out.reminder_every_days, 1, 60, 3),
    max: clampInt(out.reminder_max, 0, 20, 3),
  };
}

const PHONE = `COALESCE(NULLIF(trim(o.phone), ''), c.phone, '')`;

// Commandes prêtes, avec la date de passage à « prêt » (dernier changement de statut).
async function readyOrders() {
  // Numéro : celui de la commande, sinon celui de la fiche client (commande saisie sans numéro).
  return qAll(`SELECT o.id, o.code, o.client_id, o.client_name, ${PHONE} AS phone, o.total, o.track_token,
      COALESCE(p.t, 0)::int AS paid, (o.total - COALESCE(p.t, 0))::int AS balance,
      COALESCE(h.at, o.created_at) AS ready_at,
      COALESCE(r.n, 0)::int AS reminders, r.last_at AS last_reminder_at, r.last_channel,
      (SELECT COUNT(*)::int FROM push_subscriptions s WHERE s.phone_key = ${portal.SQL_PHONE_KEY(PHONE)}) AS push_devices
    FROM orders o
    LEFT JOIN clients c ON c.id = o.client_id
    LEFT JOIN (SELECT order_id, SUM(amount) t FROM payments GROUP BY order_id) p ON p.order_id = o.id
    LEFT JOIN (SELECT order_id, MAX(changed_at) at FROM status_history WHERE new_status = 'pret' GROUP BY order_id) h ON h.order_id = o.id
    LEFT JOIN (SELECT DISTINCT ON (order_id) order_id, COUNT(*) OVER (PARTITION BY order_id) n, created_at last_at, channel last_channel
               FROM order_reminders ORDER BY order_id, created_at DESC) r ON r.order_id = o.id
    WHERE o.status = 'pret'
    ORDER BY ready_at ASC LIMIT 300`);
}

const daysSince = (iso, now = Date.now()) => iso ? Math.max(0, Math.floor((now - Date.parse(iso)) / 864e5)) : 0;

function reminderText(o, shop, days) {
  const due = o.balance > 0 ? ` Reste à régler : ${o.balance.toLocaleString('fr-FR').replace(/ /g, ' ')} F.` : '';
  return {
    title: `Votre linge vous attend · ${o.code}`,
    body: `${days > 1 ? `Prêt depuis ${days} jours` : 'Prêt'} chez ${shop || 'le pressing'}.${due}`,
  };
}

async function sendPushReminder(o, shop, by) {
  const days = daysSince(o.ready_at);
  const t = reminderText(o, shop, days);
  const r = await portal.notifyCustom(o.phone, { ...t, status: 'pret', code: o.code, url: '/client/#' + encodeURIComponent(o.code) });
  if (r.sent > 0) {
    await q(`INSERT INTO order_reminders(order_id, channel, created_at, created_by) VALUES($1, 'push', $2, $3)`,
      [o.id, new Date().toISOString(), by]);
  }
  return r;
}

/* Tournée automatique. Renvoie le nombre de relances envoyées. */
// Dernière tournée connue de cette instance : tant qu'elle date de moins de 6 h,
// l'ouverture de l'appli ne relit plus rien en base pour les relances.
let recentUntil = 0;
async function runAutoReminders({ force = false } = {}) {
  if (!force && Date.now() < recentUntil) return { sent: 0, skipped: 'recent' };
  const cfg = await reminderSettings();
  if (!cfg.auto || cfg.max === 0 || !portal.pushEnabled()) return { sent: 0, skipped: 'off' };
  const db = await pool.connect();
  try {
    // Une seule tournée à la fois, toutes instances confondues.
    const { rows: [l] } = await db.query('SELECT pg_try_advisory_lock(7270013) AS ok');
    if (!l.ok) return { sent: 0, skipped: 'busy' };
    try {
      const last = await getS('reminder_last_run');
      if (!force && last && Date.now() - Date.parse(last) < 6 * 3600e3) {
        recentUntil = Date.parse(last) + 6 * 3600e3;
        return { sent: 0, skipped: 'recent' };
      }
      await setS('reminder_last_run', new Date().toISOString());
      recentUntil = Date.now() + 6 * 3600e3;
      const shop = await getS('shop_name');
      const now = Date.now();
      let sent = 0;
      for (const o of await readyOrders()) {
        if (!o.push_devices || o.reminders >= cfg.max) continue;
        if (daysSince(o.ready_at, now) < cfg.after) continue;
        if (o.last_reminder_at && daysSince(o.last_reminder_at, now) < cfg.every) continue;
        const r = await sendPushReminder(o, shop, 'auto');
        sent += r.sent > 0 ? 1 : 0;
      }
      return { sent };
    } finally {
      await db.query('SELECT pg_advisory_unlock(7270013)').catch(() => {});
    }
  } finally {
    db.release();
  }
}

/* Appelée à l'ouverture de l'appli par le personnel : ne doit jamais gêner la requête. */
async function maybeRunAutoReminders() {
  try {
    const r = await Promise.race([runAutoReminders(), new Promise(ok => setTimeout(() => ok({ sent: 0, skipped: 'timeout' }), 6000))]);
    if (r.sent) console.log(`[relances] ${r.sent} notification(s) envoyée(s)`);
  } catch (e) { console.error('[relances]', e.message); }
}

/* GET / — commandes prêtes non retirées */
router.get('/', auth('orders.view'), async (req, res) => {
  const cfg = await reminderSettings();
  const now = Date.now();
  const rows = await readyOrders();
  const out = [];
  for (const o of rows) {
    const link = o.client_id ? await portal.ensurePortalToken(o.client_id) : { token: null };
    out.push({
      id: o.id, code: o.code, client_name: o.client_name, phone: o.phone, total: o.total, balance: o.balance,
      ready_at: o.ready_at, days: daysSince(o.ready_at, now), reminders: o.reminders,
      last_reminder_at: o.last_reminder_at, last_channel: o.last_channel, push: o.push_devices > 0,
      link: portal.portalUrl(req, link.token) || (o.track_token ? `${portal.baseUrl(req)}/suivi/${o.track_token}` : null),
    });
  }
  res.json({ settings: cfg, push_enabled: portal.pushEnabled(), orders: out, today: localDate() });
});

/* GET /links — clients avec un numéro et une commande en cours dont le lien
   de suivi n'a jamais été envoyé (commande encaissée directement, bon
   imprimé sans cliquer sur WhatsApp…). Le lien est créé s'il manque. */
router.get('/links', auth('orders.view'), async (req, res) => {
  const rows = await qAll(`SELECT c.id, c.name, c.phone, COUNT(o.id)::int AS orders, MAX(o.code) AS last_code
    FROM clients c JOIN orders o ON (o.client_id = c.id)
    WHERE o.status IN ('depose','traitement','pret') AND c.portal_sent_at IS NULL
      AND length(regexp_replace(COALESCE(c.phone,''), '\\D', '', 'g')) >= 8
      AND (c.portal_token IS NULL OR c.portal_token NOT LIKE '!%')
    GROUP BY c.id ORDER BY MAX(o.id) DESC LIMIT 300`);
  const out = [];
  for (const c of rows) {
    const { token } = await portal.ensurePortalToken(c.id);
    if (token) out.push({ id: c.id, name: c.name, phone: c.phone, orders: c.orders, last_code: c.last_code, url: portal.portalUrl(req, token) });
  }
  res.json({ clients: out });
});

/* POST /links/:clientId/sent — le lien a été envoyé (WhatsApp ouvert depuis la caisse) */
async function markLinkSent(clientId, at) {
  return q1('UPDATE clients SET portal_sent_at = $1 WHERE id = $2 RETURNING id', [(at || new Date()).toISOString(), +clientId]);
}
router.post('/links/:clientId/sent', auth('orders.view'), async (req, res) => {
  const c = await markLinkSent(req.params.clientId);
  if (!c) return fail(res, 'Client introuvable', 404);
  res.json({ ok: true });
});

/* PUT /settings — réglages de la relance automatique (gérant) */
router.put('/settings', auth('settings.manage'), async (req, res) => {
  const b = req.body || {};
  await setS('reminder_auto', b.auto ? '1' : '0');
  await setS('reminder_after_days', clampInt(b.after, 1, 60, 3));
  await setS('reminder_every_days', clampInt(b.every, 1, 60, 3));
  await setS('reminder_max', clampInt(b.max, 0, 20, 3));
  const cfg = await reminderSettings();
  logActivity(req.user, 'update_settings', 'settings', null,
    `Relances auto ${cfg.auto ? 'activées' : 'désactivées'} : après ${cfg.after} j, tous les ${cfg.every} j, ${cfg.max} max`);
  res.json(cfg);
});

/* POST /:id/push — notification immédiate */
router.post('/:id/push', auth('orders.status'), async (req, res) => {
  if (!portal.pushEnabled()) return fail(res, 'Notifications non configurées sur le serveur');
  const o = (await readyOrders()).find(x => x.id === +req.params.id);
  if (!o) return fail(res, 'Commande introuvable ou plus au statut « prêt »', 404);
  if (!o.push_devices) return fail(res, "Ce client n'a pas activé les notifications de son espace client");
  const r = await sendPushReminder(o, await getS('shop_name'), req.user.username);
  if (!r.sent) return fail(res, "La notification n'a pas pu être envoyée (téléphone du client injoignable)", 502);
  logActivity(req.user, 'order_reminder', 'order', o.id, `${o.code} : relance par notification`);
  res.json({ ok: true, sent: r.sent });
});

/* POST /:id/whatsapp — trace une relance WhatsApp (le message part du téléphone de la boutique) */
router.post('/:id/whatsapp', auth('orders.view'), async (req, res) => {
  const o = await q1(`SELECT id, code FROM orders WHERE id = $1 AND status = 'pret'`, [+req.params.id]);
  if (!o) return fail(res, 'Commande introuvable ou plus au statut « prêt »', 404);
  await q(`INSERT INTO order_reminders(order_id, channel, created_at, created_by) VALUES($1, 'whatsapp', $2, $3)`,
    [o.id, new Date().toISOString(), req.user.username]);
  logActivity(req.user, 'order_reminder', 'order', o.id, `${o.code} : relance WhatsApp`);
  res.json({ ok: true });
});

/* POST /run — lancer la tournée automatique tout de suite (gérant) */
router.post('/run', auth('settings.manage'), async (req, res) => {
  res.json(await runAutoReminders({ force: true }));
});

module.exports = router;
module.exports.maybeRunAutoReminders = maybeRunAutoReminders;
module.exports.runAutoReminders = runAutoReminders;
module.exports.markLinkSent = markLinkSent;
