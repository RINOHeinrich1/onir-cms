# ADR 0192 — Extensions des structures de visualisation des vues métier

- **Statut :** Proposé
- **Date :** 2026-12-18
- **Références :** ADR-0187, ADR-0188, ADR-0191.
- **Portée :** enrichissement additif des types de visualisation, transformations de données d’affichage et rendu UI.

## Contexte

ADR-0191 a posé le socle : spécification déclarative `VisualizationSpec`, sélection IA après résultat, validation déterministe, fallback `table`, stockage `visualization`/`visualization_source`.

Le socle rend actuellement `table`, `metric`, `bar`, `line`, `pie`, `donut`. Certains types sont déclarés mais pas encore rendus (`scatter`, `histogram`, `gauge`), et des structures métier importantes manquent : séries multiples, tableau croisé, area, heatmap, treemap, métrique enrichie, funnel, waterfall, etc.

L’enrichissement doit être **strictement additif** : aucune vue existante, aucun plan DSL, aucun SQL et aucune structure de données métier ne doit changer.

## Décision

### 1. Principe de non-régression

La visualisation reste une couche de présentation :

```text
résultat tabulaire canonique
  → preparation visuelle déterministe (pivot, bins, séries…)
  → rendu UI
```

Interdictions :

- ne jamais modifier le plan DSL ou le SQL pour produire un graphique ;
- ne jamais requêter la base depuis le rendu d’un graphique ;
- ne jamais casser une vue existante : fallback systématique `table` ;
- ne jamais supprimer les onglets `Tableau` ni les détails techniques ;
- toute nouvelle spec reste optionnelle et versionnée.

### 2. Spécification additive

La spec passe à une version additive (`version: 2`) avec rétrocompatibilité v1 :

```json
{
  "version": 2,
  "kind": "bar",
  "title": "Produits par catégorie",
  "x": "categorie",
  "y": "nbProduits",
  "series": "entrepot",
  "stack": "stacked",
  "orientation": "horizontal",
  "sort": "desc",
  "unit": "Ar"
}
```

Champs additionnels :

```text
series          colonne de série pour multi-séries
stack           null | "stacked" | "grouped"
orientation     "vertical" | "horizontal" (bar)
binCount        nombre de classes (histogram)
target          valeur/cible (gauge, bullet, metric)
comparison      options de comparaison (metric enrichie)
pivot           { rows: string[], columns: string[], value: string, aggregate: "sum" | ... }
sparkline       colonne de tendance éventuelle
sort            asc | desc
unit / format
```

Les vues v1 sans ces champs restent valides.

### 3. Catalogue cible

#### Lot 1 — Finaliser le socle

| Type | Règle de compatibilité |
|---|---|
| `histogram` | 1 colonne numérique, ≥ 2 lignes |
| `scatter` | 2 colonnes numériques, ≥ 2 lignes |
| `gauge` / `semi-circle` | 1 ligne, 1 valeur numérique bornée, cible optionnelle |
| `bar` horizontal | 1 catégorie + 1 mesure, libellés longs |
| `bar` groupée / empilée | catégorie + série + mesure |
| `line` multi-séries | date/datetime + série + mesure |

#### Lot 2 — Structures métier prioritaires

| Type | Règle |
|---|---|
| `pivot` | ≥ 1 dimension ligne, ≥ 1 dimension colonne, 1 mesure |
| `area` / `stacked_area` | date/datetime + série éventuelle + mesure |
| `heatmap` | 2 dimensions + 1 mesure |
| `treemap` | 1 ou 2 dimensions hiérarchiques + 1 mesure positive |
| `metric` enrichie | 1 ligne numérique + variation / cible / sparkline |
| `bullet` / `progress` | valeur + cible, échelle bornée |

#### Lot 3 — Structures spécialisées

`funnel`, `waterfall`, `box_plot`, `timeline` / `gantt`, `map`, `radar`, `sankey`.

Ces types ne sont ajoutés que si les formats de données requis sont normalisés et testés. Ils ne font pas partie du premier déploiement.

### 4. Préparation des données de visualisation

Créer un module déterministe :

```text
prepareVisualizationData(spec, columns, rows) → VisualData
```

