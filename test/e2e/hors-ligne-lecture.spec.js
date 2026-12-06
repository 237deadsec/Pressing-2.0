'use strict';
// Base locale complète : pendant une coupure, chaque écran de travail s'affiche
// avec les données gardées sur l'appareil, même un écran jamais ouvert avant.
const { test, expect } = require('@playwright/test');
const { loginAs, api } = require('./helpers');

let errors;
test.beforeEach(async ({ page, context }) => {
  errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  await context.addInitScript(() => { window.print = () => {}; });
});
test.afterEach(() => { expect(errors, 'erreurs JavaScript dans la page').toEqual([]); });

const nav = (page, id) => page.click(`#nav button[data-page="${id}"]`);
const state = (page) => page.evaluate(() => LPOFF.state());
const noOfflineError = (page) => expect(page.locator('.toast', { hasText: 'Pas de connexion' })).toHaveCount(0);

test('hors ligne, le gérant consulte clients, fiche client, créances et abonnements jamais ouverts', async ({ page, context }) => {
  await loginAs(page, 'gerant');
  const cat = (await api(page, 'GET', '/api/bootstrap')).catalog[0];
  const o = await api(page, 'POST', '/api/orders', { client: 'Cliente Base Locale', phone: '690111222', type: 'article', payment: 'Crédit', items: [{ id: cat.id, qty: 3 }] });
  await api(page, 'POST', '/api/subscriptions', { client_id: o.client_id, plan_name: 'Forfait Local', total_articles: 20, amount_paid: 10000 });

  // Rechargement : l'appareil remplit sa base locale en arrière-plan.
  await page.reload();
  await expect(page.locator('#app')).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(async () => (await state(page)).snapAt).toBeTruthy();
  await expect.poll(async () => (await state(page)).warmAt, { timeout: 15_000 }).toBeTruthy();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

  // ── Coupure, puis appli rouverte sans Internet ──
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('#app')).toBeVisible();

  await nav(page, 'clients');
  const row = page.locator('#clients-body tr', { hasText: 'Cliente Base Locale' });
  await expect(row).toHaveCount(1);
  await row.click();
  await expect(page.locator('#client-detail-card')).toContainText('Cliente Base Locale');
  await expect(page.locator('#client-detail-card')).toContainText(o.code);

  await nav(page, 'creances');
  await expect(page.locator('#creances-body')).toContainText('Cliente Base Locale');

  await nav(page, 'subscriptions');
  await expect(page.locator('#subs-body')).toContainText('Forfait Local');

  // Clôture de caisse : réservée au mode en ligne, bouton grisé.
  await nav(page, 'cash');
  await expect(page.locator('button[onclick^="closeCash"]').first()).toBeDisabled();
  await expect(page.locator('button[onclick^="closeCash"]').first()).toHaveAttribute('title', 'Nécessite Internet');

  await nav(page, 'dashboard');
  await expect(page.locator('#dash-stats')).toContainText('Ventes du jour');
  await noOfflineError(page);

  // Retour du réseau : le bouton redevient utilisable.
  await context.setOffline(false);
  await expect.poll(async () => (await state(page)).online, { timeout: 30_000 }).toBe(true);
  await nav(page, 'cash');
  await expect(page.locator('button[onclick^="closeCash"]').first()).toBeEnabled();
});
