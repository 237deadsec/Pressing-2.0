'use strict';
// Corrections du 30/11/2026, après la première journée d'utilisation réelle :
//  1. les boutons grossissaient à chaque clic ;
//  2. bon et facture sur demi-A4 (papier de l'Epson), A4 complet si trop long ;
//  3. la caisse ne voyait pas le tableau de bord même après avoir reçu le droit.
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

const modal = (page) => page.locator('#generic-modal.open #generic-modal-body');
const diag = (page, tag) => page.evaluate((t) => console.log('[diag ' + t + ']', JSON.stringify({
  fit: (document.getElementById('pd-fit') || {}).innerText, hint: (document.getElementById('pd-hint') || {}).innerText,
  inv: S.invoice_format, layout: PRINT.layoutOf(S), last: PRINT.last && [PRINT.last.fmt, PRINT.last.orient],
  prev: [...document.querySelectorAll('.print-preview')].map((x) => [x.dataset.format, x.dataset.orientation, x.dataset.pages]),
})), tag).catch(() => {});
const preview = (page) => page.locator('#generic-modal.open .print-preview');

test('un bouton garde sa taille, même cliqué vingt fois', async ({ page }) => {
  await loginAs(page, 'gerant');
  await page.click('#nav button[data-page="neworder"]');
  const btn = page.locator('#submit-order-btn');
  const before = await btn.boundingBox();
  // Panier vide : le clic affiche une erreur sans quitter la page.
  for (let i = 0; i < 20; i++) await btn.click();
  const after = await btn.boundingBox();
  expect(Math.round(after.width)).toBe(Math.round(before.width));
  expect(Math.round(after.height)).toBe(Math.round(before.height));
  expect(await page.locator('.ripple').count()).toBe(0);
});

async function orderWithItems(page, client, n) {
  const ids = async () => (await api(page, 'GET', '/api/catalog')).filter((c) => c.active !== false).map((c) => c.id);
  let cat = await ids();
  for (let i = cat.length; i < n; i++) {
    await api(page, 'POST', '/api/catalog', { name: `Article test ${i}`, price: 500 + i * 100, category: 'Tests' });
  }
  cat = await ids();
  const o = await api(page, 'POST', '/api/orders', {
    client, phone: '699 11 22 33', payment: 'Espèces', type: 'article',
    items: cat.slice(0, n).map((id) => ({ id, qty: 1 })),
  });
  for (const status of ['traitement', 'pret', 'livre']) await api(page, 'PUT', `/api/orders/${o.id}/status`, { status });
  return o;
}

async function openInvoice(page, id) {
  await page.evaluate((x) => showOrder(x), id);
  await page.locator('#order-detail-content').getByRole('button', { name: /Facture/ }).click();
  await expect(preview(page)).toHaveAttribute('data-pages', /\d/);
}

