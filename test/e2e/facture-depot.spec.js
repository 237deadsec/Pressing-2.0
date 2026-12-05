'use strict';
// Décision du 2026-12-05 (avec le PDG) : la facture peut sortir dès le dépôt,
// même sans paiement ; « Avance » remplace « Acompte » ; un paiement reçu pendant
// une coupure de courant (« Payé comptant » tamponné) est saisi plus tard avec
// son heure réelle, et la facture réimprimée porte le tampon PAYÉ.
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
test.afterEach(() => {
  expect(errors, 'erreurs JavaScript dans la page').toEqual([]);
});

const nav = (page, id) => page.click(`#nav button[data-page="${id}"]`);
const modal = (page) => page.locator('#generic-modal.open #generic-modal-body');
const sheet = (page) => page.frameLocator('#generic-modal.open .print-preview-frame').locator('body');
let item;

test('API : facture à la demande, un seul numéro, jamais pour une dette', async ({ page }) => {
  await loginAs(page, 'gerant');
  item = (await api(page, 'GET', '/api/catalog'))[0].id;

  // Facture demandée au dépôt, rien payé : numéro attribué, solde entier.
  const o = await api(page, 'POST', '/api/orders', { client: 'Facture Sans Paiement', phone: '690 33 44 55', payment: 'Crédit', invoice: true, type: 'article', items: [{ id: item, qty: 2 }] });
  expect(o.invoice_no).toMatch(/^FAC-\d{5}$/);
  expect(o.paid_total).toBe(0);
  // Elle figure dans la liste, comme non soldée.
  const list = await api(page, 'GET', `/api/invoices?q=${encodeURIComponent('Facture Sans Paiement')}`);
  expect(list.invoices[0].balance).toBe(o.total);
  expect(list.unpaid_n).toBe(1);
  expect(list.paid).toBe(0);

  // Redemander la facture ne crée pas un deuxième numéro.
  const again = await api(page, 'POST', `/api/orders/${o.id}/invoice`);
  expect(again.invoice_no).toBe(o.invoice_no);

  // Commande sans facture : établie à la demande.
  const b = await api(page, 'POST', '/api/orders', { client: 'Bon Seul', payment: 'Crédit', type: 'article', items: [{ id: item, qty: 1 }] });
  expect(b.invoice_no).toBeNull();
  const fb = await api(page, 'POST', `/api/orders/${b.id}/invoice`);
  expect(fb.invoice_no).toMatch(/^FAC-\d{5}$/);
  expect(fb.invoice_no).not.toBe(o.invoice_no);

  // Le paiement final garde le même numéro.
  const paid = await api(page, 'POST', `/api/orders/${o.id}/pay`, { amount: o.total, method: 'Espèces' });
  expect(paid.invoice_no).toBe(o.invoice_no);
  expect(paid.balance).toBe(0);

  // Une dette du cahier n'a jamais de facture.
  const debts = await api(page, 'POST', '/api/debts', { lines: [{ name: 'Dette Pas De Facture', phone: '690 99 88 77', amount: 1500, date: '2026-10-01' }] });
  const r = await page.request.post(`/api/orders/${debts.created[0].id}/invoice`);
  expect(r.status()).toBe(400);
});

