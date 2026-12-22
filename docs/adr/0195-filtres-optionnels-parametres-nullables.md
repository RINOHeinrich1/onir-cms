# ADR 0195 — Filtres optionnels et paramètres nullables dans les vues métier

- **Statut :** Accepté — à implémenter
- **Date :** 2026-12-22
- **Références :** ADR-0187, ADR-0188, ADR-0194.
- **Portée :** sémantique des paramètres optionnels/nullables dans le DSL, le compilateur, le résolveur runtime, les prompts IA et les tests.

## Contexte

Une vue générée de type « table filtrable des produits » contient plusieurs filtres dans un même `where` logique `and` :

```text
nom contient
AND categorie =
AND prix >= prixMin
AND prix <= prixMax
AND tags contient tag
AND stock >= stockMin
```

Les paramètres sont déclarés `required: false`, `nullable: true`. Pourtant, un filtre laissé vide ne permet pas d’obtenir un résultat : il faut renseigner tous les filtres.

Deux causes distinctes ont été identifiées :

1. le résolveur runtime produit `NULL` pour un paramètre optionnel absent ;
2. le compilateur ne sait pas encore traiter une valeur `NULL` dans un nœud `param`, et une comparaison SQL avec `NULL` sous `AND` donne `NULL` — donc aucune ligne.

Le DSL supporte déjà `logical.or`, mais `OR` n’est pas la bonne sémantique générale pour des filtres optionnels :
- tous les filtres vides donneraient aucun résultat ;
- plusieurs filtres renseignés produiraient une union au lieu d’une intersection ;
- le comportement deviendrait difficile à prévoir pour l’utilisateur.

L’ADR-0194 définit la résolution des paramètres, les types, `required` / `nullable`, les valeurs par défaut et les sources, mais ne définit pas la sémantique de compilation d’un filtre optionnel dont la valeur est absente ou `NULL`.

## Justification architecturale

### 1. Pourquoi la forme `($param IS NULL OR condition)` avec `AND`

Cette forme est choisie parce qu’elle combine quatre propriétés nécessaires :

1. **Sémantique humaine prévisible des filtres**
   - aucun filtre saisi → aucun filtre appliqué → toutes les lignes ;
   - un filtre saisi → seule cette condition s’applique ;
   - plusieurs filtres saisis → ils se combinent en `AND`.
   C’est le comportement attendu d’une table filtrable classique.

2. **Stabilité du plan compilé et du SQL pour un même plan**
   Le SQL compilé garde toujours la même forme, indépendamment du fait qu’un paramètre soit fourni ou non :
   ```sql
   ($1 IS NULL OR ...)
   ```
   Seule la valeur liée au placeholder change. Le `planHash` / `sqlHash` restent stables, l’audit et le cache sont prévisibles, et il n’existe pas deux variantes de SQL selon les paramètres runtime.

3. **Sécurité SQL par conception**
   Les valeurs restent des paramètres liés (`$n`), jamais concaténés. La logique conditionnelle est compilée une seule fois, sans génération de fragments SQL arbitraires à partir des entrées.

4. **Cohérence avec le résolveur runtime**
   Le résolveur transforme déjà « absent » et « `null` explicite accepté » en `NULL`. Le compilateur n’a donc qu’une règle à appliquer aux prédicats optionnels, sans dupliquer la logique de résolution ni lire `testVariables`.

### 2. Pourquoi l’automaticité est limitée aux prédicats sous `AND`

Sous `AND`, neutraliser un prédicat avec `($param IS NULL OR condition)` est monotone : un `NULL` rend simplement la condition neutre (vraie), sans changer le sens des autres filtres.

Sous `OR`, la même règle ferait qu’un paramètre `NULL` rendrait toute la disjonction vraie (`TRUE OR ...`), ce qui retournerait toutes les lignes au lieu de neutraliser uniquement un terme. Ce comportement serait faux et difficile à expliquer à l’utilisateur.

C’est pourquoi les paramètres optionnels sous `OR` sont refusés explicitement (`AMBIGUOUS_OPTIONAL_PREDICATE`) plutôt que compilés avec une sémantique ambiguë. Un vrai besoin OR devra définir explicitement son mode (`optionalMode`) dans une décision ultérieure.

### 3. Alternatives écartées

#### Utiliser `OR` dès que le prompt le demande

Écarté comme solution générale :
- tous les filtres vides retourneraient zéro ligne ;
- plusieurs filtres saisis produiraient une union (OR) et non un raffinement (AND) ;
- le résultat dépendrait de la présence des paramètres d’une manière non intuitive.

`OR` reste disponible dans le DSL pour des besoins métier explicites, mais pas pour simuler des filtres optionnels.

#### Retirer dynamiquement le prédicat du SQL quand le paramètre est absent

Écarté :
- le SQL compilé et son hash dépendraient des valeurs runtime ;
- l’exécution ne serait plus la simple liaison d’un plan compilé stable ;
- le cache, l’audit et la reproductibilité deviendraient dépendants de combinaisons de valeurs ;
- cela introduit une génération de SQL conditionnelle plus complexe et plus risquée à valider.

