# Plan atomique ADR-0209 — `supportedUsecase` des templates et proposition selon l’orientation (création manuelle)

- **Date** : 2027-01-02
- **Base** : branche `review/ui01-ui02`, commit `f90638ca` (« docs(adr): propose template supportedUsecase for manual creation »)
- **ADR de référence** : `docs/adr/0209-supported-usecase-templates-creation-manuelle.md` (statut Proposé)
- **Dépôt principal** : `/tmp/opencode/onir-cms-ui01-ui02`
- **Dépôts externes concernés** :
  - Immersive : `template-kit/template-immersive` (dépôt `RINOHeinrich1/onir-cms`, dans ce dépôt)
  - Natural World : `/tmp/opencode/natural-world-template` (dépôt `RINOHeinrich1/natural-world-template`, commit `31a60c0`, manifeste `1.3.0`)
  - Nutri Editorial : `/tmp/opencode/nutri-src` (dépôt `anjary-05/onir-template-nutri-editorial`, commit `1023c56`, manifeste `1.6.0`)
- **Objet** : implémenter le contrat de manifeste `supportedUsecase` (domaine, SDK, CLI, options, sélecteur manuel), filtrer la proposition des templates en création manuelle selon l’orientation, enrichir et republier les trois templates site, sans toucher la création IA.
- **Hors périmètre** :
  - création IA (`/projets/nouveau`, `project-creation`, `project-bundle/template-recommendations.ts`, `frame-project-brief.ts`, `template-recommendation.ts`, moteur de recommandations) — comportement inchangé ;
  - modification d’un projet existant (`ChatbotEditForm`, `LinkDisplaySettings`) — pas de filtrage par `supportedUsecase` ;
  - suppression/dette de `recommendation.orientations` (aucun fallback, duplicité assumée) ;
  - changement de schéma SQL, migration, réécriture de versions déjà publiées ;
  - modification des contrats runtime (`capabilities`, `params`, `dataContracts`, `identificationModes`, widgets, `aiSkills`).

---

## Principes directeurs

1. `supportedUsecase` est un champ **descriptif de manifeste**, optionnel à l’écriture, valeurs fermées `website | ai_assistant | observability`, sans doublon, 1 à 3 valeurs si présent.
2. **Absent ⇒ `["ai_assistant"]`** à la validation et à la lecture (normalisation, aucune réécriture des manifestes legacy persistés). **Aucun fallback** vers `recommendation.orientations`.
3. Le filtrage par orientation ne s’applique **que** au parcours de création manuelle (`/liens/nouveau`, `ChatbotCreateForm` + `LinkChannelsFields` en mode compact création). L’option native « Affichage par défaut » reste toujours disponible.
4. Un template déjà sélectionné dans un brouillon repris reste visible (option désactivée) et conservé même s’il ne correspond pas à l’orientation ; il n’est simplement pas proposé comme nouveau choix.
5. `defaultStarterSelection` ne présélectionne Starter que si sa version compatible (non désactivée, non en erreur) supporte l’usage de l’orientation.
6. Le champ appartient à une version immuable : toute modification impose une **nouvelle version** (Immersive `4.49.0`, Natural World `1.4.0`, Nutri Editorial `1.7.0`), un nouveau package et une réimportation.

---

## Tableau de synthèse des actions

