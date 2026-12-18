# ADR 0191 — Visualisation déclarative des vues métier

- **Statut :** Proposé
- **Date :** 2026-12-18
- **Références :** ADR-0187, ADR-0188, ADR-0190.
- **Portée :** sélection, validation, stockage et rendu des structures de visualisation des vues métier (table, métrique, graphiques).

## Contexte

Une vue métier produit un résultat tabulaire JSON canonique :

```json
{
  "columns": [{ "key": "categorie", "type": "string" }],
  "rows": [["Mode", 1250000]]
}
```

Aujourd’hui ce résultat est toujours affiché sous forme de tableau. Or la question métier appelle parfois une structure plus adaptée : métrique unique, évolution temporelle, répartition, comparaison, distribution, nuage de points.

L’IA peut aider à choisir la structure adéquate, mais elle ne doit pas générer librement du HTML, du SVG, du JavaScript ou une configuration de librairie de graphiques.

Il faut séparer :

```text
calcul métier (plan DSL → SQL → résultat JSON)
vs
présentation du résultat (spécification de visualisation)
```

## Décision

### 1. Spécification de visualisation déclarative

La visualisation est une **spec JSON fermée et versionnée**, stockée avec la vue métier :

```json
{
  "version": 1,
  "kind": "bar",
  "title": "Produits par catégorie",
  "x": { "field": "categorie" },
  "y": { "field": "total" },
  "series": null,
  "sort": "desc",
  "unit": "Ar",
  "format": "number"
}
```

La spec référence uniquement les **clés de colonnes** du résultat. Elle ne contient :

- aucune donnée ;
- aucun SQL ;
- aucun HTML/SVG/JS ;
- aucune expression d’exécution ;
- aucun accès base ou réseau.

### 2. Types supportés en v1

| Type | Usage | Contraintes |
|---|---|---|
| `table` | affichage tabulaire, fallback universel | toujours valide |
| `metric` | chiffre clé unique | 1 ligne, 1 colonne numérique |
| `bar` | catégories + mesure | x catégoriel, y numérique |
| `line` | évolution temporelle | x date/datetime, y numérique, ≥ 2 points |
| `pie` / `donut` | répartition | 1 catégorie + 1 numérique, valeurs ≥ 0, ≤ 8 catégories |
| `scatter` | corrélation | 2 colonnes numériques, ≥ 2 lignes |
| `histogram` | distribution | 1 colonne numérique |
| `gauge` / `semi-circle` | taux / progression | 1 valeur numérique bornée 0–100 ou 0–1 |

Extensions ultérieures possibles : `area`, `stacked_bar`, `heatmap`, `radar`.

### 3. Sélection IA après le résultat

La sélection intervient **après** le test réussi et la confirmation IA :

```text
plan DSL
  → validation/réparation
  → compilation SQL
  → test automatique
  → confirmation IA
  → explication
  → sélection IA de la visualisation
  → validation serveur de la spec
  → sauvegarde de la vue
```

L’IA reçoit :

- la question utilisateur ;
- les colonnes de sortie (`key`, `type`, `label`) ;
- `rowCount`, `emptyResult`, `truncated` ;
- un échantillon borné de lignes ;
- les types de visualisation autorisés et leurs règles de compatibilité.

L’IA ne reçoit pas toute la table et ne produit pas de config de librairie. Elle ne choisit que des types et des clés de colonnes autorisées.

### 4. Validation déterministe et fallback

Le serveur valide la spec contre le résultat réel :

- type de visualisation supporté ;
- colonnes existantes ;
- types de colonnes compatibles ;
- cardinalité et volume ;
- contraintes de valeur (camembert non négatif, gauge bornée, etc.).

Règles de repli :

```text
spec IA invalide
ou inadaptée au résultat réel
→ repli automatique vers table
```

Le rendu ne doit jamais produire un graphique trompeur silencieusement. La raison du fallback est tracée.

