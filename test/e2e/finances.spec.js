'use strict';
// Onglet Finances : tableau de bord, bordereau de clôture, versement validé par sa référence.
const { test, expect } = require('@playwright/test');
const { loginAs, api } = require('./helpers');

let errors;
test.beforeEach(async ({ page, context }) => {
  errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await context.addInitScript(() => { window.print = () => {}; window.open = () => ({ document: { write() {}, close() {} }, focus() {}, print() {}, close() {} }); });
});
test.afterEach(() => {
  expect(errors, 'erreurs JavaScript dans la page').toEqual([]);
});

test('le gérant voit le tableau de bord et valide un versement avec la référence du bordereau', async ({ page }) => {
  await loginAs(page, 'gerant');
  // Une clôture à verser, sans clôturer aujourd'hui (les autres tests travaillent sur la journée en cours).
  let f = await api(page, 'GET', '/api/finances');
  if (!f.to_deposit.closings.length) {
    const y = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    const c = await api(page, 'GET', '/api/cash?day=' + y);
    if (c.can_close) await api(page, 'POST', '/api/cash/close', { day: y, counted_cash: 1000, note: 'fond de caisse e2e' });
    f = await api(page, 'GET', '/api/finances');
  }
  const c = f.to_deposit.closings[0];
  expect(c.reference).toMatch(/^CL-\d{6}-[A-Z2-9]{3}$/);

  await page.click('#nav button[data-page="finances"]');
  await expect(page.locator('#fin-ca-today')).not.toBeEmpty();
  await expect(page.locator('#fin-creances-kpi')).toBeVisible();
  await expect(page.locator('#fin-waiting')).toContainText(c.reference);

  // Mauvaise référence, puis la bonne tapée en minuscules
  await page.fill('#fin-ref', 'CL-000000-AAA');
  await page.click('#fin-deposit-card button:has-text("Rechercher")');
  await expect(page.locator('#fin-closing-info')).toContainText('Aucune clôture');
  await page.fill('#fin-ref', c.reference.toLowerCase());
  await page.press('#fin-ref', 'Enter');
  await expect(page.locator('#fin-dep-form')).toBeVisible();
  await expect(page.locator('#fin-amount')).toHaveValue(String(c.counted_cash));
  await expect(page.locator('#fin-gap')).toContainText('Conforme');

  page.on('dialog', (d) => d.accept());
  await page.click('#fin-validate');
  await expect(page.locator('#fin-deposits')).toContainText(c.reference);
  await expect(page.locator('#fin-waiting')).not.toContainText(c.reference);

  // Annulation depuis la liste : la clôture redevient à verser
  await page.locator('#fin-deposits tr', { hasText: c.reference }).getByRole('button', { name: 'Annuler' }).click();
  await expect(page.locator('#fin-waiting')).toContainText(c.reference);

  // La page Clôture affiche la référence et le bouton du bordereau
  await page.evaluate((day) => openClosing(day), c.day);
  await expect(page.locator('#cash-ref')).toHaveText(c.reference);
  await page.click('button:has-text("Bordereau de versement")');

  await page.reload();
  await expect(page.locator('#p-cash')).toBeVisible();
});

test('la caisse ne voit pas l\'onglet Finances', async ({ page }) => {
  await loginAs(page, 'caissier');
  await expect(page.locator('#nav button[data-page="finances"]')).toHaveCount(0);
});
