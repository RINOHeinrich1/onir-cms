# ADR 0187 — Vues métier assistées par IA : DSL de calcul, plan JSON/SQL réutilisable et exécution sécurisée

- **Statut :** Proposé
- **Date :** 2026-12-17
- **Références :** ADR-0169, ADR-0179, ADR-0185, ADR-0186.
- **Portée :** entité « Vues métier », génération IA d’un plan de calcul DSL, compilation SQL déterministe, tests et correction, sauvegarde/réutilisation, performance JSONB et isolation multi-tenant.

## Contexte

ONIR-CMS stocke les fiches dans des modèles dont les champs sont définis dynamiquement. Les données d’une fiche sont portées par une colonne JSONB (`fiches.data`), structurée par le modèle et sa version :

```text
fiches
  id
  organization_id
  fiche_collecte_id
  data jsonb
```

Les **vues métier** doivent apporter une capacité de type BI :

```text
question métier
  → plan de calcul
  → résultat tabulaire
  → explication
```

différence principale avec Metabase : la génération du calcul est assistée par l’IA, mais le calcul lui-même reste déterministe, validé, compilé et exécuté par le moteur.

L’IA ne doit jamais produire de SQL brut exécuté directement.

## Décision

### 1. Définition d’une vue métier

Une vue métier est un artefact sauvegardé composé de :

```text
id
organization_id
titre / question
périmètre : projets IA et/ou modèles de fiches
plan DSL JSON
valeurs de test / paramètres par défaut
SQL compilé
explication IA
version de schéma / version des modèles
statut : draft | generated | validated | tested | active | broken | clarification_required | impossible
résultat de la dernière exécution (optionnel, borné / expirant)
```

### 2. Séparation des responsabilités

```text
IA
  → comprend la question
  → produit un plan DSL JSON + des valeurs de test fictives
  → demande une clarification ou déclare l’impossibilité
  → reformule la méthode après succès

Moteur heuristique / déterministe
  → valide le DSL
  → compile en SQL paramétré
  → exécute les tests en lecture seule
  → renvoie des erreurs structurées à la boucle de correction

Stockage
  → conserve le plan, le SQL compilé, les paramètres et l’explication
```

### 3. Périmètre de données

L’utilisateur choisit soit :

- un ou plusieurs **projets IA** : le périmètre est l’union de tous les modèles de fiches rattachés à ces projets ;
- directement un ou plusieurs **modèles de fiches**.

Le périmètre est résolu côté serveur et contrôlé par l’autorisation de l’acteur. L’IA ne peut jamais élargir le périmètre.

### 4. Entrée de l’IA

L’IA reçoit uniquement :

- la question de l’utilisateur ;
- les modèles de fiches autorisés et leurs métadonnées ;
- les champs, types, relations et règles de visibilité ;
- des échantillons bornés, tenant-scopés et filtrés ;
- les opérateurs supportés par le DSL ;
- un schéma JSON strict du plan attendu.

### 5. Sortie de l’IA

L’IA produit une réponse structurée parmi trois cas :

#### Cas A — Plan de calcul

```json
{
  "kind": "plan",
  "dslVersion": 1,
  "plan": {
    "source": { "type": "model", "modelId": "..." },
    "joins": [],
    "where": [],
    "groupBy": [],
    "metrics": [],
    "having": [],
    "orderBy": [],
    "limit": 100
  },
  "testVariables": {
    "dateDebut": "2026-01-01",
    "dateFin": "2026-12-31",
    "montantMin": 100000
  }
}
```

#### Cas B — Clarification nécessaire

```json
{
  "kind": "clarification",
  "question": "Quelle période dois-je considérer ?",
  "reasons": ["Période absente de la demande"],
  "suggestions": ["Ce mois-ci", "Cette année", "Un intervalle personnalisé"]
}
```

#### Cas C — Impossible avec les données disponibles

