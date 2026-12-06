/* ══════════════════════════════════════════════════════════════════════
 *  Mode hors ligne de la caisse
 *  ──────────────────────────────────────────────────────────────────
 *  Sans Internet, la caisse continue de :
 *    • créer des commandes (numéro définitif imprimé sur le bon : LP-AAMMJJ-Hxxnn),
 *    • encaisser un solde, faire avancer une commande (traitement, prêt, livré, annulé),
 *    • consulter les commandes en cours, les clients et le catalogue.
 *  Chaque saisie est d'abord écrite sur l'appareil (IndexedDB), puis envoyée au
 *  serveur dans l'ordre dès que la connexion revient (POST /api/offline/sync).
 *  Chaque opération porte un identifiant unique : un renvoi ne crée pas de doublon.
 *
 *  Le reste (modifier une commande, catalogue, paramètres, utilisateurs…)
 *  demande une connexion : un message le dit clairement.
 *
 *  app.js passe tous ses appels API par LPOFF.call (voir « api » dans app.js).
 * ══════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  /* ── Stockage local (IndexedDB, repli en mémoire) ─────────────────── */
  const MEM = new Map();
  let dbp = null;
  function db() {
    if (!dbp) dbp = new Promise((ok) => {
      try {
        const r = indexedDB.open('lp-offline', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('kv');
        r.onsuccess = () => ok(r.result);
        r.onerror = () => ok(null);
      } catch (_) { ok(null); }
    });
    return dbp;
  }
  async function get(k) {
    const d = await db();
    if (!d) return MEM.get(k);
    return new Promise((ok) => {
      try {
        const r = d.transaction('kv').objectStore('kv').get(k);
        r.onsuccess = () => ok(r.result);
        r.onerror = () => ok(MEM.get(k));
      } catch (_) { ok(MEM.get(k)); }
    });
  }
  async function set(k, v) {
    MEM.set(k, v);
    const d = await db();
    if (!d) return;
    return new Promise((ok, ko) => {
      try {
        const tx = d.transaction('kv', 'readwrite');
        v === undefined ? tx.objectStore('kv').delete(k) : tx.objectStore('kv').put(v, k);
        tx.oncomplete = () => ok();
        tx.onerror = () => ko(tx.error || new Error('Stockage local impossible'));
      } catch (e) { ko(e); }
    });
  }
  // Toute modification de la file passe par un verrou : deux onglets ne s'écrasent pas.
  const withLock = (name, fn) => (navigator.locks && navigator.locks.request)
    ? navigator.locks.request(name, fn) : fn();

  /* ── État ─────────────────────────────────────────────────────────── */
  let queue = [], conflicts = [], snap = null, meta = {}, idmap = {}, accounts = {};
  let online = navigator.onLine !== false, syncing = false, authNeeded = false, lastNotice = null;
  const CACHE_MAX = 60;

  const ready = (async () => {
    try {
      queue = (await get('queue')) || [];
      conflicts = (await get('conflicts')) || [];
      snap = (await get('snap')) || null;
      meta = (await get('meta')) || {};
      idmap = (await get('idmap')) || {};
      accounts = (await get('accounts')) || {};
    } catch (_) { /* stockage indisponible : mode en mémoire */ }
    if (!meta.device) {
      const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
      const r = crypto.getRandomValues(new Uint8Array(2));
      meta.device = A[r[0] % A.length] + A[r[1] % A.length];
      meta.seq = {};
      await set('meta', meta).catch(() => {});
    }
  })();

  async function reloadQueue() { queue = (await get('queue')) || []; conflicts = (await get('conflicts')) || []; }

  /* ── Outils ───────────────────────────────────────────────────────── */
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID()
    : Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join(''));
  const token = () => btoa(String.fromCharCode.apply(null, crypto.getRandomValues(new Uint8Array(16))))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const pad = (n) => String(n).padStart(2, '0');
  const localDay = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const clone = (o) => JSON.parse(JSON.stringify(o));
  // Variables globales d'app.js (déclarées avec let : lues à l'exécution).
  /* global U, S, CAT, PERMS, currentPage */
  const user = () => (typeof U !== 'undefined' && U) || {};
  const settings = () => (typeof S !== 'undefined' && S) || {};
  const catalog = () => (typeof CAT !== 'undefined' && CAT) || [];
  const perms = () => (typeof PERMS !== 'undefined' && PERMS) || {};
  const toastMsg = (m, k) => { try { window.toast(m, k); } catch (_) { /* avant app.js */ } };

  function isNetErr(e) {
    return !e || e.name === 'TypeError' || e.name === 'AbortError' || e.name === 'TimeoutError'
      || [0, 502, 503, 504].includes(e.status) || (e.status >= 500 && e.message === 'Erreur réseau');
  }
  const offErr = () => Object.assign(new Error('Pas de connexion Internet : cette action sera possible au retour du réseau.'), { offline: true });

  function timed(raw, url, opts, ms) {
    const c = new AbortController();
    const t = setTimeout(() => c.abort(), ms);
    return raw(url, Object.assign({}, opts, { signal: c.signal })).finally(() => clearTimeout(t));
  }

  function setOnline(v) {
    if (online === v) return;
    online = v;
    render();
    if (v) { toastMsg('Connexion rétablie', 'ok'); if (meta.offlineUid) reconcile(RAW); else sync(); }
    else toastMsg('Hors ligne : la caisse continue, les saisies seront envoyées au retour du réseau', 'err');
  }

  /* ── Cache de lecture ─────────────────────────────────────────────── */
  const NO_CACHE = /^\/api\/(version|backup|login|logout|password|offline\/)/;
  async function cachePut(url, data) {
    if (NO_CACHE.test(url)) return;
    meta.cacheKeys = (meta.cacheKeys || []).filter((k) => k !== url);
    meta.cacheKeys.push(url);
    const drop = meta.cacheKeys.length > CACHE_MAX ? meta.cacheKeys.splice(0, meta.cacheKeys.length - CACHE_MAX) : [];
    try {
      await set('c:' + url, { at: Date.now(), data });
      for (const k of drop) await set('c:' + k, undefined);
      await set('meta', meta);
    } catch (_) { /* plein : tant pis pour ce cache */ }
  }
  async function clearReadCache() {
    for (const k of meta.cacheKeys || []) await set('c:' + k, undefined).catch(() => {});
    meta.cacheKeys = [];
    snap = null;
    await set('snap', undefined).catch(() => {});
    await set('meta', meta).catch(() => {});
  }

  async function refreshSnapshot(raw) {
    const P = perms();
    if (!P['orders.view']) return;
    try {
      snap = await timed(raw, '/api/offline/snapshot', {}, 20000);
      await set('snap', snap);
      render();
    } catch (_) { /* on garde l'ancienne copie */ }
  }

  /* ── Vue locale d'une commande (copie serveur + saisies en attente) ─ */
  const sameOrder = (op, o) => (op.order_id && op.order_id === o.id) || (op.order_uuid && op.order_uuid === (o.client_uuid || o.uuid));
  function overlay(o) {
    if (!o || typeof o !== 'object') return o;
    o = clone(o);
    o.payments = o.payments || [];
    o.status_history = o.status_history || [];
    let n = 0;
    for (const op of queue) {
      if (op.kind === 'pay' && sameOrder(op, o)) {
        const amt = Math.min(op.amount, Math.max(0, o.total - (o.paid_total || 0)));
        o.payments.push({ amount: amt, method: op.method, created_at: op.at, created_by: op.by, pending: true });
        o.paid_total = (o.paid_total || 0) + amt; n++;
      } else if (op.kind === 'cpay' && op.alloc) {
        const a = op.alloc.find((x) => x.order_id === o.id);
        if (a) {
          o.payments.push({ amount: a.amount, method: op.method, created_at: op.at, created_by: op.by, pending: true });
          o.paid_total = (o.paid_total || 0) + a.amount; n++;
        }
      } else if (op.kind === 'stage' && sameOrder(op, o)) {
        o.stage = 'repassage';
        o.status_history.push({ old_status: 'traitement', new_status: 'repassage', changed_at: op.at, changed_by: op.by, note: 'Détachage terminé (en attente d\'envoi)' });
        n++;
      } else if (op.kind === 'status' && sameOrder(op, o)) {
        o.status_history.push({ old_status: o.status, new_status: op.status, changed_at: op.at, changed_by: op.by, note: (op.note ? op.note + ' ' : '') + '(en attente d\'envoi)' });
        o.status = op.status; n++;
      }
    }
    o.balance = o.total - (o.paid_total || 0);
    if (n) o.pending_ops = n;
    return o;
  }
  const localOrders = () => queue.filter((op) => op.kind === 'order').map((op) => overlay(op.view));
  function findOrder(id) {
    id = +id;
    if (id < 0) return localOrders().find((o) => o.id === id) || null;
    const o = snap && snap.orders.find((x) => x.id === id);
    return o ? overlay(o) : null;
  }

  function listOrders(url) {
    const p = new URL(url, location.origin).searchParams;
    const st = p.get('status') || 'all', qq = (p.get('q') || '').toLowerCase();
    const from = p.get('from'), to = p.get('to'), page = Math.max(1, +p.get('page') || 1);
    const all = localOrders().concat(((snap && snap.orders) || []).map(overlay));
    const rows = all.filter((o) => (st === 'all' || o.status === st)
      && (!qq || [o.code, o.client_name, o.phone].some((v) => String(v || '').toLowerCase().includes(qq)))
      && (!from || o.day >= from) && (!to || o.day <= to));
    return { orders: rows.slice((page - 1) * 50, page * 50), total: rows.length, page, pages: Math.ceil(rows.length / 50), offline: true };
  }

  /* ── Lecture hors ligne ───────────────────────────────────────────── */
  // Hors ligne, chaque écran affiche la donnée la plus récente gardée sur
  // l'appareil : la copie de la base locale (snapshot) ou la dernière réponse
  // du serveur pour cet écran, selon laquelle est la plus fraîche.
  let lastStale = 0;
  function staleNote(at, filtered) {
    if (Date.now() - lastStale < 60e3) return;
    lastStale = Date.now();
    const t = at ? new Date(at).toLocaleString('fr-FR', { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : null;
    toastMsg('Hors ligne : données ' + (t ? 'du ' + t : 'gardées sur l\'appareil')
      + (filtered ? ' (dernière recherche enregistrée, filtres non appliqués)' : ''), 'err');
  }
  const snapAt = () => (snap && snap.at ? Date.parse(snap.at) : 0);
  // Dernière réponse gardée pour la même adresse sans tenir compte des filtres.
  async function samePath(path) {
    const keys = (meta.cacheKeys || []).filter((k) => k.split('?')[0] === path);
    for (let i = keys.length - 1; i >= 0; i--) {
      const c = await get('c:' + keys[i]);
      if (c) return c;
    }
    return null;
  }
  const paidOf = (o) => (o.payments || []).reduce((t, p) => t + (+p.amount || 0), 0);
  // Fiches clients de la base locale, avec les créations et modifications en attente.
  function allClients() {
    const list = ((snap && snap.clients) || []).map((c) => Object.assign({}, c));
    for (const op of queue) {
      if (op.kind === 'client') list.push(Object.assign({ email: '', address: '', notes: '' }, op.view));
      else if (op.kind === 'client_edit') {
        const c = list.find((x) => x.id === op.client_id);
        if (c) Object.assign(c, op.body);
      }
    }
    return list;
  }
  function snapClientOrders(id) {
    return ((snap && snap.orders) || []).filter((o) => o.client_id === id).map(overlay);
  }
  function snapClient(id) {
    const c = allClients().find((x) => x.id === id);
    if (!c) return null;
    const os = snapClientOrders(id), live = os.filter((o) => o.status !== 'annule');
    const due = live.reduce((t, o) => t + Math.max(0, o.total - paidOf(o)), 0);
    const prior = live.filter((o) => o.kind === 'dette').reduce((t, o) => t + Math.max(0, o.total - paidOf(o)), 0);
    return Object.assign({ email: '', address: '', notes: '' }, c, {
      total_orders: os.filter((o) => o.kind !== 'dette').length,
      ca: live.filter((o) => o.kind !== 'dette').reduce((t, o) => t + o.total, 0),
      due, prior_due: prior, partial: true,
      orders: os.slice(0, 50).map((o) => ({ id: o.id, code: o.code, type: o.type, kind: o.kind, debt_note: o.debt_note,
        total: o.total, status: o.status, day: o.day, promise_date: o.promise_date, paid: paidOf(o), balance: o.total - paidOf(o) }))
    });
  }
  function snapClientList() {
    return allClients().map((c) => {
      const x = snapClient(c.id);
      return { id: c.id, name: c.name, phone: c.phone, n: x.total_orders, ca: x.ca, due: x.due, prior_due: x.prior_due };
    }).sort((a, b) => b.ca - a.ca);
  }

  async function offlineGet(url) {
    const path = url.split('?')[0];
    let m;
    if ((m = path.match(/^\/api\/orders\/(-?\d+)$/))) {
      const o = findOrder(m[1]);
      if (o) return o;
      const c = await get('c:' + url);
      if (c) return overlay(c.data);
      throw Object.assign(new Error('Commande non disponible hors ligne'), { offline: true });
    }
    if (path === '/api/orders') return listOrders(url);
    if (path === '/api/clients/search') {
      const qq = (new URL(url, location.origin).searchParams.get('q') || '').toLowerCase();
      return allClients().filter((c) => c.name.toLowerCase().includes(qq) || String(c.phone || '').includes(qq))
        .slice(0, 10).map((c) => ({ id: c.id, name: c.name, phone: c.phone }));
    }
    if (path === '/api/catalog') return catalog();
    if (path === '/api/bootstrap') {
      if (meta.loggedOut) throw Object.assign(new Error('Non connecté'), { status: 401 });
      if (offUser()) return clone(offUser().boot);
    }
    // Session hors ligne d'un autre compte : les copies d'écrans du compte
    // précédent ne lui sont pas montrées, seulement la base locale.
    const foreign = meta.offlineUid && meta.offlineUid !== meta.userId;
    const c = foreign ? null : await get('c:' + url);
    // Fiches et listes que la base locale sait reconstruire : on prend la plus récente.
    // La base locale (rafraîchie toutes les 5 min) porte aussi les saisies en
    // attente : elle passe avant une copie d'écran à peine plus récente.
    const fresher = !c || snapAt() > c.at - 15 * 60e3;
    if (fresher && snap && snap.clients && snap.clients[0] && 'notes' in snap.clients[0]) {
      if (path === '/api/clients') { staleNote(snap.at); return snapClientList(); }
      if ((m = path.match(/^\/api\/clients\/(\d+)$/))) {
        const x = snapClient(+m[1]);
        if (x) { staleNote(snap.at); return x; }
      }
    }
    if (fresher && path === '/api/subscriptions' && snap && snap.subscriptions) { staleNote(snap.at); return localSubs(); }
    if (c) { staleNote(c.at); return withLocal(url, clone(c.data)); }
    if (foreign) throw Object.assign(new Error('Écran non disponible hors ligne pour ce compte'), { offline: true });
    const sp = await samePath(path);
    if (sp) { staleNote(sp.at, true); return sp.data; }
    throw offErr();
  }

  /* ── Base locale tenue à jour en arrière-plan ─────────────────────── */
  // Pendant que le réseau est là, l'appareil recharge les écrans principaux
  // (selon les droits de l'utilisateur) et ceux déjà consultés : une coupure
  // trouve ainsi chaque écran prêt, même jamais ouvert ce jour-là.
  const WARM = [
    ['stats.view', '/api/stats'], ['stats.view', '/api/late-orders'],
    ['creances.view', '/api/creances'], ['orders.view', '/api/reminders'], ['orders.view', '/api/reminders/links'],
    ['subscriptions.view', '/api/subscriptions'], ['clients.view', '/api/clients?limit=500'],
    ['expenses.create', '/api/expenses/meta'], ['cash.close', '/api/cash/history'], [null, '/api/permissions/me']
  ];
  const WARM_EVERY = 20 * 60e3;
  let warming = false;
  async function warm(raw, force) {
    await ready;
    if (warming || !online || !raw || document.hidden) return;
    if (!force && Date.now() - (meta.warmAt || 0) < WARM_EVERY) return;
    warming = true;
    try {
      const P = perms();
      const urls = WARM.filter(([p]) => !p || P[p]).map(([, u]) => u);
      for (const k of (meta.cacheKeys || []).slice(-30)) if (!urls.includes(k) && !/\/api\/(orders\/|cash\/report)/.test(k)) urls.push(k);
      for (const u of urls) {
        if (!online) break;
        try { cachePut(u, await timed(raw, u, {}, 15000)); }
        catch (e) { if (isNetErr(e)) break; /* droit retiré, écran supprimé : on passe */ }
      }
      meta.warmAt = Date.now();
      await set('meta', meta).catch(() => {});
    } finally { warming = false; }
  }

  /* ── Saisie hors ligne : construction des opérations ──────────────── */
  async function nextCode(day) {
    const k = day.slice(2).replace(/-/g, '');
    meta.seq = meta.seq || {};
    for (const d of Object.keys(meta.seq)) if (d !== k) delete meta.seq[d];
    meta.seq[k] = (meta.seq[k] || 0) + 1;
    await set('meta', meta);
    return 'LP-' + k + '-H' + meta.device + pad(meta.seq[k]);
  }

  // Mêmes règles que le serveur (src/routes/orders.js, createOrder).
  function priceOrder(b) {
    const u = user(), S = settings();
    if (!String(b.client || '').trim()) throw new Error('Nom du client requis');
    let items = null, weight = null, price_kg = null, kilo_items = null, subtotal = 0;
    if (b.type === 'kilo' && b.service === 'repassage') throw new Error('Le repassage se saisit par article');
    if (b.type === 'kilo') {
      weight = Math.round(+b.weight * 100) / 100;
      if (!(weight > 0) || weight > 1000) throw new Error('Poids invalide');
      price_kg = u.role === 'caissier' ? +S.kilo_price : Math.round(+b.price_kg || +S.kilo_price);
      if (!(price_kg > 0)) throw new Error('Tarif au kilo invalide');
      subtotal = Math.round(weight * price_kg);
      kilo_items = String(b.kilo_items || '').slice(0, 2000);
    } else {
      if (!Array.isArray(b.items) || !b.items.length) throw new Error('Le panier est vide');
      items = b.items.map((it) => {
        const c = catalog().find((x) => x.id === +it.id);
        const qty = Math.floor(+it.qty);
        if (!c || !(qty > 0) || qty > 1000) throw new Error('Article invalide');
        const price = b.express && c.price_express > 0 ? c.price_express : c.price;
        // Repassage seul : mêmes règles que checkServiceItem (src/routes/orders.js).
        const ironing = (c.category || '') === 'Repassage', wantIron = b.service === 'repassage';
        if (ironing !== wantIron) throw new Error(wantIron ? `« ${c.name} » n'est pas un article de repassage` : `« ${c.name} » est un article de repassage : faites un bon de repassage séparé`);
        if (wantIron && !(price > 0)) throw new Error(`Tarif de « ${c.name} » à définir dans le Catalogue`);
        subtotal += price * qty;
        return { id: c.id, name: c.name, icon: c.icon, price, qty, express: !!b.express };
      });
    }
    let discount = 0, discount_reason = null;
    if (u.role !== 'caissier' && +b.discount > 0) {
      const maxPct = +(S.max_discount_percent || 100);
      discount = Math.max(0, Math.min(Math.round(subtotal * maxPct / 100), Math.round(+b.discount)));
      if (discount > 0) {
        discount_reason = String(b.discount_reason || '').trim().slice(0, 200);
        if (!discount_reason) throw new Error('Motif de la remise obligatoire');
      }
    }
    return { items, weight, price_kg, kilo_items, subtotal, discount, discount_reason, total: subtotal - discount };
  }

  async function enqueue(op) {
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    await withLock('lp-queue', async () => {
      await reloadQueue();
      if (op.uid == null && user().id) op.uid = user().id;
      queue.push(op);
      await set('queue', queue);   // écrit sur l'appareil AVANT de confirmer à l'écran
    });
    render();
  }

  async function offlineOrder(b, forcedId) {
    const P = perms();
    if (!P['orders.create']) throw new Error('Accès refusé');
    const pr = priceOrder(b);
    const now = new Date(), day = localDay(now), u = user();
    const id = forcedId || uuid(), code = await nextCode(day), tok = token(), at = now.toISOString();
    const name = String(b.client).trim().slice(0, 100), phone = String(b.phone || '').trim().slice(0, 40);
    const payments = [];
    if (b.payment !== 'Crédit') payments.push({ amount: pr.total, method: b.payment, created_at: at, created_by: u.username, pending: true });
    else {
      const ac = Math.max(0, Math.min(pr.total, Math.round(+b.acompte || 0)));
      if (ac > 0) payments.push({ amount: ac, method: b.acompte_method === 'Mobile Money' ? 'Mobile Money' : 'Espèces', created_at: at, created_by: u.username, pending: true });
    }
    const paid = payments.reduce((s, p) => s + p.amount, 0);
    const view = Object.assign({
      id: -Date.now(), uuid: id, client_uuid: id, local: true, code, type: b.type === 'kilo' ? 'kilo' : 'article',
      service: b.service === 'repassage' ? 'repassage' : 'nettoyage', stained: b.service === 'repassage' && !!b.stained,
      client_name: name, phone, status: 'depose', payment_mode: b.payment,
      promise_date: /^\d{4}-\d{2}-\d{2}$/.test(b.promise_date || '') ? b.promise_date : null,
      day, created_at: at, created_by: u.username, track_token: tok, payments, paid_total: paid,
      status_history: [{ old_status: null, new_status: 'depose', changed_at: at, changed_by: u.username, note: 'Saisie hors ligne' }]
    }, pr);
    view.balance = view.total - paid;
    await enqueue({ id, kind: 'order', at, by: u.username, body: b, code, track_token: tok, expected_total: pr.total,
      local_id: view.id, label: code + ' — ' + name, view });
    return overlay(view);
  }

  async function offlineOrderOp(kind, rawId, fields, forcedId) {
    const P = perms();
    const o = findOrder(rawId);
    if (!o) throw new Error('Commande non disponible hors ligne');
    // Paiement reçu pendant une coupure, saisi plus tard : on garde son heure réelle.
    const paidAt = kind === 'pay' && fields.paid_at && !isNaN(Date.parse(fields.paid_at)) ? new Date(fields.paid_at).toISOString() : null;
    if (kind === 'pay') {
      if (!P['payments.create']) throw new Error('Accès refusé');
      const amount = Math.round(+fields.amount);
      if (!(amount > 0)) throw new Error('Montant invalide');
      if (!['Espèces', 'Mobile Money'].includes(fields.method)) throw new Error('Mode de règlement invalide');
      if (o.status === 'annule') throw new Error('Commande annulée');
      if (o.balance <= 0) throw new Error('Commande déjà intégralement réglée');
      fields = { amount: Math.min(amount, o.balance), method: fields.method };
    } else {
      const st = fields.status, T = { depose: ['traitement'], traitement: ['pret'], pret: ['livre'] };
      if (st === 'annule') {
        if (!P['orders.cancel']) throw new Error('Annulation non autorisée pour votre rôle');
        if (!['depose', 'traitement', 'pret'].includes(o.status)) throw new Error('Impossible d\'annuler une commande ' + o.status);
        if ((o.paid_total || 0) > 0 || o.invoice_no) throw new Error('Pas de connexion Internet : une commande déjà payée ou facturée s\'annule en ligne, par le gérant.');
      } else {
        if (!P['orders.status']) throw new Error('Changement de statut non autorisé pour votre rôle');
        if (!(T[o.status] || []).includes(st)) throw new Error('Transition ' + o.status + ' → ' + st + ' non autorisée');
        if (st === 'livre' && o.balance > 0 && user().role === 'caissier') throw new Error('Solde impayé : ' + o.balance + ' F. Encaissez avant de livrer.');
      }
      fields = { status: st, note: String(fields.note || '').slice(0, 300) || null };
    }
    const ref = o.local ? { order_uuid: o.uuid } : { order_id: o.id, order_uuid: o.client_uuid || undefined };
    await enqueue(Object.assign({ id: forcedId || uuid(), kind, at: paidAt || new Date().toISOString(), by: user().username,
      label: o.code + (kind === 'pay' ? ' — encaissement ' + fields.amount + ' F' : ' — ' + fields.status) }, ref, fields));
    return findOrder(o.id);
  }

  function localSubs() {
    const subs = clone((snap && snap.subscriptions) || []);
    for (const op of queue) {
      if (op.kind !== 'sub_use') continue;
      const x = subs.find((v) => v.id === op.subscription_id);
      if (!x) continue;
      x.used_articles += op.quantity;
      if (x.used_articles >= x.total_articles) x.status = 'épuisé';
      x.pending = true;
    }
    return subs;
  }

  // Autres saisies possibles hors ligne (décision du 2026-12-06) : fiche client,
  // détachage terminé, règlement global d'un client, crédit d'abonnement,
  // dépense, lien client envoyé. Le serveur refait toutes les vérifications.
  const WRITES = [
    ['POST', /^\/api\/clients$/, 'client'],
    ['PUT', /^\/api\/clients\/(-?\d+)$/, 'client_edit'],
    ['POST', /^\/api\/clients\/(-?\d+)\/pay$/, 'cpay'],
    ['PUT', /^\/api\/orders\/(-?\d+)\/stage$/, 'stage'],
    ['POST', /^\/api\/subscriptions\/(\d+)\/use$/, 'sub_use'],
    ['POST', /^\/api\/expenses$/, 'expense'],
    ['POST', /^\/api\/reminders\/links\/(\d+)\/sent$/, 'link_sent']
  ];
  const UUID_ONLINE = { cpay: 1, sub_use: 1, expense: 1 };   // routes en ligne qui acceptent client_uuid
  const clientFields = (b) => ({ name: String(b.name || '').trim().slice(0, 100), phone: String(b.phone || '').trim().slice(0, 40),
    email: String(b.email || '').trim().slice(0, 200), address: String(b.address || '').trim().slice(0, 300), notes: String(b.notes || '').trim().slice(0, 1000) });
  const notSent = () => new Error('Cette fiche n\'est pas encore envoyée au serveur : réessayez après la synchronisation.');

  async function offlineWrite(kind, arg, b, forcedId) {
    const P = perms(), u = user(), at = new Date().toISOString(), id = forcedId || uuid();
    const need = (p, msg) => { if (!P[p]) throw new Error(msg || 'Accès refusé'); };
    const base = { id, kind, at, by: u.username };
    if (kind === 'client') {
      need('clients.create');
      const f = clientFields(b);
      if (!f.name) throw new Error('Nom requis');
      if (allClients().some((c) => c.name.toLowerCase() === f.name.toLowerCase() && String(c.phone || '') === f.phone)) throw new Error('Ce client existe déjà');
      const view = Object.assign({ id: -Date.now(), local: true }, f);
      await enqueue(Object.assign(base, { body: f, view, label: 'Nouveau client — ' + f.name }));
      return view;
    }
    if (kind === 'client_edit') {
      need('clients.edit');
      const cid = +arg;
      if (cid < 0) throw notSent();
      const f = clientFields(b);
      if (!f.name) throw new Error('Nom requis');
      const old = allClients().find((c) => c.id === cid);
      if (!old) throw new Error('Fiche client non disponible hors ligne');
      await enqueue(Object.assign(base, { client_id: cid, body: f, label: 'Fiche client — ' + f.name }));
      return Object.assign({}, old, f);
    }
    if (kind === 'cpay') {
      need('payments.create');
      const cid = +arg, amount = Math.round(+b.amount);
      if (cid < 0) throw notSent();
      if (!['Espèces', 'Mobile Money'].includes(b.method)) throw new Error('Mode de règlement invalide');
      if (!(amount > 0)) throw new Error('Montant invalide');
      const c = snapClient(cid);
      if (!c) throw new Error('Fiche client non disponible hors ligne');
      const open = ((snap && snap.orders) || []).filter((o) => o.client_id === cid && o.status !== 'annule').map(overlay)
        .sort((a, z) => (a.day < z.day ? -1 : a.day > z.day ? 1 : a.id - z.id));
      const due = open.reduce((t, o) => t + Math.max(0, o.total - paidOf(o)), 0);
      if (due <= 0) throw new Error('Ce client ne doit rien');
      if (amount > due) throw new Error('Montant supérieur au dû (' + due + ' FCFA)');
      let left = amount;
      const alloc = [];
      for (const o of open) {
        if (left <= 0) break;
        const bal = o.total - paidOf(o);
        if (bal <= 0) continue;
        const part = Math.min(bal, left);
        alloc.push({ order_id: o.id, code: o.code, amount: part, kind: o.kind });
        left -= part;
      }
      await enqueue(Object.assign(base, { client_id: cid, amount, method: b.method, alloc, label: c.name + ' — règlement ' + amount + ' F' }));
      return { ok: true, amount, applied: alloc.map((a) => Object.assign({ invoice_no: null }, a)), offline: true };
    }
    if (kind === 'stage') {
      need('orders.status', 'Changement d\'étape non autorisé pour votre rôle');
      const o = findOrder(arg);
      if (!o) throw new Error('Commande non disponible hors ligne');
      if (o.service !== 'repassage' || o.status !== 'traitement' || o.stage !== 'detachage') throw new Error('Cette commande n\'est pas au détachage');
      const ref = o.local ? { order_uuid: o.uuid } : { order_id: o.id, order_uuid: o.client_uuid || undefined };
      await enqueue(Object.assign(base, ref, { label: o.code + ' — détachage terminé' }));
      return findOrder(o.id);
    }
    if (kind === 'sub_use') {
      need('subscriptions.use');
      const sid = +arg, qty = Math.floor(+(b.quantity || 1));
      if (!(qty >= 1 && qty <= 1000)) throw new Error('Quantité invalide');
      const sub = localSubs().find((x) => x.id === sid);
      if (!sub) throw new Error('Abonnement non disponible hors ligne');
      if (sub.status !== 'actif') throw new Error('Abonnement non actif');
      if (sub.used_articles + qty > sub.total_articles) throw new Error('Crédit insuffisant');
      await enqueue(Object.assign(base, { subscription_id: sid, quantity: qty, label: (sub.client_name || 'Abonnement') + ' — ' + qty + ' article(s) d\'abonnement' }));
      return localSubs().find((x) => x.id === sid);
    }
    if (kind === 'expense') {
      need('expenses.create');
      const f = { category: b.category, method: b.method, label: String(b.label || '').trim().slice(0, 200), amount: Math.round(+b.amount) };
      if (!f.label) throw new Error('Libellé requis');
      if (!(f.amount > 0) || f.amount > 100000000) throw new Error('Montant invalide');
      if (!f.category || !f.method) throw new Error('Catégorie et mode de paiement requis');
      await enqueue(Object.assign(base, { body: f, label: 'Dépense — ' + f.label + ' ' + f.amount + ' F' }));
      return Object.assign({ id: -Date.now(), day: localDay(new Date()), created_at: at, created_by: u.username, local: true }, f);
    }
    if (kind === 'link_sent') {
      await enqueue(Object.assign(base, { client_id: +arg, label: 'Lien client envoyé' }));
      return { ok: true };
    }
    throw new Error('Opération inconnue');
  }

  // Encaissements en attente, par client : les créances affichées en tiennent
  // compte (sinon un client qui a payé pendant la coupure paraîtrait encore débiteur).
  function pendingPaidByClient() {
    const m = new Map();
    for (const op of queue) {
      let cid = null, amt = 0;
      if (op.kind === 'cpay') { cid = op.client_id; amt = op.amount; }
      else if (op.kind === 'pay') {
        const o = op.order_id ? ((snap && snap.orders) || []).find((x) => x.id === op.order_id) : null;
        if (o) { cid = o.client_id; amt = op.amount; }
      }
      if (cid) m.set(cid, (m.get(cid) || 0) + amt);
    }
    return m;
  }
  function creancesLocal(data) {
    const m = pendingPaidByClient();
    if (!m.size || !data || !Array.isArray(data.clients)) return data;
    const clients = data.clients.map((c) => {
      const p = Math.min(m.get(c.id) || 0, c.due);
      return p ? Object.assign({}, c, { due: c.due - p, paid: c.paid + p, pending: true }) : c;
    }).filter((c) => c.due > 0);
    return Object.assign({}, data, { clients, count: clients.length,
      total_due: clients.reduce((t, c) => t + c.due, 0), prior_due: clients.reduce((t, c) => t + Math.min(c.prior_due, c.due), 0) });
  }

  // Réponse serveur + saisies hors ligne pas encore envoyées.
  function withLocal(url, data) {
    const path = url.split('?')[0];
    if (path === '/api/creances') return creancesLocal(data);
    if (/^\/api\/orders\/\d+$/.test(path)) return overlay(data);
    if (path === '/api/orders' && data && data.orders) {
      data.orders = data.orders.map(overlay);
      const p = new URL(url, location.origin).searchParams;
      if ((+p.get('page') || 1) === 1 && !p.get('from') && !p.get('to')) {
        const st = p.get('status') || 'all', qq = (p.get('q') || '').toLowerCase();
        const mine = localOrders().filter((o) => (st === 'all' || o.status === st)
          && (!qq || [o.code, o.client_name, o.phone].some((v) => String(v || '').toLowerCase().includes(qq))));
        data.orders = mine.concat(data.orders);
      }
    }
    return data;
  }

  // Dernière réponse connue pour cette adresse (même utilisateur, moins de 12 h),
  // pour afficher un écran tout de suite pendant que le serveur répond.
  async function peek(url) {
    await ready;
    if (NO_CACHE.test(url)) return null;
    const u = user();
    if (!u.id || meta.userId !== u.id) return null;
    const c = await get('c:' + url);
    if (!c || !c.data || Date.now() - c.at > 12 * 3600e3) return null;
    return withLocal(url, clone(c.data));
  }

  /* ── Connexion hors ligne ─────────────────────────────────────────── */
  // Un employé qui s'est déjà connecté en ligne sur CET appareil peut rouvrir
  // sa session sans Internet, avec le même mot de passe, pendant 3 jours au
  // plus après sa dernière connexion en ligne. L'appareil ne garde qu'une
  // empreinte lente du mot de passe (PBKDF2), jamais le mot de passe.
  // Ses saisies ne partent au serveur que sous SA session en ligne : le serveur
  // revérifie ses droits comme pour toute saisie, rien n'est cru sur parole.
  const OFF_LOGIN_MAX = 3 * 86400e3, PBKDF2_ITER = 210000;
  const hex = (b) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');
  async function pwdHash(pwd, saltHex, iter) {
    const salt = new Uint8Array(saltHex.match(/../g).map((x) => parseInt(x, 16)));
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pwd), 'PBKDF2', false, ['deriveBits']);
    return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, key, 256));
  }
  const userKey = (name) => String(name || '').trim().toLowerCase();
  async function saveAccounts() { await set('accounts', accounts).catch(() => {}); }
  async function rememberPassword(username, pwd, uid) {
    if (!crypto.subtle || !username || !pwd) return;
    const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
    const a = accounts[userKey(username)] || {};
    Object.assign(a, { uid: uid || a.uid, salt, iter: PBKDF2_ITER, hash: await pwdHash(pwd, salt, PBKDF2_ITER), at: Date.now() });
    if (!a.boot && a.uid) {
      const c = await get('c:/api/bootstrap');
      if (c && c.data && c.data.user && c.data.user.id === a.uid) a.boot = c.data;
    }
    accounts[userKey(username)] = a;
    await saveAccounts();
  }
  async function forgetAccount(username) {
    if (!accounts[userKey(username)]) return;
    delete accounts[userKey(username)];
    await saveAccounts();
  }
  function accountByUid(uid) { return Object.values(accounts).find((a) => a.uid === uid) || null; }
  const offUser = () => (meta.offlineUid ? accountByUid(meta.offlineUid) : null);
  async function offlineLogin(username, pwd) {
    const a = accounts[userKey(username)];
    const noNet = 'Pas de connexion Internet : seul un compte déjà connecté sur cet appareil peut s\'ouvrir hors ligne.';
    if (!a || !a.hash || !a.boot) throw new Error(noNet);
    if (Date.now() - a.at > OFF_LOGIN_MAX) throw new Error('Pas de connexion Internet, et la dernière connexion en ligne de ce compte date de plus de 3 jours : connectez-vous dès le retour du réseau.');
    if (!crypto.subtle || await pwdHash(String(pwd || ''), a.salt, a.iter) !== a.hash) throw new Error('Identifiants incorrects');
    meta.offlineUid = a.uid; meta.loggedOut = false;
    await set('meta', meta).catch(() => {});
    toastMsg('Session ouverte hors ligne : vos saisies partiront à votre prochaine connexion en ligne', 'ok');
    return { user: clone(a.boot.user), offline: true };
  }
  // Retour du réseau pendant une session ouverte hors ligne : le serveur doit
  // confirmer l'identité. Si l'appareil porte encore la session d'un autre
  // compte (ou plus aucune), on repasse par l'écran de connexion.
  let reconciling = false;
  async function reconcile(raw) {
    if (!meta.offlineUid || reconciling || !raw) return;
    reconciling = true;
    try {
      let me = null;
      try { me = await timed(raw, '/api/bootstrap', {}, 15000); }
      catch (e) { if (isNetErr(e)) return; }
      if (me && me.user && me.user.id === meta.offlineUid) {
        meta.offlineUid = null; meta.userId = me.user.id;
        await set('meta', meta).catch(() => {});
        return sync();
      }
      meta.offlineUid = null; meta.loggedOut = true;
      await set('meta', meta).catch(() => {});
      await raw('/api/logout', { method: 'POST' }).catch(() => {});
      toastMsg('Connexion rétablie : reconnectez-vous pour envoyer vos saisies', 'err');
      setTimeout(() => location.reload(), 1500);
    } finally { reconciling = false; }
  }

  /* ── Point d'entrée de toutes les requêtes de l'appli ─────────────── */
  async function call(url, opts, raw) {
    await ready;
    const method = String((opts && opts.method) || 'GET').toUpperCase();
    if (/^\/api\/(login|logout|password|version)\b/.test(url)) {
      let b = {};
      try { b = opts && opts.body ? JSON.parse(opts.body) : {}; } catch (_) { b = {}; }
      try {
        const r = await raw(url, opts);
        if (url === '/api/login' && r && r.user) {
          meta.offlineUid = null; meta.loggedOut = false; await set('meta', meta).catch(() => {});
          rememberPassword(b.username, b.password, r.user.id).catch(() => {});
        }
        if (url === '/api/password' && user().username) rememberPassword(user().username, b.password, user().id).catch(() => {});
        return r;
      } catch (e) {
        if (isNetErr(e) && url === '/api/login') { setOnline(false); return offlineLogin(b.username, b.password); }
        // Mot de passe refusé ou compte désactivé : l'appareil oublie ce compte.
        if (url === '/api/login' && (e.status === 401 || e.status === 403)) forgetAccount(b.username).catch(() => {});
        throw e;
      }
    }

    // Session ouverte hors ligne : l'appli démarre avec les réglages gardés pour ce compte.
    if (url === '/api/bootstrap' && method === 'GET') {
      if (meta.loggedOut) {
        // Déconnecté pendant la coupure : la session restée sur le serveur est fermée.
        if (online) await raw('/api/logout', { method: 'POST' }).catch(() => {});
        throw Object.assign(new Error('Non connecté'), { status: 401 });
      }
      const ou = offUser();
      if (ou && (!online || reconciling)) return clone(ou.boot);
      if (ou && online) { reconcile(raw); return clone(ou.boot); }
    }

    // Commande créée hors ligne puis envoyée : son numéro local renvoie vers le vrai.
    const lm = url.match(/^\/api\/orders\/(-\d+)(\/.*)?$/);
    if (lm && idmap[lm[1]]) url = '/api/orders/' + idmap[lm[1]] + (lm[2] || '');
    const isLocal = /^\/api\/orders\/-\d+/.test(url);

    if (method === 'GET') {
      if (isLocal) return offlineGet(url);
      if (!online) return offlineGet(url);
      let data;
      try {
        data = await timed(raw, url, opts, 12000);
      } catch (e) {
        if (!isNetErr(e)) throw e;
        setOnline(false);
        return offlineGet(url);
      }
      setOnline(true);
      if (url === '/api/bootstrap') onBootstrap(data, raw);
      // Copie figée avant les ajouts locaux ci-dessous (sinon la copie gardée
      // contenait déjà les saisies en attente, ajoutées une 2e fois à la relecture).
      if (!NO_CACHE.test(url)) cachePut(url, clone(data));
      return withLocal(url, data);
    }

    // Écritures : création de commande, encaissement, changement d'étape.
    let kind = null, m, body = {};
    try { body = opts.body ? JSON.parse(opts.body) : {}; } catch (_) { body = {}; }
    delete body.client_uuid;
    if (method === 'POST' && url === '/api/orders') kind = 'order';
    else if (method === 'POST' && (m = url.match(/^\/api\/orders\/(-?\d+)\/pay$/))) kind = 'pay';
    else if (method === 'PUT' && (m = url.match(/^\/api\/orders\/(-?\d+)\/status$/))) kind = 'status';

    let other = null, om = null;
    if (!kind) for (const [mt, re, k] of WRITES) if (method === mt && (om = url.match(re))) { other = k; break; }
    if (other) {
      const arg = om[1];
      const local = (other === 'stage' && isLocal) || (/^client/.test(other) || other === 'cpay') && +arg < 0;
      if (local || queue.length || !online) { const r = await offlineWrite(other, arg, body); sync(); return r; }
      if (UUID_ONLINE[other]) body.client_uuid = uuid();
      try {
        const r = await timed(raw, url, Object.assign({}, opts, { body: JSON.stringify(body) }), 15000);
        setOnline(true);
        return r;
      } catch (e) {
        if (!isNetErr(e)) throw e;
        setOnline(false);
        // Réponse perdue : même identifiant dans la file, le serveur ne compte pas deux fois.
        const sentId = body.client_uuid;
        delete body.client_uuid;
        return offlineWrite(other, arg, body, sentId);
      }
    }

    if (!kind) {
      if (isLocal) throw new Error('Cette commande n\'est pas encore envoyée au serveur : réessayez après la synchronisation.');
      try { const r = await raw(url, opts); setOnline(true); return r; }
      catch (e) { if (isNetErr(e)) { setOnline(false); throw offErr(); } throw e; }
    }

    const doOffline = () => kind === 'order' ? offlineOrder(body) : offlineOrderOp(kind, m[1], body);
    // Saisies déjà en attente : la nouvelle passe derrière elles, pour garder l'ordre.
    if (isLocal || queue.length || !online) {
      const r = await doOffline();
      sync();
      return r;
    }
    if (kind === 'order') body.client_uuid = body.client_uuid || uuid();
    else body.client_uuid = uuid();
    try {
      const r = await timed(raw, url, Object.assign({}, opts, { body: JSON.stringify(body) }), 15000);
      setOnline(true);
      return overlay(r);
    } catch (e) {
      if (!isNetErr(e)) throw e;
      setOnline(false);
      // Réponse perdue : la saisie part dans la file avec le même identifiant
      // (si le serveur l'avait déjà reçue, la synchronisation la retrouve).
      const sentId = body.client_uuid;
      delete body.client_uuid;
      return kind === 'order' ? offlineOrder(body, sentId) : offlineOrderOp(kind, m[1], body, sentId);
    }
  }

  async function onBootstrap(data, raw) {
    if (!data || !data.user) return;
    if (meta.userId && meta.userId !== data.user.id) await clearReadCache();
    meta.userId = data.user.id; meta.loggedOut = false;
    await set('meta', meta).catch(() => {});
    const a = accountByUid(data.user.id);
    if (a) { a.boot = clone(data); a.at = Date.now(); await saveAccounts(); }
    authNeeded = false;
    setTimeout(() => { refreshSnapshot(raw).then(() => warm(raw, true)); sync(); render(); cacheShell(); }, 0);
  }

  /* ── Synchronisation ──────────────────────────────────────────────── */
  // Saisies que la session actuelle peut envoyer : les siennes, sauf celles qui
  // touchent une commande encore bloquée derrière la saisie d'un autre compte.
  const orderKey = (op) => op.kind === 'order' ? op.id
    : op.client_id ? 'client:' + op.client_id
    : (op.order_uuid || (op.order_id ? 'id:' + op.order_id : null));
  function sendable() {
    const held = new Set(), out = [];
    const me = meta.offlineUid || meta.userId;
    for (const op of queue) {
      const k = orderKey(op);
      const mine = op.uid == null || op.uid === me;
      if (!mine || (k && held.has(k)) || (op.order_uuid && held.has(op.order_uuid))) { if (k) held.add(k); continue; }
      out.push(op);
    }
    return out;
  }
  let RAW = null;
  async function sync() {
    await ready;
    const raw = RAW || (typeof window.__rawApi === 'function' ? window.__rawApi : null);
    if (!raw || syncing || !queue.length || meta.offlineUid) return;
    syncing = true; render();
    const sent = [], notes = [], failed = [];
    try {
      await withLock('lp-sync', async () => {
        await reloadQueue();
        while (queue.length) {
          const batch = sendable().slice(0, 10);
          if (!batch.length) return;
          let res;
          try {
            res = await timed(raw, '/api/offline/sync', { method: 'POST',
              body: JSON.stringify({ ops: batch.map((op) => Object.assign({}, op, { view: undefined })) }) }, 30000);
          } catch (e) {
            if (e.status === 401) authNeeded = true;
            else if (isNetErr(e)) setOnline(false);
            return;
          }
          setOnline(true); authNeeded = false;
          let stop = false, removed = 0;
          await withLock('lp-queue', async () => {
            await reloadQueue();
            for (const r of res.results || []) {
              const op = queue.find((o) => o.id === r.id);
              if (!op) continue;
              if (r.retry) { stop = true; break; }
              queue = queue.filter((o) => o !== op); removed++;
              if (r.ok) {
                sent.push(op);
                if (op.kind === 'order') {
                  idmap[op.local_id] = r.order_id;
                  if (r.code !== op.code) notes.push(`La commande ${op.code} a le numéro ${r.code}`);
                }
                (r.warnings || []).forEach((w) => notes.push(`${op.label} : ${w}`));
              } else {
                const c = { op: Object.assign({}, op, { view: undefined }), error: r.error, at: new Date().toISOString() };
                conflicts.push(c); failed.push(c);
              }
            }
            await set('queue', queue); await set('conflicts', conflicts); await set('idmap', idmap);
          });
          if (stop || !removed) return;
        }
      });
    } finally {
      syncing = false;
      render();
    }
    if (sent.length || failed.length) {
      refreshSnapshot(raw);
      lastNotice = { at: new Date().toISOString(), sent: sent.length, notes, failed: failed.length };
      if (notes.length || failed.length) showPanel();
      else toastMsg(sent.length + ' opération' + (sent.length > 1 ? 's envoyées' : ' envoyée') + ' au serveur', 'ok');
      refreshPage();
    }
  }

  // Après l'envoi, une commande locale à l'écran est remplacée par la vraie.
  function refreshPage() {
    try {
      const cp = typeof currentPage !== 'undefined' ? currentPage : null;
      if (cp === 'orders') window.loadOrders();
      if (cp === 'dashboard') window.loadDashboard();
    } catch (_) { /* rien */ }
  }

  /* ── Indicateur et panneau ────────────────────────────────────────── */
  function render() {
    const bar = document.querySelector('#topbar .actions');
    if (!bar) return;
    let pill = document.getElementById('net-pill');
    if (!pill) {
      pill = document.createElement('button');
      pill.id = 'net-pill'; pill.type = 'button'; pill.className = 'net-pill';
      pill.onclick = showPanel;
      bar.insertBefore(pill, bar.firstChild);
    }
    const n = queue.length, k = conflicts.length;
    let txt = '', cls = '';
    if (!online) { txt = 'Hors ligne'; cls = 'off'; }
    else if (authNeeded && n) { txt = 'Reconnexion requise'; cls = 'off'; }
    else if (syncing) { txt = 'Envoi…'; cls = 'sync'; }
    else if (n) { txt = 'En attente'; cls = 'sync'; }
    if (n) txt += ' · ' + n;
    if (k) { txt = (txt ? txt + ' · ' : '') + k + ' à vérifier'; cls = cls || 'warn'; }
    pill.hidden = !txt;
    pill.className = 'net-pill ' + cls;
    pill.innerHTML = '<i></i><span>' + txt + '</span>';
    pill.title = !online ? 'Pas de connexion Internet. Les saisies sont gardées sur cet appareil.' : 'Saisies hors ligne';
    document.documentElement.classList.toggle('is-offline', !online);
    if (document.body) watchOnlineOnly();
  }

  const h = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const when = (iso) => new Date(iso).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  function showPanel() {
    if (typeof window.showModal !== 'function') return;
    let b = '<h3>Connexion et saisies hors ligne</h3>';
    b += '<p class="off-state">' + (online ? (authNeeded && queue.length ? '⚠️ Session expirée : reconnectez-vous pour envoyer les saisies.' : '✅ Connecté au serveur.') : '📴 Pas de connexion Internet. La caisse continue : commandes, encaissements et étapes sont gardés sur cet appareil.') + '</p>';
    if (snap) b += '<p class="muted off-small">Données des commandes à jour du ' + h(when(snap.at)) + '.</p>';
    if (lastNotice && (lastNotice.notes.length || lastNotice.failed)) {
      b += '<div class="off-box ok"><b>Dernier envoi (' + h(when(lastNotice.at)) + ') : ' + lastNotice.sent + ' opération(s) enregistrée(s).</b>' +
        (lastNotice.notes.length ? '<ul>' + lastNotice.notes.map((n) => '<li>' + h(n) + '</li>').join('') + '</ul>' : '') + '</div>';
    }
    b += '<h4>En attente d\'envoi (' + queue.length + ')</h4>';
    b += queue.length ? '<ul class="off-list">' + queue.map((op) => '<li><span>' + h(op.label) + '</span><small>' + h(when(op.at)) + '</small></li>').join('') + '</ul>' : '<p class="muted">Rien en attente.</p>';
    if (conflicts.length) {
      b += '<h4>À vérifier (' + conflicts.length + ')</h4><p class="muted off-small">Ces saisies ont été refusées par le serveur. Corrigez à la main si besoin (rendre la monnaie, refaire l\'opération), puis marquez-les comme vérifiées.</p>';
      b += '<ul class="off-list">' + conflicts.map((c, i) => '<li class="err"><span>' + h(c.op.label) + '<br><small>' + h(c.error) + '</small></span><button class="btn-o btn-sm" onclick="LPOFF.dismiss(' + i + ')">Vérifié</button></li>').join('') + '</ul>';
    }
    b += '<div class="actions"><button class="btn-o" onclick="closeModal()">Fermer</button>' +
      (queue.length ? (authNeeded ? '<button class="btn" onclick="location.reload()">Se reconnecter</button>' : '<button class="btn" onclick="LPOFF.sync().then(()=>{closeModal()})">Envoyer maintenant</button>') : '') + '</div>';
    window.showModal(b);
  }
  async function dismiss(i) {
    await withLock('lp-queue', async () => {
      await reloadQueue();
      conflicts.splice(i, 1);
      await set('conflicts', conflicts);
    });
    render(); showPanel();
  }

  async function beforeLogout() {
    await ready;
    if (queue.length && !confirm(queue.length + ' saisie(s) hors ligne ne sont pas encore envoyées. Elles restent sur cet appareil et partiront à la prochaine connexion.\n\nSe déconnecter quand même ?')) return false;
    // Hors ligne, la base locale reste : le compte suivant en a besoin pour travailler.
    if (online && !meta.offlineUid) await clearReadCache();
    else meta.loggedOut = true;
    if (!online) meta.offlineUid = null;
    else meta.userId = null;
    await set('meta', meta).catch(() => {});
    return true;
  }

  /* ── Démarrage sans Internet : copie locale de l'application ─────── */
  async function cacheShell() {
    if (!('caches' in window) || !window.APP_VERSION) return;
    try {
      if (meta.shell === window.APP_VERSION && await caches.has('lp-shell')) return;
      await caches.delete('lp-shell');
      const c = await caches.open('lp-shell');
      const urls = ['/', '/manifest.json', '/fonts/jakarta.woff2', '/icons/icon-192.png'];
      document.querySelectorAll('script[src^="/"]').forEach((s) => urls.push(s.getAttribute('src')));
      document.querySelectorAll('link[rel="stylesheet"][href^="/"]').forEach((l) => urls.push(l.getAttribute('href')));
      await c.addAll(urls);
      meta.shell = window.APP_VERSION;
      await set('meta', meta);
    } catch (_) { /* hors ligne au chargement : on réessaiera */ }
  }

  /* ── Boutons réservés au mode en ligne ───────────────────────────── */
  // Hors ligne, ces actions (clôture, versements, prix, réglages, droits,
  // suppressions, modification d'une commande, facture…) sont grisées avec
  // « Nécessite Internet », au lieu d'échouer après le clic.
  const ONLINE_ONLY = /^\s*(closeCash|saveDeposit|deleteDeposit|findDepositClosing|deleteExpense|saveCatalogItem|deleteCatalogItem|editCatalogItem|showCatalogModal|savePermissions|saveSettings|savePrintLayout|savePickupSettings|removeLogo|saveUser|editUser|showUserModal|resetPortalLink|revokePortalLink|exportClosing|exportReport|remindPush|showEditOrderModal|submitEditOrder|makeInvoice|showDebtEntry|saveDebts|cancelDebt|saveSub|showSubModal|doChangePwd)\(/;
  function markOnlineOnly(root) {
    (root || document).querySelectorAll('button[onclick], a[onclick]').forEach((b) => {
      if (!ONLINE_ONLY.test(b.getAttribute('onclick') || '')) return;
      if (!online) {
        if (b.dataset.offOnly) return;
        b.dataset.offOnly = b.disabled ? 'was' : '1';
        b.disabled = true; b.classList.add('needs-net');
        b.dataset.offTitle = b.title || ''; b.title = 'Nécessite Internet';
      } else if (b.dataset.offOnly) {
        if (b.dataset.offOnly !== 'was') b.disabled = false;
        b.classList.remove('needs-net'); b.title = b.dataset.offTitle || '';
        delete b.dataset.offOnly; delete b.dataset.offTitle;
      }
    });
  }
  let markTimer = null;
  const mo = typeof MutationObserver === 'function' ? new MutationObserver(() => {
    if (online || markTimer) return;
    markTimer = setTimeout(() => { markTimer = null; markOnlineOnly(); }, 50);
  }) : null;
  function watchOnlineOnly() {
    markOnlineOnly();
    if (!mo) return;
    if (!online) mo.observe(document.body, { childList: true, subtree: true });
    else mo.disconnect();
  }

  /* ── Événements ───────────────────────────────────────────────────── */
  // Le système signale le retour du réseau : on vérifie tout de suite que le
  // serveur répond (au lieu d'attendre la vérification des 20 s).
  async function probe() {
    try { await fetch('/api/version', { cache: 'no-store' }).then((r) => { if (!r.ok) throw new Error(); }); setOnline(true); sync(); }
    catch (_) { /* toujours hors ligne */ }
  }
  window.addEventListener('online', () => { if (!online) probe(); else sync(); });
  window.addEventListener('offline', () => setOnline(false));
  // Hors ligne ou saisies en attente : on vérifie le retour du réseau toutes les 20 s.
  setInterval(async () => {
    await ready;
    if (syncing) return;
    if (queue.length && online) return sync();
    if (!online) {
      try { await fetch('/api/version', { cache: 'no-store' }).then((r) => { if (!r.ok) throw new Error(); }); setOnline(true); } catch (_) { /* toujours hors ligne */ }
    }
  }, 20000);
  // Copie des commandes en cours rafraîchie toutes les 5 minutes.
  setInterval(() => { if (online && RAW) { refreshSnapshot(RAW); warm(RAW); } }, 5 * 60e3);
  document.addEventListener('DOMContentLoaded', () => ready.then(render));
  ready.then(render);

  window.LPOFF = {
    call(url, opts, raw) { RAW = RAW || raw; return call(url, opts || {}, raw); },
    peek,
    sync, dismiss, beforeLogout, showPanel,
    state: () => ({ online, queue: queue.length, conflicts: conflicts.length, syncing, authNeeded, snapAt: snap && snap.at, warmAt: meta.warmAt || null, shell: meta.shell })
  };
})();
