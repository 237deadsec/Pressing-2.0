'use strict';
// Repassage seul : onglet de saisie, page « Repassage » par étape, suivi client.
const { test, expect } = require('@playwright/test');
const { loginAs, api } = require('./helpers');

test.describe.configure({ mode: 'serial' });

let errors;
test.beforeEach(async ({ page, context }) => {
  errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await context.addInitScript(() => { window.print = () => {}; });
});
test.afterEach(() => {
  expect(errors, 'erreurs JavaScript dans la page').toEqual([]);
});

test('repassage : tarifs, saisie, détachage puis repassage, suivi', async ({ page }) => {
  await loginAs(page, 'gerant');
  // Le gérant fixe les tarifs (créés à 0 F).
  const cat = await api(page, 'GET', '/api/catalog');
  const iron = cat.filter((c) => c.category === 'Repassage');
  expect(iron.length).toBeGreaterThan(0);
  for (const c of iron)
    await api(page, 'PUT', `/api/catalog/${c.id}`, { name: c.name, price: 250, price_express: 500, icon: c.icon, category: 'Repassage' });
  await page.reload();
  await expect(page.locator('#app')).toBeVisible();

  // Onglet Repassage : seuls les articles de repassage, case « tachés ».
  await page.click('#nav button[data-page="neworder"]');
  await expect(page.locator('#stained-row')).toBeHidden();
  await page.click('#order-type-tabs button:has-text("Repassage")');
  await expect(page.locator('#stained-row')).toBeVisible();
  const tiles = page.locator('#catalog-grid .cat-tile');
  await expect(tiles).toHaveCount(iron.length);
  await expect(page.locator('#catalog-grid')).not.toContainText('CHEMISE / H');
  await tiles.filter({ hasText: 'PETITE PIÈCE' }).click();
  await tiles.filter({ hasText: 'DÉTACHAGE' }).click();
  await expect(page.locator('#o-stained')).toBeChecked();
  await page.fill('#o-client', 'Repassage Ui');
  await page.fill('#o-phone', '690445566');
  await page.click('#submit-order-btn');
  await expect(page.locator('#generic-modal.open')).toBeVisible();
  await page.evaluate(() => closeModal());

  // Page Repassage : la commande avance étape par étape.
  await page.click('#nav button[data-page="ironing"]');
  const col = (k) => page.locator(`.iron-col[data-col="${k}"]`);
  await expect(col('depose')).toContainText('Repassage Ui');
  await col('depose').locator('.iron-card', { hasText: 'Repassage Ui' }).getByRole('button', { name: /Détachage/ }).click();
  await expect(col('detachage')).toContainText('Repassage Ui');
  await col('detachage').locator('.iron-card', { hasText: 'Repassage Ui' }).getByRole('button', { name: /Repassage/ }).click();
  await expect(col('repassage')).toContainText('Repassage Ui');

  // Suivi public : étape « Repassage ».
  const list = await api(page, 'GET', '/api/orders?service=repassage&q=Repassage%20Ui');
  const o = list.orders[0];
  expect(o.stage).toBe('repassage');
  await page.goto('/suivi/' + o.track_token);
  await expect(page.locator('.status-big')).toContainText('Repassage');

  // Détail : badge et étapes.
  await page.goto('/#commande-' + o.id);
  await expect(page.locator('#order-detail-content')).toContainText('Repassage');
  await expect(page.locator('#order-detail-content .od-steps li')).toHaveCount(5);
  await page.locator('#order-detail-content button', { hasText: 'Prêt' }).click();
  await expect(page.locator('#order-detail-content .badge-pret')).toBeVisible();
});
