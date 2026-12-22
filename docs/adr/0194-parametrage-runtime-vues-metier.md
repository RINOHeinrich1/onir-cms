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
type ParameterSource =
  | "system"    // valeur injectée par le serveur, autorité technique (organizationId, now, today…)
  | "actor"     // valeur injectée par le serveur depuis le contexte authentifié (appUserId, linkId, conversationId…)
  | "runtime"   // valeur explicite fournie par un consommateur autorisé (formulaire backoffice, hôte template, API)
  | "template"  // valeur résolue depuis un binding de données de template publié
  | "assistant"; // valeur proposée par l’IA puis validée côté serveur

type BusinessViewParameterType =
  | "string" | "integer" | "number" | "boolean"
  | "date" | "datetime" | "enum" | "multi";

type BusinessViewParameterOption = {
  value: string;
  label: string;
  description?: string;
};

type BusinessViewParameterDefinition = {
  name: string;
  type: BusinessViewParameterType;
  allowedSources?: readonly ParameterSource[]; // défaut : ["runtime"]
  required?: boolean;
  nullable?: boolean;
  label?: string;
  description?: string;
  options?: readonly BusinessViewParameterOption[]; // requis pour enum/multi
  min?: number;
  max?: number;
  pattern?: string;
  maxItems?: number;       // multi
  sensitive?: boolean;
  mapping?: Readonly<Record<string, {
    target: string;
    direction?: "asc" | "desc";
  }>>;
};
```

Contraintes :

- `enum` : valeur unique parmi `options` ;
- `multi` : liste de valeurs parmi `options`, sans doublon, `maxItems` borné serveur ; liste vide refusée par défaut ;
- `date` : format ISO date contrôlé ;
- `datetime` : format ISO 8601 contrôlé, fuseau explicite (UTC par défaut ou fuseau organisation) ;
- `integer` : entier strict ;
- `number` : nombre fini ;
- `string` : taille maximale et `pattern` optionnel. Les regex libres sont évitées ou strictement bornées (longueur, complexité, anti-ReDoS) ; les formats nommés sont privilégiés ;
- `min` / `max` : bornes numériques, ou bornes de longueur/nombre selon le type ;
- `sensitive` : masquage dans logs, traces, audit, erreurs et diagnostics ;
- maximum 20 paramètres ;
- noms `^[a-zA-Z_][a-zA-Z0-9_]{0,79}$` ;
- taille totale du payload de paramètres et taille individuelle des chaînes/listes bornées côté serveur.

Une définition de paramètre ne porte pas de `defaultValue` : la source canonique des valeurs par défaut est `runtimeDefaults` (voir §9).

### 3. Paramétrage de `LIMIT`

Le DSL accepte :

```ts
limit?: number | { kind: "param"; name: string };
```

Règles :

- le paramètre référencé doit être de type `integer` uniquement ;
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
  "options": [
    { "value": "montant_desc", "label": "Montant décroissant" },
    { "value": "date_asc", "label": "Date croissante" }
  ],
  "mapping": {
    "montant_desc": { "target": "montant", "direction": "desc" },
    "date_asc": { "target": "date", "direction": "asc" }
  }
}
```

Le compilateur n’accepte que les cibles présentes dans le plan validé et le catalogue ; toute option inconnue est refusée. Les noms de modèles, relations et fonctions restent statiques par conception.

### 6. Résolution runtime et bindings (contrat préparé pour ADR-0193)

#### 6.1 Responsabilité exacte des sources

```text
system
  → injectée par le serveur uniquement
  → jamais lue depuis le body HTTP, les données de template ou la sortie IA
  → exemples : organizationId, now, today, start_of_month

actor
  → injectée par le serveur depuis le contexte authentifié
  → jamais lue depuis le body HTTP, les données de template ou la sortie IA
  → exemples : appUserId, linkId, conversationId

runtime
  → valeur explicite fournie par un consommateur autorisé
  → formulaire backoffice, hôte template (saisie runtime), API autorisée
  → ne peut alimenter un paramètre que si allowedSources contient "runtime"

template
  → valeur résolue côté serveur depuis un binding de données de template publié
  → ne peut alimenter un paramètre que si allowedSources contient "template"

assistant
  → valeur proposée par l’IA
  → validée par le serveur (type, options, bornes, autorisation)
  → ne peut alimenter un paramètre que si allowedSources contient "assistant"
```

