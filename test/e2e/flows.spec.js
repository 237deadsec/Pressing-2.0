'use strict';
// Parcours complets dans l'interface, comme à la caisse.
const { test, expect } = require('@playwright/test');
const { loginAs, api, visiblePages, INITIAL, NEW_PWD } = require('./helpers');

test.describe.configure({ mode: 'serial' });

let errors;
test.beforeEach(async ({ page, context }) => {
  errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => d.accept(d.type() === 'prompt' ? '1' : undefined));
  await context.addInitScript(() => { window.print = () => {}; });
});
test.afterEach(() => {
  expect(errors, 'erreurs JavaScript dans la page').toEqual([]);
});

const nav = (page, id) => page.click(`#nav button[data-page="${id}"]`);
const modal = (page) => page.locator('#generic-modal.open #generic-modal-body');
// Bon / facture : aperçu à l'échelle du papier, dans une iframe (public/print.js).
const sheet = (page) => page.frameLocator('#generic-modal.open .print-preview-frame').locator('body');

test('connexion par le formulaire avec changement du mot de passe initial', async ({ page }) => {
  await page.goto('/');
  await page.fill('#l-user', 'superviseur');
  await page.fill('#l-pwd', INITIAL.superviseur);
  await page.click('#l-btn');
  await expect(page.locator('#chpwd-modal')).toHaveClass(/open/);
  await page.fill('#ch-cur', INITIAL.superviseur);
  await page.fill('#ch-new', NEW_PWD('superviseur'));
  await page.fill('#ch-conf', NEW_PWD('superviseur'));
  await page.locator('#chpwd-modal button', { hasText: /Changer|Valider|Enregistrer/ }).first().click();
  await expect(page.locator('#app')).toBeVisible();
  expect(await visiblePages(page)).toEqual(['p-dashboard']);
  await page.click('text=Déconnexion');
  await expect(page.locator('#login')).toBeVisible();
  await page.fill('#l-user', 'superviseur');
  await page.fill('#l-pwd', 'mauvais');
  await page.click('#l-btn');
  await expect(page.locator('#login-error')).toBeVisible();
});

test('commande par article : création, statuts jusqu\'à la livraison, facture', async ({ page }) => {
  await loginAs(page, 'gerant');
  await nav(page, 'neworder');
  await page.locator('#catalog-grid button').first().click();
  await page.locator('#catalog-grid button').nth(1).click();
  await expect(page.locator('#cart-body tr')).toHaveCount(2);
  await page.fill('#o-client', 'Awa Mballa');
  await page.fill('#o-phone', '+237 690 11 22 33');
  await page.selectOption('#o-payment', 'Espèces');
  await page.click('#submit-order-btn');
  await expect(sheet(page)).toContainText('Awa Mballa');
  await expect(modal(page).locator('a[href^="https://wa.me/237690112233?"]')).toHaveCount(1);
  // Le message au client contient aussi le lien de téléchargement de l'app Android.
  const bonWa = await modal(page).locator('a[href^="https://wa.me/237690112233?"]').getAttribute('href');
  expect(decodeURIComponent(bonWa)).toContain(new URL(page.url()).origin + '/app');
  await page.evaluate(() => closeModal());
  await expect(page.locator('#cart-section')).toBeHidden();

  await nav(page, 'orders');
  await page.locator('#orders-body tr', { hasText: 'Awa Mballa' }).first().click();
  await expect.poll(() => visiblePages(page)).toEqual(['p-order-detail']);
  for (const [btn, label] of [['▶ Traitement', 'En traitement'], ['✅ Prêt', 'Prêt'], ['📦 Livrer', 'Livré']]) {
    await page.getByRole('button', { name: btn }).click();
    await expect(page.locator('#order-detail-content .badge').first()).toContainText(label);
  }
  await page.locator('#order-detail-content').getByRole('button', { name: /Facture/ }).click();
  await expect(modal(page)).toContainText('Facture');
  await expect(sheet(page)).toContainText('FAC-');
  await page.evaluate(() => closeModal());
});

