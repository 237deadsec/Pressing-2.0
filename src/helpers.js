'use strict';

const { pool, q, q1, qAll } = require('./db');
const { applyCustomPermissions, resetPermissions } = require('./config');
const { normalizeLayout, normalizeInvoiceFormat } = require('./printLayout');

// ── Settings helpers ────────────────────────────────────────────
const getS = async (k) =>
  (await q1('SELECT value FROM settings WHERE key=$1', [k]))?.value;

const setS = (k, v) =>
  q(
    `INSERT INTO settings(key,value) VALUES($1,$2)
     ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value`,
    [k, String(v)]
  );

// ── Activity log ────────────────────────────────────────────────
async function logActivity(user, action, entity, entityId, detail) {
  try {
    await q(
      `INSERT INTO activity_log(action,entity,entity_id,detail,user_name,user_role,created_at)
       VALUES($1,$2,$3,$4,$5,$6,$7)`,
      [
        action,
        entity || null,
        entityId || null,
        String(detail || '').slice(0, 500),
        user.name,
        user.role,
        new Date().toISOString(),
      ]
    );
  } catch (e) {
    console.error('logActivity err:', e.message);
  }
}

// ── Public settings bundle ──────────────────────────────────────
// Une seule lecture (avant : 14 requêtes l'une après l'autre, attendues à
// chaque ouverture de l'appli).
const PUBLIC_KEYS = ['shop_name', 'shop_address', 'shop_phone', 'shop_niu', 'shop_rccm', 'shop_email', 'kilo_price',
  'default_delay', 'max_discount_percent', 'invoice_format', 'invoice_logo', 'invoice_header', 'invoice_footer', 'print_layout'];
async function publicSettings() {
  const v = {};
  for (const r of await qAll('SELECT key, value FROM settings WHERE key = ANY($1)', [PUBLIC_KEYS])) v[r.key] = r.value;
  return {
    shop_name:            v.shop_name,
    shop_address:         v.shop_address,
    shop_phone:           v.shop_phone,
    shop_niu:             v.shop_niu,
    shop_rccm:            v.shop_rccm || '',
    shop_email:           v.shop_email || '',
    kilo_price:         +v.kilo_price,
    default_delay:      +v.default_delay,
    max_discount_percent: +(v.max_discount_percent || '100'),
    invoice_format:       normalizeInvoiceFormat(v.invoice_format),
    invoice_logo:         v.invoice_logo || '',
    invoice_header:       v.invoice_header || '',
    invoice_footer:       v.invoice_footer || 'Merci de votre confiance !',
    print_layout:         normalizeLayout(v.print_layout),
  };
}

// ── Sanitise user for client ────────────────────────────────────
const pub = (u) => ({
  id: u.id,
  username: u.username,
  name: u.name,
  role: u.role,
  must_change: !!u.must_change,
});

// ── Full order with payments + history ──────────────────────────
async function orderWithPayments(id) {
  const o = await q1('SELECT * FROM orders WHERE id=$1', [id]);
  if (!o) return null;
  if (o.items && typeof o.items === 'string') o.items = JSON.parse(o.items);
  o.weight = o.weight ? Number(o.weight) : null;
  const payments = await qAll(
    'SELECT * FROM payments WHERE order_id=$1 ORDER BY id',
    [id]
  );
  o.paid_total = payments.reduce((s, p) => s + p.amount, 0);
  o.balance = o.total - o.paid_total;
  o.payments = payments;
  const history = await qAll(
    'SELECT * FROM status_history WHERE order_id=$1 ORDER BY id',
    [id]
  );
  o.status_history = history;
  return o;
}

// ── Sequence generators ─────────────────────────────────────────
// `db` : client de la transaction en cours, pour qu'une annulation (ROLLBACK)
// rende aussi le numéro. Sans lui, la commande échouée laissait un trou.
async function nextOrderCode(day, db = pool) {
  const r = (await db.query(
    "UPDATE settings SET value = (CAST(value AS INTEGER)+1)::TEXT WHERE key='order_seq' RETURNING value"
  )).rows[0];
  const n = parseInt(r.value);
  return 'LP-' + day.slice(2).replace(/-/g, '') + '-' + String(n).padStart(4, '0');
}

async function nextInvoiceNo(db = pool) {
  const r = (await db.query(
    "UPDATE settings SET value = (CAST(value AS INTEGER)+1)::TEXT WHERE key='invoice_seq' RETURNING value"
  )).rows[0];
  return 'FAC-' + String(parseInt(r.value)).padStart(5, '0');
}

/* Facture émise dès le premier encaissement (et au plus tard au retrait).
   À appeler dans la transaction qui enregistre le paiement : la ligne de la
   commande est verrouillée, deux encaissements simultanés ne créent qu'un
   seul numéro. Une commande annulée ne reçoit pas de facture. */
async function issueInvoice(db, orderId, at) {
  const o = (await db.query('SELECT invoice_no, status, kind FROM orders WHERE id=$1 FOR UPDATE', [orderId])).rows[0];
  // Une dette du cahier n'est pas une vente : pas de facture.
  if (!o || o.invoice_no || o.status === 'annule' || o.kind === 'dette') return o ? o.invoice_no : null;
  const no = await nextInvoiceNo(db);
  await db.query('UPDATE orders SET invoice_no=$1, invoiced_at=$2 WHERE id=$3', [no, at || new Date().toISOString(), orderId]);
  return no;
}

// ── Permissions personnalisées (table settings) ─────────────────
// Sur Vercel, plusieurs instances tournent en parallèle et chacune a sa
// propre mémoire. On relit donc la ligne `permissions` en base dès que la
// copie locale a plus de PERMISSIONS_TTL_MS : une modification faite sur une
// instance est visible partout en moins de PERMISSIONS_TTL_MS.
const PERMISSIONS_TTL_MS = Number(process.env.PERMISSIONS_TTL_MS ?? 10000);
let permsLoadedAt = 0;
let permsLoading = null;

async function loadPermissions() {
  const row = await q1("SELECT value FROM settings WHERE key='permissions'");
  resetPermissions();
  if (row?.value) applyCustomPermissions(JSON.parse(row.value));
  permsLoadedAt = Date.now();
}

// Recharge si la copie locale est trop ancienne. Les appels simultanés
// partagent la même requête.
async function ensureFreshPermissions() {
  if (Date.now() - permsLoadedAt < PERMISSIONS_TTL_MS) return;
  if (!permsLoading) permsLoading = loadPermissions().finally(() => { permsLoading = null; });
  await permsLoading;
}

module.exports = {
  getS,
  setS,
  logActivity,
  publicSettings,
  pub,
  orderWithPayments,
  nextOrderCode,
  nextInvoiceNo,
  issueInvoice,
  loadPermissions,
  ensureFreshPermissions,
};