`runtimeDefaults` n’est pas une source concurrente : c’est la couche de secours appliquée après filtrage des sources autorisées et absence de valeur fournie. En conséquence :

- `allowedSources` contrôle uniquement les origines des valeurs fournies par les consommateurs ;
- la présence d’un `runtimeDefaults` n’oblige pas à déclarer `runtime` dans `allowedSources` ;
- un `runtimeDefaults` ne peut jamais alimenter un paramètre `system` ou `actor` ;
- un `runtimeDefaults` doit respecter le type, les contraintes, les options et la nullabilité du paramètre.

#### 6.2 Algorithme de résolution

```text
1. Vérifier les tentatives de fourniture de valeurs :
   → toute tentative depuis une source non autorisée est REJETÉE explicitement
   → erreur SOURCE_NOT_ALLOWED (jamais ignorée silencieusement)
2. Appliquer la priorité entre sources autorisées :
   system > actor > runtime > template > assistant
3. Si aucune valeur n’est trouvée :
   a. runtimeDefaults de l’attachement (si présent et autorisé)
   b. runtimeDefaults de la vue (si présent)
4. Vérifier required / nullable / valeur explicite null
5. Valider type, contraintes, options, bornes et budgets
```

Le rejet explicite signifie que si un client, un template ou l’assistant tente de fournir une valeur pour un paramètre réservé à `system` ou `actor`, le moteur échoue avec une erreur dédiée. Il ne remplace pas silencieusement la valeur et ne l’ignore pas.

Une valeur `system` ou `actor` ne peut donc jamais être remplacée par une valeur `runtime`, `template`, `assistant` ou un défaut. Un paramètre `allowedSources: ["system"]` refuse structurellement toute autre source.

#### 6.3 Absence, `null` et table de vérité

```text
Valeur fournie non nulle → validation type + contraintes
Valeur explicitement null → acceptée si nullable = true, sinon INVALID_PARAMETER_VALUE
Valeur absente            → défaut si runtimeDefaults ; sinon :
  required=true  nullable=false → MISSING_PARAMETER
  required=true  nullable=true  → MISSING_PARAMETER
  required=false nullable=false → MISSING_PARAMETER
  required=false nullable=true  → NULL contrôlé
```

`required` signifie que la clé doit être résolue (valeur ou défaut autorisé). `nullable` signifie que `null` explicite est accepté. `required` n’est jamais assoupli par `nullable`.

#### 6.4 Séparation valeur métier / résolution technique

Le contrat distingue :

```text
valeur métier / déclarée
  → valeur canonique fournie dans le domaine du paramètre
  → ex. period = "this_month", statuses = ["paid", "pending"], n = 10

valeur technique résolue
  → valeur typée transmise au compilateur après validation et résolution
```

Aucun moteur d’intentions métier complet n’est introduit dans ce chantier : la résolution se limite aux sources autorisées, runtimeDefaults, validation de type et à la transformation technique minimale des types (`enum`/`multi`/`datetime`). Le contrat réserve ce point de séparation pour des résolveurs métier ultérieurs sans les implémenter.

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

### 9. Propriété des `runtimeDefaults`

Il existe deux niveaux de valeurs par défaut, sans modifier la définition métier de la vue :

```text
runtimeDefaults de la vue
  → portés par la définition/version de la vue
  → propriétaire : auteur de la vue
  → socle commun à tous les consommateurs

runtimeDefaults d’attachement
  → portés par business_view_attachments.runtime_defaults
  → propriétaire : administrateur du projet IA / de l’attachement
  → adaptent le contexte d’utilisation (projet IA, template, assistant)
  → ne modifient jamais la vue métier
```

Règles :

- un défaut d’attachement ne peut concerner qu’un paramètre existant dans la version de contrat validée de la vue ;
- un défaut d’attachement ne peut pas définir un paramètre `system` ou `actor` ni contourner `allowedSources` ;
- les `runtimeDefaults` (vue et attachement) ne sont pas des sources fournies : ils n’exigent pas `runtime` dans `allowedSources` et ne participent jamais à la priorité des sources ; ils ne s’appliquent qu’en l’absence de valeur fournie par une source autorisée ;
- un défaut d’attachement remplace le défaut de la vue pour ce paramètre, sans modifier la vue ;
- les types et contraintes du défaut sont validés lors de l’enregistrement de l’attachement et revalidés à l’exécution ;
- un paramètre `sensitive` ne peut pas être exposé en clair dans les métadonnées d’attachement.

