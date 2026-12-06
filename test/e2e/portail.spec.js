'use strict';
// Espace client : lien personnel, confirmation du numéro, suivi, notifications.
const http = require('node:http');
const crypto = require('node:crypto');
const { test, expect } = require('@playwright/test');
const { loginAs, api } = require('./helpers');

test.describe.configure({ mode: 'serial' });

const PHONE = '696 11 22 33';
let link, path, orderId, orderCode, firstItem, firstPrice;

test('la caisse obtient un lien personnel au premier passage du client', async ({ page }) => {
  await loginAs(page, 'gerant');
  ({ id: firstItem, price: firstPrice } = (await api(page, 'GET', '/api/catalog'))[0]);
  const o = await api(page, 'POST', '/api/orders', { client: 'Awa Portail', phone: PHONE, payment: 'Crédit', acompte: 500, type: 'article', items: [{ id: firstItem, qty: 2 }] });
  expect(o.portal_link_new).toBe(true);
  expect(o.portal_url).toMatch(/\/client\/[\w-]{24}$/);
  link = o.portal_url; path = new URL(link).pathname; orderId = o.id; orderCode = o.code;

  // Deuxième passage : même lien, plus « nouveau ».
  const o2 = await api(page, 'POST', '/api/orders', { client: 'Awa Portail', phone: PHONE, payment: 'Espèces', type: 'article', items: [{ id: firstItem, qty: 1 }] });
  expect(o2.portal_link_new).toBe(false);
  expect(o2.portal_url).toBe(link);
  expect((await api(page, 'GET', `/api/orders/${orderId}`)).portal_url).toBe(link);

  // Client sans numéro : pas d'espace client.
  const o3 = await api(page, 'POST', '/api/orders', { client: 'Sans Numéro', phone: '', payment: 'Espèces', type: 'article', items: [{ id: firstItem, qty: 1 }] });
  expect(o3.portal_url).toBeNull();
});

test('le client confirme son numéro puis suit sa commande étape par étape', async ({ browser, page }) => {
  const ctx = await browser.newContext();
  const c = await ctx.newPage();
  const errors = [];
  c.on('pageerror', (e) => errors.push(e.message));
  await c.goto(path);
  await expect(c.locator('.pt-hello')).toContainText('Bonjour Awa');
  await c.fill('#pt-phone', '677 00 00 00');
  await c.click('#pt-go');
  await expect(c.locator('#pt-err')).toContainText('ne correspond pas');
  await c.fill('#pt-phone', '+237 696112233'); // autre écriture du même numéro
  await c.click('#pt-go');
  const card = c.locator(`#o-${orderCode}`);
  await expect(card).toBeVisible();
  await expect(card.locator('.pt-pill')).toHaveText('Déposé');
  // Reste à payer : 2 articles moins l'acompte de 500 (le prix dépend du catalogue de départ).
  const left = String(firstPrice * 2 - 500).replace(/\B(?=(\d{3})+$)/g, '\\s?');
  await expect(card.locator('.pt-left')).toHaveText(new RegExp(`^${left}\\sF$`));
  await expect(card.locator('.pt-step[aria-current="step"] b')).toHaveText('Déposé');

  // Le personnel fait avancer la commande ; le client actualise.
  await loginAs(page, 'gerant');
  await api(page, 'PUT', `/api/orders/${orderId}/status`, { status: 'traitement' });
  await c.click('#pt-refresh');
  await expect(card.locator('.pt-pill')).toHaveText('En traitement');
  await expect(c.locator('#pt-toast')).toContainText(orderCode);
  await expect(card.locator('.pt-step[aria-current="step"] b')).toHaveText('En traitement');

  // Revenir sur /client/ (application installée) : on reste connecté.
  await c.goto('/client/');
  await expect(c.locator(`#o-${orderCode}`)).toBeVisible();
  expect(c.url()).toContain(path);

  // Manifeste : l'app installée s'ouvre sur le lien du client.
  const m = await (await c.request.get(`/client/manifest.webmanifest?t=${path.split('/').pop()}`)).json();
  expect(m.start_url).toBe(path);
  expect(m.scope).toBe('/client/');
  expect(errors).toEqual([]);
  await ctx.close();
});

test('cloisonnement : rien sans session, et une session client ne vaut rien côté caisse', async ({ browser }) => {
  const ctx = await browser.newContext();
  const r = ctx.request;
  expect((await r.get('/api/portal/me')).status()).toBe(401);
  expect((await r.post('/api/portal/login', { data: { token: path.split('/').pop(), phone: PHONE } })).ok()).toBeTruthy();
  const me = await (await r.get('/api/portal/me')).json();
  expect(me.orders.map((o) => o.client_name)).not.toContain('Sans Numéro');
  expect(JSON.stringify(me)).not.toMatch(/created_by|"pwd"|track_token/);
  expect((await r.get('/api/orders')).status()).toBe(401);
  expect((await r.get('/api/clients')).status()).toBe(401);
  await ctx.close();
});

