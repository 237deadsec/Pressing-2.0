'use strict';
// Dettes antérieures : ce que les clients devaient dans les cahiers papier.
// Saisie en lot, visibles en créances et sur la fiche, réglées par la caisse,
// hors chiffre d'affaires.
const { test, expect } = require('@playwright/test');
const { loginAs, api } = require('./helpers');

test.describe.configure({ mode: 'serial' });

let errors;
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
});
test.afterEach(() => { expect(errors, 'erreurs JavaScript dans la page').toEqual([]); });

const modal = (page) => page.locator('#generic-modal.open #generic-modal-body');
const ago = (n) => { const d = new Date(Date.now() - n * 864e5); return d.toISOString().slice(0, 10); };

test('API : tout ou rien, numéros DA-, hors chiffre d’affaires, réglée oldest-first', async ({ page }) => {
  await loginAs(page, 'gerant');
  const before = await api(page, 'GET', `/api/reports?from=${ago(60)}&to=${ago(0)}`);

  // Une ligne fausse : rien n'est enregistré.
  const bad = await page.request.post('/api/debts', { data: { lines: [
    { name: 'Cahier Un', phone: '677000001', amount: 3000, date: ago(20) },
    { name: '', amount: 1000 },
    { name: 'Cahier Futur', amount: 1000, date: '2999-01-01' },
    { name: 'Cahier Février', amount: 1000, date: '2026-02-31' },
  ] } });
  expect(bad.status()).toBe(400);
  const be = await bad.json();
  expect(be.errors.map((e) => e.line)).toEqual([2, 3, 4]);
  expect((await api(page, 'GET', '/api/debts?q=Cahier Un')).debts).toHaveLength(0);

  const r = await api(page, 'POST', '/api/debts', { lines: [
    { name: 'Cahier Un', phone: '677000001', amount: 3000, date: ago(20), note: '2 costumes' },
    { name: 'cahier un', phone: '677000001', amount: '2 500', date: ago(10) },
  ] });
  expect(r.count).toBe(2);
  expect(r.total).toBe(5500);
  expect(r.created[0].code).toMatch(/^DA-\d{6}-\d{4}$/);
  // Même nom (casse différente) + même téléphone = même fiche client.
  expect(r.created[0].client_id).toBe(r.created[1].client_id);
  const cid = r.created[0].client_id;

  const c = await api(page, 'GET', `/api/clients/${cid}`);
  expect(c.due).toBe(5500);
  expect(c.prior_due).toBe(5500);
  expect(c.ca).toBe(0);
  expect(c.total_orders).toBe(0);

  const cr = await api(page, 'GET', '/api/creances');
  const line = cr.clients.find((x) => x.id === cid);
  expect(line.due).toBe(5500);
  expect(line.prior_due).toBe(5500);

  // Le chiffre d'affaires ne bouge pas.
  const mid = await api(page, 'GET', `/api/reports?from=${ago(60)}&to=${ago(0)}`);
  expect(mid.ca).toBe(before.ca);
  expect(mid.n).toBe(before.n);

  // Règlement : plus que le dû refusé ; 4000 solde la plus ancienne (3000) puis 1000 sur l'autre.
  const over = await page.request.post(`/api/clients/${cid}/pay`, { data: { amount: 9999, method: 'Espèces' } });
  expect(over.status()).toBe(400);
  const pay = await api(page, 'POST', `/api/clients/${cid}/pay`, { amount: 4000, method: 'Espèces' });
  expect(pay.applied.map((a) => a.amount)).toEqual([3000, 1000]);
  expect(pay.applied[0].order_id).toBe(r.created[0].id);
  // Une dette du cahier n'est pas une vente : aucune facture.
  expect(pay.applied.every((a) => a.invoice_no === null)).toBe(true);
  expect((await api(page, 'GET', `/api/orders/${r.created[0].id}`)).invoice_no).toBeFalsy();
  expect((await api(page, 'GET', `/api/clients/${cid}`)).due).toBe(1500);

  // L'argent reçu entre dans les encaissements (et la caisse du jour), pas dans le CA.
  const after = await api(page, 'GET', `/api/reports?from=${ago(60)}&to=${ago(0)}`);
  expect(after.encaissements - before.encaissements).toBe(4000);
  expect(after.debts_collected - (before.debts_collected || 0)).toBe(4000);
  expect(after.ca).toBe(before.ca);
  const cash = await api(page, 'GET', '/api/cash');
  expect(cash.summary.cash).toBeGreaterThanOrEqual(4000);

  // Annulation : impossible après paiement, possible sinon (motif obligatoire).
  const nope = await page.request.delete(`/api/debts/${r.created[0].id}`, { data: { reason: 'erreur' } });
  expect(nope.status()).toBe(400);
  const solo = await api(page, 'POST', '/api/debts', { lines: [{ name: 'Cahier Deux', amount: 700, date: ago(3) }] });
  const noReason = await page.request.delete(`/api/debts/${solo.created[0].id}`, { data: {} });
  expect(noReason.status()).toBe(400);
  await api(page, 'DELETE', `/api/debts/${solo.created[0].id}`, { reason: 'erreur de saisie' });
  expect((await api(page, 'GET', `/api/clients/${solo.created[0].client_id}`)).due).toBe(0);

  // Journal d'activité.
  await expect.poll(async () => JSON.stringify(await api(page, 'GET', '/api/activity-log'))).toContain('cancel_debt');
  expect(JSON.stringify(await api(page, 'GET', '/api/activity-log'))).toContain('create_debt');
});

