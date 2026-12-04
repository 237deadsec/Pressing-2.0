'use strict';
// Onglet Finances : espèces en caisse, versements, clôtures, créances.
const { test, expect } = require('@playwright/test');
const { loginAs, api } = require('./helpers');

let errors;
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
});
test.afterEach(() => {
  expect(errors, 'erreurs JavaScript dans la page').toEqual([]);
});

test('le gérant voit la caisse et enregistre un versement', async ({ page }) => {
  await loginAs(page, 'gerant');
  // De l'argent clôturé sans clôturer aujourd'hui (les autres tests travaillent
  // sur la journée en cours) : on clôture la veille si elle ne l'est pas déjà.
  const f0 = await api(page, 'GET', '/api/finances');
  if (f0.cash.closed_available < 500) {
    const y = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    const c = await api(page, 'GET', '/api/cash?day=' + y);
    if (c.can_close) await api(page, 'POST', '/api/cash/close', { day: y, counted_cash: 1000, note: 'fond de caisse e2e' });
  }
  const f1 = await api(page, 'GET', '/api/finances');
  expect(f1.cash.closed_available).toBeGreaterThan(0);
  const amount = Math.min(500, f1.cash.closed_available);

  await page.click('#nav button[data-page="finances"]');
  await expect(page.locator('#p-finances')).toBeVisible();
  await expect(page.locator('#fin-in-till')).not.toBeEmpty();
  await expect(page.locator('#fin-creances-kpi')).toBeVisible();
  await expect(page.locator('#fin-closings tbody tr').first()).not.toContainText('Aucune clôture');

  page.on('dialog', (d) => d.accept());
  await page.fill('#fin-amount', String(amount));
  await page.selectOption('#fin-dest', 'Banque');
  await page.fill('#fin-ref', 'BORD-E2E');
  await page.click('#fin-deposit-card button.ex-save');
  await expect(page.locator('#fin-deposits')).toContainText('BORD-E2E');
  const f2 = await api(page, 'GET', '/api/finances');
  expect(f2.cash.closed_available).toBe(f1.cash.closed_available - amount);

  // Annulation depuis la liste
  await page.locator('#fin-deposits tr', { hasText: 'BORD-E2E' }).getByRole('button', { name: 'Annuler' }).click();
  await expect(page.locator('#fin-deposits')).not.toContainText('BORD-E2E');

  // Recharger garde la page Finances
  await page.reload();
  await expect(page.locator('#p-finances')).toBeVisible();
});

test('la caisse ne voit pas l\'onglet Finances', async ({ page }) => {
  await loginAs(page, 'caissier');
  await expect(page.locator('#nav button[data-page="finances"]')).toHaveCount(0);
});
