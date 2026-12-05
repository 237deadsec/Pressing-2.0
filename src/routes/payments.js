const { Router } = require('../router');
const { pool, q1, qAll } = require('../db');
const { fail, PAYMENT_METHODS, APP_TZ } = require('../config');
const { orderWithPayments, logActivity, issueInvoice } = require('../helpers');
const { auth } = require('../middleware');

const router = Router();

/**
 * Enregistre un paiement. Utilisé par POST /:id/pay et la synchronisation hors ligne.
 * off = { uuid, at }. Retourne { order, actual, duplicate }.
 */
async function addPayment(user, orderId, rawAmount, method, off = {}) {
  const { OpError, offlineTime, warnClosedDay, UUID_RE } = require('./orders');
  if (!PAYMENT_METHODS.includes(method)) throw new OpError('Mode de règlement invalide');
  const amount = Math.round(+rawAmount);
  if (!(amount > 0)) throw new OpError('Montant invalide');
  const uuid = UUID_RE.test(off.uuid || '') ? off.uuid : null;
  if (uuid) {
    const ex = await q1('SELECT order_id, amount FROM payments WHERE client_uuid=$1', [uuid]);
    if (ex) return { order: await orderWithPayments(ex.order_id), actual: ex.amount, duplicate: true };
  }
  const warnings = [];
  const at = off.at ? offlineTime(off.at) : null;
  if (off.manual && !at) throw new OpError('Date du paiement invalide : ni dans le futur, ni plus de 7 jours en arrière');
  await warnClosedDay(at, warnings);
  // Verrou sur la commande : deux encaissements simultanés ne peuvent pas
  // dépasser le solde.
  const db = await pool.connect();
  let o, actual;
  try {
    await db.query('BEGIN');
    o = (await db.query('SELECT id, code, status, total FROM orders WHERE id=$1 FOR UPDATE', [orderId])).rows[0];
    if (!o) throw new OpError('Commande introuvable', 404);
    if (o.status === 'annule') throw new OpError('Commande annulée');
    const paid = (await db.query('SELECT COALESCE(SUM(amount),0)::int t FROM payments WHERE order_id=$1', [o.id])).rows[0].t;
    const balance = o.total - paid;
    if (balance <= 0) throw new OpError('Commande déjà intégralement réglée');
    actual = Math.min(amount, balance);
    const when = (at || new Date()).toISOString();
    await db.query('INSERT INTO payments(order_id,amount,method,created_at,created_by,client_uuid,entered_at) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [o.id, actual, method, when, user.username, uuid, at ? new Date().toISOString() : null]);
    // Chaque encaissement : la facture existe (créée au premier paiement).
    await issueInvoice(db, o.id, when);
    await db.query('COMMIT');
  } catch (e) {
    await db.query('ROLLBACK').catch(() => {});
    if (e.code === '23505' && uuid) {
      const ex = await q1('SELECT order_id, amount FROM payments WHERE client_uuid=$1', [uuid]);
      if (ex) return { order: await orderWithPayments(ex.order_id), actual: ex.amount, duplicate: true };
    }
    throw e;
  } finally { db.release(); }
  const late = off.manual ? ` (payé le ${at.toLocaleString('fr-FR', { timeZone: APP_TZ })}, saisi après coupure)` : at ? ' (saisie hors ligne)' : '';
  logActivity(user, 'payment', 'order', o.id, `${o.code} — ${actual} FCFA (${method})${late}`);
  return { order: await orderWithPayments(o.id), actual, duplicate: false, warnings };
}

/* POST /:id/pay — partial payment */
router.post('/:id/pay', auth('payments.create'), async (req, res) => {
  const { OpError } = require('./orders');
  try {
    // paid_at : paiement reçu pendant une coupure de courant (« Payé comptant » tamponné
    // sur la facture papier), saisi au retour du courant avec son heure réelle. Si la
    // journée est déjà clôturée, il entre dans la prochaine clôture, signalé en retard.
    const b = req.body || {};
    const manual = b.paid_at ? { at: b.paid_at, manual: true } : {};
    const r = await addPayment(req.user, +req.params.id, b.amount, b.method, { uuid: b.client_uuid, ...manual });
    res.json({ ...r.order, warnings: r.warnings || [] });
  } catch (e) {
    if (e instanceof OpError) return fail(res, e.message, e.status);
    throw e;
  }
});

/* GET /:id/payments — list payments for an order */
router.get('/:id/payments', auth('payments.view'), async (req, res) => {
  const payments = await qAll('SELECT * FROM payments WHERE order_id=$1 ORDER BY id', [+req.params.id]);
  res.json(payments);
});

module.exports = router;
module.exports.addPayment = addPayment;
