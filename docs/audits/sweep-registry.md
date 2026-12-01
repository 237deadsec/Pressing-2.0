# Registre des audits : ce qui existe, ce qui a tourné, ce que ça a donné

La colonne « Last run » se déduit des noms de rapports (`scripts/sweep_status.py` du skill).

## Candidates

| Zone | Argument | Last run | Yield |
|---|---|---|---|
| `full-app` | Première passe : API du personnel, espace client, suivi public, routes statiques, affichage. Pas de passe précédente. | 2026-12-01 | 5/5 |

## Proposed, not yet run

| Zone | Argument | Premise to re-verify before starting |
|---|---|---|
| `fresh-code` | Tout code livré depuis moins de 3 jours, à chaque grosse livraison. | lister avec `git log --since` |
| `offline-sync` | `src/routes/sync.js` + `public/offline.js` : rejouer, dupliquer, antidater ; seulement lu en surface ici. | la file IndexedDB et l'ordre des opérations |

## Candidates verified and refused

Voir la section « Refused or unconfirmed candidates » de `2026-12-01-full-app.md`.
