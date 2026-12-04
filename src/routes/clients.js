const { Router } = require('../router');
const { pool, q, q1, qAll } = require('../db');
const portal = require('../portal');
const { fail, DATE_RE, PAYMENT_METHODS } = require('../config');
const { logActivity, issueInvoice } = require('../helpers');
const { auth } = require('../middleware');

const router = Router();

/* GET / — list all clients with aggregated stats */
router.get('/', auth('clients.view'), async (req, res) => {
  // Les dettes antérieures (kind='dette') comptent dans le reste dû, pas dans
  // le nombre de commandes ni dans le chiffre d'affaires.
  res.json(await qAll(`SELECT c.id, c.name, c.phone, COUNT(o.id) FILTER (WHERE o.kind<>'dette')::int n,
    COALESCE(SUM(o.total) FILTER (WHERE o.kind<>'dette'),0)::int ca,
    COALESCE(SUM(CASE WHEN o.status!='annule' THEN o.total - COALESCE(pay.t,0) ELSE 0 END),0)::int due,
    COALESCE(SUM(CASE WHEN o.status!='annule' AND o.kind='dette' THEN o.total - COALESCE(pay.t,0) ELSE 0 END),0)::int prior_due
    FROM clients c LEFT JOIN orders o ON o.client_id=c.id AND o.status!='annule'
    LEFT JOIN (SELECT order_id, SUM(amount) t FROM payments GROUP BY order_id) pay ON pay.order_id=o.id
    GROUP BY c.id ORDER BY ca DESC`));
});

/* POST / — create client */
router.post('/', auth('clients.create'), async (req, res) => {
  const { name, phone, email, address, notes } = req.body;
  if (!name || !name.trim()) return fail(res, 'Nom requis');
  const exists = await q1('SELECT id FROM clients WHERE lower(name)=lower($1) AND phone=$2', [name.trim(), (phone||'').trim()]);
  if (exists) return fail(res, 'Ce client existe déjà');
  const c = await q1(
    'INSERT INTO clients(name,phone,email,address,notes) VALUES($1,$2,$3,$4,$5) RETURNING id,name,phone,email,address,notes',
    [name.trim(), (phone||'').trim(), (email||'').trim(), (address||'').trim(), (notes||'').trim()]
  );
  logActivity(req.user, 'create_client', 'client', c.id, c.name);
  res.json(c);
});

/* GET /search — autocomplete */
router.get('/search', auth(), async (req, res) => {
  const search = String(req.query.q || '').trim();
  if (search.length < 2) return res.json([]);
  res.json(await qAll('SELECT id,name,phone FROM clients WHERE name ILIKE $1 OR phone ILIKE $1 ORDER BY name LIMIT 10', [`%${search}%`]));
});

/* GET /:id — client detail with stats + recent orders */
router.get('/:id', auth('clients.view'), async (req, res) => {
  const id = parseInt(req.params.id);
  if (!id) return fail(res, 'ID invalide');
  const client = await q1(`SELECT c.id, c.name, c.phone, COALESCE(c.email,'') email, COALESCE(c.address,'') address, COALESCE(c.notes,'') notes,
    COUNT(o.id) FILTER (WHERE o.kind<>'dette')::int total_orders,
    COALESCE(SUM(CASE WHEN o.status!='annule' AND o.kind<>'dette' THEN o.total ELSE 0 END),0)::int ca,
    COALESCE(SUM(CASE WHEN o.status!='annule' THEN o.total - COALESCE(pay.t,0) ELSE 0 END),0)::int due,
    COALESCE(SUM(CASE WHEN o.status!='annule' AND o.kind='dette' THEN o.total - COALESCE(pay.t,0) ELSE 0 END),0)::int prior_due
    FROM clients c LEFT JOIN orders o ON o.client_id=c.id
    LEFT JOIN (SELECT order_id, SUM(amount) t FROM payments GROUP BY order_id) pay ON pay.order_id=o.id
    WHERE c.id=$1 GROUP BY c.id`, [id]);
  if (!client) return fail(res, 'Client introuvable', 404);
  const orders = await qAll(`SELECT o.id, o.code, o.type, o.kind, o.debt_note, o.total, o.status, o.day, o.promise_date,
    COALESCE(pay.t,0)::int paid, (o.total - COALESCE(pay.t,0))::int balance
    FROM orders o LEFT JOIN (SELECT order_id, SUM(amount) t FROM payments GROUP BY order_id) pay ON pay.order_id=o.id
    WHERE o.client_id=$1 ORDER BY o.id DESC LIMIT 50`, [id]);
  res.json({ ...client, orders });
});

