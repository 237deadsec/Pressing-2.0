# Feuille de route

Mise à jour du 29/11/2026. Elle part du [rapport complet](docs/RAPPORT_COMPLET_2026-11-29.md) fourni par Obam et le confronte au code de `main` et à la production. Quand les deux divergent, c'est le code qui fait foi.

Légende : ✅ fait et vérifié · 🟡 partiel · ❌ à faire · ⛔ déconseillé · ⏸️ en attente · ❓ décision d'Obam attendue

## 1. Ce que le rapport donne pour « à faire » mais qui est déjà fait

| Rapport | État réel | Preuve |
|---|---|---|
| P3.9 Tests automatisés | ✅ | `test/smoke.test.js` (vrai PostgreSQL : base vierge, base de prod simulée, rôle non propriétaire) et `test/e2e/` (Playwright : parcours caisse, échappement XSS, navigation, mises à jour PWA). |
| P3.10 Pipeline CI/CD | ✅ | `.github/workflows/ci.yml` lance les deux suites sur chaque PR. Le déploiement est fait par Vercel à chaque fusion dans `main`. |
| BUG-1 / P5.5 Webhook GitHub → Vercel cassé | ✅ | Le nouveau projet Vercel `pressing-light` (27/11) est relié au dépôt. Chaque fusion depuis la PR #6 s'est déployée seule. |
| DT-7 RLS | ✅ | RLS sur toutes les tables, accès `anon`/`authenticated` révoqué (PR #6). |
| Permissions et anti-bruteforce en mémoire (Vercel) | ✅ | Stockés en base et partagés entre instances (PR #5). |
| Numérotation dans la transaction | ✅ | `nextOrderCode` / `nextInvoiceNo` dans la transaction de la commande (PR #6). |
| PWA « cache-first » | ✅ corrigé | Le cache-first empêchait les mises à jour d'arriver. Remplacé par network-first + rechargement automatique (PR #8). |

## 2. Ce que le rapport décrit mal

Le **schéma (section 4)** et les **constantes (9.2)** ne correspondent pas à la base réelle. Ne pas s'en servir pour écrire du code ou des requêtes. La référence est `src/db.js`. Exemples :

- `orders.code` au format `LP-AAMMJJ-NNNN` (pas `order_number` / `PPM-AAAAMMJJ-XXX`).
- Statuts sans accents : `depose`, `traitement`, `pret`, `livre`, `annule`.
- `users.pwd`, pas de colonne `permissions` (les permissions sont dans `settings`).
- Paramètres : `shop_name`, `shop_phone`, `kilo_price`, `invoice_format`… (pas les 13 clés `company_*`).
- Abonnements : `actif`, `expiré`, `épuisé`, `annulé` (pas `suspendu`).
- Les 23 permissions existent, mais avec d'autres noms (`orders.status`, `catalog.manage`, `creances.view`, `backup.create`…). Liste exacte : `src/config.js`.
- « Export PDF/Excel » : en réalité CSV et impression navigateur.
- Hébergement : le projet Vercel et le projet Supabase cités sont supprimés. La production tourne sur Vercel `pressing-light` + Supabase `pressing-light` depuis le 27/11.

## 3. Bugs trouvés pendant cette revue

| Bug | État |
|---|---|
| Le **journal d'activité restait toujours vide** : la page cherchait un élément inexistant et lisait mal la réponse de l'API. Le test passait par erreur (il trouvait le mot « commande » dans les options du filtre). | ✅ corrigé avec cette mise à jour, test renforcé |
| Les **encaissements des rapports** étaient comptés selon la date de la *commande*, pas la date du *paiement*. Un solde payé aujourd'hui pour une commande du mois dernier n'apparaissait pas dans les encaissements du jour. | ✅ corrigé avec P4.0 (date du paiement, heure de Kribi) |
| **Annuler une commande déjà payée ne prévoit aucun remboursement** : le paiement reste enregistré. La caisse du jour signale ces paiements pour qu'on vérifie à la main. | ❌ à décider (voir P4.9) |
| Test e2e « clients » instable (la fiche disparaît après « Modifier »). | 🟡 corrigé dans la PR #9, pas encore fusionnée |

## 4. Décisions qui reviennent à Obam

| # | Question | Pourquoi ça bloque |
|---|---|---|
| ✅ D1 | **Vercel ou QNAP ?** Décidé le 29/11 : on reste sur Vercel + Supabase pour le moment. P3.11 et P5.2 sont mis en attente. | — |
| ❓ D2 | **Sauvegarde automatique (P5.3)** : où stocker les copies ? | Aujourd'hui il n'y a que l'export manuel (`/api/backup`) et les copies faites à la main dans le dossier du projet. Proposition la plus simple : une tâche GitHub Actions quotidienne qui fait un `pg_dump` et le garde 30 jours, avec `DATABASE_URL` en secret GitHub. Il faut l'accord d'Obam pour mettre ce secret. |

## 5. Feuille de route révisée

Classement par valeur pour le pressing, pas par numéro du rapport.

### Priorité 1

| # | Élément | État | Commentaire |
|---|---|---|---|
| P5.3 | Sauvegarde automatique quotidienne | 🟡 | Validée par Obam le 01/12. GitHub Actions chaque nuit à 23 h 30 (Kribi) : `pg_dump` par un rôle en lecture seule, restauration d'essai, chiffrement, conservée 30 jours. Reste : ajouter les deux secrets dans GitHub. Voir [docs/SAUVEGARDE.md](docs/SAUVEGARDE.md). |
| P4.0 | **Clôture du jour** (caisse + rapport) | ✅ | Menu « Clôture du jour » : espèces et Mobile Money par caissier, dépenses, montant attendu, compté, écart à justifier. Une clôture par jour, dans l'ordre, définitive ; le rapport de la journée est figé avec elle. Ensuite : plus d'antidate de dépense, plus d'annulation d'une dépense clôturée, commande du jour modifiable par le gérant seulement. Un paiement arrivé après (hors ligne) passe dans la clôture suivante, signalé « en retard ». |
| P4.10 | **Exports PDF, Excel, Word** (nouveau) | ✅ | Rapports et clôtures : PDF (impression), Excel `.xlsx` et Word `.docx`. Plus de CSV. |
| P4.1 | Gestion des dépenses | ✅ | Menu « Dépenses » : saisie (catégorie, libellé, montant, mode), liste par période, total dans Rapports. Le caissier saisit et ne voit que ses saisies du jour ; seul le gérant annule ou antidate. Une dépense annulée reste en base et dans le journal. |
| P4.2 | Rentabilité (recettes − dépenses) | ❌ | Dépend de P4.1. Rester simple : un résultat par période dans Rapports. |

### Priorité 2

| # | Élément | État | Commentaire |
|---|---|---|---|
| P4.9 | **Remboursement à l'annulation** (nouveau) | ❌ | Quand on annule une commande payée, enregistrer un remboursement (montant, mode) pour que la caisse et les rapports restent justes. |
| P4.8 | **Commandes prêtes non retirées** | ✅ | Menu « À retirer » : jours d'attente, reste dû, relances faites. Bouton WhatsApp (message prêt, lien de l'espace client) et notification. Relance automatique par notification pour les clients qui l'ont activée : après N jours, tous les N jours, M fois au plus (réglable par le gérant). |
| D4 / UX-2 | Alertes d'expiration des abonnements | 🟡 | Ajouter au tableau de bord les abonnements qui expirent dans 7 jours ou presque épuisés. |
| P4.4 | Suivi des employés | 🟡 | Les données existent déjà (`created_by`, `status_history.changed_by`, paiements). Un rapport « par opérateur » suffit ; pas de pointage d'heures. |
| C7 / UX-1 | Impression Epson LQ590 | 🟡 | À régler sur place avec l'imprimante : impossible à vérifier à distance. |
| P5.4 | Guide utilisateur | ❌ | Une page d'aide courte par rôle vaut mieux qu'un long manuel. |
| P5.6 | Surveillance | ❌ | Un contrôle externe gratuit de `/api/health` toutes les 5 minutes avec alerte. Une demi-heure de travail. |

### Priorité 3

| # | Élément | État | Commentaire |
|---|---|---|---|
| P4.3 | Tarifs personnalisés par client | ❌ | La remise par commande existe déjà. À faire seulement si un vrai client l'exige (entreprise, hôtel). |
| P4.6 | Mode clair | ❌ | Confort. |
| P4.7 | Recherche globale | ❌ | La recherche par écran existe déjà. |
| P4.5 | Notifications push du personnel | ❌ | Peu fiables sur iPhone, et le personnel est déjà dans l'appli. (Les clients en ont depuis PR #13.) |
| SEC-1 | Retirer `'unsafe-inline'` des scripts | ❌ | Dernier point de l'audit du 01/12 : demande de réécrire les `onclick` de l'interface. |
| P3.11 / P5.2 | Docker / QNAP | ⏸️ | En attente : décision D1 (rester sur Vercel + Supabase). |

### Déconseillé pour l'instant

| # | Élément | Pourquoi |
|---|---|---|
| ⛔ P3.7 | Vite | `app.js` fait environ 1 500 lignes et se charge vite. Un bundler ajoute une étape de build et des risques de déploiement sans bénéfice visible pour le pressing. |
| ⛔ P3.8 | TypeScript | Plusieurs jours de travail pour un gain surtout théorique. Les tests sur vraie base et dans le navigateur attrapent déjà les régressions. |
| ⛔ P5.1 | Dates TEXT → TIMESTAMPTZ | Les dates sont stockées en ISO (UTC pour les heures, date locale de Kribi pour `day`). Le tri et les comparaisons marchent. La migration toucherait toutes les tables de prod pour un gain faible. À refaire seulement si une fonction précise en a besoin. |

## Historique

Le détail de P0 à P3 reconstitué à partir des commits est dans le [rapport](docs/RAPPORT_COMPLET_2026-11-29.md) (section 6) et dans l'historique git. Correctifs après P3 : PR #1, #4, #5, #6, #7, #8 (voir `git log`).

01/12/2026 (PR #22) : sauvegarde quotidienne, clôture du jour, exports PDF/Excel/Word, relances du linge prêt, page gardée au rafraîchissement, tableau de bord animé et actualisé chaque minute, audit de sécurité ([rapport](docs/audits/2026-12-01-full-app.md)) avec 5 failles corrigées.
