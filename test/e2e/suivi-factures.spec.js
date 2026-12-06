'use strict';
// Demande du 2026-12-04 : chaque commande a son suivi client, chaque
// encaissement sa facture, et les relances touchent tous les clients qui ont
// un numéro (y compris ceux saisis à la caisse sans numéro).
const { test, expect } = require('@playwright/test');
const { Client } = require('pg');
const { loginAs, api } = require('./helpers');

// portail.spec.js bloque volontairement l'adresse locale 5 minutes (trop
// d'essais) : on repart d'un compteur vierge pour se connecter en client.
async function clearPortalLockout() {
  const u = new URL(process.env.TEST_DATABASE_URL || 'postgres://postgres:postgres@localhost:5432/postgres');
  u.pathname = '/pressing_e2e';
  const c = new Client({ connectionString: u.toString() });
  await c.connect();
  await c.query("DELETE FROM login_attempts WHERE key LIKE '%portail:%' OR key LIKE '%lien:%'");
  await c.end();
}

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
const today = () => new Date().toLocaleDateString('en-CA');
let item;
const portalKey = (p) => String(p || '').replace(/\D/g, '').slice(-9);

test('encaissé à la caisse : facture créée tout de suite, visible et imprimable', async ({ page }) => {
  await loginAs(page, 'gerant');
  item = (await api(page, 'GET', '/api/catalog'))[0].id;

  // Payé comptant à la création : facture immédiate, sans attendre le retrait.
  const o = await api(page, 'POST', '/api/orders', { client: 'Comptant Direct', phone: '690 11 11 11', payment: 'Espèces', type: 'article', items: [{ id: item, qty: 1 }] });
  expect(o.invoice_no).toMatch(/^FAC-\d{5}$/);
  expect(o.invoiced_at).toBeTruthy();
  const list = await api(page, 'GET', `/api/invoices?from=${today()}&to=${today()}&q=${encodeURIComponent('Comptant Direct')}`);
  expect(list.invoices.map((i) => i.invoice_no)).toContain(o.invoice_no);

  // À crédit sans acompte : pas encore de facture ; au premier encaissement, oui.
  const c = await api(page, 'POST', '/api/orders', { client: 'Crédit Puis Payé', phone: '690 22 22 22', payment: 'Crédit', type: 'article', items: [{ id: item, qty: 2 }] });
  expect(c.invoice_no).toBeNull();
  const paid = await api(page, 'POST', `/api/orders/${c.id}/pay`, { amount: 100, method: 'Espèces' });
  expect(paid.invoice_no).toMatch(/^FAC-\d{5}$/);
  // Le solde ne change pas le numéro : une commande, une facture.
  const again = await api(page, 'POST', `/api/orders/${c.id}/pay`, { amount: paid.balance, method: 'Mobile Money' });
  expect(again.invoice_no).toBe(paid.invoice_no);
  // Au retrait, toujours la même facture.
  for (const status of ['traitement', 'pret', 'livre']) await api(page, 'PUT', `/api/orders/${c.id}/status`, { status });
  expect((await api(page, 'GET', `/api/orders/${c.id}`)).invoice_no).toBe(paid.invoice_no);

  // Interface : page Factures, la facture du jour est là et se réimprime.
  await nav(page, 'invoices');
  const row = page.locator('#invoices-body tr', { hasText: o.invoice_no });
  await expect(row).toContainText('Comptant Direct');
  await row.getByRole('button', { name: /Réimprimer/ }).click();
  await expect(sheet(page)).toContainText(o.invoice_no);
});

test('caisse : après « Valider la commande » payée, la facture se sort depuis le bon', async ({ page }) => {
  await loginAs(page, 'caissier');
  await nav(page, 'neworder');
  await page.locator('#catalog-grid button').first().click();
  await page.fill('#o-client', 'Bon Et Facture');
  await page.fill('#o-phone', '690 33 33 33');
  await page.click('#submit-order-btn');
  await expect(sheet(page)).toContainText('Bon Et Facture');
  const btn = modal(page).getByRole('button', { name: /Facture FAC-/ });
  await expect(btn).toBeVisible();
  await btn.click();
  await expect(sheet(page)).toContainText(/FAC-\d{5}/);
});

