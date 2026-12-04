'use strict';
// Impression des bons, factures et récapitulatifs : A4, A5 (Epson LQ-590,
// laser) et ticket 80 mm (thermique). Sens du papier, modèles Sobre/Couleur,
// réimpression depuis l'historique, page « Impression ».
const { test, expect } = require('@playwright/test');
const { loginAs, api } = require('./helpers');

test.describe.configure({ mode: 'serial' });

let errors;
test.beforeEach(async ({ page, context }) => {
  errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.text().startsWith('[diag')) console.log(m.text()); });
  await context.addInitScript(() => { window.print = () => {}; });
});
test.afterEach(() => {
  expect(errors, 'erreurs JavaScript dans la page').toEqual([]);
});

const nav = (page, id) => page.click(`#nav button[data-page="${id}"]`);
const modal = (page) => page.locator('#generic-modal.open #generic-modal-body');
const diag = (page, tag) => page.evaluate((t) => console.log('[diag ' + t + ']', JSON.stringify({
  fit: (document.getElementById('pd-fit') || {}).innerText, hint: (document.getElementById('pd-hint') || {}).innerText,
  inv: S.invoice_format, layout: PRINT.layoutOf(S), last: PRINT.last && [PRINT.last.fmt, PRINT.last.orient],
  prev: [...document.querySelectorAll('.print-preview')].map((x) => [x.dataset.format, x.dataset.orientation, x.dataset.pages]),
})), tag).catch(() => {});
const preview = (page, scope = '#generic-modal.open') => page.locator(`${scope} .print-preview`);
const sheet = (page, scope = '#generic-modal.open') => page.frameLocator(`${scope} .print-preview-frame`).locator('body');
// Document réellement envoyé à l'imprimante (iframe #print-frame).
const printed = (page) => page.evaluate(() => {
  const f = document.getElementById('print-frame');
  const d = f && f.contentDocument;
  return d ? { css: [...d.querySelectorAll('style')].map((x) => x.textContent).join('\n'), text: d.body.innerText, fmt: PRINT.last.fmt, orient: PRINT.last.orient } : null;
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

test('bon de dépôt : demi-A4 debout 105 × 148 par défaut, puis A5 à la demande', async ({ page }) => {
  await loginAs(page, 'gerant');
  const o = await newOrder(page, 'Cliente Bon');
  await page.evaluate((id) => printOrder(id, 'depot'), o.id);
  await expect(preview(page)).toHaveAttribute('data-format', 'A6');
  await expect(preview(page)).toHaveAttribute('data-orientation', 'portrait');
  await expect(sheet(page)).toContainText(o.code);
  await expect(sheet(page)).toContainText('BON DE DÉPÔT');
  await expect(sheet(page)).toContainText('Reste à payer');
  await expect(page.locator('#pd-fmt option')).toHaveText(['Demi-A4 debout 105 × 148', 'A5 couché 210 × 148', 'A4 complet', 'Ticket 80 mm']);
  await expect(page.locator('#pd-fit')).toBeHidden();   // une commande courante tient sur une feuille

  await modal(page).getByRole('button', { name: /Imprimer/ }).click();
  await diag(page, 'apres-impression');
  let p = await printed(page);
  // Papier de l'Epson (Obam, 04/12/2026) : A4 coupé, 105 mm de large × 148 mm de haut.
  expect(p.css).toContain('size:105mm 148mm');
  expect(p.text).toContain(o.code);

  await page.selectOption('#pd-fmt', 'A5');
  await expect(preview(page)).toHaveAttribute('data-format', 'A5');
  await modal(page).getByRole('button', { name: /Imprimer/ }).click();
  p = await printed(page);
  expect(p.css).toContain('size:210mm 148mm');
  await page.selectOption('#pd-orient', 'landscape');
  await expect(preview(page)).toHaveAttribute('data-orientation', 'landscape');
  await modal(page).getByRole('button', { name: /Imprimer/ }).click();
  p = await printed(page);
  expect(p.css).toContain('size:148mm 210mm');
  expect([p.fmt, p.orient]).toEqual(['A5', 'landscape']);
});

test('ticket 80 mm : largeur fixe, hauteur selon le contenu, toujours vertical', async ({ page }) => {
  await loginAs(page, 'gerant');
  const o = await newOrder(page, 'Client Ticket', 3);
  await page.evaluate((id) => printOrder(id, 'depot'), o.id);
  await page.selectOption('#pd-fmt', 'T80');
  await expect(preview(page)).toHaveAttribute('data-format', 'T80');
  await expect(page.locator('#pd-orient')).toBeDisabled();
  await expect(sheet(page)).toContainText(o.code);
  await modal(page).getByRole('button', { name: /Imprimer/ }).click();
  const p = await printed(page);
  const m = p.css.match(/size:80mm (\d+)mm/);
  expect(m, 'taille de page du ticket').not.toBeNull();
  expect(+m[1]).toBeGreaterThan(60);
  expect(p.text).toContain(o.code);
});

test('le contenu tient dans la largeur du papier (noms longs)', async ({ page }) => {
  await loginAs(page, 'gerant');
  const o = await newOrder(page, 'Cliente au nom vraiment très long pour vérifier le retour à la ligne', 4);
  for (const [kind, fmt, orient] of [['bon', 'A5', 'portrait'], ['bon', 'A5', 'landscape'], ['bon', 'T80', 'portrait'],
    ['facture', 'A5', 'portrait'], ['facture', 'T80', 'portrait'], ['facture', 'A4', 'portrait']]) {
    const overflow = await page.evaluate(async ([id, kind, fmt, orient]) => {
      const order = await (await fetch('/api/orders/' + id)).json();
      const f = PRINT.print(PRINT[kind](order, S, { fmt, orient, origin: location.origin }));
      const b = f.contentDocument.body;
      return b.scrollWidth - b.clientWidth;
    }, [o.id, kind, fmt, orient]);
    expect(overflow, `${kind} ${fmt} ${orient}`).toBeLessThanOrEqual(0);
  }
});

test('facture : 105 × 148 par défaut, A4 portrait sans paysage, montant en lettres', async ({ page }) => {
  await loginAs(page, 'gerant');
  await api(page, 'PUT', '/api/settings/print-layout', { invoice_format: 'A6', invoice_orientation: 'portrait' });
  const o = await newOrder(page, 'Client Facture');
  await deliver(page, o.id);
  await page.evaluate((id) => showOrder(id), o.id);
  await page.locator('#order-detail-content').getByRole('button', { name: /Facture/ }).click();
  await expect(page.locator('#pd-fmt option').first()).toHaveText('Demi-A4 debout 105 × 148');
  await expect(sheet(page)).toContainText('FAC-');
  await page.selectOption('#pd-fmt', 'A4');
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
  await expect(sheet(page)).toContainText('RÉCAPITULATIF');
  await expect(sheet(page)).toContainText(a.code);
  await expect(sheet(page)).toContainText(b.code);
  await page.click('#generic-modal button:has-text("Tout l\'historique")');
  await expect(sheet(page)).toContainText('Toutes les commandes');
});

test('mise en page : validation serveur (formats, LQ-590, ticket)', async ({ page }) => {
  await loginAs(page, 'gerant');
  let r = await page.request.put('/api/settings/print-layout', { data: { bon_format: 'A3' } });
  expect(r.status()).toBe(400);
  r = await page.request.put('/api/settings/print-layout', { data: { invoice_format: 'A4', invoice_orientation: 'landscape' } });
  expect(r.status()).toBe(400);
  expect((await r.json()).error).toContain('257 mm');
  r = await page.request.put('/api/settings/print-layout', { data: { invoice_format: 'T80', invoice_orientation: 'landscape' } });
  expect(r.status()).toBe(400);
  r = await page.request.put('/api/settings/print-layout', { data: { shop_email: 'pas-un-email' } });
  expect(r.status()).toBe(400);
  r = await page.request.put('/api/settings/print-layout', { data: { shop_name: '   ' } });
  expect(r.status()).toBe(400);
  const s = await api(page, 'PUT', '/api/settings/print-layout', {
    bon_format: 'T80', bon_orientation: 'landscape', margin_side_mm: 1, font_size_pt: 99, title_bon: '  BON  ', show_logo: 'oui',
    style: 'neon', accent_color: 'red', invoice_format: 'A4',
  });
  expect(s.print_layout).toMatchObject({
    bon_format: 'T80', bon_orientation: 'portrait', margin_side_mm: 5, font_size_pt: 14, title_bon: 'BON', show_logo: true,
    style: 'sobre', accent_color: '#2f5df4',
  });
  // Les paramètres généraux ne touchent plus à l'en-tête ni au pied de facture.
  await api(page, 'PUT', '/api/settings/print-layout', { invoice_footer: 'Pied conservé' });
  const g = await api(page, 'GET', '/api/bootstrap');
  await api(page, 'PUT', '/api/settings', {
    shop_name: g.settings.shop_name, shop_address: g.settings.shop_address, shop_phone: g.settings.shop_phone,
    shop_niu: g.settings.shop_niu, kilo_price: g.settings.kilo_price, default_delay: g.settings.default_delay,
    max_discount_percent: g.settings.max_discount_percent,
  });
  expect((await api(page, 'GET', '/api/bootstrap')).settings.invoice_footer).toBe('Pied conservé');
  // Un caissier ne modifie pas la mise en page.
  const cais = await page.context().browser().newContext({ baseURL: page.url() });
  const p2 = await cais.newPage();
  await loginAs(p2, 'caissier');
  expect((await p2.request.put('/api/settings/print-layout', { data: {} })).status()).toBe(403);
  await cais.close();
  // Retour aux valeurs par défaut pour les autres tests.
  await api(page, 'PUT', '/api/settings/print-layout', {
    bon_format: 'A6', invoice_format: 'A6', margin_side_mm: 8, font_size_pt: 10, title_bon: 'BON DE DÉPÔT', invoice_footer: 'Merci de votre confiance !',
  });
});

test('page Impression : identité, modèle Couleur et aperçu en direct', async ({ page }) => {
  await loginAs(page, 'gerant');
  await nav(page, 'print');
  const scope = '#print-layout-card';
  await expect(preview(page, scope)).toHaveAttribute('data-format', /^(A4|A6)$/); // aperçu facture
  await page.fill('#pi-phone', '696 52 86 10 / 672 38 08 03');
  await page.fill('#pi-rccm', 'RC/KRI/2026/B/123');
  await expect(sheet(page, scope)).toContainText('672 38 08 03');
  await expect(sheet(page, scope)).toContainText('RC/KRI/2026/B/123');
  await page.uncheck('#pl-show_rccm');
  await expect(sheet(page, scope)).not.toContainText('RC/KRI/2026/B/123');
  await page.check('#pl-show_rccm');

  // Modèle Couleur : la couleur d'accent devient réglable et passe dans le document.
  await expect(page.locator('#pl-accent_color')).toBeDisabled();
  await page.check('input[name="pl-style"][value="couleur"]');
  await expect(page.locator('#pl-accent_color')).toBeEnabled();
  await page.locator('#pl-accent_color').evaluate((el) => { el.value = '#118844'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await expect.poll(() => page.frameLocator(`${scope} .print-preview-frame`).locator('style').first().textContent()).toContain('#118844');

  await page.selectOption('#pl-preview-kind', 'bon');
  await page.fill('#pl-title_bon', 'TICKET DE DÉPÔT');
  await expect(sheet(page, scope)).toContainText('TICKET DE DÉPÔT');
  await expect(preview(page, scope)).toHaveAttribute('data-format', 'A6');
  await page.selectOption('#pl-bon_format', 'T80');
  await expect(preview(page, scope)).toHaveAttribute('data-format', 'T80');
  await expect(page.locator('#pl-bon_orientation')).toBeDisabled();
  await page.selectOption('#pl-preview-kind', 'test-T80');
  await expect(sheet(page, scope)).toContainText('PAGE DE TEST');

  await page.click('#print-layout-card button:has-text("Enregistrer")');
  await expect(page.locator('.toast-ok')).toContainText('Impression enregistrée');
  const s = (await api(page, 'GET', '/api/bootstrap')).settings;
  expect(s.shop_phone).toBe('696 52 86 10 / 672 38 08 03');
  expect(s.shop_rccm).toBe('RC/KRI/2026/B/123');
  expect(s.print_layout).toMatchObject({ title_bon: 'TICKET DE DÉPÔT', bon_format: 'T80', style: 'couleur', accent_color: '#118844' });
  await api(page, 'PUT', '/api/settings/print-layout', { title_bon: 'BON DE DÉPÔT', bon_format: 'A6', style: 'sobre', shop_rccm: '' });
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

test('bon : le bouton WhatsApp envoie le lien personnel de l\'espace client', async ({ page }) => {
  await loginAs(page, 'gerant');
  const o = await newOrder(page, 'Cliente Portail Bon');
  expect(o.portal_url).toMatch(/\/client\//);
  await page.evaluate((order) => showReceipt(order, 'depot'), o);
  const href = await modal(page).locator('a[href^="https://wa.me/"]').getAttribute('href');
  expect(decodeURIComponent(href)).toContain(o.portal_url);
});

test('facture 105 × 148 : trop d\'articles, l\'aperçu passe seul en A4 complet', async ({ page }) => {
  await loginAs(page, 'gerant');
  await api(page, 'PUT', '/api/settings/print-layout', { invoice_format: 'A6', invoice_orientation: 'portrait' });
  const big = await newOrder(page, 'Cliente Grande', 14);
  await deliver(page, big.id);
  await page.evaluate((id) => printOrder(id, 'facture'), big.id);
  await expect(preview(page)).toHaveAttribute('data-format', 'A4');
  await expect(page.locator('#pd-fit')).toContainText('A4 complet');
});