/* GET /:id/statement — récapitulatif des commandes d'un client sur une période
   (commandes annulées exclues). Sert au « récapitulatif client » imprimé en A4. */
router.get('/:id/statement', auth('clients.view'), async (req, res) => {
  const id = parseInt(req.params.id);
  if (!id) return fail(res, 'ID invalide');
  const client = await q1(`SELECT id, name, phone, COALESCE(address,'') address FROM clients WHERE id=$1`, [id]);
  if (!client) return fail(res, 'Client introuvable', 404);
  const from = DATE_RE.test(req.query.from || '') ? req.query.from : null;
  const to = DATE_RE.test(req.query.to || '') ? req.query.to : null;
  if (from && to && from > to) return fail(res, 'Période invalide : la date de début est après la date de fin');
  const w = ["o.client_id=$1", "o.status!='annule'"], a = [id];
  if (from) { a.push(from); w.push(`o.day >= $${a.length}`); }
  if (to) { a.push(to); w.push(`o.day <= $${a.length}`); }
  const orders = await qAll(`SELECT o.id, o.code, o.invoice_no, o.type, o.kind, o.debt_note, o.items, o.weight, o.price_kg, o.kilo_items,
      o.total, o.status, o.day, o.delivered_at, COALESCE(p.t,0)::int paid, (o.total - COALESCE(p.t,0))::int balance
    FROM orders o LEFT JOIN (SELECT order_id, SUM(amount) t FROM payments GROUP BY order_id) p ON p.order_id=o.id
    WHERE ${w.join(' AND ')} ORDER BY o.day, o.id LIMIT 1000`, a);
  for (const o of orders) {
    if (o.items && typeof o.items === 'string') o.items = JSON.parse(o.items);
    o.weight = o.weight ? Number(o.weight) : null;
  }
  const totals = orders.reduce((t, o) => ({ total: t.total + o.total, paid: t.paid + o.paid, balance: t.balance + o.balance }),
    { total: 0, paid: 0, balance: 0 });
  res.json({ client, from, to, orders, totals });
});

/* POST /:id/pay — encaisse un montant pour un client et le répartit sur ses
   impayés, du plus ancien au plus récent (dettes antérieures comprises).
   Une seule transaction, commandes verrouillées : deux caisses en même temps
   ne peuvent pas dépasser le dû. Un paiement par commande touchée, donc la
   caisse et la clôture du jour le voient comme tout autre encaissement. */
