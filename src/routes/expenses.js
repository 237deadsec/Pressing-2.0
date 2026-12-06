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

/* POST / — nouvelle dépense */
router.post('/', auth('expenses.create'), async (req, res) => {
  const b = req.body || {};
  const label = String(b.label || '').trim().slice(0, 200);
  const amount = Math.round(+b.amount);
  const canBackdate = hasPermission(req.user.role, 'expenses.manage');
  const day = b.day && canBackdate ? b.day : localDate();
  if (!EXPENSE_CATEGORIES.includes(b.category)) return fail(res, 'Catégorie invalide');
  if (!EXPENSE_METHODS.includes(b.method)) return fail(res, 'Mode de paiement invalide');
  if (!label) return fail(res, 'Libellé requis');
  if (!(amount > 0) || amount > MAX_AMOUNT) return fail(res, 'Montant invalide');
  if (!DATE_RE.test(day) || day > localDate()) return fail(res, 'Date invalide');
  // Journée clôturée : on n'antidate plus dedans (son rapport est figé).
  const last = await lastClosedDay();
  if (day < localDate() && last && day <= last) return fail(res, `Journée du ${day} clôturée : impossible d'y ajouter une dépense`, 409);
  const e = await q1(`INSERT INTO expenses(day,category,label,amount,method,created_at,created_by)
    VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [day, b.category, label, amount, b.method, new Date().toISOString(), req.user.username]);
  logActivity(req.user, 'create_expense', 'expense', e.id, `${e.category} — ${e.label} : ${e.amount} F`);
  res.json(e);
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
