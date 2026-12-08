# ADR 0174 — Caches des modèles et de la configuration courante : révisions transactionnelles et clés versionnées

## Statut

Accepté — implémenté.

## Date

2026-12-08.

## Références

- ADR 0076 — cache runtime local par nœud Next.js ;
- ADR 0171 — compatibilité du runtime avant alignement du cache distribué ;
- `docs/runtime-unifie/PLAN-MODEL-CACHE.md` ;
- `docs/runtime-unifie/CACHE-STALE-FILL.md` ;
- `src/infrastructure/db/runtime-cache-repositories.ts` ;
- `src/infrastructure/db/runtime-cache-revisions.ts` ;
- `src/infrastructure/cache/runtime-cache.ts` ;
- `src/infrastructure/db/fiche-collecte-repository.ts` ;
- `src/infrastructure/db/chatbot-config-repository.ts`.

## Contexte

Deux caches runtime mutables restent exploités après la purge des caches
spécialisés connaissances/médias :

```text
model-meta:<organizationId>:list
link-config:<organizationId>:<chatLinkId>
```

Ils sont adossés à PostgreSQL, avec un cache L1 mémoire et un L2 Valkey local.
Les écritures invalident le préfixe concerné après COMMIT, puis publient
l’invalidation sur le bus Valkey central.

Ce mécanisme présente une course de remplissage :

```text
lecture cache → miss
→ lecture PostgreSQL
→ écriture concurrente
→ invalidation du préfixe
→ écriture du cache avec l’ancienne valeur
→ valeur périmée jusqu’au TTL
```

Une invalidation perdue ou un redémarrage de Valkey peut également laisser une
valeur périmée jusqu’à expiration. Le TTL borne le problème mais ne le supprime
pas.

## Décision

### 1. Révision persistée par représentation mutable

La migration `0129` ajoute :

```sql
CREATE TABLE runtime_cache_revisions (
  namespace text NOT NULL CHECK (namespace IN ('model-meta', 'link-config')),
  organization_id uuid NOT NULL,
  scope_id uuid NOT NULL,
  revision uuid NOT NULL DEFAULT gen_random_uuid(),
  PRIMARY KEY (namespace, organization_id, scope_id)
);
```

Les révisions sont des **jetons d’égalité UUID**, pas des versions métier ni des
curseurs ordonnés.

- `model-meta` : `scope_id = organization_id` ;
- `link-config` : `scope_id = chat_link_id`.

Une révision absente ou illisible interdit tout hit et tout remplissage : la
lecture passe directement par PostgreSQL.

### 2. Incrément garanti par les triggers PostgreSQL

Des triggers `AFTER INSERT OR UPDATE OR DELETE` incrémentent la révision dans la
même transaction que l’écriture :

- `fiche_collectes` → `model-meta` ;
- `chatbot_configs` → `link-config`.

Ils couvrent les use cases, les imports, les écritures directes de provisioning,
les mises à jour de portée/récupération et les suppressions. Un rollback restaure
l’ancien jeton puisqu’il n’est jamais commité.

Des triggers `AFTER TRUNCATE` suppriment les révisions du domaine concerné. Un
`TRUNCATE` suivi d’une recréation produit donc de nouvelles clés.

Les triggers sont créés avant le bootstrap des scopes existants ; les
organisations et liens déjà présents reçoivent une révision initiale.

### 3. Clés de cache versionnées

```text
model-meta:<organizationId>:list:rev:<revision>
link-config:<organizationId>:<chatLinkId>:rev:<revision>
```

Le préfixe non versionné reste utilisé pour le nettoyage L1/L2 et le hot set.
L’invalidation Pub/Sub reste utile pour libérer les anciennes entrées, mais elle
ne conditionne plus la fraîcheur.

### 4. Protocole de lecture

Pour une lecture mutable :

1. lire la révision sur le primaire PostgreSQL ;
2. construire la clé versionnée ;
3. lire L1/L2 ;
4. en cas de miss, lire PostgreSQL ;
5. relire la révision ;
6. écrire le cache seulement si la révision n’a pas changé.

Même si une mutation survient entre la dernière relecture et `setJson()`, la
valeur est écrite sous l’ancienne révision : les lectures suivantes utilisent la
nouvelle clé. Un remplissage tardif ne peut donc pas polluer la génération
courante.

Une lecture commencée avant un COMMIT peut observer l’ancien snapshot ; toute
lecture commencée après le COMMIT lit la nouvelle révision.

### 5. Configuration par identifiant

`config:<organizationId>:<configId>` reste **non versionné**. Les versions de
configuration sont des snapshots immuables au runtime : aucun chemin applicatif
actif ne les modifie ni ne les supprime.

En revanche, une migration SQL qui modifie ces snapshots, une suppression
administrative ou une restauration PostgreSQL nécessite une purge des clés
`config:*` ou un changement de namespace global, avec redémarrage des nœuds.
Cette contrainte est documentée dans `CACHE-STALE-FILL.md`.

### 6. `currentForLink`

`currentForLink` reste fondé sur `MAX(version)` de `chatbot_configs`. Aucun
consommateur actif de cette lecture n’utilise `chat_links.current_config_id`
comme source de vérité.