| ID | Action | Élément de code | Fichier source | Fichier cible | Raison | Livrable attendu |
|---|---|---|---|---|---|---|
| A001 | Ajouter les constantes, le type et le champ de manifeste | `TEMPLATE_USECASES`, `TemplateUsecase`, `DEFAULT_TEMPLATE_USECASES`, `TemplateManifest.supportedUsecase` | `src/domain/entities/visual-template.ts` | même fichier | Contrat fermé du champ ADR-0209 | Types + constantes exportés |
| A002 | Valider et normaliser `supportedUsecase` | `validateTemplateManifest` (+ helper interne de parsing) | `src/domain/entities/visual-template.ts` | même fichier | Refuser vide/doublon/valeur inconnue ; absent ⇒ `["ai_assistant"]` | Erreurs `field: "supportedUsecase"` + `value.supportedUsecase` normalisé |
| A003 | Normaliser à la lecture des manifestes legacy | `resolveTemplateSupportedUsecase` (nouvelle fonction exportée) | `src/domain/entities/visual-template.ts` | même fichier | Manifestes JSONB déjà importés sans le champ ⇒ défaut `ai_assistant` | Helper exporté, sans mutation |
| A004 | Ajouter le type et le champ au SDK | `TemplateUsecase`, `TemplateManifestInput.supportedUsecase`, `TemplateManifestOutput.supportedUsecase`, `defineManifest` | `packages/template-sdk/src/manifest.ts` | même fichier | Parité SDK ↔ hôte | Champ typé et gelé, omis si non fourni |
| A005 | Exporter le type SDK | `export type { TemplateUsecase }` | `packages/template-sdk/src/index.ts` | même fichier | Surface publique du SDK | Type exporté |
| A006 | Valider `supportedUsecase` dans le CLI générateur | `checkSupportedUsecase`, `checkManifest` | `packages/create-onirtech-template/tools/onirtech-template.mjs` | même fichier | Miroir de la validation CMS | Validation validate/pack |
| A007 | Valider `supportedUsecase` dans le CLI template-kit | `checkSupportedUsecase`, `checkManifest` | `template-kit/bin/onirtech-template.mjs` | même fichier | Miroir de la validation CMS | Validation validate/pack |
| A008 | Documenter/exemplariser le champ dans le scaffold | `supportedUsecase` | `template-kit/scaffold/vanilla/onirtech.template.json` | même fichier | Exemple conforme pour les nouveaux templates | `"supportedUsecase": ["ai_assistant"]` |
| A009 | Exposer l’usage par version dans les options | `VisualTemplateOption.versions[].supportedUsecase` | `src/components/links/types.ts` | même fichier | Rendre l’info disponible à l’UI | Champ typé `TemplateUsecase[]` |
| A010 | Alimenter les options de création | mapping dans `loadChatbotFormOptions` (`visualTemplates.map`) | `src/app/(fullscreen)/liens/chatbot-form-options.ts` | même fichier | Fournir `supportedUsecase` normalisé par version | `supportedUsecase` présent sur chaque version |
| A011 | Alimenter les options d’aperçu (compilation) | mapping dans `loadVisualTemplateOptions` | `src/app/(standalone)/liens/[id]/apercu/page.tsx` | même fichier | `VisualTemplateOption` requiert le champ ; pas de filtrage | `supportedUsecase` présent |
| A012 | Mapper orientation → usecase | `usecaseForOrientation` | `src/components/links/visual-template-selection.ts` | même fichier | Table de correspondance ADR-0209 | `website→website`, `assistant→ai_assistant`, `business-monitoring→observability`, `null→null` |
| A013 | Filtrer les templates par usecase | `filterTemplatesForUsecase` | `src/components/links/visual-template-selection.ts` | même fichier | Ne proposer que les versions compatibles | Fonction pure, sans mutation |
| A014 | Conditionner la sélection Starter | `defaultStarterSelection` (paramètre optionnel `usecase`) | `src/components/links/visual-template-selection.ts` | même fichier | Starter auto-sélectionné seulement si compatible | Retour `null` si Starter incompatible |
| A015 | Appliquer le filtre dans le sélecteur de modèle | `selectableTemplates`, `missingSelection`/option sélection conservée, prop `usecaseFilter` | `src/components/links/LinkChannelsFields.tsx` | même fichier | Filtrage création + conservation du choix brouillon | Sélecteur filtré, option natif conservée, sélection non compatible visible |
| A016 | Transmettre l’orientation et conditionner le starter | `fallbackState`, `defaultStarterSelection`, `usecaseForOrientation` | `src/components/links/ChatbotCreateForm.tsx` | même fichier | Création manuelle seulement ; brouillon repris conservé | Starter conditionné, pas de présélection incompatible |
| A017 | Passer le filtre au canal compact | prop `usecaseFilter` sur `<LinkChannelsFields compact>` | `src/components/links/ChatbotCreateForm.tsx` | même fichier | Activer le filtrage uniquement en création manuelle | Filtre actif sur `/liens/nouveau` |
| A018 | Tester la validation du manifeste | `tests/visual-template-manifest.test.ts` | nouveau/étendu | même fichier | Verrouiller défaut/refus/absence de fallback | Tests unitaires |
| A019 | Tester la sélection par défaut | fixture `VisualTemplateOption` + cas orientation | `tests/default-starter-selection.test.ts` | même fichier | Starter compatible uniquement | Tests unitaires |
| A020 | Tester filtrage/sélection/brouillon | `usecaseForOrientation`, `filterTemplatesForUsecase`, `defaultStarterSelection`, rendu `LinkChannelsFields` | nouveau `tests/visual-template-usecase-selection.test.ts` | même fichier | Couvre les règles UI/pures ADR | Tests unitaires + rendu SSR |
| A021 | Étendre le test catalogue/SDK/CLI | `tests/project-template-catalog.test.ts` | même fichier | même fichier | Round-trip pack des deux CLI + validation des refus | Tests étendus |
| A022 | Tester le SDK | `packages/template-sdk/tests/manifest.test.ts` | même fichier | même fichier | Conservation/gel/omission du champ | Tests SDK |
| A023 | Documenter le skill agent | section `supportedUsecase` | `skills/onirtech-template-sdk/SKILL.md` | même fichier | Valeurs, défaut, pas de fallback, portée descriptive | Doc skill à jour |
| A024 | Documenter le SDK | section manifeste/ADR-0209 | `packages/template-sdk/README.md` | même fichier | Doc développeur SDK | Doc à jour |
| A025 | Documenter le générateur | section manifeste/ADR-0209 | `packages/create-onirtech-template/README.md` | même fichier | Doc CLI/générateur | Doc à jour |
| A026 | Documenter le template-kit | section manifeste/ADR-0209 | `template-kit/README.md` | même fichier | Doc kit/CLI | Doc à jour |
| A027 | Documenter la page Templates visuels | section recommandation/usecase | `src/app/documentation/templates-visuels/page.tsx` | même fichier | Doc utilisateur/admin | Doc à jour |
| A028 | Documenter la page SDK | section recommandation/usecase | `src/app/documentation/sdk/page.tsx` | même fichier | Doc SDK publique | Doc à jour |
| A029 | Documenter la distinction avec `recommendation` | section ADR-0209 | `docs/project-template-catalog.md` | même fichier | Dette documentée, pas de fallback | Doc à jour |
| A030 | Enrichir et versionner Immersive | `supportedUsecase`, `version` | `template-kit/template-immersive/onirtech.template.json` | même fichier | Déclarer `website`, publier `4.49.0` | Manifeste `4.49.0` + `["website"]` |
| A031 | Valider/empaqueter Immersive | archive `immersive-4.49.0.onirtech-template` | copie jetable `/tmp/opencode/immersive-gate` | copie + `release/` | Vérifier et produire le package | Archive + SRI valides |
| A032 | Enrichir et versionner Natural World | `manifest.version`, `manifest.supportedUsecase` | `/tmp/opencode/natural-world-template/src/manifest.mjs` | même fichier | Déclarer `website`, publier `1.4.0` | Manifeste `1.4.0` + `["website"]` |
| A033 | Aligner le package Natural World | `version` | `/tmp/opencode/natural-world-template/package.json` | même fichier | Cohérence de version source | `1.4.0` |
| A034 | Tester le contrat Natural World | assertion `supportedUsecase` | `/tmp/opencode/natural-world-template/tests/contract.test.mjs` | même fichier | Verrouiller la déclaration | Test contrat |
| A035 | Construire/valider/empaqueter/publier Natural World | archive `natural-world-1.4.0.onirtech-template` | `/tmp/opencode/natural-world-template` | `release/` | Produire et publier la `1.4.0` | Archive + commit/push |
| A036 | Enrichir et versionner Nutri Editorial (générateur) | `m['version']`, `m['supportedUsecase']` | `/tmp/opencode/nutri-src/tools/generate_manifest.py` | même fichier | Déclarer `website`, publier `1.7.0` | Générateur `1.7.0` |
| A037 | Aligner la base de manifeste Nutri | `version`, `supportedUsecase` | `/tmp/opencode/nutri-src/config/manifest-base.json` | même fichier | Cohérence source de vérité manifeste | `1.7.0` + `["website"]` |
| A038 | Aligner le package Nutri | `version` | `/tmp/opencode/nutri-src/package.json` | même fichier | Cohérence de version source | `1.7.0` |
| A039 | Tester le manifeste Nutri | assertions version/usecase | `/tmp/opencode/nutri-src/tests/manifest.test.mjs` | même fichier | Corriger l’assertion obsolète `1.5.0` et verrouiller `website` | Tests à jour |
| A040 | Construire/valider/empaqueter/publier Nutri | archive `nutri-editorial-1.7.0.onirtech-template` | `/tmp/opencode/nutri-src` | `release/` | Produire et publier la `1.7.0` | Archive + commit/push |
| A041 | Ajouter le scénario E2E création manuelle | nouveau spec Playwright | `tests/e2e/liens-manual-usecase.spec.ts` | même fichier | Vérifier le résultat fonctionnel observable | Scénario create/keep |
| A042 | Enregistrer les scénarios E2E | entités E2E (si MCP disponible) | registre E2E | — | Traçabilité des tests | Lien tâche ↔ tests |
| A043 | Vérification finale globale | suites + build + imports préprod | — | — | Gate de sortie | Résultats verts, critères validés |

---

## Détail des étapes atomiques