```json
{
  "kind": "impossible",
  "reason": "Le modèle sélectionné ne contient aucun champ de coût ni de marge.",
  "missingFields": ["cout", "marge"],
  "modelsInspected": ["..."]
}
```

Une réponse `clarification` ou `impossible` n’exécute aucun SQL.

### 6. DSL de calcul

Le DSL doit couvrir les opérations nécessaires aux questions métier, notamment :

- sélection de modèles et champs ;
- filtres : égalité, comparaison, appartenance, plage, dates, nullité, motifs textuels bornés ;
- expressions : arithmétique, concaténation, arrondi, dates ;
- agrégations : `count`, `countDistinct`, `sum`, `avg`, `min`, `max`, `median`, percentiles ;
- regroupements (`groupBy`) ;
- filtres post-agrégation (`having`) ;
- tri et limite ;
- relations/jointures entre modèles autorisés ;
- paramètres typés (`date`, `number`, `string`, `select`) ;
- valeurs de test associées aux paramètres.

Le DSL est fermé et versionné : chaque opérateur est autorisé explicitement et connu du compilateur.

### 7. Boucle de génération, test et correction

```text
1. Résoudre le périmètre autorisé
2. Construire le contexte modèle/champs/échantillons
3. Appel IA → plan DSL + testVariables
   ou clarification / impossible
4. Validation syntaxique et sémantique du plan
5. Compilation déterministe en SQL paramétré
6. Exécution de test en lecture seule avec les valeurs de test
7. Si échec :
     - renvoyer à l’IA le plan précédent + erreurs détaillées
     - l’IA corrige
     - re-valider / re-compiler / re-tester
     - nombre de tentatives borné
8. Si succès :
     - l’IA analyse le résultat du test exécuté avec les valeurs factices
     - elle confirme explicitement si la requête répond à la question
     - si elle répond « non » ou « incertain » : nouvelle tentative de correction bornée, ou clarification/impossibilité
     - reformulation IA en langage naturel : modèles de fiches exploités, colonnes utilisées,
       plan de calcul, test effectué, confirmation et pourquoi la requête répond à la demande
     - sauvegarde de la vue métier
9. Si échec définitif :
     - sauvegarde d’un état d’erreur explicite, sans SQL exécutable actif
```

Les erreurs sont structurées :

```text
code
section (json | dsl | semantic | compilation | execution | security | data)
path / opérateur / champ
message
expected
received
```

### 7 bis. Diagnostic structuré avant réparation

La boucle de réparation ne transmet pas seulement des erreurs brutes. Chaque échec produit un **diagnostic structuré** exploité par l’IA et par l’UI :

```json
{
  "attempt": 1,
  "stage": "validation",
  "category": "schema_shape",
  "rootCause": "Les éléments de select utilisent une forme libre au lieu de {alias, expr}.",
  "violatedRule": "Un élément de select doit contenir exactement alias et expr.",
  "evidence": [
    { "path": "plan.select[0]", "expectedKeys": ["alias", "expr"], "receivedKeys": ["field"] }
  ],
  "repairInstruction": {
    "mustDo": ["Réécrire select sous la forme [{alias, expr}]."],
    "mustNotDo": ["Ne pas utiliser plan.fields ni plan.sort.", "Ne pas modifier les filtres valides."]
  }
}
```

Le diagnostic est **déterministe d’abord** : le moteur classe les erreurs de schéma, champ, type, paramètre, compilation ou exécution sans appel IA. Un diagnostic IA complémentaire n’est appelé que pour les erreurs ambiguës, multiples ou sémantiques. Le diagnostic IA doit référencer des `code` et `path` réellement présents dans les erreurs.

Le prompt de réparation reçoit : plan précédent, erreurs, diagnostic, `mustDo`, `mustNotDo` et exemple minimal. Les composants valides du plan sont verrouillés et la réparation est bornée.

### 8. Relecture et validation du résultat

Le test vérifie :

