'use strict';
// Test de fumée : démarre le vrai serveur contre un vrai PostgreSQL et
// parcourt les parcours principaux de la caisse.
//
//   TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres npm test
//
// TEST_DATABASE_URL doit pointer vers une base d'administration : chaque
// scénario crée sa propre base jetable, puis la supprime.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { Client } = require('pg');

const ADMIN_URL = process.env.TEST_DATABASE_URL || 'postgres://postgres:postgres@localhost:5432/postgres';
const ROOT = path.join(__dirname, '..');
let nextPort = 3900 + Math.floor(Math.random() * 50);
const DB_OF_BASE = new Map(); // base URL du serveur → nom de sa base

function dbUrl(name) {
  const u = new URL(ADMIN_URL);
  u.pathname = '/' + name;
  return u.toString();
}

async function withAdmin(fn) {
  const c = new Client({ connectionString: ADMIN_URL });
  await c.connect();
  try { return await fn(c); } finally { await c.end(); }
}

async function sql(name, text, params) {
  const c = new Client({ connectionString: dbUrl(name) });
  await c.connect();
  try { return await c.query(text, params); } finally { await c.end(); }
}

async function createDb(name) {
  await withAdmin((c) => c.query(`DROP DATABASE IF EXISTS ${name}`));
  await withAdmin((c) => c.query(`CREATE DATABASE ${name}`));
}

async function dropDb(name) {
  await withAdmin((c) => c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`));
}

// Démarre `node server.js` et attend qu'il écoute. Échoue si le processus
// s'arrête avant (ex. « Impossible de démarrer : … »).
function startServer(name, databaseUrl = dbUrl(name), extraEnv = {}) {
  const port = nextPort++;
  DB_OF_BASE.set(`http://127.0.0.1:${port}`, name);
  const child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, DATABASE_URL: databaseUrl, PORT: String(port), SESSION_SECRET: 'test-secret', VERCEL: '', VERCEL_ENV: '', NODE_ENV: '', INITIAL_ADMIN_PASSWORD: '', ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (d) => { output += d; });
  child.stderr.on('data', (d) => { output += d; });
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Serveur non démarré après 20 s :\n' + output)), 20000);
    child.stdout.on('data', () => {
      if (output.includes('démarré')) { clearTimeout(timer); resolve(); }
    });
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`Serveur arrêté (code ${code}) :\n${output}`)); });
  });
  return ready.then(() => ({
    base: `http://127.0.0.1:${port}`,
    child,
    output: () => output,
    alive: () => child.exitCode === null && child.signalCode === null,
    stop: () => new Promise((r) => { if (child.exitCode !== null) return r(); child.once('exit', r); child.kill('SIGTERM'); }),
  }));
}