test('la caisse (caissier) ne peut pas saisir de dette', async ({ page }) => {
  await loginAs(page, 'caissier');
  const r = await page.request.post('/api/debts', { data: { lines: [{ name: 'X', amount: 100 }] } });
  expect(r.status()).toBe(403);
});

test('écran : saisie rapide du cahier, collage, puis encaissement depuis Créances', async ({ page }) => {
  await loginAs(page, 'gerant');
  await page.click('#nav button[data-page="creances"]');
  await page.click('#debt-entry-btn');
  const m = modal(page);
  await expect(m.locator('.debt-entry')).toBeVisible();

  // Ligne 1 au clavier : Entrée passe au champ suivant, puis ajoute une ligne.
  await m.locator('.d-name').first().fill('Ecran Alpha');
  await m.locator('.d-name').first().press('Enter');
  await page.keyboard.type('690000111');
  await page.keyboard.press('Enter');
  await page.keyboard.type('4500');
  await page.keyboard.press('Enter'); // date (vide = date par défaut)
  await page.keyboard.press('Enter'); // note
  await page.keyboard.press('Enter'); // fin de ligne → nouvelle ligne
  await expect(m.locator('.debt-row')).toHaveCount(2);

  // Collage de deux lignes (une sans téléphone).
  await m.getByRole('button', { name: /Coller/ }).click();
  await m.locator('#debt-paste-text').fill(`Ecran Beta ; 690000222 ; 1 200 ; 05/11/2026 ; chemises\nEcran Gamma ; 800`);
  await m.getByRole('button', { name: 'Ajouter ces lignes' }).click();
  await expect(m.locator('.debt-row')).toHaveCount(3);
  await expect(m.locator('#debt-total')).toContainText('3 dettes');
  await m.locator('#debt-save').click();
  await expect(page.locator('#generic-modal.open')).toHaveCount(0);

  const row = page.locator('#creances-body tr', { hasText: 'Ecran Alpha' });
  await expect(row).toContainText('dont cahier');
  await row.getByRole('button', { name: /Encaisser/ }).click();
  await expect(modal(page).locator('#qp-amount')).toHaveValue('4500');
  await modal(page).locator('#qp-amount').fill('2000');
  await modal(page).locator('#qp-submit').click();
  await expect(page.locator('#generic-modal.open')).toHaveCount(0);
  await expect(page.locator('#creances-body tr', { hasText: 'Ecran Alpha' })).toContainText('2 500');

  // Fiche client : dette visible, libellée, et détail sans bouton « Bon ».
  await page.locator('#creances-body a', { hasText: 'Ecran Alpha' }).click();
  await expect(page.locator('#client-detail-content')).toContainText('dont dettes antérieures');
  await page.locator('#client-detail-content tr', { hasText: 'Dette antérieure' }).first().click();
  await expect(page.locator('#order-detail-content .od-debt')).toBeVisible();
  await expect(page.locator('#order-detail-content').getByRole('button', { name: /^.*Bon$/ })).toHaveCount(0);
  await expect(page.locator('#order-detail-content').getByRole('button', { name: /Encaisser/ })).toBeVisible();
});

test('fiche client : dette ajoutée au client existant', async ({ page }) => {
  await loginAs(page, 'gerant');
  const cl = await api(page, 'POST', '/api/clients', { name: 'Fiche Delta', phone: '690000333' });
  await page.evaluate((id) => { nav('clients'); return showClientDetail(id); }, cl.id);
  await page.locator('#client-detail-content').getByRole('button', { name: /Dette antérieure/ }).click();
  const m = modal(page);
  await expect(m.locator('.d-name')).toBeDisabled();
  await m.locator('.d-amount').fill('6000');
  await m.locator('.d-note').fill('ancien cahier p. 12');
  await m.locator('#debt-save').click();
  await expect(page.locator('#client-detail-content')).toContainText('ancien cahier p. 12');
  const c = await api(page, 'GET', `/api/clients/${cl.id}`);
  expect(c.prior_due).toBe(6000);
});
