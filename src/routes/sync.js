'use strict';
/* ══════════════════════════════════════════════════════════════════
   Mode hors ligne de la caisse

   GET  /api/offline/snapshot : la base locale de l'appareil, pour travailler sans
        Internet : commandes en cours, impayées ou des 30 derniers jours (avec
        paiements et étapes), tous les clients (fiche complète), abonnements.
   POST /api/offline/sync     : rejoue, dans l'ordre, les opérations saisies hors
        ligne : commande, encaissement, étape, détachage terminé, fiche client
        (création, modification), règlement global d'un client, crédit
        d'abonnement, dépense, lien client envoyé.

   Chaque opération porte un identifiant unique : la renvoyer deux fois (réseau
   coupé pendant la réponse, deux onglets) ne l'enregistre qu'une fois.
   Les règles métier sont exactement celles des routes en ligne (mêmes fonctions).
   ══════════════════════════════════════════════════════════════════ */
const { Router } = require('../router');
const { q1, qAll } = require('../db');
const { fail, hasPermission, localDate } = require('../config');
const { auth } = require('../middleware');
const orders = require('./orders');
const { addPayment } = require('./payments');
const clients = require('./clients');
const { useSubscription } = require('./subscriptions');
const { createExpense } = require('./expenses');
const { markLinkSent } = require('./reminders');

const router = Router();
const MAX_OPS = 20;
const SNAPSHOT_LIMIT = 3000;
const SNAPSHOT_DAYS = 30;

router.get('/snapshot', auth('orders.view'), async (req, res) => {
  const since = localDate(new Date(Date.now() - SNAPSHOT_DAYS * 86400e3));
  // Commandes encore utiles au comptoir : pas encore remises, pas soldées, ou récentes.
  const rows = await qAll(`
    SELECT o.*, COALESCE(p.t, 0)::int AS paid_total FROM orders o
    LEFT JOIN (SELECT order_id, SUM(amount) t FROM payments GROUP BY order_id) p ON p.order_id = o.id
    WHERE o.status IN ('depose','traitement','pret')
       OR (o.status = 'livre' AND o.total > COALESCE(p.t, 0))
       OR o.day >= $1
    ORDER BY o.id DESC LIMIT ${SNAPSHOT_LIMIT}`, [since]);
  const ids = rows.map((o) => o.id);
  const pays = ids.length ? await qAll('SELECT * FROM payments WHERE order_id = ANY($1) ORDER BY id', [ids]) : [];
  const hist = ids.length ? await qAll('SELECT * FROM status_history WHERE order_id = ANY($1) ORDER BY id', [ids]) : [];
  const byOrder = (list) => list.reduce((m, r) => ((m[r.order_id] = m[r.order_id] || []).push(r), m), {});
  const P = byOrder(pays), H = byOrder(hist);
  for (const o of rows) {
    if (o.items && typeof o.items === 'string') o.items = JSON.parse(o.items);
    o.weight = o.weight ? Number(o.weight) : null;
    o.payments = P[o.id] || [];
    o.status_history = H[o.id] || [];
    o.balance = o.total - o.paid_total;
  }
  const u = req.user;
  const full = hasPermission(u.role, 'clients.view');
  const clients = await qAll(full
    ? `SELECT id, name, phone, COALESCE(email,'') email, COALESCE(address,'') address, COALESCE(notes,'') notes
       FROM clients ORDER BY name LIMIT 5000`
    : 'SELECT id, name, phone FROM clients ORDER BY name LIMIT 5000');
  const subscriptions = hasPermission(u.role, 'subscriptions.view')
    ? await qAll(`SELECT s.*, c.name AS client_name, c.phone AS client_phone
        FROM subscriptions s JOIN clients c ON c.id=s.client_id ORDER BY s.id DESC LIMIT 2000`)
    : undefined;
  res.setHeader('Cache-Control', 'no-store');
  res.json({ at: new Date().toISOString(), days: SNAPSHOT_DAYS, orders: rows, clients, subscriptions });
});

async function resolveOrderId(op) {
  if (+op.order_id > 0) return +op.order_id;
  if (orders.UUID_RE.test(op.order_uuid || '')) {
    const r = await q1('SELECT id FROM orders WHERE client_uuid=$1', [op.order_uuid]);
    if (r) return r.id;
  }
  throw new orders.OpError('Commande introuvable (sa création a peut-être échoué)', 404);
}

