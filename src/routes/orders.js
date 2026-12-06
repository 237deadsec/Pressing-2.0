const { Router } = require('../router');
const crypto = require('crypto');
const { pool, q, q1, qAll } = require('../db');
const { fail, hasPermission, STATUSES, PAYMENT_MODES, PAYMENT_METHODS, DATE_RE, TRANSITIONS, CANCELLABLE, IRONING_CATEGORY } = require('../config');
const { getS, logActivity, orderWithPayments, nextOrderCode, nextInvoiceNo, issueInvoice } = require('../helpers');
const { auth } = require('../middleware');
const { localDate } = require('../config');
const portal = require('../portal');

// Lien de l'espace client du client de la commande (créé au premier passage).
async function withPortal(req, o, created) {
  if (!o) return o;
  // Lien personnel seulement si la commande porte le numéro de la fiche :
  // une commande saisie au seul nom n'imprime pas le lien d'un client
  // (le bon garde le lien de suivi de cette commande seule).
  const c = o.client_id ? await q1('SELECT phone FROM clients WHERE id=$1', [o.client_id]) : null;
  const key = portal.phoneKey(o.phone);
  if (!c || !key || portal.phoneKey(c.phone) !== key) { o.portal_url = null; o.portal_link_new = false; return o; }
  const r = created || await portal.ensurePortalToken(o.client_id);
  o.portal_url = portal.portalUrl(req, r.token);
  o.portal_link_new = !!r.created;
  return o;
}

const { isDayClosed } = require('./cash');
const router = Router();

/* ── Saisie hors ligne : contrôles communs ──────────────────────────────
   Une opération faite sans Internet arrive plus tard avec :
     • uuid  : identifiant unique (rejouer l'opération ne la duplique pas) ;
     • at    : heure réelle de la saisie (la caisse du jour concerné reste juste) ;
     • code / track_token : numéro déjà imprimé sur le bon du client. */
class OpError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
const UUID_RE = /^[A-Za-z0-9-]{16,64}$/;
const OFFLINE_CODE_RE = /^LP-\d{6}-H[A-Z0-9]{2}\d{2,3}$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{16,40}$/;
const MAX_OFFLINE_DAYS = 7; // coupure de 3 jours demandée, avec marge

// Heure de saisie acceptée : ni dans le futur (5 min de marge), ni trop ancienne.
function offlineTime(at) {
  const t = Date.parse(at);
  const now = Date.now();
  if (!Number.isFinite(t) || t > now + 5 * 60e3 || t < now - MAX_OFFLINE_DAYS * 86400e3) return null;
  return new Date(t);
}
// Une notification « commande prête » envoyée trois jours après n'aide personne.
const freshEnough = (d) => !d || Date.now() - d.getTime() < 2 * 3600e3;

/* Fiche client d'une commande saisie à la caisse.
   Le numéro est la vraie clé (« 6 89 42 37 71 » = « +237689423771 ») : même
   numéro et même nom → même fiche, même si le numéro est écrit autrement.
   Sans numéro : la fiche de ce nom qui a un numéro, si elle est la seule
   (sinon on ne devine pas : fiche sans numéro, ou nouvelle fiche). */
async function findClient(db, name, phone) {
  const rows = (await db.query('SELECT id, phone FROM clients WHERE lower(name)=lower($1) ORDER BY id LIMIT 50', [name])).rows;
  const key = portal.phoneKey(phone);
  if (key) {
    return rows.find((r) => r.phone === phone)
      || rows.find((r) => portal.phoneKey(r.phone) === key)
      || null;
  }
  const withPhone = rows.filter((r) => portal.phoneKey(r.phone));
  if (withPhone.length === 1) return withPhone[0];
  return rows.find((r) => !String(r.phone || '').trim()) || null;
}

/* Saisie hors ligne datée d'une journée déjà clôturée (appareil resté hors
   ligne, ou date trafiquée) : la clôture reste figée, l'encaissement passe dans
   la clôture suivante, marqué « en retard » (voir cash.js). On le signale aussi
   tout de suite à la synchronisation. */