### Bloc 1 — Domaine (`visual-template.ts`)

#### A001 — Constantes, type et champ `supportedUsecase`
- **Fichier** : `src/domain/entities/visual-template.ts`
- **Éléments** :
  - exporter `export const TEMPLATE_USECASES = ["website", "ai_assistant", "observability"] as const;`
  - exporter `export type TemplateUsecase = (typeof TEMPLATE_USECASES)[number];`
  - exporter `export const DEFAULT_TEMPLATE_USECASES: readonly TemplateUsecase[] = ["ai_assistant"];`
  - ajouter dans `TemplateManifest` : `supportedUsecase?: TemplateUsecase[];` avec commentaire « descriptif ; absent ⇒ `["ai_assistant"]` à la lecture, aucun droit runtime ».
- **Raison** : contrat fermé ADR-0209.
- **Livrable** : types/constantes exportés, champ optionnel dans `TemplateManifest` (optionnel pour ne pas casser les fixtures legacy `satisfies TemplateManifest`).

#### A002 — Validation et normalisation dans `validateTemplateManifest`
- **Fichier** : `src/domain/entities/visual-template.ts`
- **Éléments** :
  - ajouter une fonction interne `parseSupportedUsecase(value: unknown, add: (field: string, message: string) => void): TemplateUsecase[]` :
    - `value === undefined` ⇒ retourner `[...DEFAULT_TEMPLATE_USECASES]` ;
    - non-tableau ⇒ `add("supportedUsecase", "liste de valeurs attendue")` et retour défaut ;
    - tableau vide ⇒ `add("supportedUsecase", "au moins une valeur requise")` ;
    - longueur > 3, doublon (`new Set(size) !== length`), valeur hors `TEMPLATE_USECASES` ⇒ erreurs `supportedUsecase` explicites ;
    - sinon copier le tableau validé.
  - appeler `parseSupportedUsecase` dans `validateTemplateManifest` (à côté de `recommendation`, sans jamais lire `recommendation.orientations`).
  - inclure `supportedUsecase` dans l’objet `value` retourné (toujours présent après validation).
- **Raison** : un tableau présent doit contenir 1 à 3 valeurs fermées distinctes ; absent ⇒ défaut `ai_assistant`.
- **Livrable** : validation bloquante (import, bundle, catalogue) + normalisation à l’import.

#### A003 — Normalisation de lecture des manifestes legacy
- **Fichier** : `src/domain/entities/visual-template.ts`
- **Éléments** :
  - exporter `export function resolveTemplateSupportedUsecase(manifest: Pick<TemplateManifest, "supportedUsecase"> | null | undefined): TemplateUsecase[]` :
    - si `manifest?.supportedUsecase` est un tableau non vide de valeurs valides distinctes ⇒ retourner une copie ;
    - sinon ⇒ retourner `[...DEFAULT_TEMPLATE_USECASES]` (aucun fallback vers `recommendation`).
- **Raison** : les manifestes JSONB déjà stockés (versions immuables importées avant ADR-0209) n’ont pas le champ et ne repassent pas par `validateTemplateManifest` à la lecture (`visual-template-repository.ts:110` cast `row.manifest as TemplateManifest`).
- **Livrable** : helper sans mutation utilisé par les builders d’options (A010/A011).

---

### Bloc 2 — SDK et CLI (`template-sdk`, générateur, template-kit)

#### A004 — SDK `manifest.ts`
- **Fichier** : `packages/template-sdk/src/manifest.ts`
- **Éléments** :
  - exporter `export type TemplateUsecase = "website" | "ai_assistant" | "observability";`
  - ajouter `supportedUsecase?: readonly TemplateUsecase[];` dans `TemplateManifestInput` et `TemplateManifestOutput`.
  - dans `defineManifest`, ajouter le champ à l’objet gelé uniquement si `input.supportedUsecase !== undefined` (copie `[...input.supportedUsecase]`, gel profond via `deepFreeze`).
- **Raison** : les templates créés avec le SDK doivent pouvoir déclarer le champ sans casser les manifestes qui l’omettent.
- **Livrable** : champ typé, copié et gelé ; absent si non fourni.

#### A005 — Export public SDK
- **Fichier** : `packages/template-sdk/src/index.ts`
- **Élément** : ajouter `TemplateUsecase` dans l’export type de `./manifest.js`.
- **Livrable** : type importable depuis `@onirtech/template-sdk`.

#### A006 — CLI `create-onirtech-template`
- **Fichier** : `packages/create-onirtech-template/tools/onirtech-template.mjs`
- **Éléments** :
  - ajouter `checkSupportedUsecase(value)` miroir de la validation (undefined OK ; sinon tableau 1..3, valeurs `website|ai_assistant|observability`, sans doublon) ;
  - appeler `errors.push(...checkSupportedUsecase(m.supportedUsecase))` dans `checkManifest` (à côté de `checkRecommendation`).
- **Raison** : `validate`/`pack` doivent refuser un manifeste invalide et préserver un champ valide.

#### A007 — CLI `template-kit`
- **Fichier** : `template-kit/bin/onirtech-template.mjs`
- **Éléments** : même `checkSupportedUsecase` et même ajout dans `checkManifest(m, entryBuf, widgetEntryBuf)`.
- **Raison** : parité des deux CLI (testées ensemble par `project-template-catalog.test.ts`).

#### A008 — Scaffold vanilla
- **Fichier** : `template-kit/scaffold/vanilla/onirtech.template.json`
- **Élément** : ajouter `"supportedUsecase": ["ai_assistant"]` (exemple/documentation du champ, valeur par défaut).
- **Raison** : illustrer le champ dans les nouveaux templates sans changer le comportement par défaut.

---

### Bloc 3 — Options et UI de création manuelle

#### A009 — Type `VisualTemplateOption`
- **Fichier** : `src/components/links/types.ts`
- **Éléments** :
  - importer `type TemplateUsecase` depuis `@/domain/entities/visual-template` ;
  - ajouter `supportedUsecase: TemplateUsecase[];` dans l’objet version de `VisualTemplateOption`.
- **Livrable** : type compile, info usage exposée par version.

#### A010 — Options de création (`/liens/nouveau`, brouillons, édition)
- **Fichier** : `src/app/(fullscreen)/liens/chatbot-form-options.ts`
- **Élément** : dans `loadChatbotFormOptions`, mapping des versions, ajouter `supportedUsecase: resolveTemplateSupportedUsecase(version.manifest)`.
- **Raison** : exposer le champ normalisé par version ; tous les manifestes legacy sans champ reçoivent `["ai_assistant"]` sans migration SQL.
- **Note** : le filtre n’est **pas** appliqué ici (les options restent partagées création/brouillon/édition).

