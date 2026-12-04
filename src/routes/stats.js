const { Router } = require('../router');
const { q1, qAll } = require('../db');
const { fail, DATE_RE, localDate, APP_TZ, hasPermission } = require('../config');
const { auth } = require('../middleware');

const router = Router();

/* Découpage d'une période en jours, semaines (lundi → dimanche) ou mois.
   Travaille sur des dates 'YYYY-MM-DD' en UTC pour éviter tout décalage horaire. */
const GROUPS = ['day', 'week', 'month'];
const iso = (d) => d.toISOString().slice(0, 10);
const parseDay = (s) => new Date(s + 'T00:00:00Z');
function periodStart(day, group) {
  const d = parseDay(day);
  if (group === 'week') d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  if (group === 'month') d.setUTCDate(1);
  return iso(d);
}
function nextPeriod(start, group) {
  const d = parseDay(start);
  if (group === 'day') d.setUTCDate(d.getUTCDate() + 1);
  else if (group === 'week') d.setUTCDate(d.getUTCDate() + 7);
  else d.setUTCMonth(d.getUTCMonth() + 1);
  return iso(d);
}
function listPeriods(from, to, group) {
  const out = [];
  for (let k = periodStart(from, group); k <= to && out.length < 400; k = nextPeriod(k, group)) {
    const end = iso(new Date(parseDay(nextPeriod(k, group)).getTime() - 864e5));
    out.push({ key: k, from: k < from ? from : k, to: end > to ? to : end, n: 0, ca: 0, encaisse: 0, depenses: 0 });
  }
  return out;
}

