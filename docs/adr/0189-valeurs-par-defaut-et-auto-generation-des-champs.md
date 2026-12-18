# ADR 0189 — Valeurs par défaut et politiques d’auto-génération des champs de fiches

- **Statut :** Proposé
- **Date :** 2026-12-18
- **Références :** ADR-0187, ADR-0188, ADR-0179.
- **Portée :** valeurs par défaut, auto-incrémentation, UUID, timestamps automatiques, collecte IA, imports, recherches et vues métier.

## Contexte

Les champs d’un modèle de fiches peuvent être absents lors :

- de la saisie manuelle ;
- de la collecte par un assistant IA ;
- d’un import ou d’un appel API.

Cela produit des données incomplètes, des `created_at`/`updated_at` inutilisables dans les filtres et vues métier, et des difficultés à générer des identifiants ou des numéros de séquence fiables.

Il faut distinguer :

```text
valeur par défaut appliquée uniquement à la création
vs
champ recalculé automatiquement à la mise à jour
```

Et pour les nombres/chaînes, prévoir des politiques d’auto-génération adaptées aux bases de données :

```text
entier / nombre  → auto-incrément atomique
chaîne           → UUID v4
```

## Décision

### 1. Politiques supportées

Chaque champ peut porter une politique déclarative, versionnée avec le modèle de fiches.

```json
{
  "name": "created_at",
  "type": "datetime",
  "defaultPolicy": { "kind": "now" },
  "applyOn": "create",
  "autoUpdate": false
}
```

```json
{
  "name": "updated_at",
  "type": "datetime",
  "defaultPolicy": { "kind": "now" },
  "applyOn": "create_and_update",
  "autoUpdate": true
}
```

```json
{
  "name": "numero",
  "type": "integer",
  "defaultPolicy": { "kind": "autoIncrement" },
  "applyOn": "create",
  "autoUpdate": false
}
```

```json
{
  "name": "reference",
  "type": "text",
  "defaultPolicy": { "kind": "uuid" },
  "applyOn": "create",
  "autoUpdate": false
}
```

```json
{
  "name": "statut",
  "type": "select",
  "options": ["brouillon", "publie"],
  "defaultPolicy": { "kind": "literal", "value": "brouillon" },
  "applyOn": "create",
  "autoUpdate": false
}
```

#### Politiques autorisées

| Type de champ | Politique |
|---|---|
| `text`, `textarea`, `url`, `email` | `literal`, `uuid` |
| `integer`, `number` | `literal`, `autoIncrement` (entier uniquement) |
| `boolean` | `literal` |
| `select` | `literal` (doit être une option existante) |
| `multi` | `literal` (sous-ensemble des options) |
| `date` | `literal` (ISO), `today` |
| `datetime` | `literal` (ISO UTC), `now` |

Aucune expression JavaScript ou SQL libre n’est autorisée. Les seules fonctions sont celles de la liste blanche (`now`, `today`, `uuid`, `autoIncrement`).

### 2. Sémantique d’application

À la création :

```text
données reçues
  → normalisation
  → validation initiale des types
  → détection des champs absents
  → application des politiques de création
  → validation finale
  → enregistrement atomique
```

À la mise à jour :

```text
données reçues
  → validation
  → champs autoUpdate recalculés
  → validation finale
  → enregistrement atomique
```

Règles :

- une valeur explicitement fournie par l’utilisateur, l’IA ou l’import **n’est jamais écrasée** par un défaut de création ;
- un champ `autoUpdate` est recalculé à chaque modification réelle de la fiche (ex. `updated_at = now`) ;
- `created_at` et les identifiants auto-générés ne changent jamais après création ;
- `autoIncrement` et `uuid` s’appliquent uniquement à la création ;
- l’application est faite côté serveur, jamais uniquement côté formulaire ;
- les valeurs par défaut sont évaluées en UTC pour les dates/heures ;
- une valeur par défaut invalide pour le type/options est refusée à l’enregistrement du modèle et à l’exécution.

#### Champs absents

Est considéré comme absent :

```text
undefined
null
```

Une chaîne vide `""` reste une valeur saisie explicite, sauf règle de normalisation spécifique au type (à documenter). Pour les formulaires, un champ laissé vide peut être converti en `undefined` avant application des défauts.

### 3. Auto-incrément atomique et multi-tenant

Ne jamais calculer `MAX(valeur) + 1` : ce n’est pas sûr en concurrence.

Créer une table de compteurs atomiques :

```text
fiche_field_counters
  organization_id uuid
  fiche_collecte_id uuid
  field_name text
  next_value bigint
  updated_at timestamptz
  primary key (organization_id, fiche_collecte_id, field_name)
```

Acquisition dans la même transaction que l’écriture de la fiche :

```sql
INSERT INTO fiche_field_counters
  (organization_id, fiche_collecte_id, field_name, next_value)
VALUES ($org, $model, $field, 1)
ON CONFLICT (organization_id, fiche_collecte_id, field_name)
DO UPDATE SET next_value = fiche_field_counters.next_value + 1, updated_at = now()
RETURNING next_value;
```

Règles :