#### A011 — Options d’aperçu
- **Fichier** : `src/app/(standalone)/liens/[id]/apercu/page.tsx`
- **Élément** : dans `loadVisualTemplateOptions`, ajouter `supportedUsecase: resolveTemplateSupportedUsecase(version.manifest)` au mapping des versions.
- **Raison** : adaptation de compilation à `VisualTemplateOption` étendu ; aucune logique de filtrage.

#### A012 — Table orientation → usecase
- **Fichier** : `src/components/links/visual-template-selection.ts`
- **Élément** : exporter `usecaseForOrientation(orientation: ProjectOrientation | null): TemplateUsecase | null` :
  - `website` ⇒ `website`
  - `assistant` ⇒ `ai_assistant`
  - `business-monitoring` ⇒ `observability`
  - `null` ⇒ `null`
- **Raison** : correspondance stricte ADR-0209 (§2), sans heuristique.

#### A013 — Filtre pur des templates
- **Fichier** : `src/components/links/visual-template-selection.ts`
- **Élément** : exporter `filterTemplatesForUsecase(templates: VisualTemplateOption[], usecase: TemplateUsecase | null): VisualTemplateOption[]` :
  - `usecase === null` ⇒ retourner `templates` tel quel (parcours libre) ;
  - sinon retourner, sans muter l’entrée, les templates dont les versions restantes (filtrées sur `entry.supportedUsecase.includes(usecase)`) sont non vides.
- **Raison** : ne proposer que les versions compatibles ; conserver `params`, `disabled`, `healthStatus` (la validation technique reste inchangée).

#### A014 — `defaultStarterSelection` conditionné
- **Fichier** : `src/components/links/visual-template-selection.ts`
- **Élément** : modifier `defaultStarterSelection(templates, usecase: TemplateUsecase | null = null)` :
  - filtrer les versions de Starter par `!entry.disabled && entry.healthStatus !== "error"` **et** (`usecase === null || entry.supportedUsecase.includes(usecase)`) avant `latestTemplateVersion` ;
  - retourner `null` si aucune version compatible.
- **Raison** : Starter auto-sélectionné seulement si compatible avec l’orientation ; sans orientation, comportement actuel conservé.

#### A015 — Sélecteur de modèle (`LinkChannelsFields`)
- **Fichier** : `src/components/links/LinkChannelsFields.tsx`
- **Éléments** :
  - ajouter prop optionnelle `usecaseFilter?: TemplateUsecase | null` (défaut `null`) dans `Props` et la destructuration ;
  - calculer `const usecaseFiltered = filterTemplatesForUsecase(visualTemplates, usecaseFilter ?? null)` ;
  - conserver le filtre widget existant en l’appliquant à `usecaseFiltered` pour construire `selectableTemplates` ;
  - générer l’option « Affichage par défaut » inchangée ;
  - remplacer/généraliser `missingSelection` en `selectedNotSelectable` : `draft.visualTemplate !== ""` et sélection absente de `selectableTemplates` (vérifier aussi `active !== "widget" || entry.widget !== null`) ; rendre dans ce cas une `<option value={draft.visualTemplate} disabled>` (« Modèle sélectionné (hors usage) » ou libellé existant « Modèle sélectionné indisponible ») **pour tous les modes**, afin que le brouillon repris reste visible et conservé sans être proposé ;
  - résoudre `paramsSchema`, `editorForSelection`, `widgetDisplayForSelection`, `mergeParamsForSelection` avec la liste **complète** `visualTemplates` (ne pas filtrer ces résolveurs).
- **Raison** : filtrage création manuelle + conservation d’un choix existant non compatible ; édition non filtrée car `usecaseFilter` absent.
- **Vérification** : aucun call site d’édition (`ChatbotEditForm`/`LinkDisplaySettings`) ne passe la prop.

#### A016 — `ChatbotCreateForm` : starter conditionné
- **Fichier** : `src/components/links/ChatbotCreateForm.tsx`
- **Éléments** :
  - importer `usecaseForOrientation` depuis `./visual-template-selection` ;
  - déterminer l’orientation initiale de création/reprise : `initialOrientation` pour une création, `parseProjectOrientation((initialDraft as { projectOrientation?: unknown } | null)?.projectOrientation)` si brouillon (sinon `null`) ;
  - dans `fallbackState`, appeler `defaultStarterSelection(visualTemplates, usecaseForOrientation(orientationInitiale))` ;
  - conserver le comportement `hydrateChatbotDraftState` (un brouillon repris garde son `visualTemplate` et ses `params` existants).
- **Raison** : Starter sélectionné seulement si sa version supporte l’usage ; aucune présélection site par Starter `ai_assistant`.

#### A017 — `ChatbotCreateForm` : transmission du filtre
- **Fichier** : `src/components/links/ChatbotCreateForm.tsx`
- **Élément** : calculer `const sectionUsecase = usecaseForOrientation(projectOrientation)` et passer `usecaseFilter={sectionUsecase}` à `<LinkChannelsFields ... compact />` (étape 4, unique usage du composant dans la création).
- **Raison** : activer le filtrage uniquement dans la création manuelle (y compris brouillon repris avec son orientation), jamais dans l’édition.

---

### Bloc 4 — Tests principal dépôt

#### A018 — Validation du manifeste
- **Fichier** : `tests/visual-template-manifest.test.ts`
- **Cas à ajouter** :
  - manifeste sans `supportedUsecase` ⇒ `value.supportedUsecase` = `["ai_assistant"]` ;
  - `["website"]` accepté ;
  - `["website", "ai_assistant", "observability"]` accepté (sans doublon) ;
  - refus : `[]`, `["website", "website"]`, `["inconnu"]`, `["website","website","ai_assistant","observability"]` (>3), `"website"` (non-tableau), `null` ;
  - absence de fallback : manifeste avec `recommendation: { scope: "generalist", orientations: ["website"] }` et sans `supportedUsecase` ⇒ `supportedUsecase === ["ai_assistant"]` ;
  - `resolveTemplateSupportedUsecase` : manifeste legacy `{}`/`undefined` ⇒ `["ai_assistant"]` ; manifeste normalisé ⇒ copie.

#### A019 — Sélection Starter par défaut
- **Fichier** : `tests/default-starter-selection.test.ts`
- **Actions** :
  - ajouter `supportedUsecase` dans le helper fixture `template(...)` (paramètre optionnel avec défaut `["ai_assistant"]`) ;
  - conserver les cas existants ;
  - ajouter : Starter `["website"]` + orientation `website` ⇒ sélectionné ; Starter absent/`["ai_assistant"]` + `website` ⇒ `null` ; Starter `["website"]` + `assistant` ⇒ `null` ; appel sans usecase ⇒ comportement actuel.

