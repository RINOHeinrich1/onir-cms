# ADR 0188 — Compilateur DSL vers SQL : architecture, fidélité, observabilité et audit

- **Statut :** Proposé
- **Date :** 2026-12-17
- **Références :** ADR-0169, ADR-0179, ADR-0187.
- **Portée :** compilateur déterministe DSL JSON → SQL PostgreSQL pour les vues métier, génération SQL à partir des plans IA, fidélité sémantique, sécurité et observabilité.

## Contexte

ADR-0187 définit le workflow des vues métier : l’IA produit un plan DSL JSON + des valeurs de test, un moteur déterministe valide/compile/exécute, et l’IA ne produit jamais de SQL exécuté.

Le présent ADR détaille :

1. l’architecture du compilateur DSL → SQL ;
2. l’algorithme de génération et les types de requêtes produites ;
3. les garanties de fidélité entre plan et SQL ;
4. l’observabilité, l’audit et les signaux d’exploitation ;
5. les règles de sécurité multi-tenant appliquées par le compilateur et l’exécuteur.

Le compilateur est du code applicatif déterministe. Il n’appelle jamais l’IA et ne lit jamais les données pour décider de la traduction.

## Décision

### 1. Architecture en couches

```text
Plan DSL JSON validé
  ↓
1. Semantic Resolver
  alias → champ du catalogue, type, nullabilité, relation, source physique
  ↓
2. Type Checker
  types, compatibilités, agrégats, groupement, paramètres
  ↓
3. Logical Planner
  opérateurs logiques : Scan, Join, Filter, Project, Aggregate, Having, Sort, Limit
  ↓
4. Physical Planner
  choix vue SQL analytics.fiche_*_v* ou expressions JSONB typées
  ↓
5. SQL AST Builder
  construction d’un AST SQL interne (aucune concaténation de chaînes)
  ↓
6. PostgreSQL Renderer
  rendu SQL paramétré $n + quote identifiers issus du catalogue
  ↓
7. Compiler Verifier
  SELECT-only, paramètres, organisation, colonnes de sortie, limites
  ↓
CompiledQuery {
  sql,
  params,
  outputColumns,
  referencedModels,
  referencedFields,
  modelVersions,
  planHash,
  sqlHash,
  dslVersion,
  compilerVersion
}
```

Modules cibles :

```text
src/domain/business-views/
  dsl.ts
  plan.ts
  validation.ts
  type-system.ts
  sql-ast.ts

src/application/use-cases/business-views/
  compile-business-view.ts

src/infrastructure/db/business-views/
  semantic-resolver.ts
  logical-planner.ts
  physical-planner.ts
  sql-ast-builder.ts
  postgres-renderer.ts
  compiler-verifier.ts
```

Le compilateur est une fonction déterministe :

```text
compile(plan validé, catalogue, versions) → CompiledQuery | CompilationError
```

Même plan + même catalogue + même version de compilateur = même SQL, même hash, mêmes colonnes de sortie.

### 2. Entrée et sortie du compilateur

Entrée :

```json
{
  "dslVersion": 1,
  "organizationId": "org_...",
  "plan": { "...": "..." }
}
```

Le compilateur reçoit également le `SemanticContext` résolu côté serveur :

- champs autorisés ;
- alias et chemins ;
- types et nullabilité ;
- relations autorisées ;
- version des modèles ;
- disponibilité des vues SQL.

Sortie :

```json
{
  "ok": true,
  "sql": "WITH ... SELECT ...",
  "params": [
    { "name": "org", "type": "uuid" },
    { "name": "dateDebut", "type": "date" }
  ],
  "outputColumns": [
    { "alias": "total", "type": "numeric" }
  ],
  "referencedModels": ["mdl_..."],
  "referencedFields": ["f3", "f4"],
  "modelVersions": { "mdl_...": 3 },
  "planHash": "sha256:...",
  "sqlHash": "sha256:...",
  "dslVersion": 1,
  "compilerVersion": "1.0.0"
}
```

En erreur :

```json
{
  "ok": false,
  "errors": [
    {
      "code": "FIELD_NOT_GROUPABLE",
      "path": "plan.groupBy[0].field",
      "message": "Le champ f4 ne peut pas être utilisé dans groupBy.",
      "expected": "champ groupable",
      "received": "f4"
    }
  ]
}
```