#### Utiliser `field = COALESCE($param, field)` ou un sentinelle

Écarté :
- ne fonctionne pas correctement pour tous les opérateurs (`contains`, `between`, `in`, `arrayContains`) ;
- peut produire des correspondances artificielles ;
- applique une fonction sur la colonne, ce qui peut dégrader l’usage des index ;
- mélange la valeur métier et la logique de présence.

#### Utiliser `$param IS NOT NULL AND condition`

Écarté :
- avec aucun filtre, aucune ligne ne serait retournée ;
- contraire au besoin « dès qu’un filtre est saisi, ça donne un résultat, et sans filtre on voit tout ».

#### Ajouter un nœud DSL `optionalWhere`

Non retenu dans un premier temps :
- la sémantique peut être déduite de `required: false` + `nullable: true` ;
- un nœud supplémentaire augmenterait la complexité des prompts et du schéma DSL sans apporter de valeur immédiate ;
- la règle actuelle reste compatible avec une extension future si un mode optionnel explicite devient nécessaire.

### 4. Pourquoi `null` explicite neutralise aussi le filtre

L’ADR-0194 a décidé qu’un `null` explicite accepté pour un paramètre `nullable: true` résout la valeur à `NULL` et n’applique pas de `runtimeDefault`. Pour rester cohérent, un prédicat optionnel dont le paramètre vaut `NULL` est neutralisé, qu’il soit absent ou explicitement `NULL`.

Pour filtrer sur des lignes dont le champ est `NULL`, l’utilisateur utilise l’opérateur dédié `isNull` / `notNull`, sans ambiguïté.

### 5. Pourquoi `LIMIT` nullable a un fallback borné

`LIMIT NULL` n’est pas un comportement métier acceptable et peut être interprété de façon dangereuse selon le SGBD. La règle retenue :

```text
valeur entière valide → LIMIT paramétré
valeur NULL + nullable → runtimeDefault si fourni,
                         sinon Math.min(100, catalog.maxLimit)
```

Elle garantit :
- aucun `LIMIT NULL` ;
- un résultat par défaut borné ;
- la compatibilité avec le comportement actuel des vues sans paramètre ;
- la protection `catalog.maxLimit` et le budget d’exécution.

### 6. Conséquences et compromis acceptés

- **Compromis performance** : `($param IS NULL OR condition)` peut être moins sélectif pour le planificateur PostgreSQL qu’un SQL dynamique retirant les prédicats absents. Ce compromis est accepté au profit de la stabilité du plan, de la sécurité et de la prévisibilité. Une optimisation dynamique pourra être étudiée plus tard sans changer le contrat fonctionnel.
- **Compromis sémantique** : `NULL` explicite neutralise le filtre ; le filtre `IS NULL` reste explicite via `isNull`.
- **Compromis de périmètre** : pas de neutralisation automatique sous `OR` ; le refus explicite vaut mieux qu’un résultat silencieusement faux.

## Décision

### 1. Sémantique officielle d’un filtre optionnel

Un comparaison dans `where` ou `having` dont un opérande est un paramètre optionnel nullable est compilée de façon **null-safe** :

```sql
($param IS NULL OR condition)
```

Exemple :

```sql
WHERE ($1::text IS NULL OR nom ILIKE '%' || $1 || '%')
  AND ($2::text IS NULL OR categorie = $2::text)
  AND ($3::numeric IS NULL OR prix >= $3)
  AND ($4::numeric IS NULL OR prix <= $4)
  AND ($5::text IS NULL OR tags contient $5)
  AND ($6::numeric IS NULL OR stock >= $6)
```

Conséquences :

```text
aucun filtre fourni          → toutes les conditions sont neutralisées → toutes les lignes
un filtre fourni             → seule cette condition filtre
plusieurs filtres fournis    → les conditions se combinent avec AND
```

Les filtres restent donc des filtres **AND** optionnels par défaut.

### 2. `NULL` et absence

- un paramètre optionnel absent est résolu en `NULL` par le résolveur runtime ;
- un `null` explicite accepté pour un paramètre `nullable: true` produit également `NULL` et neutralise le prédicat de filtre ;
- `required: true` continue de produire `MISSING_PARAMETER` si aucune valeur ni `runtimeDefaults` n’est disponible ;
- pour filtrer sur une colonne effectivement `NULL`, on utilise l’opérateur explicite `isNull` / `notNull`, pas un paramètre `NULL`.

### 3. Compilation des opérateurs concernés

La neutralisation null-safe s’applique à :

- `eq`, `neq`, `gt`, `gte`, `lt`, `lte` ;
- `contains`, `startsWith`, `endsWith` ;
- `arrayContains` ;
- `in` / `notIn` lorsque l’opérande droit est un paramètre `multi` nullable ;
- `between` : chaque borne param nullable est neutralisée indépendamment :
  ```sql
  ($min IS NULL OR col >= $min) AND ($max IS NULL OR col <= $max)
  ```

Pour un paramètre non nullable ou une valeur non `NULL`, la condition reste compilée normalement.

