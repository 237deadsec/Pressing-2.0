# Sauvegarde automatique et restauration

## Ce qui se passe chaque nuit

La tâche GitHub Actions **Sauvegarde quotidienne** (`.github/workflows/sauvegarde.yml`)
tourne chaque jour à **23 h 30, heure de Kribi**. Elle :

1. copie toute la base de production (`pg_dump`, schéma `public`) avec le rôle
   **lecture seule** `ppro_backup` : la sauvegarde ne peut rien modifier ;
2. **restaure** la copie dans une base vide et compare le nombre de lignes de
   chaque table avec la production (tableau visible dans le résumé de l'exécution) ;
3. **chiffre** la copie (AES-256, `gpg`) avec la phrase secrète `BACKUP_PASSPHRASE` ;
4. la garde **30 jours** comme « artifact » de l'exécution.

Si une étape échoue, GitHub envoie un e-mail au propriétaire du dépôt.
On peut aussi lancer une sauvegarde à la main : onglet **Actions** ›
**Sauvegarde quotidienne** › **Run workflow**.

## Secrets à configurer (une seule fois)

Dans GitHub : dépôt › **Settings** › **Secrets and variables** › **Actions** ›
**New repository secret**.

| Nom | Valeur |
|---|---|
| `BACKUP_DATABASE_URL` | `postgresql://ppro_backup.<ref>:<mot de passe>@aws-1-eu-west-3.pooler.supabase.com:5432/postgres?sslmode=require` |
| `BACKUP_PASSPHRASE` | phrase de chiffrement (au moins 20 caractères) |

Les deux valeurs sont dans l'annexe confidentielle des accès. **Sans la phrase
de chiffrement, les sauvegardes sont illisibles** : gardez-la aussi hors de GitHub
(gestionnaire de mots de passe).

## Restaurer

1. GitHub › **Actions** › **Sauvegarde quotidienne** › choisir l'exécution du jour
   voulu › télécharger l'artifact `sauvegarde-AAAAMMJJ-HHMM` (fichier zip).
2. Déchiffrer :
   ```
   unzip sauvegarde-*.zip
   sha256sum -c pressing-light-*.dump.gpg.sha256
   gpg --decrypt --output sauvegarde.dump pressing-light-*.dump.gpg
   ```
3. Restaurer dans une **base vide** (connexion directe ou pooler en mode session,
   port 5432, avec un rôle administrateur) :
   ```
   pg_restore --no-owner --no-privileges -d "$URL_ADMIN" sauvegarde.dump
   ```
   Un seul message d'erreur est attendu et sans conséquence :
   `schema "public" already exists` (la copie recrée le schéma, qui existe déjà
   dans une base neuve). Toute autre erreur doit être examinée.
4. Redonner les tables au rôle de l'application, sinon elle ne démarre pas :
   ```sql
   DO $$ DECLARE r record; BEGIN
     FOR r IN SELECT c.relname, c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
              WHERE n.nspname = 'public' AND c.relkind IN ('r','S') LOOP
       EXECUTE format('ALTER %s public.%I OWNER TO ppro_app',
                      CASE r.relkind WHEN 'S' THEN 'SEQUENCE' ELSE 'TABLE' END, r.relname);
     END LOOP; END $$;
   ```
5. Vérifier `GET /api/health`, puis le nombre de commandes et de clients.

Restaurer **par-dessus** la production efface ce qui a été saisi depuis la
sauvegarde : à faire seulement après accord du gérant, et après une copie de
l'état actuel (lancer la tâche à la main).

## Changer le mot de passe du rôle de sauvegarde

Dans l'éditeur SQL de Supabase : `ALTER ROLE ppro_backup PASSWORD '<nouveau>';`
puis mettre à jour le secret `BACKUP_DATABASE_URL`.