`current_config_id` reste utilisé par d’autres chemins directs (résolution de
configuration par identifiant, lecture Search V2 et conversations), mais ces
chemins ne passent pas par le cache `currentForLink` et ne sont pas modifiés par
cette décision.

### 7. Tombstones

Les révisions techniques sont conservées sans FK après suppression d’une
organisation ou d’un lien. Ce sont des tombstones sans contenu métier. Aucun
mécanisme de nettoyage supplémentaire n’est introduit à ce stade.

### 8. Coût accepté

Chaque hit mutable ajoute un `SELECT` indexé sur le primaire ; un miss en ajoute
deux. Le cache évite le chargement et l’hydratation du payload, plus l’aller-retour
PostgreSQL. Le coût est mesuré sur un tour conversationnel avant/après ; il ne
doit pas introduire de régression excessive.

## Preuve d’absence de stale fill

```text
lecteur A : révision G1
écrivain B : COMMIT → G2
lecteur A : écriture sous G1
```

La clé `G1` devient orpheline. Toute lecture suivante utilise `G2`. La valeur
ancienne n’est jamais réutilisée après le commit de B.

## Couverture et cas particuliers

- `create`, `createBundle`, `updateVersion`, `setRetrieval`,
  `setDefaultScope`, `delete` : couverts par le trigger `fiche_collectes`.
- Import de modèles : couvert.
- `ensure_default_fiche_models()` : les inserts dans `fiche_collectes` sont
  couverts.
- Provisioning et insertions SQL directes de `chatbot_configs` : couverts.
- Rollback : révision inchangée.
- `TRUNCATE` : révisions supprimées ; les lectures passent en direct.
- Migrations modifiant `chatbot_configs` : nécessitent la purge `config:*` ou un
  changement de namespace global.

## Tests obligatoires

### Unitaires

- hit L1/L2 à révision constante ;
- miss puis PostgreSQL ;
- révision différente ⇒ clé différente ;
- stale fill modèle après le dernier contrôle ;
- stale fill configuration après le dernier contrôle ;
- révision indisponible ⇒ aucun hit ni remplissage ;
- `bypassCache` et cache désactivé ;
- isolation par organisation/lien.

### PostgreSQL

- triggers `INSERT`, `UPDATE`, `DELETE`, `TRUNCATE` ;
- rollback ;
- provisioning et insertion SQL directe ;
- deux caches L1 indépendants ;
- invalidation Pub/Sub manquée.

### Multi-nœuds

Qualification préprod du 2026-12-08 sur les nœuds 3200 et 3201, image
`rapid-preprod-12246d4cdf87` :

- insertion puis suppression SQL directe d’un modèle : visible sur le nœud 2 ;
- insertion puis suppression SQL directe d’une configuration : version 11
  visible sur le nœud 2, retour à la version 10 après suppression ;
- aucune notification Pub/Sub nécessaire pour ces lectures ;
- deux caches L1 indépendants et les tests d’intégration PostgreSQL couvrent
  les remplissages tardifs et les notifications manquées.

Deux Valkey locaux et la qualification de bascule restent à couvrir lors du
déploiement de production ; le test préprod ci-dessus valide le comportement
applicatif deux nœuds.

## Rollout

1. appliquer la migration avant le nouveau code ;
2. désactiver les caches runtime sur tous les nœuds pendant la bascule ;
3. déployer, vérifier les deux nœuds ;
4. réactiver les caches ;
5. ne pas supprimer la migration lors d’un rollback applicatif.

## Conséquences

### Positives

- stale fill supprimé structurellement pour `model-meta` et `link-config` ;
- cohérence multi-nœuds indépendante de la réception du bus ;
- couverture de tous les écrivains SQL connus ;
- invalidation conservée comme nettoyage seulement.

### Négatives et coûts

- un SELECT PostgreSQL par hit mutable ;
- table et triggers supplémentaires ;
- tombstones sans nettoyage ;
- `config:<id>` reste dépendant d’une purge lors des opérations qui modifient
  les snapshots.

## Alternatives écartées

- génération locale seule : dépend de la réception du bus ;
- révision uniquement dans Valkey : perte ou échec d’`INCR` non durable ;
- verrou consultatif PostgreSQL : sérialise lectures et écritures ;
- TTL seul : ne supprime pas le stale fill ;
- versionner `config:<id>` : inutile pour des snapshots runtime immuables, mais
  à reconsidérer si un chemin de modification runtime apparaît.

## Mesures

Mesures du 2026-12-08 sur la base PostgreSQL de test jetable :

- `runtime_cache_revisions` : 1 000 lectures indexées en 878 ms, soit 0,88 ms
  par lecture avec aller-retour pool local ;
- cache modèle : 2 lectures de révision sur miss, 1 sur hit ;
- `executeUnifiedDataSources` effectue un `ficheCollectes.list` par tour, soit
  +1 lecture de révision sur hit et +2 sur miss ;
- `sendMessage` résout la configuration courante via `configs.findById`, pas via
  `currentForLink`, donc aucune lecture `link-config` sur le tour standard.
