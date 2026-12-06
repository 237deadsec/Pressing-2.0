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

## Travailler sans Internet

Chaque appareil du personnel (appli Windows, PC, tablette, téléphone) garde
**sa propre base locale** : commandes en cours, impayées ou des 30 derniers
jours, toutes les fiches clients, abonnements, et la dernière copie de chaque
écran. Elle se met à jour toute seule tant qu'Internet est là.

Condition : l'application a été ouverte **une fois avec Internet** sur cet
appareil.

**Important** : pendant une coupure, les appareils **ne se voient pas entre
eux**. Une commande saisie sur le PC caisse n'apparaît sur la tablette du
gérant qu'au retour d'Internet.

### Se connecter sans Internet

Un employé qui s'est déjà connecté **avec Internet sur cet appareil** peut
rouvrir sa session hors ligne, avec son mot de passe habituel, pendant
**3 jours** après sa dernière connexion en ligne. Un compte jamais connecté sur
cet appareil ne peut pas s'ouvrir hors ligne.

Ses saisies partent au serveur **seulement quand il se reconnecte lui-même en
ligne** : rien n'est jamais envoyé sous le nom d'un autre. Si, au retour
d'Internet, l'appareil portait la session d'un autre compte, l'application
revient à l'écran de connexion ; l'employé se reconnecte et ses saisies partent.

### Ce qui marche hors ligne

- **Nouvelle commande** (article ou kilo, espèces, Mobile Money, crédit avec
  avance). Le bon s'imprime tout de suite avec un **numéro définitif** de la
  forme `LP-261130-HK701` (le `H` signale une saisie hors ligne, `K7` identifie
  l'appareil). Le numéro de facture (FAC) est attribué à la synchronisation.
- **Encaisser** une commande, ou **le règlement global d'un client** (réparti
  sur ses impayés, du plus ancien au plus récent).
- **Faire avancer** une commande (traitement, détachage terminé, prêt, livré)
  et **annuler une commande pas encore payée ni facturée** (si le rôle le
  permet).
- **Créer ou modifier une fiche client.**
- **Utiliser un crédit d'abonnement.**
- **Saisir une dépense.**
- **Marquer un lien client comme envoyé.**
- **Consulter tous les écrans** : commandes, clients et fiches, créances,
  abonnements, tableau de bord, caisse, rapports déjà consultés… Un message
  dit de quand datent les données.
- **Rouvrir l'application** (PC redémarré, fenêtre fermée) : elle démarre sans
  Internet et retrouve tout ce qui a été saisi.

Une coupure de **3 jours** est prévue ; le serveur accepte des saisies jusqu'à
7 jours en arrière.

### Ce qui demande Internet (bouton grisé « Nécessite Internet »)

Volontairement, pour éviter les erreurs de caisse et la fraude :

- **clôture de caisse** et bordereau, **versements** et leur validation ;
- **annuler une commande déjà payée ou facturée** (gérant, en ligne) ;
- **modifier une commande** existante, **établir une facture** ;
- **prix, catalogue**, paramètres, mise en page d'impression ;
- **utilisateurs, permissions**, mot de passe ;
- **suppressions** (dépense, dette, versement), dettes du cahier,
  nouveaux abonnements, lien client à refaire ou révoquer ;
- exports Excel/Word.

### Appli des clients

Le téléphone du client garde le dernier suivi reçu : sans réseau, il le revoit
avec un bandeau « Pas de connexion » et l'heure de la copie, puis tout se met
à jour au retour du réseau. Les **notifications** ont besoin d'Internet, des
deux côtés : une commande passée « Prête » pendant une coupure à la boutique
prévient le client après la synchronisation.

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
- **Règlement global supérieur au dû** (le client avait déjà payé ailleurs) :
  seul le dû est enregistré ; rendre la différence.
- **Crédit d'abonnement déjà consommé** sur un autre appareil : refusé.
- **Dépense d'une journée déjà clôturée** : inscrite aujourd'hui.
- **Annulation d'une commande payée** saisie hors ligne : refusée.

## Pour les développeurs

- `public/offline.js` : base locale (IndexedDB `lp-offline` : snapshot, copies
  d'écrans, file d'attente, comptes), envoi, connexion hors ligne (empreinte
  PBKDF2 210 000 tours, jamais le mot de passe), boutons « Nécessite
  Internet ». `app.js` y passe tous ses appels (`api` → `LPOFF.call`).
- `src/routes/sync.js` : `GET /api/offline/snapshot`, `POST /api/offline/sync`.
  Chaque type de saisie rejoue la fonction de la route en ligne :
  `createOrder`, `addPayment`, `changeOrderStatus`, `advanceStage`,
  `createClient`, `updateClient`, `payClient`, `useSubscription`,
  `createExpense`, `markLinkSent`. Les droits sont revérifiés sur la session
  de l'envoi ; une saisie ne part que sous la session de son auteur.
- Idempotence : `client_uuid` unique sur `orders`, `payments`,
  `status_history`, `expenses` ; table `subscription_uses`.
- Ajouter une saisie hors ligne : `WRITES` et `offlineWrite` dans
  `offline.js`, `runOp` dans `sync.js`, en réutilisant la fonction en ligne.
- Appli client : `public/client/app.js` garde `pt_last` (dernier `/me`).
- Tests : `test/e2e/hors-ligne*.spec.js`, `test/e2e/portail-hors-ligne.spec.js`.