- le SQL compile ;
- l’exécution ne renvoie pas d’erreur ;
- les colonnes de sortie correspondent aux alias du plan ;
- les types de retour sont cohérents ;
- les limites et timeouts sont respectés ;
- aucune donnée hors organisation n’est impliquée.

Un résultat vide n’est pas automatiquement une erreur ; l’IA l’explique si le plan est sémantiquement valide. Une erreur d’exécution ou une incohérence de type déclenche la boucle de correction.

### 9. Sauvegarde et réutilisation

La vue sauvegarde :

- le plan DSL (source de vérité) ;
- les paramètres par défaut et valeurs de test ;
- le SQL compilé (artefact d’exécution) ;
- l’explication ;
- les versions de DSL, schéma et modèles.

À la réutilisation :

- si les versions de modèles/champs n’ont pas changé et que le SQL est compatible → exécution directe du SQL compilé avec les paramètres ;
- si un modèle/une version a changé → revalidation du plan et recompilation ;
- le SQL n’est jamais modifié par l’IA ;
- toute exécution reste soumise aux contrôles de sécurité et de budget.

### 9 bis. Format de sortie JSON d’une exécution

Une vue métier exécutée — y compris en interne dans le backoffice — retourne un résultat **JSON canonique**. Le SQL brut n’est pas la sortie utilisateur ; il reste un artefact technique stocké et audité séparément.

```json
{
  "viewId": "bv_...",
  "executionId": "exec_...",
  "status": "ok",
  "executedAt": "2026-12-17T15:00:00.000Z",
  "planHash": "sha256:...",
  "sqlHash": "sha256:...",
  "compilerVersion": "1.0.0",
  "dslVersion": 1,
  "parameters": {
    "dateDebut": "2026-01-01"
  },
  "columns": [
    { "key": "categorie", "label": "Catégorie", "type": "string" },
    { "key": "total", "label": "Total", "type": "number" }
  ],
  "rows": [
    ["Mode", 1250000],
    ["Électronique", 980000]
  ],
  "rowCount": 2,
  "truncated": false,
  "emptyResult": false,
  "warnings": []
}
```

Règles :

- `columns` décrit les alias, libellés et types des colonnes ;
- `rows` est un tableau ordonné selon `columns` ;
- les `numeric` PostgreSQL peuvent être sérialisés en chaîne pour préserver la précision ;
- les dates restent en ISO 8601 ;
- `truncated` indique si la limite de lignes a été atteinte ;
- `emptyResult` distingue un résultat vide légitime d’une erreur ;
- les erreurs ont leur propre format structuré (`status: "error"`, `code`, `message`, `traceId`) ;
- l’explication IA est stockée avec la vue et peut être renvoyée dans un champ dédié ;
- le rendu tableau du backoffice est une projection de ce JSON, pas une autre source de vérité.

## 10. Modèles JSONB et performance SQL

### Problème

Les champs métier étant dans `data jsonb`, trois difficultés apparaissent :

- typage : une valeur JSONB peut être absente, texte, nombre, tableau ou objet ;
- performance : `data->>'champ'` sans index adapté provoque des scans ;
- évolution : les champs changent selon le modèle et sa version.

### Stratégie recommandée : couche sémantique + compilation JSONB + vues SQL générées

#### 10.1 Catalogue sémantique des champs

Chaque champ exploitable est décrit par :

```text
model_id, model_version, field_name, type, label, nullable,
relation, filterable, groupable, aggregatable, visible, alias
```

Le compilateur résout les alias du DSL vers des expressions SQL sûres. Il n’insère jamais un nom de champ brut non validé.

#### 10.2 Compilation JSONB typée

Pour les requêtes simples et les filtres, le compilateur génère des expressions typées avec garde :

```sql
CASE
  WHEN jsonb_typeof(f.data -> 'prix') = 'number'
  THEN (f.data ->> 'prix')::numeric
  ELSE NULL
END
```