test('notification push envoyée à chaque changement de statut', async ({ browser, page }) => {
  // Faux service push : enregistre ce que le serveur lui envoie.
  const got = [];
  const srv = http.createServer((req, res) => {
    let body = Buffer.alloc(0);
    req.on('data', (d) => { body = Buffer.concat([body, d]); });
    req.on('end', () => { got.push({ url: req.url, headers: req.headers, size: body.length }); res.writeHead(201); res.end(); });
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const port = srv.address().port;
  try {
    await loginAs(page, 'gerant');
    // Le lien bloqué au test précédent : on en régénère un (ce qui coupe aussi les anciennes sessions).
    const reset = await api(page, 'POST', `/api/clients/${(await api(page, 'GET', `/api/orders/${orderId}`)).client_id}/portal-link`);
    expect(reset.url).not.toBe(link);
    const token = new URL(reset.url).pathname.split('/').pop();

    const ctx = await browser.newContext();
    expect((await ctx.request.post('/api/portal/login', { data: { token, phone: PHONE } })).ok()).toBeTruthy();
    const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
    const sub = { endpoint: `http://127.0.0.1:${port}/push/abc`, keys: { p256dh: ecdh.getPublicKey('base64url'), auth: crypto.randomBytes(16).toString('base64url') } };
    expect((await ctx.request.post('/api/portal/push', { data: sub })).ok()).toBeTruthy();

    await api(page, 'PUT', `/api/orders/${orderId}/status`, { status: 'pret' });
    expect(got.length).toBe(1);
    expect(got[0].url).toBe('/push/abc');
    expect(got[0].headers['content-encoding']).toBe('aes128gcm');
    expect(got[0].headers.authorization).toMatch(/^vapid t=/);
    expect(got[0].size).toBeGreaterThan(50);

    // Lien révoqué : plus de session, plus d'abonnement, plus de notification.
    const cid = (await api(page, 'GET', `/api/orders/${orderId}`)).client_id;
    await api(page, 'DELETE', `/api/clients/${cid}/portal-link`);
    expect((await ctx.request.get('/api/portal/me')).status()).toBe(401);
    await api(page, 'PUT', `/api/orders/${orderId}/status`, { status: 'livre' });
    expect(got.length).toBe(1);
    const c = await ctx.newPage();
    await c.goto('/client/' + token);
    await expect(c.locator('h2')).toHaveText('Lien expiré');
    await ctx.close();
  } finally { srv.close(); }
});

test('trop de mauvais numéros : le lien est bloqué 5 minutes', async ({ browser, page }) => {
  await loginAs(page, 'gerant');
  const cid = (await api(page, 'GET', `/api/orders/${orderId}`)).client_id;
  // Un lien révoqué ne revient pas tout seul (ni à l'affichage d'une commande)…
  expect((await api(page, 'GET', `/api/orders/${orderId}`)).portal_url).toBeNull();
  expect((await page.request.get(`/api/clients/${cid}/portal-link`)).status()).toBe(409);
  // …seul « Nouveau lien » en recrée un.
  const fresh = await api(page, 'POST', `/api/clients/${cid}/portal-link`);
  expect(fresh.created).toBe(true);
  const token = new URL(fresh.url).pathname.split('/').pop();
  const ctx = await browser.newContext();
  let last;
  for (let i = 0; i < 6; i++) last = await ctx.request.post('/api/portal/login', { data: { token, phone: '699 99 99 9' + i } });
  expect(last.status()).toBe(429);
  // Même le bon numéro est refusé pendant le blocage…
  expect((await ctx.request.post('/api/portal/login', { data: { token, phone: PHONE } })).status()).toBe(429);
  // …mais le personnel peut toujours se connecter depuis la même adresse.
  expect((await ctx.request.post('/api/login', { data: { username: 'gerant', password: 'faux' } })).status()).toBe(401);
  await ctx.close();
});

test('fiche client : le bouton WhatsApp envoie le lien personnel', async ({ page, context }) => {
  await loginAs(page, 'gerant');
  const cid = (await api(page, 'GET', `/api/orders/${orderId}`)).client_id;
  await page.click(`#nav button[data-page="clients"]`);
  await page.evaluate((id) => showClientDetail(id), cid);
  await expect(page.locator('#portal-link-box')).toBeVisible();
  await page.evaluate(() => { window.__opened = []; window.open = (u) => { window.__opened.push(u); }; });
  await page.click('#portal-link-box button:has-text("Envoyer le lien")');
  await expect.poll(() => page.evaluate(() => window.__opened.length)).toBe(1);
  const url = await page.evaluate(() => window.__opened[0]);
  expect(url).toContain('https://wa.me/237696112233?text=');
  expect(decodeURIComponent(url)).toMatch(/\/client\/[\w-]{24}/);
  expect(decodeURIComponent(url)).toMatch(/Sur Android, installez l'application .*\n\S+\/app\n/);
});
