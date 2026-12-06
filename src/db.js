'use strict';

const { Pool } = require('pg');
const { hashPwd } = require('./auth');
const { IS_PROD } = require('./config');
const { DEFAULT_LAYOUT } = require('./printLayout');

// Repassage seul, par taille de pièce (catégorie « Repassage » du catalogue).
const IRONING_SEED = [
  ['REPASSAGE PETITE PIÈCE (chemise, polo, jupe)', '👕'],
  ['REPASSAGE PIÈCE MOYENNE (pantalon, robe simple, pagne)', '👖'],
  ['REPASSAGE GRANDE PIÈCE (costume, boubou, robe longue)', '🤵'],
  ['REPASSAGE TRÈS GRANDE PIÈCE (drap, rideau, nappe)', '🛏️'],
  ['DÉTACHAGE (par vêtement taché)', '🧽'],
];

const APP_TABLES = ['users', 'catalog', 'clients', 'orders', 'payments', 'status_history', 'settings',
  'subscriptions', 'activity_log', 'price_history', 'login_attempts', 'expenses', 'push_subscriptions', 'cash_closings', 'order_reminders',
  'cash_deposits'];

// ── Connection ──────────────────────────────────────────────────
const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) { console.error('DATABASE_URL requise'); process.exit(1); }

const pool = new Pool({
  connectionString: DATABASE_URL,
  ssl: DATABASE_URL.includes('supabase') || DATABASE_URL.includes('sslmode=require')
    ? { rejectUnauthorized: false }
    : undefined,
  max: 5,
  idleTimeoutMillis: 20000,
  connectionTimeoutMillis: 10000,
});

// Sans ce gestionnaire, une connexion inactive coupée par le serveur
// (redémarrage Postgres/Supabase) émet un 'error' non écouté et tue Node.
pool.on('error', (e) => console.error('PG pool error:', e.message));

// Mesure par requête HTTP (en-tête Server-Timing, voir server.js) : nombre
// d'allers-retours avec la base et temps passé à les attendre.
const { AsyncLocalStorage } = require('async_hooks');
const dbTiming = new AsyncLocalStorage();
const q = (text, params) => {
  const m = dbTiming.getStore();
  if (!m) return pool.query(text, params);
  const t0 = process.hrtime.bigint();
  m.n++;
  return pool.query(text, params).finally(() => { m.ms += Number(process.hrtime.bigint() - t0) / 1e6; });
};
const q1  = async (text, params) => (await q(text, params)).rows[0] || null;
const qAll = async (text, params) => (await q(text, params)).rows;

// ── Schéma ──────────────────────────────────────────────────────
// Schéma de référence : celui de la base de production (créée par le code
// d'avant le refactor P3.6, commit 81d8261). Les routes s'appuient dessus
// (users.pwd, orders.phone/day/subtotal…, payments.created_by, etc.).
//
// initDB() est rejoué à chaque démarrage (et à chaque démarrage à froid sur
// Vercel). Règle : sur une base déjà à jour, il ne lance AUCUN DDL. Chaque
// création ou modification est précédée d'une lecture du catalogue Postgres.
// C'est indispensable en production : le rôle applicatif n'est pas
// propriétaire de toutes les tables, et Postgres refuse ALTER TABLE et
// CREATE INDEX à un non-propriétaire, même avec IF NOT EXISTS.

const tableExists = async (t) =>
  !!(await q1(`SELECT 1 FROM information_schema.tables
               WHERE table_schema = current_schema() AND table_name = $1`, [t]));

const columnType = async (t, c) =>
  (await q1(`SELECT data_type FROM information_schema.columns
             WHERE table_schema = current_schema() AND table_name = $1 AND column_name = $2`, [t, c]))?.data_type || null;

const indexExists = async (name) =>
  !!(await q1(`SELECT 1 FROM pg_indexes WHERE schemaname = current_schema() AND indexname = $1`, [name]));

async function createTable(name, ddl) {
  if (await tableExists(name)) return false;
  await q(ddl);
  return true;
}

