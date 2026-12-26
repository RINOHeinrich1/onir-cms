# ADR 0194 — Paramétrage runtime complet des vues métier (prérequis à l’exploitation templates et assistants IA)

- **Statut :** Accepté — fonctionnellement qualifiée en local (2026-12-25)
- **Date :** 2026-12-22
- **Références :** ADR-0187, ADR-0188, ADR-0193, ADR-0195.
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
  → utilisées uniquement si aucune valeur n’est fournie par une source autorisée
```

Ordre obligatoire de résolution à l’exécution :

```text
1. Vérifier les sources autorisées et rejeter toute tentative non autorisée
2. Si une valeur fournie existe :
   - valeur non nulle → validation type/contraintes → utilisée
   - null explicite → accepté si nullable=true, sinon INVALID_PARAMETER_VALUE
     → un null explicite accepté n’appelle JAMAIS un runtimeDefaults
3. Si aucune valeur n’est fournie :
   - appliquer runtimeDefaults d’attachement puis de vue, si applicables et valides selon les conditions définies en section 6
4. Si le paramètre reste non résolu :
   - required=true → MISSING_PARAMETER
   - required=false et nullable=true → NULL contrôlé
   - required=false et nullable=false → MISSING_PARAMETER
5. Valider type, contraintes, options, bornes et budgets
```

`required=true` produit donc `MISSING_PARAMETER` uniquement après épuisement des sources autorisées et des `runtimeDefaults` applicables.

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

- `allowedSources` contrôle uniquement les origines des valeurs fournies par les consommateurs ; hors interdiction `system`/`actor`, un défaut ne dépend pas de `allowedSources` ;
- la présence d’un `runtimeDefaults` n’oblige pas à déclarer `runtime` dans `allowedSources` ;
- un `runtimeDefaults` ne peut jamais alimenter un paramètre `system` ou `actor` ;
- un `runtimeDefaults` doit respecter le type, les contraintes, les options et la nullabilité du paramètre ;
- un `runtimeDefaults` n’est applicable que si le paramètre existe dans le contrat validé, si `allowedSources` ne contient ni `system` ni `actor`, et si le défaut est valide pour le type et les contraintes ;
- un `runtimeDefaults` à `null` n’est valide que si `nullable=true` ;
- un `null` explicite accepté court-circuite l’application de tout défaut.

#### 6.2 Algorithme de résolution

```text
1. Vérifier les tentatives de fourniture de valeurs :
   → toute tentative depuis une source non autorisée est REJETÉE explicitement
   → erreur SOURCE_NOT_ALLOWED ou UNKNOWN_PARAMETER (jamais ignorée silencieusement)

2. Appliquer la priorité entre sources autorisées pour les valeurs fournies :
   system > actor > runtime > template > assistant

3. Si une valeur fournie existe :
   a. valeur non nulle → valider type/contraintes/options → utiliser cette valeur
   b. null explicite → si nullable=true, utiliser NULL et NE PAS appliquer de défaut ;
     sinon INVALID_PARAMETER_VALUE

4. Si aucune valeur fournie n’existe :
   a. runtimeDefaults de l’attachement, uniquement si :
      - paramètre existant dans le contrat validé ;
      - allowedSources ne contient ni system ni actor ;
      - valeur valide pour le type/contraintes/options/nullable
   b. runtimeDefaults de la vue, mêmes conditions
   c. si le défaut est invalide → INVALID_RUNTIME_DEFAULT (jamais ignoré)

5. Si aucune valeur n’est résolue (ni fournie, ni défaut) :
   - required=true  → MISSING_PARAMETER (quel que soit nullable)
   - required=false nullable=true  → NULL contrôlé
   - required=false nullable=false → MISSING_PARAMETER

6. Valider type, contraintes, options, bornes et budgets
```

Le rejet explicite signifie que si un client, un template ou l’assistant tente de fournir une valeur pour un paramètre réservé à `system` ou `actor`, le moteur échoue avec une erreur dédiée. Il ne remplace pas silencieusement la valeur et ne l’ignore pas. Un paramètre `runtimeDefaults` ne peut jamais servir de substitut à une valeur `system` ou `actor`.

Une valeur `system` ou `actor` ne peut donc jamais être remplacée par une valeur `runtime`, `template`, `assistant` ou un défaut. Un paramètre `allowedSources: ["system"]` refuse structurellement toute autre source.

#### 6.3 Absence, `null` et table de vérité

```text
Valeur fournie non nulle        → validation type + contraintes → valeur utilisée
Valeur explicitement null       → acceptée si nullable=true → NULL utilisé
                                 → sinon INVALID_PARAMETER_VALUE
