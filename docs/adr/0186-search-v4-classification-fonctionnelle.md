# ADR 0186 — Search V4 : champ classe dynamique, sélection IA et recherche hybride

- **Statut :** Proposé
- **Date :** 2026-12-17
- **Références :** ADR-0169, ADR-0182, ADR-0183, ADR-0184, ADR-0185.
- **Portée :** classification dynamique des fiches, migration/backfill, stratégie `search_v4`, workflow de recherche, visibilité et correction des classifications dans l’UI des fiches.

## Contexte

Search V3 sépare :

1. une extraction d’intention IA (filtres + mots-clés) ;
2. une exécution déterministe PostgreSQL.

Search V4 ajoute une **classification dynamique et contextualisée** des fiches, sans stocker d’effets/utilités par fiche.

Principe :

- une fiche possède **une seule classe** courte et unique (`smartphone`, `tâche`, etc.) ;
- la classe répond à la question « c’est quoi, dans ce contexte ? » ;
- la classification reste générique : elle peut désigner une nature d’objet, un type de tâche, un domaine, etc. ;
- le modèle IA connaît déjà les connaissances générales (« un smartphone peut prendre des photos ») ; il n’est pas nécessaire de les stocker fiche par fiche ;
- lors d’une recherche, l’IA sélectionne les classes dont les objets rendent le même service ou possèdent les mêmes effets que le besoin exprimé ;
- les classes sélectionnées constituent le **filtre principal** de récupération ;
- les filtres complémentaires sont ceux de Search V3 ;
- les mots-clés sont un **post-traitement de précision non obligatoire** ;
- l’IA choisit également les **colonnes à projeter** dans le contexte final ;
- la solution est générique : elle n’est pas liée à un cas boutique/e-commerce.

## Décision

### 1. Un champ `classe` dédié, mono-valué et dynamique

Chaque modèle de fiches possède un champ dédié `classe`, de type `classification`.

- le champ est **statique dans le schéma** du modèle de fiches ;
- sa valeur est **mono-valuée** : une fiche possède une seule classe ;
- ses valeurs possibles sont **dynamiques** : elles proviennent d’un catalogue de classes géré par l’application ;
- il ne faut pas réutiliser une colonne métier existante (`categorie`, `tags`, etc.) comme champ de classification ;
- le champ `classe` est réservé à Search V4 et visible dans l’UI des fiches lorsque `search_v4` est actif.

Exemples de valeurs :

```text
smartphone
appareil photo
tâche
contrat
consultation
lampe de bureau
```

Le catalogue dynamique est :

```text
classification_classes
  id
  organization_id
  canonical_key        -- libellé normalisé, unique par organisation
  label                -- libellé court et unique : « smartphone », « tâche »…
  aliases              -- alias normalisés pour déduplication
  description          -- phrase courte définissant la classe
  status               -- active | merged | deprecated
  merged_into_id
  version
  created_at / updated_at
```

Le champ `classe` de la fiche stocke l’identifiant canonique de la classe (`class_id`) et l’UI affiche son `label`. Stocker l’identifiant évite qu’un renommage de libellé casse les fiches et les filtres.

Index :

```text
fiche (organization_id, class_id)
classification_classes (organization_id, canonical_key)
```

Il n’y a pas de table de liaison multi-classes, pas d’axes de classification et pas de groupes calculés : **la classe de la fiche est directement portée par son champ `classe`**.

Un journal d’audit léger `fiche_classification_audit` conserve pour chaque révision la provenance (`ai` / `user` / `rule`), la confiance éventuelle, l’ancienne et la nouvelle classe. Il sert à l’UI et à la traçabilité, pas à la recherche.

### 2. Construction incrémentale à l’ajout / modification d’une fiche

Le déclenchement peut être asynchrone, mais il est toujours visible dans l’UI lorsque le modèle est en `search_v4`.

```text
écriture fiche
  → événement / outbox
  → job de classification
  → proposition IA à partir du catalogue complet des classes
  → réutilisation d'une classe existante ou création d'une nouvelle classe
  → écriture du champ classe sur la fiche
  → mise à jour de l'index classe → fiches
```

Pipeline :

1. charger la fiche et les champs autorisés à l’analyse (`fieldUsage` non `excluded`) ;
2. charger **toutes les classes actives** de l’organisation (sans top-K ni limite) ;
3. demander à l’IA de choisir **exactement une classe** décrivant le mieux la fiche :
   - parmi les classes existantes ;
   - ou en proposant une nouvelle classe courte si aucune classe existante ne convient ;
4. valider la sortie :
   - une seule classe ;
   - classe existante ou proposition correctement formée ;
   - libellé court, non vide, unique après normalisation ;
