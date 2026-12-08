# Correction stale fill — modèles et configuration courante

La migration 0129 ajoute des jetons de révision UUID distincts des versions métier :
`model-meta` par organisation, `link-config` par organisation et lien. Ils changent
transactionnellement via des triggers sur `fiche_collectes` et `chatbot_configs`,
y compris les insertions SQL de provisioning, les imports, les mises à jour de
portée/récupération et les suppressions. Un rollback conserve l'ancien jeton.

Les décorateurs interrogent le primaire PostgreSQL pour le jeton à chaque lecture
mutable. En cas de miss, le jeton est revérifié après le chargement. La clé est
fixée au jeton initial : même une écriture de cache après une mutation ne peut
polluer la clé suivante. Une lecture concurrente au COMMIT peut observer l'ancien
snapshot ; toute lecture commencée après le COMMIT utilise la nouvelle révision.
Un jeton absent ou illisible impose la lecture directe, jamais un hit ancien.
Les invalidations Pub/Sub existantes restent utiles pour libérer les anciennes
entrées, mais ne conditionnent plus la fraîcheur des clés versionnées. Les
écritures avec bypassCache ou flag OFF changent aussi la révision via SQL.

Contrepartie : un SELECT indexé sur chaque hit mutable, deux sur un miss, en plus
du chargement des données. Le cache économise le chargement/hydratation du
payload, pas l'aller-retour PostgreSQL. Aucun nouveau service. Le préchargement
et les flags existants restent inchangés. `config:<org>:<id>` reste inchangé et
suppose des snapshots immuables ; les migrations qui modifient ces snapshots,
les suppressions administratives ou une restauration DB nécessitent une purge
ou un changement de namespace global de cache et le redémarrage des nœuds.
Les révisions techniques sans FK conservent des tombstones sans contenu métier ;
le TRUNCATE des tables sources supprime les révisions du domaine correspondant.

Déploiement : appliquer la migration avant le nouveau code. Une version ancienne
continue de lire des clés non versionnées : la garantie n'est acquise qu'une fois
tous les nœuds et workers basculés. Pour une transition sûre, désactiver les
caches runtime sur tous les nœuds, déployer, vérifier, puis réactiver. Ne pas
supprimer la migration pour un rollback applicatif. Ne pas activer l'ancien
cache mutable sur des nœuds rollbackés sans accepter les anciennes limites.

Tests ciblés : `npm test -- tests/runtime-cache.test.ts` puis, sur base jetable,
`npm run test:integration -- tests/integration/runtime-cache-revisions.test.ts`.
Ces tests utilisent deux caches L1 indépendants pour simuler une notification
manquée, et de vraies écritures PostgreSQL pour les tests d'intégration.

Qualification préprod du 2026-12-08 : migration 0129 appliquée avant le code,
image `rapid-preprod-12246d4cdf87` déployée sur les deux nœuds (3200/3201).
Insertion et suppression SQL directes d'un modèle et d'une configuration
visibles sur le nœud 2 sans redémarrage ; retour à la version précédente après
suppression. L’invalidation de cache deux nœuds est validée pour les chemins testés.

## Mesures ciblées

Mesures du 2026-12-08 sur la base PostgreSQL de test jetable :

- lecture indexée de `runtime_cache_revisions` : 1 000 lectures séquentielles,
  878 ms au total, soit 0,88 ms par lecture (pool local, aller-retour inclus) ;
- liste modèle mise en cache : 2 lectures de révision sur un miss, 1 sur un hit ;
- tour conversationnel unifié normal : un seul `ficheCollectes.list`, donc
  +1 lecture de révision sur hit et +2 sur miss ;
- `currentForLink` n'est pas appelé par `sendMessage` : la résolution courante
  passe par `configs.findById` (clé `config:<org>:<id>` non versionnée), donc
  aucune lecture de révision `link-config` sur ce tour.