Les valeurs sont toujours paramétrées (`$1`, `$2`), jamais concaténées.

#### 10.3 Vues SQL par modèle et version

Pour les analyses répétées et les agrégations, créer des vues SQL déterministes par modèle/version :

```text
analytics.fiche_<model_id>_v<version>
  organization_id
  fiche_id
  created_at
  <colonnes typées du modèle>
```

Ces vues :

- exposent des colonnes typées, plus lisibles et plus performantes pour le planificateur ;
- incluent obligatoirement `organization_id` ;
- sont générées lors de la publication d’une version de modèle ou par migration ;
- ne sont pas modifiables par l’IA ;
- ne contiennent pas de logique métier opaque ;
- peuvent être reconstruites sans toucher aux fiches.

Le compilateur choisit la vue lorsqu’elle existe, sinon les expressions JSONB typées.

#### 10.4 Index

Index de base recommandés :

```text
fiches (organization_id, fiche_collecte_id, id)
index d’expression ciblés sur les champs réellement filtrés/groupés
index partiels par modèle lorsque le volume le justifie
```

Les index d’expression ne doivent pas être créés pour tous les champs : ils sont choisis à partir des usages de vues métier validées et des statistiques.

#### 10.5 Matérialisation optionnelle

Pour les vues métier lourdes et récurrentes, une matérialisation peut être ajoutée plus tard :

```text
matérialized view / table de résultat
  + organization_id
  + politique de rafraîchissement
  + invalidation par version
```

Ce n’est pas le mécanisme par défaut : il doit rester explicite et gouverné.

### Alternatives rejetées

- **Laisser l’IA écrire du SQL brut** : risque d’injection, de fuite multi-tenant et de résultats non déterministes.
- **Requêter uniquement du JSONB sans catalogue ni indexes** : simple à démarrer mais coûteux et fragile.
- **Créer des tables EAV par champ** : complexité de modèle et de maintenance trop élevée.
- **Créer des vues dynamiques par question** : DDL à la volée dangereux et difficile à gouverner.
- **Exécuter chaque question avec l’IA à chaque fois** : coût, latence et non-déterminisme.
- **Matérialiser par défaut chaque vue métier** : coût de stockage et de rafraîchissement non maîtrisé.

## 10 bis. Contrat DSL durci (compréhensible par les modèles IA)

Le DSL est un **AST JSON typé, fermé et versionné**, pas une grammaire textuelle libre.

### 10 bis.1 Forme canonique

Toute valeur est un nœud explicite :

```json
{"kind":"field","field":"f3"}
{"kind":"literal","value":100000}
{"kind":"param","name":"dateDebut"}
{"kind":"compare","op":"gte","left":{"kind":"field","field":"f3"},"right":{"kind":"param","name":"dateDebut"}}
{"kind":"logical","op":"and","args":[...]}
{"kind":"metric","alias":"total","op":"sum","arg":{"kind":"field","field":"f4"}}
```

Règles :

- `kind` est obligatoire sur chaque nœud ;
- aucun nom de champ nu n’est accepté comme expression ou valeur ;
- un littéral est toujours un `literal`, un paramètre toujours un `param`, un champ toujours un `field` ;
- les clés sont en anglais, stables et documentées ;
- `additionalProperties: false` sur chaque objet du JSON Schema ;
- `dslVersion` est obligatoire et vérifié par le compilateur ;
- aucune chaîne d’expression SQL ou pseudo-SQL n’est acceptée ;
- aucun opérateur implicite ou surchargé par type.

### 10 bis.2 JSON Schema officiel par version

Chaque version du DSL possède un JSON Schema publié et versionné (`business-view-plan/v1`), utilisé :

- comme contrat de sortie structuré pour les fournisseurs qui le supportent (JSON Schema / tool use) ;
- comme première barrière de validation côté serveur.

Le schéma est fermé : un opérateur inconnu, une clé supplémentaire ou un type incorrect est refusé avant toute sémantique.