router.post('/:id/pay', auth('payments.create'), async (req, res) => {
  const id = parseInt(req.params.id);
  const method = req.body?.method;
  const amount = Math.round(+req.body?.amount);
  if (!PAYMENT_METHODS.includes(method)) return fail(res, 'Mode de règlement invalide');
  if (!(amount > 0)) return fail(res, 'Montant invalide');
  const db = await pool.connect();
  const applied = [];
  let client;
  try {
    await db.query('BEGIN');
    client = (await db.query('SELECT id, name FROM clients WHERE id=$1', [id])).rows[0];
    if (!client) { await db.query('ROLLBACK'); return fail(res, 'Client introuvable', 404); }
    const orders = (await db.query(`SELECT id, code, total, kind FROM orders
      WHERE client_id=$1 AND status<>'annule' ORDER BY day, id FOR UPDATE`, [id])).rows;
    const paid = new Map((await db.query(`SELECT order_id, SUM(amount)::int t FROM payments
      WHERE order_id = ANY($1) GROUP BY order_id`, [orders.map(o => o.id)])).rows.map(r => [r.order_id, r.t]));
    const due = orders.reduce((s, o) => s + Math.max(0, o.total - (paid.get(o.id) || 0)), 0);
    if (due <= 0) { await db.query('ROLLBACK'); return fail(res, 'Ce client ne doit rien'); }
    if (amount > due) { await db.query('ROLLBACK'); return fail(res, `Montant supérieur au dû (${due} FCFA)`); }
    let left = amount;
    const now = new Date().toISOString();
    for (const o of orders) {
      if (left <= 0) break;
      const bal = o.total - (paid.get(o.id) || 0);
      if (bal <= 0) continue;
      const part = Math.min(bal, left);
      await db.query('INSERT INTO payments(order_id,amount,method,created_at,created_by) VALUES($1,$2,$3,$4,$5)',
        [o.id, part, method, now, req.user.username]);
      // Commande encaissée : sa facture existe tout de suite (rien pour une dette du cahier).
      const invoice_no = await issueInvoice(db, o.id, now);
      applied.push({ order_id: o.id, code: o.code, amount: part, kind: o.kind, invoice_no: invoice_no || null });
      left -= part;
    }
    await db.query('COMMIT');
  } catch (e) {
    await db.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { db.release(); }
  for (const a of applied)
    logActivity(req.user, 'payment', 'order', a.order_id, `${a.code} — ${a.amount} FCFA (${method}) — règlement client ${client.name}`);
  res.json({ ok: true, amount, applied });
});

/* GET /:id/subscriptions — client subscriptions */
router.get('/:id/subscriptions', auth('clients.view', 'subscriptions.view', 'subscriptions.use'), async (req, res) => {
  const rows = await qAll('SELECT * FROM subscriptions WHERE client_id=$1 ORDER BY id DESC', [+req.params.id]);
  res.json(rows);
});

/* PUT /:id — update client */
router.put('/:id', auth('clients.edit'), async (req, res) => {
  const id = parseInt(req.params.id);
  if (!id) return fail(res, 'ID invalide');
  const { name, phone, email, address, notes } = req.body;
  if (!name || !name.trim()) return fail(res, 'Nom requis');
  const updated = await q1(
    `UPDATE clients SET name=$1, phone=$2, email=$3, address=$4, notes=$5 WHERE id=$6 RETURNING id,name,phone,email,address,notes`,
    [name.trim(), (phone||'').trim(), (email||'').trim(), (address||'').trim(), (notes||'').trim(), id]
  );
  if (!updated) return fail(res, 'Client introuvable', 404);
  logActivity(req.user, 'update_client', 'client', id, updated.name);
  res.json(updated);
});

/* ── Espace client : lien personnel ─────────────────────────────
   GET    /:id/portal-link → { url, created } (crée le lien s'il manque)
   POST   /:id/portal-link → nouveau lien ; l'ancien ne marche plus et
                             tous les appareils du client sont déconnectés
   DELETE /:id/portal-link → lien révoqué (plus d'accès, plus de notifications) */
async function portalPayload(req, id, token, created) {
  const c = await q1('SELECT name, phone FROM clients WHERE id=$1', [id]);
  return { url: portal.portalUrl(req, token), created, name: c.name, phone: c.phone };
}

router.get('/:id/portal-link', auth('clients.view'), async (req, res) => {
  const id = parseInt(req.params.id);
  if (!(await q1('SELECT 1 FROM clients WHERE id=$1', [id]))) return fail(res, 'Client introuvable', 404);
  const { token, created, revoked } = await portal.ensurePortalToken(id);
  if (revoked) return fail(res, 'Lien révoqué. Utilisez « Nouveau lien » pour en créer un.', 409);
  if (!token) return fail(res, 'Ce client n’a pas de numéro de téléphone valable');
  if (created) logActivity(req.user, 'portal_link_create', 'client', id, 'Lien espace client créé');
  res.json(await portalPayload(req, id, token, created));
});

router.post('/:id/portal-link', auth('clients.edit'), async (req, res) => {
  const id = parseInt(req.params.id);
  const c = await q1('SELECT phone FROM clients WHERE id=$1', [id]);
  if (!c) return fail(res, 'Client introuvable', 404);
  if (!portal.phoneKey(c.phone)) return fail(res, 'Ce client n’a pas de numéro de téléphone valable');
  const token = portal.newPortalToken();
  await q('UPDATE clients SET portal_token=$1 WHERE id=$2', [token, id]);
  await q('DELETE FROM push_subscriptions WHERE phone_key=$1', [portal.phoneKey(c.phone)]);
  logActivity(req.user, 'portal_link_reset', 'client', id, 'Lien espace client régénéré');
  res.json(await portalPayload(req, id, token, true));
});

router.delete('/:id/portal-link', auth('clients.edit'), async (req, res) => {
  const id = parseInt(req.params.id);
  // Suffixe aléatoire : la colonne est UNIQUE, plusieurs clients peuvent être révoqués.
  const c = await q1('UPDATE clients SET portal_token=$1 WHERE id=$2 RETURNING phone', [portal.REVOKED + ':' + portal.newPortalToken(), id]);
  if (!c) return fail(res, 'Client introuvable', 404);
  const key = portal.phoneKey(c.phone);
  if (key) await q('DELETE FROM push_subscriptions WHERE phone_key=$1', [key]);
  logActivity(req.user, 'portal_link_revoke', 'client', id, 'Lien espace client révoqué');
  res.json({ ok: true });
});

module.exports = router;