### 3. Algorithme de compilation

#### Étape A — Vérification du plan validé
Le compilateur revérifie les invariants critiques :

- version DSL supportée ;
- AST conforme ;
- aucun opérateur inconnu ;
- aucun alias hors catalogue ;
- aucune valeur SQL libre ;
- limites de complexité respectées.

#### Étape B — Résolution sémantique
Chaque `field` est résolu :

```text
alias DSL
  → modelId
  → modelVersion
  → fieldName
  → type
  → nullable
  → colonne de vue ou chemin JSONB
```

Chaque `param` est résolu avec son type. Chaque relation de jointure est vérifiée contre le catalogue.

#### Étape C — Construction du plan logique

```text
Scan(model, version)
Join(type, leftKey, rightKey)
Filter(condition)
Project(expressions)
Aggregate(groupKeys, metrics)
Having(condition)
Sort(keys)
Limit(n)
```

Règles :

- l’ordre logique est préservé ;
- un `Filter` avant agrégation reste avant agrégation ;
- un `Having` reste après agrégation ;
- aucune réécriture sémantique non testée en v1 ;
- pas de réordonnancement de jointures ;
- pas de pushdown à travers un `LEFT JOIN`.

#### Étape D — Choix physique des sources

Pour chaque modèle :

```text
si vue analytics.fiche_<modelId>_v<version> disponible et compatible :
    ScanView(schema=analytics, table=analytics.fiche_...)
sinon :
    ScanJsonbTable(fiches, fiche_collecte_id, modelVersion)
    avec expressions JSONB typées et gardées
```

Les expressions JSONB utilisent systématiquement des gardes de type (`jsonb_typeof`, regex de date, `CASE WHEN`) et des casts contrôlés.

#### Étape E — Construction de l’AST SQL
Le compilateur construit un AST interne, pas une chaîne :

```text
SelectStatement
  with: Cte[]
  select: SelectItem[]
  from: Relation
  joins: JoinClause[]
  where: Expr | null
  groupBy: Expr[]
  having: Expr | null
  orderBy: OrderItem[]
  limit: Expr | null
```

Aucune valeur utilisateur n’est concaténée. Les valeurs deviennent des paramètres `$n`.

#### Étape F — Injection de la sécurité

Le compilateur injecte `organization_id = $org` dans chaque source et chaque jointure. Le prédicat est toujours généré par le compilateur, jamais fourni par l’IA.

Il applique :

- plafond `LIMIT` serveur ;
- plafond de complexité ;
- liste blanche des fonctions et opérateurs ;
- identifiants uniquement issus du catalogue ;
- paramètres liés.

#### Étape G — Rendu PostgreSQL

Le renderer produit un SQL lisible et stable :

- CTE nommées de façon déterministe (`source_0`, `filtered`, `aggregated`) ;
- alias stables ;
- placeholders `$1`, `$2`, etc. ;
- formatage canonique ;
- `LIMIT` toujours présent ou borné côté serveur.

#### Étape H — Vérification post-rendu

Avant de retourner `CompiledQuery` :

- le SQL est-il un `SELECT`/`WITH` uniquement ?
- aucun `INSERT`, `UPDATE`, `DELETE`, `DDL`, `COPY`, `CALL`, `DO` ?
- le nombre de placeholders correspond-il aux paramètres ?
- chaque source contient-elle le prédicat d’organisation ?
- toutes les colonnes de sortie ont-elles un alias et un type ?
- le `sqlHash` est-il calculé ?
- la version du compilateur est-elle enregistrée ?

### 4. Correspondance DSL → SQL

| Nœud DSL | Plan logique | SQL généré |
|---|---|---|
| `source` | `Scan` | `FROM vue` ou `FROM fiches` |
| `join` | `Join` | `INNER JOIN` / `LEFT JOIN ... ON` |
| `compare` / `logical` | `Filter` | `WHERE ...` |
| `groupBy` | `Aggregate` | `GROUP BY ...` |
| `metric` | `Aggregate` | `COUNT`, `SUM`, `AVG`, `MIN`, `MAX`, `percentile_cont` |
| `having` | `Having` | `HAVING ...` |
| `orderBy` | `Sort` | `ORDER BY ... ASC/DESC NULLS FIRST/LAST` |
| `limit` | `Limit` | `LIMIT ...` |
| `field` | colonne | colonne vue ou expression JSONB typée |
| `literal` | constante | paramètre lié |
| `param` | variable | paramètre lié |
| `case` | expression | `CASE WHEN ... THEN ... ELSE ... END` |
| `call` | fonction autorisée | fonction SQL whitelistée |