async function runOp(req, op) {
  const u = req.user;
  const off = { uuid: op.id, at: op.at };
  if (op.kind === 'order') {
    if (!hasPermission(u.role, 'orders.create')) throw new orders.OpError('Création de commande non autorisée', 403);
    const b = op.body || {};
    const r = await orders.createOrder(u, b, { ...off, code: op.code, track_token: op.track_token, expected_total: op.expected_total });
    const o = await orders.withPortal(req, r.order, r.portalLink);
    return { order_id: o.id, code: o.code, duplicate: r.duplicate, warnings: r.warnings, order: o };
  }
  if (op.kind === 'pay') {
    if (!hasPermission(u.role, 'payments.create')) throw new orders.OpError('Encaissement non autorisé', 403);
    const id = await resolveOrderId(op);
    const r = await addPayment(u, id, op.amount, op.method, off);
    const warnings = (r.warnings || []).concat(!r.duplicate && r.actual < Math.round(+op.amount)
      ? [`Seuls ${r.actual} F sur ${Math.round(+op.amount)} F ont été enregistrés (solde déjà réglé en partie) : vérifiez la caisse`]
      : []);
    return { order_id: id, code: r.order.code, duplicate: r.duplicate, warnings };
  }
  if (op.kind === 'status') {
    if (!hasPermission(u.role, 'orders.status') && !hasPermission(u.role, 'orders.cancel'))
      throw new orders.OpError('Changement de statut non autorisé', 403);
    const id = await resolveOrderId(op);
    // Annuler une commande déjà payée ou facturée : seulement en ligne (décision
    // du 2026-12-06) ; hors ligne, c'est l'action la plus facile à détourner.
    if (op.status === 'annule' && !(await q1('SELECT 1 FROM status_history WHERE client_uuid=$1', [op.id]))) {
      const o = await q1(`SELECT o.invoice_no, COALESCE((SELECT SUM(amount) FROM payments WHERE order_id=o.id),0)::int paid
        FROM orders o WHERE o.id=$1`, [id]);
      if (o && (o.paid > 0 || o.invoice_no))
        throw new orders.OpError('Annulation refusée : une commande déjà payée ou facturée s\'annule en ligne, par le gérant');
    }
    const r = await orders.changeOrderStatus(u, id, op.status, op.note, off);
    return { order_id: id, code: r.order.code, duplicate: r.duplicate, warnings: [] };
  }
  const need = (perm, msg) => { if (!hasPermission(u.role, perm)) throw new orders.OpError(msg, 403); };
  const b = op.body || {};
  if (op.kind === 'stage') {
    need('orders.status', 'Changement d\'étape non autorisé');
    const id = await resolveOrderId(op);
    const r = await orders.advanceStage(u, id, off);
    return { order_id: id, code: r.order.code, duplicate: r.duplicate, warnings: [] };
  }
  if (op.kind === 'client') {
    need('clients.create', 'Création de fiche client non autorisée');
    const r = await clients.createClient(u, b, off);
    return { client_id: r.client.id, duplicate: r.duplicate, warnings: r.duplicate ? ['Fiche déjà existante : rattachée à celle du serveur'] : [] };
  }
  if (op.kind === 'client_edit') {
    need('clients.edit', 'Modification de fiche client non autorisée');
    const c = await clients.updateClient(u, +op.client_id, b, off);
    return { client_id: c.id, duplicate: false, warnings: [] };
  }
  if (op.kind === 'cpay') {
    need('payments.create', 'Encaissement non autorisé');
    const r = await clients.payClient(u, +op.client_id, op.amount, op.method, off);
    return { client_id: +op.client_id, duplicate: r.duplicate, warnings: r.warnings };
  }
  if (op.kind === 'sub_use') {
    need('subscriptions.use', 'Utilisation d\'abonnement non autorisée');
    const r = await useSubscription(u, +op.subscription_id, op.quantity, off);
    return { subscription_id: +op.subscription_id, duplicate: r.duplicate, warnings: [] };
  }
  if (op.kind === 'expense') {
    need('expenses.create', 'Saisie de dépense non autorisée');
    const r = await createExpense(u, b, off);
    return { expense_id: r.expense.id, duplicate: r.duplicate, warnings: r.warnings };
  }
  if (op.kind === 'link_sent') {
    need('orders.view', 'Accès refusé');
    const at = orders.offlineTime(op.at);
    await markLinkSent(op.client_id, at);
    return { client_id: +op.client_id, duplicate: false, warnings: [] };
  }
  throw new orders.OpError('Opération inconnue');
}

router.post('/sync', auth(), async (req, res) => {
  const ops = Array.isArray(req.body?.ops) ? req.body.ops : null;
  if (!ops || !ops.length) return fail(res, 'Aucune opération');
  if (ops.length > MAX_OPS) return fail(res, `${MAX_OPS} opérations au plus par envoi`);
  const results = [];
  for (const op of ops) {
    if (!op || !orders.UUID_RE.test(op.id || '')) { results.push({ id: op && op.id, ok: false, error: 'Opération illisible' }); continue; }
    try {
      results.push({ id: op.id, ok: true, ...(await runOp(req, op)) });
    } catch (e) {
      if (e instanceof orders.OpError) { results.push({ id: op.id, ok: false, error: e.message }); continue; }
      // Panne passagère (base de données…) : on s'arrête là, l'appareil réessaiera
      // plus tard dans le même ordre.
      console.error('Synchronisation hors ligne :', e.message);
      results.push({ id: op.id, ok: false, retry: true, error: 'Erreur temporaire du serveur' });
      break;
    }
  }
  res.json({ results });
});

module.exports = router;
