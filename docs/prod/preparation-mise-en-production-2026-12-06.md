# Préparation de mise en production — modèles de fiches unifiés

- **Date de la revue** : 2026-12-06
- **Statut** : préparation, aucun déploiement production effectué
- **Branche de travail** : `challenge/fiche-model-export-import`
- **Dernier commit examiné** : `5d79e02`
- **Base de comparaison** : `main` = `ce3bfb0`
- **Écart** : 41 commits, 315 fichiers, `+19 293 / -8 884`
- **Validation locale** : 1 450 tests OK, typecheck OK, build OK
- **Préprod** : image `rapid-preprod-2b5842f3c6b8`, smoke OK
- **Production actuelle** : `onir-cms-app-node1-green` en `0.46.0`

> Ce document ne contient aucun secret. Les valeurs sensibles restent dans les
> fichiers d'environnement de production et ne doivent pas être copiées ici.

---

## 1. Architecture de production constatée

### Hôte et points d'entrée

```text
Hôte public : 51.38.83.166
Docker      : oui
Kubernetes  : non
Reverse proxy : nginx hôte
```

Domaines applicatifs :

```text
magic-panel.onir-cms.tech   → backoffice
magic-link.onir-cms.tech    → liens publics, widgets, API publiques
cms-backoffice.onirtech.com → redirection vers magic-panel
```

### Applications

```text
onir-cms-app-node1-blue    0.45.0   0.0.0.0:3101 → 3000
onir-cms-app-node1-green   0.46.0   0.0.0.0:3102 → 3000
```

Les deux conteneurs répondent :

```text
GET http://127.0.0.1:3101/api/health → ok
GET http://127.0.0.1:3102/api/health → ok
```

### Données et stockage

```text
PostgreSQL     : 10.88.0.1:5432      (externe au réseau Docker applicatif)
Valkey central : 10.88.0.1:6379      (temps réel / invalidation cache)
SeaweedFS/S3   : 10.88.0.1:8333      bucket onir-cms-prod
```

### Cache runtime

```text
Conteneur         : onir-cms-runtime-cache
Image             : valkey/valkey:8-alpine
RUNTIME_CACHE     : activé
RUNTIME_CACHE_URL : runtime-cache:6379
VALKEY_URL        : 10.88.0.1:6379
PREFIX            : onir:runtime:v1
```

Architecture du cache existant :

```text
L1 mémoire par conteneur
L2 Valkey partagé blue/green
invalidation centrale par publication sur VALKEY_URL
```

Le cache est partagé entre les deux nœuds applicatifs. Il est valide pour un
déploiement blue/green.

### Ressources observées

Échantillon ponctuel :

```text
green : CPU 0.31 % · RAM 228 MiB
blue  : CPU 1.21 % · RAM 154 MiB
cache : CPU 8.68 % · RAM 7.4 MiB
```

La charge observée est faible. Ces valeurs ne constituent pas un test de charge.

### Préproduction

```text
Répertoire : /opt/onir-cms-preprod
Application : 3200
Blue/green  : 3201
PostgreSQL  : 5436
Cache       : onir-valkey-test / override dédié
```

La préproduction est séparée de la production et possède sa propre base.

---

## 2. Drift d'exploitation à traiter

### 2.1 Nginx pointe vers 3100, qui n'écoute pas

Configuration nginx chargée :

```text
magic-panel.onir-cms.tech → proxy_pass http://127.0.0.1:3100
magic-link.onir-cms.tech  → proxy_pass http://127.0.0.1:3100
```

Constat :

```text
127.0.0.1:3100  → connexion refusée
127.0.0.1:3101  → 200
127.0.0.1:3102  → 200
magic-panel     → 200
```

Il existe donc une topologie de routage qui n'est pas expliquée par la seule
configuration nginx visible. À clarifier avant toute bascule :

- proxy externe devant le VPS ?
- règle de bascule blue/green non documentée ?
- configuration nginx non rechargée ?
- autre load balancer ?

**Ne pas modifier ce routage avant d'avoir compris le chemin réel du trafic.**

### 2.2 Le script de déploiement ne correspond pas au runtime observé

`/opt/onir-cms/deploy.sh` utilise :

```text
docker-compose.release.yml
app sur 3100
service db local
```

Or la production observée utilise :

```text
deux conteneurs blue/green 3101 et 3102
PostgreSQL externe 10.88.0.1:5432
aucun service db en cours dans le projet compose release
```

Le script ne doit pas être utilisé tel quel pour cette mise en production.

### 2.3 Le backup PostgreSQL quotidien est cassé

Commande cron :

```text
30 3 * * * /opt/onir-cms/backup.sh
```

`backup.sh` exécute :

```text
docker compose ... exec -T db pg_dump ...
```

Or :

```text
le service compose "db" ne tourne pas
le journal contient : service "db" is not running
```

