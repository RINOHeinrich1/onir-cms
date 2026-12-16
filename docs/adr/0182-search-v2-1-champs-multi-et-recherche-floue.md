# ADR 0182 — Search V2.1 : champs `multi` et recherche floue bornée

- **Statut :** Proposé — plan d’évolution
- **Date :** 2026-12-16
- **Références :** ADR-0169 (Search V2 déclaratif borné), ADR-0149 (politiques `fieldUsage`), ADR-0167 (limites de candidats), ADR-0179 (RLS, dette).
- **Complète :** ADR-0169 sans modifier son principe de plan déclaratif unique et sans fallback automatique.

## Contexte

Search V2 sait rechercher les champs `text`, `textarea`, `select` et `number` avec les modes texte `exact`, `prefix`, `substring`, `whole_word` et `phrase`. Deux capacités manquent fréquemment :

1. les champs de type `multi` (sélection multiple, listes de tags, villes, catégories…) ne sont pas indexables ;
2. une faute de frappe simple comme `anosibe` ne retrouve pas `Anosybe` en recherche native.

Ces deux limites peuvent être levées sans transformer Search V2 en moteur analytique ni en agent multi-étapes. Les calculs (`COUNT`, `SUM`, `GROUP BY`) et les plans multi-étapes restent hors périmètre.

## Décision proposée

### 1. Champs `multi`

Ajouter `multi` aux types de champs Search supportés.

#### Sémantique

Un champ `multi` est stocké dans `fiches.data` comme un tableau JSON de chaînes :

```json
{ "tags": ["sport", "running"], "villes": ["Antananarivo", "Nosy Be"] }
```

| Opérateur | Sémantique |
|---|---|
| `eq` | le tableau contient la valeur |
| `in` | le tableau contient au moins une des valeurs |
| `match` | au moins un élément du tableau correspond au terme/mode |
| `exists` | le champ existe et le tableau n’est pas vide |

#### Contraintes de compilation

- accepter uniquement les tableaux de chaînes (`jsonb_typeof(data->field) = 'array'`) ;
- les éléments non-texte sont ignorés ;
- ne pas aplatir les objets imbriqués ;
- conserver le champ dans le catalogue avec un alias `fN` et les mêmes limites de plan qu’aujourd’hui ;
- respecter `fieldUsage` et la sélection `all`/`selected` ;
- traduire chaque condition en `EXISTS (SELECT 1 FROM jsonb_array_elements_text(...))` paramétré.

#### Exemple de condition

```json
{
  "field": "f2",
  "op": "match",
  "mode": "whole_word",
  "terms": ["running", "sport"]
}
```

sur `villes = ["Nosy Be", "Antananarivo"]` ou `tags = ["sport", "running"]` vérifie qu’au moins un élément correspond.

### 2. Recherche floue bornée

Ajouter le mode `fuzzy` aux conditions `match`.

```json
{
  "field": "f1",
  "op": "match",
  "mode": "fuzzy",
  "terms": ["anosibe"]
}
```

#### Moteur proposé pour V2.1

Utiliser l’extension PostgreSQL `fuzzystrmatch` avec `levenshtein_less_equal`, déjà disponible sur PostgreSQL 16, plutôt qu’un scoring trigramme global.

Règles serveur fixes :

- uniquement sur `text`, `textarea`, `multi` ;
- longueur minimale d’un terme : 4 caractères ;
- distance maximale : 1 pour 4–7 caractères, 2 pour 8 caractères et plus ;
- pas de seuil fourni par le plan ni par l’IA ;
- longueur maximale de terme, nombre de termes et nombre de stratégies inchangés ;
- comparaison normalisée en minuscules et sans accents si la normalisation existante le permet ;
- comparaison mot par mot dans les champs texte/multi (découpage sur les caractères non alphanumériques), afin que `anosibe` retrouve `Anosybe` dans un titre comme « Baskets Anosybe » ;
- compilation en SQL paramétré uniquement, jamais de regex ni de fonction libre.

Exemple cible :

```text
recherche "anosibe" → trouve un mot "Anosybe" dans un champ texte (par exemple "Baskets Anosybe")
```

`pg_trgm` reste une option d’optimisation ultérieure (index trigramme), mais n’est pas requis pour V2.1.

### 3. Plan déclaratif inchangé