### 10 bis.3 Catalogue dynamique par champ

Le modèle ne reçoit jamais une liste abstraite d’opérateurs à deviner. Chaque champ autorisé est fourni avec :

```json
{
  "alias": "f4",
  "label": "Prix",
  "type": "number",
  "nullable": true,
  "filterable": true,
  "groupable": false,
  "aggregatable": true,
  "operators": ["eq", "in", "gt", "gte", "lt", "lte", "between", "exists"]
}
```

Les opérateurs proposés sont exactement ceux que le compilateur sait compiler pour ce type et ce champ. Un opérateur valide pour un type mais non supporté sur un champ précis n’est pas proposé et est refusé par la validation.

### 10 bis.4 Opérateurs et capacités déclarés

Chaque opérateur du DSL a :

- un identifiant stable ;
- une signature typée ;
- une sémantique documentée (notamment NULL) ;
- une présence explicite dans le JSON Schema ;
- un template de compilation associé.

Opérateurs de premier lot :

```text
logiques : and, or, not
comparaison : eq, neq, gt, gte, lt, lte, between, in, notIn
nullité : isNull, notNull
texte : contains, startsWith, endsWith, match (mode borné)
tableaux/multi : arrayContains, arrayOverlaps
agrégats : count, countDistinct, sum, avg, min, max, median
post-agrégation : having (mêmes comparaisons sur alias de métriques)
tri/limite : orderBy (asc/desc), limit
jointures : inner, left (uniquement relations déclarées)
```

Tout ajout d’opérateur exige : schéma JSON, sémantique, template compilateur, tests golden et tests de propriété.

### 10 bis.5 Ce qui est envoyé au modèle

1. le JSON Schema de la version DSL ;
2. la matrice courte opérateur → type ;
3. le catalogue dynamique des champs du périmètre ;
4. 3 à 5 exemples canoniques ;
5. la règle `clarification` / `impossible`.

Les exemples canoniques couvrent au minimum : filtre simple, filtre + regroupement + métrique, filtre paramétré, jointure autorisée, clarification, impossibilité.

## 10 ter. Fidélité du compilateur : plan → SQL

Le compilateur est un **traducteur déterministe total sur le domaine valide** : pour un plan validé, il produit exactement un SQL canonique, ou refuse explicitement.

### 10 ter.1 Contrat de fidélité

```text
interpréter(plan) ≡ exécuter(compiler(plan))
```

Aucune optimisation du compilateur n’a le droit de modifier la sémantique. Il ne peut optimiser que des éléments sémantiquement équivalents et couverts par les tests.

Garanties obligatoires :

1. **correspondance exhaustive nœud → SQL** : chaque nœud et opérateur du DSL possède un template de compilation testé ;
2. **aucun opérateur implicite** : un opérateur non implémenté ou non compatible échoue à la validation/compilation, il n’est pas approximé ;
3. **aucune coercition implicite** : les casts sont explicites dans le plan ou réalisés par une règle de typage validée ;
4. **ordre des opérations préservé** : source → jointures → WHERE → groupBy → métriques → HAVING → orderBy → limit ;
5. **paramètres liés** : chaque paramètre est un placeholder `$n` avec type et valeur séparés ;
6. **NULL documenté** : chaque opérateur possède une sémantique NULL testée ;
7. **déterminisme** : même plan + même version compilateur + même catalogue = même SQL, même hash, mêmes colonnes de sortie ;
8. **pas de SQL libre** : le compilateur n’injecte aucun identifiant hors catalogue et aucune valeur non paramétrée ;
9. **versionnement** : le compilateur expose `compilerVersion` ; un changement de sémantique de compilation exige nouvelle version et tests de compatibilité ;
10. **artefact audité** : le SQL sauvegardé contient `planHash`, `sqlHash`, `compilerVersion`, `dslVersion`, versions des modèles.

