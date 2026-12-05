// Onglet Finances : tableau de bord de l'argent de la boutique, et versements.
//
// Circuit de l'argent (demande d'Obam, 05/12/2026) :
//   1. la caisse clôture sa journée : la clôture porte une référence
//      (CL-AAMMJJ-XXX) imprimée sur le bordereau de versement ;
//   2. elle remet l'argent compté et le bordereau au superviseur ou au gérant ;
//   3. celui-ci saisit la référence du bordereau, vérifie la clôture affichée,
//      indique le montant reçu et valide : l'argent entre dans la caisse de la
//      comptabilité. Un versement par clôture, daté du jour de la remise.
//
// Espèces encore à la boutique = espèces des clôtures pas encore versées
//   + espèces reçues depuis la dernière clôture (moins les dépenses en espèces).
const { Router } = require('../router');
const { pool, q1, qAll } = require('../db');
const { fail, DATE_RE, localDate } = require('../config');
const { logActivity } = require('../helpers');
const { auth } = require('../middleware');
const { pending, summarize, lastClosedDay, normRef, LOCAL_DAY } = require('./cash');

const router = Router();
const MAX_AMOUNT = 100_000_000;
const DESTINATION = 'Caisse comptabilité';
const LATE_DAYS = 1; // une clôture non versée le lendemain est signalée en retard

const CA_SQL = `COALESCE(SUM(total) FILTER (WHERE status <> 'annule' AND kind <> 'dette'), 0)::bigint`;

/* Jour du dernier versement saisi avant le bordereau (05/12, sans closing_id) :
   les clôtures jusqu'à ce jour ont été versées par l'ancien circuit. On ne sait
   pas laquelle correspond à quel versement, donc on ne les propose plus au
   versement (sinon elles seraient versées deux fois). Leur argent reste compté
   dans le total à verser via la soustraction des anciens versements. */
const LEGACY_CUTOFF = `COALESCE((SELECT MAX(day) FROM cash_deposits WHERE deleted_at IS NULL AND closing_id IS NULL), '')`;
const UNLINKED = `NOT EXISTS (SELECT 1 FROM cash_deposits d WHERE d.closing_id = c.id AND d.deleted_at IS NULL)`;

/* Clôtures à verser : sans versement rattaché, avec des espèces (une clôture à
   0 F n'a rien à remettre), postérieures aux anciens versements. */
const pendingClosings = (db = pool) => db.query(`SELECT c.id, c.day, c.reference, c.counted_cash, c.momo, c.diff, c.created_by, c.created_at
    FROM cash_closings c
    WHERE ${UNLINKED} AND c.counted_cash > 0 AND c.day > ${LEGACY_CUTOFF}
    ORDER BY c.day`).then(r => r.rows);

/* Pourquoi une clôture ne peut pas recevoir de versement (null si elle le peut). */
const notDepositable = (c, cutoff) =>
  !(c.counted_cash > 0) ? 'Clôture sans espèces : il n\'y a rien à verser.'
  : cutoff && c.day <= cutoff ? `Clôture du ${c.day} antérieure au bordereau : elle a été réglée par un versement saisi avant le 05/12.`
  : null;

