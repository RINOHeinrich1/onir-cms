# 0133. Inspection générique des entités de rendu du template

- **Statut** : Proposé
- **Date** : 2026-12-01
- **Référence** : ADR-0128, ADR-0131, ADR-0132.
- **Complète** : ADR-0128.

## Contexte

Le moteur agentique doit pouvoir vérifier qu’une modification déclarative a
réellement produit l’effet attendu dans l’aperçu.

Aujourd’hui, l’observation de l’aperçu est encore couplée à Puzzle :

```ts
doc.querySelector('[data-onirtech-ready="1"]');
doc.querySelector('onirtech-template-puzzle');
doc.querySelector('onirtech-template-puzzle')?.shadowRoot;
root.querySelector('header');
root.querySelector('main');
```

Ce couplage pose plusieurs problèmes :

- le core connaît le nom d’un custom element Puzzle ;
- il suppose un Shadow DOM ;
- il suppose un marqueur de readiness spécifique ;
- il lit seulement le texte global `header` / `main` ;
- il ne peut pas relier précisément une cible de configuration à son rendu ;
- les anciens templates peuvent bloquer avec `L’aperçu n’est pas prêt`.

Les éléments configurés Puzzle disposent généralement d’identifiants
(`blocks[].id`, `pages[].id`, `regions[].id`, `actions[].id`). L’idée est
d’exploiter ces identifiants pour vérifier le rendu réel des entités créées ou
modifiées.

## Décision

### 1. Contrat d’identité des entités

Chaque primitive configurée rendue par un template peut exposer une identité
stable :

```html
data-onir-entity="block"
data-onir-id="hero_title"
```

ou, selon le contrat de template :

```html
data-template-entity="block"
data-template-id="hero_title"
```

L’attribut HTML `id` ne doit pas être utilisé comme contrat principal :

- il peut être absent ;
- il peut être dupliqué ;
- il peut être réservé au CSS ou aux ancres ;
- il n’est pas forcément stable selon les templates.

### 2. Référence d’entité générique

Le core manipule une référence sémantique :

```ts
type TemplateEntityRef = {
  entity: string;
  id: string;
};
```

Exemples :

```ts
{ entity: "block", id: "hero_title" }
{ entity: "page", id: "home" }
{ entity: "region", id: "header_main" }
{ entity: "action", id: "contact_link" }
```

Le core ne connaît aucun type propriétaire du template alpha.

### 3. Adapter de prévisualisation

Introduire un port générique :

```ts
type TemplateEntitySnapshot = {
  ref: TemplateEntityRef;
  exists: boolean;
  visible: boolean;
  text: string;
  attributes: Record<string, string>;
  styles: Record<string, string>;
  boundingBox: {
    x: number;
    y: number;
    width: number;
    height: number;
  } | null;
};

interface TemplatePreviewAdapter {
  waitReady(): Promise<void>;
  getEntity(ref: TemplateEntityRef): TemplateEntitySnapshot | null;
  snapshot(refs: TemplateEntityRef[]): Promise<TemplateEntitySnapshot[]>;
}
```

Le `querySelector` est exécuté par l’adapter, pas par l’IA.

### 4. Capacité déclarée par le template

Le template déclare sa capacité :

```json
{
  "capabilities": {
    "entityInspection": true
  }
}
```

Ou un contrat de rendu plus explicite :

```json
{
  "renderContract": {
    "supportsEntityInspection": true,
    "supportsComputedStyles": true
  }
}
```

Le core n’active l’inspection d’entités que si la capacité est déclarée.

### 5. Vérification ciblée

La vérification ne doit pas faire un snapshot complet du DOM.

Elle doit :

```text
1. comparer les valeurs avant / après
2. identifier les entités réellement modifiées
3. demander un snapshot uniquement de ces entités
4. vérifier l’existence, la visibilité et les propriétés attendues
```

Exemple :

```text
objectif : colorer le header en vert
cible      : block/header_main
paramètre  : global_theme.background
entité     : header_main
vérification : exists = true, visible = true, background = #2e7d32
```

### 6. Cible d’objectif

Les objectifs peuvent porter une cible structurée :

```ts
type ObjectiveTarget = {
  entity: string;
  id: string;
  field?: string;
};
```

Le vérificateur peut alors distinguer :

