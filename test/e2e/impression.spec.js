'use strict';
// Impression des bons, factures et récapitulatifs (Epson LQ-590) : formats,
// sens du papier, réimpression depuis l'historique, mise en page.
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

const nav = (page, id) => page.click(`#nav button[data-page="${id}"]`);
const modal = (page) => page.locator('#generic-modal.open #generic-modal-body');
const preview = (page, scope = '#generic-modal.open') => page.locator(`${scope} .print-preview`);
const sheet = (page, scope = '#generic-modal.open') => page.frameLocator(`${scope} .print-preview-frame`).locator('body');
// Document réellement envoyé à l'imprimante (iframe #print-frame).
const printed = (page) => page.evaluate(() => {
  const f = document.getElementById('print-frame');
  const d = f && f.contentDocument;
  return d ? { css: d.querySelector('style').textContent, text: d.body.innerText, fmt: PRINT.last.fmt, orient: PRINT.last.orient } : null;
});

async function newOrder(page, client, items = 2) {
  const cat = await page.evaluate(() => CAT.map((c) => c.id));
  return api(page, 'POST', '/api/orders', {
    client, phone: '699 11 22 33', payment: 'Crédit', acompte: 500, type: 'article',
    items: cat.slice(0, items).map((id) => ({ id, qty: 2 })),
  });
}
async function deliver(page, id) {
  for (const status of ['traitement', 'pret', 'livre']) await api(page, 'PUT', `/api/orders/${id}/status`, { status });
}

test('bon de dépôt : A6 portrait par défaut, puis A5 paysage à la demande', async ({ page }) => {
  await loginAs(page, 'gerant');
  const o = await newOrder(page, 'Cliente Bon');
  await page.evaluate((id) => printOrder(id, 'depot'), o.id);
  await expect(preview(page)).toHaveAttribute('data-format', 'A6');
  await expect(preview(page)).toHaveAttribute('data-orientation', 'portrait');
  await expect(sheet(page)).toContainText(o.code);
  await expect(sheet(page)).toContainText('BON DE DÉPÔT');
  await expect(sheet(page)).toContainText('Reste à payer');

  await modal(page).getByRole('button', { name: /Imprimer/ }).click();
  let p = await printed(page);
  expect(p.css).toContain('size:105mm 148mm');
  expect(p.text).toContain(o.code);

  await page.selectOption('#pd-fmt', 'A5');
  await page.selectOption('#pd-orient', 'landscape');
  await expect(preview(page)).toHaveAttribute('data-orientation', 'landscape');
  await modal(page).getByRole('button', { name: /Imprimer/ }).click();
  p = await printed(page);
  expect(p.css).toContain('size:210mm 148mm');
  expect([p.fmt, p.orient]).toEqual(['A5', 'landscape']);
});

test('le contenu tient dans la largeur du papier (A6, noms longs)', async ({ page }) => {
  await loginAs(page, 'gerant');
  const o = await newOrder(page, 'Cliente au nom vraiment très long pour vérifier le retour à la ligne', 4);
  for (const [fmt, orient] of [['A6', 'portrait'], ['A6', 'landscape'], ['A5', 'portrait']]) {
    const overflow = await page.evaluate(async ([id, fmt, orient]) => {
      const order = await (await fetch('/api/orders/' + id)).json();
      const f = PRINT.print(PRINT.bon(order, S, { fmt, orient, origin: location.origin }));
      const b = f.contentDocument.body;
      return b.scrollWidth - b.clientWidth;
    }, [o.id, fmt, orient]);
    expect(overflow, `${fmt} ${orient}`).toBeLessThanOrEqual(0);
  }
});

test('facture : A4 portrait, sans paysage, montant en lettres', async ({ page }) => {
  await loginAs(page, 'gerant');
  const o = await newOrder(page, 'Client Facture');
  await deliver(page, o.id);
  await page.evaluate((id) => showOrder(id), o.id);
  await page.locator('#order-detail-content').getByRole('button', { name: /Facture/ }).click();
  await expect(preview(page)).toHaveAttribute('data-format', 'A4');
  await expect(page.locator('#pd-orient')).toBeDisabled();
  await expect(sheet(page)).toContainText('FAC-');
  await expect(sheet(page)).toContainText('Arrêtée la présente facture à la somme de');
  await expect(sheet(page)).toContainText('francs CFA');
  await expect(sheet(page)).not.toContainText('DUPLICATA');
  await modal(page).getByRole('button', { name: /Imprimer/ }).click();
  expect((await printed(page)).css).toContain('size:210mm 297mm');

  // Demi-facture A5 : le paysage redevient possible.
  await page.selectOption('#pd-fmt', 'A5');
  await expect(page.locator('#pd-orient')).toBeEnabled();
});

test('historique des factures : recherche et réimpression en duplicata', async ({ page }) => {
  await loginAs(page, 'gerant');
  const o = await newOrder(page, 'Client Historique');
  await deliver(page, o.id);
  const inv = (await api(page, 'GET', `/api/orders/${o.id}`)).invoice_no;
  await nav(page, 'invoices');
  await page.fill('#inv-q', inv);
  await page.click('#p-invoices button:has-text("Rechercher")');
  const row = page.locator('#invoices-body tr', { hasText: inv });
  await expect(row).toHaveCount(1);
  await expect(page.locator('#invoices-body tr')).toHaveCount(1);
  await row.getByRole('button', { name: /Réimprimer/ }).click();
  await expect(sheet(page)).toContainText('DUPLICATA');
  await expect(sheet(page)).toContainText(inv);
  await expect(page.locator('#pd-dup')).toBeChecked();
});