Valeur absente                  → runtimeDefaults applicables d'abord
                                 → sinon :
  required=true  nullable=false → MISSING_PARAMETER
  required=true  nullable=true  → MISSING_PARAMETER
  required=false nullable=false → MISSING_PARAMETER
  required=false nullable=true  → NULL contrôlé
```

Un paramètre `required=true` n’est déclaré manquant qu’après l’étape des sources fournies et celle des `runtimeDefaults` applicables. `nullable` autorise uniquement `null` explicite ou le `NULL` contrôlé d’un paramètre optionnel absent ; il n’assouplit jamais `required`.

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
- un défaut d’attachement ne peut pas définir un paramètre `system` ou `actor`, ni contourner `allowedSources` ;
- un défaut ne s’applique que si le paramètre existe dans la version de contrat validée et si `allowedSources` ne contient ni `system` ni `actor` ;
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
parameterContractHash    : empreinte canonique complète (intégrité / cache)
parameterSemanticHash    : empreinte canonique des règles qui influencent l'exécution
```

### 11.1 Deux empreintes distinctes

`parameterContractHash` couvre l’ensemble du contrat sérialisé de façon canonique :

```text
- définitions des paramètres (nom, type, required, nullable, options)
- labels, descriptions et métadonnées de présentation des paramètres/options
- allowedSources et règles de priorité
- contraintes (min, max, pattern, maxItems, mapping)
- runtimeDefaults de la vue
- version sémantique du contrat de paramètres
```

Il sert à l’intégrité, à l’invalidation de cache et à la détection de toute modification.

`parameterSemanticHash` couvre uniquement ce qui peut modifier la résolution ou le résultat :

```text
- noms, types, required, nullable
- allowedSources et priorité
- options (valeurs), mappings, contraintes, bornes
- runtimeDefaults de la vue
- version sémantique du contrat
```

Il exclut les éléments purement descriptifs (`label`, `description`, labels/descriptions d’options, ordre d’affichage). La compatibilité est calculée à partir du diff sémantique, pas du seul hash complet.

Conséquence : modifier uniquement `label`, `description` ou un libellé d’option :

```text
parameterContractHash change
parameterSemanticHash ne change pas
→ changement classé compatible
→ revalidation/hash mis à jour sans migration de configuration consommateur
```

Les `runtimeDefaults` d’attachement n’entrent dans aucun des deux hash de la vue : ils appartiennent à l’attachement et sont couverts par son propre hash/révision de validation.

### 11.3 Règles de `parameterContractVersion`

```text
- entier strictement croissant pour chaque nouvelle version publiée de la vue
- numéro unique pour une même vue : unicité (business_view_id, parameterContractVersion)
- aucun numéro réutilisé, rétrogradé ou réattribué
- version publiée = snapshot immuable ; toute modification passe par une nouvelle version
- une modification purement descriptive crée une nouvelle version mais conserve
  le même parameterSemanticHash
- une modification sémantique crée une nouvelle version et modifie
  parameterSemanticHash
```

Une version publiée ne peut plus être éditée en place. Les modifications non publiées restent hors version publiée jusqu’à leur validation/publication. Les attachments et bindings publiés conservent la version/hash validés et ne basculent jamais silencieusement.

### 11.2 Matrice de compatibilité déterministe

La classification `compatible` / `needs_validation` / `incompatible` est calculée par un validateur testé selon les règles suivantes, sans interprétation libre de l’implémentation.

#### Priorité globale des statuts

Lorsqu’une modification combine plusieurs changements, le statut global est calculé ainsi :

```text
1. au moins un changement incompatible → incompatible
2. sinon, au moins un changement needs_validation → needs_validation
3. sinon → compatible
```

Exemples :

```text
ajout d'une option enum (compatible) + modification d'un runtimeDefault (needs_validation)
  → needs_validation

ajout d'une option enum (compatible) + suppression d'une option enum (incompatible)
  → incompatible

changement de label (compatible) + élargissement de borne (compatible)
  → compatible
```

#### `compatible` — aucune modification sémantique pour les usages existants

