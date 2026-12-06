'use strict';
// Saisies ajoutées au mode hors ligne (décision du 2026-12-06) : fiche client,
// règlement global d'un client, crédit d'abonnement, dépense, détachage terminé,
// lien envoyé. Toutes repassent par les fonctions du serveur, sans doublon.
// Annuler une commande déjà payée reste réservé au mode en ligne.
const { test, expect } = require('@playwright/test');
const { loginAs, api } = require('./helpers');

test.describe.configure({ mode: 'serial' });

let errors;
test.beforeEach(async ({ page, context }) => {
  errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  await context.addInitScript(() => { window.print = () => {}; });
});
test.afterEach(() => { expect(errors, 'erreurs JavaScript dans la page').toEqual([]); });

const state = (page) => page.evaluate(() => LPOFF.state());
const sync = (page, ops) => api(page, 'POST', '/api/offline/sync', { ops });
const uid = () => require('crypto').randomUUID();
const ago = (min) => new Date(Date.now() - min * 60e3).toISOString();

async function ironingItem(page) {
  const cat = (await api(page, 'GET', '/api/bootstrap')).catalog;
  let it = cat.find((c) => c.category === 'Repassage' && c.price > 0);
  if (!it) {
    const c = (await api(page, 'GET', '/api/catalog')).find((x) => x.category === 'Repassage');
    await api(page, 'PUT', `/api/catalog/${c.id}`, { name: c.name, price: 250, price_express: 500, icon: c.icon, category: 'Repassage' });
    it = c;
  }
  return it;
}

test('synchronisation des nouvelles saisies : une seule fois chacune, règles du serveur', async ({ page }) => {
  await loginAs(page, 'gerant');
  const cat = (await api(page, 'GET', '/api/bootstrap')).catalog.find((c) => c.category !== 'Repassage');
  const a = await api(page, 'POST', '/api/orders', { client: 'Sync Client A', phone: '690333001', type: 'article', payment: 'Crédit', items: [{ id: cat.id, qty: 2 }] });
  const sub = await api(page, 'POST', '/api/subscriptions', { client_id: a.client_id, plan_name: 'Forfait Sync', total_articles: 5, amount_paid: 5000 });
  const iron = await ironingItem(page);
  const r = await api(page, 'POST', '/api/orders', { client: 'Sync Repassage', phone: '690333002', type: 'article', service: 'repassage', stained: true, payment: 'Espèces', items: [{ id: iron.id, qty: 1 }] });
  await api(page, 'PUT', `/api/orders/${r.id}/status`, { status: 'traitement' });

  const ops = [
    { id: uid(), kind: 'client', at: ago(30), body: { name: 'Nouvelle Fiche Sync', phone: '690333003' } },
    { id: uid(), kind: 'client_edit', at: ago(29), client_id: a.client_id, body: { name: 'Sync Client A', phone: '690333001', notes: 'Préfère WhatsApp' } },
    { id: uid(), kind: 'cpay', at: ago(28), client_id: a.client_id, amount: a.total + 1000, method: 'Espèces' },
    { id: uid(), kind: 'sub_use', at: ago(27), subscription_id: sub.id, quantity: 2 },
    { id: uid(), kind: 'expense', at: ago(26), body: { category: 'Eau', method: 'Espèces', label: 'Bidons sync', amount: 1500 } },
    { id: uid(), kind: 'stage', at: ago(25), order_id: r.id },
    { id: uid(), kind: 'link_sent', at: ago(24), client_id: a.client_id }
  ];
  const first = await sync(page, ops);
  expect(first.results.map((x) => [x.ok, x.error || ''])).toEqual(ops.map(() => [true, '']));
  // Montant reçu supérieur au dû : rien n'est refusé, l'écart est signalé.
  expect(first.results[2].warnings.join(' ')).toContain('vérifiez la caisse');

  // Réponse perdue, tout est renvoyé : rien n'est compté deux fois.
  const again = await sync(page, ops);
  expect(again.results.every((x) => x.ok)).toBe(true);

  const clients = await api(page, 'GET', '/api/clients');
  expect(clients.filter((c) => c.name === 'Nouvelle Fiche Sync')).toHaveLength(1);
  const ca = await api(page, 'GET', `/api/clients/${a.client_id}`);
  expect(ca.notes).toBe('Préfère WhatsApp');
  expect(ca.due).toBe(0);
  const pays = await api(page, 'GET', `/api/orders/${a.id}`);
  expect(pays.payments).toHaveLength(1);
  expect(pays.payments[0].amount).toBe(a.total);
  const subs = await api(page, 'GET', '/api/subscriptions');
  expect(subs.find((s) => s.id === sub.id).used_articles).toBe(2);
  const ro = await api(page, 'GET', `/api/orders/${r.id}`);
  expect(ro.stage).toBe('repassage');
  expect(ro.status_history.filter((h) => h.new_status === 'repassage')).toHaveLength(1);

  // Crédit d'abonnement déjà consommé ailleurs : refusé et signalé.
  const over = await sync(page, [{ id: uid(), kind: 'sub_use', at: ago(5), subscription_id: sub.id, quantity: 4 }]);
  expect(over.results[0].ok).toBe(false);
  expect(over.results[0].error).toContain('Crédit insuffisant');

  // Annuler une commande payée : refusé hors ligne, même pour le gérant.
  const cancel = await sync(page, [{ id: uid(), kind: 'status', at: ago(3), order_id: a.id, status: 'annule' }]);
  expect(cancel.results[0].ok).toBe(false);
  expect(cancel.results[0].error).toContain('en ligne');
  expect((await api(page, 'GET', `/api/orders/${a.id}`)).status).not.toBe('annule');
});