5. normaliser le libellé en `canonical_key` et vérifier les alias ;
6. si le libellé correspond à une classe existante → réutiliser cette classe ;
7. sinon créer la classe avec `status = active` et consigner la provenance `ai` dans le journal d’audit ;
8. écrire `class_id` dans le champ `classe` de la fiche avec `fiche_revision` ;
9. mettre à jour l’index `classe → fiches`.

Règles :

- coût par ajout : `O(1 fiche × catalogue de classes)`, jamais `O(N fiches)` ;
- aucune comparaison fiche ↔ fiche ;
- une fiche a toujours une seule classe après classification réussie ;
- une valeur de classe saisie manuellement est conservée et n’est jamais écrasée par l’IA ; la provenance (`ai` / `user` / `rule`) et la confiance éventuelle sont conservées dans le journal d’audit de classification ;
- idempotence par `(fiche_id, fiche_revision)` ;
- une nouvelle classe est immédiatement active et utilisable, mais visible et modifiable dans l’UI ;
- l’IA ne crée pas une nouvelle classe quand une classe existante ou un alias couvre le même sens.

### 3. Migration / backfill

La migration utilise le même pipeline via un job batch :

```text
backfill_classifications
```

Propriétés :

- `dry-run` avant écriture ;
- traitement par lots de 100 à 500 fiches ;
- checkpoint et reprise après arrêt ;
- idempotence par révision de fiche ;
- débit IA limité ;
- rapport : fiches traitées, classes créées, fiches classées, fiches non classées ;
- aucune modification des fiches métier ;
- aucune modification de Search V3 ;
- possibilité d’arrêter le backfill et de switchser vers `search_v3`.

Les champs catégorie/tags existants peuvent servir de point de départ, mais ne sont pas convertis automatiquement en classes sans contrôle de sens.

### 4. Stratégie `search_v4`

`search_v4` est une stratégie séparée, configurée au niveau du modèle de fiches. Elle est indépendante de `search_v2` et `search_v3`.

#### 4.1 Configuration

```json
{
  "mode": "search_v4",
  "maxCandidates": 40,
  "maxResults": 5,
  "plannerMaxTokens": 6000,
  "plannerTimeoutMs": 20000
}
```

Il n’existe **aucun paramètre de limitation du nombre de classes** : pas de `maxClasses`, pas de top-K, pas de présélection limitée.

#### 4.2 Observation

Avant l’appel IA, le moteur charge :

1. le périmètre autorisé : organisation, application, modèles, fiches ;
2. **toutes les classes actives** du périmètre, au format compact :

```json
{
  "id": "cls_smartphone",
  "label": "smartphone",
  "aliases": ["téléphone", "mobile", "phone"],
  "description": "Téléphone intelligent avec appareil photo intégré"
}
```

3. **tous les champs filtrables** avec le contrat V3 : alias, libellé, type, opérateurs, options ;
4. **tous les champs projetables** autorisés par `fieldUsage` ;
5. `maxCandidates`, `maxResults`, budgets IA.

Le catalogue complet des classes est fourni à l’IA. Il n’est jamais tronqué silencieusement ni limité à un top-K. Si la fenêtre physique du modèle ne suffit plus, la requête échoue avec une erreur explicite de configuration ; elle ne réduit pas la liste.

#### 4.3 Plan IA

L’IA reçoit :

- la demande utilisateur ;
- toutes les classes actives ;
- le catalogue des champs filtrables ;
- le catalogue des champs projetables.

Elle produit exactement :

```json
{
  "classes": ["cls_smartphone", "cls_appareil_photo"],
  "filters": [
    { "field": "f6", "op": "gt", "value": 0 }
  ],
  "keywords": [
    {
      "text": "OPPO",
      "fields": ["f1", "f2"],
      "synonyms": []
    }
  ],
  "projection": ["f1", "f3", "f6"]
}
```

Signification :

| Champ | Rôle |
|---|---|
| `classes` | IDs de classes existantes ; filtre principal |
| `filters` | Contraintes complémentaires, sémantique Search V3 |
| `keywords` | Post-traitement de précision, optionnel |
| `projection` | Colonnes à retourner pour le contexte final |

Consigne IA obligatoire :

> Sélectionne les classes dont les objets proposent la même utilité ou possèdent les mêmes effets que le besoin de l’utilisateur, même si le libellé de la classe diffère de la formulation de la demande.

Règles du plan :

- `classes` ne contient que des IDs du catalogue fourni ;
- `classes` peut être vide si la demande ne vise aucune classe ;
- une recherche peut sélectionner plusieurs classes (ex. `smartphone` + `appareil photo`), même si chaque fiche ne possède qu’une seule classe ;
- au moins un des trois ensembles `classes`, `filters`, `keywords` doit être non vide ;
- `filters` est optionnel ;
- `keywords` est optionnel et peut être vide ;
- `projection` est obligatoire et non vide ;
- tous les IDs et alias doivent appartenir au contexte fourni ;
- l’IA ne produit ni SQL, ni ID de fiche, ni classe inventée.