### 10. Migration contrôlée des `testVariables`

Aucun transfert automatique n’est autorisé :

```text
testVariables → runtimeDefaults : INTERDIT automatiquement
```

Procédure contrôlée obligatoire :

1. identifier les vues contenant des paramètres et des `testVariables` ;
2. afficher un rapport par vue et par paramètre ;
3. un administrateur autorisé choisit explicitement de promouvoir tout ou partie des valeurs ;
4. il peut modifier les valeurs proposées avant validation ;
5. chaque promotion est auditée (`parameter.default.promoted`) ;
6. `testVariables` est conservé intact pour la génération et les tests ;
7. une vue sans `runtimeDefaults` et sans valeur runtime fournie échoue explicitement (`MISSING_PARAMETER`) à l’exécution si le paramètre est requis.

Les vues sans paramètres restent inchangées. Les vues existantes restent valides pour la génération/validation DSL.

### 11. Versionnement du contrat de paramètres

Chaque vue porte un contrat de paramètres versionné :

```text
parameterContractVersion : entier
parameterContractHash    : hash canonique du contrat d'exécution des paramètres
```

Le hash canonique couvre tout ce qui peut modifier le résultat d’une exécution à paramètres fournis identiques :

```text
- définitions des paramètres (nom, type, required, nullable, options, labels)
- allowedSources et règles de priorité
- contraintes (min, max, pattern, maxItems, mapping)
- runtimeDefaults de la vue
- version sémantique du contrat de paramètres
```

Les `runtimeDefaults` d’attachement n’entrent pas dans le hash de la vue : ils appartiennent à l’attachement et sont couverts par son propre hash/révision de validation.

Les versions publiées du contrat sont **immuables**. Toute modification du contrat de paramètres crée une nouvelle version (ou marque une révision incompatible) ; les attachments et bindings publiés ne basculent jamais silencieusement.

#### Changements compatibles

```text
ajout d'un paramètre optionnel avec nullable=true ou runtimeDefaults
ajout d'une option enum sans modifier les valeurs existantes
ajout d'une source autorisée sans changer la priorité des sources existantes (à valider explicitement)
```

#### Changements incompatibles

```text
suppression ou renommage d'un paramètre
changement de type
passage required false → true
passage nullable true → false
réduction des options enum
changement de allowedSources ou de priorité affectant la résolution
changement de mapping structurel
changement de bornes LIMIT ou de comportement multi
changement de runtimeDefaults modifiant le résultat par défaut
```

#### Matrice de compatibilité déterministe

La classification compatible / incompatible doit être codifiée dans un validateur testé, pas laissée à l’appréciation de l’implémentation. Toute modification du contrat déclenche une analyse et produit un statut :

```text
compatible
  → aucune modification de la sémantique pour les valeurs existantes
  → revalidation explicite ou automatique contrôlée et tracée
  → le consommateur n'est pas forcé de migrer immédiatement

needs_validation
  → le consommateur peut rester lisible mais ne doit pas être exécuté
    tant que la compatibilité avec sa configuration n'est pas confirmée

incompatible
  → nouvelle version de contrat obligatoire
  → aucun basculement silencieux vers la nouvelle version
```

#### Effets sur les consommateurs

- **vue** : l’édition incompatible crée une nouvelle version de contrat ; l’ancienne version reste référencée par les consommateurs existants ;
- **attachement** : stocke `validatedContractVersion` et `validatedContractHash` ; une nouvelle version incompatible passe l’attachement en `needs_validation` (ou `disabled`) et refuse l’exécution tant qu’il n’est pas revalidé ;
- **binding template** : stocke la version/hash validés à la publication ; une incompatibilité bloque la publication ou invalide le binding ;
- **assistant** : le catalogue ne présente que les attachements valides pour la version courante ;
- **exécution runtime** : refuse `CONTRACT_VERSION_INCOMPATIBLE` / `ATTACHMENT_NEEDS_VALIDATION` sans fallback silencieux ;
- **compatibilité v1** : les plans existants sans version explicite sont traités comme contrat legacy `1` ; la promotion vers le nouveau contrat est explicite et vérifie `testVariables`, types et usages.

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