### 5. Familles de SQL produites

Le compilateur génère toujours du SQL PostgreSQL en lecture seule, sous forme de :

```text
SELECT ...
WITH ... SELECT ...
```

Familles couvertes en v1 :

1. sélection détaillée avec filtres ;
2. agrégation sans groupement ;
3. groupement + métriques ;
4. `HAVING` ;
5. jointures `INNER`/`LEFT` déclarées ;
6. séries temporelles (`date_trunc`, `extract`) ;
7. agrégats conditionnels (`CASE WHEN` + agrégat) ;
8. `COUNT DISTINCT` ;
9. tri + limite ;
10. paramètres typés ;
11. fallback JSONB typé ;
12. lecture de vues `analytics.fiche_*_v*`.

Non couverts en v1 et refusés explicitement :

- DML/DDL ;
- SQL dynamique ;
- sous-requêtes corrélées libres ;
- fonctions fenêtres libres ;
- regex arbitraires ;
- fonctions SQL utilisateur ;
- opérateurs ensemblistes avancés ;
- accès aux tables système.

### 6. Fidélité et tests

#### Contrat

```text
exécuter(compiler(plan)) ≡ interpréter(plan)
```

#### Moyens de preuve

1. **Tests golden** :
   - plan DSL → SQL exact ;
   - paramètres exacts ;
   - colonnes de sortie exactes ;
   - hash exact.
2. **Évaluateur de référence en mémoire** :
   - évalue l’AST DSL sur de petits jeux de données ;
   - comparaison avec le résultat PostgreSQL.
3. **Tests différentiels / propriétés** :
   - plans générés aléatoirement ;
   - comparaison SQL compilé vs évaluateur ;
   - comparaison vue SQL vs JSONB typé.
4. **Tests de cas limites** :
   - NULL, chaîne vide, type JSONB invalide ;
   - division par zéro / `NULLIF` ;
   - agrégat sur ensemble vide ;
   - dates aux bornes, fuseau UTC ;
   - `COUNT DISTINCT` et médiane ;
   - `HAVING` sur métrique ;
   - jointure sans correspondance (`INNER` vs `LEFT`) ;
   - `ORDER BY` + `LIMIT` avec égalités ;
   - RLS et tentative cross-tenant.
5. **Validation SQL indépendante** :
   - SQLGlot en CI ou sidecar ;
   - parseur PostgreSQL (`PREPARE` / `EXPLAIN`) en tests d’intégration ;
   - vérification qu’aucune clause interdite n’est présente.
6. **Versionnement du compilateur** :
   - `compilerVersion` dans chaque artefact ;
   - les plans golden de la version N doivent être rejoués avec la N+1 ;
   - tout changement de sémantique de compilation est documenté et versionné.

### 7. Observabilité

L’observabilité est obligatoire : un compilateur qui produit du SQL exécutable doit être traçable sans exposer les données sensibles.

#### 7.1 Identifiants de corrélation

Chaque opération porte :

```text
requestId
traceId
organizationId
actorId
businessViewId (si existant)
conversationId (si présent)
planHash
sqlHash
dslVersion
compilerVersion
modelVersions
```

#### 7.1 bis. Événements temps réel de construction de plan

La construction d’une vue métier émet un flux d’événements ordonnés (`runId`, `seq`, `attempt`, `stage`, `status`, `durationMs`, `errors`, `diagnosis`) consommable en temps réel (SSE) et persistable pour audit :

```text
run.started
scope.resolved
catalog.loaded
ai.plan.started
ai.plan.completed
validation.completed
diagnostic.created
repair.started
ai.repair.completed
compile.completed
test.started
test.completed
ai.confirmation.completed
explanation.completed
view.saved
run.failed
```

