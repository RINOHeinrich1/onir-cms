# Search V2 — Lot 09.A : socle du domaine

Référence : ADR 0169 et `PLAN-SEARCH-V2-09.md`. Base auditée :
`d3e4ad69ae9b1d825f64edf624f41ba6270362cc` + patch documentaire ADR 0169.
Ce lot n'active aucun mode, ne lit aucune fiche, ne compile/exécute aucun SQL
et ne fait aucun appel IA. Aucun changement du lot 08 ou des modes legacy.

## Contrats disponibles

- `buildSearchCatalog(fields, indexFields, source)` reçoit les champs réels et
  **les indexFields déjà résolus** par l'appelant (pas de fallback local). Il
  intersecte types V2, index et `resolveFieldUsage`. Une source inactive, une
  sélection explicite vide ou une politique explicite vide ne donne aucun
  catalogue exploitable. Les clés ambiguës, non racines et dangereuses sont
  exclues. Les 24 premiers champs éligibles dans l'ordre du modèle sont retenus.
- `observeSearchCatalog` produit une projection distincte sans les clés réelles,
  options, exemples ni valeurs des fiches. Le schéma `TemplateField` courant ne
  contient pas de description métier par champ ; aucun champ fictif ajouté.
  Les libellés/unités restent des données non fiables dans le futur prompt.
- `SearchScope` décrit une portée serveur distincte du plan. C'est un type, pas
  une preuve d'autorisation ; B2 devra construire et vérifier la portée réelle.
- `validateSearchPlan(json, catalog)` prend le JSON brut de la réponse IA, borne
  sa taille UTF-8 avant parsing, puis inspecte les seuls niveaux du contrat.
  Aucun SQL, chemin libre, regex brute, tenant, modèle, tri ou limite IA.
  Les clés JSON suivent la sémantique native `JSON.parse` (dernière occurrence
  d'une clé en double) ; seul l'objet reconstruit et validé est exécutable,
  jamais la chaîne brute. Les IDs de stratégie en double sont refusés.
- `isValidatedForCatalog(plan, catalog)` vérifie l'identité du catalogue utilisé
  lors de la validation (WeakMap locale, sans stockage persistant). B1 devra
  vérifier cette garde, ne consommer que les catalogues immuables construits par
  `buildSearchCatalog` et ne jamais compiler une copie ou un plan désérialisé
  sans revalidation. Elle ne dispense pas de la vérification de portée B2.
- `searchFilterKey` fournit une clé canonique des filtres **validés** pour C.
  Elle contient les valeurs du plan : interne uniquement, jamais à journaliser.
- `mergeSearchCandidates` fusionne les résultats légers du mode séparé ;
  `selectSearchCandidates` coupe le vivier classé avant hydratation. B1 devra
  fournir un ordre équivalent pour le mode mutualisé. B2 garantit que les IDs
  sont des IDs canoniques issus de lectures autorisées ; la fusion n'authentifie
  pas les IDs et ne fusionne jamais plusieurs portées.

## Précisions du DSL

```json
{
  "version": 1,
  "filters": [{"field":"f2","op":"lt","value":150000}],
  "strategies": [{"id":"q1","priority":3,"all":[
    {"field":"f1","op":"match","mode":"whole_word","terms":["basket","kiraro"]}
  ]}]
}
```

`in` utilise `values`, `between` utilise `min`/`max`, `exists` ne reçoit pas de
valeur. IDs locaux `q1` à `q999`. `filter_only` s'exprime par
`{"id":"q1","priority":1,"kind":"filter_only"}` : seule stratégie du plan,
avec au moins un filtre global. Ce choix conservateur empêche une branche
filtre-seul de neutraliser les contraintes textuelles des autres branches.
C devra aussi empêcher ce contournement lors d'une correction partielle.

Bornes : ADR 0169 ; 80 unités UTF-16 maximum pour les valeurs textuelles et
termes, 12 valeurs/termes par condition, nombre fini de valeur absolue <= 1e15
(choix initial de politique numérique, sans garantie décimale arbitraire).
Chaînes vides ou uniquement blanches, caractères de contrôle et surrogates
isolés refusés. Aucune conversion implicite de casse, d'unité ou de type.
`prefix`/`whole_word` acceptent un mot Unicode simple ; `phrase` une suite de
mots séparés par espaces. Les termes avec ponctuation peuvent utiliser
`substring` ou `exact` explicitement. B1 devra échapper les littéraux selon
PostgreSQL ARE et appliquer la limite **du motif final** de 256 caractères.
La segmentation et la collation effectives seront validées en PostgreSQL.

Les limites s'appliquent avant déduplication. Les filtres globaux sont tous
validés avant les stratégies : un filtre invalide interdit toute exécution.
Une stratégie invalide est écartée intégralement ; les autres peuvent subsister
avec erreurs structurées (`section`, `index`, `conditionIndex`, code fermé).
Les erreurs ne recopient aucune valeur ou clé interdite. Un plan sans stratégie
valide ne produit pas de plan exécutable. Une identité de stratégie invalide ou
dupliquée invalide le plan entier, pour éviter l'ambiguïté de réparation.

Déduplication structurelle : permutation des termes, valeurs `in`, conditions
et doublons exacts ; conserver la stratégie de priorité maximale puis l'ID
lexicographiquement le plus petit. Pas de preuve d'équivalence linguistique
(par exemple casse selon collation, synonymes proches). Chaque stratégie
canonique compte au plus une fois par fiche ; tri score DESC puis ID ASC.
Vivier max 40, sortie max 50 limitée naturellement au vivier. Un résultat hors
contrat du repository est une erreur. Les budgets/limites restent côté serveur.
C devra revalider le plan combiné initial + réparations, sans double comptage,
sans retirer les filtres validés ni rejouer les stratégies réussies.

## Validation et limites de preuve

Tests : `tests/search-v2-catalog.test.ts`, `tests/search-v2-plan.test.ts`,
`tests/search-v2-merge.test.ts`. Couverture du domaine de S09/S10/S15/S17/S19/
S20/S29/S30 ; les propriétés SQL, isolation réelle, hydratation et budgets de
transport de ces scénarios restent à prouver aux lots suivants. Pas de DB ici.

Exécuter dans le dépôt avec dépendances installées :

```bash
npm test -- tests/search-v2-catalog.test.ts tests/search-v2-plan.test.ts tests/search-v2-merge.test.ts
npm run typecheck
npm run lint
```

Contrôler la consolidation du lot 08 et l'application de l'ADR 0169 avant B1.
Aucune activation publique avant les validations DB et runtime prévues.
