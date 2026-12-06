'use strict';
// Connexion hors ligne : un employé déjà connecté sur cet appareil rouvre sa
// session sans Internet ; ses saisies partent sous SA session en ligne.
const { test, expect } = require('@playwright/test');
const { loginAs, api, NEW_PWD } = require('./helpers');

test.describe.configure({ mode: 'serial' });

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

async function uiLogin(page, username, password) {
  await expect(page.locator('#login')).toBeVisible();
  await page.fill('#l-user', username);
  await page.fill('#l-pwd', password);
  await page.click('#l-btn');
}
async function logout(page) {
  await page.evaluate(() => doLogout());
  await expect(page.locator('#login')).toBeVisible();
}
async function readyOffline(page) {
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(async () => (await state(page)).snapAt).toBeTruthy();
  await expect.poll(async () => (await state(page)).shell).toBeTruthy();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  // Empreinte du mot de passe calculée en arrière-plan.
  await expect.poll(() => page.evaluate(async () => {
    const r = await new Promise((ok) => { const o = indexedDB.open('lp-offline'); o.onsuccess = () => ok(o.result); });
    return new Promise((ok) => { const g = r.transaction('kv').objectStore('kv').get('accounts'); g.onsuccess = () => ok(Object.keys(g.result || {})); });
  })).toContain('caissier');
}
async function offlineOrder(page, client) {
  await nav(page, 'neworder');
  await page.locator('#catalog-grid button').first().click();
  await page.fill('#o-client', client);
  await page.selectOption('#o-payment', 'Espèces');
  await page.click('#submit-order-btn');
  await expect(page.frameLocator('#generic-modal.open .print-preview-frame').locator('body')).toContainText(client);
  await page.evaluate(() => closeModal());
}

test('le caissier se déconnecte puis se reconnecte pendant la coupure', async ({ page, context }) => {
  await loginAs(page, 'caissier');               // mot de passe initial changé
  await logout(page);
  await uiLogin(page, 'caissier', NEW_PWD('caissier'));
  await expect(page.locator('#app')).toBeVisible();
  await readyOffline(page);

  // ── Coupure ──
  await context.setOffline(true);
  await logout(page);
  await page.reload();
  await expect(page.locator('#login')).toBeVisible();   // pas de retour automatique dans la session

  await uiLogin(page, 'caissier', 'mauvais-mot-de-passe');
  await expect(page.locator('#login-error')).toContainText('Identifiants incorrects');
  await uiLogin(page, 'superviseur', 'peu-importe');
  await expect(page.locator('#login-error')).toContainText('déjà connecté sur cet appareil');

  await uiLogin(page, 'caissier', NEW_PWD('caissier'));
  await expect(page.locator('#app')).toBeVisible();
  await offlineOrder(page, 'Client Session Hors Ligne');
  await expect(page.locator('#net-pill')).toContainText('Hors ligne · 1');

  // ── Retour du réseau : même compte, la saisie part ──
  await context.setOffline(false);
  await expect.poll(async () => (await state(page)).queue, { timeout: 30_000 }).toBe(0);
  const list = await api(page, 'GET', '/api/orders?status=all&q=Client%20Session%20Hors%20Ligne&page=1');
  expect(list.orders).toHaveLength(1);
});

test('un autre compte ouvert hors ligne : ses saisies attendent sa propre connexion en ligne', async ({ page, context }) => {
  // Le caissier puis le gérant se sont connectés sur cet appareil ; la session restée est celle du gérant.
  await loginAs(page, 'caissier'); await logout(page);
  await uiLogin(page, 'caissier', NEW_PWD('caissier'));
  await expect(page.locator('#app')).toBeVisible();
  await readyOffline(page);
  await logout(page);
  await loginAs(page, 'gerant'); await logout(page);
  await uiLogin(page, 'gerant', NEW_PWD('gerant'));
  await expect(page.locator('#app')).toBeVisible();
  await expect.poll(async () => (await state(page)).snapAt).toBeTruthy();

  // ── Coupure : le gérant part, le caissier prend la caisse ──
  await context.setOffline(true);
  await logout(page);
  await uiLogin(page, 'caissier', NEW_PWD('caissier'));
  await expect(page.locator('#app')).toBeVisible();
  await expect(page.locator('#role-badge')).not.toContainText(/g[ée]rant/i);
  await offlineOrder(page, 'Client Du Caissier');

  // ── Retour du réseau : la session du serveur n'est pas la sienne → reconnexion ──
  await context.setOffline(false);
  await expect(page.locator('#login')).toBeVisible({ timeout: 30_000 });
  expect((await state(page)).queue).toBe(1);   // rien envoyé sous le nom du gérant

  await uiLogin(page, 'caissier', NEW_PWD('caissier'));
  await expect(page.locator('#app')).toBeVisible();
  await expect.poll(async () => (await state(page)).queue, { timeout: 30_000 }).toBe(0);
  const list = await api(page, 'GET', '/api/orders?status=all&q=Client%20Du%20Caissier&page=1');
  expect(list.orders).toHaveLength(1);
  const o = await api(page, 'GET', `/api/orders/${list.orders[0].id}`);
  expect(o.created_by).toMatch(/caissier/i);
});