### 5. Persistance

Ajouter à `business_views` :

```text
visualization jsonb
visualization_source text  -- ai | user | table
```

Règles :

- la spec est sauvegardée avec la vue ;
- les vues existantes sans visualisation affichent `table` ;
- l’utilisateur peut modifier le type et le mapping depuis l’UI ;
- une modification manuelle passe `visualization_source = user` ;
- la réexécution réutilise la spec sauvegardée sans rappeler l’IA ;
- si les colonnes de sortie changent après recompilation, la spec est revalidée puis éventuellement repliée sur table.

### 6. UI/UX

Sur la page dédiée d’une vue métier :

```text
Résultat                         [ Graphique | Tableau ]
```

- afficher la visualisation proposée par défaut ;
- toujours proposer l’onglet `Tableau` ;
- proposer un sélecteur de type de visualisation ;
- bouton ou action « Revenir à la proposition IA » après modification manuelle ;
- afficher unités, formats, dates localisées et valeurs nulles ;
- signaler résultat vide, tronqué ou en erreur ;
- responsive mobile ;
- accessibilité : titre, description, labels, ne pas coder l’information uniquement par la couleur ;
- pas de camembert au-delà de 8 catégories ;
- pas de graphique sans données tabulaires accessibles.

### 7. Ce que l’IA ne fait jamais

- produire du HTML, SVG, JS ou CSS ;
- produire une configuration libre d’une librairie de charts ;
- inventer une colonne ;
- modifier le plan DSL ou le SQL lors du choix de visualisation ;
- contourner le fallback table ;
- écrire directement en base.

## Conséquences

### Positifs

- résultat exploitable visuellement sans polluer le calcul ;
- spécification simple, explicable et réutilisable ;
- fallback sûr vers table ;
- choix IA contrôlé par des règles déterministes ;
- indépendance vis-à-vis de la librairie de rendu UI ;
- aucune régression des vues métier existantes.

### Risques et garde-fous

- graphique inadapté → règles de compatibilité + fallback table ;
- changement de schéma de résultat → revalidation de la spec ;
- surcharge visuelle → limiter les types v1 et les seuils de cardinalité ;
- données sensibles → la spec ne contient que des clés de colonnes, pas de valeurs ;
- dépendance à la librairie UI → isoler le rendu derrière des composants internes.

## Alternatives rejetées

- laisser l’IA générer du code de graphique ;
- stocker uniquement un type sans mapping de colonnes ;
- imposer un graphique unique par vue sans choix utilisateur ;
- supprimer l’accès au tableau ;
- générer un graphique lors de chaque exécution via IA ;
- modifier le SQL pour préparer un graphique spécifique.

## Plan d’implémentation

1. **Contrats** : types `VisualizationSpec`, JSON Schema v1, validateur de compatibilité par type.
2. **Prompt IA** : choix du type et du mapping après résultat, avec fallback table.
3. **Persistance** : migration `visualization` + `visualization_source` dans `business_views` et repository.
4. **Workflow** : intégration après confirmation/explication dans `generateBusinessView`, SSE `visualization.completed`.
5. **Rendu UI** : composants chart/table, onglets Graphique/Tableau, sélecteur, fallback, accessibilité.
6. **Tests** : règles de compatibilité, fallback, persistance, réexécution, changement de colonnes, non-régression vues métier.

## Critères d’acceptation

- une vue multi-catégories avec mesure numérique peut afficher un graphique en barres ;
- une évolution temporelle avec date + numérique peut afficher une ligne ;
- un résultat à une ligne numérique peut afficher une métrique ;
- un résultat inadapté retombe automatiquement sur un tableau ;
- la spec de visualisation est sauvegardée et réutilisée sans IA ;
- l’utilisateur peut revenir au tableau ;
- aucune donnée sensible n’est stockée dans la spec ;
- les anciennes vues sans visualisation restent affichables en tableau.