- compteur scopé par organisation, modèle et champ ;
- valeurs uniques et croissantes par périmètre ;
- les trous sont autorisés en cas de rollback/échec ;
- aucune réutilisation silencieuse d’une valeur ;
- pas de séquence globale inter-tenant ;
- un changement de version du modèle conserve le compteur ;
- une réinitialisation éventuelle est une opération administrateur explicite et auditée.

Pour `uuid` : utiliser `gen_random_uuid()` (UUID v4) côté PostgreSQL ou `crypto.randomUUID()` côté application, avec contrainte d’unicité si le champ est identifiant.

### 4. Modèle de données

Le modèle de fiches stocke la politique dans son snapshot versionné de champs :

```text
field.defaultPolicy
field.applyOn       -- create | create_and_update
field.autoUpdate    -- bool, uniquement pour now/today
```

Aucune migration destructive des fiches existantes. Les nouveaux champs de configuration sont optionnels ; absence = aucun défaut.

Ajouter un journal léger de provenance :

```text
fiche_field_audit
  id, organization_id, fiche_id, field_name,
  policy_kind, policy_value, applied_at, method
```

Il permet de distinguer une valeur saisie d’une valeur générée, sans polluer les données métier.

### 5. Collecte IA et formulaires

- Le prompt de collecte reçoit les champs avec politique par défaut : l’IA ne doit pas demander un champ déjà couvert par un défaut.
- Les formulaires affichent la valeur pré-remplie avec une mention « valeur par défaut », sauf champs système en lecture seule.
- L’utilisateur peut modifier un défaut non système avant enregistrement.
- Les champs `autoUpdate` et `autoIncrement` sont présentés comme gérés par le système (lecture seule ou indication explicite).
- Les imports et appels API appliquent exactement les mêmes règles serveur.

### 6. Recherche, Search V3/V4 et vues métier

Les champs alimentés par défaut deviennent des colonnes exploitables normalement :

- filtres `date` / `datetime` ;
- regroupements par jour/mois ;
- tri `created_at` / `updated_at` ;
- filtres sur statut par défaut ;
- filtres numériques sur auto-incrément.

Il faut ajouter le type `datetime` au catalogue sémantique et au compilateur SQL (cast JSONB typé, opérateurs de comparaison, `date_trunc`/`extract`), ainsi que le type `integer` si les modèles distingueent entier et nombre.

### 7. Fiches existantes et backfill

- Ajouter une politique à un modèle ne modifie pas les fiches existantes.
- Un backfill explicite peut être proposé, avec aperçu, lots, checkpoints et journal.
- Pour les fiches existantes, `created_at` peut être initialisé depuis `fiches.created_at` si disponible ; ne pas inventer de valeurs pour les autres champs sans validation.
- Le backfill est idempotent et ne remplace jamais une valeur non absente.

### 8. Sécurité et intégrité

- politiques déclaratives uniquement, aucune exécution arbitraire ;
- politiques scopées organisation + modèle + champ ;
- compteurs atomiques dans la transaction d’écriture ;
- aucune fuite de compteur inter-tenant ;
- validation type/options à l’enregistrement du modèle et à l’exécution ;
- audit des valeurs générées ;
- pas d’écrasement des valeurs explicitement fournies ;
- limites de taille et de type respectées.

## Alternatives rejetées

- `MAX(valeur)+1` : race condition et doublons en concurrence.
- Génération uniquement côté client : contournable, incohérente API/import/IA.
- Expressions libres ou SQL par champ : risque d’injection et de maintenance.
- Écraser une valeur fournie par un défaut : perte de données silencieuse.
- Backfill automatique de toutes les fiches existantes : dangereux et non prévisible.
- Séquence PostgreSQL globale : fuite et couplage inter-tenant.

## Plan d’implémentation

1. **Contrats & schéma** : types `defaultPolicy`, `applyOn`, `autoUpdate`, validation des politiques ; types `integer`/`datetime` si nécessaires.
2. **Compteurs multi-tenant** : migration `fiche_field_counters`, acquisition atomique, tests de concurrence et rollback.
3. **Application serveur** : pipeline création/mise à jour/import/collecte IA, ordre d’application, audit.
4. **UI modèle** : éditeur de politique par champ, prévisualisation, champs système en lecture seule.
5. **UI fiches / collecte** : pré-remplissage, mention défaut, ne pas demander les champs couverts à l’IA.
6. **Recherche & vues métier** : `datetime`/`integer` dans le catalogue sémantique, filtres et compilateur SQL.
7. **Backfill optionnel** : script/API avec dry-run, lots, reprise, rapport.
8. **Tests** : unitaires, concurrence, isolation multi-tenant, API, collecte, recherche, vues métier.

## Critères d’acceptation

- un champ absent avec défaut `literal` reçoit sa valeur côté serveur ;
- un `created_at` avec `now` est rempli à la création et ne change plus ;
- un `updated_at` avec `now` est mis à jour à chaque modification réelle ;
- un `numero` en `autoIncrement` est unique et croissant par organisation/modèle/champ, même en concurrence ;
- une `reference` en `uuid` est unique et valide ;
- une valeur explicitement fournie n’est jamais écrasée par un défaut de création ;
- l’IA de collecte ne demande pas les champs couverts par un défaut ;
- les fiches existantes ne sont pas modifiées sans backfill explicite ;
- aucune expression libre ni fuite inter-tenant.