#### A020 — Nouveau test sélection/filtre/brouillon
- **Fichier** : nouveau `tests/visual-template-usecase-selection.test.ts`
- **Cas** :
  - `usecaseForOrientation` : `website`, `assistant`, `business-monitoring`, `null` ;
  - `filterTemplatesForUsecase` : multi-versions (une version `website`, une `ai_assistant`) ⇒ seule la version site proposée pour `website` ; un template legacy sans champ n’apparaît pas pour `website` mais apparaît pour `assistant` ; `null` retourne tout ; immutabilité de l’entrée ;
  - `defaultStarterSelection` avec version Starter `website` / `ai_assistant` / désactivée / erreur ;
  - rendu SSR (`renderToStaticMarkup`) de `LinkChannelsFields` avec `usecaseFilter="website"` :
    - un template `website` apparaît dans les `<option>` ;
    - un template `ai_assistant` n’apparaît pas ;
    - l’option `value=""` « Affichage par défaut » (ou « — Défaut — ») est présente ;
    - avec `value.page.visualTemplate` pointant un template `ai_assistant` (brouillon repris), ce `value` est conservé dans l’option sélectionnée désactivée et l’option reste visible.
  - rendre `LinkChannelsFields` sans `usecaseFilter` (édition) ⇒ tous les templates présents.

#### A021 — Test catalogue, SDK et CLI
- **Fichier** : `tests/project-template-catalog.test.ts`
- **Actions** :
  - dans le test SDK/CLI, ajouter `supportedUsecase` aux métadonnées de `catalogManifest` / `defineManifest` et vérifier le round-trip `pack` (les deux CLI) ;
  - vérifier que `validate` refuse `supportedUsecase: []`, doublon et valeur inconnue (stderr contient `supportedUsecase`) ;
  - vérifier qu’un manifeste sans `supportedUsecase` reste valide.

#### A022 — Test SDK
- **Fichier** : `packages/template-sdk/tests/manifest.test.ts`
- **Cas** :
  - `defineManifest({ ...INPUT, supportedUsecase: ["website"] })` ⇒ `manifest.supportedUsecase` égal et gelé, l’entrée non mutée ;
  - `defineManifest(INPUT)` ⇒ pas de propriété `supportedUsecase`.

---

### Bloc 5 — Documentation et skills

#### A023 — `skills/onirtech-template-sdk/SKILL.md`
- Ajouter dans la section manifeste/recommandation un sous-bloc `supportedUsecase` (ADR-0209) :
  - nom exact camelCase, optionnel, tableau non vide sans doublon, 1 à 3 valeurs fermées `website | ai_assistant | observability` ;
  - absent ⇒ `["ai_assistant"]` ; **pas de fallback** vers `recommendation.orientations` ;
  - portée descriptive (aucune capacité/droit/preuve de compatibilité) ;
  - utile à la proposition en création manuelle par orientation (`website → website`, `assistant → ai_assistant`, `business-monitoring → observability`) ;
  - toute modification impose nouvelle version/package/réimportation.
- **Note** : le test `tests/template-skill-documentation.test.ts` rend la page skill depuis ce fichier ; exécuter ce test après édition.

#### A024 — `packages/template-sdk/README.md`
- Ajouter la section équivalente côté SDK (exemple JSON, défaut, valeurs fermées, pas de fallback, `defineManifest`).

#### A025 — `packages/create-onirtech-template/README.md`
- Ajouter la section équivalente côté générateur/CLI.

#### A026 — `template-kit/README.md`
- Ajouter la section équivalente côté template-kit/CLI.

#### A027 — `src/app/documentation/templates-visuels/page.tsx`
- Dans la section « Recommandation (facultative, ADR-0198) », ajouter un sous-bloc/paragraphe `supportedUsecase` (ADR-0209) avec exemple `"supportedUsecase": ["website"]`, la distinction avec `recommendation.orientations`, le défaut `ai_assistant` et la portée descriptive.

#### A028 — `src/app/documentation/sdk/page.tsx`
- Ajouter sur la section « Recommandation de templates (ADR-0198) » le champ `supportedUsecase` (même contenu, exemple JSON).

#### A029 — `docs/project-template-catalog.md`
- Ajouter une section « `supportedUsecase` (ADR-0209) » documentant :
  - champ distinct de `recommendation.orientations`, sans fallback ;
  - défaut `["ai_assistant"]` à la lecture/import ;
  - utilisation en création manuelle uniquement ;
  - dette de nettoyage ultérieure de `recommendation.orientations` assumée ;
  - maintien du manifeste legacy valide.

---

### Bloc 6 — Publication des trois templates site

#### A030 — Immersive : déclaration `website` + version `4.49.0`
- **Fichier** : `template-kit/template-immersive/onirtech.template.json` (dépôt `onir-cms`, branche `review/ui01-ui02` ou branche dédiée)
- **Actions atomiques** :
  - vérifier que `4.49.0` n’est pas déjà publiée (source et préprod : dernière `4.48.0`, import 2026-12-09) ;
  - ajouter `"supportedUsecase": ["website"]` au niveau racine du manifeste ;
  - passer `"version": "4.49.0"` en **dernier** changement de code (avant pack/validate réels).
- **Note** : ne pas modifier la SRI `ui.integrity` (entrée inchangée) ; ne pas réécrire `4.48.0`.

#### A031 — Immersive : tests, validate/pack, archive
- **Dépôt** : `template-kit`
- **Commandes de vérification** :
  - `npm run test:immersive --prefix template-kit`
  - copie jetable puis validation/empaquetage :
    - `rm -rf /tmp/opencode/immersive-gate`
    - `cp -a template-kit/template-immersive /tmp/opencode/immersive-gate`
    - `node template-kit/bin/onirtech-template.mjs validate /tmp/opencode/immersive-gate`
    - `node template-kit/bin/onirtech-template.mjs pack /tmp/opencode/immersive-gate`
  - vérifier la sortie `immersive@4.49.0 valide (web-component)` et l’archive `/tmp/opencode/immersive-gate/release/immersive-4.49.0.onirtech-template` (+ `.release.json`).
- **Livrable** : archive installable et SRI cohérente, tests immersifs verts.

#### A032 — Natural World : déclaration `website` + version `1.4.0`
- **Dépôt externe** : `/tmp/opencode/natural-world-template`
- **Fichier** : `src/manifest.mjs`
- **Actions** :
  - vérifier qu’aucune version `1.4.0` n’est publiée (source `1.3.0`, archive locale `1.3.0`, préprod `1.3.0`) ;
  - ajouter `supportedUsecase:['website']` dans l’objet `manifest` ;
  - passer `version:'1.4.0'` (build/générateur le propagera vers `onirtech.template.json`, SRI et `release/release.json`).
- **Livrable** : source manifeste `natural-world@1.4.0` avec `["website"]`.

#### A033 — Natural World : package.json
- **Fichier** : `/tmp/opencode/natural-world-template/package.json`
- **Élément** : `"version": "1.4.0"`.
- **Raison** : cohérence de version source (le pack utilise le manifeste, pas package.json, mais la version source doit rester alignée).

