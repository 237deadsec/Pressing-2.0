'use strict';
/* Dettes antérieures : ce que les clients devaient déjà dans les cahiers papier
   avant l'application. Chaque dette devient une commande « kind = 'dette' » :
   - statut « livre » (rien à traiter), mode « Crédit », aucun paiement ;
   - day = date notée dans le cahier ; code DA-AAMMJJ-NNNN ;
   - comptée dans les créances et le « reste à payer » du client ;
   - réglée par la caisse comme n'importe quelle commande (le paiement entre
     dans la caisse et la clôture du jour où il est reçu) ;
   - exclue du chiffre d'affaires et des statistiques de ventes. */
const crypto = require('crypto');
const { Router } = require('../router');
const { pool, q1, qAll } = require('../db');
const { fail, DATE_RE, localDate } = require('../config');
const { logActivity } = require('../helpers');
const { auth } = require('../middleware');

const router = Router();
const MAX_LINES = 300;
const MAX_AMOUNT = 100_000_000;

class LineError extends Error {}

/* Contrôle d'une ligne du cahier. Retourne la ligne nettoyée ou lève LineError. */
function cleanLine(l, today) {
  const client_id = parseInt(l.client_id) || null;
  const name = String(l.name || '').trim().replace(/\s+/g, ' ').slice(0, 100);
  const phone = String(l.phone || '').trim().slice(0, 40);
  const amount = Math.round(+String(l.amount ?? '').replace(/[\s .]/g, '').replace(',', '.'));
  const date = String(l.date || '').trim() || today;
  const note = String(l.note || '').trim().slice(0, 300);
  if (!client_id && !name) throw new LineError('nom du client manquant');
  if (!(amount > 0) || amount > MAX_AMOUNT) throw new LineError('montant invalide');
  // 2026-02-31 : Date.parse l'accepte (→ 3 mars) ; on exige une date qui existe vraiment.
  if (!DATE_RE.test(date) || new Date(date + 'T00:00:00Z').toISOString().slice(0, 10) !== date) throw new LineError('date invalide (AAAA-MM-JJ)');
  if (date > today) throw new LineError('date dans le futur');
  if (date < '2000-01-01') throw new LineError('date trop ancienne');
  return { client_id, name, phone, amount, date, note };
}

async function nextDebtCode(day, db) {
  const r = (await db.query(
    "UPDATE settings SET value = (CAST(value AS INTEGER)+1)::TEXT WHERE key='debt_seq' RETURNING value")).rows[0];
  return 'DA-' + day.slice(2).replace(/-/g, '') + '-' + String(parseInt(r.value)).padStart(4, '0');
}

/* POST /api/debts — saisie d'une ou plusieurs dettes { lines: [{ client_id?, name, phone, amount, date, note }] }.
   Tout ou rien : si une ligne est fausse, rien n'est enregistré et la réponse dit
   quelles lignes corriger (errors: [{ line, error }], line commence à 1). */
