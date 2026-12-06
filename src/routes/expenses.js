// P4.1 — dépenses de la boutique (produits, électricité, loyer…).
const { Router } = require('../router');
const { q1, qAll } = require('../db');
const { fail, DATE_RE, localDate, hasPermission, EXPENSE_CATEGORIES, EXPENSE_METHODS } = require('../config');
const { logActivity } = require('../helpers');
const { auth } = require('../middleware');
const { lastClosedDay } = require('./cash');

const router = Router();

const MAX_AMOUNT = 100_000_000; // garde-fou contre une faute de frappe (zéros en trop)

/* GET /meta — listes de choix pour le formulaire */
router.get('/meta', auth('expenses.view', 'expenses.create'), (req, res) => {
  res.json({ categories: EXPENSE_CATEGORIES, methods: EXPENSE_METHODS });
});

/* GET /?from&to — dépenses de la période (30 derniers jours par défaut).
   Sans « expenses.view » (caissier), on ne voit que ses propres saisies du
   jour : de quoi vérifier ce qu'on vient d'entrer, sans lire toute la caisse. */
router.get('/', auth('expenses.view', 'expenses.create'), async (req, res) => {
  const canView = hasPermission(req.user.role, 'expenses.view');
  const d30 = new Date(); d30.setDate(d30.getDate() - 29);
  let from = DATE_RE.test(req.query.from || '') ? req.query.from : localDate(d30);
  let to = DATE_RE.test(req.query.to || '') ? req.query.to : localDate();
  const params = [from, to];
  let where = 'deleted_at IS NULL AND day BETWEEN $1 AND $2';
  if (!canView) {
    from = to = localDate();
    params.splice(0, 2, from, to);
    where += ' AND created_by = $3';
    params.push(req.user.username);
  }
  const rows = await qAll(`SELECT * FROM expenses WHERE ${where} ORDER BY day DESC, id DESC`, params);
  const total = rows.reduce((s, e) => s + e.amount, 0);
  const byCategory = {};
  for (const e of rows) byCategory[e.category] = (byCategory[e.category] || 0) + e.amount;
  res.json({ from, to, rows, total, byCategory, limited: !canView });
});

/* Nouvelle dépense. Partagée avec la synchronisation hors ligne : off.uuid
   empêche le doublon, off.at donne le jour réel de la dépense. Une dépense
   d'un jour déjà clôturé est inscrite aujourd'hui, avec un avertissement
   (le rapport de la journée clôturée reste figé). */
async function createExpense(user, b, off = {}) {
  const { OpError, offlineTime, UUID_RE } = require('./orders');
  const label = String(b.label || '').trim().slice(0, 200);
  const amount = Math.round(+b.amount);
  const uuid = UUID_RE.test(off.uuid || '') ? off.uuid : null;
  if (uuid) {
    const ex = await q1('SELECT * FROM expenses WHERE client_uuid=$1', [uuid]);
    if (ex) return { expense: ex, duplicate: true, warnings: [] };
  }
  const warnings = [];
  const at = off.at ? offlineTime(off.at) : null;
  if (off.at && !at) throw new OpError('Date de la dépense invalide : ni dans le futur, ni plus de 7 jours en arrière');
  const canBackdate = hasPermission(user.role, 'expenses.manage');
  let day = at ? localDate(at) : (b.day && canBackdate ? b.day : localDate());
  let finalLabel = label;
  if (!EXPENSE_CATEGORIES.includes(b.category)) throw new OpError('Catégorie invalide');
  if (!EXPENSE_METHODS.includes(b.method)) throw new OpError('Mode de paiement invalide');
  if (!label) throw new OpError('Libellé requis');
  if (!(amount > 0) || amount > MAX_AMOUNT) throw new OpError('Montant invalide');
  if (!DATE_RE.test(day) || day > localDate()) throw new OpError('Date invalide');
  // Journée clôturée : on n'antidate plus dedans (son rapport est figé).
  const last = await lastClosedDay();
  if (day < localDate() && last && day <= last) {
    if (!at) throw new OpError(`Journée du ${day} clôturée : impossible d'y ajouter une dépense`, 409);
    warnings.push(`Dépense du ${day}, journée déjà clôturée : inscrite aujourd'hui`);
    finalLabel = `${label} (dépense du ${day})`.slice(0, 200);
    day = localDate();
  }
  let e;
  try {
    e = await q1(`INSERT INTO expenses(day,category,label,amount,method,created_at,created_by,client_uuid)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [day, b.category, finalLabel, amount, b.method, new Date().toISOString(), user.username, uuid]);
  } catch (err) {
    if (err.code === '23505' && uuid) return { expense: await q1('SELECT * FROM expenses WHERE client_uuid=$1', [uuid]), duplicate: true, warnings: [] };
    throw err;
  }
  logActivity(user, 'create_expense', 'expense', e.id, `${e.category} — ${e.label} : ${e.amount} F${at ? ' (saisi hors ligne)' : ''}`);
  return { expense: e, duplicate: false, warnings };
}

router.post('/', auth('expenses.create'), async (req, res) => {
  const { OpError } = require('./orders');
  try {
    res.json((await createExpense(req.user, req.body || {}, { uuid: req.body?.client_uuid })).expense);
  } catch (e) {
    if (e instanceof OpError) return fail(res, e.message, e.status);
    throw e;
  }
});

/* DELETE /:id — annulation (la ligne reste en base, marquée supprimée) */
router.delete('/:id', auth('expenses.manage'), async (req, res) => {
  const cur = await q1('SELECT closing_day FROM expenses WHERE id=$1', [+req.params.id]);
  if (cur && cur.closing_day) return fail(res, `Dépense incluse dans la clôture du ${cur.closing_day} : elle ne peut plus être annulée`, 409);
  const e = await q1(`UPDATE expenses SET deleted_at=$1, deleted_by=$2
    WHERE id=$3 AND deleted_at IS NULL AND closing_day IS NULL RETURNING *`,
    [new Date().toISOString(), req.user.username, +req.params.id]);
  if (!e) return fail(res, 'Dépense introuvable', 404);
  // Attendu avant de répondre : sinon une lecture du journal juste après peut ne pas voir la ligne.
  await logActivity(req.user, 'delete_expense', 'expense', e.id, `${e.category} — ${e.label} : ${e.amount} F (saisie par ${e.created_by})`);
  res.json({ ok: true });
});

module.exports = router;
module.exports.createExpense = createExpense;
