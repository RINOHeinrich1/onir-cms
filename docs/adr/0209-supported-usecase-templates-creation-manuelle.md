# ADR-0209 — `supportedUsecase` des templates et proposition selon l’orientation en création manuelle

- **Statut** : Proposé
- **Date** : 2027-01-02
- **Portée** : création manuelle de projets uniquement (formulaire `/liens/nouveau` et options associées)
- **Complète** : [ADR-0208](./0208-defauts-creation-manuelle-site-anonyme-sources.md)
- **Hors périmètre** : création de projets par IA (`/projets/nouveau`, `project-creation`, `frame-project-brief`, `template-recommendations`) — inchangée dans ce lot

## Contexte

La création manuelle charge actuellement tous les templates installés pour l’organisation
sans savoir à quel usage métier ils sont destinés. Lors de la création d’un site
(`?orientation=website`), le sélecteur propose donc aussi des templates pensés d’abord pour
un assistant IA, et le template de départ « Starter » est auto-sélectionné sans tenir compte
de l’orientation.

Le manifeste possède déjà un bloc `recommendation.orientations`
(`assistant | website | business-monitoring`), utilisé par le moteur de recommandation de
la création par IA. Ce bloc n’est pas le contrat retenu pour la création manuelle :
la duplication est connue et sera nettoyée plus tard ; il n’est pas utilisé comme fallback.

## Décision

### 1. Champ de manifeste `supportedUsecase`

Ajouter dans le manifeste de template un champ **optionnel** `supportedUsecase` (camelCase,
nom exact) :

```json
"supportedUsecase": ["website"]
```

- Type : tableau de valeurs fermées `website`, `ai_assistant`, `observability`.
- Plusieurs valeurs sont possibles (ex. `["website", "ai_assistant"]`), sans doublon.
- Un tableau présent doit contenir 1 à 3 valeurs ; un tableau vide ou une valeur inconnue
  est refusé par la validation.
- **Absent ⇒ comportement par défaut `["ai_assistant"]`** (normalisation à la lecture et
  dans les options de création). Aucun fallback vers `recommendation.orientations`.
- Le champ est **descriptif** : il ne confère aucune capacité runtime, aucun droit
  d’installation ni aucune preuve de compatibilité. Les contrats techniques
  (`capabilities`, `params`, `dataContracts`, `identificationModes`, widget, etc.)
  restent autoritaires.
- Le champ appartenant au manifeste d’une version immuable, le modifier impose une
  nouvelle version du template, un nouveau package et une réimportation ; les versions
  déjà installées ne sont pas réécrites.

### 2. Proposition des templates dans la création manuelle

Correspondance entre l’orientation du projet et l’usage métier :

| Orientation de création | `supportedUsecase` attendu |
|---|---|
| `website` (site web dynamique) | `website` |
| `assistant` (assistant IA) | `ai_assistant` |
| `business-monitoring` (suivi de l’activité) | `observability` |

Règles :

- Lors d’une création orientée, seules les versions dont `supportedUsecase` contient la
  valeur correspondante sont **proposées** dans le sélecteur de modèle visuel ; l’option
  native « Affichage par défaut » reste toujours disponible.
- Sans orientation (parcours libre), toutes les versions restent proposées.
- Le template de départ automatique (`defaultStarterSelection`) n’est sélectionné que si
  sa version supporte l’usage de l’orientation ; sinon aucun template n’est présélectionné
  et le rendu natif par défaut s’applique.
- Un template déjà sélectionné dans un brouillon repris reste visible et conservé, même
  s’il ne correspond pas à l’orientation, afin de ne jamais modifier silencieusement une
  configuration existante. Il n’est simplement pas proposé comme nouveau choix pour cette
  orientation.
- La modification d’un projet existant (`ChatbotEditForm`, `LinkDisplaySettings`) n’est pas
  filtrée par `supportedUsecase` dans ce lot.
- La proposition est un filtre de pertinence métier, jamais un contrôle de compatibilité :
  les validations techniques existantes restent inchangées.

### 3. Impacts techniques et alignement

- **Domaine / manifeste** : `src/domain/entities/visual-template.ts` — type fermé,
  validation, normalisation par défaut. L’import des templates hérite de la validation via
  `validateTemplateManifest`.
- **Stockage** : aucun changement de schéma SQL ; le manifeste JSONB des versions contient
  déjà le champ. Les lectures des anciens manifestes appliquent le défaut `ai_assistant`.