### Phase 1 — Contrat métier
- types de paramètres enrichis et métadonnées de présentation ;
- `allowedSources` et `ParameterSource` ;
- `required` / `nullable` / distinction absent vs `null` ;
- `runtimeDefaults` de vue (source canonique) ;
- séparation stricte `testVariables` / runtime ;
- `enum` / `multi` / `mapping` / `sensitive` / `pattern` / `datetime` ;
- versionnement `parameterContractVersion` / `parameterContractHash` ;
- validation de compatibilité et règles de changement.

### Phase 2 — Résolution et validation runtime
- filtrage `allowedSources` puis priorité `system > actor > runtime > template > assistant` ;
- résolution `runtimeDefaults` attachement puis vue ;
- gestion exhaustive `required` / `nullable` / absent / `null` ;
- erreurs normalisées et budgets ;
- rejet explicite `SOURCE_NOT_ALLOWED` des tentatives de sources non autorisées ;
- calcul et vérification de `parameterContractVersion` / `parameterContractHash` (incluant `runtimeDefaults` de la vue) ;
- préparation du seam valeur métier → valeur technique, sans moteur d’intentions complet.

### Phase 3 — Compilation et exécution
- `LIMIT` paramétrable en `integer` uniquement, borné par `catalog.maxLimit` ;
- `IN` / `NOT IN` avec paramètre `multi` et sémantique `NULL` maîtrisée ;
- mapping structurel validé catalogue + plan ;
- placeholders SQL et budgets d’exécution ;
- aucun fallback runtime vers `testVariables` ;
- audit avec masquage `sensitive` et erreurs sûres.

### Phase 4 — API, UI, compatibilité et préparation ADR-0193
- exposition des définitions pour le formulaire runtime ;
- formulaire runtime backoffice ;
- migration contrôlée `testVariables` → `runtimeDefaults` avec prévisualisation et audit ;
- tests de non-régression des vues existantes et des templates/bundles ;
- vérification que les futurs bindings ADR-0193 respectent `allowedSources`, priorité, version/hash et `runtimeDefaults` d’attachement ;
- démarrage des lots attachements/templates/assistant une fois le contrat gelé.

## Critères d’acceptation

- une vue « n premiers clients » accepte `n` comme paramètre runtime `integer` validé et borné ;
- `LIMIT` n’accepte jamais un `number` décimal ni une valeur hors bornes ;
- une vue accepte une liste fermée dynamique (`multi`) sans concaténation SQL, avec liste vide refusée par défaut ;
- `testVariables` ne sont jamais utilisées pour une exécution runtime ;
- aucun transfert automatique de `testVariables` vers `runtimeDefaults` n’existe ;
- un paramètre `system` ou `actor` ne peut être fourni par `runtime`, `template`, `assistant` ou un défaut ;
- un paramètre inconnu est rejeté ;
- `required` / `nullable` / absent / `null` explicite suivent la table de vérité ;
- `runtimeDefaults` d’attachement peuvent adapter un paramètre sans modifier la vue et sans contourner `allowedSources` ;
- `runtimeDefaults` ne sont pas des sources et ne nécessitent pas `runtime` dans `allowedSources` ;
- toute tentative de fournir une valeur depuis une source non autorisée est rejetée explicitement (`SOURCE_NOT_ALLOWED`) ;
- `parameterContractHash` couvre les définitions, contraintes, sources, mappings et `runtimeDefaults` de la vue ;
- la classification compatible / needs_validation / incompatible est déterministe et couverte par des tests ;
- un paramètre `sensitive` est masqué dans les logs, traces, audit, erreurs et diagnostics ;
- un changement incompatible de contrat invalide ou gèle les attachements/bindings dépendants sans fallback silencieux ;
- les vues existantes sans paramètres runtime continuent de fonctionner ;
- les vues existantes avec paramètres disposent d’une migration explicite et auditée ;
- les templates et l’assistant peuvent être branchés sur un contrat runtime stable, versionné et documenté ;
- les budgets (20 paramètres, taille payload, taille chaîne, `maxItems`, `maxLimit`) sont appliqués côté serveur.