/* GET /?from&to — tableau de bord + clôtures et versements de la période (30 jours par défaut). */
router.get('/', auth('finances.view'), async (req, res) => {
  const today = localDate();
  const d30 = new Date(); d30.setDate(d30.getDate() - 29);
  const from = DATE_RE.test(req.query.from || '') ? req.query.from : localDate(d30);
  const to = DATE_RE.test(req.query.to || '') ? req.query.to : today;
  if (from > to) return fail(res, 'Période invalide');
  const month = today.slice(0, 7) + '-01';

  const [ca, paid, open, waiting, legacy, closings, deposits, last] = await Promise.all([
    q1(`SELECT ${CA_SQL.replace("status <> 'annule'", "day = $1 AND status <> 'annule'")} ca_today,
        ${CA_SQL.replace("status <> 'annule'", "day >= $2 AND status <> 'annule'")} ca_month,
        ${CA_SQL.replace("status <> 'annule'", "day BETWEEN $3 AND $4 AND status <> 'annule'")} ca_period,
        ${CA_SQL} ca_total,
        COUNT(*) FILTER (WHERE day = $1 AND status <> 'annule' AND kind <> 'dette')::int today_n
      FROM orders`, [today, month, from, to]),
    q1(`SELECT COALESCE(SUM(amount) FILTER (WHERE method = 'Espèces'), 0)::int cash,
        COALESCE(SUM(amount) FILTER (WHERE method <> 'Espèces'), 0)::int momo
      FROM payments WHERE ${LOCAL_DAY('created_at')} = $1`, [today]),
    pending(today).then(p => summarize(today, p)),
    pendingClosings(),
    q1(`SELECT COALESCE(SUM(amount), 0)::int v, COUNT(*)::int n,
        (SELECT COALESCE(SUM(counted_cash), 0)::int FROM cash_closings c WHERE ${UNLINKED} AND c.day <= ${LEGACY_CUTOFF}) old_counted
      FROM cash_deposits WHERE deleted_at IS NULL AND closing_id IS NULL`),
    qAll(`SELECT c.id, c.day, c.reference, c.expected_cash, c.counted_cash, c.diff, c.cash_in, c.momo, c.expenses_cash,
        c.note, c.created_at, c.created_by, d.id deposit_id, d.amount deposited, d.day deposit_day, d.created_by deposit_by,
        (d.id IS NULL AND c.day <= ${LEGACY_CUTOFF}) legacy
      FROM cash_closings c LEFT JOIN cash_deposits d ON d.closing_id = c.id AND d.deleted_at IS NULL
      WHERE c.day BETWEEN $1 AND $2 ORDER BY c.day DESC`, [from, to]),
    qAll(`SELECT d.id, d.day, d.amount, d.destination, d.note, d.created_at, d.created_by,
        c.day closing_day, c.reference, c.counted_cash, c.created_by closed_by
      FROM cash_deposits d LEFT JOIN cash_closings c ON c.id = d.closing_id
      WHERE d.deleted_at IS NULL AND d.day BETWEEN $1 AND $2 ORDER BY d.day DESC, d.id DESC`, [from, to]),
    lastClosedDay(),
  ]);

  const lateLimit = new Date(); lateLimit.setDate(lateLimit.getDate() - LATE_DAYS);
  const lateDay = localDate(lateLimit);
  // Anciens versements saisis sans bordereau (avant le 05/12) : ils soldent les clôtures de
  // l'ancien circuit ; ce qu'il en manque (ou ce qu'ils ont versé en trop) reste dans le total.
  const waitingCash = Math.max(0, waiting.reduce((s, c) => s + c.counted_cash, 0) + legacy.old_counted - legacy.v);
  const sum = (rows, k) => rows.reduce((s, r) => s + (r[k] || 0), 0);
  res.json({
    today, from, to, last_closed: last,
    ca: { today: Number(ca.ca_today), today_n: ca.today_n, month: Number(ca.ca_month), period: Number(ca.ca_period), total: Number(ca.ca_total) },
    paid_today: paid,
    open: { cash_in: open.cash, expenses_cash: open.expenses_cash, expected: open.expected_cash, momo: open.momo },
    to_deposit: {
      n: waiting.length, cash: waitingCash,
      late_n: waiting.filter(c => c.day < lateDay).length,
      closings: waiting.map(c => ({ ...c, late: c.day < lateDay })),
    },
    in_shop: waitingCash + open.expected_cash,
    period: {
      closings_n: closings.length, cash_in: sum(closings, 'cash_in'), momo: sum(closings, 'momo'),
      counted: sum(closings, 'counted_cash'), diff: sum(closings, 'diff'),
      deposits: sum(deposits, 'amount'), deposits_n: deposits.length,
    },
    closings, deposits, destination: DESTINATION,
  });
});