async function warnClosedDay(at, warnings) {
  if (!at) return;
  const d = localDate(at);
  if (await isDayClosed(d))
    warnings.push(`Saisie datée du ${d}, journée déjà clôturée : elle compte dans la prochaine clôture, comme saisie en retard`);
}

/* Total qu'affichait la caisse hors ligne à l'heure `at` : prix du catalogue
   à ce moment-là, d'après l'historique des prix. */
async function totalAtTime(items, at, discount) {
  const ids = items.map((i) => i.id);
  const rows = await qAll(`SELECT DISTINCT ON (catalog_id) catalog_id, old_price, old_price_express FROM price_history
    WHERE catalog_id = ANY($1) AND changed_at > $2 ORDER BY catalog_id, changed_at, id`, [ids, at.toISOString()]);
  const old = new Map(rows.map((r) => [r.catalog_id, r]));
  const sub = items.reduce((t, it) => {
    const h = old.get(it.id);
    if (!h) return t + it.price * it.qty;
    const p = it.express && +h.old_price_express > 0 ? +h.old_price_express : +h.old_price || 0;
    return t + p * it.qty;
  }, 0);
  return Math.max(0, sub - discount);
}
/* Même chose au kilo : le caissier applique toujours le tarif kilo en vigueur,
   dont l'ancienne valeur est gardée avec sa date de changement (settings.js). */
async function kiloTotalAtTime(u, weight, priceKg, at, discount) {
  let p = priceKg;
  if (u.role === 'caissier') {
    const changed = Date.parse(await getS('kilo_price_changed_at') || '');
    const prev = Math.round(+(await getS('kilo_price_prev')));
    if (Number.isFinite(changed) && changed > at.getTime() && prev > 0) p = prev;
  }
  return Math.max(0, Math.round(weight * p) - discount);
}

/* Repassage seul : la commande ne mélange pas les deux services (étapes et
   bons différents). Un article de repassage à 0 F n'a pas encore de tarif. */
function checkServiceItem(service, c, unitPrice) {
  const ironing = (c.category || '') === IRONING_CATEGORY;
  if (service === 'repassage' && !ironing)
    throw new OpError(`« ${c.name} » n'est pas un article de repassage`);
  if (service !== 'repassage' && ironing)
    throw new OpError(`« ${c.name} » est un article de repassage : faites un bon de repassage séparé`);
  if (service === 'repassage' && !(unitPrice > 0))
    throw new OpError(`Tarif de « ${c.name} » à définir dans le Catalogue`);
}

/**
 * Crée une commande. Utilisé par POST /api/orders et par la synchronisation.
 * off = { uuid, at, code, track_token, expected_total } (tous facultatifs).
 * Retourne { order, portalLink, duplicate, warnings }.
 */