### 10 ter.2 Pipeline interne du compilateur

```text
AST DSL validé
  → plan logique typé (résolution alias → champs, types, nullabilité)
  → plan logique normalisé (filtres, jointures, agrégats, groupBy)
  → choix des sources physiques (vue modèle/version ou JSONB)
  → abaissement vers templates SQL paramétrés
  → vérification finale du SQL généré
  → CompiledQuery { sql, params, outputColumns, referencedFields, hashes }
```

Le compilateur ne rappelle jamais l’IA. Il ne lit pas les données pour décider de la traduction.

### 10 ter.3 Fidélité par construction

- un opérateur DSL = un template SQL unique et lisible ;
- les sous-expressions sont compilées récursivement avec leur type attendu ;
- le type de chaque nœud est vérifié avant émission ;
- une expression non supportée (ex. fonction inconnue) n’est pas compilée en SQL approché : elle est refusée ;
- les jointures ne sont autorisées que sur des relations déclarées ;
- les agrégats et `groupBy` sont validés ensemble avant émission ;
- `LIMIT` est toujours borné par le plafond serveur ;
- la clause d’organisation est injectée par le compilateur dans chaque source, jamais par l’IA.

### 10 ter.4 Preuves de fidélité : tests obligatoires

1. **Tests golden** : plan DSL → SQL attendu, paramètres attendus, colonnes attendues, hash attendu.
2. **Tests d’exécution par opérateur** : chaque opérateur sur un jeu de données de référence avec résultat attendu.
3. **Tests de propriété / différentiels** : génération aléatoire de plans valides + comparaison entre :
   - exécution SQL compilée ;
   - évaluateur de référence en mémoire du DSL.
4. **Cas limites obligatoires** :
   - NULL, chaîne vide, nombre absent, type JSONB invalide ;
   - division par zéro / `NULLIF` ;
   - agrégat sur ensemble vide (`count = 0`, `sum = NULL`, etc.) ;
   - dates aux bornes, fuseau UTC ;
   - `COUNT DISTINCT`, `MEDIAN`/percentile ;
   - `HAVING` sur métrique ;
   - jointure sans correspondance (inner vs left) ;
   - `LIMIT` + tri avec égalités ;
   - multi-tenant : fuite cross-tenant interdite.
5. **Tests de sécurité du compilateur** : tentative d’injection via libellé, alias, valeur ou JSON ; identifiant inconnu refusé ; SQL brut impossible.
6. **Tests de non-régression de version** : les golden plans de la version N doivent être rejoués avec le compilateur N+1 et les évolutions sémantiques documentées.

## 10 quater. Périmètre SQL couvert

Le code généré est **du SQL PostgreSQL en lecture seule**, sous forme de requêtes `SELECT` paramétrées (avec `WITH`/CTE et sous-requêtes contrôlées par le compilateur). Aucun `INSERT`, `UPDATE`, `DELETE`, `DDL`, `CALL`, `COPY`, `DO`, ni SQL dynamique.

### 10 quater.1 Syntaxe SQL couverte

```text
WITH / CTE (générés par le compilateur)
SELECT
DISTINCT (uniquement via countDistinct/certaines projections explicitement autorisées)
FROM vue modèle/version ou fiches JSONB
INNER JOIN / LEFT JOIN sur relation déclarée
WHERE
GROUP BY
HAVING
ORDER BY ... ASC/DESC NULLS FIRST/LAST
LIMIT
CASE WHEN ... THEN ... ELSE ... END
COALESCE / NULLIF
expressions arithmétiques + - * / %
fonctions texte et dates autorisées
fenêtres analytiques interdites en v1 sauf ajout explicite versionné
```

Sous-requêtes : uniquement celles générées par le compilateur (CTE techniques), jamais une sous-requête libre venue de l’IA.

### 10 quater.2 Opérateurs et fonctions couverts en v1