test('récapitulatif client : totaux de la période, imprimé en A4', async ({ page }) => {
  await loginAs(page, 'gerant');
  const a = await newOrder(page, 'Client Récap', 1);
  const b = await newOrder(page, 'Client Récap', 2);
  await deliver(page, a.id);
  const st = await api(page, 'GET', `/api/clients/${a.client_id}/statement`);
  expect(st.orders.map((o) => o.code)).toEqual([a.code, b.code]);
  expect(st.totals.total).toBe(a.total + b.total);
  expect(st.totals.balance).toBe(a.total + b.total - 1000);

  await nav(page, 'clients');
  await page.evaluate((id) => showClientDetail(id), a.client_id);
  await page.locator('#client-detail-content button', { hasText: /Récapitulatif/ }).click();
  await expect(preview(page)).toHaveAttribute('data-format', 'A4');
  await expect(sheet(page)).toContainText('RÉCAPITULATIF CLIENT');
  await expect(sheet(page)).toContainText(a.code);
  await expect(sheet(page)).toContainText(b.code);
  await page.click('#generic-modal button:has-text("Tout l\'historique")');
  await expect(sheet(page)).toContainText('Toutes les commandes');
});

test('mise en page : validation serveur des limites de la LQ-590', async ({ page }) => {
  await loginAs(page, 'gerant');
  let r = await page.request.put('/api/settings/print-layout', { data: { bon_format: 'A4' } });
  expect(r.status()).toBe(400);
  r = await page.request.put('/api/settings/print-layout', { data: { invoice_format: 'A4', invoice_orientation: 'landscape' } });
  expect(r.status()).toBe(400);
  expect((await r.json()).error).toContain('257 mm');
  const s = await api(page, 'PUT', '/api/settings/print-layout', {
    bon_format: 'A5', margin_side_mm: 1, font_size_pt: 99, title_bon: '  BON  ', show_logo: 'oui', invoice_format: 'A4',
  });
  expect(s.print_layout).toMatchObject({ bon_format: 'A5', margin_side_mm: 5, font_size_pt: 14, title_bon: 'BON', show_logo: true });
  // Un caissier ne modifie pas la mise en page.
  const cais = await page.context().browser().newContext({ baseURL: page.url() });
  const p2 = await cais.newPage();
  await loginAs(p2, 'caissier');
  expect((await p2.request.put('/api/settings/print-layout', { data: {} })).status()).toBe(403);
  await cais.close();
  // Retour aux valeurs par défaut pour les autres tests.
  await api(page, 'PUT', '/api/settings/print-layout', { bon_format: 'A6', margin_side_mm: 6, font_size_pt: 10, title_bon: 'BON DE DÉPÔT' });
});

test('paramètres : aperçu en direct et enregistrement de la mise en page', async ({ page }) => {
  await loginAs(page, 'gerant');
  await nav(page, 'settings');
  const scope = '#print-layout-card';
  await expect(preview(page, scope)).toHaveAttribute('data-format', 'A6');
  await page.fill('#pl-title_bon', 'TICKET DE DÉPÔT');
  await expect(sheet(page, scope)).toContainText('TICKET DE DÉPÔT');
  await page.selectOption('#pl-bon_format', 'A5');
  await expect(preview(page, scope)).toHaveAttribute('data-format', 'A5');
  await page.selectOption('#pl-preview-kind', 'facture');
  await expect(sheet(page, scope)).toContainText('FACTURE');
  await expect(page.locator('#pl-invoice_orientation')).toBeDisabled(); // facture A4
  await page.selectOption('#pl-preview-kind', 'test-A4');
  await expect(sheet(page, scope)).toContainText('PAGE DE TEST');
  await page.click('#print-layout-card button:has-text("Enregistrer la mise en page")');
  await expect(page.locator('.toast-ok')).toContainText('Mise en page enregistrée');
  const s = await api(page, 'GET', '/api/bootstrap');
  expect(s.settings.print_layout).toMatchObject({ title_bon: 'TICKET DE DÉPÔT', bon_format: 'A5' });
  await api(page, 'PUT', '/api/settings/print-layout', { title_bon: 'BON DE DÉPÔT', bon_format: 'A6' });
});

test('les données saisies restent du texte sur le papier', async ({ page }) => {
  await loginAs(page, 'gerant');
  const evil = '<img src=x onerror="window.__pwned=1">Évelyne';
  const o = await newOrder(page, evil);
  await page.evaluate((id) => printOrder(id, 'depot'), o.id);
  await expect(sheet(page)).toContainText('<img src=x onerror="window.__pwned=1">Évelyne');
  await modal(page).getByRole('button', { name: /Imprimer/ }).click();
  const p = await printed(page);
  expect(p.text).toContain('<img src=x');
  expect(await page.evaluate(() => {
    const d = document.getElementById('print-frame').contentDocument;
    return d.querySelectorAll('img[src="x"]').length + (window.__pwned || 0) + (d.defaultView.__pwned || 0);
  })).toBe(0);
});

test('print.js est servi à l\'URL de la version, comme app.js', async ({ request }) => {
  const html = await (await request.get('/')).text();
  const { version } = await (await request.get('/api/version')).json();
  expect(html).toContain(`<script src="/print.js?v=${version}"></script>`);
  const js = await request.get(`/print.js?v=${version}`);
  expect(js.headers()['cache-control']).toContain('immutable');
  expect(await js.text()).toContain('window');
});