```text
cible absente
cible présente mais non modifiée
cible modifiée mais rendu non conforme
cible modifiée et rendu conforme
```

### 7. Interdiction du sélecteur arbitraire

L’IA ne doit jamais fournir un sélecteur CSS libre.

Interdit :

```ts
querySelector(input.selector)
```

Autorisé :

```ts
adapter.getEntity({ entity: "block", id: "hero_title" })
```

L’adapter peut utiliser en interne :

```ts
doc.querySelector('[data-onir-entity="block"][data-onir-id="hero_title"]')
```

Mais cette connaissance reste dans l’adapter du template.

## Niveaux d’intégration

### Niveau template

- émettre les marqueurs d’identité ;
- exposer la racine de rendu ;
- exposer le marqueur de readiness générique ;
- fournir éventuellement `inspectAtomic()` ou équivalent via l’adapter.

### Niveau manifeste

- déclarer `entityInspection` ;
- déclarer les capacités de styles calculés ;
- déclarer l’adapter de rendu ;
- conserver la compatibilité avec les templates sans inspection.

### Niveau adapter

- implémenter `TemplatePreviewAdapter` ;
- détenir les sélecteurs spécifiques au template ;
- gérer Shadow DOM ou DOM classique ;
- produire un snapshot ciblé.

### Niveau application

- utiliser `TemplateEntityRef` et `TemplateEntitySnapshot` ;
- enrichir le contexte de vérification avec les entités modifiées ;
- ne jamais importer un adapter template spécifique dans le core.

### Niveau UI

- afficher la cible, l’existence, la visibilité et les propriétés observées ;
- afficher le diff de configuration et le snapshot de rendu ;
- ne pas afficher de sélecteurs CSS bruts.

## Compatibilité avec les anciens templates

### Template compatible

```text
marqueurs d’identité présents
+ adapter disponible
→ inspection complète
```

### Template sans marqueurs

```text
fallback minimal :
  attente du chargement iframe
  lecture du document
  lecture du texte disponible
```

### Template sans adapter

```text
édition agentique non supportée pour l’inspection d’entités
```

Message explicite, différent de :

```text
L’aperçu n’est pas prêt
```

## Risques de couplage et garde-fous

| Risque | Garde-fou |
|---|---|
| Core dépend de `onirtech-template-puzzle` | Interdit dans le core, autorisé uniquement dans l’adapter |
| IDs alpha supposés partout | Capacité déclarée + fallback |
| Shadow DOM obligatoire | Adapter encapsule la racine |
| `inspectAtomic()` appelé directement | Uniquement via l’adapter |
| Notions alpha dans le contrat | Contrat générique `entity/id/styles` |
| Sélecteur CSS fourni par l’IA | Refus systématique |
| Snapshot complet coûteux | Snapshot ciblé uniquement |
| Ancien template bloquant | Fallback ou message explicite |

## Tests attendus

- template avec marqueurs d’identité ;
- template sans marqueurs ;
- template avec Shadow DOM ;
- template sans Shadow DOM ;
- template ancien sans readiness ;
- cible absente ;
- cible présente mais non modifiée ;
- cible modifiée et rendu conforme ;
- cible modifiée et rendu non conforme ;
- aucun nom de composant template dans le core ;
- aucun `querySelector` arbitraire depuis l’IA ;
- snapshot limité aux entités ciblées.

## Conséquences

### Positives

- Vérification du rendu réel par entité.
- Découplage du moteur et du template.
- Compatibilité avec plusieurs templates.
- Meilleure traçabilité des échecs.
- Possibilité d’exploiter les IDs de configuration sans sélecteur arbitraire.

### Points de vigilance

- Les templates doivent exposer un contrat stable.
- Les anciens templates sans contrat restent limités.
- Le snapshot de styles calculés peut être coûteux s’il n’est pas ciblé.
- Les identifiants doivent rester uniques et stables dans le rendu.

## Conclusion

```text
Le template expose l’identité des entités.
L’adapter retrouve l’entité dans le DOM.
Le core vérifie une cible sémantique.
L’IA ne manipule jamais de sélecteur CSS arbitraire.
```

Cette approche permet d’exploiter les identifiants des éléments générés pour
vérifier le rendu réel, sans coupler le moteur agentique au template alpha.