Chaque tentative est tracée séparément avec son plan brut (détail technique), ses erreurs, son diagnostic et l’instruction de réparation. Aucune donnée sensible n’est exposée dans le flux.

#### 7.2 Trace d’étapes

Chaque compilation/exécution journalise des événements structurés par étape :

```text
resolve_scope
semantic_context
ai_generate
validate_dsl
typecheck
lower_logical
choose_sources
emit_sql_ast
render_sql
validate_sql
security_check
execute_test
repair_attempt
save_view
execute_sql
```

Chaque événement contient :

```json
{
  "event": "compiler.render_sql",
  "traceId": "...",
  "organizationId": "...",
  "businessViewId": "...",
  "dslVersion": 1,
  "compilerVersion": "1.0.0",
  "sourceMode": "sql_view | jsonb",
  "durationMs": 12,
  "status": "ok",
  "planHash": "...",
  "sqlHash": "..."
}
```

#### 7.3 Métriques

Collecter au minimum :

```text
business_view_generation_total
business_view_generation_success_total
business_view_generation_failure_total
business_view_repair_attempts_total
business_view_compile_duration_ms
business_view_validation_errors_total
business_view_compile_rejected_total
business_view_execute_duration_ms
business_view_execute_rows_returned
business_view_execute_rows_scanned_estimate
business_view_execute_timeout_total
business_view_execute_empty_total
business_view_sql_hash_mismatch_total
business_view_maintenance_failed_total
business_view_rls_denied_total
business_view_cross_tenant_attempt_total
business_view_view_source_total{sourceMode}
business_view_jsonb_fallback_total
business_view_cache_hit_total
business_view_materialization_lag_seconds
```

Les métriques doivent être dimensionnées par :

- `organizationId` uniquement dans les systèmes internes autorisés ;
- `dslVersion`, `compilerVersion`, `sourceMode` ;
- jamais par des valeurs de champs métier sensibles.

#### 7.4 Traces et logs

- logs structurés JSON ;
- aucun paramètre sensible en clair dans les logs : masquage ou hash ;
- pas de valeur de champ client dans les logs ;
- conserver les erreurs structurées (`code`, `path`, `expected`, `received` sans données sensibles) ;
- conserver les traces des tentatives de réparation (nombre, codes d’erreur, durée) ;
- audit append-only des exécutions et refus.

#### 7.5 Alertes / SLO

Alertes recommandées :

- taux d’échec de génération > seuil ;
- taux de réparation élevé ;
- p95 de compilation anormal ;
- p95 d’exécution anormal ;
- taux de timeouts ;
- augmentation des refus RLS ;
- `sql_hash_mismatch` > 0 ;
- vue SQL manquante ou désynchronisée ;
- échec de reconstruction de vue ;
- tentative cross-tenant > 0.

### 8. Sécurité et audit

Le compilateur ne fait pas confiance au plan IA, mais il ne fait pas non plus confiance au SQL sauvegardé :

- réautorisation à chaque exécution ;
- vérification du hash SQL et des versions ;
- transaction `READ ONLY` ;
- rôle DB dédié ;
- RLS active ;
- vues en `security_invoker` ;
- `organization_id` injecté par le compilateur ;
- timeout, limites de lignes et de taille ;
- aucun SQL brut exécuté depuis une réponse IA ;
- journalisation de toute exécution avec `organizationId`, `actorId`, `businessViewId`, `planHash`, `sqlHash`.

### 9. Observabilité du cycle de vie des vues

Un événement d’audit est émis pour :

```text
business_view.created
business_view.validation_failed
business_view.repair_attempt
business_view.tested
business_view.activated
business_view.execution_started
business_view.execution_succeeded
business_view.execution_failed
business_view.broken
business_view.stale
business_view.recompiled
```

### Invariants de robustesse issus des essais réels

Les essais sur PostgreSQL réel ont mis en évidence quatre invariants obligatoires :

1. **Précédence des casts JSONB** : toute extraction texte doit être parenthésée avant le cast :
   `(data ->> 'prix')::numeric`, `(data ->> 'date')::date`, `(data ->> 'flag')::boolean`.
   Ne jamais écrire `data ->> 'prix'::numeric` (PostgreSQL caste alors le littéral `'prix'`).