test('lavage express : le bouton applique les prix express du catalogue', async ({ page }) => {
  await loginAs(page, 'gerant');
  await nav(page, 'neworder');
  const cat = await page.evaluate(() => CAT.find((c) => c.price_express > 0 && c.price_express !== c.price));
  expect(cat, 'un article du catalogue a un prix express').toBeTruthy();
  const tile = page.locator(`#catalog-grid .cat-tile[data-id="${cat.id}"]`);
  await tile.click();
  await expect(page.locator('#order-total')).toHaveText(await page.evaluate((v) => fmt(v), cat.price));
  await page.click('#express-toggle');
  await expect(page.locator('#o-express')).toBeChecked();
  await expect(page.locator('#order-total')).toHaveText(await page.evaluate((v) => fmt(v), cat.price_express));
  await expect(tile).toContainText('Express');
  await page.fill('#o-client', 'Client Express');
  await page.click('#submit-order-btn');
  await expect(sheet(page)).toContainText('Client Express');
  await page.evaluate(() => closeModal());
  // Après validation, on revient aux prix normaux pour la commande suivante
  await expect(page.locator('#o-express')).not.toBeChecked();
  const list = await api(page, 'GET', '/api/orders?q=Client%20Express');
  const o = (list.orders || list.rows || list)[0];
  expect(o.total).toBe(cat.price_express);
});

test('commande à crédit avec acompte, puis encaissement du solde', async ({ page }) => {
  await loginAs(page, 'gerant');
  await nav(page, 'neworder');
  await page.locator('#catalog-grid button').first().click();
  await page.fill('#o-client', 'Client Crédit');
  await page.fill('#o-phone', '691000000');
  await page.selectOption('#o-payment', 'Crédit');
  await expect(page.locator('#acompte-section')).toBeVisible();
  await page.fill('#o-acompte', '100');
  await page.click('#submit-order-btn');
  await expect(sheet(page)).toContainText('Client Crédit');
  await page.evaluate(() => closeModal());

  await nav(page, 'creances');
  await expect(page.locator('#creances-body')).toContainText('Client Crédit');
  await nav(page, 'orders');
  await page.locator('#orders-body tr', { hasText: 'Client Crédit' }).first().click();
  await page.getByRole('button', { name: /Encaisser/ }).click();
  await modal(page).getByRole('button', { name: /Encaisser|Valider|Confirmer/ }).last().click();
  await expect(page.locator('#order-detail-content')).toContainText('Soldé');
});

test('commande au kilo et modification d\'une commande déposée', async ({ page }) => {
  await loginAs(page, 'gerant');
  await nav(page, 'neworder');
  await page.evaluate(() => setOrderType('kilo'));
  await page.fill('#o-weight', '2.5');
  await page.fill('#o-kitems', '3 chemises, 1 drap');
  await page.fill('#o-client', 'Client Kilo');
  await page.click('#submit-order-btn');
  await expect(sheet(page)).toContainText('3 chemises');
  await page.evaluate(() => closeModal());

  // Ouverture d'une fenêtre juste après en avoir fermé une : elle doit rester ouverte.
  const cat = await page.evaluate(() => CAT[0].id);
  const o = await api(page, 'POST', '/api/orders', { client: 'Client Édition', payment: 'Espèces', type: 'article', items: [{ id: cat, qty: 1 }] });
  await page.evaluate((id) => showOrder(id), o.id);
  await page.getByRole('button', { name: /Éditer/ }).click();
  await expect(modal(page)).toContainText('Modifier la commande');
  await modal(page).locator('summary', { hasText: 'Ajouter un article' }).click();
  await modal(page).locator('details button').nth(1).click();
  await expect(page.locator('#edit-cart-list tbody tr')).toHaveCount(2);
  await modal(page).getByRole('button', { name: /Enregistrer/ }).click();
  await expect(page.locator('#generic-modal')).not.toHaveClass(/open/);
  const after = await api(page, 'GET', `/api/orders/${o.id}`);
  expect(after.items.length).toBe(2);
});

