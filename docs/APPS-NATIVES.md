# Applications natives : Android et Windows

Les deux applications **n'embarquent pas le code de la caisse**. Elles ouvrent
l'application en ligne (`https://pressing-light.vercel.app`, Vercel + Supabase),
comme un navigateur dédié. Donc :

- une modification de l'application (merge sur `main`) arrive **tout de suite**
  dans les apps natives, sans rien réinstaller (mécanisme habituel
  `/api/version` + service worker, mode hors ligne compris) ;
- il ne faut publier une nouvelle version des apps natives que si on change
  l'enveloppe elle-même (`apps/`), ce qui est rare.

| | Android (`apps/android`) | Windows (`apps/desktop`) |
|---|---|---|
| Technique | Trusted Web Activity (Chrome du téléphone, plein écran) | Electron |
| Pour qui | clients (suivi) **et** personnel (caisse sur tablette/téléphone) | caisse et gestion |
| Interface | décidée par le compte : `/demarrer` envoie le personnel connecté vers `/`, le client vers `/client/`, sinon propose le choix | l'application du personnel |
| Notifications | oui (Web Push délégué à l'app) | non nécessaire |
| Hors ligne | oui (service worker) | oui (service worker) |
| Mise à jour de l'enveloppe | au démarrage, `/demarrer?apk=<versionCode>` propose la nouvelle version (Android interdit l'installation silencieuse hors Play Store) | automatique (electron-updater lit GitHub Releases), propose de redémarrer |
| Fichier publié | `LightPressing.apk` | `LightPressing-Setup.exe` |

## Liens

- `/app` : page de téléchargement (envoyée aux clients dans chaque message WhatsApp).
- `/app/android`, `/app/windows` : redirigent vers la dernière version publiée
  (`releases/latest/download/…` du dépôt public).
- `/.well-known/assetlinks.json` : relie l'APK au site. Sans lui, l'APK s'ouvre
  avec une barre d'adresse et les liens WhatsApp ne l'ouvrent pas.

## Publier une nouvelle version des apps

1. Modifier `apps/…`.
2. Dans `src/native-apps.json`, augmenter `version` (ex. `1.0.1`) **et**
   `androidVersionCode` (+1).
3. Merger sur `main` : le workflow « Applications natives » compile, vérifie la
   signature et publie `v<version>` sur GitHub Releases.

Sur une PR, le workflow compile seulement (APK signé avec une clé de test
jetable : il s'installe, mais avec une barre d'adresse).

## Clé de signature Android (CRITIQUE)

- Fichier et mot de passe : `confidentiel/android/` des fichiers du projet
  (jamais dans le dépôt). **En garder une copie hors ligne** (clé USB).
- La CI la lit dans les secrets GitHub `ANDROID_KEYSTORE_BASE64` et
  `ANDROID_KEYSTORE_PASSWORD`.
- Son empreinte SHA-256 est dans `src/native-apps.json` (`androidSha256`) ; la CI
  refuse de publier un APK signé avec une autre clé.
- **La perdre = plus aucune mise à jour possible** de l'APK installé chez les
  clients (il faudrait désinstaller et réinstaller une nouvelle app).

## Limites connues (choix gratuit)

- **Windows** : pas de certificat de signature de code (payant). Au premier
  lancement, SmartScreen affiche « Windows a protégé votre ordinateur » :
  *Informations complémentaires* → *Exécuter quand même*.
- **Android** : hors Play Store, il faut autoriser l'installation « depuis cette
  source » la première fois. Il faut Chrome (présent sur presque tous les
  Android) ; sinon l'app s'ouvre dans un autre navigateur compatible.
- **iPhone** : pas d'app native ; les clients utilisent le lien de suivi et
  « Sur l'écran d'accueil » (PWA), comme avant.
- Un client qui n'a jamais ouvert son lien et lance l'APK sans Internet voit la
  page hors ligne de Chrome (il faut Internet la première fois).
- Si le site change de domaine, il faut changer `hostName` dans
  `apps/android/app/build.gradle`, `APP_URL` dans `apps/desktop/main.js` (et `offline.html`) et
  republier les deux apps.