2. **Paramètres d’organisation** : un seul cast `::uuid` par placeholder ; pas de `$1::uuid::uuid`.
3. **Alias d’ordre** : `orderBy.target` peut référencer soit un alias de sortie, soit un champ sélectionné/groupé ; le compilateur le normalise vers l’alias de sortie. Un champ sélectionné sous plusieurs alias exige l’alias explicite.
4. **Erreurs d’exécution exploitables** : l’exécuteur expose `code`, `dbCode` et un message assaini dans l’erreur structurée et le diagnostic, afin que la réparation IA dispose de la cause réelle. Le message utilisateur reste neutre.
5. **Schéma et validateur alignés** : le JSON Schema des expressions énumère chaque nœud (`field`, `literal`, `param`, `compare`, `logical`, `not`, `arithmetic`, `case`, `call`) ; les métadonnées de paramètre (`label`, `description`) sont autorisées et validées de la même manière côté schéma et côté serveur.
6. **Séparation plan / compilation / exécution** : une erreur PostgreSQL est classée `execution_error`, pas `COMPILATION_FAILED` ; le SQL compilé, son hash et `dbCode/dbMessage` sont tracés dans l’événement d’échec sans exposer les valeurs sensibles.
8. **Bug compilateur SQL non réparable par le plan** : une erreur PostgreSQL de syntaxe (`42601`) ou de type de paramètre (`42P18`) est classée `compiler`, arrête la boucle de réparation IA et expose le SQL généré, son hash et l’erreur DB.
11. **Normalisation heuristique d’enveloppe** : avant validation, un normaliseur déterministe peut ajouter `dslVersion: 1` si absent (et `kind:"plan"` si un objet `plan` non ambigu est présent), ou envelopper un plan nu strictement reconnaissable. Il ne remplace jamais une version présente, n’invente ni ne supprime aucun champ métier, et chaque correction est émise dans la timeline (`normalize.completed`).
10. **Timeouts SQL non paramétrables avec SET** : PostgreSQL n’accepte pas `SET LOCAL statement_timeout = $1` (erreur 42601). L’exécuteur utilise `SELECT set_config('statement_timeout', $1, true)` et `set_config('lock_timeout', $1, true)` avec des valeurs bornées côté serveur.
9. **SQL généré visible** : chaque événement `compile.completed` et chaque échec d’exécution portent le SQL paramétré complet et son `sqlHash`, affichés dans une section technique repliable de la timeline.
7. **Réparation par patch avec sections verrouillées** : les sections du plan non concernées par les erreurs sont verrouillées (`select`, `where`, `orderBy`, etc.) ; si la réparation IA les modifie, elle est rejetée avec `LOCKED_SECTION_MODIFIED` et l’instruction de réparation reprend les sections à préserver.

Ces invariants sont couverts par des tests d’intégration PostgreSQL exécutant réellement les plans sur les types `number`, `date`, `boolean`, `select` et `multi`.

## Plan d’implémentation

1. **Contrats et AST** : types DSL, JSON Schema, type system, plan logique.
2. **Compilateur v1** : resolver, logical planner, physical planner, SQL AST, renderer.
3. **Fidélité** : évaluateur de référence, golden tests, tests de propriétés, SQLGlot/PostgreSQL.
4. **Sécurité** : injection organisation, read-only, RLS, vérificateur post-rendu.
5. **Observabilité** : événements structurés, métriques, spans, audit, dashboards.
6. **Vues SQL** : génération par modèle/version, fallback JSONB, benchmarks.
7. **Réutilisation** : persistance du plan/SQL/explications, invalidation par versions.

## Critères d’acceptation

- un plan DSL valide produit toujours le même SQL pour une même version ;
- aucun SQL non-SELECT ne peut être produit ou exécuté ;
- chaque requête contient le prédicat d’organisation ;
- les tests golden et différentiels passent ;
- les tests cross-tenant échouent toujours côté sécurité ;
- chaque compilation et exécution produit une trace corrélée avec `planHash` et `sqlHash` ;
- les métriques principales sont exposées ;
- une vue sauvegardée est revalidée si une version de modèle change ;
- les erreurs sont structurées et ne fuient pas de données sensibles.