test('clients : création et modification', async ({ page }) => {
  await loginAs(page, 'gerant');
  await nav(page, 'clients');
  await page.click('#btn-add-client');
  await page.fill('#nc-name', 'Nouvelle Cliente');
  await page.fill('#nc-phone', '677000111');
  await modal(page).getByRole('button', { name: /Enregistrer/ }).click();
  await expect(page.locator('#clients-body')).toContainText('Nouvelle Cliente');
  await page.locator('#clients-body tr', { hasText: 'Nouvelle Cliente' }).locator('button').click();
  // La liste des clients répond lentement (réseau du pressing) : elle ne doit
  // pas masquer la fiche rouverte après l'enregistrement (échec vu en CI).
  await page.route(/\/api\/clients$/, async (r) => { await new Promise((ok) => setTimeout(ok, 800)); await r.continue(); });
  await page.fill('#edit-cl-name', 'Nouvelle Cliente Modifiée');
  const listReloaded = page.waitForResponse(/\/api\/clients$/);
  await modal(page).getByRole('button', { name: /Enregistrer/ }).click();
  await listReloaded;
  await expect(page.locator('#client-detail-title')).toContainText('Modifiée');
  await expect(page.locator('#client-detail-card')).toBeVisible();
  await page.locator('#client-detail-card button', { hasText: /Retour/ }).click();
  await expect(page.locator('#clients-list-card')).toBeVisible();
});

test('catalogue : ajout, changement de prix et historique', async ({ page }) => {
  await loginAs(page, 'gerant');
  await nav(page, 'catalog');
  await page.locator('#p-catalog button', { hasText: /Ajouter|Nouvel/ }).first().click();
  await page.fill('#cat-name', 'Rideau test');
  await page.fill('#cat-price', '3000');
  await modal(page).getByRole('button', { name: 'Enregistrer' }).click();
  const row = page.locator('#catalog-body tr', { hasText: 'Rideau test' });
  await expect(row).toHaveCount(1);
  await row.locator('button').first().click();
  await page.fill('#cat-price', '3500');
  await modal(page).getByRole('button', { name: 'Enregistrer' }).click();
  await expect(row).toContainText('3');
  await row.locator('button[title="Historique prix"]').click();
  await expect(modal(page)).toContainText('3');
  await page.evaluate(() => closeModal());
});

test('abonnements : création et utilisation', async ({ page }) => {
  await loginAs(page, 'gerant');
  await nav(page, 'subscriptions');
  await page.locator('#p-subscriptions button', { hasText: /Nouvel|Ajouter/ }).first().click();
  // Attendre les vrais clients : avant, « Chargement... » comptait comme une option
  // et le test pouvait le sélectionner (course visible en CI).
  await expect(page.locator('#sub-client option:not([value=""])')).not.toHaveCount(0);
  await page.selectOption('#sub-client', { index: 1 });
  await page.fill('#sub-plan', 'Formule 20');
  await page.fill('#sub-total', '20');
  await page.fill('#sub-paid', '10000');
  await modal(page).getByRole('button', { name: /Créer|Enregistrer/ }).click();
  const row = page.locator('#subs-body tr', { hasText: 'Formule 20' });
  await expect(row).toHaveCount(1);
  await row.getByRole('button', { name: 'Utiliser' }).click();
  await expect(row).toContainText('1/20');
});

