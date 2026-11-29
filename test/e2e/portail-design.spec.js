'use strict';
// Espace client sur téléphone : nouveau design (jetons partagés, police
// Jakarta), lisible sans défilement horizontal, en clair comme en sombre.
// PORTAIL_CAPTURES=<dossier> enregistre aussi des captures d'écran.
const path = require('node:path');
const { test, expect, devices } = require('@playwright/test');
const { loginAs, api } = require('./helpers');

test.describe.configure({ mode: 'serial' });

const PHONE = '699 44 55 66';
const SHOTS = process.env.PORTAIL_CAPTURES;
let token;

test('préparation : un client avec des commandes à chaque étape', async ({ page }) => {
  await loginAs(page, 'gerant');
  const cat = await api(page, 'GET', '/api/catalog');
  const mk = (items, extra) => api(page, 'POST', '/api/orders', { client: 'Mireille Ngo Bassa', phone: PHONE, type: 'article', items, ...extra });
  const a = await mk([{ id: cat[0].id, qty: 2 }, { id: cat[1].id, qty: 1 }], { payment: 'Crédit', acompte: 1000 });
  const b = await mk([{ id: cat[2].id, qty: 3 }], { payment: 'Crédit' });
  const c = await mk([{ id: cat[0].id, qty: 1 }], { payment: 'Espèces' });
  await mk([{ id: cat[1].id, qty: 4 }], { payment: 'Crédit', acompte: 500 });
  await api(page, 'PUT', `/api/orders/${b.id}/status`, { status: 'traitement' });
  await api(page, 'PUT', `/api/orders/${b.id}/status`, { status: 'pret' });
  await api(page, 'PUT', `/api/orders/${a.id}/status`, { status: 'traitement' });
  await api(page, 'PUT', `/api/orders/${c.id}/status`, { status: 'traitement' });
  await api(page, 'PUT', `/api/orders/${c.id}/status`, { status: 'pret' });
  await api(page, 'PUT', `/api/orders/${c.id}/status`, { status: 'livre' });
  token = new URL(a.portal_url).pathname.split('/').pop();
});

for (const scheme of ['light', 'dark']) {
  test(`téléphone, thème ${scheme === 'light' ? 'clair' : 'sombre'} : design partagé et mise en page`, async ({ browser }) => {
    const ctx = await browser.newContext({ ...devices['iPhone 13'], colorScheme: scheme, reducedMotion: 'reduce' });
    // Chromium sans interface refuse d'office les notifications ; un vrai
    // téléphone part de « pas encore demandé ».
    await ctx.addInitScript(() => { if (window.Notification) Object.defineProperty(Notification, 'permission', { get: () => 'default' }); });
    const c = await ctx.newPage();
    const errors = [];
    c.on('pageerror', (e) => errors.push(e.message));
    // Le 401 de /api/portal/me avant confirmation du numéro est normal.
    c.on('console', (m) => { if (m.type() === 'error' && !/status of 401/.test(m.text())) errors.push(m.text()); });
    await c.goto('/client/' + token);
    await expect(c.locator('.pt-hello')).toContainText('Bonjour Mireille');
    // Jetons et police de l'application du personnel.
    await expect(c.locator('link[href^="/css/tokens.css?v="]')).toHaveCount(1);
    expect(await c.evaluate(() => getComputedStyle(document.body).fontFamily)).toContain('Jakarta');
    expect(await c.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim())).not.toBe('');
    if (SHOTS) await c.screenshot({ path: path.join(SHOTS, `portail-connexion-${scheme}.png`) });

    await c.fill('#pt-phone', PHONE);
    await c.click('#pt-go');
    await expect(c.locator('.pt-order')).toHaveCount(4);
    await expect(c.locator('.pt-kpi.pt-due')).toContainText('Reste à payer');
    await expect(c.locator('.pt-order.pt-is-pret')).toHaveCount(1);
    // La commande prête passe en tête de liste.
    await expect(c.locator('.pt-order').first()).toHaveClass(/pt-is-pret/);
    // iPhone hors écran d'accueil : on explique d'abord comment installer.
    await expect(c.locator('#pt-banners')).toContainText('Être prévenu sur iPhone');
    await expect(c.locator('.pt-order.pt-is-pret .pt-promise')).toContainText('Disponible');
    // Rien ne dépasse de l'écran du téléphone.
    expect(await c.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await c.evaluate(() => document.fonts.ready);
    if (SHOTS) {
      await c.screenshot({ path: path.join(SHOTS, `portail-suivi-${scheme}.png`) });
      await c.screenshot({ path: path.join(SHOTS, `portail-suivi-complet-${scheme}.png`), fullPage: true });
      await c.locator('.pt-order').first().locator('summary').click();
      await c.locator('.pt-order').first().scrollIntoViewIfNeeded();
      await c.locator('.pt-order').first().screenshot({ path: path.join(SHOTS, `portail-detail-${scheme}.png`) });
    }
    expect(errors).toEqual([]);
    await ctx.close();
  });
}