test('encaissement d\'une commande à crédit : la facture s\'ouvre aussitôt', async ({ page }) => {
  await loginAs(page, 'gerant');
  const c = await api(page, 'POST', '/api/orders', { client: 'Encaisse Ensuite', phone: '690 44 44 44', payment: 'Crédit', type: 'article', items: [{ id: item, qty: 1 }] });
  await page.evaluate((id) => showOrder(id), c.id);
  await page.getByRole('button', { name: /Encaisser/ }).click();
  await modal(page).getByRole('button', { name: 'Valider' }).click();
  await expect(sheet(page)).toContainText(/FAC-\d{5}/);
  await expect(sheet(page)).toContainText('Encaisse Ensuite');
});

test('créances : l\'encaissement rapide marche et facture la commande', async ({ page }) => {
  await loginAs(page, 'gerant');
  const c = await api(page, 'POST', '/api/orders', { client: 'Créance Rapide', phone: '690 55 55 55', payment: 'Crédit', type: 'article', items: [{ id: item, qty: 1 }] });
  await nav(page, 'creances');
  const row = page.locator('#creances-body tr', { hasText: 'Créance Rapide' });
  await row.getByRole('button', { name: /Encaisser/ }).click();
  await modal(page).getByRole('button', { name: /Valider le paiement/ }).click();
  await expect(sheet(page)).toContainText(/FAC-\d{5}/);
  const o = await api(page, 'GET', `/api/orders/${c.id}`);
  expect(o.balance).toBe(0);
  expect(o.invoice_no).toMatch(/^FAC-/);
});

test('créances : un nom de client piégé ne s\'exécute pas au clic sur Encaisser', async ({ page }) => {
  await loginAs(page, 'gerant');
  const evil = "Zq7Créance');window.__pwned=1;//\" onmouseover=\"window.__pwned=2";
  await api(page, 'POST', '/api/orders', { client: evil, phone: '690 66 66 66', payment: 'Crédit', type: 'article', items: [{ id: item, qty: 1 }] });
  await nav(page, 'creances');
  const row = page.locator('#creances-body tr', { hasText: "Zq7Créance" });
  await row.hover();
  await row.getByRole('button', { name: /Encaisser/ }).click();
  await expect(modal(page)).toContainText(evil);
  expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
  await page.evaluate(() => closeModal());
});

