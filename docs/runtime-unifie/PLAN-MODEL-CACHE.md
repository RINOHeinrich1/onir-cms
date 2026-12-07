# Plan — cache local des modèles et listes de modèles

## Périmètre

Uniquement les métadonnées `fiche_collectes` :

- un modèle par identifiant ;
- un modèle par clé ;
- la liste canonique des modèles d’une organisation.

Exclus :

- fiches ;
- données privées ;
- Search V2 ;
- projections ;
- décisions d’autorisation ;
- réponses IA.

## Architecture

```text
Node applicatif
→ L1 mémoire
→ L2 Valkey local
→ PostgreSQL si miss

Valkey central
→ invalidations uniquement
```

Entrée canonique :

```text
model-meta:<organizationId>:list
```

`findById` et `findByKey` dérivent de cette liste. Une seule invalidation de
préfixe : `model-meta:<organizationId>`.

## Flags et TTL

```text
RUNTIME_CACHE_MODEL_ENABLED=0|1
RUNTIME_CACHE_MODEL_WARM_ENABLED=0|1
RUNTIME_CACHE_MODEL_TTL_MS=300000
```

Le flag de cache et le flag de préchargement sont indépendants.

Le TTL modèle doit être supérieur à l’intervalle de warm-up existant.
Le warm-up historique des configurations ne doit pas changer de fréquence.

## Écrivains à couvrir

- `create` ;
- `createBundle` ;
- `updateVersion` ;
- `setRetrieval` ;
- `setDefaultScope` ;
- `delete` ;
- import de modèles ;
- seeding/migration.

### Cas `ensure_default_fiche_models()`

La fonction de migration `0113` crée des modèles avant le démarrage du runtime.
Elle ne peut pas publier d’invalidation applicative. Elle est donc traitée comme
un état froid : cache vide, première lecture depuis PostgreSQL.

Si ce seeding est un jour appelé au runtime, il devra passer par un use case
qui invalide `model-meta:<organizationId>`.

## Bypass

`bypassCache` contourne uniquement les lectures de cache.

Les écritures continuent d’invalider le préfixe modèle après COMMIT.

## TTL L1/L2

Le TTL L1 ne doit pas être recréé arbitrairement à partir de `configTtlMs`.

À l’implémentation :

- lire le TTL restant L2 (`PTTL`) ;
- poser en L1 le minimum entre ce TTL restant et la borne L1 ;
- si le TTL L2 est inconnu, ne pas prolonger l’entrée en L1.

Un test doit couvrir L2 → L1 et l’expiration réelle.

## Stale fill concurrent

Une lecture lente peut terminer après une invalidation et repeupler le cache.

Mitigation prévue :

1. lire une génération locale avant la lecture PostgreSQL ;
2. lire PostgreSQL ;
3. relire la génération ;
4. n’écrire le cache que si la génération n’a pas changé.

Si une génération inter-nœuds fiable est nécessaire, ajouter une révision de
cache par organisation ou une génération persistée.

## Contrôles sensibles

Les lectures de modèle peuvent être cachées. Les contrôles suivants restent
frais ou transactionnels :

- autorisation ;
- scope ;
- politique `fieldUsage` effective ;
- sélection de fiches ;
- OTP/consentement/reprise humaine ;
- quotas ;
- idempotence ;
- Search V2.

Aucun cache de modèle ne doit élargir un droit.

## Warm-up

Étendre le warmer existant sans changer son intervalle :

```text
liens récents
→ configs courantes
→ organisations distinctes
→ list(organizationId)
→ model-meta:<org>:list
```

Une organisation ne doit être préchargée qu’une fois par tick.

Le warm-up ne doit pas bloquer le démarrage ni casser le warm-up config en cas
d’erreur modèle.

## Tests obligatoires

### Unitaires

- hit `list`, `findById`, `findByKey` ;
- TTL L1/L2 ;
- bypassCache ;
- cache désactivé ;
- isolation organisation ;
- invalidation create/updateVersion/setRetrieval/setDefaultScope/delete ;
- createBundle une seule invalidation ;
- warm-up une organisation une seule fois.

### PostgreSQL

- lecture node1/node2 ;
- modification node1 → invalidation node2 ;
- import ;
- rollback ;
- `ensure_default_fiche_models()` ;
- absence de modèle périmé.

### Résilience

- invalidation manquée ;
- reconnexion Valkey ;
- rollback de transaction ;
- stale fill ;
- deux instances, deux Valkey locaux, un Valkey central.

## Rollout

1. décorateur et invalidation, flags OFF ;
2. tests unitaires ;
3. tests PostgreSQL ;
4. cache ON sur préprod ;
5. préchargement ON ;
6. validation deux nœuds ;
7. rapport final unique.

## Critères de sortie

```text
lectures répétées de modèles sans PostgreSQL pendant le TTL
modification modèle visible sur les deux nœuds après invalidation
aucune fiche mise en cache
Search V2 inchangé
warm-up config non régressé
```

## Limites attendues

- fenêtre de stale fill résiduelle si la génération inter-nœuds n’est pas
  persistée ;
- TTL best-effort en cas d’invalidation manquée ;
- pas de cache fiches/projections ;
- pas de cache Search V2.

## Points de vigilance complémentaires

### Écrivains SQL et triggers 0113

Les triggers de `0113` peuvent encore créer les modèles par défaut
(`connaissances`, `photos`, `liens`) lors de l’activité runtime legacy :

- `organizations_default_fiche_models` ;
- `base_connaissances_sync_fiche` ;
- `medias_sync_fiche`.

Ces écritures PostgreSQL ne publient pas d’invalidation applicative.
Le cache de liste peut donc ignorer un modèle par défaut nouvellement créé
jusqu’au TTL.

Décision de travail : conserver les modèles par défaut comme état bootstrap,
et vérifier après déploiement qu’ils existent déjà avant activation du cache.
Une couverture complète nécessitera un outbox/génération PostgreSQL (SC.06).

### Stale fill

La protection actuelle ne couvre pas encore toute la fenêtre :

```text
lecture DB
→ invalidation concurrente
→ écriture cache de l’ancienne valeur
```

Il manque une génération de cache persistée ou un verrou de lecture couvrant
l’écriture du résultat. Cette protection est nécessaire avant de considérer
le cache modèle comme totalement cohérent en multi-nœuds.