```text
- changement de label, description, label/description d'option, ordre d'affichage
- ajout d'un paramètre optionnel (required=false) avec nullable=true ou runtimeDefaults,
  sans modifier les expressions existantes
- ajout d'une option enum (élargissement du domaine accepté)
- élargissement d'une borne (min plus bas, max plus haut, maxItems plus grand)
- relâchement d'une contrainte sans invalider les valeurs existantes
```

Effet : le consommateur peut être revalidé automatiquement ou par procédure tracée ; aucune migration de configuration n’est obligatoire. Le hash complet est mis à jour.

#### `needs_validation` — structure compatible mais comportement potentiellement modifié

```text
- modification d'un runtimeDefaults de la vue (change le résultat par défaut)
- ajout d'une source à allowedSources (une valeur auparavant ignorée peut désormais s'appliquer)
- relâchement de required (true → false) ou de nullable (false → true)
  (de nouveaux appels auparavant refusés deviennent possibles)
- changement d'une valeur de runtimeDefaults sans changement de type
```

Effet : le consommateur reste lisible sur son ancienne version ou passe en `needs_validation` ; il ne doit pas être exécuté sur la nouvelle version tant que la compatibilité avec sa configuration n’est pas confirmée explicitement. Aucun basculement automatique.

#### `incompatible` — rupture du contrat ou changement de sémantique existante

```text
- suppression ou renommage d'un paramètre
- changement de type
- passage required false → true
- passage nullable true → false
- suppression ou renommage d'une valeur d'option enum
- suppression d'une source de allowedSources
- changement de priorité entre sources autorisées
- changement de mapping structurel (cible ou direction)
- resserrement d'une borne ou d'une contrainte
- changement de bornes LIMIT ou de comportement multi
- déplacement d'un runtimeDefaults vers un paramètre system/actor ou défaut invalide
```

Effet : l’ancienne version reste référencée par les consommateurs existants ; la nouvelle version exige une reconfiguration/revalidation explicite et ne peut jamais être adoptée silencieusement.

#### Procédure de revalidation

```text
1. calcul du diff sémantique entre version N et version N+1
2. calcul du statut compatible / needs_validation / incompatible
3. compatible :
     mise à jour du hash + journal de revalidation ;
     le consommateur peut continuer sans changement de configuration
4. needs_validation :
     attachement/binding marqué needs_validation ;
     exécution refusée sur la nouvelle version jusqu'à validation explicite ;
     l'ancienne version reste disponible pour les consommateurs épinglés
5. incompatible :
     nouvelle version de contrat obligatoire ;
     attachement/binding doit être reconfiguré ou republié ;
     aucun basculement automatique
```

#### Effets sur les consommateurs

- **vue** : l’édition incompatible crée une nouvelle version de contrat ; l’ancienne version reste référencée par les consommateurs existants ;
- **attachement** : stocke `validatedContractVersion`, `validatedContractHash` et `validatedSemanticHash` ; une nouvelle version `needs_validation` ou `incompatible` passe l’attachement en `needs_validation` (ou `disabled`) et refuse l’exécution sur la nouvelle version tant qu’il n’est pas revalidé ; l’ancienne version validée reste exploitable tant que le consommateur y est épinglé ;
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
- tests de sécurité, injection, paramètres inconnus, `required`, `nullable`, `multi`, `LIMIT`, `runtimeDefaults`, masquage ;
- tests de résolution : null explicite vs absent, ordre sources → défauts → required/nullable ;
- tests de compatibilité : matrice `compatible` / `needs_validation` / `incompatible`, labels seuls compatibles, changement de défaut `needs_validation`, suppression d'option `incompatible` ;
- tests de combinaison : option enum ajoutée + runtimeDefault modifié → `needs_validation` ; compatible + incompatible → `incompatible` ; plusieurs compatibles → `compatible` ;
- tests d'empreintes : `parameterContractHash` change sur métadonnée, `parameterSemanticHash` inchangé, hash canonique stable ;
- tests de versionnement : numéro strictement croissant, unique par vue, immuable, non réutilisé, métadonnée → nouveau numéro avec même hash sémantique, modification sémantique → hash sémantique modifié.

## Plan d’implémentation

### Phase 1 — Contrat métier
- types de paramètres enrichis et métadonnées de présentation ;
- `allowedSources` et `ParameterSource` ;
- `required` / `nullable` / distinction absent vs `null` ;
- `runtimeDefaults` de vue (source canonique) ;
- séparation stricte `testVariables` / runtime ;
- `enum` / `multi` / `mapping` / `sensitive` / `pattern` / `datetime` ;
- versionnement `parameterContractVersion` / `parameterContractHash` / `parameterSemanticHash` et ses règles (croissance stricte, unicité par vue, immuabilité, non-réutilisation) ;
- validation de compatibilité et règles de changement.

