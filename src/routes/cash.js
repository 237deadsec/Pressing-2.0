// Clôture du jour (P4.0) : caisse + rapport de la journée, définitifs.
//
// Règle comptable : chaque paiement et chaque dépense appartient à UNE seule
// clôture (colonne closing_day). Clôturer le jour J prend tout ce qui n'a pas
// encore été clôturé jusqu'à J inclus :
//   - un paiement saisi hors ligne pour un jour déjà clôturé (synchronisé plus
//     tard) passe dans la clôture suivante, signalé « saisi en retard » ;
//   - un paiement reçu après la clôture du jour passe dans celle du lendemain.
// Ainsi l'argent compté dans le tiroir correspond toujours à l'attendu.
// Le rapport de la journée est figé (colonne report) au moment de la clôture.
const { Router } = require('../router');
const crypto = require('crypto');
const { pool, q1, qAll } = require('../db');
const { fail, DATE_RE, localDate, APP_TZ, hasPermission } = require('../config');
const { logActivity, getS } = require('../helpers');
const { auth } = require('../middleware');

const router = Router();
const TZ = APP_TZ.replace(/'/g, '');
const LOCAL_DAY = col => `to_char((${col})::timestamptz AT TIME ZONE '${TZ}', 'YYYY-MM-DD')`;

/* Référence du bordereau : CL-AAMMJJ-XXX (3 caractères sans 0/O ni 1/I/L). */
const REF_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function closingReference(day) {
  const b = crypto.randomBytes(3);
  return `CL-${day.slice(2).replace(/-/g, '')}-` + [...b].map(x => REF_CHARS[x % REF_CHARS.length]).join('');
}
const normRef = r => String(r || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/* Dernier jour clôturé (ou null). */
async function lastClosedDay(db = { query: (s, p) => pool.query(s, p) }) {
  const r = await db.query('SELECT MAX(day) AS d FROM cash_closings');
  return r.rows[0].d || null;
}

/* Le jour est-il couvert par une clôture ? (toute date <= dernière clôture) */
async function isDayClosed(day) {
  const last = await lastClosedDay();
  return !!last && day <= last;
}

/* Paiements et dépenses pas encore clôturés, jusqu'au jour J inclus. */
async function pending(day, db) {
  const run = (s, p) => (db ? db.query(s, p) : pool.query(s, p)).then(r => r.rows);
  const payments = await run(`SELECT p.id, p.amount, p.method, p.created_by, ${LOCAL_DAY('p.created_at')} AS pday,
      o.code, o.status, o.client_name
    FROM payments p JOIN orders o ON o.id = p.order_id
    WHERE p.closing_day IS NULL AND ${LOCAL_DAY('p.created_at')} <= $1 ORDER BY p.id`, [day]);
  const expenses = await run(`SELECT id, day, category, label, amount, method, created_by
    FROM expenses WHERE closing_day IS NULL AND deleted_at IS NULL AND day <= $1 ORDER BY id`, [day]);
  return { payments, expenses };
}

function summarize(day, { payments, expenses }) {
  const users = {};
  let cash = 0, momo = 0, lateCash = 0, lateMomo = 0, lateN = 0;
  for (const p of payments) {
    const u = users[p.created_by] || (users[p.created_by] = { user: p.created_by, n: 0, cash: 0, momo: 0 });
    u.n++;
    if (p.method === 'Espèces') { u.cash += p.amount; cash += p.amount; } else { u.momo += p.amount; momo += p.amount; }
    if (p.pday < day) { lateN++; if (p.method === 'Espèces') lateCash += p.amount; else lateMomo += p.amount; }
  }
  const cancelled = payments.filter(p => p.status === 'annule');
  const expCash = expenses.filter(e => e.method === 'Espèces').reduce((s, e) => s + e.amount, 0);
  const expOther = expenses.filter(e => e.method !== 'Espèces').reduce((s, e) => s + e.amount, 0);
  return {
    day,
    byUser: Object.values(users).sort((a, b) => a.user.localeCompare(b.user)),
    cash, momo, n: payments.length,
    late: { n: lateN, cash: lateCash, momo: lateMomo },
    cancelled: { n: cancelled.length, v: cancelled.reduce((s, p) => s + p.amount, 0) },
    expenses_cash: expCash, expenses_other: expOther, expenses_n: expenses.length,
    expected_cash: cash - expCash,
  };
}

/* Activité de la journée J (commandes, livraisons, crédits…) pour le rapport figé. */
async function dayActivity(day, db) {
  const run = (s, p) => (db ? db.query(s, p) : pool.query(s, p)).then(r => r.rows);
  const [orders] = await run(`SELECT COUNT(*) FILTER (WHERE status <> 'annule')::int n,
      COALESCE(SUM(total) FILTER (WHERE status <> 'annule'), 0)::int ca,
      COALESCE(SUM(discount) FILTER (WHERE status <> 'annule'), 0)::int discounts,
      COUNT(*) FILTER (WHERE status = 'annule')::int cancelled_n,
      COALESCE(SUM(total) FILTER (WHERE status = 'annule'), 0)::int cancelled_v,
      COUNT(*) FILTER (WHERE type = 'kilo' AND status <> 'annule')::int kilo_n,
      COALESCE(SUM(weight) FILTER (WHERE type = 'kilo' AND status <> 'annule'), 0)::float kg
    FROM orders WHERE day = $1 AND kind <> 'dette'`, [day]);
  const [delivered] = await run(`SELECT COUNT(*)::int n FROM orders WHERE delivered_at IS NOT NULL AND kind <> 'dette'
      AND ${LOCAL_DAY('delivered_at')} = $1`, [day]);
  const [credit] = await run(`SELECT COUNT(*)::int n, COALESCE(SUM(o.total - COALESCE(p.t, 0)), 0)::int v
    FROM orders o LEFT JOIN (SELECT order_id, SUM(amount) t FROM payments GROUP BY order_id) p ON p.order_id = o.id
    WHERE o.day = $1 AND o.status <> 'annule' AND o.kind <> 'dette' AND o.total > COALESCE(p.t, 0)`, [day]);
  const byCategory = await run(`SELECT category, COALESCE(SUM(amount), 0)::int total FROM expenses
    WHERE deleted_at IS NULL AND day = $1 GROUP BY category ORDER BY total DESC`, [day]);
  const ready = await run(`SELECT COUNT(*)::int n FROM orders WHERE status = 'pret'`);
  return { orders, delivered: delivered.n, credit, expensesByCategory: byCategory, readyWaiting: ready[0].n };
}

async function closingView(c) {
  if (!c) return null;
  let report = null;
  try { report = c.report ? JSON.parse(c.report) : null; } catch (_) { report = null; }
  return { ...c, report };
}

/* GET /?day= — état du jour (aujourd'hui par défaut). Sans « cash.view », aujourd'hui seulement. */
router.get('/', auth('cash.close', 'cash.view'), async (req, res) => {
  const today = localDate();
  let day = DATE_RE.test(req.query.day || '') ? req.query.day : today;
  if (!hasPermission(req.user.role, 'cash.view')) day = today;
  if (day > today) day = today;
  const closing = await closingView(await q1('SELECT * FROM cash_closings WHERE day = $1', [day]));
  const last = await lastClosedDay();
  const out = { day, today, last_closed: last, closing };
  if (!closing) {
    out.summary = summarize(day, await pending(day));
    out.can_close = !last || day > last;
    if (last && day <= last) out.reason = `Les journées jusqu'au ${last} sont déjà clôturées.`;
  }
  // Ce qui a été encaissé après la clôture de ce jour (ira dans la clôture suivante).
  if (closing) {
    const after = await q1(`SELECT COUNT(*)::int n, COALESCE(SUM(amount), 0)::int v FROM payments
      WHERE ${LOCAL_DAY('created_at')} = $1 AND (closing_day IS NULL OR closing_day > $1)`, [day]);
    out.after_close = after;
  }
  res.json(out);
});

/* GET /history?from&to — clôtures passées */
router.get('/history', auth('cash.view'), async (req, res) => {
  const d60 = new Date(); d60.setDate(d60.getDate() - 59);
  const from = DATE_RE.test(req.query.from || '') ? req.query.from : localDate(d60);
  const to = DATE_RE.test(req.query.to || '') ? req.query.to : localDate();
  res.json(await qAll(`SELECT id, day, reference, expected_cash, counted_cash, diff, cash_in, momo, expenses_cash,
      late_n, late_cash, note, created_at, created_by FROM cash_closings
    WHERE day BETWEEN $1 AND $2 ORDER BY day DESC`, [from, to]));
});

/* GET /:day/report — rapport figé d'une journée clôturée */
router.get('/report/:day', auth('cash.close', 'cash.view'), async (req, res) => {
  const day = req.params.day;
  if (!DATE_RE.test(day)) return fail(res, 'Date invalide');
  if (!hasPermission(req.user.role, 'cash.view') && day !== localDate()) return fail(res, 'Accès refusé', 403);
  const c = await closingView(await q1('SELECT * FROM cash_closings WHERE day = $1', [day]));
  if (!c) return fail(res, 'Journée non clôturée', 404);
  res.json(c);
});

/* POST /close { day?, counted_cash, note } — une seule clôture par jour, définitive. */
const isRealDay = (d) => { const t = Date.parse(d + 'T00:00:00Z'); return !isNaN(t) && new Date(t).toISOString().slice(0, 10) === d; };

router.post('/close', auth('cash.close'), async (req, res) => {
  const today = localDate();
  const canView = hasPermission(req.user.role, 'cash.view');
  const day = req.body?.day && canView ? String(req.body.day) : today;
  // Vraie date du calendrier (pas de 2026-11-31) : le jour sert à la référence du bordereau.
  if (!DATE_RE.test(day) || day > today || !isRealDay(day)) return fail(res, 'Date invalide');
  const raw = req.body?.counted_cash;
  const counted = Math.round(+raw);
  if (raw === '' || raw == null || !Number.isFinite(counted) || counted < 0 || counted > 1e9)
    return fail(res, 'Montant compté invalide');
  const note = String(req.body?.note || '').trim().slice(0, 300);

  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    // Une clôture à la fois (plusieurs postes, plusieurs instances).
    await db.query('SELECT pg_advisory_xact_lock(7270012)');
    const last = await lastClosedDay(db);
    if (last && day <= last) { await db.query('ROLLBACK'); return fail(res, last === day ? 'Cette journée est déjà clôturée' : `Les journées jusqu'au ${last} sont déjà clôturées`, 409); }
    const p = await pending(day, db);
    const s = summarize(day, p);
    const diff = counted - s.expected_cash;
    if (diff !== 0 && !note) { await db.query('ROLLBACK'); return fail(res, 'Écart de caisse : expliquez-le dans la remarque'); }
    const activity = await dayActivity(day, db);
    const shopName = await getS('shop_name').catch(() => '');
    const now = new Date().toISOString();
    const report = {
      shop: shopName || '', day, closed_at: now, closed_by: req.user.username,
      cash: { expected: s.expected_cash, counted, diff, note },
      payments: { n: s.n, cash: s.cash, momo: s.momo, total: s.cash + s.momo, byUser: s.byUser, late: s.late, cancelled: s.cancelled },
      expenses: { n: s.expenses_n, cash: s.expenses_cash, other: s.expenses_other, byCategory: activity.expensesByCategory },
      activity: { orders: activity.orders, delivered: activity.delivered, credit: activity.credit, readyWaiting: activity.readyWaiting },
    };
    const reference = closingReference(day);
    report.reference = reference;
    const { rows: [c] } = await db.query(`INSERT INTO cash_closings(day, expected_cash, counted_cash, diff, cash_in, momo,
        expenses_cash, late_n, late_cash, note, report, created_at, created_by, reference)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
      [day, s.expected_cash, counted, diff, s.cash, s.momo, s.expenses_cash, s.late.n, s.late.cash, note,
        JSON.stringify(report), now, req.user.username, reference]);
    if (p.payments.length) await db.query('UPDATE payments SET closing_day = $1 WHERE id = ANY($2::int[])', [day, p.payments.map(x => x.id)]);
    if (p.expenses.length) await db.query('UPDATE expenses SET closing_day = $1 WHERE id = ANY($2::int[])', [day, p.expenses.map(x => x.id)]);
    await db.query('COMMIT');
    logActivity(req.user, 'cash_close', 'cash', c.id,
      `${day} : attendu ${c.expected_cash} F, compté ${c.counted_cash} F, écart ${c.diff} F${note ? ' — ' + note : ''}`);
    res.json(await closingView(c));
  } catch (e) {
    await db.query('ROLLBACK').catch(() => {});
    if (e.code === '23505') return fail(res, 'Cette journée est déjà clôturée', 409);
    throw e;
  } finally {
    db.release();
  }
});

module.exports = router;
module.exports.isDayClosed = isDayClosed;
module.exports.lastClosedDay = lastClosedDay;
module.exports.pending = pending;
module.exports.summarize = summarize;
module.exports.normRef = normRef;
module.exports.LOCAL_DAY = LOCAL_DAY;
