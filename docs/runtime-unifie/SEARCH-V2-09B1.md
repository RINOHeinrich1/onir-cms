# Search V2 — Lot 09.B1 : compilateur PostgreSQL

Références : ADR 0169, `SEARCH-V2-09A.md`, plan du lot 09.
Base : archive d3e4ad69ae9b1d825f64edf624f41ba6270362cc + ADR 0169 + 09.A.
Aucun changement de migration, de runtime, de SDK, de mode historique, de
configuration ou de dépendance. Aucun appel IA ni connexion DB dans le compilateur.

## Contrat

`compileSearchPlan({plan, catalog, scope, maxCandidates, mode})` retourne un
résultat discriminé : `{ok:true, mode, queries}` (chaque requête contient `text`,
`values` et, en mode séparé seulement, `strategyId`) ou `{ok:false, errors}`.
Le plan doit être l'objet immuable exact produit par `validateSearchPlan` pour
le même catalogue. Le catalogue doit lui-même provenir de `buildSearchCatalog`
(nouvelle garde de provenance locale WeakSet, complément du lot A). Cela ne
prouve pas la portée : B2 doit lier le catalogue à son modèle et à la configuration
effective du lien/canal côté serveur. Aucune entrée IA ne peut fournir le scope.

Les paramètres réservés sont `$1` organisation, `$2` lien (contrat du prédicat
commun), `$3` modèle stable, `$4` sélection (NULL exclusivement pour all ; []
pour selected vide), `$5` version courante du modèle, `$6` maxCandidates.
Les valeurs restantes sont allouées par le compilateur. Les IDs de sélection
canoniques et historiques sont des UUID dans le stockage existant. La sélection
est copiée, les clés JSON répétées partagent un paramètre. Le modèle courant est
contrôlé via `m.version`, sans inventer une colonne de version de fiche.

Chaque SELECT réutilise `FICHE_RUNTIME_SCOPE_SQL`, vérifie l'appartenance du lien
et du modèle à l'organisation, le modèle stable, sa version, l'archivage, la
sélection et tous les filtres communs. Il ne retourne que `record_id` (UUID
canonique) et `score` (entier). Aucun champ brut, chemin JSON libre, SQL libre,
ordre libre ou regex brute. Le choix du mode est exclusivement serveur.

**Frontière B2 :** l'autorisation effective (organisation active, lien/canal
actif, session interne, source activée, politiques fieldUsage et sélection),
les contrôles de révision des snapshots, les transactions READ ONLY, timeouts,
concurrence, annulation, erreurs DB nettoyées et l'hydratation autorisée restent
à implémenter. Le channelId de SearchScope est une information de contexte,
non une colonne SQL ; sa validation effective revient à B2. Le compilateur ne
peut pas être exposé comme endpoint ni exécuté avec un scope provenant du client.
Un résultat vide ne distingue pas un refus de portée d'une absence de match ;
B2 doit traiter explicitement les refus avant exécution. Les requêtes SQL ne
constituent pas une preuve d'absence de canaux auxiliaires de fuite.

## Sémantique des conditions

- `eq`/`in` : comparaison de type attendu, texte sensible à la casse et aux
  accents (collation C), nombre JSON casté en numeric après CASE.
- `exists` : type JSON attendu et valeur non nulle ; chaîne vide exclue.
- `gt`, `gte`, `lt`, `lte`, `between` : numériques uniquement, bornes inclusives
  pour between. Aucun cast d'une chaîne en nombre, d'un objet ou d'un tableau
  en texte de recherche. Valeur incompatible/absente → NULL → pas de match.
- `match` : constructeur ARE PostgreSQL, alternance de littéraux échappés ;
  `exact` \A…\Z, `prefix` \m…, `whole_word`/`phrase` \m…\M,
  `substring` sans ancrage. Une phrase conserve ses espaces littéraux. Regex
  insensible à la casse (`~*`) dans la collation déterministe par défaut de la
  base, sans translittération ni suppression automatique d'accents. Tester
  les locales effectivement utilisées en production. Aucune regex libre.
- Maximum 256 unités UTF-16 après échappement, pas de troncature ou découpage
  implicite. Une erreur de compilation (y compris une stratégie invalide au
  stade motif final) interdit tout SQL pour ce plan ; erreurs structurées
  positionnées dans le plan validé/canonique. C pourra corriger/revalider en
  conservant les filtres valides ; ne pas confondre positions du plan brut et
  positions du plan canonique. La validation initiale A garde ses règles.

## Modes de compilation et performance

`combined` (défaut) calcule le score entier en SQL : somme des priorités des
stratégies satisfaites, filtre score positif, trie score DESC puis UUID ASC,
limite globale. Le CTE peut être inliné par PostgreSQL ; aucun scan unique ni
amélioration de latence n'est garanti. Les filtres et stratégies sont des AND,
les termes alternatifs des OR. `filter_only` garde obligatoirement ses filtres.

`separate` compile au plus quatre requêtes, avec mêmes filtres et une stratégie
chacune. Chaque stratégie attribue un score binaire constant égal à sa priorité ;
les ex aequo sont départagés par UUID. Les limites locales peuvent écarter un
candidat qui aurait obtenu un meilleur score cumulé. Ce mode est expérimental,
à mesurer avant toute activation, pas équivalent au mutualisé en présence de
troncature. B2 adapte les résultats aux `SearchStrategyHit` puis appelle
`mergeSearchCandidates`. B2 doit garder un budget total (jusqu'à 4*K IDs
transférés au premier passage séparé), sans charger de fiches complètes.

Pas d'index additionnel, de regex arbitraire ni de matérialisation forcée.
Les scans JSONB et les coûts CPU/tri seront mesurés en E. Les expressions
régulières et CASE ne dispensent pas des timeouts ; la limite de sortie ne
borne pas le nombre de lignes examinées. Ne jamais journaliser `values`,
les motifs, les valeurs de fiches ou les erreurs DB brutes.

## Tests

```bash
npm test -- tests/search-v2-catalog.test.ts tests/search-v2-plan.test.ts tests/search-v2-merge.test.ts tests/search-v2-sql-compiler.test.ts
npm run test:integration -- tests/integration/search-v2-sql-compiler.test.ts
npm run typecheck
npm run lint
```

Le test d'intégration utilise `setupDb` et exige TEST_DATABASE_URL désignant
une base jetable. Il exécute le SQL compilé sur les migrations réelles et teste
les motifs, JSONB historiques, scores, limites et prédicats de portée ; il ne
remplace pas le futur test d'intégration du repository B2. Exécuter avant B2.