- **Filtres** : `eq`, `neq`, `gt`, `gte`, `lt`, `lte`, `between`, `in`, `notIn`, `isNull`, `notNull`.
- **Texte** : `contains`, `startsWith`, `endsWith`, `match` avec modes bornés (`substring`, `whole_word`, `prefix`), insensible à la casse uniquement si déclaré.
- **Multi/tableaux** : `arrayContains`, `arrayOverlaps`.
- **Logique** : `and`, `or`, `not`, parenthèses par arbre.
- **Agrégats** : `count`, `countDistinct`, `sum`, `avg`, `min`, `max`, `median` (`percentile_cont(0.5)`).
- **Dates** : comparaisons ISO `YYYY-MM-DD`, `date_trunc` (`day`, `week`, `month`, `quarter`, `year`), `extract` (`year`, `quarter`, `month`, `week`, `day`), bornes `between`.
- **Expressions** : arithmétique, `round`, `abs`, `coalesce`, `nullif`, `case when`, concaténation contrôlée.
- **Tri/limite** : `orderBy` sur champ groupé ou alias de métrique, `limit` borné.

Non couverts en v1 (refus explicite) : fonctions fenêtres libres, regex arbitraires, fonctions SQL définies par l’utilisateur, opérateurs JSON path libres, sous-requêtes corrélées libres, DDL/DML, procédures, accès aux tables système.

### 10 quater.3 JSONB et vues

- si la vue `analytics.fiche_<model_id>_v<version>` existe, le compilateur cible la vue ;
- sinon, il émet les expressions JSONB typées et gardées (`jsonb_typeof`, regex de date, casts sûrs) ;
- la vue et les expressions doivent produire exactement la même sémantique ; les tests différentiels comparent les deux modes ;
- `organization_id` est présent dans chaque source et chaque jointure.

## 11. Sécurité et multi-tenant

Le traitement touche directement la base et doit être protégé en profondeur.

### 11.1 Défense en profondeur

À chaque exécution :

1. autorisation de l’acteur et résolution de son organisation ;
2. périmètre autorisé : projets IA / modèles / fiches ;
3. compilation avec `organization_id = $org` injecté dans **chaque** requête ;
4. exécution dans une transaction PostgreSQL :
   - `READ ONLY` ;
   - `statement_timeout` borné ;
   - `lock_timeout` borné ;
   - `SET LOCAL app.organization_id = ...` ;
5. **RLS activée** sur les tables porteuses (`fiches`, `fiche_collectes`, etc.) ;
6. les vues SQL sont créées en `security_invoker` (ou avec prédicat d’organisation explicite) afin que les RLS des tables sous-jacentes s’appliquent ;
7. rôle DB dédié en lecture seule, jamais propriétaire des tables ;
8. limite de lignes, de colonnes, de profondeur de plan et de jointures.

### 11.2 RLS et vues

- Les vues ne doivent pas contourner les RLS via un propriétaire privilégié.
- Chaque vue expose `organization_id`.
- L’exécution utilise un rôle applicatif soumis aux RLS.
- Les tests d’intégration incluent des tentatives cross-tenant qui doivent échouer.

### 11.3 Sécurité du DSL et du contexte IA

- schéma JSON strict et fermé ;
- liste blanche d’opérateurs et de fonctions ;
- aucun identifiant SQL libre : uniquement des alias validés par le catalogue ;
- valeurs toujours paramétrées ;
- pas d’accès aux tables système, fichiers, extensions ou fonctions dangereuses ;
- échantillons limités en volume et scopés par organisation et permissions ;
- les champs `excluded` ou non autorisés ne sont jamais envoyés à l’IA ni retournés ;
- journalisation des plans, exécutions, refus et erreurs ;
- pas de SQL brut exécuté depuis une réponse IA.

### 11.4 Budget et protection des ressources