/* GET /closing?ref= — clôture correspondant à la référence d'un bordereau. */
router.get('/closing', auth('deposits.manage'), async (req, res) => {
  const ref = normRef(req.query.ref);
  if (ref.length < 6) return fail(res, 'Référence du bordereau requise');
  const c = await q1(`SELECT c.id, c.day, c.reference, c.expected_cash, c.counted_cash, c.diff, c.momo, c.note, c.created_by, c.created_at,
      d.id deposit_id, d.amount deposited, d.day deposit_day, d.created_by deposit_by, ${LEGACY_CUTOFF} cutoff
    FROM cash_closings c LEFT JOIN cash_deposits d ON d.closing_id = c.id AND d.deleted_at IS NULL
    WHERE regexp_replace(upper(c.reference), '[^A-Z0-9]', '', 'g') = $1`, [ref]);
  if (!c) return fail(res, 'Aucune clôture avec cette référence. Vérifiez le bordereau.', 404);
  const { cutoff, ...row } = c;
  res.json({ ...row, blocked: row.deposit_id ? null : notDepositable(row, cutoff) });
});

/* POST /deposits { reference, amount, note? } — versement d'une clôture à la caisse comptabilité. */
router.post('/deposits', auth('deposits.manage'), async (req, res) => {
  const b = req.body || {};
  const ref = normRef(b.reference);
  const amount = Math.round(+b.amount);
  const note = String(b.note || '').trim().slice(0, 300);
  if (ref.length < 6) return fail(res, 'Saisissez la référence du bordereau de clôture');
  if (!(amount > 0) || amount > MAX_AMOUNT) return fail(res, 'Montant invalide');

  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    await db.query('SELECT pg_advisory_xact_lock(7270012)');
    const { rows: [c] } = await db.query(`SELECT id, day, reference, counted_cash, created_by, ${LEGACY_CUTOFF} cutoff FROM cash_closings
      WHERE regexp_replace(upper(reference), '[^A-Z0-9]', '', 'g') = $1`, [ref]);
    if (!c) { await db.query('ROLLBACK'); return fail(res, 'Aucune clôture avec cette référence. Vérifiez le bordereau.', 404); }
    const { rows: [dup] } = await db.query('SELECT day, created_by FROM cash_deposits WHERE closing_id = $1 AND deleted_at IS NULL', [c.id]);
    if (dup) { await db.query('ROLLBACK'); return fail(res, `La clôture du ${c.day} a déjà été versée le ${dup.day} (validé par ${dup.created_by})`, 409); }
    const blocked = notDepositable(c, c.cutoff);
    if (blocked) { await db.query('ROLLBACK'); return fail(res, blocked, 409); }
    if (amount !== c.counted_cash && !note) {
      await db.query('ROLLBACK');
      return fail(res, `Le bordereau indique ${c.counted_cash.toLocaleString('fr-FR')} F : expliquez la différence dans la remarque`);
    }
    const { rows: [d] } = await db.query(`INSERT INTO cash_deposits(day, amount, destination, reference, note, created_at, created_by, closing_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [localDate(), amount, DESTINATION, c.reference, note, new Date().toISOString(), req.user.username, c.id]);
    await db.query('COMMIT');
    const gap = amount - c.counted_cash;
    logActivity(req.user, 'create_deposit', 'deposit', d.id,
      `${c.reference} (clôture du ${c.day} par ${c.created_by}) : ${amount} F reçus${gap ? `, écart ${gap > 0 ? '+' : ''}${gap} F — ${note}` : ''}`);
    res.json({ ...d, closing_day: c.day, counted_cash: c.counted_cash });
  } catch (e) {
    await db.query('ROLLBACK').catch(() => {});
    if (e.code === '23505') return fail(res, 'Cette clôture a déjà été versée', 409);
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
  logActivity(req.user, 'delete_deposit', 'deposit', d.id, `${d.reference || ''} ${d.amount} F (validé par ${d.created_by} le ${d.day})`);
  res.json({ ok: true });
});

module.exports = router;
