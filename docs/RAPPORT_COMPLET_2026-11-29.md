> **Note (29/11/2026)** : document fourni par Obam, versionné tel quel. Plusieurs points sont dépassés (hébergement, tests, CI, schéma de la base). La version à jour et vérifiée est [ROADMAP.md](../ROADMAP.md).

# PRESSING PRO MANAGER — RAPPORT COMPLET DU PROJET

**Application de gestion professionnelle du pressing**  
**Light Pressing — GLC SARL, Kribi, Cameroun**  
**Date du rapport : 29 novembre 2026**

---

## TABLE DES MATIÈRES

1. [Présentation générale](#1-présentation-générale)
2. [Cahier de charge fonctionnel](#2-cahier-de-charge-fonctionnel)
3. [Architecture technique](#3-architecture-technique)
4. [Schéma de la base de données](#4-schéma-de-la-base-de-données)
5. [État des fonctionnalités](#5-état-des-fonctionnalités)
6. [Historique du développement](#6-historique-du-développement)
7. [Problèmes connus et dettes techniques](#7-problèmes-connus-et-dettes-techniques)
8. [Roadmap — Travail restant](#8-roadmap--travail-restant)
9. [Annexes](#9-annexes)

---

## 1. PRÉSENTATION GÉNÉRALE

### 1.1 Contexte

Pressing Pro Manager est une application SaaS de gestion complète d'un pressing professionnel, développée pour **Light Pressing**, activité de **GLC SARL** à Kribi, Cameroun. L'application couvre l'ensemble du cycle opérationnel : réception du linge, traitement, suivi des commandes, encaissements, gestion des clients et abonnements, reporting financier et administration.

### 1.2 Objectifs

- Digitaliser l'intégralité des opérations du pressing
- Fournir un tableau de bord temps réel aux gestionnaires
- Assurer la traçabilité des commandes (du dépôt à la livraison)
- Gérer la tarification, les paiements (y compris partiels) et les créances
- Offrir un suivi client par lien WhatsApp (tracking public)
- Fonctionner en mode hors-ligne (PWA)
- Être déployable à la fois sur Vercel (cloud) et sur NAS QNAP (local Docker)

### 1.3 Utilisateurs cibles

| Rôle | Description | Niveau d'accès |
|------|-------------|----------------|
| **Caissier** | Opérations courantes (commandes, encaissements) | Limité — 23 permissions granulaires |
| **Superviseur** | Gestion étendue + annulation de commandes | Intermédiaire |
| **Gérant** | Administration complète, paramètres, rapports | Accès total |

### 1.4 Données de référence

| Élément | Valeur |
|---------|--------|
| URL production | https://pressingpro-theta.vercel.app/ |
| Dépôt GitHub | github.com/237deadsec/Pressing-2.0 |
| Projet Supabase | obsnhydoxqndchafmbkw |
| Utilisateur DB | ppro_app |
| Projet Vercel | prj_yetO8Z2p2Zdsd6QGC9KdpkLkrrOt |
| Devise | FCFA (entiers, sans décimales) |
| Imprimante | Epson LQ590 matricielle (formats 80mm / A4 / A5 / A6) |
| Langue | Français |

---

## 2. CAHIER DE CHARGE FONCTIONNEL

### 2.1 Module A — Gestion des clients

| Fonctionnalité | Spécification |
|----------------|---------------|
| Enregistrement client | Nom, téléphone, adresse, notes |
| Modification client | Édition de toutes les informations |
| Historique commandes | Consultation par fiche client |
| Suivi des paiements | Soldes, créances, paiements partiels |
| Profil client détaillé | Vue complète avec statistiques et historique |
| Clients abonnés | Lien vers le module abonnements |

### 2.2 Module B — Catalogue et articles

| Fonctionnalité | Spécification |
|----------------|---------------|
| Catalogue tarifaire | Articles avec nom, prix normal, prix express, catégorie |
| Catégorisation | Vêtements homme/femme/enfant, linge de maison, spéciaux, etc. |
| Historique des prix | Traçabilité de chaque modification de tarif (table price_history) |
| Lavage au kilo | Support des articles au poids |
| 18+ articles de base | Catalogue initial prédéfini |

### 2.3 Module C — Commandes et prestations

| Fonctionnalité | Spécification |
|----------------|---------------|
| Création de commande | Sélection client, ajout articles (panier), calcul automatique |
| Pipeline de statuts | `déposé` → `traitement` → `prêt` → `livré` |
| Annulation | Réservée au superviseur et gérant uniquement |
| Numérotation | Format PPM-YYYYMMDD-XXX |
| Token de suivi | Lien public WhatsApp `/suivi/:token` |
| Délais | Date de retrait prévue, alertes de retard |
| Historique statuts | Table status_history pour traçabilité complète |
| Édition commande | Modification d'une commande existante (restrictions par statut) |
| Impression ticket | Formats 80mm / A4 / A5 / A6, Epson LQ590 |

### 2.4 Module D — Abonnements

| Fonctionnalité | Spécification |
|----------------|---------------|
| Création d'abonnement | Lié à un client, avec montant et nombre de pièces |
| Types de formules | Configurables (nombre de pièces, durée) |
| Suivi consommation | Pièces restantes, historique d'utilisation |
| Statut | actif / expiré / suspendu |
| Renouvellement | Réactivation ou nouvelle souscription |
| Alertes expiration | Notification avant expiration |

### 2.5 Module E — Tarification

| Fonctionnalité | Spécification |
|----------------|---------------|
| Prix par article | Normal et express |
| Prix par catégorie | Regroupement tarifaire |
| Historique des changements | Table price_history (qui a changé, quand, ancien/nouveau prix) |
| Tarifs personnalisés | Possibilité de prix spéciaux par client (prévu) |

### 2.6 Module F — Gestion financière

| Fonctionnalité | Spécification |
|----------------|---------------|
| Encaissements | Espèces, Mobile Money, Crédit |
| Paiements partiels | Plusieurs paiements par commande |
| Créances | Vue dédiée des soldes impayés |
| Tableau de bord financier | CA quotidien/mensuel, statistiques |
| Export rapports | PDF/Excel des données financières |
| Dépenses | Table dédiée (non encore créée — prévu) |

### 2.7 Module G — Gestion opérationnelle

| Fonctionnalité | Spécification |
|----------------|---------------|
| Suivi traitement | Statuts du pipeline par commande |
| Alertes retards | Commandes en retard signalées visuellement |
| Commandes en cours | Vue filtrée des commandes actives |
| Organisation tâches | Par statut et priorité |

### 2.8 Module H — Administration et sécurité

| Fonctionnalité | Spécification |
|----------------|---------------|
| Gestion utilisateurs | CRUD complet, attribution de rôles |
| Rôles et permissions | 3 rôles, 23 permissions granulaires sur 10 modules |
| Journal d'activité | Table activity_log avec horodatage |
| Paramètres globaux | 13 clés dans table settings |
| Authentification | scrypt + HMAC, cookies HttpOnly |
| RLS | Activé sur les 10 tables (bypass par ppro_app) |
| CSP Headers | Protection contre injection |
| Rate limiting | Protection contre abus |

### 2.9 Module I — Interface et expérience utilisateur

| Fonctionnalité | Spécification |
|----------------|---------------|
| Thème | Glassmorphism dark mode |
| Responsive | Desktop, tablette, mobile |
| PWA | Service worker, cache-first, page hors-ligne |
| Animations | 13 types (transitions, modales, toast, ripple, stagger…) |
| Navigation SPA | Routage par `nav()`, 8 pages |

---

## 3. ARCHITECTURE TECHNIQUE

### 3.1 Stack technologique

| Couche | Technologie | Version |
|--------|------------|---------|
| Frontend | Vanilla JavaScript ES6+ (SPA) | — |
| Backend | Node.js + Express | Node ≥18, Express ^4.21 |
| Base de données | PostgreSQL (via Supabase) | — |
| ORM / Driver | pg (node-postgres) | ^8.13 |
| Auth | Custom (scrypt + HMAC + cookies HttpOnly) | — |
| Hébergement actuel | Vercel (serverless) | — |
| Hébergement cible | Docker + PostgreSQL sur QNAP TS-462 | Prévu |
| PWA | Service Worker + Manifest | — |

### 3.2 Architecture de déploiement

```
┌─────────────┐     HTTPS      ┌──────────────────┐    TCP/SSL    ┌─────────────────────┐
│  Navigateur  │ ◄────────────► │ Vercel Serverless │ ◄──────────► │ Supabase PostgreSQL  │
│  (SPA + SW)  │                │   (Node/Express)  │              │  (10 tables + RLS)   │
└─────────────┘                └──────────────────┘              └─────────────────────┘
```

**Déploiement cible (Kribi) :**
```
┌─────────────┐     LAN/WiFi    ┌────────────────────────────┐
│  Navigateur  │ ◄─────────────► │ QNAP TS-462 (Docker)       │
│  (SPA + SW)  │                 │  ├─ Container Node/Express  │
└─────────────┘                 │  └─ Container PostgreSQL    │
                                └────────────────────────────┘
```

### 3.3 Structure du code (après modularisation P3.6)

```
/
├── server.js                  # Point d'entrée (199 lignes)
├── src/
│   ├── config.js              # Variables d'environnement
│   ├── db.js                  # Pool PostgreSQL
│   ├── auth.js                # Fonctions d'authentification
│   ├── helpers.js             # Utilitaires (numéros, tokens)
│   ├── middleware.js           # requireAuth, requireRole, rateLimiter
│   ├── routes/
│   │   ├── auth.js            # POST /api/login, /api/logout, GET /api/me
│   │   ├── clients.js         # CRUD /api/clients
│   │   ├── catalog.js         # CRUD /api/catalog + price-history
│   │   ├── orders.js          # CRUD /api/orders + status transitions
│   │   ├── payments.js        # CRUD /api/payments
│   │   ├── settings.js        # GET/PUT /api/settings
│   │   ├── users.js           # CRUD /api/users
│   │   ├── reports.js         # GET /api/reports/*
│   │   ├── subscriptions.js   # CRUD /api/subscriptions
│   │   ├── activity-log.js    # GET /api/activity-log
│   │   ├── permissions.js     # GET/PUT /api/permissions
│   │   ├── tracking.js        # GET /suivi/:token (public)
│   │   ├── health.js          # GET /api/health
│   │   ├── pwa.js             # manifest.json, sw.js, offline.html
│   │   └── spa.js             # Fallback SPA (index.html)
├── public/
│   ├── index.html
│   ├── app.js                 # SPA frontend (~77 KB, 15 sections)
│   ├── style.css              # Glassmorphism dark theme
│   ├── manifest.json          # PWA manifest
│   ├── sw.js                  # Service worker
│   ├── offline.html           # Page hors-ligne
│   └── icons/                 # Icônes PWA
├── package.json
├── vercel.json                # Configuration Vercel
└── .env                       # Variables d'environnement (non versionné)
```

### 3.4 Routes API (18 endpoints)

| Méthode | Route | Auth | Description |
|---------|-------|------|-------------|
| POST | /api/login | Non | Connexion |
| POST | /api/logout | Oui | Déconnexion |
| GET | /api/me | Oui | Utilisateur courant |
| GET/POST | /api/clients | Oui | Liste / Créer client |
| PUT/DELETE | /api/clients/:id | Oui | Modifier / Supprimer client |
| GET/POST | /api/catalog | Oui | Liste / Créer article |
| PUT/DELETE | /api/catalog/:id | Oui | Modifier / Supprimer article |
| GET | /api/catalog/:id/price-history | Oui | Historique prix |
| GET/POST | /api/orders | Oui | Liste / Créer commande |
| PUT | /api/orders/:id | Oui | Modifier commande |
| PATCH | /api/orders/:id/status | Oui | Changer statut |
| GET/POST | /api/payments | Oui | Liste / Créer paiement |
| GET/PUT | /api/settings | Oui (gérant) | Paramètres |
| GET/POST | /api/users | Oui (gérant) | Gestion utilisateurs |
| GET | /api/reports/* | Oui | Rapports financiers |
| GET/POST | /api/subscriptions | Oui | Abonnements |
| GET | /api/activity-log | Oui | Journal d'activité |
| GET/PUT | /api/permissions | Oui (gérant) | Permissions |
| GET | /suivi/:token | Non | Suivi public (WhatsApp) |

### 3.5 Sécurité

| Mesure | Implémentation |
|--------|----------------|
| Authentification | scrypt (hash) + HMAC (vérification), cookies HttpOnly |
| Autorisation | 3 rôles + 23 permissions granulaires |
| RLS PostgreSQL | Activé sur 10/10 tables (ppro_app bypass) |
| XSS | 25 corrections innerHTML → textContent/insertAdjacentHTML |
| CSP | Headers Content-Security-Policy |
| Rate limiting | Limitation de requêtes par IP |
| Secrets | Variables d'environnement côté serveur uniquement |

---

## 4. SCHÉMA DE LA BASE DE DONNÉES

### 4.1 Vue d'ensemble — 10 tables

```
users ──────────┐
                ├──► activity_log
clients ────────┤
                ├──► orders ──────► payments
catalog ────────┤                    status_history
                ├──► price_history
subscriptions ──┘
settings (indépendante)
```

### 4.2 Détail des tables

#### `users` — Utilisateurs du système
| Colonne | Type | Contraintes |
|---------|------|-------------|
| id | SERIAL | PK |
| username | VARCHAR(100) | UNIQUE NOT NULL |
| password_hash | TEXT | NOT NULL |
| role | VARCHAR(20) | CHECK (caissier, superviseur, gerant) |
| permissions | JSONB | DEFAULT '{}' |
| active | BOOLEAN | DEFAULT true |
| created_at | TEXT | — |

#### `clients` — Clients du pressing
| Colonne | Type | Contraintes |
|---------|------|-------------|
| id | SERIAL | PK |
| name | VARCHAR(200) | NOT NULL |
| phone | VARCHAR(50) | — |
| address | TEXT | — |
| notes | TEXT | — |
| created_at | TEXT | — |

#### `catalog` — Articles et tarifs
| Colonne | Type | Contraintes |
|---------|------|-------------|
| id | SERIAL | PK |
| name | VARCHAR(200) | NOT NULL |
| price | INTEGER | NOT NULL (FCFA) |
| price_express | INTEGER | DEFAULT 0 |
| category | VARCHAR(100) | DEFAULT 'Non catégorisé' |
| active | BOOLEAN | DEFAULT true |
| created_at | TEXT | — |

#### `orders` — Commandes
| Colonne | Type | Contraintes |
|---------|------|-------------|
| id | SERIAL | PK |
| order_number | VARCHAR(50) | UNIQUE |
| client_id | INTEGER | FK → clients |
| items | JSONB | NOT NULL (articles de la commande) |
| total | INTEGER | NOT NULL (FCFA) |
| paid | INTEGER | DEFAULT 0 |
| status | VARCHAR(20) | DEFAULT 'déposé' |
| payment_mode | VARCHAR(30) | — |
| is_express | BOOLEAN | DEFAULT false |
| notes | TEXT | — |
| created_by | INTEGER | FK → users |
| created_at | TEXT | — |
| updated_at | TEXT | — |
| pickup_date | TEXT | — |
| delivered_at | TEXT | — |
| cancelled_at | TEXT | — |
| cancelled_by | INTEGER | FK → users |
| cancel_reason | TEXT | — |
| track_token | VARCHAR(20) | UNIQUE |
| subscription_id | INTEGER | FK → subscriptions |
| express_supplement | INTEGER | DEFAULT 0 |
| category_filter | TEXT | — |

#### `payments` — Paiements
| Colonne | Type | Contraintes |
|---------|------|-------------|
| id | SERIAL | PK |
| order_id | INTEGER | FK → orders |
| amount | INTEGER | NOT NULL |
| mode | VARCHAR(30) | NOT NULL |
| created_by | INTEGER | — |
| created_at | TEXT | — |

#### `status_history` — Historique des statuts
| Colonne | Type | Contraintes |
|---------|------|-------------|
| id | SERIAL | PK |
| order_id | INTEGER | FK → orders |
| old_status | VARCHAR(20) | — |
| new_status | VARCHAR(20) | NOT NULL |
| changed_by | INTEGER | FK → users |
| changed_at | TEXT | — |
| notes | TEXT | — |

#### `subscriptions` — Abonnements
| Colonne | Type | Contraintes |
|---------|------|-------------|
| id | SERIAL | PK |
| client_id | INTEGER | FK → clients |
| plan_name | VARCHAR(200) | NOT NULL |
| total_pieces | INTEGER | NOT NULL |
| used_pieces | INTEGER | DEFAULT 0 |
| amount_paid | INTEGER | DEFAULT 0 |
| status | VARCHAR(20) | DEFAULT 'actif' |
| created_at | TEXT | — |
| expires_at | TEXT | — |

#### `activity_log` — Journal d'activité
| Colonne | Type | Contraintes |
|---------|------|-------------|
| id | SERIAL | PK |
| user_id | INTEGER | FK → users |
| username | VARCHAR(100) | — |
| action | VARCHAR(100) | NOT NULL |
| target_type | VARCHAR(50) | — |
| target_id | INTEGER | — |
| details | JSONB | DEFAULT '{}' |
| created_at | TIMESTAMPTZ | DEFAULT now() |

#### `price_history` — Historique des prix
| Colonne | Type | Contraintes |
|---------|------|-------------|
| id | SERIAL | PK |
| catalog_id | INTEGER | FK → catalog ON DELETE CASCADE |
| old_price | INTEGER | — |
| new_price | INTEGER | — |
| old_price_express | INTEGER | — |
| new_price_express | INTEGER | — |
| changed_by | INTEGER | FK → users |
| changed_at | TIMESTAMPTZ | DEFAULT now() |
| **Index** | idx_price_history_catalog_id | — |
| **Index** | idx_price_history_changed_at | — |

#### `settings` — Paramètres globaux
| Colonne | Type | Contraintes |
|---------|------|-------------|
| key | VARCHAR(100) | PK |
| value | JSONB | — |

**13 clés connues :** company_name, company_phone, company_address, company_email, receipt_header, receipt_footer, default_pickup_days, express_supplement_percent, currency, tax_rate, enable_sms, enable_whatsapp, default_payment_mode.

### 4.3 Problèmes structurels identifiés

| Problème | Impact | Recommandation |
|----------|--------|----------------|
| Dates en TEXT | Pas de calculs temporels natifs, tri incertain | Migrer vers TIMESTAMPTZ |
| Pas de table order_items | Requêtes analytiques par article impossibles | Décision architecturale : JSONB conservé volontairement |
| Pas de table expenses | Suivi des dépenses impossible | Créer la table (priorité P4) |
| RLS sans policies | Sécurité dépend uniquement du rôle ppro_app | Acceptable si un seul backend |

---

## 5. ÉTAT DES FONCTIONNALITÉS

### Légende
- ✅ **Terminé** — Fonctionnel et déployé
- 🟡 **Partiel** — Développé mais incomplet ou à améliorer
- ❌ **Non développé** — Reste à faire

### 5.1 Tableau récapitulatif

| # | Fonctionnalité | Statut | Phase | Notes |
|---|----------------|--------|-------|-------|
| A1 | Enregistrement clients | ✅ | P1 | CRUD complet |
| A2 | Profils clients détaillés | ✅ | P1 | Avec historique et statistiques |
| A3 | Historique commandes client | ✅ | P1 | Via profil client |
| A4 | Suivi créances | ✅ | P1 | Vue dédiée |
| B1 | Catalogue tarifaire | ✅ | Initial | CRUD + catégories |
| B2 | Catégorisation articles | ✅ | P2 | 6 catégories |
| B3 | Historique des prix | ✅ | P3.1 | Table price_history + modale UI |
| C1 | Création commandes (panier) | ✅ | Initial | Calcul automatique |
| C2 | Pipeline de statuts | ✅ | Initial | 4 statuts + annulation |
| C3 | Numérotation PPM-YYYYMMDD-XXX | ✅ | Initial | — |
| C4 | Token de suivi WhatsApp | ✅ | Initial | /suivi/:token public |
| C5 | Édition de commande | ✅ | P2 | Restrictions par statut |
| C6 | Alertes commandes en retard | ✅ | P1 | Signalement visuel |
| C7 | Impression tickets | 🟡 | Initial | Fonctionne, formats à affiner |
| D1 | Création abonnements | ✅ | P2 | CRUD complet |
| D2 | Suivi consommation pièces | ✅ | P2 | Compteur pièces restantes |
| D3 | Statuts abonnements | ✅ | P2 | actif/expiré/suspendu |
| D4 | Alertes expiration | 🟡 | P2 | Basique, à renforcer |
| E1 | Tarifs normal/express | ✅ | Initial | — |
| E2 | Historique modifications prix | ✅ | P3.1 | Modale dédiée |
| E3 | Tarifs personnalisés par client | ❌ | — | Prévu |
| F1 | Encaissements multi-modes | ✅ | Initial | Espèces, Mobile Money, Crédit |
| F2 | Paiements partiels | ✅ | Initial | Plusieurs paiements/commande |
| F3 | Tableau de bord financier | ✅ | P1 | CA quotidien/mensuel |
| F4 | Export rapports PDF/Excel | ✅ | P2 | — |
| F5 | Gestion des dépenses | ❌ | — | Table expenses à créer |
| F6 | Statistiques de rentabilité | ❌ | — | Dépend de F5 |
| G1 | Suivi traitement par statut | ✅ | Initial | — |
| G2 | Vue commandes en cours | ✅ | Initial | Filtres par statut |
| G3 | Suivi des employés | ❌ | — | Prévu |
| H1 | Gestion utilisateurs CRUD | ✅ | Initial | — |
| H2 | 3 rôles (caissier/superviseur/gérant) | ✅ | Initial | — |
| H3 | 23 permissions granulaires | ✅ | P3.2 | 10 modules, UI admin |
| H4 | Journal d'activité | ✅ | P2 | Table activity_log |
| H5 | Paramètres globaux | ✅ | Initial | 13 clés |
| I1 | Glassmorphism dark mode | ✅ | P1 + P3.3 | Contrastes corrigés |
| I2 | Responsive design | ✅ | P1 | Desktop/tablette/mobile |
| I3 | PWA (service worker + offline) | ✅ | P3.4 | Cache-first, page hors-ligne |
| I4 | Animations (13 types) | ✅ | P3.5 | Transitions, modales, toast… |
| I5 | Mode sombre/clair toggle | ❌ | — | Actuellement dark only |
| J1 | Modularisation serveur | ✅ | P3.6 | 20 modules dans src/ |
| J2 | Migration bundler (Vite) | ❌ | P3.7 | Prévu |
| J3 | TypeScript | ❌ | P3.8 | Prévu |
| J4 | Tests automatisés | ❌ | P3.9 | Prévu |
| J5 | CI/CD pipeline | ❌ | P3.10 | Prévu |
| J6 | Docker + PostgreSQL local | ❌ | P3.11 | Prévu pour QNAP |

### 5.2 Résumé statistique

| Catégorie | Total | ✅ Terminé | 🟡 Partiel | ❌ Non fait |
|-----------|-------|-----------|-----------|------------|
| Clients (A) | 4 | 4 | 0 | 0 |
| Catalogue (B) | 3 | 3 | 0 | 0 |
| Commandes (C) | 7 | 6 | 1 | 0 |
| Abonnements (D) | 4 | 3 | 1 | 0 |
| Tarification (E) | 3 | 2 | 0 | 1 |
| Finance (F) | 6 | 4 | 0 | 2 |
| Opérationnel (G) | 3 | 2 | 0 | 1 |
| Administration (H) | 5 | 5 | 0 | 0 |
| Interface (I) | 5 | 4 | 0 | 1 |
| Technique (J) | 6 | 1 | 0 | 5 |
| **TOTAL** | **46** | **34 (74%)** | **2 (4%)** | **10 (22%)** |

---

## 6. HISTORIQUE DU DÉVELOPPEMENT

### 6.1 Chronologie complète

#### Phase P0 — Stabilisation critique (15 novembre 2026)

| Tâche | Description | Statut |
|-------|-------------|--------|
| P0.1 | Récupération et audit des fichiers sources | ✅ |
| P0.2 | Création dépôt GitHub (237deadsec/Pressing-2.0) | ✅ |
| P0.3 | Reformatage app.js (15 sections identifiées, ~29KB → structuré) | ✅ |
| P0.4 | Corrections XSS (16 innerHTML + 9 complémentaires = 25 corrections) | ✅ |
| P0.5 | Correction bug rôle après login (caissier voyait menu gérant) | ✅ |

#### Phase P1 — Fonctionnalités essentielles (15-16 novembre 2026)

| Tâche | Description | Statut |
|-------|-------------|--------|
| P1.1 | Glassmorphism et thème dark professionnel | ✅ |
| P1.2 | Profils clients avec historique détaillé | ✅ |
| P1.3 | Vue créances (clients débiteurs) | ✅ |
| P1.4 | Responsive design (desktop/tablette/mobile) | ✅ |
| P1.5 | Alertes commandes en retard | ✅ |

#### Phase P2 — Améliorations fonctionnelles (16 novembre 2026)

| Tâche | Description | Statut |
|-------|-------------|--------|
| P2.1 | Catégorisation du catalogue (6 catégories) | ✅ |
| P2.2 | Module abonnements complet (CRUD + décompte pièces) | ✅ |
| P2.3 | Export rapports PDF/Excel | ✅ |
| P2.4 | Journal d'activité (table activity_log) | ✅ |
| P2.5 | Édition de commandes existantes | ✅ |
| P2.6 | RLS activé sur toutes les tables | ✅ |

#### Phase P3 — Modernisation et infrastructure (15-23 novembre 2026)

| Tâche | Date | Description | Statut |
|-------|------|-------------|--------|
| P3.1 | 15 nov | Table price_history + UI historique prix | ✅ |
| P3.2 | 16 nov | 23 permissions granulaires (10 modules) + UI admin | ✅ |
| P3.3 | 16 nov | Corrections contrastes dark mode (variables CSS) | ✅ |
| P3.4 | 21 nov | PWA : service worker, manifest, page hors-ligne, fix Vercel | ✅ |
| P3.5 | 16 nov | 13 types d'animations (transitions, modales, toast, ripple…) | ✅ |
| P3.6 | 23 nov | Modularisation serveur : server.js → src/ (20 modules, 199 lignes) | ✅ |
| P3.7 | — | Migration bundler (Vite) | ❌ |
| P3.8 | — | Migration TypeScript | ❌ |
| P3.9 | — | Tests automatisés | ❌ |
| P3.10 | — | Pipeline CI/CD | ❌ |
| P3.11 | — | Docker + PostgreSQL pour QNAP | ❌ |

### 6.2 Commits de référence

| Phase | Commit | Description |
|-------|--------|-------------|
| P0.2 | Initial | Dépôt GitHub créé |
| P0.3-P0.5 | — | Reformatage + XSS + rôles |
| P1 | — | Glassmorphism + clients + créances |
| P2 | — | Abonnements + exports + activité |
| P3.1-P3.5 | — | Prix + permissions + PWA + animations |
| P3.6 | 2a24434+ | Modularisation (webhook cassé après ce commit) |

---

## 7. PROBLÈMES CONNUS ET DETTES TECHNIQUES

### 7.1 Problèmes critiques

| # | Problème | Impact | Priorité |
|---|----------|--------|----------|
| BUG-1 | **Webhook GitHub→Vercel cassé** depuis commit 2a24434 (P3.6). Les push ne déclenchent pas de déploiement automatique. | Déploiement manuel requis via API Vercel. | 🔴 Haute |

### 7.2 Dettes techniques

| # | Dette | Impact | Priorité |
|---|-------|--------|----------|
| DT-1 | **Dates en TEXT** (sauf activity_log et price_history) | Pas de calculs temporels natifs, tri lexicographique | 🟡 Moyenne |
| DT-2 | **Pas de table expenses** | Impossible de suivre les dépenses du pressing | 🟡 Moyenne |
| DT-3 | **app.js monolithique** (~77 KB) | Maintenance difficile, pas de tree-shaking | 🟡 Moyenne |
| DT-4 | **Pas de tests automatisés** | Régressions possibles à chaque modification | 🟡 Moyenne |
| DT-5 | **JavaScript pur (pas TypeScript)** | Pas de vérification de types à la compilation | 🟢 Basse |
| DT-6 | **Pas de CI/CD** | Pas de validation automatique avant déploiement | 🟢 Basse |
| DT-7 | **RLS sans policies définies** | Sécurité repose sur le bypass ppro_app | 🟢 Basse (acceptable avec backend unique) |

### 7.3 Améliorations UX identifiées

| # | Amélioration | Description |
|---|-------------|-------------|
| UX-1 | Impression tickets | Affiner les formats pour Epson LQ590 |
| UX-2 | Alertes expiration abonnements | Rendre plus visibles et proactives |
| UX-3 | Mode clair | Ajouter un toggle sombre/clair |
| UX-4 | Recherche globale | Recherche instantanée multi-entités |
| UX-5 | Notifications push | Via service worker |

---

## 8. ROADMAP — TRAVAIL RESTANT

### Phase P3 — Finalisation modernisation (en cours)

| Tâche | Description | Priorité | Effort estimé |
|-------|-------------|----------|---------------|
| P3.7 | **Migration bundler Vite** — Remplacement du chargement monolithique par un build Vite avec modules ES | P2 | 2-3 jours |
| P3.8 | **Migration TypeScript** — Typage progressif du frontend et backend | P2 | 3-5 jours |
| P3.9 | **Tests automatisés** — Tests unitaires (helpers, auth) + tests d'intégration API | P2 | 3-4 jours |
| P3.10 | **Pipeline CI/CD** — GitHub Actions : lint, tests, build, déploiement auto | P2 | 1-2 jours |
| P3.11 | **Docker + PostgreSQL** — Containerisation pour déploiement QNAP TS-462 | P1 | 2-3 jours |

### Phase P4 — Fonctionnalités avancées (planifié)

| Tâche | Description | Priorité | Effort estimé |
|-------|-------------|----------|---------------|
| P4.1 | **Gestion des dépenses** — Table expenses, CRUD, catégorisation, intégration dashboard | P1 | 2-3 jours |
| P4.2 | **Statistiques de rentabilité** — Recettes vs dépenses, marges, tendances | P1 | 2-3 jours |
| P4.3 | **Tarifs personnalisés** — Prix spéciaux par client ou par groupe | P2 | 1-2 jours |
| P4.4 | **Suivi employés** — Heures, productivité, commandes traitées par opérateur | P2 | 2-3 jours |
| P4.5 | **Notifications push** — Via service worker pour alertes retards et abonnements | P2 | 1-2 jours |
| P4.6 | **Mode clair** — Toggle thème sombre/clair avec persistance | P3 | 1 jour |
| P4.7 | **Recherche globale instantanée** — Clients, commandes, articles en une barre | P3 | 1-2 jours |

### Phase P5 — Industrialisation et déploiement Kribi (planifié)

| Tâche | Description | Priorité | Effort estimé |
|-------|-------------|----------|---------------|
| P5.1 | **Migration dates TEXT→TIMESTAMPTZ** — Avec scripts de migration | P1 | 1-2 jours |
| P5.2 | **Déploiement QNAP** — Installation Docker, configuration réseau LAN | P0 | 2-3 jours |
| P5.3 | **Sauvegarde automatique** — pg_dump quotidien vers un volume externe | P0 | 1 jour |
| P5.4 | **Formation utilisateurs** — Guide opérateur, aide contextuelle in-app | P1 | 2-3 jours |
| P5.5 | **Fix webhook Vercel** — Rétablir le déploiement automatique GitHub→Vercel | P1 | 0.5 jour |
| P5.6 | **Monitoring production** — Logs structurés, alertes, health checks | P2 | 1-2 jours |

### Priorités résumées

```
URGENT (P0)
  └─ P5.2 Déploiement QNAP
  └─ P5.3 Sauvegardes automatiques

IMPORTANT (P1)
  └─ P3.11 Docker + PostgreSQL
  └─ P4.1 Gestion des dépenses
  └─ P4.2 Statistiques rentabilité
  └─ P5.1 Migration dates
  └─ P5.4 Formation utilisateurs
  └─ P5.5 Fix webhook Vercel

SOUHAITABLE (P2)
  └─ P3.7 Vite
  └─ P3.8 TypeScript
  └─ P3.9 Tests
  └─ P3.10 CI/CD
  └─ P4.3 Tarifs personnalisés
  └─ P4.4 Suivi employés
  └─ P4.5 Notifications push
  └─ P5.6 Monitoring

BONUS (P3)
  └─ P4.6 Mode clair
  └─ P4.7 Recherche globale
```

---

## 9. ANNEXES

### 9.1 Variables d'environnement requises

| Variable | Description | Environnement |
|----------|-------------|---------------|
| DATABASE_URL | Chaîne de connexion PostgreSQL | Vercel + Docker |
| SESSION_SECRET | Secret pour les cookies de session | Vercel + Docker |
| PORT | Port du serveur (défaut 3000) | Docker uniquement |

### 9.2 Constantes métier (server.js)

```javascript
ROLES       = ['caissier', 'superviseur', 'gerant']
STATUSES    = ['déposé', 'traitement', 'prêt', 'livré', 'annulé']
PAYMENT_MODES = ['Espèces', 'Mobile Money', 'Crédit']
TRANSITIONS = {
  'déposé': ['traitement', 'annulé'],
  'traitement': ['prêt', 'annulé'],
  'prêt': ['livré', 'annulé']
}
CANCELLABLE = superviseur, gérant uniquement
```

### 9.3 État du frontend SPA (app.js)

| Variable globale | Rôle |
|-----------------|------|
| U | Utilisateur connecté |
| S | Paramètres globaux |
| CAT | Catalogue tarifaire |
| CART | Panier en cours |

**8 pages SPA :** Dashboard, Commandes, Clients, Catalogue, Abonnements, Rapports, Paramètres, Utilisateurs

### 9.4 Modules de permissions (23 permissions)

| Module | Permissions |
|--------|------------|
| clients | view, create, edit, delete |
| catalog | view, create, edit, delete |
| orders | view, create, edit, cancel, change_status |
| payments | view, create |
| reports | view, export |
| settings | view, edit |
| users | view, create, edit |
| subscriptions | view, create, edit |
| activity_log | view |
| price_history | view |

---

**Fin du rapport — Pressing Pro Manager v2.0**  
**Généré le 29 novembre 2026**  
**Responsable projet : Jacques Davy Obam — GLC SARL, Kribi**