#### A034 — Natural World : test contrat
- **Fichier** : `/tmp/opencode/natural-world-template/tests/contract.test.mjs`
- **Élément** : ajouter assertion `assert.deepEqual(manifest.supportedUsecase, ['website']);` dans le test « Identité du template cohérente avec le Custom Element » (ou nouveau test nommé « Usage site déclaré ADR-0209 »).

#### A035 — Natural World : build, validate, pack, publication source et import
- **Dépôt externe** : `/tmp/opencode/natural-world-template`
- **Commandes** :
  - `npm run build` (exécute `tools/build-installable.mjs` : bundle `dist/index.js`, réécrit `onirtech.template.json` avec SRI et `release/release.json`) ;
  - `npm run validate` (`tools/validate-local.mjs` : id, version cohérente, SRI, réseau, taille manifeste) ;
  - `npm test` (`node --test tests/*.test.mjs`) ;
  - `npm run pack` (`tools/pack-installable.mjs` → `release/natural-world-1.4.0.onirtech-template`).
- **Publication** : commit + push sur `RINOHeinrich1/natural-world-template` (aligner `main` : le checkout local `31a60c0` est en avance d’un commit sur `origin/main` à `1.2.0`) avec la source `1.4.0` et l’archive `release/natural-world-1.4.0.onirtech-template`.
- **Import préprod** : importer l’archive `1.4.0` via panneau « Templates visuels » (super admin) ou `POST /api/visual-templates/import` (multipart champ `fichier`) ; vérifier que la version `1.3.0` reste installée et que `1.4.0` apparaît avec `supportedUsecase: ["website"]`.

#### A036 — Nutri Editorial : générateur (`1.7.0` + `website`)
- **Dépôt externe** : `/tmp/opencode/nutri-src`
- **Fichier** : `tools/generate_manifest.py`
- **Actions** :
  - vérifier qu’aucune version `1.7.0` n’est publiée (source `1.6.0` déjà en préprod, `1.5.0` sur `origin/main`) ;
  - remplacer `m['version']='1.6.0'` par `m['version']='1.7.0'` ;
  - ajouter `m['supportedUsecase']=['website']` après le chargement de `config/manifest-base.json` (avant écriture du manifeste généré).
- **Livrable** : générateur produisant `nutri-editorial@1.7.0` avec `supportedUsecase`.

#### A037 — Nutri Editorial : `config/manifest-base.json`
- **Fichier** : `/tmp/opencode/nutri-src/config/manifest-base.json`
- **Éléments** : `"version": "1.7.0"` et `"supportedUsecase": ["website"]` (alignement de la base avec le générateur).
- **Raison** : éviter deux sources divergentes ; le générateur écrase la version mais la base doit refléter la cible.

#### A038 — Nutri Editorial : `package.json`
- **Fichier** : `/tmp/opencode/nutri-src/package.json`
- **Élément** : `"version": "1.7.0"`.

#### A039 — Nutri Editorial : test manifeste
- **Fichier** : `/tmp/opencode/nutri-src/tests/manifest.test.mjs`
- **Actions** :
  - corriger l’assertion obsolète `assert.equal(m.version,'1.5.0')` en `assert.equal(m.version,'1.7.0')` ;
  - ajouter une assertion `assert.deepEqual(m.supportedUsecase,['website'])`.

#### A040 — Nutri Editorial : build, validate, pack, publication source et import
- **Dépôt externe** : `/tmp/opencode/nutri-src`
- **Commandes** :
  - `npm run build` (`python3 tools/generate_manifest.py && python3 tools/create_demo.py`) ;
  - `npm run validate` (`python3 tools/validate_local.py`) ;
  - `npm test` (`node --test tests/*.test.mjs`) ;
  - `npm run pack` (`python3 tools/pack.py` → `release/nutri-editorial-1.7.0.onirtech-template`).
- **Publication** : commit + push sur `anjary-05/onir-template-nutri-editorial` (aligner `main` : local `1023c56` en avance d’un commit sur `origin/main` à `1.5.0`) avec la source `1.7.0` et l’archive.
- **Import préprod** : importer `nutri-editorial-1.7.0.onirtech-template` via panneau/API ; vérifier que `1.6.0` reste installée et que `1.7.0` est visible avec `supportedUsecase: ["website"]`.

---

### Bloc 7 — E2E, enregistrement et vérification finale

#### A041 — Scénario E2E création manuelle
- **Fichier** : nouveau `tests/e2e/liens-manual-usecase.spec.ts`
- **Scénarios** :
  1. **create** — `/liens/nouveau?orientation=website` (avec templates `website` seedés/importés en base jetable : Immersive/Natural World/Nutri Editorial) :
     - le sélecteur « Modèle visuel » à l’étape 4 affiche « Affichage par défaut » + les templates `website` ;
     - un template sans `supportedUsecase` (ex. Starter/assistant) n’apparaît pas ;
     - aucun template n’est présélectionné si Starter n’est pas compatible.
  2. **create** — `/liens/nouveau?orientation=assistant` : seuls les templates `ai_assistant` (ou absence de champ) et le Starter par défaut compatible sont proposés ; un template `website` seul n’apparaît pas.
  3. **update** — brouillon repris avec un `visualTemplate` non compatible : la sélection reste affichée et conservée (option désactivée), sans être proposée comme nouveau choix.
  4. **keep** — `tests/e2e/project-creation-*.spec.ts` et `tests/e2e/project-template-catalog.spec.ts` inchangés : création IA non régressée.
- **Classement** : `create` (nouveaux scénarios), `keep` (création IA existante), `update` si un helper E2E de création manuelle existant doit être adapté (aucun constaté à date).
- **Commande** : `npm run test:e2e -- tests/e2e/liens-manual-usecase.spec.ts` (ou `E2E_BASE_URL` sur serveur jetable).

#### A042 — Enregistrement E2E (si outil disponible)
- Après sauvegarde du plan, enregistrer les scénarios du spec dans le référentiel E2E (`e2e_test_register`, `project=onir-cms`, `coveredProjects=[onir-cms]`), puis `e2e_test_link(taskId, e2eTestId, "covers", raison)` **uniquement si un taskId est fourni**. Si le MCP E2E n’est pas disponible dans la session, consigner « E2E à enregistrer ultérieurement » dans la synthèse.

#### A043 — Vérification finale et gate de sortie
- **Commandes principales dépôt** :
  - tests ciblés :
    `npx vitest run tests/visual-template-manifest.test.ts tests/default-starter-selection.test.ts tests/visual-template-usecase-selection.test.ts tests/project-template-catalog.test.ts tests/template-skill-documentation.test.ts`
  - SDK :
    `npm run verify --prefix packages/template-sdk` (typecheck + build + tests + size)
  - smoke CLI générateur :
    `npm run smoke --prefix packages/create-onirtech-template`
  - chaîne complète :
    `npm run typecheck && npm run lint && npm test && npm run build`