test('client enregistré puis commande saisie sans numéro : rattachée, suivie, relançable, sans exposer son numéro', async ({ page, browser }) => {
  await loginAs(page, 'gerant');
  // Le gérant crée la fiche et envoie le lien avant le dépôt.
  const cl = await api(page, 'POST', '/api/clients', { name: 'Mbarga Suivi', phone: '+237 6 77 12 34 56' });
  const link = (await api(page, 'GET', `/api/clients/${cl.id}/portal-link`)).url;
  // À la caisse, le nom seul (pas de numéro) ; payé comptant.
  const o = await api(page, 'POST', '/api/orders', { client: 'mbarga suivi', phone: '', payment: 'Espèces', type: 'article', items: [{ id: item, qty: 1 }] });
  expect(o.client_id).toBe(cl.id);
  // Le nom seul ne prouve pas l'identité : ni le numéro ni le lien personnel
  // du client ne sont recopiés sur la commande (donc pas sur le bon imprimé).
  expect(o.phone).toBe('');
  expect(o.portal_url).toBeNull();
  // Même client, numéro écrit autrement : même fiche, pas de doublon.
  const o2 = await api(page, 'POST', '/api/orders', { client: 'Mbarga Suivi', phone: '677123456', payment: 'Crédit', type: 'article', items: [{ id: item, qty: 1 }] });
  expect(o2.client_id).toBe(cl.id);

  // Le client ouvre son lien : il voit ses deux commandes et leur avancement.
  await clearPortalLockout();
  const ctx = await browser.newContext();
  const c = await ctx.newPage();
  await c.goto(new URL(link).pathname);
  await c.fill('#pt-phone', '677 12 34 56');
  await c.click('#pt-go');
  await expect(c.locator(`#o-${o.code}`)).toBeVisible();
  await expect(c.locator(`#o-${o2.code}`)).toBeVisible();
  await api(page, 'PUT', `/api/orders/${o.id}/status`, { status: 'traitement' });
  await c.click('#pt-refresh');
  await expect(c.locator(`#o-${o.code} .pt-pill`)).toHaveText('En traitement');

  // Numéro du client changé ensuite : ses anciennes commandes restent dans son espace.
  await api(page, 'PUT', `/api/clients/${cl.id}`, { name: 'Mbarga Suivi', phone: '699 00 11 22' });
  const ctx2 = await browser.newContext();
  const c2 = await ctx2.newPage();
  await c2.goto(new URL(link).pathname);
  await c2.fill('#pt-phone', '699001122');
  await c2.click('#pt-go');
  await expect(c2.locator(`#o-${o.code}`)).toBeVisible();
  await ctx.close(); await ctx2.close();

  // Prête : elle apparaît dans les relances avec un numéro et le lien personnel.
  await api(page, 'PUT', `/api/orders/${o.id}/status`, { status: 'pret' });
  const r = (await api(page, 'GET', '/api/reminders')).orders.find((x) => x.id === o.id);
  expect(portalKey(r.phone)).toBe('699001122'); // numéro actuel de la fiche
  expect(r.link).toBe(link);
});

test('liens de suivi à envoyer : tous les clients en cours, puis retirés une fois envoyés', async ({ page }) => {
  await loginAs(page, 'gerant');
  const o = await api(page, 'POST', '/api/orders', { client: 'Jamais Prévenu', phone: '655 43 21 09', payment: 'Espèces', type: 'article', items: [{ id: item, qty: 1 }] });
  await page.evaluate(() => { window.__opened = []; window.open = (u) => { window.__opened.push(u); return null; }; });
  await nav(page, 'pickup');
  const row = page.locator('#links-list tr', { hasText: 'Jamais Prévenu' });
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: /Envoyer le lien/ }).click();
  const url = await page.evaluate(() => window.__opened[0]);
  expect(url).toMatch(/^https:\/\/wa\.me\/237655432109\?text=/);
  expect(decodeURIComponent(url)).toContain(o.portal_url);
  await expect(row).toHaveCount(0);
  const left = (await api(page, 'GET', '/api/reminders/links')).clients.map((c) => c.name);
  expect(left).not.toContain('Jamais Prévenu');
});

test('détail d\'une commande : le WhatsApp envoie le lien personnel de l\'espace client', async ({ page }) => {
  await loginAs(page, 'gerant');
  const o = await api(page, 'POST', '/api/orders', { client: 'Détail Lien', phone: '655 00 00 01', payment: 'Espèces', type: 'article', items: [{ id: item, qty: 1 }] });
  await page.evaluate((id) => showOrder(id), o.id);
  const wa = page.locator('#order-detail-content a[href^="https://wa.me/"]');
  await expect(wa).toHaveAttribute('href', new RegExp(encodeURIComponent(o.portal_url).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  expect(decodeURIComponent(await wa.getAttribute('href'))).toContain('/app\nSur iPhone');
  // Un clic retire le client de la liste « liens à envoyer ».
  await page.evaluate(() => { window.open = () => null; });
  await wa.evaluate((a) => { a.removeAttribute('target'); a.addEventListener('click', (e) => e.preventDefault()); a.click(); });
  await expect.poll(async () => (await api(page, 'GET', '/api/reminders/links')).clients.some((c) => c.name === 'Détail Lien')).toBe(false);
});
