'use strict';
// Caisse sans Internet : saisir, encaisser, livrer, rouvrir l'appli, puis tout
// envoyer au retour du réseau, sans doublon ni perte.
const { test, expect } = require('@playwright/test');
const { loginAs, api } = require('./helpers');

test.describe.configure({ mode: 'serial' });

let errors;
test.beforeEach(async ({ page, context }) => {
  errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  await context.addInitScript(() => { window.print = () => {}; });
});
test.afterEach(() => { expect(errors, 'erreurs JavaScript dans la page').toEqual([]); });

const nav = (page, id) => page.click(`#nav button[data-page="${id}"]`);
const sheet = (page) => page.frameLocator('#generic-modal.open .print-preview-frame').locator('body');
const state = (page) => page.evaluate(() => LPOFF.state());

test('trois jours de coupure : la caisse continue, puis tout part au serveur une seule fois', async ({ page, context }) => {
  await loginAs(page, 'caissier');
  // Une commande déjà au serveur, à crédit, que le client vient régler et retirer pendant la coupure.
  const cat = (await api(page, 'GET', '/api/bootstrap')).catalog[0];
  const avant = await api(page, 'POST', '/api/orders', { client: 'Client Avant Coupure', phone: '690000001', type: 'article', payment: 'Crédit', items: [{ id: cat.id, qty: 2 }] });
  await api(page, 'PUT', `/api/orders/${avant.id}/status`, { status: 'traitement' });
  await api(page, 'PUT', `/api/orders/${avant.id}/status`, { status: 'pret' });

  // L'appli a gardé sa copie (service worker + commandes en cours) avant la coupure.
  await page.reload();
  await expect(page.locator('#app')).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(async () => (await state(page)).snapAt).toBeTruthy();
  await expect.poll(async () => (await state(page)).shell).toBeTruthy();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

  // ── Coupure ──
  await context.setOffline(true);
  await nav(page, 'neworder');
  await page.locator('#catalog-grid button').first().click();
  await page.fill('#o-client', 'Client Hors Ligne');
  await page.fill('#o-phone', '690000002');
  await page.selectOption('#o-payment', 'Espèces');
  await page.click('#submit-order-btn');
  // Le bon s'imprime avec son numéro définitif, attribué sur l'appareil.
  await expect(sheet(page)).toContainText('Client Hors Ligne');
  await expect(sheet(page)).toContainText(/LP-\d{6}-H[A-Z0-9]{2}01/);
  await page.evaluate(() => closeModal());
  await expect(page.locator('#net-pill')).toContainText('Hors ligne · 1');

  // Le client d'avant la coupure paie son solde et repart avec son linge.
  await nav(page, 'orders');
  await expect(page.locator('#orders-body tr', { hasText: 'Client Hors Ligne' })).toHaveCount(1);
  await page.locator('#orders-body tr', { hasText: 'Client Avant Coupure' }).click();
  await page.click('text=Encaisser');
  await page.click('#generic-modal.open button:has-text("Valider")');
  await expect(page.locator('#order-detail-content')).toContainText('Soldé');
  await page.click('#order-detail-content button:has-text("Livrer")');
  await expect(page.locator('#order-detail-content .badge')).toContainText('Livré');
  await expect(page.locator('#net-pill')).toContainText('Hors ligne · 3');

  // L'appli fermée puis rouverte sans Internet : elle démarre et n'a rien perdu.
  await page.reload();
  await expect(page.locator('#app')).toBeVisible();
  await expect(page.locator('#net-pill')).toContainText('· 3');
  // Action réservée au mode en ligne (clôture de caisse) : message clair, rien d'envoyé à moitié.
  const msg = await page.evaluate(() => api('/api/cash/close', 'POST', {}).then(() => 'ok', (e) => e.message));
  expect(msg).toContain('Pas de connexion Internet');

  // ── Retour du réseau ──
  await context.setOffline(false);
  await expect.poll(async () => (await state(page)).queue, { timeout: 30_000 }).toBe(0);
  expect((await state(page)).conflicts).toBe(0);

  const list = await api(page, 'GET', '/api/orders?status=all&q=Client%20Hors%20Ligne&page=1');
  expect(list.orders).toHaveLength(1);
  const neuve = await api(page, 'GET', `/api/orders/${list.orders[0].id}`);
  expect(neuve.code).toMatch(/^LP-\d{6}-H[A-Z0-9]{2}01$/);
  expect(neuve.balance).toBe(0);
  expect(neuve.payments).toHaveLength(1);
  expect(neuve.status_history[0].note).toBe('Saisie hors ligne');
  const regle = await api(page, 'GET', `/api/orders/${avant.id}`);
  expect(regle.status).toBe('livre');
  expect(regle.balance).toBe(0);
  expect(regle.invoice_no).toBeTruthy();
  // Le lien de suivi imprimé hors ligne fonctionne.
  expect((await page.request.get('/api/track/' + neuve.track_token)).ok()).toBeTruthy();
});