test('utilisateurs, paramètres, rapports et journal', async ({ page }) => {
  await loginAs(page, 'gerant');
  await nav(page, 'users');
  await page.locator('#p-users button', { hasText: /Nouvel|Ajouter/ }).first().click();
  await page.fill('#u-login', 'caisse2');
  await page.fill('#u-name', 'Caisse Deux');
  await page.fill('#u-pwd', 'caisse2-pass');
  await modal(page).getByRole('button', { name: /Enregistrer|Créer/ }).click();
  await expect(page.locator('#users-body')).toContainText('Caisse Deux');

  await nav(page, 'settings');
  await expect(page.locator('#s-name')).not.toHaveValue('');
  await page.fill('#s-addr', 'Kribi, Cameroun');
  await page.locator('#p-settings button', { hasText: /Enregistrer/ }).first().click();
  await page.reload();
  await nav(page, 'settings');
  await expect(page.locator('#s-addr')).toHaveValue('Kribi, Cameroun');

  await nav(page, 'reports');
  await expect(page.locator('#report-content')).toContainText("Chiffre d'affaires");
  await expect(page.locator('#report-content')).toContainText('Ventes par jour');
  for (const [g, label] of [['week', 'Ventes par semaine'], ['month', 'Ventes par mois']]) {
    await page.click(`#rp-group [data-g="${g}"]`);
    await expect(page.locator('#report-content')).toContainText(label);
  }
  await expect(page.locator('#report-content .rp-periods tfoot')).toContainText('Total');
  // Les graduations de l'axe restent rondes (jamais 666 / 333)
  const ticks = await page.locator('#rp-chart text.axis').allTextContents();
  expect(ticks.join(' ')).not.toMatch(/\b\d*(333|666)\b/);
  for (const [btn, ext] of [['Excel', 'xlsx'], ['Word', 'docx']]) {
    const dl = page.waitForEvent('download');
    await page.locator('.export-btns button', { hasText: btn }).first().click();
    const f = await dl;
    expect(f.suggestedFilename()).toMatch(new RegExp(`^rapport_.*\\.${ext}$`));
    const head = require('fs').readFileSync(await f.path()).subarray(0, 2).toString();
    expect(head).toBe('PK'); // archive Office valide
  }
  await expect(page.locator('#report-content')).toContainText('Jours clôturés');

  await nav(page, 'activity');
  // Le tableau lui-même (pas les options du filtre, qui contiennent aussi « commande »).
  await expect(page.locator('#activity-list tbody')).toContainText('Nouvelle commande');
  await nav(page, 'dashboard');
  await expect(page.locator('#dash-stats')).not.toBeEmpty();
});

test('dépenses : saisie par le gérant, visible dans la liste et les rapports', async ({ page }) => {
  await loginAs(page, 'gerant');
  await nav(page, 'expenses');
  await page.selectOption('#ex-cat', 'Produits de lavage');
  await page.fill('#ex-label', 'Bidons de <b>lessive</b>');
  await page.fill('#ex-amount', '4500');
  await page.click('text=Enregistrer la dépense');
  const list = page.locator('#expenses-list');
  await expect(list).toContainText('Bidons de <b>lessive</b>'); // affiché comme du texte
  await expect(list).toContainText('Produits de lavage');
  await nav(page, 'reports');
  await expect(page.locator('#report-content')).toContainText('Dépenses');
  await nav(page, 'expenses');
  await page.locator('#expenses-list button', { hasText: 'Annuler' }).first().click();
  await expect(list).not.toContainText('Bidons');
});

test('clôture du jour : attendu calculé, écart à justifier, clôture définitive et exportable', async ({ page }) => {
  await loginAs(page, 'gerant');
  await nav(page, 'cash');
  await expect(page.locator('#cash-content')).toContainText('Attendu dans la caisse');
  const expected = Number((await page.locator('#cash-expected').innerText()).replace(/\D/g, ''));
  await page.fill('#cash-counted', String(expected + 100));
  await expect(page.locator('#cash-diff')).toContainText('+100');
  await page.click('#cash-close-form button.btn');
  await expect(page.locator('.toast-err')).toContainText(/écart/i); // remarque obligatoire
  await page.fill('#cash-note', 'pourboire <i>client</i>');
  await page.click('#cash-close-form button.btn');
  await expect(page.locator('#cash-content')).toContainText('clôturée');
  await expect(page.locator('#cash-content')).toContainText('figé');
  const dl = page.waitForEvent('download');
  await page.locator('#cash-content .export-btns button', { hasText: 'Excel' }).click();
  expect((await dl).suggestedFilename()).toMatch(/^cloture_\d{4}-\d{2}-\d{2}\.xlsx$/);
  await expect(page.locator('#cash-close-form')).toBeHidden();
  await expect(page.locator('#cash-history')).toContainText('pourboire <i>client</i>');
});

