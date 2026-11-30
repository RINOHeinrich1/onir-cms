# 0128. Perception visuelle générique et découplage du template

- **Statut** : Proposé
- **Date** : 2026-11-30
- **Référence** : ADR-0108, ADR-0119, ADR-0122.
- **Complète** : ADR-0122.
- **Remplace** : aucune.

## Contexte

L’observation actuelle :

- lit surtout le texte du `header` et du `main` ;
- recherche explicitement `onirtech-template-puzzle` ;
- suppose la présence d’un Shadow DOM Puzzle.

## Décision

### 1. Contrat d’observation générique

Créer un adapter de rendu :

```ts
type TemplateRenderAdapter = {
  waitReady(): Promise<void>;
  snapshot(): Promise<RenderSnapshot>;
};
```

`RenderSnapshot` contient :

- styles calculés ;
- couleurs effectives ;
- contrastes ;
- bounding boxes ;
- visibilité ;
- espacements ;
- débordements ;
- provenance des styles.

### 2. Le core ne connaît aucun template

Interdiction dans le core de :

```text
onirtech-template-puzzle
header
main
```

Le sélecteur et l’accès Shadow DOM appartiennent à l’adapter du template.

### 3. Preuves visuelles

Les preuves `render` doivent être produites par l’adapter générique, pas par une lecture textuelle.

## Conséquences

- Le moteur peut observer d’autres templates.
- Les preuves visuelles deviennent exploitables.
- Le POC garde un adapter Puzzle en périphérie.

## Tests attendus

- adapter générique pour deux structures différentes ;
- aucun nom de composant template dans le core ;
- preuve `render` avec styles calculés ;
- visibilité et contraste détectés.

## Amendements — traçabilité rendu → paramètre

### Correspondance obligatoire

Le `RenderSnapshot` doit exposer, pour chaque propriété observée :

```text
valeur calculée
→ variable CSS éventuelle
→ binding Editor V2
→ paramètre responsable
→ objet source
```

Exemple :

```text
background-color: #F7F3EC
→ var(--background)
→ global_theme.background
```

Sans cette provenance, l’agent ne peut pas savoir quoi modifier.

### Observation générique

Le core ne doit dépendre ni de `onirtech-template-puzzle`, ni de `header`, ni de `main`.

L’adapter de template fournit :

- le host ;
- l’accès au Shadow DOM ;
- les bindings ;
- les propriétés calculées ;
- les preuves visuelles.

### Contraste et visibilité

Le contraste réel doit tenir compte :

- des fonds hérités ;
- de la transparence ;
- des images ;
- de la superposition ;
- du viewport.

Une preuve `render` doit être liée à la propriété et au paramètre observés.