### 4. Portée et OR

- La neutralisation automatique est définie pour les prédicats optionnels utilisés sous `and` / au niveau racine de `where` et `having`.
- L’utilisation d’un paramètre optionnel nullable sous `logical.or` est interdite par défaut : le compilateur/validateur renvoie une erreur explicite `AMBIGUOUS_OPTIONAL_PREDICATE` tant qu’une sémantique OR explicite n’est pas définie.
- Si un besoin métier réel d’OR apparaît, il fera l’objet d’une décision séparée (par exemple `optionalMode` explicite) plutôt qu’un comportement implicite.

### 5. `LIMIT` optionnel

Le paramètre `limite` nullable/optionnel est autorisé comme les autres paramètres, mais son `NULL` ne doit jamais être compilé en `LIMIT NULL`.

Règle :

```text
si la valeur résolue est un entier valide → LIMIT $n
si la valeur résolue est NULL et nullable → LIMIT de secours = runtimeDefaults si fourni,
  sinon Math.min(100, catalog.maxLimit)
```

La borne `catalog.maxLimit` reste appliquée.

### 6. Prompt IA et génération

Les prompts de génération doivent demander explicitement :

- de déclarer les filtres optionnels avec `required: false` et `nullable: true` ;
- de conserver un `where` en `and` pour les filtres optionnels ;
- de ne pas utiliser `or` pour simuler des filtres optionnels ;
- de définir une valeur `runtimeDefaults` pour `limite` lorsqu’une valeur par défaut métier est souhaitée.

La génération ne doit plus considérer un paramètre nullable comme obligatoire.

### 7. Résolution runtime

Le résolveur du Lot 2 reste la seule source de vérité :
- absent + nullable → `NULL` ;
- `null` explicite + nullable → `NULL` ;
- valeur fournie → valeur validée.

Le compilateur ne doit jamais interpréter `testVariables` comme valeur de filtre runtime.

## Impacts

- `src/domain/business-views/dsl.ts` : documentation / types éventuels de sémantique optionnelle.
- `src/domain/business-views/validation.ts` : refus des paramètres optionnels sous `OR`, validation des filtres null-safe.
- `src/domain/business-views/parameter-contract.ts` : constantes / helpers de null-safety si nécessaire.
- `src/infrastructure/db/business-views/compile-business-view.ts` :
  - compilation de `param` null ;
  - génération `($param IS NULL OR condition)` pour les prédicats optionnels sous `AND` ;
  - gestion `between`, `in/notIn`, `arrayContains`, `LIMIT` null ;
  - rejet `AMBIGUOUS_OPTIONAL_PREDICATE` sous `OR`.
- `src/domain/business-views/runtime-parameters.ts` : aucun changement de résolution, sémantique confirmée.
- `src/application/use-cases/business-views/business-view-prompt.ts` / `business-view-diagnosis.ts` : consignes de génération.
- `tests/business-view-compiler-parameters.test.ts` / nouveau `tests/business-view-optional-filters.test.ts`.

## Plan d’implémentation

### Phase 1 — Compilateur
- [ ] supporter `NULL` dans `compileExpr` pour les paramètres ;
- [ ] ajouter le wrapper null-safe pour les prédicats optionnels sous `AND` ;
- [ ] gérer `between` nullable ;
- [ ] gérer `in/notIn` multi nullable ;
- [ ] gérer `arrayContains` nullable ;
- [ ] gérer `LIMIT` nullable avec fallback ;
- [ ] rejeter les paramètres optionnels sous `OR` avec `AMBIGUOUS_OPTIONAL_PREDICATE`.

### Phase 2 — Validation et prompt
- [ ] ajouter le contrôle de portée `optional predicate under OR` ;
- [ ] mettre à jour les prompts et diagnostics IA ;
- [ ] vérifier que les vues sans paramètres et les vues `required` ne régressent pas.

### Phase 3 — Tests
- [ ] tableau de vérité :
  - aucun filtre fourni → toutes lignes ;
  - un filtre fourni → filtre appliqué ;
  - plusieurs filtres → intersection AND ;
  - `null` explicite → neutralisation ;
  - `required` manquant → `MISSING_PARAMETER` ;
  - `in/notIn` multi null → neutralisé ;
  - `between` min/max null ;
  - `LIMIT` null → fallback ;
  - paramètre optionnel sous `OR` → refus explicite.
- [ ] non-régression compiler/exécuteur/UI.

## Critères d’acceptation

- une vue avec six filtres optionnels renvoie des résultats dès qu’un seul filtre est saisi ;
- aucun filtre saisi renvoie les lignes dans la limite par défaut ;
- plusieurs filtres saisis se combinent en `AND` ;
- un `NULL` explicite neutralise le filtre sans erreur de compilation ;
- `required: true` reste strictement obligatoire ;
- `LIMIT` nullable ne produit jamais `LIMIT NULL` ;
- un paramètre optionnel sous `OR` est refusé explicitement ;
- `testVariables` ne sont jamais utilisées en runtime ;
- le parcours UI ne demande pas de renseigner tous les champs optionnels.