test('session expirée pendant la coupure : les saisies attendent la reconnexion, rien n\'est perdu', async ({ page, context }) => {
  await loginAs(page, 'caissier');
  await expect.poll(async () => (await state(page)).snapAt).toBeTruthy();
  await context.setOffline(true);
  const o = await page.evaluate(() => api('/api/orders', 'POST', { client: 'Client Session', type: 'article', payment: 'Espèces', items: [{ id: CAT[0].id, qty: 1 }] }));
  expect(o.code).toMatch(/-H[A-Z0-9]{2}\d\d$/);
  await context.clearCookies(); // 12 h plus tard, la session a expiré
  await context.setOffline(false);
  await expect(page.locator('#net-pill')).toContainText('Reconnexion requise · 1', { timeout: 30_000 });
  await loginAs(page, 'caissier');
  await expect.poll(async () => (await state(page)).queue, { timeout: 30_000 }).toBe(0);
  const list = await api(page, 'GET', '/api/orders?status=all&q=Client%20Session&page=1');
  expect(list.orders.map((x) => x.code)).toEqual([o.code]);
});

test('synchronisation : un renvoi ne crée pas de doublon, l\'heure de saisie est gardée', async ({ page }) => {
  await loginAs(page, 'gerant');
  const cat = (await api(page, 'GET', '/api/bootstrap')).catalog[0];
  const at = new Date(Date.now() - 2 * 86400e3).toISOString(); // il y a deux jours
  const op = { id: 'op-test-0001-aaaa-bbbb', kind: 'order', at, code: 'LP-261128-HZZ01', track_token: 'tok_test_hors_ligne_01',
    expected_total: cat.price, body: { client: 'Client Renvoi', phone: '690000003', type: 'article', payment: 'Espèces', items: [{ id: cat.id, qty: 1 }] } };
  const pay = { id: 'op-test-0002-aaaa-bbbb', kind: 'status', at, order_uuid: op.id, status: 'traitement' };
  const r1 = await api(page, 'POST', '/api/offline/sync', { ops: [op, pay] });
  expect(r1.results.map((r) => r.ok)).toEqual([true, true]);
  const r2 = await api(page, 'POST', '/api/offline/sync', { ops: [op, pay] });
  expect(r2.results.every((r) => r.ok && r.duplicate)).toBe(true);
  expect(r2.results[0].order_id).toBe(r1.results[0].order_id);

  const o = await api(page, 'GET', `/api/orders/${r1.results[0].order_id}`);
  expect(o.code).toBe('LP-261128-HZZ01');
  expect(o.created_at).toBe(at);
  expect(o.payments).toHaveLength(1);
  expect(o.payments[0].created_at).toBe(at);  // la caisse de ce jour-là reste juste
  expect(o.status_history).toHaveLength(2);
});

test('synchronisation : prix changés pendant la coupure, solde déjà réglé ailleurs', async ({ page }) => {
  await loginAs(page, 'gerant');
  const cat = (await api(page, 'GET', '/api/bootstrap')).catalog[0];
  const at = new Date(Date.now() - 60e3).toISOString();
  // Le prix a augmenté de 100 F pendant la coupure : la caisse a encaissé l'ancien prix.
  const full = (await api(page, 'GET', '/api/catalog')).find((c) => c.id === cat.id);
  await api(page, 'PUT', `/api/catalog/${cat.id}`, { ...full, price: full.price + 100 });
  const op = { id: 'op-test-0003-aaaa-bbbb', kind: 'order', at, expected_total: full.price,
    body: { client: 'Client Prix', type: 'article', payment: 'Espèces', items: [{ id: cat.id, qty: 1 }] } };
  const r = await api(page, 'POST', '/api/offline/sync', { ops: [op] });
  await api(page, 'PUT', `/api/catalog/${cat.id}`, full);
  expect(r.results[0].ok).toBe(true);
  expect(r.results[0].warnings.join(' ')).toContain('reste dû');
  const o = await api(page, 'GET', `/api/orders/${r.results[0].order_id}`);
  expect(o.paid_total).toBe(full.price);
  expect(o.balance).toBe(100);

  // Deux postes hors ligne ont encaissé le même solde : le second est signalé, pas enregistré.
  const p1 = { id: 'op-test-0004-aaaa-bbbb', kind: 'pay', at, order_id: o.id, amount: 100, method: 'Espèces' };
  const p2 = { id: 'op-test-0005-aaaa-bbbb', kind: 'pay', at, order_id: o.id, amount: 100, method: 'Espèces' };
  const r2 = await api(page, 'POST', '/api/offline/sync', { ops: [p1, p2] });
  expect(r2.results[0].ok).toBe(true);
  expect(r2.results[1]).toMatchObject({ ok: false, error: 'Commande déjà intégralement réglée' });
});

test('le caissier ne peut pas contourner ses droits par la synchronisation', async ({ page }) => {
  await loginAs(page, 'caissier');
  const cat = (await api(page, 'GET', '/api/bootstrap')).catalog[0];
  const op = { id: 'op-test-0006-aaaa-bbbb', kind: 'order', at: new Date().toISOString(),
    body: { client: 'Client Remise', type: 'article', payment: 'Crédit', discount: 500, discount_reason: 'x', items: [{ id: cat.id, qty: 1 }] } };
  const r = await api(page, 'POST', '/api/offline/sync', { ops: [op] });
  const o = await api(page, 'GET', `/api/orders/${r.results[0].order_id}`);
  expect(o.discount).toBe(0); // remise réservée au superviseur et au gérant
  const annul = await api(page, 'POST', '/api/offline/sync', { ops: [{ id: 'op-test-0007-aaaa-bbbb', kind: 'status', at: new Date().toISOString(), order_id: o.id, status: 'annule' }] });
  expect(annul.results[0].ok).toBe(false);
});