function client(base) {
  let cookie = '';
  return async function call(method, url, body) {
    const res = await fetch(base + url, {
      method,
      headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const text = await res.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data };
  };
}

async function login(base, username, password) {
  const call = client(base);
  const r = await call('POST', '/api/login', { username, password });
  assert.equal(r.status, 200, `connexion ${username} : ${JSON.stringify(r.data)}`);
  // Le serveur bloque tout tant que le mot de passe initial n'est pas changé
  // (testé à part) : ici on lève l'obligation pour garder les mots de passe connus.
  if (r.data.user.must_change && DB_OF_BASE.has(base))
    await sql(DB_OF_BASE.get(base), 'UPDATE users SET must_change=false WHERE username=$1', [username]);
  return call;
}

// Parcours métier complet, commun aux deux scénarios.
async function businessFlow(srv, dbName) {
  const call = await login(srv.base, 'gerant', '0000');

  let r = await call('POST', '/api/password', { current: '0000', password: 'nouveau-mdp' });
  assert.equal(r.status, 200, JSON.stringify(r.data));

  r = await call('GET', '/api/bootstrap');
  assert.equal(r.status, 200);
  assert.ok(r.data.catalog.length > 0, 'catalogue initial présent');
  const item = r.data.catalog[0];

  // Commande à l'article, à crédit avec acompte
  r = await call('POST', '/api/orders', {
    client: 'Client Test', phone: '699000001', payment: 'Crédit', type: 'article',
    items: [{ id: item.id, qty: 3 }], acompte: 500, acompte_method: 'Espèces',
    discount: 100, discount_reason: 'fidélité',
  });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const order = r.data;
  assert.equal(order.total, item.price * 3 - 100);
  assert.equal(order.balance, order.total - 500);

  // Commande au kilo
  r = await call('POST', '/api/orders', {
    client: 'Client Kilo', phone: '699000002', payment: 'Mobile Money', type: 'kilo',
    weight: 2.5, kilo_items: '3 draps', promise_date: '2030-01-01',
  });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.kilo_items, '3 draps');

  // Paiement du solde
  r = await call('POST', `/api/orders/${order.id}/pay`, { amount: order.balance, method: 'Mobile Money' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.balance, 0);

  // Cycle de statuts jusqu'à la livraison (facture numérotée)
  for (const status of ['traitement', 'pret', 'livre']) {
    r = await call('PUT', `/api/orders/${order.id}/status`, { status, note: 'ok' });
    assert.equal(r.status, 200, `${status} : ${JSON.stringify(r.data)}`);
  }
  assert.equal(r.data.status, 'livre');
  assert.ok(r.data.invoice_no, 'numéro de facture attribué');

  // Suivi public
  r = await call('GET', `/api/track/${order.track_token}`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.status, 'livre');

  // Changement de prix + historique (P3.1) : faisait planter le serveur
  r = await call('PUT', `/api/catalog/${item.id}`, {
    name: item.name, price: item.price + 250, price_express: (item.price_express || 0) + 500,
    icon: item.icon, category: item.category,
  });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await call('GET', `/api/catalog/${item.id}/price-history`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.length, 1);
  assert.equal(r.data[0].new_price, item.price + 250);
  assert.equal(r.data[0].changed_by_name, 'gerant');

  // Clients et abonnements
  r = await call('GET', '/api/clients');
  assert.equal(r.status, 200);
  const cli = (Array.isArray(r.data) ? r.data : r.data.clients || r.data.rows || []).find((c) => c.name === 'Client Test');
  assert.ok(cli, 'client créé avec la commande');
  r = await call('POST', '/api/subscriptions', { client_id: cli.id, plan_name: 'Forfait 10', total_articles: 10, amount_paid: 8000 });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  r = await call('POST', `/api/subscriptions/${r.data.id}/use`, { quantity: 2 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.used_articles, 2);

  // Écrans de lecture : chacun touche d'autres colonnes du schéma
  for (const url of ['/api/orders', `/api/orders/${order.id}`, `/api/orders/${order.id}/payments`, '/api/stats',
    '/api/late-orders', '/api/reports', '/api/creances', '/api/activity-log', '/api/backup', '/api/users',
    '/api/permissions', '/api/subscriptions', `/api/clients/${cli.id}`]) {
    r = await call('GET', url);
    assert.equal(r.status, 200, `${url} : ${JSON.stringify(r.data).slice(0, 300)}`);
  }

  // Paramètres : réservés au gérant (étaient ouverts à tous depuis P3.6)
  const anon = client(srv.base);
  r = await anon('PUT', '/api/settings', { shop_name: 'X', kilo_price: 1, default_delay: 1, max_discount_percent: 100 });
  assert.equal(r.status, 401);
  const caissier = await login(srv.base, 'caissier', '1234');
  r = await caissier('PUT', '/api/settings', { shop_name: 'X', kilo_price: 1, default_delay: 1, max_discount_percent: 100 });
  assert.equal(r.status, 403);
  r = await call('PUT', '/api/settings', { shop_name: 'Light Pressing', kilo_price: 800, default_delay: 2, max_discount_percent: 50 });
  assert.equal(r.status, 200, JSON.stringify(r.data));

  // Une erreur SQL dans une route renvoie 500 sans tuer le processus
  await sql(dbName, 'ALTER TABLE price_history RENAME TO price_history_off');
  try {
    r = await call('PUT', `/api/catalog/${item.id}`, { name: item.name, price: item.price + 999, category: item.category });
    assert.equal(r.status, 500);
    assert.deepEqual(r.data, { error: 'Erreur serveur' });
  } finally {
    await sql(dbName, 'ALTER TABLE price_history_off RENAME TO price_history');
  }
  r = await call('GET', '/api/health');
  assert.equal(r.status, 200);
  assert.ok(srv.alive(), 'le serveur tourne toujours');

  return { call, order };
}

describe('base vierge', () => {
  const name = 'pp_smoke_fresh';
  let srv;
  before(async () => { await createDb(name); srv = await startServer(name); });
  after(async () => { if (srv) await srv.stop(); await dropDb(name); });

  test('démarre et crée les comptes initiaux', async () => {
    const { rows } = await sql(name, 'SELECT username, role, must_change FROM users ORDER BY id');
    assert.deepEqual(rows.map((u) => u.username), ['gerant', 'superviseur', 'caissier']);
  });

  test('mot de passe initial : tout est refusé tant qu\'il n\'est pas changé', async () => {
    const call = client(srv.base);
    let r = await call('POST', '/api/login', { username: 'caissier', password: '1234' });
    assert.equal(r.status, 200);
    assert.equal(r.data.user.must_change, true);
    r = await call('GET', '/api/orders');
    assert.equal(r.status, 403);
    assert.equal(r.data.must_change, true);
    r = await call('GET', '/api/bootstrap');
    assert.equal(r.status, 200);
  });

  test('parcours caisse complet', async () => {
    await businessFlow(srv, name);
  });

  test('applications natives : assetlinks, téléchargement, ouverture de l\'APK', async () => {
    const NATIVE = require('../src/native-apps.json');
    const get = (url, headers = {}) => fetch(srv.base + url, { headers, redirect: 'manual' });
    // Android vérifie ce fichier pour ouvrir l'APK en plein écran et lui confier les liens du site.
    let r = await get('/.well-known/assetlinks.json');
    assert.equal(r.status, 200);
    const links = await r.json();
    assert.equal(links[0].target.package_name, 'cm.lightpressing.app');
    assert.deepEqual(links[0].target.sha256_cert_fingerprints, NATIVE.androidSha256);
    assert.match(NATIVE.androidSha256[0], /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
    // Téléchargements : dernière version publiée sur GitHub Releases.
    r = await get('/app/android');
    assert.equal(r.status, 302);
    assert.equal(r.headers.get('location'), NATIVE.releasesBase + 'LightPressing.apk');
    r = await get('/app/windows');
    assert.equal(r.headers.get('location'), NATIVE.releasesBase + 'LightPressing-Setup.exe');
    // Page de téléchargement : la carte de l'appareil passe en premier.
    r = await get('/app', { 'user-agent': 'Mozilla/5.0 (Linux; Android 14; SM-A145F)' });
    let html = await r.text();
    assert.equal(r.status, 200);
    assert.ok(html.indexOf('/app/android') < html.indexOf('iPhone'), 'Android en premier sur un téléphone Android');
    r = await get('/app', { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' });
    html = await r.text();
    assert.ok(html.indexOf('iPhone') < html.indexOf('/app/android'), 'iPhone en premier sur un iPhone');
    // Ouverture de l'APK : personnel connecté → caisse ; client connecté → espace client ; sinon choix.
    r = await get('/demarrer?source=android&apk=' + NATIVE.androidVersionCode, { cookie: 'pp_session=x' });
    assert.equal(r.status, 302); assert.equal(r.headers.get('location'), '/');
    r = await get('/demarrer?apk=' + NATIVE.androidVersionCode, { cookie: 'pp_client=x' });
    assert.equal(r.status, 302); assert.equal(r.headers.get('location'), '/client/');
    // Sans cookie visible : un second passage interne (cookie SameSite=Strict), puis le choix.
    r = await get('/demarrer?apk=' + NATIVE.androidVersionCode);
    assert.match(await r.text(), new RegExp('location.replace\\("/demarrer\\?again=1&apk=' + NATIVE.androidVersionCode));
    r = await get('/demarrer?again=1&apk=' + NATIVE.androidVersionCode);
    html = await r.text();
    assert.equal(r.status, 200);
    assert.match(html, /Je suis client/); assert.match(html, /Personnel du pressing/);
    // Ancien APK : proposition de mise à jour avant d'entrer.
    r = await get('/demarrer?apk=0', { cookie: 'pp_session=x' });
    html = await r.text();
    assert.equal(r.status, 200);
    assert.match(html, /Nouvelle version disponible/); assert.match(html, /href="\/">Plus tard/);
  });

  test('les permissions fines sont appliquées par le serveur', async () => {
    const gerant = await login(srv.base, 'gerant', 'nouveau-mdp');
    const caissier = await login(srv.base, 'caissier', '1234');
    const item = (await gerant('GET', '/api/catalog')).data[0];
    let r = await caissier('POST', '/api/orders', { client: 'Perm', phone: '1', payment: 'Crédit', type: 'article', items: [{ id: item.id, qty: 1 }] });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const id = r.data.id;
    r = await gerant('PUT', '/api/permissions', { caissier: { 'payments.create': false, 'orders.status': false } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    r = await caissier('POST', `/api/orders/${id}/pay`, { amount: 100, method: 'Espèces' });
    assert.equal(r.status, 403, 'encaissement retiré au caissier');
    r = await caissier('PUT', `/api/orders/${id}/status`, { status: 'traitement' });
    assert.equal(r.status, 403, 'changement de statut retiré au caissier');
    r = await caissier('PUT', `/api/orders/${id}/status`, { status: 'annule' });
    assert.equal(r.status, 403, 'annulation interdite par défaut au caissier');
    r = await gerant('PUT', '/api/permissions', {});
    assert.equal(r.status, 200);
  });

  test('dépenses (P4.1) : saisie, droits, annulation tracée, total dans les rapports', async () => {
    const gerant = await login(srv.base, 'gerant', 'nouveau-mdp');
    const caissier = await login(srv.base, 'caissier', '1234');
    const superviseur = await login(srv.base, 'superviseur', '2345');
    const ok = (r) => assert.equal(r.status, 200, JSON.stringify(r.data));

    let r = await gerant('POST', '/api/expenses', { category: 'Électricité', label: 'Facture ENEO', amount: 15000, method: 'Mobile Money', day: '2026-11-01' });
    ok(r);
    assert.equal(r.data.day, '2026-11-01', 'le gérant peut antidater');
    const eneo = r.data;
    r = await caissier('POST', '/api/expenses', { category: 'Produits de lavage', label: 'Lessive', amount: 3500, method: 'Espèces', day: '2026-11-01' });
    ok(r);
    assert.notEqual(r.data.day, '2026-11-01', 'le caissier ne peut pas antidater');

    // Validation
    for (const bad of [
      { category: 'Inconnue', label: 'x', amount: 1, method: 'Espèces' },
      { category: 'Eau', label: '', amount: 1, method: 'Espèces' },
      { category: 'Eau', label: 'x', amount: 0, method: 'Espèces' },
      { category: 'Eau', label: 'x', amount: -5, method: 'Espèces' },
      { category: 'Eau', label: 'x', amount: 1, method: 'Crédit' },
      { category: 'Eau', label: 'x', amount: 1, method: 'Espèces', day: '2999-01-01' },
    ]) {
      r = await gerant('POST', '/api/expenses', bad);
      assert.equal(r.status, 400, `refusé : ${JSON.stringify(bad)}`);
    }

    // Le caissier ne voit que ses saisies du jour, même s'il demande une période
    r = await caissier('GET', '/api/expenses?from=2026-01-01&to=2030-01-01');
    ok(r);
    assert.equal(r.data.limited, true);
    assert.deepEqual(r.data.rows.map((e) => e.label), ['Lessive']);
    r = await gerant('GET', '/api/expenses?from=2026-11-01&to=2030-01-01');
    ok(r);
    assert.equal(r.data.total, 18500);
    assert.equal(r.data.byCategory['Électricité'], 15000);

    // Annulation : gérant seulement, la ligne reste en base
    r = await caissier('DELETE', `/api/expenses/${eneo.id}`);
    assert.equal(r.status, 403);
    r = await superviseur('DELETE', `/api/expenses/${eneo.id}`);
    assert.equal(r.status, 403);
    ok(await gerant('DELETE', `/api/expenses/${eneo.id}`));
    r = await gerant('DELETE', `/api/expenses/${eneo.id}`);
    assert.equal(r.status, 404, 'pas deux fois');
    const { rows } = await sql(name, 'SELECT deleted_by FROM expenses WHERE id=$1', [eneo.id]);
    assert.equal(rows[0].deleted_by, 'gerant');
    r = await gerant('GET', '/api/activity-log?action=delete_expense');
    assert.equal(r.data.total, 1);

    // Rapports : le total exclut la dépense annulée ; masqué sans le droit
    r = await gerant('GET', '/api/reports?from=2026-11-01&to=2030-01-01');
    assert.equal(r.data.expenses, 3500);
    ok(await gerant('PUT', '/api/permissions', { superviseur: { 'expenses.view': false } }));
    r = await superviseur('GET', '/api/reports');
    ok(r);
    assert.equal(r.data.expenses, null);
    ok(await gerant('PUT', '/api/permissions', {}));
    r = await gerant('GET', '/api/backup');
    assert.equal(r.data.expenses.length, 2, 'sauvegarde : dépenses incluses, annulées comprises');
  });

  test('clôture de caisse (P4.0) et encaissements à la date du paiement', async () => {
    const gerant = await login(srv.base, 'gerant', 'nouveau-mdp');
    const caissier = await login(srv.base, 'caissier', '1234');
    const ok = (r) => assert.equal(r.status, 200, JSON.stringify(r.data));
    const item = (await gerant('GET', '/api/catalog')).data[0];

    // Une commande « ancienne » (créée le 01/10) réglée le 15/11 à 23 h 30 UTC,
    // soit le 16/11 à 0 h 30 à Kribi : le paiement compte pour le 16/11.
    let r = await gerant('POST', '/api/orders', { client: 'Caisse Test', phone: '699000077', payment: 'Crédit', type: 'article', items: [{ id: item.id, qty: 2 }] });
    ok(r);
    const old = r.data;
    await sql(name, "UPDATE orders SET day='2026-10-01', created_at='2026-10-01T09:00:00.000Z' WHERE id=$1", [old.id]);
    await sql(name, "INSERT INTO payments(order_id,amount,method,created_at,created_by) VALUES($1,700,'Espèces','2026-11-15T23:30:00.000Z','caissier'), ($1,300,'Mobile Money','2026-11-16T10:00:00.000Z','gerant')", [old.id]);
    ok(await gerant('POST', '/api/expenses', { category: 'Eau', label: 'Facture eau', amount: 200, method: 'Espèces', day: '2026-11-16' }));

    r = await gerant('GET', '/api/reports?from=2026-11-16&to=2026-11-16');
    assert.equal(r.data.encaissements, 1000, 'paiements du 16/11 comptés, même si la commande date du 01/10');
    r = await gerant('GET', '/api/reports?from=2026-11-15&to=2026-11-15');
    assert.equal(r.data.encaissements, 0, '23 h 30 UTC = lendemain à Kribi');

    r = await gerant('GET', '/api/cash?day=2026-11-16');
    ok(r);
    assert.equal(r.data.can_close, true);
    const s16 = r.data.summary;
    assert.equal(s16.cash, 700);
    assert.equal(s16.momo, 300);
    assert.equal(s16.expenses_cash, 200);
    assert.equal(s16.expected_cash, 500);
    assert.deepEqual(s16.byUser.map((u) => [u.user, u.cash, u.momo]), [['caissier', 700, 0], ['gerant', 0, 300]]);

    // Écart sans explication refusé ; clôture unique et définitive
    r = await gerant('POST', '/api/cash/close', { day: '2026-11-16', counted_cash: 450 });
    assert.equal(r.status, 400);
    r = await gerant('POST', '/api/cash/close', { day: '2026-11-16', counted_cash: 450, note: 'monnaie rendue en trop' });
    ok(r);
    assert.equal(r.data.diff, -50);
    assert.equal(r.data.report.payments.total, 1000, 'rapport du jour figé avec la clôture');
    r = await gerant('POST', '/api/cash/close', { day: '2026-11-16', counted_cash: 500 });
    assert.equal(r.status, 409);
    r = await gerant('POST', '/api/cash/close', { day: '2026-11-10', counted_cash: 0, note: 'x' });
    assert.equal(r.status, 409, 'pas de clôture avant la dernière clôture');
    r = await gerant('GET', '/api/cash/report/2026-11-16');
    ok(r);
    assert.equal(r.data.counted_cash, 450);

    // Journée clôturée : plus d'antidate, plus d'annulation de dépense clôturée
    r = await gerant('POST', '/api/expenses', { category: 'Eau', label: 'oubli', amount: 100, method: 'Espèces', day: '2026-11-15' });
    assert.equal(r.status, 409);
    const closedExp = (await sql(name, "SELECT id FROM expenses WHERE closing_day='2026-11-16'")).rows[0];
    r = await gerant('DELETE', '/api/expenses/' + closedExp.id);
    assert.equal(r.status, 409);

    // Paiement du 16/11 synchronisé après la clôture : il passe dans la clôture suivante, signalé en retard
    await sql(name, "INSERT INTO payments(order_id,amount,method,created_at,created_by) VALUES($1,150,'Espèces','2026-11-16T15:00:00.000Z','caissier')", [old.id]);
    r = await gerant('GET', '/api/cash?day=2026-11-17');
    assert.equal(r.data.summary.late.n, 1);
    assert.equal(r.data.summary.late.cash, 150);
    r = await gerant('GET', '/api/cash?day=2026-11-16');
    assert.equal(r.data.after_close.n, 1);
    r = await gerant('GET', '/api/cash/history?from=2026-11-01&to=2030-01-01');
    assert.equal(r.data.length, 1);
    r = await gerant('GET', '/api/activity-log?action=cash_close');
    assert.equal(r.data.total, 1);

    // Caissier : seulement aujourd'hui, pas d'historique
    r = await caissier('GET', '/api/cash?day=2026-11-16');
    ok(r);
    assert.notEqual(r.data.day, '2026-11-16');
    r = await caissier('GET', '/api/cash/history');
    assert.equal(r.status, 403);
    for (const bad of [{ counted_cash: -1 }, { counted_cash: '' }, {}, { counted_cash: 0, note: 'x', day: '2999-01-01' }]) {
      r = await gerant('POST', '/api/cash/close', { day: '2026-11-17', ...bad });
      assert.equal(r.status, 400, JSON.stringify(bad));
    }
    const today = (await caissier('GET', '/api/cash')).data.day;
    r = await caissier('POST', '/api/cash/close', { day: '2026-11-17', counted_cash: 0, note: 'test' });
    ok(r);
    assert.equal(r.data.day, today, 'le caissier clôture seulement le jour même');
  });

  test('finances : tableau de bord et versement validé par la référence du bordereau', async () => {
    const gerant = await login(srv.base, 'gerant', 'nouveau-mdp');
    const caissier = await login(srv.base, 'caissier', '1234');
    const superviseur = await login(srv.base, 'superviseur', '2345');
    const ok = (r) => assert.equal(r.status, 200, JSON.stringify(r.data));

    assert.equal((await caissier('GET', '/api/finances')).status, 403, 'la caisse ne voit pas les finances');
    let r = await gerant('GET', '/api/finances?from=2026-11-01&to=2030-01-01');
    ok(r);
    const ca = (await sql(name, "SELECT COALESCE(SUM(total),0)::int v FROM orders WHERE status<>'annule' AND kind<>'dette'")).rows[0].v;
    assert.equal(r.data.ca.total, ca, 'chiffre d\'affaires total hors annulées et dettes');
    assert.equal(r.data.in_shop, r.data.to_deposit.cash + r.data.open.expected);
    const waiting = r.data.to_deposit.closings;
    assert.ok(waiting.length >= 1, 'les clôtures du test précédent sont à verser');
    const c = waiting[0];
    assert.match(c.reference, /^CL-\d{6}-[A-Z2-9]{3}$/, 'chaque clôture a une référence de bordereau');

    // Référence inconnue, saisie tolérante (minuscules, sans tirets), caissier refusé
    assert.equal((await gerant('GET', '/api/finances/closing?ref=CL-000000-AAA')).status, 404);
    r = await superviseur('GET', '/api/finances/closing?ref=' + c.reference.toLowerCase().replace(/-/g, ' '));
    ok(r);
    assert.equal(r.data.id, c.id);
    assert.equal((await caissier('POST', '/api/finances/deposits', { reference: c.reference, amount: c.counted_cash })).status, 403);

    // Montant différent du bordereau sans explication : refusé
    r = await superviseur('POST', '/api/finances/deposits', { reference: c.reference, amount: c.counted_cash + 50 });
    assert.equal(r.status, 400);
    // Le superviseur valide le versement de la clôture
    r = await superviseur('POST', '/api/finances/deposits', { reference: c.reference, amount: c.counted_cash });
    ok(r);
    const dep = r.data;
    assert.equal(dep.destination, 'Caisse comptabilité');
    assert.equal(dep.closing_id, c.id);
    // Une seule fois par clôture
    r = await gerant('POST', '/api/finances/deposits', { reference: c.reference, amount: c.counted_cash });
    assert.equal(r.status, 409);
    r = await gerant('GET', '/api/finances?from=2026-11-01&to=2030-01-01');
    assert.ok(!r.data.to_deposit.closings.some((x) => x.id === c.id), 'la clôture n\'est plus à verser');
    assert.equal(r.data.deposits[0].reference, c.reference);
    assert.equal(r.data.period.deposits, c.counted_cash);

    // Annulation : la clôture redevient à verser, la ligne reste en base
    ok(await gerant('DELETE', '/api/finances/deposits/' + dep.id));
    assert.equal((await gerant('DELETE', '/api/finances/deposits/' + dep.id)).status, 404);
    r = await gerant('GET', '/api/finances');
    assert.ok(r.data.to_deposit.closings.some((x) => x.id === c.id));
    assert.equal((await sql(name, 'SELECT deleted_by FROM cash_deposits WHERE id=$1', [dep.id])).rows[0].deleted_by, 'gerant');
    // Revalidable après annulation, avec un écart expliqué
    ok(await gerant('POST', '/api/finances/deposits', { reference: c.reference, amount: c.counted_cash - 10, note: 'pièce manquante' }));
    r = await gerant('GET', '/api/activity-log?action=create_deposit');
    assert.equal(r.data.total, 2);

    // Ancien circuit : une clôture déjà soldée par un versement saisi sans bordereau
    // n'est plus proposée (pas de double versement) ; une clôture à 0 F n'a rien à verser.
    const before = (await gerant('GET', '/api/finances')).data.to_deposit.cash;
    const mk = (day, counted, ref) => sql(name, `INSERT INTO cash_closings(day, expected_cash, counted_cash, diff, created_at, created_by, reference)
      VALUES($1,$2,$2,0,now()::text,'caissier',$3)`, [day, counted, ref]);
    await mk('2026-01-05', 700, 'CL-260105-OLD');
    await mk('2026-01-20', 0, 'CL-260120-NUL');
    await sql(name, `INSERT INTO cash_deposits(day, amount, destination, created_at, created_by) VALUES('2026-01-10', 700, 'Banque', now()::text, 'gerant')`);
    r = await gerant('GET', '/api/finances?from=2026-01-01&to=2030-01-01');
    assert.ok(!r.data.to_deposit.closings.some((x) => ['CL-260105-OLD', 'CL-260120-NUL'].includes(x.reference)));
    assert.equal(r.data.to_deposit.cash, before, 'clôture soldée par l\'ancien versement : total inchangé');
    assert.equal(r.data.closings.find((x) => x.reference === 'CL-260105-OLD').legacy, true);
    for (const ref of ['CL-260105-OLD', 'CL-260120-NUL']) {
      r = await gerant('GET', '/api/finances/closing?ref=' + ref);
      ok(r);
      assert.ok(r.data.blocked, ref + ' signalée comme non versable');
      assert.equal((await gerant('POST', '/api/finances/deposits', { reference: ref, amount: 700, note: 'x' })).status, 409, ref);
    }
  });

  test('relances des commandes prêtes non retirées (P4.8)', async () => {
    const gerant = await login(srv.base, 'gerant', 'nouveau-mdp');
    const caissier = await login(srv.base, 'caissier', '1234');
    const ok = (r) => assert.equal(r.status, 200, JSON.stringify(r.data));
    const item = (await gerant('GET', '/api/catalog')).data[0];
    let r = await gerant('POST', '/api/orders', { client: 'Relance Test', phone: '699000088', payment: 'Crédit', type: 'article', items: [{ id: item.id, qty: 1 }] });
    ok(r);
    const o = r.data;
    for (const status of ['traitement', 'pret']) ok(await gerant('PUT', `/api/orders/${o.id}/status`, { status }));
    // Prête depuis 5 jours
    await sql(name, "UPDATE status_history SET changed_at = now() - interval '5 days' WHERE order_id=$1 AND new_status='pret'", [o.id]);

    r = await caissier('GET', '/api/reminders');
    ok(r);
    const row = r.data.orders.find((x) => x.id === o.id);
    assert.ok(row, 'commande prête listée');
    assert.equal(row.days, 5);
    assert.equal(row.balance, o.total);
    assert.equal(row.push, false);
    assert.ok(row.link && /^https?:\/\//.test(row.link), 'lien de suivi pour le message WhatsApp');
    assert.equal(r.data.push_enabled, false);

    // Relance WhatsApp tracée
    ok(await caissier('POST', `/api/reminders/${o.id}/whatsapp`, {}));
    r = await caissier('GET', '/api/reminders');
    const after = r.data.orders.find((x) => x.id === o.id);
    assert.equal(after.reminders, 1);
    assert.equal(after.last_channel, 'whatsapp');

    // Notification impossible sans clés VAPID ; commande non prête refusée
    r = await gerant('POST', `/api/reminders/${o.id}/push`, {});
    assert.equal(r.status, 400);
    r = await caissier('POST', '/api/reminders/999999/whatsapp', {});
    assert.equal(r.status, 404);

    // Réglages : gérant seulement, valeurs bornées
    r = await caissier('PUT', '/api/reminders/settings', { auto: false });
    assert.equal(r.status, 403);
    r = await gerant('PUT', '/api/reminders/settings', { auto: true, after: 999, every: 0, max: 'x' });
    ok(r);
    assert.deepEqual(r.data, { auto: true, after: 60, every: 1, max: 3 });
    r = await gerant('POST', '/api/reminders/run', {});
    ok(r);
    assert.equal(r.data.skipped, 'off', 'pas de tournée sans notifications configurées');

    // Livrée : sort de la liste
    ok(await gerant('POST', `/api/orders/${o.id}/pay`, { amount: o.total, method: 'Espèces' }));
    ok(await gerant('PUT', `/api/orders/${o.id}/status`, { status: 'livre' }));
    r = await caissier('GET', '/api/reminders');
    assert.ok(!r.data.orders.some((x) => x.id === o.id));
  });

  test('repassage seul : tarifs par taille, étapes détachage puis repassage, suivi client', async () => {
    const gerant = await login(srv.base, 'gerant', 'nouveau-mdp');
    const caissier = await login(srv.base, 'caissier', '1234');
    const ok = (r) => assert.equal(r.status, 200, JSON.stringify(r.data));
    let r = await gerant('GET', '/api/catalog');
    ok(r);
    const iron = r.data.filter((c) => c.category === 'Repassage');
    assert.equal(iron.length, 5, 'tarifs de repassage créés');
    assert.ok(iron.every((c) => c.price === 0), 'à 0 F tant que le gérant ne les a pas fixés');
    const small = iron.find((c) => /PETITE PIÈCE/.test(c.name));
    const spot = iron.find((c) => /^DÉTACHAGE/.test(c.name));
    const clean = r.data.find((c) => c.category !== 'Repassage' && c.price > 0);

    // Tarif non fixé : refusé
    r = await caissier('POST', '/api/orders', { client: 'Repassage Test', phone: '699000077', payment: 'Espèces', type: 'article', service: 'repassage', items: [{ id: small.id, qty: 2 }] });
    assert.equal(r.status, 400);
    assert.match(r.data.error, /Tarif .* à définir/);

    ok(await gerant('PUT', `/api/catalog/${small.id}`, { name: small.name, price: 300, price_express: 600, icon: small.icon, category: 'Repassage' }));
    ok(await gerant('PUT', `/api/catalog/${spot.id}`, { name: spot.name, price: 500, price_express: 0, icon: spot.icon, category: 'Repassage' }));

    // Les deux services ne se mélangent pas
    r = await caissier('POST', '/api/orders', { client: 'Repassage Test', phone: '699000077', payment: 'Espèces', type: 'article', service: 'repassage', items: [{ id: clean.id, qty: 1 }] });
    assert.equal(r.status, 400);
    r = await caissier('POST', '/api/orders', { client: 'Repassage Test', phone: '699000077', payment: 'Espèces', type: 'article', items: [{ id: small.id, qty: 1 }] });
    assert.equal(r.status, 400);
    assert.match(r.data.error, /bon de repassage séparé/);
    r = await caissier('POST', '/api/orders', { client: 'Repassage Test', phone: '699000077', payment: 'Espèces', type: 'kilo', service: 'repassage', weight: 2 });
    assert.equal(r.status, 400);

    // Vêtements tachés : déposé → détachage → repassage → prêt → livré
    r = await caissier('POST', '/api/orders', { client: 'Repassage Test', phone: '699000077', payment: 'Espèces', type: 'article', service: 'repassage', stained: true,
      items: [{ id: small.id, qty: 2 }, { id: spot.id, qty: 1 }] });
    ok(r);
    const o = r.data;
    assert.equal(o.service, 'repassage');
    assert.equal(o.stained, true);
    assert.equal(o.total, 1100);
    assert.ok(o.portal_url, 'lien de l\'espace client créé');

    r = await caissier('PUT', `/api/orders/${o.id}/stage`, { stage: 'repassage' });
    assert.equal(r.status, 400, 'pas de détachage avant le début du traitement');
    r = await caissier('PUT', `/api/orders/${o.id}/status`, { status: 'traitement' });
    ok(r);
    assert.equal(r.data.stage, 'detachage');
    r = await caissier('GET', `/api/track/${o.track_token}`);
    ok(r);
    assert.equal(r.data.service, 'repassage');
    assert.equal(r.data.stage, 'detachage');
    assert.deepEqual(r.data.history.map((h) => h.status), ['depose', 'detachage']);

    r = await caissier('PUT', `/api/orders/${o.id}/status`, { status: 'pret' });
    assert.equal(r.status, 400, 'pas prête avant la fin du détachage');
    r = await caissier('PUT', `/api/orders/${o.id}/stage`, { stage: 'repassage' });
    ok(r);
    assert.equal(r.data.stage, 'repassage');
    assert.equal(r.data.status, 'traitement');
    r = await caissier('PUT', `/api/orders/${o.id}/stage`, { stage: 'repassage' });
    assert.equal(r.status, 400, 'déjà au repassage');
    r = await caissier('GET', `/api/track/${o.track_token}`);
    assert.deepEqual(r.data.history.map((h) => h.status), ['depose', 'detachage', 'repassage']);

    for (const status of ['pret', 'livre']) ok(await caissier('PUT', `/api/orders/${o.id}/status`, { status }));

    // Sans taches : le traitement commence directement au repassage
    r = await caissier('POST', '/api/orders', { client: 'Repassage Test', phone: '699000077', payment: 'Crédit', type: 'article', service: 'repassage', items: [{ id: small.id, qty: 1 }] });
    ok(r);
    const o2 = r.data;
    r = await caissier('PUT', `/api/orders/${o2.id}/status`, { status: 'traitement' });
    assert.equal(r.data.stage, 'repassage');

    // Filtre de la page Repassage
    r = await caissier('GET', '/api/orders?service=repassage');
    ok(r);
    assert.ok(r.data.orders.length >= 2 && r.data.orders.every((x) => x.service === 'repassage'));
    r = await caissier('GET', '/api/orders?service=nettoyage');
    assert.ok(r.data.orders.every((x) => x.service === 'nettoyage'));

    // Édition : le panier reste du repassage
    ok(await caissier('PUT', `/api/orders/${o2.id}/status`, { status: 'pret' }));
    r = await gerant('POST', '/api/orders', { client: 'Repassage Test', phone: '699000077', payment: 'Crédit', type: 'article', service: 'repassage', items: [{ id: small.id, qty: 1 }] });
    ok(r);
    r = await gerant('PUT', `/api/orders/${r.data.id}`, { items: [{ id: clean.id, qty: 1 }] });
    assert.equal(r.status, 400);
  });

  test('tables protégées par RLS (API publique de Supabase)', async () => {
    const { rows } = await sql(name, `SELECT relname FROM pg_class WHERE relkind='r' AND relnamespace='public'::regnamespace AND NOT relrowsecurity`);
    assert.deepEqual(rows, []);
  });
});

describe('installation de production', () => {
  const name = 'pp_smoke_prod';
  after(async () => { await dropDb(name); });

  test('refuse de créer les comptes par défaut sans INITIAL_ADMIN_PASSWORD', async () => {
    await createDb(name);
    await assert.rejects(startServer(name, dbUrl(name), { NODE_ENV: 'production' }), /INITIAL_ADMIN_PASSWORD/);
  });

  test('crée seulement le gérant avec INITIAL_ADMIN_PASSWORD', async () => {
    await dropDb(name); await createDb(name);
    const srv = await startServer(name, dbUrl(name), { NODE_ENV: 'production', INITIAL_ADMIN_PASSWORD: 'Mot-de-passe-long' });
    try {
      const { rows } = await sql(name, 'SELECT username, must_change FROM users');
      assert.deepEqual(rows, [{ username: 'gerant', must_change: true }]);
      const call = client(srv.base);
      const r = await call('POST', '/api/login', { username: 'gerant', password: '0000' });
      assert.equal(r.status, 401);
    } finally { await srv.stop(); }
  });

  test('refuse de démarrer sans SESSION_SECRET', async () => {
    await assert.rejects(startServer(name, dbUrl(name), { NODE_ENV: 'production', SESSION_SECRET: '' }), /SESSION_SECRET requise/);
  });
});

describe('base existante (schéma de production)', () => {
  const name = 'pp_smoke_legacy';
  let srv;
  before(async () => {
    await createDb(name);
    const c = new Client({ connectionString: dbUrl(name) });
    await c.connect();
    await c.query(fs.readFileSync(path.join(__dirname, 'fixtures', 'legacy-prod.sql'), 'utf8'));
    // Commande encaissée à la caisse sans numéro de téléphone (avant 2026-12-04 :
    // pas de facture avant le retrait, et invisible dans l'espace client).
    await c.query(`INSERT INTO public.orders(id, code, type, client_id, client_name, phone, subtotal, total, status, payment_mode, day, created_at, created_by, track_token)
      VALUES (2, 'LP-261127-0002', 'kilo', 1, 'Awa', '', 1400, 1400, 'traitement', 'Espèces', '2026-11-27', '2026-11-27T15:00:00.000Z', 'gerant', 'tok-legacy-0002x')`);
    await c.query(`INSERT INTO public.payments(id, order_id, amount, method, created_at, created_by) VALUES (1, 2, 1400, 'Espèces', '2026-11-27T15:00:00.000Z', 'gerant')`);
    await c.query("SELECT setval('public.orders_id_seq', 2), setval('public.payments_id_seq', 1)");
    await c.end();
    srv = await startServer(name);
  });
  after(async () => { if (srv) await srv.stop(); await dropDb(name); });

  test('rattrapage 2026-12-04 : facture des commandes déjà encaissées', async () => {
    const { rows } = await sql(name, 'SELECT id, phone, invoice_no, invoiced_at FROM orders WHERE id IN (1,2) ORDER BY id');
    assert.equal(rows[0].invoice_no, null, 'commande à crédit sans paiement : pas de facture');
    assert.equal(rows[1].invoice_no, 'FAC-00002');
    assert.equal(rows[1].invoiced_at, '2026-11-27T15:00:00.000Z');
    assert.equal(rows[1].phone, '', 'le numéro de la fiche n\'est pas recopié (le nom seul ne prouve pas l\'identité)');
  });

  test('conserve les données existantes', async () => {
    const call = await login(srv.base, 'gerant', '0000');
    const r = await call('GET', '/api/orders/1');
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.client_name, 'Awa');
    assert.equal(r.data.total, 2000);
  });

  test('répare la table price_history laissée par P3.6', async () => {
    const { rows } = await sql(name, `SELECT column_name, data_type FROM information_schema.columns
      WHERE table_name='price_history' ORDER BY column_name`);
    const cols = Object.fromEntries(rows.map((x) => [x.column_name, x.data_type]));
    assert.equal(cols.changed_by, 'integer');
    assert.ok(cols.old_price_express && cols.new_price_express && cols.changed_at);
  });

  test('parcours caisse complet', async () => {
    await businessFlow(srv, name);
  });

  test('redémarrer est sans effet sur le schéma (initDB idempotent)', async () => {
    const snapshot = () => sql(name, `
      SELECT (SELECT count(*) FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid WHERE t.relname='orders') AS cons,
             (SELECT count(*) FROM pg_indexes WHERE schemaname='public') AS idx,
             (SELECT count(*) FROM information_schema.columns WHERE table_schema='public') AS cols,
             (SELECT count(*) FROM orders) AS orders`).then((r) => r.rows[0]);
    const before1 = await snapshot();
    await srv.stop();
    srv = await startServer(name);
    assert.deepEqual(await snapshot(), before1);
  });
});

// Reproduit les droits de la production Supabase : l'application se connecte
// avec un rôle qui possède toutes les tables SAUF price_history (créée à la
// main par « postgres », avec la RLS activée et sans policy). Un ALTER TABLE
// ou CREATE INDEX lancé « au cas où » par initDB y échoue avec
// « must be owner of table price_history » et l'API entière tombe en 503.
describe('rôle applicatif non propriétaire (droits de production)', () => {
  const name = 'pp_smoke_roles';
  const role = 'pp_smoke_app';
  let srv, appUrl;
  before(async () => {
    await createDb(name);
    await withAdmin(async (c) => {
      await c.query(`DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role}') THEN
          CREATE ROLE ${role} LOGIN PASSWORD 'pp_smoke_pwd' NOSUPERUSER NOBYPASSRLS;
        END IF; END $$`);
    });
    const c = new Client({ connectionString: dbUrl(name) });
    await c.connect();
    await c.query(fs.readFileSync(path.join(__dirname, 'fixtures', 'legacy-prod.sql'), 'utf8'));
    await c.query(`
      SET search_path = public;
      GRANT USAGE, CREATE ON SCHEMA public TO ${role};
      DROP TABLE price_history;
      CREATE TABLE price_history (
        id SERIAL PRIMARY KEY,
        catalog_id integer NOT NULL REFERENCES catalog(id) ON DELETE CASCADE,
        old_price integer NOT NULL, new_price integer NOT NULL,
        old_price_express integer DEFAULT 0 NOT NULL, new_price_express integer DEFAULT 0 NOT NULL,
        changed_by integer REFERENCES users(id),
        changed_at timestamptz DEFAULT now() NOT NULL);
      CREATE INDEX idx_price_history_catalog ON price_history(catalog_id);
      ALTER TABLE price_history ENABLE ROW LEVEL SECURITY;
      GRANT SELECT, INSERT ON price_history TO ${role};
      GRANT USAGE ON SEQUENCE price_history_id_seq TO ${role};`);
    for (const t of ['users', 'catalog', 'clients', 'orders', 'payments', 'status_history', 'settings', 'subscriptions', 'activity_log'])
      await c.query(`ALTER TABLE ${t} OWNER TO ${role}`);
    await c.end();
    const u = new URL(dbUrl(name));
    u.username = role; u.password = 'pp_smoke_pwd';
    appUrl = u.toString();
    srv = await startServer(name, appUrl);
  });
  after(async () => {
    if (srv) await srv.stop();
    await dropDb(name);
    await withAdmin((c) => c.query(`DROP ROLE IF EXISTS ${role}`));
  });

  test('démarre sans lancer de DDL sur price_history', async () => {
    const call = await login(srv.base, 'gerant', '0000');
    const r = await call('GET', '/api/bootstrap');
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const h = await call('GET', '/api/health');
    assert.equal(h.status, 200);
  });

  test('parcours caisse complet une fois price_history rendue au rôle applicatif', async () => {
    // Correctif appliqué en production : ALTER TABLE price_history OWNER TO <rôle app>
    await sql(name, `ALTER TABLE price_history OWNER TO ${role}`);
    await businessFlow(srv, name);
  });
});

// Audit de sécurité du 2026-12-01 (docs/audits/2026-12-01-full-app.md).
// Une base à part : chaque reproduction se lance seule
//   node --test --test-name-pattern="S1 " test/smoke.test.js
// et chaque garde vérifie que le chemin légitime marche toujours.
describe('audit de sécurité 2026-12-01', () => {
  const name = 'pp_smoke_audit';
  let srv;
  before(async () => { await createDb(name); srv = await startServer(name); });
  after(async () => { if (srv) await srv.stop(); await dropDb(name); });
  const raw = (u) => fetch(srv.base + u).then(async (r) => ({ status: r.status, text: await r.text() }));
  const ok = (r) => assert.equal(r.status, 200, JSON.stringify(r.data));

  test('S1 lecture de fichiers du serveur par /icons/ sans connexion', async () => {
    for (const u of ['/icons/..%2F..%2Fserver.js', '/icons/..%2F..%2F..%2F..%2F..%2F..%2Fproc%2Fself%2Fenviron', '/icons/x%2F..%2F..%2F..%2Fpackage.json']) {
      const r = await raw(u);
      assert.ok(r.status === 404 || r.status === 400, `${u} → ${r.status}`);
      assert.ok(!/SESSION_SECRET|require\(|DATABASE_URL|"dependencies"/.test(r.text), `${u} : contenu de fichier divulgué`);
    }
  });
  test('G1 garde : les icônes de l\'appli restent servies', async () => {
    for (const f of ['icon-192.png', 'icon.svg']) assert.equal((await raw('/icons/' + f)).status, 200, f);
  });

  test('S2 mot de passe réinitialisé : les anciennes sessions tombent', async () => {
    const gerant = await login(srv.base, 'gerant', '0000');
    ok(await gerant('POST', '/api/users', { username: 's2.user', name: 'S2', role: 'caissier', password: 'depart-123' }));
    await sql(name, "UPDATE users SET must_change=false WHERE username='s2.user'");
    const victim = await login(srv.base, 's2.user', 'depart-123');
    assert.equal((await victim('GET', '/api/bootstrap')).status, 200);
    const id = (await sql(name, "SELECT id FROM users WHERE username='s2.user'")).rows[0].id;
    ok(await gerant('PUT', `/api/users/${id}`, { password: 'nouveau-456' }));
    assert.equal((await victim('GET', '/api/bootstrap')).status, 401, 'ancienne session encore valide après réinitialisation du mot de passe');
    await sql(name, "UPDATE users SET must_change=false WHERE username='s2.user'");
    const a = await login(srv.base, 's2.user', 'nouveau-456');
    const b = await login(srv.base, 's2.user', 'nouveau-456');
    ok(await a('POST', '/api/password', { current: 'nouveau-456', password: 'encore-789' }));
    assert.equal((await b('GET', '/api/bootstrap')).status, 401, 'les autres sessions sont fermées');
  });
  test('G2 garde : connexion, et la session qui change son mot de passe reste ouverte', async () => {
    const gerant = await login(srv.base, 'gerant', '0000');
    ok(await gerant('POST', '/api/users', { username: 'g2.user', name: 'G2', role: 'caissier', password: 'depart-123' }));
    await sql(name, "UPDATE users SET must_change=false WHERE username='g2.user'");
    const u = await login(srv.base, 'g2.user', 'depart-123');
    ok(await u('GET', '/api/bootstrap'));
    ok(await u('POST', '/api/password', { current: 'depart-123', password: 'suite-4567' }));
    ok(await u('GET', '/api/bootstrap'));
    ok(await u('POST', '/api/logout', {}));
  });

  async function kiloOrderAsCashier() {
    const gerant = await login(srv.base, 'gerant', '0000');
    const perms = (await gerant('GET', '/api/permissions')).data.permissions;
    ok(await gerant('PUT', '/api/permissions', { ...perms, caissier: { ...perms.caissier, 'orders.edit': true } }));
    const caissier = await login(srv.base, 'caissier', '1234');
    const r = await caissier('POST', '/api/orders', { client: 'Kilo Tarif', phone: '699000099', payment: 'Crédit', type: 'kilo', weight: 2, price_kg: 1 });
    ok(r);
    return { gerant, caissier, perms, order: r.data };
  }
  test('S3 modification au kilo : le caissier ne fixe pas le tarif', async () => {
    const { gerant, caissier, perms, order } = await kiloOrderAsCashier();
    try {
      const r = await caissier('PUT', `/api/orders/${order.id}`, { weight: 2, price_kg: 1 });
      ok(r);
      assert.equal(r.data.price_kg, order.price_kg, 'en modification, le caissier a pu baisser le tarif au kilo');
    } finally { ok(await gerant('PUT', '/api/permissions', perms)); }
  });
  test('G3 garde : le caissier modifie le poids, le gérant fixe le tarif', async () => {
    const { gerant, caissier, perms, order } = await kiloOrderAsCashier();
    try {
      let r = await caissier('PUT', `/api/orders/${order.id}`, { weight: 3 });
      ok(r);
      assert.equal(r.data.total, 3 * order.price_kg);
      r = await gerant('PUT', `/api/orders/${order.id}`, { weight: 3, price_kg: 500 });
      ok(r);
      assert.equal(r.data.price_kg, 500);
    } finally { ok(await gerant('PUT', '/api/permissions', perms)); }
  });

  test('S4 en-têtes de sécurité complets', async () => {
    const h = await fetch(srv.base + '/');
    const csp = h.headers.get('content-security-policy');
    for (const d of ["object-src 'none'", "base-uri 'self'", "frame-ancestors 'none'", "form-action 'self'"]) assert.ok(csp.includes(d), `CSP sans ${d}`);
    assert.ok(h.headers.get('permissions-policy'), 'Permissions-Policy absente');
  });

  test('S5 noms réservés et pages invalides : pas d\'erreur serveur', async () => {
    const gerant = await login(srv.base, 'gerant', '0000');
    assert.notEqual((await raw('/css/constructor')).status, 500, '/css/constructor → 500');
    assert.equal((await gerant('GET', '/api/orders?page=abc')).status, 200, '/api/orders?page=abc');
    assert.equal((await gerant('POST', '/api/export/constructor', { doc: {} })).status, 404);
  });
  // Relecture de sécurité du 2026-12-04 (rejeu hors ligne).
  const syncOrder = (who, id, item, at, expected, payment = 'Espèces') => who('POST', '/api/offline/sync', { ops: [{ id, kind: 'order', at, expected_total: expected,
    body: { client: 'Hors Ligne ' + id.slice(3, 7), phone: '699000123', type: 'article', payment, items: [{ id: item.id, qty: 1 }] } }] });
  test('S6 hors ligne : un montant inventé ne devient pas une dette du client', async () => {
    const caissier = await login(srv.base, 'caissier', '1234');
    const item = (await caissier('GET', '/api/bootstrap')).data.catalog.find((c) => c.price > 0);
    const r = await syncOrder(caissier, 'op-s6aa-0001-aaaa-bbbb', item, new Date(Date.now() - 3600e3).toISOString(), 0);
    ok(r);
    assert.equal(r.data.results[0].ok, true);
    assert.match(r.data.results[0].warnings.join(' '), /vérifiez la caisse/);
    const o = (await sql(name, 'SELECT o.total, COALESCE(SUM(p.amount),0)::int paid FROM orders o LEFT JOIN payments p ON p.order_id=o.id WHERE o.id=$1 GROUP BY o.id', [r.data.results[0].order_id])).rows[0];
    assert.equal(o.paid, o.total, 'encaissement déclaré à 0 F : le reste dû a été mis sur le client');
  });
  test('G6 garde : un vrai changement de prix pendant la coupure reste accepté', async () => {
    const gerant = await login(srv.base, 'gerant', '0000');
    const item = (await gerant('GET', '/api/catalog')).data.find((c) => c.price > 0 && c.category !== 'Repassage');
    const at = new Date(Date.now() - 3600e3).toISOString();
    ok(await gerant('PUT', `/api/catalog/${item.id}`, { ...item, price: item.price + 200 }));
    try {
      const r = await syncOrder(gerant, 'op-g6aa-0001-aaaa-bbbb', item, at, item.price);
      assert.equal(r.data.results[0].ok, true);
      assert.match(r.data.results[0].warnings.join(' '), /reste dû/);
      const o = (await sql(name, 'SELECT COALESCE(SUM(p.amount),0)::int paid FROM payments p WHERE p.order_id=$1', [r.data.results[0].order_id])).rows[0];
      assert.equal(o.paid, item.price, 'ce que la caisse a réellement reçu');
    } finally { ok(await gerant('PUT', `/api/catalog/${item.id}`, item)); }
  });
  test('G7 garde : au kilo, un changement du tarif kilo pendant la coupure reste accepté', async () => {
    const gerant = await login(srv.base, 'gerant', '0000');
    const caissier = await login(srv.base, 'caissier', '1234');
    const kp = (await caissier('GET', '/api/bootstrap')).data.settings.kilo_price;
    const at = new Date(Date.now() - 3600e3).toISOString();
    const set = (k) => gerant('PUT', '/api/settings', { shop_name: 'Light Pressing', kilo_price: k, default_delay: 2, max_discount_percent: 100 });
    ok(await set(kp + 100));
    try {
      const r = await caissier('POST', '/api/offline/sync', { ops: [{ id: 'op-g7aa-0001-aaaa-bbbb', kind: 'order', at, expected_total: 2 * kp,
        body: { client: 'Kilo Hors Ligne', phone: '699000124', type: 'kilo', weight: 2, payment: 'Espèces' } }] });
      assert.equal(r.data.results[0].ok, true, JSON.stringify(r.data));
      assert.match(r.data.results[0].warnings.join(' '), /reste dû/);
      const o = (await sql(name, 'SELECT COALESCE(SUM(amount),0)::int paid FROM payments WHERE order_id=$1', [r.data.results[0].order_id])).rows[0];
      assert.equal(o.paid, 2 * kp, 'ce que la caisse a réellement reçu au kilo');
    } finally { ok(await set(kp)); }
  });
  test('S7 hors ligne : une saisie datée d\'une journée clôturée est signalée et va dans la clôture suivante', async () => {
    const gerant = await login(srv.base, 'gerant', '0000');
    const caissier = await login(srv.base, 'caissier', '1234');
    const item = (await gerant('GET', '/api/catalog')).data.find((c) => c.price > 0 && c.category !== 'Repassage');
    const at = new Date(Date.now() - 2 * 86400e3);
    const day = (await gerant('GET', '/api/cash')).data.day;
    const closed = new Date(Date.parse(day + 'T12:00:00Z') - 86400e3).toISOString().slice(0, 10); // hier
    ok(await gerant('POST', '/api/cash/close', { day: closed, counted_cash: (await gerant('GET', '/api/cash?day=' + closed)).data.summary.expected_cash }));
    const r = await syncOrder(caissier, 'op-s7aa-0001-aaaa-bbbb', item, at.toISOString(), item.price);
    assert.equal(r.data.results[0].ok, true);
    assert.match(r.data.results[0].warnings.join(' '), /déjà clôturée/);
    const s = (await gerant('GET', '/api/cash?day=' + day)).data.summary;
    assert.ok(s.late.n >= 1 && s.late.cash >= item.price, 'encaissement antidaté compté en retard dans la clôture du jour');
  });
  test('G5 garde : feuilles de style, liste paginée et export servis', async () => {
    const gerant = await login(srv.base, 'gerant', '0000');
    assert.equal((await raw('/css/app.css')).status, 200);
    ok(await gerant('GET', '/api/orders?page=2'));
    const r = await fetch(srv.base + '/api/export/xlsx', { method: 'POST', headers: { 'content-type': 'application/json', cookie: '' }, body: '{}' });
    assert.equal(r.status, 401, 'export réservé au personnel');
  });
});
