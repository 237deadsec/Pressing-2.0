# Installer l'application et travailler sans Internet

## Installer l'application

L'application s'installe comme un programme, sans passer par un magasin
d'applications. Elle ouvre sa propre fenêtre, a son icône et se met à jour seule.

| Appareil | Comment faire |
|---|---|
| **PC Windows (caisse, superviseur, gérant)** | Ouvrir l'adresse de l'application dans **Microsoft Edge** ou **Google Chrome**, se connecter, puis cliquer **Installer** dans la barre du haut (ou l'icône ⊕ à droite de la barre d'adresse). L'application apparaît dans le menu Démarrer et peut être épinglée à la barre des tâches. Dans Edge, on peut aussi cocher « Démarrer automatiquement à l'ouverture de session ». |
| **Téléphone Android (gérant)** | Ouvrir l'adresse dans **Chrome**, menu ⋮, puis **Installer l'application**. |
| **iPhone / iPad (gérant)** | Ouvrir l'adresse dans **Safari**, bouton **Partager**, puis **Sur l'écran d'accueil**. |
| **Téléphone des clients** | Le lien personnel envoyé par WhatsApp ouvre l'espace client ; le client l'installe de la même façon (Chrome : « Installer », Safari : « Sur l'écran d'accueil »). |

## Travailler sans Internet (caisse)

Condition : l'application a été ouverte **une fois avec Internet** sur ce poste,
et l'utilisateur est **resté connecté**. Pendant une coupure, **ne pas se
déconnecter** : se connecter demande Internet.

### Ce qui marche hors ligne

- **Nouvelle commande** (article ou kilo, espèces, Mobile Money, crédit avec
  acompte). Le bon s'imprime tout de suite avec un **numéro définitif** de la
  forme `LP-261130-HK701` (le `H` signale une saisie hors ligne, `K7` identifie
  le poste). Le lien de suivi imprimé fonctionne dès la synchronisation.
- **Encaisser** un solde, **faire avancer** une commande (traitement, prêt,
  livré) et **annuler** (si le rôle le permet).
- **Consulter** les commandes en cours, les clients et le catalogue (copie mise
  à jour toutes les 5 minutes quand Internet est là).
- **Rouvrir l'application** (PC redémarré, fenêtre fermée) : elle démarre sans
  Internet et retrouve tout ce qui a été saisi.

Une coupure de **3 jours** est prévue ; le serveur accepte des saisies jusqu'à
7 jours en arrière.

### Ce qui demande Internet

Modifier une commande existante, créer/modifier une fiche client, le catalogue,
les paramètres, les utilisateurs, les dépenses, les rapports à jour. Un message
clair s'affiche ; rien n'est enregistré à moitié.

### Le voyant en haut de l'écran

- **Hors ligne · 3** : pas d'Internet, 3 saisies gardées sur ce poste.
- **Envoi…** : la connexion est revenue, les saisies partent au serveur.
- **Reconnexion requise** : la session a expiré pendant la coupure ; cliquer
  le voyant puis **Se reconnecter**. Les saisies partent juste après.
- **2 à vérifier** : le serveur a refusé une saisie (voir ci-dessous).

Le voyant disparaît quand tout est envoyé.

### Au retour d'Internet

Les saisies partent **dans l'ordre**, avec **leur date et heure réelles** : la
caisse du jour de la coupure reste juste. Chaque saisie porte un identifiant
unique : si elle est envoyée deux fois, elle n'est enregistrée qu'une fois.

Cas signalés dans le panneau (clic sur le voyant) :

- **Prix modifié pendant la coupure** : le serveur recalcule le total et
  enregistre ce qui a réellement été encaissé ; l'écart apparaît comme reste
  dû (ou trop-perçu à rendre).
- **Solde déjà réglé sur un autre poste** : l'encaissement en double n'est pas
  enregistré ; vérifier la caisse et rendre la monnaie si besoin.
- **Numéro déjà pris** (très rare) : un nouveau numéro est attribué et indiqué.

## Pour les développeurs

- `public/offline.js` : cache de lecture, file d'attente (IndexedDB), envoi.
  `app.js` y passe tous ses appels (`api` → `LPOFF.call`).
- `src/routes/sync.js` : `GET /api/offline/snapshot`, `POST /api/offline/sync`.
  Les règles métier sont celles des routes en ligne (`createOrder`,
  `addPayment`, `changeOrderStatus`).
- Idempotence : colonnes `client_uuid` uniques sur `orders`, `payments`,
  `status_history`.
- Tests : `test/e2e/hors-ligne.spec.js`.
