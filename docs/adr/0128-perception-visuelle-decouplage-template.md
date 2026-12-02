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


## Dette technique constatée — 2026-12-01

Le code actuel n’applique pas encore cette décision.

### Couplage observé

Dans `AgentPocPanel`, la préparation de l’aperçu et la lecture du rendu utilisent encore directement :

```ts
doc.querySelector('[data-onirtech-ready="1"]');
doc.querySelector('onirtech-template-puzzle');
doc.querySelector('onirtech-template-puzzle')?.shadowRoot;
root.querySelector('header');
root.querySelector('main');
```

Cela signifie que le moteur agentique connaît encore :

- le nom du custom element Puzzle ;
- le marqueur de readiness Puzzle ;
- l’existence d’un Shadow DOM Puzzle ;
- les sélecteurs internes `header` et `main`.

C’est un couplage direct au template, contraire à la décision de cet ADR.

### Conséquence constatée

Avec l’ancien template `1.7.0`, l’exécution agentique peut bloquer sur :

```text
L’aperçu n’est pas prêt
```

parce que le template ne fournit pas le marqueur attendu par le code générique.

Le problème n’est pas seulement l’ancienneté du template.  
Le problème est que le moteur suppose un contrat implicite propre à Puzzle.

## Proposition de correction

### 1. Contrat générique de prévisualisation

Introduire un contrat :

```ts
type TemplatePreviewAdapter = {
  waitReady(): Promise<void>;
  getRoot(): ParentNode | null;
  readRender(): AgentRenderObservation;
  inspect?(target: TemplateTarget): Promise<RenderSnapshot>;
};
```

Le core ne doit manipuler que ce contrat.

### 2. Contrat exposé par le template

Le template fournit son adapter via un mécanisme générique, par exemple :

```ts
window.__ONIR_TEMPLATE__ = {
  waitReady,
  getRoot,
  readRender,
};
```

ou un message :

```ts
window.parent.postMessage({ type: "onir:template-ready" }, "*");
```

Le nom du custom element, le Shadow DOM et les sélecteurs internes restent
dans l’adapter du template.

### 3. Fallback pour les anciens templates

Si aucun adapter n’est exposé :

```text
attendre le chargement de l’iframe
→ utiliser document comme racine
→ lire le texte disponible
→ ne pas supposer de Shadow DOM
```

Si même cette lecture minimale est impossible :

```text
édition agentique non supportée pour ce template
```

avec un message explicite, au lieu de `L’aperçu n’est pas prêt`.

### 4. Déplacement du code Puzzle

Le code suivant doit sortir du core :

```text
onirtech-template-puzzle
data-onirtech-ready
shadowRoot Puzzle
header / main Puzzle
```

Il doit vivre dans un adapter Puzzle en périphérie.

### 5. Tests

- un template avec `onirtech-template-puzzle` ;
- un template sans ce nom ;
- un template avec Shadow DOM ;
- un template sans Shadow DOM ;
- un ancien template sans marqueur de readiness ;
- un template sans adapter ;
- vérification qu’aucun sélecteur Puzzle n’apparaît dans le core.

## Conclusion de la dette

Le contrat de perception générique est décidé mais pas encore appliqué.

Tant que `onirtech-template-puzzle` et `data-onirtech-ready` restent dans
`AgentPocPanel`, le moteur agentique reste partiellement couplé à Puzzle et
certains anciens templates peuvent bloquer à l’exécution.