test('API : paiement reçu pendant une coupure, saisi avec son heure réelle', async ({ page }) => {
  await loginAs(page, 'caissier');
  const o = await api(page, 'POST', '/api/orders', { client: 'Coupure Courant', phone: '690 55 66 77', payment: 'Crédit', acompte: 100, invoice: true, type: 'article', items: [{ id: item, qty: 2 }] });
  const at = new Date(Date.now() - 3 * 3600e3).toISOString();
  const r = await api(page, 'POST', `/api/orders/${o.id}/pay`, { amount: o.balance, method: 'Espèces', paid_at: at });
  expect(r.balance).toBe(0);
  expect(r.invoice_no).toBe(o.invoice_no);
  const p = r.payments[r.payments.length - 1];
  expect(Math.abs(Date.parse(p.created_at) - Date.parse(at))).toBeLessThan(1000);
  expect(p.entered_at).toBeTruthy();

  // Facture déjà remise : seul le gérant peut encore modifier la commande.
  // Compte superviseur dédié : flows.spec.js a besoin du compte « superviseur » vierge.
  await loginAs(page, 'gerant');
  await page.request.post('/api/users', { data: { username: 'sup.facture', name: 'Sup Facture', role: 'superviseur', password: 'Init-2026' } });
  let lr = await page.request.post('/api/login', { data: { username: 'sup.facture', password: 'Sup-Facture-2026' } });
  if (!lr.ok()) {
    lr = await page.request.post('/api/login', { data: { username: 'sup.facture', password: 'Init-2026' } });
    expect(lr.ok()).toBeTruthy();
    expect((await page.request.post('/api/password', { data: { current: 'Init-2026', password: 'Sup-Facture-2026' } })).ok()).toBeTruthy();
  }
  const inv = await api(page, 'POST', '/api/orders', { client: 'Facture Figée', payment: 'Crédit', invoice: true, type: 'article', items: [{ id: item, qty: 1 }] });
  const ed = await page.request.put(`/api/orders/${inv.id}`, { data: { items: [{ id: item, qty: 5 }] } });
  expect(ed.status()).toBe(409);
  await loginAs(page, 'caissier');

  // Futur ou plus de 7 jours en arrière : refusé.
  const o2 = await api(page, 'POST', '/api/orders', { client: 'Coupure Trop Vieille', payment: 'Crédit', type: 'article', items: [{ id: item, qty: 1 }] });
  for (const bad of [new Date(Date.now() + 86400e3).toISOString(), new Date(Date.now() - 9 * 86400e3).toISOString()]) {
    const res = await page.request.post(`/api/orders/${o2.id}/pay`, { data: { amount: 100, method: 'Espèces', paid_at: bad } });
    expect(res.status()).toBe(400);
  }
});

test('caisse : « Avance » à l’écran, facture imprimée dès le dépôt', async ({ page }) => {
  await loginAs(page, 'caissier');
  await nav(page, 'neworder');
  await page.locator('#catalog-grid button').first().click();
  await page.fill('#o-client', 'Avance Caisse');
  await page.fill('#o-phone', '690 12 34 56');
  await page.selectOption('#o-payment', 'Crédit');
  await expect(page.locator('#o-payment option[value="Crédit"]')).toHaveText(/Avance/);
  await expect(page.locator('#acompte-section label').first()).toHaveText(/Avance/);
  await page.fill('#o-acompte', '100');
  await page.selectOption('#o-print', 'facture');
  await page.click('#submit-order-btn');
  await expect(modal(page)).toContainText('Facture FAC-');
  await expect(sheet(page)).toContainText('Avance');
  await expect(sheet(page)).toContainText('Reste à payer');
  await expect(sheet(page)).toContainText('NON SOLDÉE');
});

test('détail : encaisser après coupure puis facture « PAYÉ »', async ({ page }) => {
  await loginAs(page, 'caissier');
  const o = await api(page, 'POST', '/api/orders', { client: 'Payé Comptant Papier', phone: '690 22 11 00', payment: 'Crédit', type: 'article', items: [{ id: item, qty: 1 }] });
  await page.evaluate((id) => showOrder(id), o.id);
  await page.getByRole('button', { name: 'Établir la facture' }).click();
  await expect(sheet(page)).toContainText('NON SOLDÉE');
  await page.keyboard.press('Escape');
  await page.evaluate((id) => showOrder(id), o.id);
  await page.getByRole('button', { name: /Encaisser/ }).click();
  await page.check('#pay-late');
  await expect(page.locator('#pay-at')).toBeVisible();
  await page.click('#generic-modal.open button.btn-ok');
  await expect(sheet(page)).toContainText('PAYÉ');
  await expect(sheet(page)).not.toContainText('NON SOLDÉE');
});