- **Vérifications fonctionnelles attendues** :
  1. Création manuelle `?orientation=website` : seuls les templates dont `supportedUsecase` contient `website` sont proposés (plus « Affichage par défaut ») ; avec les trois archives `4.49.0` / `1.4.0` / `1.7.0` importées en préprod, `Immersive`, `Natural World` et `Nutri Editorial` sont visibles.
  2. Création manuelle `?orientation=assistant` : seuls les templates `ai_assistant` (ou sans champ, défaut `ai_assistant`) sont proposés ; Starter est présélectionné s’il est compatible.
  3. Parcours libre `/liens/nouveau` : tous les templates restent proposés.
  4. Brouillon repris : un template sélectionné non compatible reste visible/conservé dans le brouillon.
  5. Édition (`ChatbotEditForm`, `LinkDisplaySettings`) : aucun filtrage ajouté.
  6. Création IA (`/projets/nouveau`) : comportement et tests inchangés (non-régression via `project-creation-*`, `project-template-catalog*`).
- **Critère de sortie** : toutes les suites/tests ciblés verts, typecheck/lint/build verts, les trois templates publiés avec de nouvelles versions et importés, aucun changement de schéma SQL, aucune réécriture de version publiée.

---

## Fichiers concernés

| Type | Fichiers |
|---|---|
| Modification (domaine) | `src/domain/entities/visual-template.ts` |
| Modification (SDK) | `packages/template-sdk/src/manifest.ts`, `packages/template-sdk/src/index.ts`, `packages/template-sdk/README.md`, `packages/template-sdk/tests/manifest.test.ts` |
| Modification (CLI/scaffold) | `packages/create-onirtech-template/tools/onirtech-template.mjs`, `packages/create-onirtech-template/README.md`, `template-kit/bin/onirtech-template.mjs`, `template-kit/scaffold/vanilla/onirtech.template.json`, `template-kit/README.md` |
| Modification (UI/options) | `src/components/links/types.ts`, `src/components/links/visual-template-selection.ts`, `src/components/links/LinkChannelsFields.tsx`, `src/components/links/ChatbotCreateForm.tsx`, `src/app/(fullscreen)/liens/chatbot-form-options.ts`, `src/app/(standalone)/liens/[id]/apercu/page.tsx` |
| Modification (docs) | `skills/onirtech-template-sdk/SKILL.md`, `src/app/documentation/templates-visuels/page.tsx`, `src/app/documentation/sdk/page.tsx`, `docs/project-template-catalog.md` |
| Création (test) | `tests/visual-template-usecase-selection.test.ts`, `tests/e2e/liens-manual-usecase.spec.ts` |
| Modification (tests) | `tests/visual-template-manifest.test.ts`, `tests/default-starter-selection.test.ts`, `tests/project-template-catalog.test.ts` |
| Modification (template Immersive) | `template-kit/template-immersive/onirtech.template.json` |
| Modification (dépôt Natural World) | `src/manifest.mjs`, `package.json`, `tests/contract.test.mjs`, artefacts `dist/`, `onirtech.template.json`, `release/` |
| Modification (dépôt Nutri Editorial) | `tools/generate_manifest.py`, `config/manifest-base.json`, `package.json`, `tests/manifest.test.mjs`, artefacts `onirtech.template.json`, `release/` |
| Aucune modification | création IA (`/projets/nouveau`, `project-creation`, `frame-project-brief`, `template-recommendations`), édition (`ChatbotEditForm`, `LinkDisplaySettings`), schéma SQL, `recommendation.orientations` |

---

## Livrables attendus

1. `TemplateManifest` + validation/normalisation `supportedUsecase` (`website | ai_assistant | observability`, défaut `["ai_assistant"]`, pas de fallback) et helper de lecture legacy.
2. SDK (`defineManifest` typé/gelé) et deux CLI (`validate`/`pack`) alignés, scaffold et READMEs à jour.
3. `VisualTemplateOption.versions[].supportedUsecase` exposé par `chatbot-form-options.ts` (et aperçu pour compilation), avec normalisation des anciens manifestes.
4. Filtrage création manuelle : `usecaseForOrientation`, `filterTemplatesForUsecase`, `defaultStarterSelection(..., usecase)`, `LinkChannelsFields` (option native conservée, sélection brouillon non compatible conservée/désactivée), `ChatbotCreateForm` (création uniquement).
5. Tests unitaires (domaine, sélection, SDK, CLI round-trip) + E2E création manuelle et non-régression création IA.
6. Trois archives publiées et importées : `immersive-4.49.0`, `natural-world-1.4.0`, `nutri-editorial-1.7.0`, chacune avec `"supportedUsecase": ["website"]` et versions antérieures intactes.
7. Documentation skill/SDK/pages/docs mise à jour (défaut, valeurs fermées, pas de fallback, portée descriptive, dette `recommendation.orientations`).

---

## Ordre & dépendances

```
A001 → A002 → A003
A001 → A004 → A005
A002 → A006 → A021
A002 → A007 → A021
A008 (indépendant, après A006/A007 pour cohérence doc)
A003 + A001 → A009 → A010 → A011
A009 → A012 → A013 → A014
A013 + A014 → A015
A015 + A014 → A016 → A017
A002 + A003 → A018
A014 → A019
A012 + A013 + A014 + A015 → A020
A004 + A005 → A022
A023..A029 (documentation, après A002/A004/A006/A007 ; A023 après le comportement figé)
A006 + A007 → A030 → A031
A006 + A007 → A032 → A033 → A034 → A035
A006 + A007 → A036 → A037 → A038 → A039 → A040
A015 + A016 + A017 → A041
A041 → A042
Tout → A043 (gate final)
```

**Sous-lot minimal de fusion principal dépôt** : `A001–A029` + `A030–A031` (Immersive est dans le dépôt `onir-cms`).
**Publication externe hors dépôt principal** : `A032–A035` (Natural World), `A036–A040` (Nutri Editorial), puis import préprod et `A041–A043`.

---

## Couverture des objectifs