Responsabilités :

- vérifier les colonnes et types ;
- produire les séries ;
- agréger/pivoter si nécessaire ;
- calculer les bins d’histogramme ;
- calculer les pourcentages d’un camembert/gauge ;
- calculer les variations d’une métrique ;
- garantir des tableaux finis, déterministes et bornés.

Aucune IA n’intervient dans cette préparation.

### 5. Sélection IA

La sélection IA reste inchangée dans son principe :

- après résultat + confirmation + explication ;
- l’IA reçoit les colonnes, types, `rowCount`, échantillon borné et la liste des types disponibles ;
- elle propose une spec v2 ;
- validation déterministe + fallback `table` ;
- l’utilisateur peut changer le type et le mapping dans l’UI ;
- la spec est stockée et réutilisée sans IA à la réexécution.

### 6. UI/UX

- `BusinessViewVisualization` devient un registry de renderers :
  - `registry[kind]` → composant de rendu ;
  - fallback table si renderer absent ou spec invalide ;
- sélecteur organisé en groupes :
  - Base : Tableau, Métrique, Barres, Ligne, Camembert/Donut ;
  - Distribution : Histogramme, Box plot ;
  - Relation : Nuage de points ;
  - Temps : Area, Multi-séries ;
  - Tableau croisé : Pivot, Heatmap ;
  - Objectif : Gauge, Bullet ;
  - Avancé : Funnel, Waterfall, Treemap, etc. ;
- conserver systématiquement `Tableau` accessible ;
- conserver `Détails techniques` ;
- responsive mobile ;
- accessibilité : titres, labels, unités, tableaux alternatifs, pas de couleur seule.

### 7. Stockage et API

Le champ `visualization jsonb` existant suffit ; aucune migration métier lourde n’est nécessaire.

Optionnellement ajouter :

```text
visualization.updated_at
```

ou conserver `visualization_source` (`ai` | `user` | `table`).

À la lecture :

- spec absente → `table` ;
- spec v1 → rendu v1 ;
- spec v2 → rendu v2 ;
- colonnes modifiées → revalidation → fallback table si incompatible.

## Conséquences

### Positifs

- enrichissement progressif sans régression ;
- plusieurs structures utiles pour les vues métier ;
- pivot et heatmap très génériques ;
- métrique enrichie utile dans tous les domaines ;
- séparation stricte calcul/présentation ;
- IA contrôlée et fallback sûr.

### Risques et garde-fous

- complexité des transformations de données → module déterministe testé ;
- graphiques surchargés → seuils de cardinalité et fallback ;
- librairie UI → isolate derrière un registry ;
- formats de données non standards pour funnel/waterfall → lots séparés ;
- régression visuelle → tests golden et snapshot des specs v1.

## Plan d’intégration

1. **Contrats v2** : étendre `VisualizationSpec`, schéma JSON, validateur, compatibilité v1.
2. **Préparation de données** : `visualization-data.ts` + tests unitaires (séries, bins, pivot, pourcentages, variation).
3. **Lot 1 rendu** : histogram, scatter, gauge/semi-circle, bar horizontal, bar groupée/empilée, line multi-séries.
4. **Lot 2 rendu** : pivot, area, heatmap, treemap, métrique enrichie, bullet.
5. **Prompt IA** : types disponibles, exemples, règles, fallback.
6. **UI** : registry, sélecteur groupé, onglet tableau, fallback, accessibilité.
7. **Tests de non-régression** : vues v1 existantes, specs invalides, colonnes manquantes, réexécution sans IA.
8. **Déploiement** : préprod puis production, feature flag par renderer si nécessaire.

## Critères d’acceptation

- les vues existantes continuent de fonctionner sans modification ;
- `table`, `metric`, `bar`, `line`, `pie`, `donut` restent identiques ;
- les nouveaux types ont une validation et un fallback ;
- le pivot et la métrique enrichie fonctionnent sur des résultats tabulaires ;
- aucune requête SQL supplémentaire n’est générée pour l’affichage ;
- les specs invalides retombent sur `table` ;
- l’utilisateur peut toujours revenir au tableau ;
- la sélection IA reste optionnelle et remplaçable par l’utilisateur.
