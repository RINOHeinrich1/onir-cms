# ADR 0194 — Paramétrage runtime complet des vues métier (prérequis à l’exploitation templates et assistants IA)

- **Statut :** Proposé
- **Date :** 2026-12-22
- **Références :** ADR-0187, ADR-0188, ADR-0193.
- **Portée :** contrat des paramètres des vues métier, types, valeurs par défaut runtime, validation à l’exécution, `LIMIT` et usages filtrés/triés encadrés, UI/API d’exécution paramétrée, compatibilité et audit.

## Contexte

Les vues métier disposent déjà d’un DSL avec `parameters`, d’expressions `{ kind: "param", name }`, de `testVariables` et de placeholders SQL. Cependant plusieurs limites empêchent de les utiliser comme socle fiable pour les templates et l’assistant IA (ADR-0193) :

- `testVariables` servent actuellement de valeurs de secours à l’exécution ;
- `required` n’est pas réellement imposé au runtime ;
- `limit` est un nombre statique, non paramétrable ;
- les types sont limités à `string | number | boolean | date` ;
- `in` / `notIn` n’acceptent que des valeurs littérales, pas une liste dynamique ;
- les paramètres inconnus ou invalides ne sont pas rejetés par un contrat runtime dédié ;
- il n’existe ni `runtimeDefaults`, ni formulaire runtime dans l’UI, ni règles de masquage des paramètres sensibles dans l’audit ;
- les champs structurels (tri, colonne, etc.) ne sont pas encadrés par des listes blanches déclaratives.

Sans ce socle, les bindings `system`, `actor`, `template` et `assistant` de l’ADR-0193 reposeraient sur un contrat instable et risqueraient d’utiliser des valeurs de test en production.

## Décision

### 1. Deux espaces de valeurs strictement séparés

```text
testVariables
  → génération, validation du plan, tests de compilation uniquement
  → jamais utilisées par l’exécution runtime

runtimeDefaults
  → valeurs par défaut réelles d’exécution
  → utilisées uniquement si aucune valeur runtime n’est fournie
```

Un paramètre non résolu à l’exécution :

- `required: true` → erreur `MISSING_PARAMETER` ;
- `required: false` et `nullable: true` → `NULL` contrôlé ;
- sinon → erreur ou valeur `runtimeDefaults`.

Les vues existantes ne sont pas automatiquement basculées de `testVariables` vers `runtimeDefaults` : une action explicite de promotion/migration est nécessaire. Sans valeur runtime valide, l’exécution échoue explicitement.

### 2. Définition enrichie d’un paramètre

```ts
type BusinessViewParameterDefinition = {
  name: string;
  type: "string" | "integer" | "number" | "boolean" | "date" | "datetime" | "enum" | "multi";
  required?: boolean;
  nullable?: boolean;
  label?: string;
  description?: string;
  options?: readonly string[];       // enum / multi
  min?: number;
  max?: number;
  pattern?: string;                  // string contrôlée
  sensitive?: boolean;               // masquage audit/logs
  defaultValue?: unknown;            // si autorisé, ou porté par runtimeDefaults
};
```

Contraintes :

- `enum` : valeur unique parmi `options` ;
- `multi` : liste bornée de valeurs parmi `options` ;
- `date` : format ISO date contrôlé ;
- `datetime` : format ISO datetime contrôlé ;
- `integer` : entier strict ;
- `number` : nombre fini ;
- `string` : taille maximale et `pattern` optionnel ;
- maximum 20 paramètres ;
- noms `^[a-zA-Z_][a-zA-Z0-9_]{0,79}$`.

Les listes libres non bornées ne sont pas autorisées : `multi` est toujours contraint par `options` et une taille maximale.

### 3. Paramétrage de `LIMIT`

Le DSL accepte :

```ts
limit?: number | { kind: "param"; name: string };
```

Règles :

- le paramètre référencé doit être de type `integer` ou `number` ;
- la valeur résolue doit être un entier entre `1` et `catalog.maxLimit` ;
- le compilateur utilise un placeholder SQL (`LIMIT $n`) ou une expression sécurisée équivalente ;
- aucun `LIMIT` issu d’une chaîne non validée n’est interpolé.

### 4. Listes et filtres dynamiques

Les opérateurs `in` / `notIn` acceptent :

- des valeurs littérales, comme aujourd’hui ;
- un paramètre unique de type `multi` (ou tableau contrôlé) dont les valeurs sont validées contre `enum` / `options`.

Exemple :

```json
{
  "kind": "compare",
  "op": "in",
  "left": { "kind": "field", "field": "statut" },
  "right": { "kind": "param", "name": "statuts" }
}
```

Le compilateur génère des placeholders liés et ne concatène jamais les valeurs dans le SQL.

### 5. Paramètres structurels encadrés par liste blanche

Les identifiants SQL bruts (modèle, relation, colonne, fonction, alias) ne sont jamais paramétrables directement.

Pour les besoins de tri ou de champ d’affichage, un paramètre peut être déclaré avec des options qui mappent des clés métier vers des identifiants autorisés du catalogue :

```json
{
  "name": "tri",
  "type": "enum",
  "options": ["montant_desc", "date_asc"],
  "mapping": {
    "montant_desc": { "target": "montant", "direction": "desc" },
    "date_asc": { "target": "date", "direction": "asc" }
  }
}
```

Le compilateur n’accepte que les cibles présentes dans le plan validé et le catalogue ; toute option inconnue est refusée. Les noms de modèles, relations et fonctions restent statiques par conception.

### 6. Résolution runtime et bindings (contrat préparé pour ADR-0193)

