const { Router } = require('../router');
const { q, q1, qAll } = require('../db');
const portal = require('../portal');
const { fail } = require('../config');
const { logActivity } = require('../helpers');
const { auth } = require('../middleware');

const router = Router();

/* GET / — list all clients with aggregated stats */
router.get('/', auth('clients.view'), async (req, res) => {
  res.json(await qAll(`SELECT c.id, c.name, c.phone, COUNT(o.id)::int n, COALESCE(SUM(o.total),0)::int ca,
    COALESCE(SUM(CASE WHEN o.status!='annule' THEN o.total - COALESCE(pay.t,0) ELSE 0 END),0)::int due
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
    COUNT(o.id)::int total_orders,
    COALESCE(SUM(CASE WHEN o.status!='annule' THEN o.total ELSE 0 END),0)::int ca,
    COALESCE(SUM(CASE WHEN o.status!='annule' THEN o.total - COALESCE(pay.t,0) ELSE 0 END),0)::int due
    FROM clients c LEFT JOIN orders o ON o.client_id=c.id
    LEFT JOIN (SELECT order_id, SUM(amount) t FROM payments GROUP BY order_id) pay ON pay.order_id=o.id
    WHERE c.id=$1 GROUP BY c.id`, [id]);
  if (!client) return fail(res, 'Client introuvable', 404);
  const orders = await qAll(`SELECT o.id, o.code, o.type, o.total, o.status, o.day, o.promise_date,
    COALESCE(pay.t,0)::int paid, (o.total - COALESCE(pay.t,0))::int balance
    FROM orders o LEFT JOIN (SELECT order_id, SUM(amount) t FROM payments GROUP BY order_id) pay ON pay.order_id=o.id
    WHERE o.client_id=$1 ORDER BY o.id DESC LIMIT 50`, [id]);
  res.json({ ...client, orders });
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