Les derniers fichiers de backup base sont des fichiers gzip de **20 octets**,
donc vides :

```text
db-20261206T033001Z.sql.gz  20 octets
db-20261205T033001Z.sql.gz  20 octets
...
```

Le dernier dump base non vide connu est ancien et ne couvre pas l'état actuel.

**C'est un préalable bloquant à la migration destructive.**

Le backup média local existe (environ 18 Mo), mais la production utilise S3.
Il faut donc vérifier aussi la sauvegarde réelle du bucket S3/SeaweedFS.

Actions obligatoires :

1. corriger `backup.sh` pour dumper la base externe réellement utilisée ;
2. produire un dump immédiat ;
3. vérifier la taille et l'intégrité du dump ;
4. tester une restauration sur une base jetable ;
5. vérifier la sauvegarde S3 ;
6. conserver un dump hors de l'hôte avant migration.

---

## 3. État des données de production

Constats effectués le 2026-12-06 :

```text
liens totaux                         : 30
liens avec template                  : 23
liens avec contrats de données       : 6
canaux avec contrats de données      : 8

template_data_bindings               : 0 ligne
chat_link_data_bindings              : 0 ligne
template_reader_credentials          : 0 ligne
template_data_audit                  : 0 ligne
template_fiche_data_bindings         : table absente
```

La production tourne encore en `0.46.0`, donc les migrations `0120`, `0121` et
`0122` ne sont pas appliquées.

### Liens concernés par des contrats de données

| Lien | Version template |
|---|---|
| Assistant Gonzague Havet | `1.5.1` |
| Fanja — Tany & Trano Immo | `1.5.1` |
| Démo ONIR CMS — immersive | `4.44.0` |
| Démo prospection hôteliers Madagascar | `4.44.0` |
| Présentation ONIRTECH | `4.44.0` |
| RINO PRODUCTION | `4.44.0` |

Après suppression du runtime SQL, ces 6 liens et 8 canaux devront avoir un
binding de fiches publié, sinon ils retourneront `DATA_UNBOUND`.

### Capacité base

```text
max_connections      : 100
connexions observées : 16
pool applicatif      : 10 par conteneur
```

Avec deux conteneurs, le plafond applicatif est de 20 connexions. Il reste de
la marge, mais le chemin de lecture des fiches utilise ce même pool.

---

## 4. Migrations concernées

```text
0120_template_fiche_data_bindings.sql
0121_template_fiche_conditions.sql
0122_drop_legacy_template_data.sql   ← destructive
```

`0122` supprime :

```text
chat_link_data_bindings
template_data_bindings
template_reader_credentials
schéma template_read
rôles template_reader et template_reader_login
```

Les tables legacy sont vides en production, donc aucune configuration métier
n'est perdue par le `DROP`. Le risque principal est l'exécution de `0122`
pendant que les anciens conteneurs `0.45.0` / `0.46.0` tournent encore.

---

## 5. Risques de mise en production

### Bloquants

| Risque | Détail | Action |
|---|---|---|
| Backup base invalide | dumps de 20 octets, service `db` absent | corriger et vérifier un dump réel |
| Migration `0122` avec anciens nœuds | les anciens conteneurs utilisent encore les tables supprimées | arrêter les anciens avant migration ou déployer en deux temps |
| 8 canaux sans binding fiches | `DATA_UNBOUND` après suppression SQL | configurer et publier les bindings |
| Routage nginx 3100 inexpliqué | 3100 n'écoute pas, public répond quand même | clarifier la topologie avant bascule |

### Élevés

| Risque | Détail | Action |
|---|---|---|
| Pas de cache sur les projections de fiches | chaque chargement lit et projette les fiches | brancher le cache runtime existant |
| Route image coûteuse | chaque image relit lien + binding + collection + modèles | requête directe par fiche, cache, rate limit |
| Version de modèle stricte | modifier un modèle invalide les bindings existants | avertir et republier |
| Audit non borné | une ligne par chargement, sans rétention visible | purge/partitionnement |
| Pas de réplica DB | lecture et écriture sur la même base | surveiller, prévoir un réplica si charge |

### Moyens

| Risque | Détail |
|---|---|
| Conditions JSONB non indexées | acceptable aux volumes actuels, à mesurer |
| Permissions de configuration | les marketeurs ne peuvent pas publier (`visualtemplates:create` admin seulement) |
| Cache fiche non encore modélisé | clé et invalidation à définir avant activation |
| Hôte unique | blue/green protège du déploiement, pas de la panne de l'hôte |

---

## 6. Cache : décision et adaptation

Le cache existant est conservé. Il ne faut pas ajouter une nouvelle brique.

Pour les projections de fiches, utiliser :

```text
getRuntimeCache()
```

Clé proposée :

```text
fiche-data:<organizationId>:<bindingId>:<bindingRevision>:<modelVersion>:<conditionsHash>:<maxRows>
```

TTL recommandé :