async function addColumn(table, column, definition) {
  if (await columnType(table, column)) return;
  await q(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

async function createIndex(name, table, columns) {
  if (await indexExists(name)) return;
  await q(`CREATE INDEX ${name} ON ${table}(${columns})`);
}

// Sur Vercel, plusieurs instances démarrent en même temps et lancent chacune
// les migrations. Un verrou PostgreSQL les fait passer l'une après l'autre :
// sans lui, deux « ALTER TABLE … ADD COLUMN » simultanés se marchent dessus.
//
// Démarrage rapide : initDB() tourne à chaque démarrage à froid (sur Vercel,
// après chaque pause de quelques minutes). La vérification complète du schéma
// coûte ~70 allers-retours avec la base, que l'utilisateur attendait à
// l'ouverture de l'appli. On mémorise donc dans settings.schema_sig une
// empreinte du code de ce fichier (et des données initiales) : si elle n'a pas
// changé depuis la dernière vérification complète, une seule lecture suffit.
// Toute modification de ce fichier change l'empreinte et relance la
// vérification complète une fois.
const SCHEMA_SIG = (() => {
  const fs = require('fs');
  const h = require('crypto').createHash('sha256');
  for (const f of ['db.js', 'catalogSeed.js', 'printLayout.js']) {
    try { h.update(fs.readFileSync(require('path').join(__dirname, f))); } catch { h.update(f); }
  }
  return h.digest('hex').slice(0, 16);
})();

async function schemaUpToDate() {
  try {
    return (await q1("SELECT value FROM settings WHERE key='schema_sig'"))?.value === SCHEMA_SIG;
  } catch { return false; } // base vierge : la table settings n'existe pas encore
}

async function initDB() {
  if (await schemaUpToDate()) return;
  const c = await pool.connect();
  try {
    await c.query('SELECT pg_advisory_lock(7270011)');
    await initDBUnlocked();
    await c.query(`INSERT INTO settings(key,value) VALUES('schema_sig',$1)
      ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value`, [SCHEMA_SIG]);
  } finally {
    await c.query('SELECT pg_advisory_unlock(7270011)').catch(() => {});
    c.release();
  }
}

async function initDBUnlocked() {
  await createTable('users', `CREATE TABLE users(
      id SERIAL PRIMARY KEY, username TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('caissier','superviseur','gerant')),
      pwd TEXT NOT NULL, must_change BOOLEAN DEFAULT true, active BOOLEAN DEFAULT true)`);

  await createTable('catalog', `CREATE TABLE catalog(
      id SERIAL PRIMARY KEY, name TEXT NOT NULL, price INTEGER NOT NULL,
      price_express INTEGER DEFAULT 0,
      icon TEXT DEFAULT '🧺', active BOOLEAN DEFAULT true)`);

  await createTable('clients', `CREATE TABLE clients(
      id SERIAL PRIMARY KEY, name TEXT NOT NULL, phone TEXT DEFAULT '')`);

  await createTable('orders', `CREATE TABLE orders(
      id SERIAL PRIMARY KEY, code TEXT UNIQUE NOT NULL,
      type TEXT NOT NULL CHECK(type IN ('article','kilo')),
      client_id INTEGER REFERENCES clients(id), client_name TEXT NOT NULL, phone TEXT DEFAULT '',
      items JSONB, weight NUMERIC(10,2), price_kg INTEGER, kilo_items TEXT,
      subtotal INTEGER NOT NULL, discount INTEGER NOT NULL DEFAULT 0, discount_reason TEXT,
      total INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'depose' CHECK(status IN ('depose','traitement','pret','livre','annule')),
      payment_mode TEXT NOT NULL CHECK(payment_mode IN ('Espèces','Mobile Money','Crédit')),
      promise_date TEXT, day TEXT NOT NULL, created_at TEXT NOT NULL, created_by TEXT NOT NULL,
      delivered_at TEXT, invoice_no TEXT, track_token TEXT UNIQUE)`);

  await createTable('payments', `CREATE TABLE payments(
      id SERIAL PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id),
      amount INTEGER NOT NULL CHECK(amount > 0),
      method TEXT NOT NULL CHECK(method IN ('Espèces','Mobile Money')),
      created_at TEXT NOT NULL, created_by TEXT NOT NULL)`);

  await createTable('status_history', `CREATE TABLE status_history(
      id SERIAL PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id),
      old_status TEXT, new_status TEXT NOT NULL,
      changed_at TEXT NOT NULL, changed_by TEXT NOT NULL, note TEXT)`);

  await createTable('settings', 'CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT)');

  // ── Migrations (sans perte de données, sans DDL si déjà fait) ─
  await addColumn('orders', 'track_token', 'TEXT UNIQUE');
  await addColumn('catalog', 'price_express', 'INTEGER DEFAULT 0');
  await addColumn('catalog', 'icon', "TEXT DEFAULT '🧺'");
  // P1.2 — clients : email, adresse, notes
  await addColumn('clients', 'email', "TEXT DEFAULT ''");
  await addColumn('clients', 'address', "TEXT DEFAULT ''");
  await addColumn('clients', 'notes', "TEXT DEFAULT ''");
  // P2.1 — catégories du catalogue
  await addColumn('catalog', 'category', "TEXT DEFAULT 'Divers'");

  // Mode hors ligne : chaque opération saisie sans Internet porte un identifiant
  // unique (client_uuid). Rejouée deux fois à la synchronisation, elle n'est
  // enregistrée qu'une fois.
  await addColumn('orders', 'client_uuid', 'TEXT UNIQUE');
  await addColumn('orders', 'offline_at', 'TEXT');
  await addColumn('payments', 'client_uuid', 'TEXT UNIQUE');
  await addColumn('status_history', 'client_uuid', 'TEXT UNIQUE');

  await createIndex('ix_orders_track', 'orders', 'track_token');
  await createIndex('ix_orders_day', 'orders', 'day');
  await createIndex('ix_orders_status', 'orders', 'status');
  await createIndex('ix_orders_client', 'orders', 'client_id');
  await createIndex('ix_payments_order', 'payments', 'order_id');
  await createIndex('ix_sh_order', 'status_history', 'order_id');

  // P2.2 — abonnements
  await createTable('subscriptions', `CREATE TABLE subscriptions(
    id SERIAL PRIMARY KEY, client_id INTEGER NOT NULL REFERENCES clients(id),
    plan_name TEXT NOT NULL, total_articles INTEGER NOT NULL CHECK(total_articles > 0),
    used_articles INTEGER NOT NULL DEFAULT 0, amount_paid INTEGER NOT NULL DEFAULT 0,
    start_date TEXT NOT NULL, end_date TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'actif' CHECK(status IN ('actif','expiré','épuisé','annulé')),
    created_at TEXT NOT NULL, created_by TEXT NOT NULL, notes TEXT DEFAULT ''
  )`);
  await createIndex('ix_subs_client', 'subscriptions', 'client_id');

  // P2.4 — journal d'activités
  await createTable('activity_log', `CREATE TABLE activity_log(
    id SERIAL PRIMARY KEY, action TEXT NOT NULL, entity TEXT,
    entity_id INTEGER, detail TEXT DEFAULT '', user_name TEXT NOT NULL,
    user_role TEXT NOT NULL, created_at TEXT NOT NULL
  )`);
  if (!(await indexExists('ix_actlog_created')))
    await q('CREATE INDEX ix_actlog_created ON activity_log(created_at DESC)');

  // P3.1 — historique des prix. Selon l'historique de la base, la table
  // peut manquer, être complète (créée à la main dans Supabase), ou être la
  // version incomplète du commit P3.6 (ecb27c1 : sans *_price_express ni
  // changed_at, prix en NUMERIC, changed_by en TEXT). On ne touche qu'à ce
  // qui manque ou n'a pas le bon type.
  const phCreated = await createTable('price_history', `CREATE TABLE price_history(
    id SERIAL PRIMARY KEY, catalog_id INTEGER NOT NULL REFERENCES catalog(id),
    old_price INTEGER, new_price INTEGER,
    old_price_express INTEGER DEFAULT 0, new_price_express INTEGER DEFAULT 0,
    changed_by INTEGER REFERENCES users(id),
    changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  if (phCreated) {
    await q('CREATE INDEX ix_ph_catalog ON price_history(catalog_id, changed_at DESC)');
  } else {
    await addColumn('price_history', 'old_price_express', 'INTEGER DEFAULT 0');
    await addColumn('price_history', 'new_price_express', 'INTEGER DEFAULT 0');
    await addColumn('price_history', 'changed_at', 'TIMESTAMPTZ NOT NULL DEFAULT NOW()');
    // Aucune ligne n'a pu être écrite dans la version ecb27c1 (l'INSERT
    // échouait toujours), mais on convertit sans rien jeter au cas où.
    for (const col of ['old_price', 'new_price']) {
      const t = await columnType('price_history', col);
      if (t && t !== 'integer')
        await q(`ALTER TABLE price_history ALTER COLUMN ${col} TYPE INTEGER USING round(${col})::integer`);
    }
    const t = await columnType('price_history', 'changed_by');
    if (t && t !== 'integer')
      await q(`ALTER TABLE price_history ALTER COLUMN changed_by TYPE INTEGER
               USING NULLIF(regexp_replace(changed_by::text, '\\D', '', 'g'), '')::integer`);
  }

  // ── Données initiales (base vierge uniquement) ───────────────
  // Comptes initiaux. Les mots de passe par défaut (0000, 2345, 1234) sont
  // publics (README) : sur une installation en ligne, n'importe qui pourrait
  // prendre le compte gérant avant le vrai gérant. En production, on exige
  // donc INITIAL_ADMIN_PASSWORD et on ne crée que le compte gérant.
  const hasUsers = await q1('SELECT 1 FROM users LIMIT 1');
  if (!hasUsers) {
    const adminPwd = process.env.INITIAL_ADMIN_PASSWORD;
    let seed;
    if (adminPwd) {
      if (adminPwd.length < 10) throw new Error('INITIAL_ADMIN_PASSWORD : 10 caractères minimum');
      seed = [['gerant', 'Gérant', 'gerant', adminPwd]];
    } else if (IS_PROD) {
      throw new Error('Base vierge : définir INITIAL_ADMIN_PASSWORD pour créer le compte gérant');
    } else {
      seed = [['gerant','Gérant','gerant','0000'],['superviseur','Superviseur','superviseur','2345'],['caissier','Caissier','caissier','1234']];
    }
    for (const [u, n, r, p] of seed) {
      await q('INSERT INTO users(username,name,role,pwd) VALUES($1,$2,$3,$4) ON CONFLICT (username) DO NOTHING', [u, n, r, await hashPwd(p)]);
    }
  }

  const hasCatalog = await q1('SELECT 1 FROM catalog LIMIT 1');
  if (!hasCatalog) {
    // Grille officielle (voir src/catalogSeed.js), catégorie « Divers » comme en prod.
    for (const [n, p, pe, i] of require('./catalogSeed')) await q('INSERT INTO catalog(name,price,price_express,icon,category) VALUES($1,$2,$3,$4,$5)', [n, p, pe, i, 'Divers']);
  }

  // P4.1 — dépenses. `day` = date locale de la boutique (comme orders.day).
  // Une dépense supprimée n'est pas effacée : on garde qui l'a annulée et
  // quand, pour que la caisse reste vérifiable.
  if (await createTable('expenses', `CREATE TABLE expenses(
    id SERIAL PRIMARY KEY, day TEXT NOT NULL,
    category TEXT NOT NULL, label TEXT NOT NULL,
    amount INTEGER NOT NULL CHECK(amount > 0),
    method TEXT NOT NULL CHECK(method IN ('Espèces','Mobile Money','Virement')),
    created_at TEXT NOT NULL, created_by TEXT NOT NULL,
    deleted_at TEXT, deleted_by TEXT
  )`)) await q('CREATE INDEX ix_expenses_day ON expenses(day)');

  // P4.0 — clôtures du jour : une par jour, jamais modifiée. Chaque paiement
  // et chaque dépense est rattaché à une seule clôture (closing_day).
  // Mode hors ligne, saisies ajoutées en décembre 2026 : dépense et crédit
  // d'abonnement saisis sans Internet, rejoués une seule fois.
  await addColumn('expenses', 'client_uuid', 'TEXT UNIQUE');
  if (await createTable('subscription_uses', `CREATE TABLE subscription_uses(
    client_uuid TEXT PRIMARY KEY,
    subscription_id INTEGER NOT NULL REFERENCES subscriptions(id),
    quantity INTEGER NOT NULL,
    used_at TEXT NOT NULL,
    used_by TEXT
  )`)) await q('ALTER TABLE subscription_uses ENABLE ROW LEVEL SECURITY');

  await createTable('cash_closings', `CREATE TABLE cash_closings(
    id SERIAL PRIMARY KEY, day TEXT NOT NULL UNIQUE,
    expected_cash INTEGER NOT NULL, counted_cash INTEGER NOT NULL CHECK(counted_cash >= 0),
    diff INTEGER NOT NULL, cash_in INTEGER NOT NULL DEFAULT 0, momo INTEGER NOT NULL DEFAULT 0,
    expenses_cash INTEGER NOT NULL DEFAULT 0, late_n INTEGER NOT NULL DEFAULT 0, late_cash INTEGER NOT NULL DEFAULT 0,
    note TEXT DEFAULT '', report TEXT, created_at TEXT NOT NULL, created_by TEXT NOT NULL
  )`);
  await addColumn('payments', 'closing_day', 'TEXT');
  // Paiement saisi après coup (coupure de courant, hors ligne) : created_at = heure
  // réelle du paiement, entered_at = heure de la saisie dans l'appli.
  await addColumn('payments', 'entered_at', 'TEXT');
  await addColumn('expenses', 'closing_day', 'TEXT');
  await createIndex('ix_payments_open', 'payments', 'closing_day');
  // Lectures par commande et par client (fiche commande, listes, créances).
  await createIndex('ix_payments_order', 'payments', 'order_id');
  await createIndex('ix_status_history_order', 'status_history', 'order_id');
  await createIndex('ix_orders_client', 'orders', 'client_id');

  // Versements : espèces sorties de la caisse (dépôt en banque, remise au
  // gérant…). Ils sont pris sur l'argent déjà clôturé : solde en caisse =
  // Σ espèces comptées aux clôtures − Σ versements + ce qui n'est pas encore
  // clôturé. Un versement annulé reste en base (qui, quand).
  if (await createTable('cash_deposits', `CREATE TABLE cash_deposits(
    id SERIAL PRIMARY KEY, day TEXT NOT NULL,
    amount INTEGER NOT NULL CHECK(amount > 0),
    destination TEXT NOT NULL, reference TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL, created_by TEXT NOT NULL,
    deleted_at TEXT, deleted_by TEXT
  )`)) await q('CREATE INDEX ix_deposits_day ON cash_deposits(day)');

  // Bordereau de versement : chaque clôture porte une référence imprimée sur
  // son bordereau (CL-AAMMJJ-XXX). Le superviseur ou le gérant la saisit en
  // recevant l'argent : le versement est rattaché à cette clôture, une seule fois.
  await addColumn('cash_closings', 'reference', 'TEXT');
  await q(`UPDATE cash_closings SET reference = 'CL-' || substr(regexp_replace(day, '[^0-9]', '', 'g'), 3, 6) || '-' || translate(upper(substr(md5(id::text || day), 1, 3)), '01', 'XZ')
    WHERE reference IS NULL`);
  await addColumn('cash_deposits', 'closing_id', 'INTEGER REFERENCES cash_closings(id)');
  if (!(await indexExists('ux_deposits_closing'))) {
    await q('CREATE UNIQUE INDEX ux_deposits_closing ON cash_deposits(closing_id) WHERE deleted_at IS NULL AND closing_id IS NOT NULL');
  }

  // P4.8 — relances des commandes prêtes non retirées (WhatsApp ou notification).
  if (await createTable('order_reminders', `CREATE TABLE order_reminders(
    id SERIAL PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id),
    channel TEXT NOT NULL CHECK(channel IN ('push','whatsapp')),
    created_at TEXT NOT NULL, created_by TEXT NOT NULL
  )`)) await q('CREATE INDEX ix_reminders_order ON order_reminders(order_id)');

  // Anti-bruteforce partagé entre instances (voir src/loginAttempts.js).
  // RLS activée sans policy, comme les autres tables : seul le rôle
  // applicatif (propriétaire) y accède, pas l'API publique de Supabase.
  if (await createTable('login_attempts', `CREATE TABLE login_attempts(
    key TEXT PRIMARY KEY,
    fails INTEGER NOT NULL DEFAULT 0,
    blocked_until TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`)) await q('ALTER TABLE login_attempts ENABLE ROW LEVEL SECURITY');

  // Espace client (/client/<jeton>) : chaque client a un lien personnel et
  // permanent, envoyé par WhatsApp depuis la caisse à son premier passage.
  // Le jeton (long, aléatoire) est le secret ; à la première ouverture le
  // client confirme son numéro. Le gérant peut régénérer ou révoquer le lien.
  await addColumn('clients', 'portal_token', 'TEXT UNIQUE');

  // Abonnements Web Push de l'espace client, rattachés à un numéro
  // (9 derniers chiffres, voir src/portal.js) et non à une fiche client :
  // un même numéro peut avoir plusieurs fiches (variantes du nom).
  if (await createTable('push_subscriptions', `CREATE TABLE push_subscriptions(
    id SERIAL PRIMARY KEY, phone_key TEXT NOT NULL,
    endpoint TEXT UNIQUE NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(), last_ok_at TIMESTAMPTZ
  )`)) await q('CREATE INDEX ix_push_phone ON push_subscriptions(phone_key)');

  // Dettes antérieures (cahiers papier d'avant l'application). Une dette est
  // une commande « kind = 'dette' » déjà livrée, payée à crédit : elle entre
  // dans les créances, se règle par la caisse comme une commande, mais reste
  // hors du chiffre d'affaires (gagné avant l'application). Colonnes ajoutées
  // sans rien modifier des commandes existantes (toutes « commande »).
  await addColumn('orders', 'kind', "TEXT NOT NULL DEFAULT 'commande'");
  await addColumn('orders', 'debt_note', 'TEXT');

  // Repassage seul (voir SERVICES dans src/config.js). Colonnes ajoutées avec
  // une valeur par défaut : les commandes existantes restent « nettoyage ».
  await addColumn('orders', 'service', "TEXT NOT NULL DEFAULT 'nettoyage' CHECK(service IN ('nettoyage','repassage'))");
  await addColumn('orders', 'stained', 'BOOLEAN NOT NULL DEFAULT false');
  await addColumn('orders', 'stage', "TEXT CHECK(stage IN ('detachage','repassage'))");
  // Tarifs du repassage par taille, créés une seule fois et à 0 F : le gérant
  // fixe les prix dans le Catalogue (une commande refuse un article à 0 F).
  // Supprimés ou renommés ensuite, ils ne reviennent pas.
  if (!(await q1("SELECT 1 FROM settings WHERE key='ironing_seeded'"))) {
    if (!(await q1("SELECT 1 FROM catalog WHERE category='Repassage' LIMIT 1"))) {
      for (const [n, i] of IRONING_SEED)
        await q("INSERT INTO catalog(name,price,price_express,icon,category) VALUES($1,0,0,$2,'Repassage')", [n, i]);
    }
    await q("INSERT INTO settings(key,value) VALUES('ironing_seeded','1') ON CONFLICT(key) DO NOTHING");
  }

  // Supabase expose le schéma public par son API REST (clé anon). RLS sans
  // policy = aucune ligne visible par cette API (mots de passe hachés,
  // clients…). Le rôle applicatif, propriétaire des tables, n'est pas
  // concerné. Lecture du catalogue d'abord : aucun DDL si c'est déjà fait.
  const noRls = await qAll(`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = current_schema() AND c.relkind = 'r' AND NOT c.relrowsecurity
      AND pg_get_userbyid(c.relowner) = current_user AND c.relname = ANY($1)`, [APP_TABLES]);
  for (const { relname } of noRls) await q(`ALTER TABLE ${relname} ENABLE ROW LEVEL SECURITY`);

  // Impression (P4.3) : l'A6 n'est plus proposé (formats : A4, A5, ticket
  // 80 mm). La facture, jusqu'ici en A6 par défaut, passe en A4 ; le bon a
  // désormais son propre format (A5). Fait une seule fois, au premier
  // démarrage de cette version (avant que print_layout n'existe).
  if (!(await q1("SELECT 1 FROM settings WHERE key='print_layout'"))) {
    await q("UPDATE settings SET value='A4' WHERE key='invoice_format' AND value NOT IN ('A4','A6','A5','T80')");
    await q("INSERT INTO settings(key,value) VALUES('print_layout',$1) ON CONFLICT(key) DO NOTHING",
      [JSON.stringify(DEFAULT_LAYOUT)]);
  }

  // Facture émise dès le premier encaissement (avant : seulement au retrait).
  // invoiced_at = date d'émission ; portal_sent_at = lien de suivi envoyé au client.
  await addColumn('orders', 'invoiced_at', 'TEXT');
  await addColumn('clients', 'portal_sent_at', 'TEXT');
  await createIndex('ix_orders_client', 'orders', 'client_id');
  if (await q1('SELECT 1 FROM settings WHERE key=$1', ['invoice_seq'])
      && !(await q1("SELECT 1 FROM settings WHERE key='backfill_20261204'"))) {
    await backfill20261204();
  }

  const DEFAULTS = { shop_name:'Light Pressing', shop_address:'Kribi, Dombe après La scierie MMG', shop_phone:'+237 6 89 42 37 71', shop_niu:'', shop_rccm:'', shop_email:'',
    kilo_price:'700', default_delay:'2', invoice_seq:'1', order_seq:'0', debt_seq:'0',
    max_discount_percent:'100',
    invoice_format:'A6', invoice_logo:'', invoice_header:'', invoice_footer:'Merci de votre confiance !' };
  for (const [k, v] of Object.entries(DEFAULTS))
    await q('INSERT INTO settings(key,value) VALUES($1,$2) ON CONFLICT(key) DO NOTHING', [k, v]);
}

/* Rattrapage du 2026-12-04 (une seule fois, dans une transaction) :
   1. factures déjà émises : date d'émission = date de retrait ;
   2. commandes déjà encaissées sans facture : facture créée, numérotée dans
      l'ordre du premier paiement, datée de ce paiement. */
async function backfill20261204() {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query('UPDATE orders SET invoiced_at = delivered_at WHERE invoice_no IS NOT NULL AND invoiced_at IS NULL');
    const todo = (await c.query(`SELECT o.id, MIN(p.created_at) first_pay FROM orders o JOIN payments p ON p.order_id = o.id
      WHERE o.invoice_no IS NULL AND o.status <> 'annule' GROUP BY o.id HAVING SUM(p.amount) > 0
      ORDER BY MIN(p.created_at), o.id`)).rows;
    for (const o of todo) {
      const r = (await c.query("UPDATE settings SET value = (CAST(value AS INTEGER)+1)::TEXT WHERE key='invoice_seq' RETURNING value")).rows[0];
      await c.query('UPDATE orders SET invoice_no=$1, invoiced_at=$2 WHERE id=$3',
        ['FAC-' + String(parseInt(r.value)).padStart(5, '0'), o.first_pay, o.id]);
    }
    await c.query("INSERT INTO settings(key,value) VALUES('backfill_20261204',$1) ON CONFLICT(key) DO NOTHING",
      [JSON.stringify({ at: new Date().toISOString(), invoices: todo.length })]);
    await c.query('COMMIT');
    if (todo.length) console.log(`[migration] ${todo.length} facture(s) créée(s) pour des commandes déjà encaissées`);
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { c.release(); }
}

module.exports = { pool, q, q1, qAll, initDB, SCHEMA_SIG, dbTiming };