test('dépense rejouée deux fois : une seule ligne', async ({ page }) => {
  await loginAs(page, 'gerant');
  const op = { id: uid(), kind: 'expense', at: ago(10), body: { category: 'Eau', method: 'Espèces', label: 'Dépense unique sync', amount: 700 } };
  await sync(page, [op]);
  await sync(page, [op]);
  const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60e3).toISOString().slice(0, 10);
  const d = await api(page, 'GET', `/api/expenses?from=${today}&to=${today}`);
  const rows = (d.rows || d.expenses || []).filter((e) => e.label === 'Dépense unique sync');
  expect(rows).toHaveLength(1);
});

test("hors ligne dans l'appli : fiche client, règlement, créances à jour, annulation bloquée", async ({ page, context }) => {
  await loginAs(page, 'gerant');
  const cat = (await api(page, 'GET', '/api/bootstrap')).catalog.find((c) => c.category !== 'Repassage');
  const o = await api(page, 'POST', '/api/orders', { client: 'Client Paie Hors Ligne', phone: '690444001', type: 'article', payment: 'Crédit', items: [{ id: cat.id, qty: 1 }] });
  await api(page, 'POST', `/api/orders/${o.id}/pay`, { amount: 100, method: 'Espèces' });
  await page.reload();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(async () => (await state(page)).snapAt).toBeTruthy();
  await expect.poll(async () => (await state(page)).warmAt, { timeout: 15_000 }).toBeTruthy();

  await context.setOffline(true);
  const res = await page.evaluate(async ({ cid, oid }) => {
    const out = {};
    const c = await api('/api/clients', 'POST', { name: 'Fiche Créée Hors Ligne', phone: '690444002' });
    out.created = c.name;
    const p = await api('/api/clients/' + cid + '/pay', 'POST', { amount: 300, method: 'Espèces' });
    out.applied = p.applied.length;
    out.cancel = await api('/api/orders/' + oid + '/status', { method: 'PUT', body: JSON.stringify({ status: 'annule' }) }).then(() => 'ok', (e) => e.message);
    const cr = await api('/api/creances');
    const row = cr.clients.find((x) => x.id === cid);
    out.dueAfter = row ? row.due : 0;
    const list = await api('/api/clients');
    out.listed = list.some((x) => x.name === 'Fiche Créée Hors Ligne');
    return out;
  }, { cid: o.client_id, oid: o.id });
  expect(res.created).toBe('Fiche Créée Hors Ligne');
  expect(res.applied).toBe(1);
  expect(res.cancel).toContain('en ligne');
  expect(res.dueAfter).toBe(o.total - 100 - 300);
  expect(res.listed).toBe(true);
  await expect(page.locator('#net-pill')).toContainText('Hors ligne · 2');

  await context.setOffline(false);
  await expect.poll(async () => (await state(page)).queue, { timeout: 30_000 }).toBe(0);
  expect((await state(page)).conflicts).toBe(0);
  const back = await api(page, 'GET', `/api/orders/${o.id}`);
  expect(back.payments.reduce((t, p) => t + p.amount, 0)).toBe(400);
  expect((await api(page, 'GET', '/api/clients')).some((x) => x.name === 'Fiche Créée Hors Ligne')).toBe(true);
});