### 5. Validation et boucle de réparation

Le plan est validé avant exécution. Chaque erreur est détaillée avec :

```text
code
section : classes | filters | keywords | projection | plan
index / conditionIndex
message
expected
received
```

Erreurs traitées :

- classe inexistante ou hallucinée ;
- classe dupliquée ;
- filtre invalide : clé inconnue (`operator` au lieu de `op`, `alias` au lieu de `field`), opérateur non supporté, valeur de mauvais type ;
- colonne de filtre inexistante ou non autorisée ;
- champ de mot-clé inexistant ou de type `number` ;
- colonne de projection inexistante, non autorisée ou non projetable ;
- plan vide ou clés inconnues.

Boucle de réparation :

1. l’IA reçoit son plan précédent et la liste détaillée des erreurs ;
2. les composants valides du plan sont verrouillés ;
3. une seule tentative de réparation est autorisée ;
4. si le plan corrigé reste invalide → échec explicite avec trace, aucune exécution partielle.

### 6. Exécution heuristique

#### 6.1 Filtre principal : classes

Si `classes` est non vide :

```text
base = fiches autorisées
       ∩ (union des fiches appartenant à au moins une classe sélectionnée)
       ∩ filtres complémentaires (AND)
```

- les classes sélectionnées sont combinées en **OR** : une fiche doit appartenir à au moins une des classes choisies ;
- les filtres complémentaires sont combinés en **AND** entre eux et avec le filtre de classes ;
- les filtres utilisent exactement le validateur et le compilateur SQL paramétré de Search V2/V3.

Si `classes` est vide :

- si `filters` ou `keywords` est non vide, Search V4 délègue l’exécution au chemin Search V3 avec ces filtres/mots-clés ;
- si tout est vide, le plan est invalide et passe par la réparation.

Si `classes` est non vide et que la base classes + filtres est vide :

- le résultat est vide ;
- aucun élargissement silencieux de classes n’est effectué ;
- la trace indique `category_base_empty`.

#### 6.2 Mots-clés : précision non bloquante

Les mots-clés sont appliqués **après** la base classes + filtres :

```text
base = classes + filtres

si keywords est vide :
    candidats = base

si keywords est non vide :
    matched = fiches de base satisfaisant au moins un mot-clé (OR)
    si matched est non vide :
        candidats = matched        -- précision
    sinon :
        candidats = base           -- fallback : mots-clés ignorés
```

Propriétés :

- les mots-clés ne sont jamais un filtre obligatoire ;
- si `OPPO` ne trouve rien dans les smartphones disponibles, la recherche conserve tous les smartphones de la base ;
- les mots-clés utilisent les mêmes méthodes texte et bornes que Search V3 ;
- la trace distingue `keyword_applied` et `keyword_empty_fallback`.

#### 6.3 Classement et bornes

Après sélection des candidats :

- si les mots-clés ont produit `matched`, les fiches sont ordonnées par score de mot-clé décroissant puis par identifiant stable ;
- sinon l’ordre est stable et déterministe (identifiant ou ordre de création documenté) ;
- application de `maxCandidates` puis `maxResults` ;
- aucun LLM n’intervient dans le filtrage ou le classement.

### 7. Projection et contexte final

L’IA choisit `projection` parmi les champs projetables autorisés.

Validation :

- chaque alias de projection doit exister ;
- chaque champ doit être autorisé par `fieldUsage` pour la restitution finale ;
- `projection` doit être non vide ;
- un champ `excluded` ou non restituable est refusé et déclenche la réparation.

Hydratation :

```text
fiches candidates
  → récupération uniquement des colonnes de projection
  → contexte final = question + fiches projetées
```

Le LLM final reçoit :

- la demande utilisateur ;
- les fiches candidates avec **uniquement** les colonnes de `projection` ;
- éventuellement les métadonnées du plan nécessaires à l’explication (classes sélectionnées, filtres appliqués).

Il ne reçoit aucune autre colonne de la fiche.

### 8. Visibilité et transparence dans l’UI des fiches

Lorsqu’un modèle est configuré en `search_v4`, la classification n’est pas uniquement en arrière-plan.

#### 8.1 Liste des fiches

Chaque fiche affiche :

- son badge de classe (`smartphone`, `tâche`, etc.) ;
- l’état de classification : `en attente`, `en cours`, `à jour`, `erreur` ;
- un filtre par classe.

#### 8.2 Détail d’une fiche

Panneau « Classe » obligatoire :

- classe actuelle avec `class_id`, libellé, description ;
- provenance (`ai`, `user`, `rule`) et confiance éventuelle issues du journal d’audit ;
- actions : changer de classe, choisir une classe existante, proposer/créer une nouvelle classe, reclasser ;
- bouton « Reclasser cette fiche » ;
- affichage des erreurs de job et bouton de relance.