router.post('/', auth('debts.create'), async (req, res) => {
  const lines = Array.isArray(req.body?.lines) ? req.body.lines : null;
  if (!lines || !lines.length) return fail(res, 'Aucune dette à enregistrer');
  if (lines.length > MAX_LINES) return fail(res, `${MAX_LINES} lignes au maximum par envoi`);
  const today = localDate();
  const errors = [], clean = [];
  lines.forEach((l, i) => {
    try { clean.push(cleanLine(l || {}, today)); } catch (e) {
      if (!(e instanceof LineError)) throw e;
      errors.push({ line: i + 1, error: e.message });
    }
  });
  if (errors.length) return res.status(400).json({ error: `${errors.length} ligne${errors.length > 1 ? 's' : ''} à corriger`, errors });

  const u = req.user;
  const db = await pool.connect();
  const created = [];
  try {
    await db.query('BEGIN');
    for (const [i, l] of clean.entries()) {
      let c;
      if (l.client_id) {
        c = (await db.query('SELECT id, name, phone FROM clients WHERE id=$1', [l.client_id])).rows[0];
        if (!c) { await db.query('ROLLBACK'); return res.status(400).json({ error: '1 ligne à corriger', errors: [{ line: i + 1, error: 'client introuvable' }] }); }
      } else {
        c = (await db.query('SELECT id, name, phone FROM clients WHERE lower(name)=lower($1) AND phone=$2 ORDER BY id LIMIT 1', [l.name, l.phone])).rows[0]
          || (await db.query('INSERT INTO clients(name,phone) VALUES($1,$2) RETURNING id, name, phone', [l.name, l.phone])).rows[0];
      }
      const code = await nextDebtCode(l.date, db);
      const now = new Date().toISOString();
      const label = 'Dette antérieure (cahier)';
      const items = [{ id: null, name: label, icon: '📒', price: l.amount, qty: 1 }];
      const o = (await db.query(`INSERT INTO orders(code,type,kind,client_id,client_name,phone,items,subtotal,discount,total,
          status,payment_mode,day,created_at,created_by,delivered_at,track_token,debt_note)
        VALUES($1,'article','dette',$2,$3,$4,$5,$6,0,$6,'livre','Crédit',$7,$8,$9,$8,$10,$11) RETURNING id`,
        [code, c.id, c.name, c.phone || '', JSON.stringify(items), l.amount, l.date, now, u.username,
         crypto.randomBytes(12).toString('base64url'), l.note || null])).rows[0];
      await db.query('INSERT INTO status_history(order_id,old_status,new_status,changed_at,changed_by,note) VALUES($1,NULL,$2,$3,$4,$5)',
        [o.id, 'livre', now, u.username, 'Dette antérieure saisie depuis le cahier' + (l.note ? ' : ' + l.note : '')]);
      created.push({ id: o.id, code, client_id: c.id, client_name: c.name, amount: l.amount, date: l.date });
    }
    await db.query('COMMIT');
  } catch (e) {
    await db.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { db.release(); }
  for (const d of created)
    logActivity(u, 'create_debt', 'order', d.id, `${d.code} — ${d.client_name} — ${d.amount} FCFA (dette du ${d.date})`);
  res.json({ created, count: created.length, total: created.reduce((s, d) => s + d.amount, 0) });
});

/* GET /api/debts?q=&open=1 — dettes antérieures saisies (les plus récentes d'abord). */
router.get('/', auth('creances.view', 'debts.create'), async (req, res) => {
  const w = ["o.kind='dette'"], a = [];
  const search = String(req.query.q || '').trim().slice(0, 80);
  if (search) { a.push(`%${search}%`); w.push(`(o.client_name ILIKE $${a.length} OR o.phone ILIKE $${a.length} OR o.code ILIKE $${a.length} OR o.debt_note ILIKE $${a.length})`); }
  if (req.query.open === '1') w.push("o.status<>'annule' AND o.total > COALESCE(p.t,0)");
  const rows = await qAll(`SELECT o.id, o.code, o.client_id, o.client_name, o.phone, o.total, o.status, o.day, o.created_at,
      o.created_by, o.debt_note, COALESCE(p.t,0)::int paid, (o.total - COALESCE(p.t,0))::int balance
    FROM orders o LEFT JOIN (SELECT order_id, SUM(amount) t FROM payments GROUP BY order_id) p ON p.order_id=o.id
    WHERE ${w.join(' AND ')} ORDER BY o.id DESC LIMIT 500`, a);
  const open = rows.filter(r => r.status !== 'annule');
  res.json({
    debts: rows,
    total: open.reduce((s, r) => s + r.total, 0),
    paid: open.reduce((s, r) => s + r.paid, 0),
    due: open.reduce((s, r) => s + Math.max(0, r.balance), 0),
  });
});

/* DELETE /api/debts/:id — annule une dette saisie par erreur (motif obligatoire).
   Impossible une fois qu'un paiement a été reçu : l'argent est déjà en caisse. */
router.delete('/:id', auth('debts.create'), async (req, res) => {
  const id = parseInt(req.params.id);
  const reason = String(req.body?.reason || '').trim().slice(0, 200);
  if (!reason) return fail(res, "Motif de l'annulation obligatoire");
  const db = await pool.connect();
  let o;
  try {
    await db.query('BEGIN');
    o = (await db.query("SELECT id, code, status, client_name, total FROM orders WHERE id=$1 AND kind='dette' FOR UPDATE", [id])).rows[0];
    if (!o) { await db.query('ROLLBACK'); return fail(res, 'Dette introuvable', 404); }
    if (o.status === 'annule') { await db.query('ROLLBACK'); return fail(res, 'Dette déjà annulée'); }
    const paid = (await db.query('SELECT COALESCE(SUM(amount),0)::int t FROM payments WHERE order_id=$1', [id])).rows[0].t;
    if (paid > 0) { await db.query('ROLLBACK'); return fail(res, 'Des paiements ont déjà été reçus sur cette dette : annulation impossible'); }
    await db.query("UPDATE orders SET status='annule' WHERE id=$1", [id]);
    await db.query('INSERT INTO status_history(order_id,old_status,new_status,changed_at,changed_by,note) VALUES($1,$2,$3,$4,$5,$6)',
      [id, o.status, 'annule', new Date().toISOString(), req.user.username, reason]);
    await db.query('COMMIT');
  } catch (e) {
    await db.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { db.release(); }
  logActivity(req.user, 'cancel_debt', 'order', id, `${o.code} — ${o.client_name} — ${o.total} FCFA — ${reason}`);
  res.json({ ok: true });
});

module.exports = router;
