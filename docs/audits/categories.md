# Catégories vérifiées par les audits de sécurité

Liste de catégories, pas de motifs. Un nouveau motif se range dans une catégorie existante.
Quand le texte et le test divergent, le test a raison.

| Catégorie | Couverte par | Garde automatique ? |
|---|---|---|
| Authentification et sessions | jeton HMAC (`src/auth.js`), cookie HttpOnly SameSite=Strict, utilisateur relu à chaque requête (`src/middleware.js`), empreinte du mot de passe dans le jeton | oui : `test/smoke.test.js` « S2 », « G2 », « mot de passe initial » |
| Anti-force brute | `src/loginAttempts.js` (5 échecs → 5 min, par IP et par identifiant, partagé entre instances) | partiel |
| Droits par rôle | `auth('perm')` sur chaque route, matrice `src/config.js`, réglable par le gérant | oui : « les permissions fines sont appliquées par le serveur », « S3 » |
| Espace client et suivi public | lien personnel 144 bits + numéro, cookie signé lié au lien ; suivi 96 bits | oui : `test/e2e/portail.spec.js` |
| Validation des entrées et chemins | listes blanches (statuts, modes, catégories, dates), nom de fichier d'icône | oui : « S1 » |
| Construction SQL | requêtes paramétrées ; l'interpolation ne porte que des constantes | non (lecture) |
| Échappement à l'affichage (XSS) | `esc()` partout dans `public/app.js`, `public/print.js` | oui : `test/e2e/escaping.spec.js` (toutes les pages) |
| En-têtes de sécurité | `server.js` (CSP, X-Frame-Options, Permissions-Policy) ; HSTS fourni par Vercel | oui : « S4 » |
| Argent et clôture | verrous `FOR UPDATE` sur les paiements, clôture sous verrou, `closing_day` | oui : « clôture de caisse (P4.0) » |
| Secrets | `SESSION_SECRET` obligatoire en production (`src/config.js`), clés VAPID en variables | partiel |
| Documents générés | export xlsx/docx limité et sans formules (`src/export.js`) | oui : `test/e2e/flows.spec.js` |
| Concurrence | requêtes conditionnelles (abonnements, dépenses clôturées), verrous consultatifs | partiel |
