'use strict';

const crypto = require('crypto');

/* ── Constants ── */
const PORT = Number(process.env.PORT) || 3000;
// En production (Vercel, où VERCEL_ENV est toujours défini, ou NODE_ENV=production), un secret aléatoire par
// instance déconnecterait les utilisateurs au hasard : on refuse de démarrer.
const IS_PROD = !!process.env.VERCEL_ENV || process.env.NODE_ENV === 'production';
if (IS_PROD && !process.env.SESSION_SECRET) {
  console.error('SESSION_SECRET requise en production');
  process.exit(1);
}
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

// Fuseau de la boutique (Kribi : UTC+1). Les serveurs Vercel tournent en UTC :
// sans ça, une commande passée entre minuit et 1 h serait datée de la veille.
const APP_TZ = process.env.APP_TZ || 'Africa/Douala';

const ROLES = ['caissier', 'superviseur', 'gerant'];
const STATUSES = ['depose', 'traitement', 'pret', 'livre', 'annule'];
const PAYMENT_MODES = ['Espèces', 'Mobile Money', 'Crédit'];
const PAYMENT_METHODS = ['Espèces', 'Mobile Money'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// P4.1 — dépenses de la boutique
const EXPENSE_CATEGORIES = ['Produits de lavage', 'Électricité', 'Eau', 'Loyer', 'Salaires',
  'Transport', 'Entretien / réparations', 'Fournitures', 'Autre'];
const EXPENSE_METHODS = ['Espèces', 'Mobile Money', 'Virement'];
// Versements : où part l'argent sorti de la caisse
const DEPOSIT_DESTINATIONS = ['Banque', 'Mobile Money', 'Remis au gérant', 'Autre'];

const TRANSITIONS = {
  depose: ['traitement'], traitement: ['pret'], pret: ['livre'], livre: [], annule: []
};
const CANCELLABLE = ['depose', 'traitement', 'pret'];

// Repassage seul (sans nettoyage) : une commande « repassage » ne contient que
// des articles de la catégorie du catalogue IRONING_CATEGORY. Pendant le
// traitement, elle passe par des étapes (stage) : détachage (vêtements tachés)
// puis repassage. Le statut reste « traitement » : caisse, statistiques et
// relances fonctionnent comme pour le nettoyage.
const SERVICES = ['nettoyage', 'repassage'];
const IRONING_CATEGORY = 'Repassage';
const IRONING_STAGES = ['detachage', 'repassage'];

/* ── Utility functions ── */
const pad = n => String(n).padStart(2, '0');
const localDate = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: APP_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const fail = (res, m, c = 400) => res.status(c).json({ error: m });

/* ── Permissions ── */
const DEFAULT_PERMISSIONS = {
  caissier: {
    'orders.create': true, 'orders.view': true, 'orders.edit': false,
    'orders.cancel': false, 'orders.status': true,
    'payments.create': true, 'payments.view': true,
    'clients.view': true, 'clients.create': false, 'clients.edit': false,
    'catalog.view': true, 'catalog.manage': false,
    'subscriptions.view': false, 'subscriptions.manage': false, 'subscriptions.use': true,
    'stats.view': false, 'reports.view': false, 'reports.export': false,
    'creances.view': false, 'settings.manage': false,
    'users.manage': false, 'activity.view': false, 'backup.create': false,
    'expenses.view': false, 'expenses.create': true, 'expenses.manage': false,
    'cash.close': true, 'cash.view': false,
    'debts.create': false,
    'finances.view': false, 'deposits.manage': false
  },
  superviseur: {
    'orders.create': true, 'orders.view': true, 'orders.edit': true,
    'orders.cancel': true, 'orders.status': true,
    'payments.create': true, 'payments.view': true,
    'clients.view': true, 'clients.create': true, 'clients.edit': true,
    'catalog.view': true, 'catalog.manage': false,
    'subscriptions.view': true, 'subscriptions.manage': false, 'subscriptions.use': true,
    'stats.view': true, 'reports.view': true, 'reports.export': false,
    'creances.view': true, 'settings.manage': false,
    'users.manage': false, 'activity.view': true, 'backup.create': false,
    'expenses.view': true, 'expenses.create': true, 'expenses.manage': false,
    'cash.close': true, 'cash.view': true,
    'debts.create': true,
    'finances.view': true, 'deposits.manage': false
  },
  gerant: {
    'orders.create': true, 'orders.view': true, 'orders.edit': true,
    'orders.cancel': true, 'orders.status': true,
    'payments.create': true, 'payments.view': true,
    'clients.view': true, 'clients.create': true, 'clients.edit': true,
    'catalog.view': true, 'catalog.manage': true,
    'subscriptions.view': true, 'subscriptions.manage': true, 'subscriptions.use': true,
    'stats.view': true, 'reports.view': true, 'reports.export': true,
    'creances.view': true, 'settings.manage': true,
    'users.manage': true, 'activity.view': true, 'backup.create': true,
    'expenses.view': true, 'expenses.create': true, 'expenses.manage': true,
    'cash.close': true, 'cash.view': true,
    'debts.create': true,
    'finances.view': true, 'deposits.manage': true
  }
};

// Mutable runtime permissions (loaded from DB)
let PERMISSIONS = JSON.parse(JSON.stringify(DEFAULT_PERMISSIONS));

function hasPermission(role, perm) {
  return !!(PERMISSIONS[role] && PERMISSIONS[role][perm]);
}

function getPermissions() { return PERMISSIONS; }
function getDefaultPermissions() { return DEFAULT_PERMISSIONS; }

// Called by helpers.loadPermissions after DB is ready
function applyCustomPermissions(custom) {
  for (const role of ROLES) {
    PERMISSIONS[role] = { ...DEFAULT_PERMISSIONS[role], ...(custom[role] || {}) };
  }
}

function resetPermissions() {
  PERMISSIONS = JSON.parse(JSON.stringify(DEFAULT_PERMISSIONS));
}

module.exports = {
  SERVICES, IRONING_CATEGORY, IRONING_STAGES,
  PORT, SESSION_SECRET, IS_PROD, APP_TZ,
  ROLES, STATUSES, PAYMENT_MODES, PAYMENT_METHODS, DATE_RE,
  EXPENSE_CATEGORIES, EXPENSE_METHODS, DEPOSIT_DESTINATIONS,
  TRANSITIONS, CANCELLABLE,
  pad, localDate, fail,
  DEFAULT_PERMISSIONS,
  hasPermission, getPermissions, getDefaultPermissions,
  applyCustomPermissions, resetPermissions
};