- **Options de création** : `src/app/(fullscreen)/liens/chatbot-form-options.ts` expose
  `supportedUsecase` par version ; `VisualTemplateOption` et
  `visual-template-selection.ts` portent le filtrage/orientation ;
  `ChatbotCreateForm.tsx` et `LinkChannelsFields.tsx` l’appliquent en création uniquement.
- **SDK et outils** :
  - `packages/template-sdk/src/manifest.ts` (types et `defineManifest`), tests SDK ;
  - `packages/create-onirtech-template/tools/onirtech-template.mjs` ;
  - `template-kit/bin/onirtech-template.mjs` ;
  - `template-kit/scaffold/vanilla/onirtech.template.json` (documentation/exemple) ;
  - README du SDK, du générateur et du template-kit.
- **Skills et documentation** :
  - `skills/onirtech-template-sdk/SKILL.md` (valeur par défaut, valeurs fermées,
    absence de fallback, portée descriptive) ;
  - `src/app/documentation/templates-visuels/page.tsx` et
    `src/app/documentation/sdk/page.tsx` ;
  - `docs/project-template-catalog.md` (distinction avec `recommendation`).
  - Les `aiSkills` runtime du template (`TemplateAiSkillRef`) ne changent pas.
- **Création par IA** : non modifiée. `template-recommendation.ts`,
  `project-bundle/template-recommendations.ts`, `frame-project-brief.ts` et le parcours
  `/projets/nouveau` conservent leur comportement actuel. La duplicité entre
  `supportedUsecase` et `recommendation.orientations` est assumée temporairement et
  documentée comme dette de nettoyage ultérieur.

## 4. Trois premiers templates à déclarer `supportedUsecase: ["website"]`

État constaté le 2027-01-02 (sources et préprod) :

1. **Immersive** — `id: immersive`
   - Source : dépôt `RINOHeinrich1/onir-cms`, dossier `template-kit/template-immersive`.
   - Manifeste source actuel : version `4.48.0`.
   - Préprod : version `4.48.0` déjà installée (import du 2026-12-09).
   - À faire : ajouter `"supportedUsecase": ["website"]`, publier une version supérieure
     (ex. `4.49.0`), reconstruire l’archive et l’importer en préprod.

2. **Natural World** — `id: natural-world`
   - Source : dépôt `RINOHeinrich1/natural-world-template`.
   - Manifeste source actuel : version `1.3.0` (checkout local `/tmp/opencode/natural-world-template`,
     commit `31a60c0`, en avance d’un commit sur `origin/main` qui est à `1.2.0`).
   - Archive locale disponible : `release/natural-world-1.3.0.onirtech-template`
     (SHA256 `7e1b4cd6188c6846908f03b439f224b1892dcfd296da95070de122b720c7a780`).
   - Préprod : version `1.3.0` déjà installée (import du 2026-12-09).
   - À faire : ajouter `"supportedUsecase": ["website"]`, publier une version supérieure
     (ex. `1.4.0`), pousser la source/archive et l’importer en préprod.

3. **Nutri Editorial** — `id: nutri-editorial`
   - Source : dépôt `anjary-05/onir-template-nutri-editorial`.
   - Checkout local sur le serveur : `/tmp/opencode/nutri-src`, manifeste `1.6.0`,
     commit `1023c56` en avance d’un commit sur `origin/main` (encore à `1.5.0`).
   - Archive `1.6.0` trouvée localement : `release/nutri-editorial-1.6.0.onirtech-template`
     (SHA256 `cfe057fd7e1056b72ee067d4da1481fd68b205f929675478c122ebaf7717be84`) ;
     la version `1.6.0` n’est donc pas encore poussée sur GitHub mais **est déjà présente
     en préprod** (version `1.6.0` installée, import du 2026-12-09).
   - À faire : ajouter `"supportedUsecase": ["website"]`, publier une version supérieure
     (ex. `1.7.0`), reconstruire l’archive, aligner la source GitHub et importer la
     nouvelle version en préprod.

Les versions cibles exactes seront confirmées au moment de la publication ; aucune
réécriture de version publiée n’est autorisée.

## Conséquences

- Un site ne propose plus que des templates explicitement déclarés pour l’usage `website`,
  au lieu de mélanger les templates assistant et site.
- Les templates existants sans `supportedUsecase` restent valides et sont traités comme
  `ai_assistant` ; ils ne sont donc pas proposés pour un site tant qu’une nouvelle version
  ne déclare pas `website`.
- Aucun impact sur les contrats runtime, l’isolation, les droits ou la création par IA.
- La cohérence des trois premiers templates site est vérifiable indépendamment du chantier
  de nettoyage de `recommendation`.