async function createOrder(u, b, off = {}) {
  const warnings = [];
  const uuid = UUID_RE.test(off.uuid || '') ? off.uuid : null;
  if (uuid) {
    const ex = await q1('SELECT id FROM orders WHERE client_uuid=$1', [uuid]);
    if (ex) return { order: await orderWithPayments(ex.id), duplicate: true, warnings };
  }
  const name = String(b.client || '').trim().slice(0, 100);
  const phone = String(b.phone || '').trim().slice(0, 40);
  if (!name) throw new OpError('Nom du client requis');
  if (!PAYMENT_MODES.includes(b.payment)) throw new OpError('Mode de paiement invalide');
  const type = b.type === 'kilo' ? 'kilo' : 'article';
  const service = b.service === 'repassage' ? 'repassage' : 'nettoyage';
  if (service === 'repassage' && type !== 'article') throw new OpError('Le repassage se saisit par article');
  const stained = service === 'repassage' && !!b.stained;
  let items = null, weight = null, price_kg = null, kilo_items = null, subtotal = 0;

  if (type === 'article') {
    if (!Array.isArray(b.items) || !b.items.length) throw new OpError('Le panier est vide');
    const isExpress = !!b.express;
    items = [];
    for (const it of b.items) {
      const c = await q1('SELECT * FROM catalog WHERE id=$1 AND active=true', [+it.id]);
      const qty = Math.floor(+it.qty);
      if (!c || !(qty > 0) || qty > 1000) throw new OpError('Article invalide');
      const unitPrice = isExpress && c.price_express > 0 ? c.price_express : c.price;
      checkServiceItem(service, c, unitPrice);
      items.push({ id: c.id, name: c.name, icon: c.icon, price: unitPrice, qty, express: isExpress });
      subtotal += unitPrice * qty;
    }
  } else {
    weight = Math.round(+b.weight * 100) / 100;
    if (!(weight > 0) || weight > 1000) throw new OpError('Poids invalide');
    const def = +(await getS('kilo_price'));
    price_kg = u.role === 'caissier' ? def : Math.round(+b.price_kg || def);
    if (!(price_kg > 0)) throw new OpError('Tarif au kilo invalide');
    subtotal = Math.round(weight * price_kg);
    kilo_items = String(b.kilo_items || '').slice(0, 2000);
  }
  let discount = 0, discount_reason = null;
  if (u.role !== 'caissier' && +b.discount > 0) {
    const maxPct = +(await getS('max_discount_percent') || '100');
    const maxDisc = Math.round(subtotal * maxPct / 100);
    discount = Math.max(0, Math.min(maxDisc, Math.round(+b.discount)));
    if (discount > 0) {
      discount_reason = String(b.discount_reason || '').trim().slice(0, 200);
      if (!discount_reason) throw new OpError('Motif de la remise obligatoire');
    }
  }
  const total = subtotal - discount;
  const promise = DATE_RE.test(b.promise_date || '') ? b.promise_date : null;

  // Hors ligne : le montant encaissé est celui calculé à la caisse. Si les prix ont
  // changé entre-temps, on n'invente pas d'argent : on enregistre ce qui a été reçu.
  // Un écart que l'historique des prix n'explique pas n'est pas cru : le total est
  // enregistré comme encaissé, et l'écart apparaîtra à la clôture de caisse au lieu
  // de devenir une dette du client.
  const at = off.at ? offlineTime(off.at) : null;
  await warnClosedDay(at, warnings);
  let collected = total;
  const announced = Math.round(+off.expected_total);
  if (at && Number.isFinite(announced) && announced !== total) {
    const exp = Math.max(0, announced);
    const then = items ? await totalAtTime(items, at, discount) : await kiloTotalAtTime(u, weight, price_kg, at, discount);
    if (then === exp) {
      warnings.push(`Total recalculé ${total} F au lieu de ${exp} F (prix modifiés pendant la coupure)` +
        (exp > total ? ' : trop perçu à rendre au client' : ' : reste dû ajouté au solde du client'));
      collected = Math.min(total, exp);
    } else {
      warnings.push(`Montant de la caisse (${exp} F) différent du tarif (${total} F) sans changement de prix : ` +
        `${total} F enregistrés comme encaissés, vérifiez la caisse`);
    }
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const found = await findClient(client, name, phone);
    const cid = found
      ? found.id
      : (await client.query('INSERT INTO clients(name,phone) VALUES($1,$2) RETURNING id', [name, phone])).rows[0].id;
    // Sans numéro, la commande est rattachée à la fiche (espace client,
    // notifications et relances la retrouvent par la fiche) mais le numéro de
    // la fiche n'est PAS recopié : un nom seul ne prouve pas l'identité, le
    // bon imprimé ne doit montrer ni ce numéro ni le lien personnel.

    const when = at || new Date();
    const day = localDate(when);
    let code = null;
    if (OFFLINE_CODE_RE.test(off.code || '')) {
      const taken = (await client.query('SELECT 1 FROM orders WHERE code=$1', [off.code])).rows[0];
      if (taken) warnings.push(`Le numéro ${off.code} existait déjà : nouveau numéro attribué`);
      else code = off.code;
    }
    if (!code) code = await nextOrderCode(day, client);
    const now = when.toISOString();
    let trackToken = TOKEN_RE.test(off.track_token || '') ? off.track_token : null;
    if (trackToken && (await client.query('SELECT 1 FROM orders WHERE track_token=$1', [trackToken])).rows[0]) trackToken = null;
    trackToken = trackToken || crypto.randomBytes(12).toString('base64url');

    const or = await client.query(`INSERT INTO orders(code,type,client_id,client_name,phone,items,weight,price_kg,kilo_items,
      subtotal,discount,discount_reason,total,status,payment_mode,promise_date,day,created_at,created_by,track_token,client_uuid,offline_at,
      service,stained)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'depose',$14,$15,$16,$17,$18,$19,$20,$21,$22,$23) RETURNING id`,
      [code, type, cid, name, phone, items ? JSON.stringify(items) : null, weight, price_kg, kilo_items,
       subtotal, discount, discount_reason, total, b.payment, promise, day, now, u.username, trackToken,
       uuid, at ? new Date().toISOString() : null, service, stained]);
    const orderId = or.rows[0].id;
    const portalLink = await portal.ensurePortalToken(cid, client);

    await client.query('INSERT INTO status_history(order_id,old_status,new_status,changed_at,changed_by,note) VALUES($1,NULL,$2,$3,$4,$5)',
      [orderId, 'depose', now, u.username, at ? 'Saisie hors ligne' : null]);

    let paidNow = 0;
    if (b.payment !== 'Crédit') {
      if (collected > 0) await client.query('INSERT INTO payments(order_id,amount,method,created_at,created_by) VALUES($1,$2,$3,$4,$5)',
        [orderId, collected, b.payment, now, u.username]);
      paidNow = collected;
    } else {
      const acompte = Math.max(0, Math.min(total, Math.round(+b.acompte || 0)));
      if (acompte > 0) {
        const aMethod = PAYMENT_METHODS.includes(b.acompte_method) ? b.acompte_method : 'Espèces';
        await client.query('INSERT INTO payments(order_id,amount,method,created_at,created_by) VALUES($1,$2,$3,$4,$5)',
          [orderId, acompte, aMethod, now, u.username]);
      }
      paidNow = acompte;
    }
    // Encaissé à la caisse : la facture existe tout de suite (liste des factures, impression).
    // Décision du 2026-12-05 (PDG) : la caissière peut aussi sortir la facture dès le
    // dépôt, même sans paiement (b.invoice) ; elle montre alors Avance et Reste à payer.
    if (paidNow > 0 || b.invoice) await issueInvoice(client, orderId, now);

    await client.query('COMMIT');
    logActivity(u, 'create_order', 'order', orderId, `${code}${service === 'repassage' ? ' (repassage)' : ''} — ${name} — ${total} FCFA${at ? ' (saisie hors ligne)' : ''}`);
    const created = await orderWithPayments(orderId);
    if (freshEnough(at)) await portal.notifyStatus(created, 'depose');
    return { order: created, portalLink, duplicate: false, warnings };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    // Deux envois simultanés de la même opération : le second retrouve le premier.
    if (e.code === '23505' && uuid) {
      const ex = await q1('SELECT id FROM orders WHERE client_uuid=$1', [uuid]);
      if (ex) return { order: await orderWithPayments(ex.id), duplicate: true, warnings };
    }
    throw e;
  } finally { client.release(); }
}