### Phase 2 — Résolution et validation runtime
- filtrage `allowedSources` puis priorité `system > actor > runtime > template > assistant` ;
- résolution `runtimeDefaults` attachement puis vue ;
- gestion exhaustive `required` / `nullable` / absent / `null` ; `required=true` vérifié après sources et `runtimeDefaults` ; un `null` explicite ne déclenche pas de défaut ;
- erreurs normalisées et budgets ;
- rejet explicite `SOURCE_NOT_ALLOWED` des tentatives de sources non autorisées ;
- calcul et vérification de `parameterContractVersion`, `parameterContractHash` (hash complet) et `parameterSemanticHash` (compatibilité) ;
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
- tests complets de la matrice `compatible` / `needs_validation` / `incompatible`, de la priorité globale des statuts, du versionnement (croissance/unicité/immuabilité) et de la distinction hash complet / hash sémantique ;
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
- `required=true` ne produit `MISSING_PARAMETER` qu'après sources autorisées et `runtimeDefaults` applicables ;
- un `null` explicite accepté ne déclenche jamais l'application d'un `runtimeDefaults` ;
- un `runtimeDefaults` ne s'applique que si le paramètre existe, n'est pas `system`/`actor`, et respecte type/contraintes/options/nullable ;
- `runtimeDefaults` d’attachement peuvent adapter un paramètre sans modifier la vue et sans contourner `allowedSources` ;
- `runtimeDefaults` ne sont pas des sources et ne nécessitent pas `runtime` dans `allowedSources` ;
- toute tentative de fournir une valeur depuis une source non autorisée est rejetée explicitement (`SOURCE_NOT_ALLOWED`) ;
- `parameterContractHash` couvre le contrat complet, y compris les métadonnées descriptives ;
- `parameterSemanticHash` couvre les règles de résolution/exécution et exclut les métadonnées purement descriptives ;
- une modification purement descriptive change `parameterContractHash` mais reste classée `compatible` (hash sémantique inchangé) ;
- la classification compatible / needs_validation / incompatible est déterministe, documentée par des exemples et couverte par des tests ;
- en cas de changements multiples : incompatible l'emporte sur needs_validation, qui l'emporte sur compatible ;
- `parameterContractVersion` est strictement croissant, unique par vue, immuable et jamais réutilisé ;
- une modification descriptive crée une nouvelle version avec un `parameterSemanticHash` inchangé ;
- une modification sémantique crée une nouvelle version avec un `parameterSemanticHash` modifié ;
- un paramètre `sensitive` est masqué dans les logs, traces, audit, erreurs et diagnostics ;
- un changement incompatible de contrat invalide ou gèle les attachements/bindings dépendants sans fallback silencieux ;
- les vues existantes sans paramètres runtime continuent de fonctionner ;
- les vues existantes avec paramètres disposent d’une migration explicite et auditée ;
- les templates et l’assistant peuvent être branchés sur un contrat runtime stable, versionné et documenté ;
- les budgets (20 paramètres, taille payload, taille chaîne, `maxItems`, `maxLimit`) sont appliqués côté serveur.

## Qualification fonctionnelle locale (2026-12-25)

**Statut de qualification :** fonctionnellement qualifiée en local sur la base du commit `3621ab03`, avec le harnais Immersive final `7f7ae972`. Ces résultats sont **consolidés à partir de plusieurs exécutions** (phases complètes et rejeux ciblés), et **non issus d’un run unique**. Aucun déploiement, aucune publication SDK/Starter et aucun changement produit n’ont été effectués pour cette consolidation.

### Résultats consolidés — 11 scénarios PASS

