# create-onirtech-template

Générateur de projets de **templates visuels Onirtech**. Il crée un projet
complet et autonome, prêt à développer, tester et empaqueter.

```bash
npx @onirtech/create-onirtech-template aurora --stack react
```

Stacks disponibles : `vanilla` (défaut), `react`, `vue`.

## Ce que le générateur produit

- le **manifeste** (`onirtech.template.json` ou `src/manifest.ts`) ;
- l'**entrée** qui enregistre le Custom Element ;
- une **interface de référence** (formulaire d'identité + discussion et sources génériques) ;
- les **styles** (en chaîne pour vanilla, `?inline` pour React/Vue) ;
- les **tests** Vitest + `happy-dom` ;
- le **harness** local (hôte simulé, hors-ligne) ;
- les scripts npm `dev`, `test`, `build` (React/Vue), `validate`, `pack`.

Le nom de l'élément (`onirtech-template-<id>`) et le manifeste sont cohérents
automatiquement. En vanilla, l'intégrité SRI de l'entrée est calculée à la
génération ; en React/Vue, elle est calculée au build.

## Après génération

```bash
cd aurora
npm install
npm run dev      # harness local (http://localhost:4500)
npm test
npm run build    # React / Vue uniquement
npm run validate
npm run pack     # release/<id>-<version>.onirtech-template
```

Le projet cible `@onirtech/template-sdk` en `^0.5.0`. Cette version n’est pas publiée par ce dépôt sans approbation : utilisez le générateur du dépôt et installez le tarball du SDK construit localement (`npm pack`), ou une version réellement publiée compatible.

## Prérequis

- Node.js 22.12+ (Vite pour React/Vue). Utilisez le tarball local du SDK tant que 0.5.0 n’est pas publié.
- npm.

## Licence

MIT.


## Vues métier (`business_view`)

Le générateur produit un projet avec `capabilities: ["data"]` possible et un
harness local (fixtures `harness-data.json`). Pour consommer une vue métier,
déclarez dans le manifeste source un contrat `data.contracts[]` avec
`provider: "business_view"`, clé, version, `inputs` et schéma compatible, puis
utilisez `ctx.data.load(key, { inputs })`. Les entrées acceptent `null`
explicite ; `system`/`actor` sont fournis par le serveur. Validez et empaquetez
avec `npm run validate` et `npm run pack`. Le SDK cible `^0.5.0` (non publié par
ce dépôt tant qu’aucune publication npm n’est approuvée) : utilisez le tarball
local du SDK pour les essais.
