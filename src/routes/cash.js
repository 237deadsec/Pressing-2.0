// P4.0 — clôture de caisse journalière.
// Ce qui est attendu en caisse un jour donné = paiements reçus CE jour-là
// (date du paiement, à l'heure de Kribi, pas date de la commande) moins les
// dépenses payées en espèces ce jour-là. Le gérant ou le caissier saisit ce
// qu'il a compté ; l'écart est enregistré et ne peut plus être modifié.
const { Router } = require('../router');
const { q1, qAll } = require('../db');
const { fail, DATE_RE, localDate, APP_TZ, hasPermission } = require('../config');
const { logActivity } = require('../helpers');
const { auth } = require('../middleware');

const router = Router();

// Date locale (Kribi) d'un horodatage ISO UTC stocké en TEXT.
const LOCAL_DAY = (col) => `to_char((${col})::timestamptz AT TIME ZONE '${APP_TZ.replace(/'/g, '')}', 'YYYY-MM-DD')`;

async function daySummary(day) {
  const byUser = await qAll(`SELECT p.created_by AS user,
      COALESCE(SUM(p.amount) FILTER (WHERE p.method='Espèces'),0)::int cash,
      COALESCE(SUM(p.amount) FILTER (WHERE p.method='Mobile Money'),0)::int momo,
      COUNT(*)::int n
    FROM payments p WHERE ${LOCAL_DAY('p.created_at')} = $1
    GROUP BY p.created_by ORDER BY p.created_by`, [day]);
  const cancelled = await q1(`SELECT COALESCE(SUM(p.amount),0)::int v, COUNT(*)::int n
    FROM payments p JOIN orders o ON o.id=p.order_id
    WHERE ${LOCAL_DAY('p.created_at')} = $1 AND o.status='annule'`, [day]);
  const exp = await q1(`SELECT
      COALESCE(SUM(amount) FILTER (WHERE method='Espèces'),0)::int cash,
      COALESCE(SUM(amount) FILTER (WHERE method<>'Espèces'),0)::int other
    FROM expenses WHERE deleted_at IS NULL AND day=$1`, [day]);
  const cash = byUser.reduce((s, u) => s + u.cash, 0);
  const momo = byUser.reduce((s, u) => s + u.momo, 0);
  const closing = await q1('SELECT * FROM cash_closings WHERE day=$1', [day]);
  return {
    day, byUser, cash, momo, cancelled,
    expenses_cash: exp.cash, expenses_other: exp.other,
    expected_cash: cash - exp.cash,
    closing,
  };
}

/* GET /?day= — état de la caisse d'un jour (aujourd'hui par défaut).
   Sans « cash.view », seulement aujourd'hui. */
router.get('/', auth('cash.close', 'cash.view'), async (req, res) => {
  const today = localDate();
  let day = DATE_RE.test(req.query.day || '') ? req.query.day : today;
  if (!hasPermission(req.user.role, 'cash.view')) day = today;
  res.json(await daySummary(day));
});

/* GET /history?from&to — clôtures passées */
router.get('/history', auth('cash.view'), async (req, res) => {
  const d30 = new Date(); d30.setDate(d30.getDate() - 29);
  const from = DATE_RE.test(req.query.from || '') ? req.query.from : localDate(d30);
  const to = DATE_RE.test(req.query.to || '') ? req.query.to : localDate();
  res.json(await qAll('SELECT * FROM cash_closings WHERE day BETWEEN $1 AND $2 ORDER BY day DESC', [from, to]));
});

/* POST /close { day?, counted_cash, note } — une seule clôture par jour, définitive */
router.post('/close', auth('cash.close'), async (req, res) => {
  const today = localDate();
  const day = req.body?.day && hasPermission(req.user.role, 'cash.view') ? req.body.day : today;
  if (!DATE_RE.test(day) || day > today) return fail(res, 'Date invalide');
  const counted = Math.round(+req.body?.counted_cash);
  if (!Number.isFinite(counted) || counted < 0 || req.body?.counted_cash === '' || req.body?.counted_cash == null)
    return fail(res, 'Montant compté invalide');
  const note = String(req.body?.note || '').trim().slice(0, 300);
  const s = await daySummary(day);
  const diff = counted - s.expected_cash;
  if (diff !== 0 && !note) return fail(res, 'Écart de caisse : expliquez-le dans la remarque');
  const c = await q1(`INSERT INTO cash_closings(day,expected_cash,counted_cash,diff,momo,expenses_cash,note,created_at,created_by)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (day) DO NOTHING RETURNING *`,
    [day, s.expected_cash, counted, diff, s.momo, s.expenses_cash, note, new Date().toISOString(), req.user.username]);
  if (!c) return fail(res, 'Cette journée est déjà clôturée', 409);
  logActivity(req.user, 'cash_close', 'cash', c.id,
    `${day} : attendu ${c.expected_cash} F, compté ${c.counted_cash} F, écart ${c.diff} F${note ? ' — ' + note : ''}`);
  res.json(c);
});

module.exports = router;