- Un seul plan initial, au plus une réparation ciblée, pas de boucle.
- Les stratégies restent alternatives et les conditions `all` restent conjointes.
- Aucun `COUNT`, `SUM`, `GROUP BY`, jointure arbitraire ou sous-requête écrite par l’IA.
- Les résultats restent des fiches hydratées passées par la projection existante.
- `version: 1` du plan est conservé : les ajouts sont additifs et le plan n’est pas persisté/caché.

### 4. Prompt et validation

Mettre à jour l’observation du catalogue et le prompt planificateur pour exposer :

- le type effectif `multi` avec ses opérateurs ;
- le mode `fuzzy` uniquement sur les champs texte/multi ;
- les exemples de formulation sans donner d’accès aux contenus bruts non autorisés.

La validation et le compilateur restent la seule autorité :

- un `multi` n’accepte pas les opérateurs numériques ;
- `fuzzy` est refusé sur `number`, `select`, date ou autre ;
- une condition floue invalide est signalée et réparable dans la limite d’une réparation.

### 5. Performance et observabilité

La recherche floue et le parcours de tableaux JSONB augmentent le coût PostgreSQL :

- mesurer le temps et les lignes parcourues avant/après sur un jeu représentatif ;
- conserver les timeouts, le budget de candidats et la transaction `READ ONLY` ;
- ajouter des tests de non-régression sur les limites ;
- ne pas ajouter d’index obligatoire en V2.1 ;
- si les mesures le justifient, prévoir une migration ultérieure pour un index ciblé (`pg_trgm` ou index JSONB par champ), hors périmètre initial.

## Hors périmètre

- agrégations `COUNT` / `SUM` / `GROUP BY` ;
- plans multi-étapes ou agentiques ;
- recherche floue sur les nombres, dates, URLs ou fichiers ;
- recherche imbriquée dans des objets JSON arbitraires ;
- changement du contrat `message.sources` ou du SDK ;
- remplacement de `index` ou de `search` V1.

## Impacts fichiers attendus

- `src/domain/search-v2/search-operators.ts` : type `multi`, mode `fuzzy` ;
- `src/domain/search-v2/search-catalog.ts` : catalogue des champs `multi` ;
- `src/domain/search-v2/search-plan-validator.ts` : validation par type/opérateur ;
- `src/infrastructure/db/search-v2/compile-search-plan.ts` : compilation tableaux et flou ;
- `src/infrastructure/db/search-v2/build-text-pattern.ts` : mode `fuzzy` (ou fonction dédiée) ;
- `src/application/use-cases/fiches/retrieval/search-v2/search-plan-prompt.ts` : catalogue/prompt ;
- migration `0143_search_v2_1_fuzzystrmatch.sql` : `CREATE EXTENSION IF NOT EXISTS fuzzystrmatch` ;
- tests unitaires, compilation SQL, intégration PostgreSQL et sécurité.

## Plan d’implémentation

1. **Cadrer et mesurer** : extraire un jeu de fiches avec `multi` et fautes de frappe ; relever les temps actuels.
2. **Domaine** : ajouter `multi` et `fuzzy`, limites et validateurs.
3. **Compilateur** : support `jsonb_array_elements_text` et `levenshtein_less_equal` paramétré.
4. **Prompt** : exposer les nouvelles capacités sans élargir les champs autorisés.
5. **Migration** : activer `fuzzystrmatch` (ou vérifier sa disponibilité par environnement).
6. **Tests** : `anosibe` → `Anosybe`, tableaux `multi`, refus des combinaisons invalides, isolation tenant, timeout/budget.
7. **Mesure** : comparer latence et faux positifs ; décider si un index est nécessaire.
8. **Déploiement** : feature flag/pilote avant généralisation, conformément à ADR-0169.

## Conséquences

### Positives

- Recherche possible sur tags, catégories et listes multi-valeurs.
- Tolérance aux fautes simples sans regex ni SQL libre.
- Aucun changement du principe déclaratif borné ni du contrat public.
- Compatible avec l’isolation multi-tenant et les politiques `fieldUsage`.

### Négatives / risques

- Coût PostgreSQL supplémentaire sur les tableaux JSONB et le flou.
- Risque de faux positifs si la distance ou la longueur minimale est mal calibrée.
- Nécessite une extension PostgreSQL (`fuzzystrmatch`).
- Ne répond toujours pas aux besoins d’agrégation ou de plan multi-étapes, qui restent des sujets distincts.
