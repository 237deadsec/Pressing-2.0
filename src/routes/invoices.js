const { Router } = require('../router');
const { q1, qAll } = require('../db');
const { DATE_RE, APP_TZ } = require('../config');
const { auth } = require('../middleware');

const router = Router();

// Date locale (Douala) d'émission de la facture : premier encaissement, ou retrait
// pour les factures plus anciennes.
const INVOICE_DAY = `(COALESCE(o.invoiced_at, o.delivered_at)::timestamptz AT TIME ZONE '${APP_TZ.replace(/'/g, '')}')::date`;

/* GET /api/invoices — factures émises (dès le dépôt sur demande, au premier encaissement ou au retrait).
   Filtres : q (n° de facture, code, client, téléphone), from/to (AAAA-MM-JJ). */
router.get('/', auth('orders.view'), async (req, res) => {
  const { q: search, from, to, page = '1' } = req.query;
  const w = ['o.invoice_no IS NOT NULL'], a = [];
  let n = 0;
  if (search) {
    w.push(`(o.invoice_no ILIKE $${++n} OR o.code ILIKE $${n} OR o.client_name ILIKE $${n} OR o.phone ILIKE $${n})`);
    a.push(`%${String(search).slice(0, 80)}%`);
  }
  if (DATE_RE.test(from || '')) { w.push(`${INVOICE_DAY} >= $${++n}::date`); a.push(from); }
  if (DATE_RE.test(to || '')) { w.push(`${INVOICE_DAY} <= $${++n}::date`); a.push(to); }
  const where = 'WHERE ' + w.join(' AND ');
  const limit = 50, pg = Math.max(1, parseInt(page) || 1), offset = (pg - 1) * limit;
  // Une facture peut être établie dès le dépôt, avant paiement : on sépare facturé,
  // encaissé et reste à encaisser (le chiffre d'affaires, lui, ne change pas).
  const tot = await q1(`SELECT COUNT(*)::int c, COALESCE(SUM(o.total) FILTER (WHERE o.status <> 'annule'),0)::int amount,
      COALESCE(SUM(LEAST(o.total, COALESCE(p.t,0))) FILTER (WHERE o.status <> 'annule'),0)::int paid,
      COUNT(*) FILTER (WHERE o.status <> 'annule' AND o.total > COALESCE(p.t,0))::int unpaid_n
    FROM orders o LEFT JOIN (SELECT order_id, SUM(amount) t FROM payments GROUP BY order_id) p ON p.order_id=o.id ${where}`, a);
  const rows = await qAll(`SELECT o.id, o.code, o.invoice_no, o.client_id, o.client_name, o.phone, o.total, o.status,
      o.day, o.delivered_at, COALESCE(o.invoiced_at, o.delivered_at) invoiced_at, COALESCE(p.t,0)::int paid_total, (o.total - COALESCE(p.t,0))::int balance
    FROM orders o LEFT JOIN (SELECT order_id, SUM(amount) t FROM payments GROUP BY order_id) p ON p.order_id=o.id
    ${where} ORDER BY o.invoice_no DESC LIMIT ${limit} OFFSET ${offset}`, a);
  res.json({ invoices: rows, total: tot.c, amount: tot.amount, paid: tot.paid, balance: tot.amount - tot.paid, unpaid_n: tot.unpaid_n, page: pg, pages: Math.ceil(tot.c / limit) });
});

module.exports = router;