| Exigence ADR-0209 | Étape(s) | Couvert ? |
|---|---|---|
| Champ manifeste exact `supportedUsecase`, optionnel, camelCase | A001, A002, A004, A008 | Oui |
| Valeurs fermées `website \| ai_assistant \| observability`, 1..3, sans doublon, vide/inconnu refusé | A002, A006, A007, A018, A021 | Oui |
| Absent ⇒ défaut `["ai_assistant"]` | A002, A003, A010, A011, A018, A020 | Oui |
| Aucun fallback vers `recommendation.orientations` | A002, A003, A018, A029 | Oui |
| Portée création manuelle uniquement (`/liens/nouveau`) ; IA inchangée | A015, A016, A017, A041, A043 | Oui |
| `website` ⇒ `website` ; `assistant` ⇒ `ai_assistant` ; `business-monitoring` ⇒ `observability` ; libre ⇒ toutes | A012, A013, A015, A020 | Oui |
| « Affichage par défaut » natif toujours disponible | A015, A020 | Oui |
| Default Starter auto-sélectionné seulement si compatible | A014, A016, A019, A020 | Oui |
| Template sélectionné dans brouillon repris conservé/visible même non compatible, non proposé | A015, A016, A020, A041 | Oui |
| Édition hors périmètre (pas de filtrage) | A015 (prop absente en édition), A020, A043 | Oui |
| SDK/types/`defineManifest` | A004, A005, A022, A024 | Oui |
| CLI validate/pack (deux outils) | A006, A007, A021 | Oui |
| Scaffold/exemples | A008 | Oui |
| Skills et documentation | A023–A029 | Oui |
| Tests nécessaires (domaine, UI pure, SDK, CLI, E2E) | A018–A022, A041, A042 | Oui |
| Immersive `supportedUsecase: ["website"]`, nouvelle version `4.49.0`, pack/import | A030, A031, A043 | Oui |
| Natural World `supportedUsecase: ["website"]`, nouvelle version `1.4.0`, pack/import | A032–A035, A043 | Oui |
| Nutri Editorial `supportedUsecase: ["website"]`, nouvelle version `1.7.0`, pack/import | A036–A040, A043 | Oui |
| Vérification réelle validate/pack des templates | A031, A035, A040 | Oui |
| Non-réécriture de versions publiées | A030 (4.48.0), A032 (1.3.0), A036 (1.6.0), A043 | Oui |
| Aucun changement de schéma SQL | A003 (normalisation lecture), A043 | Oui |

---

## Vérification de cohérence (Phases 6–7)

- **Cohérence intra-plan** : aucune action `supprimer` sur un élément créé/modifié ; aucun conflit `créer`+`renommer` ; chaque fichier n’a qu’une cible d’écriture claire.
- **Ordre** : `TemplateUsecase`/helper de lecture créés (A001–A003) avant consommation (A009–A017, A023–A029) ; SDK/CLI avant tests et templates (A021, A030–A040) ; UI avant E2E (A041).
- **Comportement par défaut** : absence de champ ⇒ `ai_assistant` partout (validation, lecture, options, filtre, Starter) ; aucun chemin ne lit `recommendation.orientations` pour la création manuelle.
- **Édition préservée** : `LinkChannelsFields` ne filtre que si `usecaseFilter` est fourni ; seuls `ChatbotCreateForm` (A016/A017) le fournit ; `ChatbotEditForm` et `LinkDisplaySettings` ne passent pas la prop.
- **Brouillon préservé** : `hydrateChatbotDraftState` garde le `visualTemplate` du brouillon ; `LinkChannelsFields` rend une option désactivée pour la sélection non compatible sans la retirer du `value`.
- **Immuabilité des versions** : les templates sont publiés via de nouveaux numéros (`4.49.0`, `1.4.0`, `1.7.0`) ; aucune modification d’archive/version déjà publiée.
- **Hors-périmètre respecté** : aucun fichier de la création IA ni de l’édition fonctionnelle n’est modifié (hors adaptation de type/options partagées A009–A011 qui ne filtrent pas).
- **Gate** : plan **Valid** (couverture 100 %, aucune contradiction non résolue, étapes atomiques avec fichier/élément/action).
- **Cohérence globale** : un seul plan (objectif unique, aucune séparation nécessaire) ; cohérence inter-plans N/A.

---

## Risques & points d’attention

1. **Manifestes legacy en base** : `visual-template-repository.ts:110` caste `row.manifest as TemplateManifest` sans revalidation. La normalisation **doit** passer par `resolveTemplateSupportedUsecase` dans A010/A011 (et non supposer que `supportedUsecase` existe). Ne pas modifier le schéma ni réécrire les versions existantes.
2. **Champ optionnel dans `TemplateManifest`** : garder `supportedUsecase?` optionnel pour ne pas casser `tests/fixtures/puzzle-v2-reference.ts` (`satisfies TemplateManifest`) ni les fixtures legacy ; la valeur normalisée est garantie par `validateTemplateManifest` à l’import et par le helper à la lecture.
3. **`LinkChannelsFields` en édition** : ne jamais activer le filtre par défaut ; la prop `usecaseFilter` doit rester optionnelle et n’être passée que depuis `ChatbotCreateForm` (vérifier `LinkDisplaySettings`/`ChatbotEditForm` après A015).
4. **Sélection brouillon non compatible** : ne pas filtrer les listes utilisées par `paramsSchemaForSelection`/`mergeParamsForSelection`/`widgetDisplayForSelection` (sinon les paramètres du template conservé seraient perdus) ; filtrer uniquement `selectableTemplates` pour les `<option>`.
5. **Starter** : par défaut Starter n’a pas `supportedUsecase` ⇒ traité `ai_assistant` ⇒ non présélectionné pour `website`/`business-monitoring`. C’est le comportement attendu par l’ADR.
6. **Immutabilité et versions cibles** : confirmer avant publication que `4.49.0`, `1.4.0`, `1.7.0` ne sont pas déjà publiées ; si une version existe, prendre la suivante (`4.49.1`/`1.4.1`/`1.7.1` ou mineure supérieure) sans réécrire l’existant.
7. **Dépôts externes** : Natural World (`31a60c0` en avance sur `origin/main` `1.2.0`) et Nutri (`1023c56` en avance sur `origin/main` `1.5.0`) ont des commits locaux non poussés ; publier la source alignée avant/avec l’archive. Le test Nutri `tests/manifest.test.mjs` assertait encore `1.5.0` (à corriger en A039).
8. **Outils de pack réels** : Immersive utilise `node template-kit/bin/onirtech-template.mjs validate|pack` sur **copie jetable** (le pack réécrit le manifeste/SRI et produit `release/<id>-<version>.onirtech-template`) ; Natural World utilise `npm run build && npm run validate && npm run pack` (`tools/build-installable.mjs`, `validate-local.mjs`, `pack-installable.mjs`) ; Nutri utilise `npm run build && npm run validate && npm run pack` (Python `generate_manifest.py`, `validate_local.py`, `pack.py`). Ne pas inventer d’autre commande.
9. **Test skill** : `tests/template-skill-documentation.test.ts` rend la page skill depuis `skills/onirtech-template-sdk/SKILL.md` ; exécuter ce test après A023.
10. **E2E** : les scénarios nécessitent des templates importés dans la base jetable ; à défaut de MCP E2E dans la session, laisser l’enregistrement en dette explicite (A042) sans bloquer le plan.
11. **Enregistrement du plan** : `plan_register` exige un `taskId` ; aucun `taskId` n’est fourni dans cette session. L’enregistrement Plan Manager est donc à effectuer dès qu’un `taskId` est disponible (`taskId` de l’orchestration).
