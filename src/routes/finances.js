// Onglet Finances : où est l'argent de la boutique.
//
// Espèces en caisse = argent des clôtures pas encore versé
//                   + espèces encaissées depuis la dernière clôture (moins les dépenses en espèces).
// L'argent d'une clôture est celui qui a été COMPTÉ (counted_cash), pas l'attendu :
// l'écart éventuel est déjà expliqué dans la clôture.
// Un versement (banque, gérant…) se prend sur l'argent clôturé : on clôture
// la journée, puis on verse. Ainsi une clôture n'a jamais d'écart à cause
// d'un versement et le solde ne compte jamais deux fois le même billet.
const { Router } = require('../router');
const { pool, q1, qAll } = require('../db');
const { fail, DATE_RE, localDate, DEPOSIT_DESTINATIONS } = require('../config');
const { logActivity } = require('../helpers');
const { auth } = require('../middleware');
const { pending, summarize, lastClosedDay } = require('./cash');

const router = Router();
const MAX_AMOUNT = 100_000_000;

/* Argent clôturé et pas encore versé. `db` : client d'une transaction en cours. */
async function closedNotDeposited(db) {
  const run = (s) => (db ? db.query(s) : pool.query(s)).then(r => r.rows[0]);
  const c = await run('SELECT COALESCE(SUM(counted_cash), 0)::bigint v, COUNT(*)::int n FROM cash_closings');
  const d = await run('SELECT COALESCE(SUM(amount), 0)::bigint v FROM cash_deposits WHERE deleted_at IS NULL');
  return { counted: Number(c.v), closings: c.n, deposited: Number(d.v), available: Number(c.v) - Number(d.v) };
}

/* GET /?from&to — position de caisse + clôtures et versements de la période (30 jours par défaut). */
router.get('/', auth('finances.view'), async (req, res) => {
  const today = localDate();
  const d30 = new Date(); d30.setDate(d30.getDate() - 29);
  const from = DATE_RE.test(req.query.from || '') ? req.query.from : localDate(d30);
  const to = DATE_RE.test(req.query.to || '') ? req.query.to : today;
  if (from > to) return fail(res, 'Période invalide');

  const safe = await closedNotDeposited();
  const open = summarize(today, await pending(today));
  const closings = await qAll(`SELECT id, day, expected_cash, counted_cash, diff, cash_in, momo, expenses_cash,
      note, created_at, created_by FROM cash_closings WHERE day BETWEEN $1 AND $2 ORDER BY day DESC`, [from, to]);
  const deposits = await qAll(`SELECT id, day, amount, destination, reference, note, created_at, created_by
      FROM cash_deposits WHERE deleted_at IS NULL AND day BETWEEN $1 AND $2 ORDER BY day DESC, id DESC`, [from, to]);
  const sum = (rows, k) => rows.reduce((s, r) => s + (r[k] || 0), 0);
  res.json({
    today, from, to,
    last_closed: await lastClosedDay(),
    cash: {
      closed_available: safe.available,   // clôturé, pas encore versé
      open_cash_in: open.cash,            // espèces reçues depuis la dernière clôture
      open_expenses_cash: open.expenses_cash,
      open_expected: open.expected_cash,
      open_momo: open.momo,
      in_till: safe.available + open.expected_cash,
      deposited_total: safe.deposited,
    },
    period: {
      closings_n: closings.length,
      cash_in: sum(closings, 'cash_in'), momo: sum(closings, 'momo'),
      expenses_cash: sum(closings, 'expenses_cash'),
      counted: sum(closings, 'counted_cash'), diff: sum(closings, 'diff'),
      deposits: sum(deposits, 'amount'), deposits_n: deposits.length,
    },
    closings, deposits,
    destinations: DEPOSIT_DESTINATIONS,
  });
});

/* POST /deposits { amount, destination, reference?, note? } — versement du jour. */
router.post('/deposits', auth('deposits.manage'), async (req, res) => {
  const b = req.body || {};
  const amount = Math.round(+b.amount);
  const destination = String(b.destination || '');
  const reference = String(b.reference || '').trim().slice(0, 100);
  const note = String(b.note || '').trim().slice(0, 300);
  if (!(amount > 0) || amount > MAX_AMOUNT) return fail(res, 'Montant invalide');
  if (!DEPOSIT_DESTINATIONS.includes(destination)) return fail(res, 'Destination invalide');
  if (destination === 'Autre' && !note) return fail(res, 'Précisez où va l\'argent dans la remarque');

  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    // Même verrou que la clôture : un versement ne croise ni une clôture ni un autre versement.
    await db.query('SELECT pg_advisory_xact_lock(7270012)');
    const safe = await closedNotDeposited(db);
    if (amount > safe.available) {
      await db.query('ROLLBACK');
      return fail(res, safe.available > 0
        ? `Il n'y a que ${safe.available.toLocaleString('fr-FR')} F d'argent clôturé à verser. Clôturez d'abord la journée pour verser l'argent du jour.`
        : 'Aucun argent clôturé à verser. Clôturez d\'abord la journée.', 409);
    }
    const { rows: [d] } = await db.query(`INSERT INTO cash_deposits(day, amount, destination, reference, note, created_at, created_by)
      VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [localDate(), amount, destination, reference, note, new Date().toISOString(), req.user.username]);
    await db.query('COMMIT');
    logActivity(req.user, 'create_deposit', 'deposit', d.id, `${d.amount} F → ${d.destination}${reference ? ' (réf. ' + reference + ')' : ''}`);
    res.json(d);
  } catch (e) {
    await db.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    db.release();
  }
});

/* DELETE /deposits/:id — annulation (la ligne reste, marquée annulée) */
router.delete('/deposits/:id', auth('deposits.manage'), async (req, res) => {
  const d = await q1(`UPDATE cash_deposits SET deleted_at=$1, deleted_by=$2
    WHERE id=$3 AND deleted_at IS NULL RETURNING *`, [new Date().toISOString(), req.user.username, +req.params.id || 0]);
  if (!d) return fail(res, 'Versement introuvable', 404);
  logActivity(req.user, 'delete_deposit', 'deposit', d.id, `${d.amount} F → ${d.destination} (saisi par ${d.created_by} le ${d.day})`);
  res.json({ ok: true });
});

module.exports = router;