// POST /api/orders — create
router.post('/', auth('orders.create'), async (req, res) => {
  try {
    const r = await createOrder(req.user, req.body || {}, { uuid: (req.body || {}).client_uuid });
    res.json(await withPortal(req, r.order, r.portalLink));
  } catch (e) {
    if (e instanceof OpError) return fail(res, e.message, e.status);
    console.error('Erreur création commande:', e.message);
    fail(res, 'Erreur lors de la création', 500);
  }
});

// GET /api/orders — list
router.get('/', auth('orders.view'), async (req, res) => {
  const { status, q: search, from, to, page = '1', service } = req.query;
  const w = [], a = [];
  let n = 0;
  if (status && status !== 'all' && STATUSES.includes(status)) { w.push(`status=$${++n}`); a.push(status); }
  if (service === 'repassage' || service === 'nettoyage') { w.push(`service=$${++n}`); a.push(service); }
  if (search) { w.push(`(code ILIKE $${++n} OR client_name ILIKE $${n} OR phone ILIKE $${n} OR invoice_no ILIKE $${n})`); a.push(`%${search}%`); }
  if (DATE_RE.test(from || '')) { w.push(`day >= $${++n}`); a.push(from); }
  if (DATE_RE.test(to || '')) { w.push(`day <= $${++n}`); a.push(to); }
  const limit = 50, offset = (Math.min(1e6, Math.max(1, parseInt(page, 10) || 1)) - 1) * limit;
  const where = w.length ? 'WHERE ' + w.join(' AND ') : '';
  // Montant payé lu avec la page (avant : une requête par commande, 50 allers-retours).
  const [total, rows] = await Promise.all([
    q1(`SELECT COUNT(*)::int c FROM orders ${where}`, a),
    qAll(`SELECT o.*, COALESCE(p.t, 0)::int AS paid_total FROM (
        SELECT * FROM orders ${where} ORDER BY id DESC LIMIT ${limit} OFFSET ${offset}) o
      LEFT JOIN LATERAL (SELECT SUM(amount) t FROM payments WHERE order_id = o.id) p ON true
      ORDER BY o.id DESC`, a),
  ]);
  for (const o of rows) {
    if (o.items && typeof o.items === 'string') o.items = JSON.parse(o.items);
    o.weight = o.weight ? Number(o.weight) : null;
    o.balance = o.total - o.paid_total;
  }
  res.json({ orders: rows, total: total.c, page: +page, pages: Math.ceil(total.c / limit) });
});