Un changement manuel est consigné avec la provenance `user` dans le journal d’audit et prioritaire sur la classification IA.

#### 8.3 Création / modification

- la classification peut être lancée automatiquement à l’enregistrement ;
- l’état du job est immédiatement visible dans l’UI ;
- une action manuelle « Classer / reclasser » est disponible ;
- aucune opération de classification n’est déclenchée uniquement dans un worker invisible sans état visible ni action de reprise.

### 9. Indépendance et switch

- `search_v4` est sélectionné uniquement par le champ `mode` du modèle ;
- Search V2 et Search V3 ne lisent jamais les tables de classification ;
- la classification ne modifie jamais les fiches métier ;
- le switch `search_v3 ↔ search_v4` est immédiat ;
- passer de `search_v4` à `search_v3` n’efface ni les classes ni les liens ;
- les jobs de classification sont bornés et ne bloquent jamais une recherche V3 ;
- les tables de classification sont additives et supprimables sans impact sur V2/V3.

### 10. Cas d’usage de référence

Exemple non limitatif :

```text
Fiches :
  Apple iPhone 17, iPhone 17 Pro, iPhone 16…
  Samsung Galaxy S25, Galaxy S25 Ultra…
  Xiaomi Redmi Note 14, Poco X7 Pro…

Classification :
  toutes ces fiches → classe « smartphone »

Question :
  « propose-moi un appareil pour prendre des photos »

Plan IA :
  classes    : ["smartphone", "appareil photo"]
  filters    : [{ "field": "f6", "op": "gt", "value": 0 }]
  keywords   : []
  projection : ["f1", "f3", "f6"]

Exécution :
  smartphones + appareils photo avec stock > 0
  → contexte projeté : nom, prix, stock
  → réponse finale
```

Autres exemples génériques :

- domaine médical : classes `consultation`, `imagerie`, `laboratoire` ;
- immobilier : `appartement`, `maison`, `terrain` ;
- services : `audit`, `formation`, `maintenance` ;

## Conséquences

### Positifs

- classification dynamique simple et contextualisée ;
- aucune ontologie d’effets/utilités à maintenir ;
- le modèle IA utilise sa connaissance générale au moment de la recherche ;
- filtre principal lisible et explicable : classes sélectionnées ;
- filtres et mots-clés réutilisent la plomberie Search V3 ;
- projection minimale du contexte final ;
- pas de comparaison fiche ↔ fiche à l’ingestion ;
- classes visibles et corrigeables dans l’UI ;
- stratégie `search_v4` isolée et réversible.

### Risques et garde-fous

- **fragmentation des classes** : canonicalisation, alias, fusion, interface de correction ;
- **hallucination d’ID de classe** : validation stricte + réparation détaillée ;
- **mots-clés qui bloquent** : interdiction par conception, fallback sur la base classes + filtres ;
- **contexte trop grand** : aucune troncature silencieuse ; erreur de configuration si la fenêtre physique est dépassée ;
- **confusion classification/produit** : la classe est générique et n’est pas limitée au e-commerce ;
- **impact Search V3** : aucun ; V3 reste séparé et inchangé.

## Plan d’implémentation

1. **Schéma & domaine** : `classification_classes`, champ `classe` sur les fiches, index.
2. **Classification incrémentale** : événement/outbox, job worker, prompt de classification avec catalogue complet, normalisation, création/réutilisation, écriture, idempotence.
3. **Backfill** : dry-run, lots, checkpoints, reprise, rapport.
4. **UI fiches** : badges liste, panneau Classification détail/création, actions manuelles, états de jobs.
5. **Search V4** : observation + catalogue complet, plan IA, validation/réparation détaillée, exécution classes/filtres, précision mots-clés non bloquante, projection minimale, contexte final.
6. **Tests & déploiement** : tests unitaires, intégration PostgreSQL, non-régression V3, modèle pilote, préprod, activation progressive, rollback `search_v3`.

## Critères d’acceptation

- l’ajout d’une fiche propose et enregistre exactement une classe ;
- les classes sont visibles et modifiables dans l’UI quand `search_v4` est actif ;
- toutes les classes actives sont fournies à l’IA, sans top-K ni limite fonctionnelle ;
- la sélection de classes sert de filtre principal ;
- les filtres utilisent exactement la sémantique Search V3 ;
- les mots-clés sont optionnels et ne bloquent jamais les résultats de classe ;
- les colonnes retournées au LLM final sont uniquement celles de `projection` ;
- les erreurs de classe, filtre, mot-clé ou projection sont transmises dans la boucle de réparation ;
- le switch `search_v3 ↔ search_v4` est immédiat et sans impact sur les autres stratégies ;
- aucun stockage d’effets/utilités par fiche n’est nécessaire.