/* GET /api/stats — dashboard */
router.get('/stats', auth('stats.view'), async (req, res) => {
  // Requêtes indépendantes lancées ensemble (avant : 16 requêtes l'une après
  // l'autre, dont une par jour pour le graphique des 7 derniers jours).
  const t = localDate();
  const week = [];
  for (let i = 6; i >= 0; i--) { const d = new Date(); d.setDate(d.getDate() - i); week.push(d); }
  const weekDays = week.map((d) => localDate(d));
  const tz = APP_TZ.replace(/'/g, '');
  const [counts, dueR, caRows, byStatus, paidToday, readyList] = await Promise.all([
    q1(`SELECT
        COALESCE(SUM(total) FILTER (WHERE day=$1 AND status!='annule' AND kind<>'dette'),0)::int ca,
        (COUNT(*) FILTER (WHERE day=$1 AND status!='annule' AND kind<>'dette'))::int n,
        (COUNT(*) FILTER (WHERE status IN ('depose','traitement')))::int pending,
        (COUNT(*) FILTER (WHERE status='pret'))::int ready,
        (COUNT(*) FILTER (WHERE status IN ('depose','traitement','pret') AND promise_date IS NOT NULL AND promise_date<$1))::int late
      FROM orders`, [t]),
    q1(`SELECT COALESCE(SUM(o.total - COALESCE(p.t,0)),0)::int v, COUNT(*)::int n
      FROM orders o LEFT JOIN (SELECT order_id, SUM(amount) t FROM payments GROUP BY order_id) p ON p.order_id=o.id
      WHERE o.status!='annule' AND o.total > COALESCE(p.t,0)`),
    qAll(`SELECT day, COALESCE(SUM(total),0)::int ca FROM orders WHERE day = ANY($1) AND status!='annule' AND kind<>'dette' GROUP BY day`, [weekDays]),
    qAll("SELECT status, COUNT(*)::int n FROM orders WHERE kind<>'dette' GROUP BY status"),
    // Tableau de bord : argent réellement reçu aujourd'hui (date du paiement, heure
    // de Kribi), par mode, et les commandes prêtes qui attendent leur client.
    qAll(`SELECT p.method, COALESCE(SUM(p.amount),0)::int v, COUNT(*)::int n FROM payments p
      JOIN orders o ON o.id=p.order_id
      WHERE to_char(p.created_at::timestamptz AT TIME ZONE '${tz}', 'YYYY-MM-DD')=$1 AND o.status!='annule'
      GROUP BY p.method`, [t]),
    qAll(`SELECT id, code, client_name, total, promise_date, day FROM orders
      WHERE status='pret' ORDER BY day ASC, id ASC LIMIT 6`),
  ]);
  const caByDay = Object.fromEntries(caRows.map((r) => [r.day, r.ca]));
  const days = week.map((d, i) => ({ label: d.toLocaleDateString('fr-FR', { weekday: 'short', timeZone: APP_TZ }), day: weekDays[i], ca: caByDay[weekDays[i]] || 0 }));
  res.json({ today: { ca: counts.ca, n: counts.n }, pending: counts.pending, ready: counts.ready, late: counts.late,
    due: dueR, days, byStatus, paidToday, readyList });
});

/* GET /api/late-orders */
router.get('/late-orders', auth('stats.view'), async (req, res) => {
  const t = localDate();
  const rows = await qAll(`
    SELECT o.id, o.code, o.client_name, o.phone, o.status, o.promise_date, o.day,
      ($2::date - o.promise_date::date) AS days_late
    FROM orders o
    WHERE o.status IN ('depose','traitement','pret')
      AND o.promise_date IS NOT NULL AND o.promise_date < $1
    ORDER BY o.promise_date ASC LIMIT 50`, [t, t]);
  res.json(rows);
});

/* GET /api/reports */
router.get('/reports', auth('reports.view'), async (req, res) => {
  const d30 = new Date(); d30.setDate(d30.getDate() - 29);
  const from = DATE_RE.test(req.query.from || '') ? req.query.from : localDate(d30);
  const to = DATE_RE.test(req.query.to || '') ? req.query.to : localDate();
  // Les dettes antérieures (cahiers) ne sont pas des ventes de la période.
  const rows = await qAll("SELECT * FROM orders WHERE day BETWEEN $1 AND $2 AND status!='annule' AND kind<>'dette'", [from, to]);
  for (const o of rows) { if (o.items && typeof o.items === 'string') o.items = JSON.parse(o.items); o.weight = o.weight ? Number(o.weight) : null; }
  const ca = rows.reduce((s, o) => s + o.total, 0);
  const byDay = {}, byPay = {}, top = {};
  let kg = 0, caKilo = 0, discounts = 0;
  for (const o of rows) {
    byDay[o.day] = (byDay[o.day] || 0) + o.total;
    byPay[o.payment_mode] = (byPay[o.payment_mode] || 0) + o.total;
    discounts += o.discount;
    if (o.type === 'kilo') { kg += o.weight || 0; caKilo += o.total; }
    else if (o.items) o.items.forEach(i => {
      const x = top[i.name] || (top[i.name] = { name: i.name, qty: 0, ca: 0 });
      x.qty += i.qty; x.ca += i.price * i.qty;
    });
  }
  const credits = await qAll(`SELECT o.*, COALESCE(p.t,0)::int paid_total
    FROM orders o LEFT JOIN (SELECT order_id, SUM(amount) t FROM payments GROUP BY order_id) p ON p.order_id=o.id
    WHERE o.status!='annule' AND o.total > COALESCE(p.t,0) ORDER BY o.id`);
  for (const c of credits) { c.balance = c.total - c.paid_total; if (c.items && typeof c.items === 'string') c.items = JSON.parse(c.items); }
  const cancelled = await q1("SELECT COUNT(*)::int n, COALESCE(SUM(total),0)::int v FROM orders WHERE day BETWEEN $1 AND $2 AND status='annule' AND kind<>'dette'", [from, to]);
  // Encaissements = paiements REÇUS pendant la période (date du paiement à
  // l'heure de Kribi). Avant, on prenait les paiements des commandes créées
  // dans la période : un solde réglé aujourd'hui pour une commande du mois
  // dernier n'apparaissait pas dans les encaissements du jour.
  const tz = APP_TZ.replace(/'/g, '');
  const encaissements = await q1(`SELECT COALESCE(SUM(p.amount),0)::int total FROM payments p
    JOIN orders o ON o.id=p.order_id
    WHERE to_char(p.created_at::timestamptz AT TIME ZONE '${tz}', 'YYYY-MM-DD') BETWEEN $1 AND $2
      AND o.status!='annule'`, [from, to]);
  // Part des encaissements qui solde des dettes antérieures (cahiers).
  const debtsCollected = await q1(`SELECT COALESCE(SUM(p.amount),0)::int total FROM payments p
    JOIN orders o ON o.id=p.order_id
    WHERE to_char(p.created_at::timestamptz AT TIME ZONE '${tz}', 'YYYY-MM-DD') BETWEEN $1 AND $2
      AND o.status!='annule' AND o.kind='dette'`, [from, to]);
  // P4.1 — dépenses de la période, visibles seulement avec le droit correspondant.
  const expenses = hasPermission(req.user.role, 'expenses.view')
    ? (await q1('SELECT COALESCE(SUM(amount),0)::int total FROM expenses WHERE deleted_at IS NULL AND day BETWEEN $1 AND $2', [from, to])).total
    : null;
  // Ventes par jour / semaine / mois (?group=day|week|month), toutes les périodes
  // de l'intervalle, même vides, pour que le tableau n'ait pas de trou.
  const group = GROUPS.includes(req.query.group) ? req.query.group : 'day';
  const periods = listPeriods(from, to, group);
  const idx = Object.fromEntries(periods.map((p, i) => [p.key, i]));
  // Encaissé par période = paiements reçus dans la période (même règle que le total).
  for (const o of rows) {
    const p = periods[idx[periodStart(o.day, group)]];
    if (!p) continue;
    p.n++; p.ca += o.total;
  }
  const paidByDay = await qAll(`SELECT to_char(p.created_at::timestamptz AT TIME ZONE '${tz}', 'YYYY-MM-DD') d, SUM(p.amount)::int v
    FROM payments p JOIN orders o ON o.id=p.order_id
    WHERE to_char(p.created_at::timestamptz AT TIME ZONE '${tz}', 'YYYY-MM-DD') BETWEEN $1 AND $2 AND o.status!='annule'
    GROUP BY 1`, [from, to]);
  for (const r of paidByDay) { const p = periods[idx[periodStart(r.d, group)]]; if (p) p.encaisse += r.v; }
  if (expenses !== null) {
    const ex = await qAll('SELECT day, SUM(amount)::int v FROM expenses WHERE deleted_at IS NULL AND day BETWEEN $1 AND $2 GROUP BY day', [from, to]);
    for (const e of ex) { const p = periods[idx[periodStart(e.day, group)]]; if (p) p.depenses += e.v; }
  }
  // Clôture : combien de jours de la période (jusqu'à aujourd'hui) sont clôturés.
  const lastDay = to < localDate() ? to : localDate();
  const ofDays = from <= lastDay ? Math.round((Date.parse(lastDay) - Date.parse(from)) / 864e5) + 1 : 0;
  const closedN = (await q1('SELECT COUNT(*)::int n FROM cash_closings WHERE day BETWEEN $1 AND $2', [from, lastDay])).n;
  res.json({
    closed: { n: closedN, of: ofDays },
    from, to, group, periods, ca, expenses, n: rows.length, avg: rows.length ? Math.round(ca / rows.length) : 0,
    kg: Math.round(kg * 100) / 100, caKilo, discounts, encaissements: encaissements.total, debts_collected: debtsCollected.total,
    byDay: Object.entries(byDay).sort().map(([day, v]) => ({ day, v })),
    byPay, top: Object.values(top).sort((a, b) => b.qty - a.qty).slice(0, 10), credits, cancelled
  });
});

module.exports = router;