Ordre de résolution :

```text
1. paramètres explicites fournis par l’appelant autorisé
2. bindings de contexte (system / actor / template / assistant)
3. runtimeDefaults
4. si required → MISSING_PARAMETER
5. si optional + nullable → NULL
6. sinon → erreur
```

Règles :

- les paramètres inconnus sont rejetés (`UNKNOWN_PARAMETER`) ;
- un binding `system` ou `actor` ne peut jamais être surchargé par l’IA ou le client ;
- un binding `assistant` n’est accepté que s’il est déclaré autorisé ;
- les `testVariables` ne participent jamais à cette résolution ;
- la validation runtime vérifie type, contraintes, liste d’options et budget de taille.

### 7. Contrat d’exécution

L’API d’exécution accepte `parameters` et retourne les paramètres effectivement résolus (avec masquage des champs `sensitive`). Les erreurs sont stables et explicites :

```text
UNKNOWN_PARAMETER
MISSING_PARAMETER
INVALID_PARAMETER_TYPE
INVALID_PARAMETER_VALUE
PARAMETER_BUDGET_EXCEEDED
TEST_VARIABLES_FORBIDDEN_AT_RUNTIME
LIMIT_OUT_OF_RANGE
```

Le compilateur et l’exécuteur ne lisent plus `testVariables` en runtime. Les valeurs sensibles sont masquées dans les logs et l’audit ; les exécutions conservent le minimum nécessaire.

### 8. UI backoffice et API

- l’exécution d’une vue dans le backoffice propose un formulaire généré depuis les définitions de paramètres ;
- `testVariables` restent une section séparée de génération/validation, non utilisée comme formulaire runtime ;
- l’API expose les définitions de paramètres en lecture pour construire les formulaires ;
- les erreurs de paramètres sont affichées sans exposer de SQL ni de données sensibles.

## Impacts

### Domaine

- `src/domain/business-views/dsl.ts` : types de paramètres, `ParamExpr` sur `limit`, `runtimeDefaults`, options/mapping, types enrichis.
- `src/domain/business-views/validation.ts` : validation des définitions, `runtimeDefaults`, séparation stricte avec `testVariables`, bornes, listes.
- `src/domain/business-views/normalize-envelope.ts` : compatibilité des plans existants, normalisation `runtimeDefaults`.
- Nouveaux types/erreurs de paramètres runtime.

### Application / infrastructure

- `src/infrastructure/db/business-views/compile-business-view.ts` : `LIMIT $n`, listes `multi`, mapping structurel, aucun fallback `testVariables` runtime.
- `src/infrastructure/db/business-views/readonly-executor.ts` : paramètres liés, budgets, nullabilité.
- `src/infrastructure/db/business-views/business-view-repository.ts` : stockage et lecture `runtimeDefaults`, audit masqué.
- `src/app/api/business-views/[id]/execute/route.ts` : validation stricte, résolution runtime, rejet des paramètres inconnus.
- `src/app/api/business-views/...` : exposition des définitions pour le formulaire runtime.
- `src/components/business-views/*` : formulaire runtime, affichage des erreurs, séparation test/runtime.
- Pipeline d’audit / logs : masquage `sensitive`.

### Documentation et tests

- mise à jour ADR-0187, ADR-0188 et ADR-0193 (référence à ADR-0194 comme prérequis) ;
- documentation DSL/SDK si exposée ;
- tests de compatibilité des vues existantes ;
- tests de sécurité, injection, paramètres inconnus, `required`, `nullable`, `multi`, `LIMIT`, `runtimeDefaults`, masquage.

## Plan d’implémentation

### Phase 1 — Contrat et validation
- étendre les types de paramètres et `runtimeDefaults` ;
- séparer formellement `testVariables` et runtime ;
- ajouter `LIMIT` paramétrable ;
- valider `required`, `nullable`, `options`, bornes et noms ;
- normaliser les plans existants sans casser leur validation.

### Phase 2 — Compilation et exécution
- compiler `LIMIT` en placeholder sécurisé ;
- supporter `in` / `notIn` avec paramètre `multi` ;
- supporter les mappings d’options pour tri/champ autorisés ;
- imposer la résolution runtime stricte et rejeter `testVariables` ;
- ajouter les erreurs stables et le masquage audit/logs.

### Phase 3 — API et UI
- exposer les définitions de paramètres ;
- formulaire runtime dans le backoffice ;
- exécution avec paramètres et affichage des erreurs ;
- conserver l’édition des `testVariables` uniquement pour génération/validation.

### Phase 4 — Compatibilité et préparation ADR-0193
- tests de non-régression des vues existantes ;
- procédure explicite de promotion `testVariables` → `runtimeDefaults` si nécessaire ;
- validation que les futurs bindings `system/actor/template/assistant` peuvent s’appuyer sur le contrat runtime ;
- mise à jour ADR-0193 et démarrage des lots attachements/templates/assistant.

## Critères d’acceptation

- une vue « n premiers clients » accepte `n` comme paramètre runtime validé et borné ;
- une vue accepte une liste fermée dynamique (`multi`) sans concaténation SQL ;
- `testVariables` ne sont jamais utilisées pour une exécution runtime ;
- un paramètre requis manquant échoue explicitement ;
- un paramètre inconnu est rejeté ;
- un paramètre `sensitive` est masqué dans les logs/audit ;
- les vues existantes sans paramètres runtime continuent de fonctionner ;
- les vues existantes avec paramètres disposent d’un chemin de migration explicite vers `runtimeDefaults` ;
- les templates et l’assistant peuvent être branchés sur un contrat runtime stable et documenté.
