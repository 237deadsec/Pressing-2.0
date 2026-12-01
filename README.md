# PressingPro (Light Pressing)

Logiciel de caisse et de gestion pour un pressing, utilisé par la boutique Light Pressing à Kribi (Cameroun). Montants en FCFA, paiements en Espèces, Mobile Money ou Crédit.

## Ce que fait l'application

- **Commandes** à l'article (tarif normal ou express) ou au kilo, remises motivées, cycle `déposé → traitement → prêt → livré` (ou annulé). Facture numérotée à la livraison.
- **Paiements** partiels, acomptes et **créances** (ventes à crédit).
- **Clients**, **abonnements** (forfaits de N articles), **catalogue** par catégorie avec historique des prix.
- **Statistiques**, rapports en PDF, Excel et Word, alertes de commandes en retard.
- **Clôture du jour** : caisse comptée, écart justifié, rapport de la journée figé (`/api/cash`).
- **Linge prêt à retirer** : relance WhatsApp ou notification, relance automatique (`/api/reminders`).
- **Sauvegarde quotidienne** chiffrée par GitHub Actions ([docs/SAUVEGARDE.md](docs/SAUVEGARDE.md)).
- **Journal d'activité**, sauvegarde JSON, paramètres (logo, format de facture).
- **Rôles** `caissier`, `superviseur`, `gerant`, avec permissions fines par module (modifiables par le gérant), appliquées par le serveur.
- Toutes les tables ont la RLS activée sans policy : l'API REST publique de Supabase n'en lit aucune ligne.
- **Page publique de suivi** pour le client : `/suivi/:token`.
- **PWA** installable avec page hors ligne.

## Stack

| Élément | Choix |
|---|---|
| Serveur | Node.js ≥ 18, Express 4 |
| Base | PostgreSQL (Supabase en production d'après l'historique) via `pg` |
| Front | SPA en JavaScript pur dans `public/`, sans framework ni étape de build |
| Auth | Mots de passe scrypt, cookie HttpOnly signé HMAC, valable 12 h |
| Hébergement | Vercel (fonction serverless, voir `vercel.json`) |

Il n'y a pas d'outil de migration : le schéma est créé ou complété au démarrage par `initDB()` (`src/db.js`). Un test de fumée (`test/smoke.test.js`) tourne en CI sur PostgreSQL 16, sur une base vierge et sur une copie du schéma de production.

## Structure

```
server.js            Configuration Express, routes PWA/SPA, démarrage
src/config.js        Constantes, rôles, permissions par défaut
src/db.js            Pool PostgreSQL et initDB() (schéma + données initiales)
src/auth.js          Hachage des mots de passe et jetons de session
src/middleware.js    auth(rôle|permission), IP du client
src/loginAttempts.js Anti-bruteforce stocké en base
src/helpers.js       Paramètres, journal, numérotation commandes et factures
src/routes/*.js      15 routeurs (orders, payments, clients, catalog, ...)
public/              SPA (index.html, app.js), suivi.html, service worker, manifest
```

## Variables d'environnement

| Variable | Obligatoire | Rôle |
|---|---|---|
| `DATABASE_URL` | **Oui** | Chaîne de connexion PostgreSQL. Le processus s'arrête si elle manque. SSL activé automatiquement si l'URL contient `supabase` ou `sslmode=require`. |
| `SESSION_SECRET` | **Oui en production** | Clé de signature des cookies de session. En production (Vercel, ou `NODE_ENV=production`), le serveur refuse de démarrer sans elle. En local, une valeur aléatoire est générée à chaque démarrage (sessions perdues au redémarrage). Générer avec `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. |
| `INITIAL_ADMIN_PASSWORD` | **Oui pour une base vierge en production** | Mot de passe (10 caractères minimum) du seul compte créé sur une base vierge : `gerant`, avec changement imposé à la première connexion. Sans elle, en production, l'initialisation échoue plutôt que de créer des comptes aux mots de passe publics. Inutile une fois la base remplie. |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | Non | Clés des notifications push de l'espace client (`/client/`). Sans elles, l'espace client fonctionne mais sans notifications. Générer une fois avec `npx web-push generate-vapid-keys` ; ne jamais les changer ensuite (tous les abonnements seraient perdus). |
| `VAPID_SUBJECT` | Non | Contact pour les services push (`mailto:…` ou `https://…`). Par défaut : l'URL de production Vercel. |
| `APP_TZ` | Non | Fuseau horaire de la boutique pour dater les commandes et les statistiques. Défaut `Africa/Douala` (UTC+1). Les serveurs Vercel tournent en UTC. |
| `PORT` | Non | Port d'écoute en local. Défaut `3000`. Ignoré sur Vercel. |
| `VERCEL` | Non | Définie automatiquement par Vercel. Si présente, l'app est exportée au lieu d'écouter sur un port, et le schéma est initialisé à la première requête `/api`. |

Aucun fichier `.env` n'est chargé automatiquement (pas de `dotenv`). En local, exporte les variables dans le shell ou utilise `node --env-file=.env server.js` (Node ≥ 20.6).

## Lancer en local