// POST /api/orders/:id/invoice — établir la facture d'une commande, même non payée.
// Un seul numéro FAC par commande : si elle existe déjà, on la renvoie telle quelle
// (la réimpression montre l'avance et le reste à payer à jour).
// Réponse = fiche complète de la commande : il faut le droit de la voir, en plus du
// droit d'encaisser ou de saisir des commandes.
router.post('/:id/invoice', auth('orders.view'), async (req, res) => {
  if (!hasPermission(req.user.role, 'orders.create') && !hasPermission(req.user.role, 'payments.create'))
    return fail(res, 'Accès refusé', 403);
  const id = +req.params.id;
  const db = await pool.connect();
  let o, no;
  try {
    await db.query('BEGIN');
    o = (await db.query('SELECT id, code, status, kind, invoice_no FROM orders WHERE id=$1', [id])).rows[0];
    if (o && o.kind !== 'dette' && o.status !== 'annule') no = await issueInvoice(db, id, new Date().toISOString());
    await db.query('COMMIT');
  } catch (e) {
    await db.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { db.release(); }
  if (!o) return fail(res, 'Commande introuvable', 404);
  if (o.kind === 'dette') return fail(res, "Une dette du cahier n'a pas de facture");
  if (o.status === 'annule') return fail(res, 'Commande annulée : pas de facture');
  if (!o.invoice_no) logActivity(req.user, 'invoice', 'order', id, `${o.code} — facture ${no} établie`);
  res.json(await withPortal(req, await orderWithPayments(id)));
});

// GET /api/orders/:id — single order
router.get('/:id', auth('orders.view'), async (req, res) => {
  const o = await orderWithPayments(+req.params.id);
  if (!o) return fail(res, 'Commande introuvable', 404);
  res.json(await withPortal(req, o));
});

// PUT /api/orders/:id — edit order
router.put('/:id', auth('orders.edit'), async (req, res) => {
  const o = await orderWithPayments(+req.params.id);
  if (!o) return fail(res, 'Commande introuvable', 404);
  if (o.status !== 'depose') return fail(res, 'Seules les commandes au statut "déposé" peuvent être modifiées');
  // Journée clôturée : seul le gérant peut encore corriger une commande (tracé au journal).
  if (req.user.role !== 'gerant' && await isDayClosed(o.day))
    return fail(res, `Journée du ${o.day} clôturée : seul le gérant peut modifier cette commande`, 409);
  // Facture déjà remise au client : son contenu ne change plus, sauf correction du gérant
  // (tracée au journal ; la facture doit alors être réimprimée).
  if (o.invoice_no && req.user.role !== 'gerant')
    return fail(res, `Facture ${o.invoice_no} déjà émise : seul le gérant peut modifier cette commande`, 409);

  const b = req.body || {};
  const u = req.user;
  const type = o.type; // cannot change type

  let items = null, weight = null, price_kg = null, kilo_items = null, subtotal = 0;

  if (type === 'article') {
    if (!Array.isArray(b.items) || !b.items.length) return fail(res, 'Le panier est vide');
    const isExpress = !!b.express;
    items = [];
    for (const it of b.items) {
      const c = await q1('SELECT * FROM catalog WHERE id=$1 AND active=true', [+it.id]);
      const qty = Math.floor(+it.qty);
      if (!c || !(qty > 0) || qty > 1000) return fail(res, 'Article invalide');
      const unitPrice = isExpress && c.price_express > 0 ? c.price_express : c.price;
      try { checkServiceItem(o.service, c, unitPrice); } catch (e) { return fail(res, e.message); }
      items.push({ id: c.id, name: c.name, icon: c.icon, price: unitPrice, qty, express: isExpress });
      subtotal += unitPrice * qty;
    }
  } else {
    weight = Math.round(+b.weight * 100) / 100;
    if (!(weight > 0) || weight > 1000) return fail(res, 'Poids invalide');
    const def = +(await getS('kilo_price'));
    // Même règle qu'à la création : le caissier n'a que le tarif enregistré
    // (sinon la modification contournait le plafond de remise). Audit 2026-12-01, S3.
    price_kg = u.role === 'caissier' ? (o.price_kg || def) : Math.round(+b.price_kg || def);
    if (!(price_kg > 0)) return fail(res, 'Tarif au kilo invalide');
    subtotal = Math.round(weight * price_kg);
    kilo_items = String(b.kilo_items || '').slice(0, 2000);
  }

  let discount = 0, discount_reason = null;
  if (+b.discount > 0) {
    const maxPct = +(await getS('max_discount_percent') || '100');
    const maxDisc = Math.round(subtotal * maxPct / 100);
    discount = Math.max(0, Math.min(maxDisc, Math.round(+b.discount)));
    if (discount > 0) {
      discount_reason = String(b.discount_reason || '').trim().slice(0, 200);
      if (!discount_reason) return fail(res, 'Motif de la remise obligatoire');
    }
  }
  const total = subtotal - discount;
  const promise = DATE_RE.test(b.promise_date || '') ? b.promise_date : o.promise_date;

  if (total < o.paid_total) return fail(res, `Le nouveau total (${total}) est inférieur aux paiements déjà effectués (${o.paid_total})`);

  try {
    const stained = o.service === 'repassage' && (b.stained === undefined ? !!o.stained : !!b.stained);
    await q(`UPDATE orders SET items=$1,weight=$2,price_kg=$3,kilo_items=$4,subtotal=$5,
      discount=$6,discount_reason=$7,total=$8,promise_date=$9,stained=$10 WHERE id=$11`,
      [items ? JSON.stringify(items) : null, weight, price_kg, kilo_items, subtotal,
       discount, discount_reason, total, promise, stained, o.id]);
    logActivity(u, 'edit_order', 'order', o.id, `${o.code} — total: ${total} FCFA`);
    res.json(await orderWithPayments(o.id));
  } catch (e) {
    console.error('Erreur édition commande:', e.message);
    fail(res, 'Erreur lors de la modification', 500);
  }
});

/**
 * Change le statut d'une commande. Utilisé par PUT /:id/status et la synchronisation.
 * off = { uuid, at } : saisie hors ligne. Retourne { order, duplicate }.
 */
async function changeOrderStatus(user, orderId, st, rawNote, off = {}) {
  if (!STATUSES.includes(st)) throw new OpError('Statut invalide');
  const uuid = UUID_RE.test(off.uuid || '') ? off.uuid : null;
  if (uuid && await q1('SELECT 1 FROM status_history WHERE client_uuid=$1', [uuid]))
    return { order: await orderWithPayments(orderId), duplicate: true };
  const o = await orderWithPayments(orderId);
  if (!o) throw new OpError('Commande introuvable', 404);
  // Rejouée après coup (ou faite aussi sur un autre poste) : déjà dans l'état voulu.
  if (off.at && o.status === st) return { order: o, duplicate: true };
  const role = user.role;

  if (st === 'annule') {
    if (!CANCELLABLE.includes(o.status)) throw new OpError('Impossible d\'annuler une commande ' + o.status);
    if (!hasPermission(role, 'orders.cancel')) throw new OpError('Annulation non autorisée pour votre rôle', 403);
    // Argent déjà encaissé (donc facture émise) : seul le gérant annule.
    if (o.invoice_no && role !== 'gerant') throw new OpError('Commande déjà encaissée et facturée : annulation réservée au gérant', 403);
  } else {
    if (!hasPermission(role, 'orders.status')) throw new OpError('Changement de statut non autorisé pour votre rôle', 403);
    const allowed = TRANSITIONS[o.status] || [];
    if (!allowed.includes(st)) throw new OpError(`Transition ${o.status} → ${st} non autorisée. Transitions possibles : ${allowed.join(', ') || 'aucune'}`);
    if (st === 'pret' && o.service === 'repassage' && o.stage === 'detachage')
      throw new OpError('Terminez le détachage (passage au repassage) avant de marquer la commande prête');
    if (st === 'livre') {
      if (o.balance > 0 && role === 'caissier')
        throw new OpError(`Solde impayé : ${o.balance} F. Encaissez avant de livrer.`);
    }
  }

  const at = off.at ? offlineTime(off.at) : null;
  const now = (at || new Date()).toISOString();
  let note = String(rawNote || '').trim().slice(0, 300) || null;
  if (at) note = note ? note + ' (hors ligne)' : 'Saisie hors ligne';

  // Repassage : le traitement commence par le détachage si les vêtements sont tachés.
  const stage = st === 'traitement' && o.service === 'repassage' ? (o.stained ? 'detachage' : 'repassage') : o.stage;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Relecture verrouillée : un encaissement simultané (qui crée la facture)
    // ou un autre poste ne peut pas être écrasé par la copie lue plus haut.
    const cur = (await client.query('SELECT status, invoice_no, delivered_at, invoiced_at FROM orders WHERE id=$1 FOR UPDATE', [o.id])).rows[0];
    if (!cur || cur.status !== o.status) throw new OpError('La commande vient de changer sur un autre poste : rouvrez-la et recommencez', 409);
    if (st === 'annule' && cur.invoice_no && role !== 'gerant')
      throw new OpError('Commande déjà encaissée et facturée : annulation réservée au gérant', 403);
    let invoice_no = cur.invoice_no, delivered_at = cur.delivered_at, invoiced_at = cur.invoiced_at;
    if (st === 'livre') {
      delivered_at = delivered_at || now;
      if (!invoice_no) { invoice_no = await nextInvoiceNo(client); invoiced_at = now; }
    }
    await client.query('UPDATE orders SET status=$1,delivered_at=$2,invoice_no=$3,stage=$4,invoiced_at=$5 WHERE id=$6', [st, delivered_at, invoice_no, stage, invoiced_at, o.id]);
    await client.query('INSERT INTO status_history(order_id,old_status,new_status,changed_at,changed_by,note,client_uuid) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [o.id, o.status, st, now, user.username, note, uuid]);
    await client.query('COMMIT');
    logActivity(user, 'status_change', 'order', o.id, `${o.code} : ${o.status} → ${st}${at ? ' (hors ligne)' : ''}`);
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    if (e.code === '23505' && uuid) return { order: await orderWithPayments(o.id), duplicate: true };
    throw e;
  } finally { client.release(); }

  if (freshEnough(at)) await portal.notifyStatus({ ...o, stage }, st);
  return { order: await orderWithPayments(o.id), duplicate: false };
}

/**
 * Repassage : fin du détachage, les vêtements passent au repassage. Le statut
 * reste « traitement » ; l'étape est notée dans l'historique (new_status
 * « repassage ») pour le suivi du client.
 */
async function advanceStage(user, orderId, off = {}) {
  if (!hasPermission(user.role, 'orders.status')) throw new OpError('Changement d\'étape non autorisé pour votre rôle', 403);
  const uuid = UUID_RE.test(off.uuid || '') ? off.uuid : null;
  if (uuid) {
    const ex = await q1('SELECT order_id FROM status_history WHERE client_uuid=$1', [uuid]);
    if (ex) return { order: await orderWithPayments(ex.order_id), duplicate: true };
  }
  const o = await orderWithPayments(orderId);
  if (!o) throw new OpError('Commande introuvable', 404);
  // Hors ligne, deux appareils ont pu marquer le même détachage : déjà fait = rien à faire.
  if (uuid && o.service === 'repassage' && o.stage === 'repassage') return { order: o, duplicate: true };
  if (o.service !== 'repassage' || o.status !== 'traitement' || o.stage !== 'detachage')
    throw new OpError('Cette commande n\'est pas au détachage');
  const at = off.at ? offlineTime(off.at) : null;
  const now = (at || new Date()).toISOString();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const r = await client.query("UPDATE orders SET stage='repassage' WHERE id=$1 AND stage='detachage' RETURNING id", [o.id]);
    if (!r.rowCount) { await client.query('ROLLBACK'); return { order: await orderWithPayments(o.id), duplicate: true }; }
    await client.query('INSERT INTO status_history(order_id,old_status,new_status,changed_at,changed_by,note,client_uuid) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [o.id, 'traitement', 'repassage', now, user.username, 'Détachage terminé' + (uuid ? ' (saisi hors ligne)' : ''), uuid]);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { client.release(); }
  logActivity(user, 'status_change', 'order', o.id, `${o.code} : détachage → repassage`);
  if (!at || freshEnough(at)) await portal.notifyStatus({ ...o, stage: 'repassage' }, 'traitement');
  return { order: await orderWithPayments(o.id), duplicate: false };
}

// PUT /api/orders/:id/stage — repassage : détachage terminé
router.put('/:id/stage', auth('orders.status'), async (req, res) => {
  try {
    if (req.body?.stage !== 'repassage') return fail(res, 'Étape invalide');
    res.json(await withPortal(req, (await advanceStage(req.user, +req.params.id)).order));
  } catch (e) {
    if (e instanceof OpError) return fail(res, e.message, e.status);
    throw e;
  }
});

// PUT /api/orders/:id/status — change status
router.put('/:id/status', auth('orders.status', 'orders.cancel'), async (req, res) => {
  try {
    const r = await changeOrderStatus(req.user, +req.params.id, req.body?.status, req.body?.note);
    res.json(await withPortal(req, r.order));
  } catch (e) {
    if (e instanceof OpError) return fail(res, e.message, e.status);
    throw e;
  }
});

module.exports = router;
Object.assign(module.exports, { createOrder, changeOrderStatus, advanceStage, withPortal, OpError, offlineTime, warnClosedDay, UUID_RE });