test('facture sur demi-A4 ; trop d\'articles : A4 complet proposé d\'office', async ({ page }) => {
  await loginAs(page, 'gerant');
  await api(page, 'PUT', '/api/settings/print-layout', { invoice_format: 'A5', invoice_orientation: 'portrait' });
  await page.reload();
  try {
    // Peu d'articles : reste en demi-A4, une seule feuille, pas d'avertissement.
    const small = await orderWithItems(page, 'Client Petit', 3);
    await openInvoice(page, small.id);
    await diag(page, 'avant');
    await expect(preview(page)).toHaveAttribute('data-format', 'A5');
    await expect(preview(page)).toHaveAttribute('data-pages', '1');
    await expect(page.locator('#pd-fit')).toBeHidden();
    // Feuille couchée 210 × 148 : mise en page en deux colonnes, libellé fidèle.
    await expect(preview(page).locator('iframe').contentFrame().locator('.cols')).toHaveCount(1);
    await expect(page.locator('#pd-orient option:checked')).toHaveText('Couchée 210 × 148 mm');
    // Réglage « paysage » : feuille debout 148 × 210, blocs empilés, une seule feuille.
    await page.selectOption('#pd-orient', 'landscape');
    await expect(preview(page)).toHaveAttribute('data-orientation', 'landscape');
    await expect(preview(page)).toHaveAttribute('data-pages', '1');
    await expect(page.locator('#pd-fit')).toBeHidden();
    await page.click('#generic-modal.open button:has-text("Fermer")');

    // Beaucoup d'articles : passe en A4 complet, et le dit.
    const big = await orderWithItems(page, 'Client Gros', 16);
    await openInvoice(page, big.id);
    await expect(preview(page)).toHaveAttribute('data-format', 'A4');
    await expect(page.locator('#pd-fmt')).toHaveValue('A4');
    await expect(page.locator('#pd-fit')).toContainText('A4 complet');
    await expect(preview(page)).toHaveAttribute('data-pages', '1');

    // L'utilisateur peut revenir au demi-A4 : on lui dit combien de feuilles.
    await page.selectOption('#pd-fmt', 'A5');
    await expect(preview(page)).toHaveAttribute('data-format', 'A5');
    await expect(page.locator('#pd-fit')).toContainText(/\d feuilles A5/);
    await modal(page).getByRole('button', { name: /Imprimer/ }).click();
    const css = await page.evaluate(() => [...document.getElementById('print-frame').contentDocument.querySelectorAll('style')].map((s) => s.textContent).join(''));
    expect(css).toContain('size:210mm 148mm');
  } finally {
    await api(page, 'PUT', '/api/settings/print-layout', { invoice_format: 'A4', invoice_orientation: 'portrait' });
  }
});

test('caisse : tableau de bord accordé par le gérant, visible sans se reconnecter', async ({ browser }) => {
  const gCtx = await browser.newContext(), cCtx = await browser.newContext();
  const g = await gCtx.newPage(), c = await cCtx.newPage();
  const cErrors = [];
  c.on('pageerror', (e) => cErrors.push(e.message));
  try {
    // Par défaut, la caisse n'a pas le tableau de bord : elle arrive sur la saisie, sans erreur.
    await loginAs(c, 'caissier');
    await expect(c.locator('#p-neworder')).toBeVisible();
    expect(await c.$$eval('#nav button', (bs) => bs.map((b) => b.dataset.page))).not.toContain('dashboard');
    await expect(c.locator('.toast', { hasText: 'Accès refusé' })).toHaveCount(0);

    // Le gérant coche la case : elle est enregistrée sans autre clic.
    await loginAs(g, 'gerant');
    await g.click('#nav button[data-page="users"]');
    const box = g.locator('#perms-table-wrap input[data-role="caissier"][data-perm="stats.view"]');
    await expect(g.locator('#perms-table-wrap')).toContainText('Voir le tableau de bord');
    const saved = g.waitForResponse((r) => r.url().endsWith('/api/permissions') && r.request().method() === 'PUT');
    await box.check();
    expect((await saved).ok()).toBeTruthy();

    // La caisse le reçoit au retour sur l'onglet (ici, appel direct du rafraîchissement).
    await c.evaluate(() => refreshMyPerms());
    await expect(c.locator('#nav button[data-page="dashboard"]')).toBeVisible();
    await c.click('#nav button[data-page="dashboard"]');
    await expect(c.locator('#kv-ca')).not.toBeEmpty();
    await expect(c.locator('.toast', { hasText: 'Accès refusé' })).toHaveCount(0);

    // Après rechargement aussi, et l'accueil devient le tableau de bord.
    await c.reload();
    await expect(c.locator('#p-dashboard')).toBeVisible();

    // Le gérant retire le droit : la caisse quitte la page qu'elle ne peut plus voir.
    const saved2 = g.waitForResponse((r) => r.url().endsWith('/api/permissions') && r.request().method() === 'PUT');
    await box.uncheck();
    expect((await saved2).ok()).toBeTruthy();
    await c.evaluate(() => refreshMyPerms());
    await expect(c.locator('#nav button[data-page="dashboard"]')).toHaveCount(0);
    await expect(c.locator('#p-neworder')).toBeVisible();
    expect(cErrors).toEqual([]);
  } finally {
    await gCtx.close(); await cCtx.close();
  }
});