test('linge prêt à retirer : liste, relance WhatsApp préparée et tracée', async ({ page }) => {
  await loginAs(page, 'gerant');
  const cat = await api(page, 'GET', '/api/catalog');
  const o = await api(page, 'POST', '/api/orders', { client: 'Ndzana <b>Relance</b>', phone: '677 88 99 00', payment: 'Crédit', type: 'article', items: [{ id: cat[0].id, qty: 1 }] });
  for (const status of ['traitement', 'pret']) await api(page, 'PUT', `/api/orders/${o.id}/status`, { status });
  await page.evaluate(() => { window.__opened = []; window.open = (u) => { window.__opened.push(u); return null; }; });
  await nav(page, 'pickup');
  const row = page.locator('#pickup-list tr', { hasText: 'Ndzana <b>Relance</b>' });
  await expect(row).toBeVisible();
  await expect(row).toContainText('aucune');
  await row.getByRole('button', { name: /WhatsApp/ }).click();
  const url = await page.evaluate(() => window.__opened[0]);
  expect(url).toMatch(/^https:\/\/wa\.me\/237677889900\?text=/);
  expect(decodeURIComponent(url)).toContain(o.code);
  expect(decodeURIComponent(url)).toMatch(/installez l'application[\s\S]*\/app\n/);
  await expect(row).toContainText('dernière WhatsApp');
  await expect(page.locator('#pickup-settings')).toBeVisible();
  await page.reload();
  await expect.poll(() => visiblePages(page)).toEqual(['p-pickup']);
});

test('caissier : menus limités à ses droits, peut encaisser une commande', async ({ page }) => {
  await loginAs(page, 'caissier');
  const ids = await page.$$eval('#nav button', (bs) => bs.map((b) => b.dataset.page));
  expect(ids).toContain('neworder');
  for (const forbidden of ['settings', 'users', 'catalog', 'activity']) expect(ids).not.toContain(forbidden);
  // Dépenses : saisie possible, mais seulement ses propres saisies du jour, sans annulation
  expect(ids).toContain('expenses');
  await nav(page, 'expenses');
  await expect(page.locator('#ex-filter')).toBeHidden();
  await expect(page.locator('#ex-day-wrap')).toBeHidden();
  await page.fill('#ex-label', 'Ticket de bus');
  await page.selectOption('#ex-cat', 'Transport');
  await page.fill('#ex-amount', '500');
  await page.click('text=Enregistrer la dépense');
  await expect(page.locator('#expenses-list')).toContainText('Ticket de bus');
  await expect(page.locator('#expenses-list')).not.toContainText('Bidons');
  await expect(page.locator('#expenses-list button', { hasText: 'Annuler' })).toHaveCount(0);
  expect(ids).toContain('cash');
  await nav(page, 'cash');
  await expect(page.locator('#cash-day-wrap')).toBeHidden();
  await expect(page.locator('#cash-history-card')).toBeHidden();
  const r = await page.request.put('/api/settings', { data: { shop_name: 'x', kilo_price: 1, default_delay: 1, max_discount_percent: 1 } });
  expect(r.status()).toBe(403);
  await nav(page, 'neworder');
  await page.locator('#catalog-grid button').first().click();
  await page.fill('#o-client', 'Client Caisse');
  await page.click('#submit-order-btn');
  await expect(sheet(page)).toContainText('Client Caisse');
});
