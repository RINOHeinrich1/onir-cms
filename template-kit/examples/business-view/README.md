# Exemples de rendu — vue métier data-only

Deux rendus du même contrat `TemplateBusinessViewData`, sans accès direct à la base ni au runtime :

- `renderBusinessViewTable(data)` : Template A, tableau accessible.
- `renderBusinessViewGraph(data, labelKey, valueKey)` : Template B, graphique en barres avec valeurs, légende textuelle et tooltip natif.

Le cœur fournit uniquement `data` ; chaque template reste libre de son rendu.

## Installation dans une organisation

Depuis la racine, lancer `node template-kit/examples/business-view/build.mjs /tmp/onir-vues`.
Pour chaque dossier généré, utiliser la commande pack du kit depuis ce dossier ou zipper
directement ses deux fichiers à la racine d’une archive .onirtech-template.
Importer comme template d’organisation en iframe. Ces exemples de consultation
ne remplacent pas une interface de conversation complète.

Publier le contrat ventes sur la page du lien. Exposer les alias categorie et total.
Pour activer le filtre, lier categorie à runtime et autoriser cette source sur la vue.
Une saisie vide omet le filtre et laisse agir les défauts. Une colonne manquante ou
un total négatif déclenche le tableau. Les rendus échappent les contenus des cellules.


## Variantes plateforme et organisation

```bash
node build.mjs /chemin/sortie
node build.mjs /chemin/sortie --organization
```

- Sans option : variantes plateforme `vue-ventes-table` / `vue-ventes-graph`, mode
  `web-component`, `trustLevel: verified`, import via
  `POST /api/visual-templates/import`.
- `--organization` : variantes `vue-ventes-table-org` / `vue-ventes-graph-org`,
  mode `iframe`, `trustLevel: community`, import via
  `POST /api/organization/visual-templates/import` (ADR-0091 §12).
Chaque variante génère `onirtech.template.json`, `index.js` et `harness-data.json`.