| ID | Résultat | Preuve conservée |
|---|---|---|
| 05 | PASS | Promotion réelle du zéro dans l’UI montée : contrat +1, badge « À revalider » sans reload, clic Revalider, HTTP 200, version/empreintes SQL, badge compatible après reload (`report-ui.json`, `report-expiry.json`). |
| 09 | PASS | Search V2 réel Alice puis Bob : planification propre à chaque conversation, fiche source du propriétaire, marqueur dans le texte final, aucun marqueur étranger (`evidence-09.json`). |
| 10 | PASS | Assistant Starter OFF, Alice/Bob : appel réel au fournisseur autorisé, aucune carte `business_view`, aucun marqueur privé. |
| 11 | PASS | Assistant Immersive OFF, Alice/Bob : appel réel au fournisseur autorisé, aucune carte `business_view`, aucun marqueur privé. |
| 12 | PASS | Assistant Starter ON : paramètre `categorie=B`, carte de l’attachement exact, ligne B et total 200, texte final correspondant, ni A ni l’autre compte (`diag-report3.json`). |
| 13 | PASS | Template Starter 1.14.0 : cartes réellement visibles pour Alice puis Bob par réouverture des conversations créées par 12, sans second chat IA (`diag-report3.json`). |
| 14 | PASS | Assistant Immersive ON : paramètre `categorie=B`, ligne B et total 200, texte final correspondant, aucune fuite A/autre compte (`diag-report3.json`). |
| 15 | PASS | Template Immersive 4.48.0 : cartes réellement visibles pour Alice puis Bob, source du propriétaire uniquement (`evidence-15.json`, obtenu avec le harnais `3621ab03`). |
| 17 | PASS | URL signée issue du vrai chat, clic dans l’iframe d’organisation, action Host, popup même ressource, HTTP 200 et SHA256 des octets PNG. |
| 18 | PASS | Ressource privée réelle : iframe et octets, rejeu et révocation sur deux nœuds ; Alice 200/SHA256 ; Bob et anonyme refusés ; logout réel et ancien cookie refusé sur les deux nœuds. |
| 18b | PASS | Expiration naturelle après TTL de production 1 h, sans changement d’horloge/TTL/signature : URL du chat expirée 404 ; nouveau login Alice et nouvelle projection du même message, URL fraîche 200 avec les mêmes octets (`report-expiry.json`). |

### Corrections et commits associés

- `1112b083` — intégration du kit de qualification final ADR-0193/0194/0196 (harnais uniquement, aucune migration ni publication).
- `ddb1dbc7` — harnais : activation Search V2 par organisation et redémarrage post-seed ; assistant : ajout du mot littéral `JSON` requis par DeepSeek en mode `json_object`, diagnostics `ONIR_DATA_SOURCE_TRACE` limités aux métadonnées. Après correction, 12/13/14 passent.
- `3621ab03` — harnais Immersive : attente d’initialisation avant clic « Discuter » ; rejeu ciblé 15 PASS avec la réponse IA persistée, sans nouvel appel IA.
- `7f7ae972` — harnais Immersive final : remplacement de `waitForTimeout(3500)` par l’attente de `data-onirtech-ready="1"` sur le composant, toutes les assertions existantes conservées. Vérifications ciblées : syntaxe TypeScript OK, `biome check tests/m07/m07-preprod.spec.ts` OK. **Aucun rejeu revendiqué après ce dernier changement de harnais** ; le PASS 15 reste celui obtenu sous `3621ab03`.

### Mesures #09 et diagnostic

Le TIMEOUT observé chez Bob provenait de la latence de planification du fournisseur IA, pas de SQL ni de l’hydratation : les relevés antérieurs montraient des plans IA de 7 993 ms à 11 634 ms. Le rejeu ciblé consolidé mesure : observation 33 ms (Alice) / 41 ms (Bob), planification IA 3 673 ms / 2 163 ms, aucune correction IA, recherche SQL + validation ≈ 68 ms / 62 ms (par différence), hydratation 18 ms / 23 ms, récupération totale 3 792 ms / 2 289 ms. Aucune constante de timeout produit n’a été augmentée.

### Réserves conservées

- **Variabilité de latence du fournisseur IA** : les durées de planification/réponse peuvent dépasser épisodiquement le budget et produire un TIMEOUT ; le résultat local ne garantit pas la latence en préproduction.
- **BFCache public/natif ADR-0197** : non démontré ; la preuve standalone existante et son assertion ne sont pas rejouées par cette qualification.
- **Qualification S3/DNS/préproduction restante** : stockage disk local uniquement, pas de S3, pas de DNS public, pas de préproduction ni de déploiement. Pas de publication SDK/Starter/npm.
- **Périmètre** : Search V3/V4 conservés hors qualification finale. Les rapports agrégés historiques peuvent contenir d’anciens FAIL ; les fichiers de preuve ciblés et le tableau ci-dessus font foi pour l’état consolidé.
