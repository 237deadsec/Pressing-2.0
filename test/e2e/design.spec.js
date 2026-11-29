'use strict';
// Refonte du design : tableau de bord lisible et interactif, feuilles de style
// versionnées (comme app.js), application installable.
const { test, expect } = require('@playwright/test');
const { loginAs, visiblePages } = require('./helpers');

test('le tableau de bord affiche les 4 indicateurs et mène aux listes', async ({ page }) => {
  await loginAs(page, 'gerant');
  const cat = await page.evaluate(() => CAT[0].id);
  const r = await page.request.post('/api/orders', { data: { client: 'Design Test', phone: '690000777', payment: 'Espèces', type: 'article', items: [{ id: cat, qty: 2 }] } });
  expect(r.ok()).toBeTruthy();
  await page.click('#nav button[data-page="dashboard"]');
  for (const k of ['ca', 'ready', 'late', 'due']) await expect(page.locator(`[data-kpi="${k}"]`)).toBeVisible();
  await expect(page.locator('#kv-ca')).not.toHaveText('0');
  await expect(page.locator('#dash-chart svg .bar')).toHaveCount(7);
  await expect(page.locator('#dash-pay')).toContainText('Espèces');
  // Une étape du pipeline ouvre la liste filtrée sur ce statut.
  await page.locator('#dash-pipe .pipe-step', { hasText: 'Déposées' }).click();
  await expect.poll(() => visiblePages(page)).toEqual(['p-orders']);
  await expect(page.locator('#os-status')).toHaveValue('depose');
  await expect(page.locator('#orders-body')).toContainText('Design Test');
});

test('styles et police servis versionnés ; thème mémorisé', async ({ page }) => {
  const html = await (await page.request.get('/')).text();
  const m = html.match(/href="\/css\/app\.css\?v=([0-9a-f]+)"/);
  expect(m, 'app.css versionnée dans index.html').toBeTruthy();
  const css = await page.request.get(`/css/app.css?v=${m[1]}`);
  expect(css.headers()['cache-control']).toContain('immutable');
  expect(css.headers()['content-type']).toContain('text/css');
  expect((await page.request.get('/css/tokens.css')).ok()).toBeTruthy();
  expect((await page.request.get('/fonts/jakarta.woff2')).headers()['content-type']).toContain('font/woff2');

  await loginAs(page, 'gerant');
  const before = await page.evaluate(() => document.documentElement.dataset.theme || '');
  await page.click('#theme-btn');
  const after = await page.evaluate(() => document.documentElement.dataset.theme);
  expect(after).not.toBe(before);
  await page.reload();
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe(after);
});

test('installable : manifest complet et icônes présentes', async ({ page }) => {
  const man = await (await page.request.get('/manifest.json')).json();
  expect(man.display).toBe('standalone');
  expect(man.icons.some((i) => i.purpose === 'maskable')).toBeTruthy();
  for (const i of man.icons) expect((await page.request.get(i.src)).ok(), i.src).toBeTruthy();
  expect((await page.request.get('/icons/apple-touch-icon.png')).ok()).toBeTruthy();
  // Raccourci « Nouvelle commande » de l'appli installée.
  await loginAs(page, 'caissier');
  await page.goto('/?page=neworder');
  await expect.poll(() => visiblePages(page)).toEqual(['p-neworder']);
});