```bash
npm install
export DATABASE_URL="postgres://user:motdepasse@localhost:5432/pressing"
export SESSION_SECRET="$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")"
npm run dev        # redémarre à chaque modification (node --watch)
# ou
npm start
```

Puis ouvrir http://localhost:3000. Le serveur affiche aussi son adresse sur le réseau local, pour les postes de caisse de la boutique.

**Comptes initiaux.** Ils sont créés seulement si la table `users` est vide. En local : `gerant` / `0000`, `superviseur` / `2345`, `caissier` / `1234`. En production : seulement `gerant`, avec le mot de passe `INITIAL_ADMIN_PASSWORD`. Dans les deux cas, le serveur refuse toute action (sauf changer le mot de passe) tant que le mot de passe initial n'a pas été changé.

## Tests

```bash
TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres npm test
```

`TEST_DATABASE_URL` doit pointer vers une base d'administration : chaque scénario crée puis supprime sa propre base jetable. La CI GitHub Actions (`.github/workflows/ci.yml`) lance le même test.

Tests dans un vrai navigateur (Playwright, dossier `test/e2e/`) : navigation entre les onglets (une seule vue affichée à la fois), échappement de toutes les données saisies (aucun HTML ni script exécuté, application et page de suivi) et parcours complets (commandes, paiements, clients, catalogue, abonnements, utilisateurs, paramètres, rapports, droits du caissier).

```bash
npx playwright install chromium   # une seule fois
TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres npm run test:e2e
```

Le serveur de test recrée la base `pressing_e2e` à chaque lancement.

## Déployer sur Vercel

1. Importer le dépôt dans Vercel. `vercel.json` envoie toutes les requêtes vers `server.js` (`@vercel/node`), embarque `public/**` et place la fonction à Paris (`cdg1`), près de la base Supabase (`eu-west-3`).
2. Définir `DATABASE_URL`, `SESSION_SECRET` et, pour une base vierge, `INITIAL_ADMIN_PASSWORD` dans Project Settings → Environment Variables (Production et Preview).
3. Déployer. Attention : au premier appel `/api`, `initDB()` complète le schéma de la base visée. Un déploiement Preview qui partage le `DATABASE_URL` de production modifie donc la base de production. Vérifier ensuite `GET /api/health`, qui doit renvoyer `{"status":"ok"}`.

Limites connues du mode serverless :
- Les permissions personnalisées sont relues en base au plus toutes les 10 secondes par instance (`PERMISSIONS_TTL_MS`) : une modification met jusqu'à 10 s à s'appliquer partout.
- L'anti-bruteforce (5 échecs en 15 min → blocage 5 min, par IP et par nom d'utilisateur) est stocké dans la table `login_attempts`, partagée par toutes les instances. Sur Vercel, l'IP vient de l'en-tête `x-vercel-forwarded-for`.
- `initDB()` tourne à chaque démarrage à froid, mais ne lance aucun DDL quand le schéma est à jour. En production, le rôle applicatif doit être propriétaire de toutes les tables du schéma `public` (sinon tout `ALTER TABLE` échoue).
- Les fichiers statiques sont lus en mémoire par `server.js` (contournement de P3.4), pas servis par le CDN.

## Déployer sur un serveur classique

`npm start` suffit derrière un reverse proxy (NGINX, Cloudflare Tunnel). `trust proxy` est déjà configuré pour les adresses locales. La description du paquet mentionne Docker, mais **aucun Dockerfile n'existe** dans le dépôt.

## API utile

- `GET /api/health` : test de connexion à la base, public.
- `GET /api/backup` : export JSON de toutes les tables, abonnements, historique des prix et journal compris (permission `backup.create`).

## Sécurité

Audits dans [docs/audits/](docs/audits/) : rapport, catégories vérifiées, registre des passes, index des failles (`findings.jsonl`). Chaque faille corrigée a un test qui la reproduit et un test « garde » du chemin normal (`test/smoke.test.js`, bloc « audit de sécurité »).

## Feuille de route

Voir [ROADMAP.md](ROADMAP.md).


## Espace client (`/client/`)

Chaque client avec un numéro a un **lien personnel permanent** (`/client/<jeton>`), créé à son premier dépôt. La caisse l'envoie par WhatsApp (bouton sur la fiche client et sur le bon). À la première ouverture sur un téléphone, le client confirme son numéro ; il reste ensuite connecté 90 jours. Il voit ses commandes, chaque étape (déposé, en traitement, prêt, retiré), le montant restant à payer, et reçoit une notification à chaque changement de statut.

- **Installation** : Android et PC (Chrome, Edge) proposent « Installer ». iPhone : Safari → Partager → « Sur l'écran d'accueil ».
- **Notifications sur iPhone** : seulement si l'application est installée sur l'écran d'accueil (iOS 16.4 et plus). Sinon, la page se met à jour toute seule quand elle est ouverte, et le lien WhatsApp reste le canal de secours.
- **Sécurité** : le jeton (24 caractères aléatoires) est le secret ; le numéro sert de confirmation (5 erreurs = lien bloqué 5 minutes). Sur la fiche client, « Nouveau lien » invalide l'ancien et déconnecte tous les appareils ; « Révoquer » coupe l'accès et les notifications.