```text
10 à 30 secondes
```

Invalidation nécessaire sur :

- publication ou désactivation d'un binding ;
- modification d'une fiche ;
- modification du modèle ;
- changement de conditions ;
- changement de version de template.

Le cache doit rester best-effort : une panne Valkey ne doit pas empêcher
l'affichage. Les erreurs de cache sont déjà ignorées par `RuntimeCache`.

En blue/green, conserver le même préfixe tant que le format est compatible.
Changer `RUNTIME_CACHE_PREFIX` en cas de rupture de format.

Le cache existant est valide et déjà partagé. Il n'est simplement pas encore
utilisé pour les données de fiches.

---

## 7. Scalabilité : adaptation nécessaire ?

Aucun nouveau service n'est nécessaire.

Adaptations recommandées :

1. brancher les projections de fiches sur le cache runtime ;
2. optimiser `/api/chat/template-resource` :
   - requête directe de la fiche ;
   - cache du binding et du modèle ;
   - rate limiting ;
   - éviter la lecture de toute la collection pour chaque image ;
3. surveiller le pool PostgreSQL avec deux nœuds ;
4. prévoir une rétention pour `template_data_audit` ;
5. mesurer les conditions JSONB sur les volumes réels ;
6. clarifier le routage nginx.

Le risque de scalabilité n'est pas immédiat au volume actuel. Il le devient si
plusieurs pages riches en images sont chargées simultanément, car chaque image
peut déclencher une lecture complète de collection.

---

## 8. Plan de mise en production proposé

### Phase 0 — Préflight

- [ ] clarifier nginx 3100/3101/3102 ;
- [ ] corriger `backup.sh` pour la base externe ;
- [ ] produire un dump immédiat ;
- [ ] vérifier l'intégrité du dump ;
- [ ] tester une restauration ;
- [ ] vérifier la sauvegarde S3 ;
- [ ] vérifier les 8 canaux et leurs bindings attendus ;
- [ ] vérifier les templates installés et versions ;
- [ ] valider la procédure blue/green réelle.

### Phase 1 — Préprod finale

- [ ] configurer `library` et `album` sur les données réelles ;
- [ ] tester images internes et externes ;
- [ ] tester conditions ;
- [ ] tester focus et hydratation ;
- [ ] tester conflit de révision ;
- [ ] tester permissions admin/marketeur/lecteur ;
- [ ] test de charge page + images.

### Phase 2 — Fenêtre de maintenance

- [ ] annoncer la fenêtre ;
- [ ] arrêter blue et green ;
- [ ] exécuter les migrations `0120`, `0121`, `0122` ;
- [ ] démarrer la nouvelle version ;
- [ ] vérifier `/api/health` ;
- [ ] vérifier login et pages critiques ;
- [ ] configurer et publier les 8 bindings ;
- [ ] smoke tests.

### Phase 3 — Post-déploiement

- [ ] surveiller les logs ;
- [ ] surveiller `pg_stat_activity` ;
- [ ] surveiller la mémoire cache ;
- [ ] surveiller `template_data_audit` ;
- [ ] vérifier les 6 liens à contrats de données ;
- [ ] vérifier les images ;
- [ ] conserver l'ancien image tag pour rollback code.

---

## 9. Rollback

Après `0122`, le retour au runtime SQL n'est plus possible sans restauration.

Procédure :

```text
1. arrêter la nouvelle version
2. restaurer le dump PostgreSQL
3. redémarrer l'image 0.46.0
4. restaurer les médias si nécessaire
5. vérifier les liens SQL
```

Conditions :

- dump valide et testé ;
- image 0.46.0 disponible ;
- accès aux secrets ;
- fenêtre de maintenance.

---

## 10. Décisions encore ouvertes

1. Faut-il activer le cache des projections avant la production ou après le
   premier palier de charge ?
2. Faut-il optimiser la route image avant la production ?
3. Quelle est la topologie réelle entre nginx 3100 et les conteneurs 3101/3102 ?
4. Les 8 canaux doivent-ils être configurés manuellement ou via un script ?
5. Quelle politique de rétention pour `template_data_audit` ?
6. Quelle règle de permission pour la configuration des sources :
   - admin uniquement ;
   - ou `links:update` + `visualtemplates:read`.

---

## 11. Conclusion

La production n'a pas besoin d'une nouvelle infrastructure de cache : le cache
Valkey blue/green est déjà en place, partagé et invalidé de manière centrale.

Les vrais préalables sont :

```text
backup base réellement fonctionnel
+ arrêt des anciens conteneurs avant migration destructive
+ configuration des 8 canaux
+ clarification du routage nginx
+ décision sur le cache des projections et la route image
```

Une mise en production en pilote limité est envisageable après la phase 0 et la
phase 1. Une mise en production à trafic significatif doit attendre
l'optimisation de la route image et, idéalement, l'activation du cache des
projections de fiches.
