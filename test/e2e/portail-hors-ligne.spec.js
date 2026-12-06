'use strict';
// Appli client sans connexion : le dernier suivi reste affiché, avec son heure,
// et se met à jour tout seul au retour du réseau.
const { test, expect } = require('@playwright/test');
const { loginAs, api } = require('./helpers');

test('le client revoit son dernier suivi hors ligne, puis la mise à jour au retour du réseau', async ({ browser, page }) => {
  await loginAs(page, 'gerant');
  const item = (await api(page, 'GET', '/api/catalog'))[0].id;
  const o = await api(page, 'POST', '/api/orders', { client: 'Binta Hors Réseau', phone: '697 55 44 33', payment: 'Espèces', type: 'article', items: [{ id: item, qty: 1 }] });
  const path = new URL(o.portal_url).pathname;

  const ctx = await browser.newContext();
  const c = await ctx.newPage();
  const errors = [];
  c.on('pageerror', (e) => errors.push(e.message));
  await c.goto(path);
  await c.fill('#pt-phone', '697554433');
  await c.click('#pt-go');
  const card = c.locator(`#o-${o.code}`);
  await expect(card.locator('.pt-pill')).toHaveText('Déposé');
  await c.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => c.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

  // ── Le téléphone du client perd le réseau, l'appli est rouverte ──
  await ctx.setOffline(true);
  await c.reload();
  await expect(card.locator('.pt-pill')).toHaveText('Déposé');
  await expect(c.locator('#pt-banners')).toContainText('Pas de connexion');

  // Pendant ce temps, la commande avance au pressing.
  await api(page, 'PUT', `/api/orders/${o.id}/status`, { status: 'traitement' });

  // ── Retour du réseau ──
  await ctx.setOffline(false);
  // L'événement « online » relance la mise à jour ; sinon le bouton Réessayer.
  await c.click('#pt-retry-net', { timeout: 2000 }).catch(() => {});
  await expect(card.locator('.pt-pill')).toHaveText('En traitement', { timeout: 15_000 });
  await expect(c.locator('#pt-banners')).not.toContainText('Pas de connexion');
  expect(errors).toEqual([]);
  await ctx.close();
});