- timeouts stricts ;
- plafond de lignes ;
- plafond de taille de résultat ;
- limites sur agrégats/groupes/jointures ;
- mise en file ou refus si la charge est trop élevée ;
- SQL sauvegardé associé à un hash de version des modèles et du DSL.

## 12. Composants techniques

```text
src/domain/business-views/
  dsl.ts                 -- AST, types, version, opérateurs
  plan.ts                -- plan, validation, complexité
  clarification.ts       -- clarification / impossible
  semantic-catalog.ts    -- champs, relations, capacités
  validation.ts          -- validateurs détaillés
  explanation.ts         -- structure d’explication

src/application/ports/
  business-view-repository.ts
  business-view-ai.ts
  business-view-executor.ts
  fiche-semantic-catalog.ts

src/application/use-cases/business-views/
  generate-business-view.ts
  validate-business-view.ts
  compile-business-view.ts
  test-business-view.ts
  repair-business-view.ts
  save-business-view.ts
  execute-business-view.ts

src/infrastructure/db/business-views/
  jsonb-compiler.ts      -- DSL → SQL JSONB typé
  sql-view-manager.ts    -- vues par modèle/version
  business-view-repository.ts
  readonly-executor.ts   -- transaction read-only + RLS + budgets
  semantic-catalog-repository.ts
```

## 13. Plan d’implémentation

### Lot 1 — Socle domaine et contrat DSL
- schéma JSON du DSL, opérateurs, types ;
- validation syntaxique/sémantique/complexité ;
- clarification et impossibilité ;
- tests unitaires.

### Lot 2 — Catalogue sémantique et compilation JSONB
- catalogue des modèles/champs/relations ;
- résolution alias → expressions ;
- compilation SQL paramétrée ;
- tests de typage et de sécurité des identifiants.

### Lot 3 — Exécution sécurisée
- transaction read-only, `statement_timeout`, `lock_timeout`, RLS ;
- rôle DB dédié ;
- limites de lignes/plan ;
- tests cross-tenant.

### Lot 4 — Vues SQL et performance
- générateur de vues par modèle/version ;
- reconstruction lors des changements de modèles ;
- index d’expression ciblés ;
- benchmark sur volumes représentatifs ;
- matérialisation optionnelle laissée à un lot ultérieur.

### Lot 5 — Boucle IA
- prompt de génération du plan + valeurs de test ;
- gestion `clarification` / `impossible` ;
- validation + réparation bornée avec erreurs détaillées ;
- reformulation finale ;
- journalisation des appels IA.

### Lot 6 — Persistance, exécution et réutilisation
- table des vues métier ;
- sauvegarde du plan + SQL compilé + explication ;
- exécution directe du SQL sauvegardé si versions compatibles ;
- revalidation/recompilation si modèle modifié ;
- invalidation et versions.

### Lot 7 — UI et gouvernance
- lister/créer/voir les vues métier ;
- exécuter et afficher le résultat ;
- montrer le plan, les colonnes, les critères et l’explication ;
- gérer les états clarification/impossible/erreur ;
- gérer les permissions par organisation et projet.

## Conséquences

### Positifs

- capacité BI native ONIR-CMS ;
- plan déterministe, auditable et rejouable ;
- SQL compilé réutilisable sans repasser par l’IA ;
- compréhension des questions ambiguës et des impossibilités ;
- performances JSONB maîtrisées par catalogue + vues + index ciblés ;
- isolation multi-tenant par autorisation + RLS + transaction read-only ;
- aucune exécution de SQL brut généré par l’IA.

### Risques et garde-fous

- complexité du DSL : couvrir les opérateurs par lots et versionner ;
- vues SQL à maintenir : générées/migrées par modèle et version ;
- dérive de contexte IA : échantillons et champs strictement filtrés ;
- fuite cross-tenant : tests d’intrusion et RLS obligatoires ;
- requêtes lourdes : timeouts, plafonds et matériallisation optionnelle ;
- SQL sauvegardé obsolète : invalidation par version de modèles et de DSL.
