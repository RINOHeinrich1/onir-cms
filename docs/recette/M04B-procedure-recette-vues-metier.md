# Procédure de recette M04-B/M05 — vues métier, templates et isolation

## 1. Pré-vol obligatoire

Exécuter les contrôles en lecture seule avant toute recette :

```bash
docker ps --format '{{.Names}}\t{{.Image}}' | grep -E 'onir-cms-preprod|valkey'
docker inspect onir-cms-preprod-app-1 --format '{{.Config.Image}}'
docker inspect onir-cms-preprod-app-2 --format '{{.Config.Image}}'
docker exec onir-cms-preprod-db-1 sh -c \
  'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc \
  "SELECT name FROM schema_migrations ORDER BY name DESC LIMIT 10;"'
docker exec onir-cms-preprod-db-1 sh -c \
  'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc \
  "SELECT rolname,rolsuper,rolbypassrls FROM pg_roles WHERE rolname LIKE '\''onir%'\'' ORDER BY rolname;"'
```

Critères bloquants :

- les deux nœuds applicatifs doivent porter le commit cible ;
- les migrations requises (0173, 0174, 0175 pour le commit 33839180) doivent être appliquées ;
- `DATABASE_URL` doit utiliser `onir_app` (NOBYPASSRLS) ;
- `ONIR_FICHE_OWNERSHIP` reste `false` hors scénarios ON contrôlés ;
- vérifier la topologie : deux instances Next.js, deux caches Valkey locaux
  distincts (`onir-preprod-cache`, `onir-preprod-cache-2`), un Valkey de
  synchronisation (`VALKEY_URL`) et PostgreSQL ;
- l’accès NGINX/Basic Auth ne doit être ni contourné ni modifié.

Si le commit ou les migrations ne sont pas présents : demander l’autorisation de
déployer les images du commit cible et d’appliquer les migrations sur un
environnement isolé/préprod avant recette. Ne pas valider le commit cible sur une
ancienne version.

## 2. Fixtures mutualisées

Créer uniquement des ressources préfixées `RECETTE-M04B-` :

- deux organisations distinctes (`ORG-A`, `ORG-B`) ;
- plusieurs projets IA par organisation et liens `page`/`widget` ;
- comptes inscrits Alice et Bob dans le même lien de `ORG-A` avec
  `app_user_registrations` actives, puis déclinaisons expirée/révoquée ;
- fiches privées Alice/Bob et fiches partagées ;
- une vue métier partagée paramétrée et une vue métier individuelle ;
- templates A tableau et B graphique importés depuis les archives locales ;
- comptes backoffice admin/lecteur avec permissions distinctes.

Préparer les données par les API/parcours réels ou fixtures SQL autorisées, sans
court-circuiter l’authentification et les contrôles RLS pendant les scénarios.

## 3. Scénarios HTTP/navigateur

1. **ADR-0196** : collecte Alice/Bob, attribution propriétaire, refus identité
   falsifiée, absence/mauvais lien/mauvaise organisation, modes contact/OTP/
   anonyme, session expirée/déconnectée/révoquée, flag OFF/ON, données partagées.
2. **Search V2/legacy** : résultats Alice/Bob sans filtre propriétaire explicite,
   aucune fuite de comptage ni cache partagé.
3. **Iframes/ressources** : template page/widget, session registered transmise,
   URL signée Alice refusée à Bob/anonyme, jetons expirés/modifiés, mauvais
   binding/lien/organisation, aucun repli global.
4. **Distribué** : envoyer des requêtes sur chaque nœud (`:3200` et `:3201` ou
   preuve via en-tête/log de nœud ajouté temporairement de façon non intrusive),
   vérifier résultats, invalidation/cache après PATCH/promotion/revalidation/
   désactivation, sessions et isolation sur les deux nœuds.
5. **Templates A/B** : import/publication/binding, tableau et graphique sur la
   même vue, filtre runtime, `null` vs absence, `0`/`false`/`""`,
   `runtimeDefaults`, `system`/`actor` falsifiés refusés, vide/tronqué/erreur,
   attachement désactivé/surface interdite, lazy/eager.
6. **Versions** : contrat courant, ancienne version épinglée, compatible,
   revalidation, incompatible, changement `planHash`, snapshot sans `planHash`,
   empreinte incohérente, republication/désactivation.
7. **Bundles** : export `ORG-A` → import `ORG-B` via `businessViewTargets`,
   cibles locales explicites, rejet références étrangères/absentes/
   incompatibles, pas de données privées ni identifiants d’autorité, rollback
   sur échec, exécution réelle du template importé.
8. **M02/M03/backoffice** : création/PATCH attachements, valeurs `null`/`false`/
   `0`/`""`/listes, bindings multiples/absents, promotion, `expectedUpdatedAt`
   + 409, revalidation, désactivation, modèle individuel, RBAC backoffice.

## 4. Nettoyage et conservation

Lister les IDs créés `RECETTE-M04B-*`. Supprimer les comptes temporaires,
organisations et données de test à la fin, sauf conservation explicite pour M05.
Ne jamais supprimer ou modifier les organisations/projets/données préexistants.
