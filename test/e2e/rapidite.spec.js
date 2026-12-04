'use strict';
// Chargement rapide : un onglet s'affiche d'abord avec la dernière copie connue,
// puis se met à jour avec la réponse du serveur.
const { test, expect } = require('@playwright/test');
const { loginAs, api } = require('./helpers');

const go = (page, id) => page.evaluate((x) => nav(x), id);

test('onglet affiché depuis la copie locale puis mis à jour par le serveur', async ({ page }) => {
  await loginAs(page, 'gerant');
  const cat = await api(page, 'GET', '/api/catalog');
  await go(page, 'orders');
  await expect(page.locator('#orders-body')).not.toBeEmpty();
  // Commande créée hors de l'appli (autre poste) : la copie locale ne la connaît pas.
  const o = await api(page, 'POST', '/api/orders', { client: 'Copie Locale', phone: '690 00 11 22', payment: 'Crédit', type: 'article', items: [{ id: cat[0].id, qty: 1 }] });
  await go(page, 'dashboard');
  await page.waitForTimeout(5500); // la réponse gardée en mémoire (5 s) a expiré
  await go(page, 'orders');
  await expect(page.locator('#orders-body')).toContainText(o.code);
});

test('en-tête Server-Timing : temps serveur et nombre de requêtes base', async ({ page }) => {
  await loginAs(page, 'gerant');
  const r = await page.request.get('/api/stats');
  expect(r.ok()).toBeTruthy();
  expect(r.headers()['server-timing']).toMatch(/app;dur=[\d.]+, db;dur=[\d.]+;desc="\d+ requetes"/);
});
