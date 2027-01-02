# Plan atomique ADR-0210 — Création manuelle de site avec IA optionnelle, `aiEnabled` et templates pilotes

- **Date** : 2027-01-02
- **Base** : branche `review/ui01-ui02`, commit `3c723e43` (« docs(adr): designate three website templates as aiEnabled pilots »)
- **ADR de référence** : `docs/adr/0210-creation-site-manuelle-sans-ia-optionnelle.md` (statut Proposé), complétée par ADR-0208 et ADR-0209
- **Dépôt principal** : `/tmp/opencode/onir-cms-ui01-ui02`
- **Dépôts externes concernés** :
  - Immersive : `template-kit/template-immersive` (dépôt `RINOHeinrich1/onir-cms`, dans ce dépôt)
  - Natural World : `/tmp/opencode/natural-world-template` (dépôt `RINOHeinrich1/natural-world-template`, version source `1.4.0`)
  - Nutri Editorial : `/tmp/opencode/nutri-src` (dépôt `anjary-05/onir-template-nutri-editorial`, version source `1.7.0`)
- **Objet** : rendre l’IA optionnelle et désactivée par défaut pour la création manuelle d’un site, exposer le booléen hôte `aiEnabled` dans le contexte des templates, permettre les templates site-only, réordonner le parcours site autour du template, de l’identification/confidentialité et des paramètres d’affichage/mappings, et adapter les trois templates pilotes pour masquer leur chat IA quand `ctx.aiEnabled === false`.
- **Hors périmètre** :
  - création par IA (`/projets/nouveau`, `project-creation`, `frame-project-brief`, `template-recommendations.ts`, `template-recommendation.ts`) ;
  - refonte du moteur de recommandations ou nettoyage de `recommendation.orientations` ;
  - réécriture d’une version de template déjà publiée ;
  - nouveau DSL, nouveau format de bundle majeur ou nouveau système de permissions ;
  - édition complète des projets existants hors studio d’affichage et hors bascule IA du backoffice.

---

## Principes directeurs

1. `aiEnabled` est un **paramètre d’exécution du projet/lien**, persisté en base, contrôlé par le backoffice, jamais un `param` de template.
2. Un site est créé avec `aiEnabled = false` par défaut. Un assistant est créé avec `aiEnabled = true` par défaut. Les lignes legacy sans colonne/valeur restent compatibles (`true`).
3. L’IA n’est **proposée** que si la version de template sélectionnée déclare `ai_assistant` dans `supportedUsecase` **et** possède la capacité runtime `messages`. Un template site-only (`supportedUsecase: ["website"]`, sans `messages`) est valide et n’affiche jamais d’UI IA.
4. Un site sans IA ne requiert ni fournisseur/modèle IA, ni mission IA, ni source conversationnelle, ni quota IA. Les réglages IA éventuellement saisis sont conservés si l’IA est désactivée, mais inactifs.
5. Le masquage par le template est une exigence UX ; l’hôte interdit aussi tout appel/action IA lorsque `ctx.aiEnabled === false`.
6. Le parcours manuel d’un site suit : titre → template → identification/confidentialité → IA optionnelle (si disponible) → paramètres d’affichage/mappings → création et redirection directe vers le studio « Paramètres d’affichage ». Les étapes IA, revue lourde et collecte inutile sont omises quand elles ne s’appliquent pas.
7. Les mappings dynamiques ne sont requis que si le template déclare les `dataContracts` correspondants ; un site statique n’a aucun modèle de fiches ni mapping imposé.
8. Les trois templates pilotes restent `supportedUsecase: ["website"]` dans ce lot ; leurs tests `aiEnabled: true` utilisent le mock/harness ou un futur template hybride.

---

## Tableau de synthèse des actions

| ID | Action | Élément de code | Fichier source | Fichier cible | Raison | Livrable attendu |
|---|---|---|---|---|---|---|
| A001 | Ajouter la colonne de persistance `ai_enabled` | migration SQL `ALTER TABLE chat_links ADD COLUMN IF NOT EXISTS ai_enabled boolean NOT NULL DEFAULT true` | nouvelle migration `0197_link_ai_enabled.sql` | même fichier | Persister le réglage backoffice, compatibilité legacy | Colonne et commentaire SQL |
| A002 | Ajouter le champ et le helper domaine | `ChatLink.aiEnabled?: boolean`, `resolveLinkAiEnabled(link): boolean` | `src/domain/entities/chat.ts` | même fichier | Source unique de vérité, compatibilité fixtures legacy | Type + helper exportés |
| A003 | Lire/écrire `ai_enabled` dans le repository | mapping `ai_enabled ↔ aiEnabled` (SELECT/INSERT/UPDATE) | `src/infrastructure/db/chat-link-repository.ts` | même fichier | Persistance complète | Champ mappé partout |
| A004 | Accepter/valider/persister `aiEnabled` à la création | `parseAiEnabled`, `createChatLinkForOrganization` | `src/application/use-cases/links/create-chat-link.ts` | même fichier | Défaut site false, validation IA seulement si activée | Payload créé avec `aiEnabled` |
| A005 | Accepter/mettre à jour `aiEnabled` en édition et l’exposer dans les DTO/API | `manage-chat-links.ts`, routes `/api/links` | `src/application/use-cases/links/manage-chat-links.ts`, `src/app/api/links/**` | mêmes fichiers | Bascule backoffice et lecture du réglage | Mise à jour + DTO/API |
| A006 | Exposer `aiEnabled` dans le contrat de contexte | `TemplateContextPayload.aiEnabled`, `BuildTemplateContextInput.aiEnabled` | `src/domain/template-contract.ts` | même fichier | Rendre le flag lisible par tous les templates | Contexte toujours booléen, messages vidés si false |
| A007 | Propager `aiEnabled` au rendu des liens | appel `buildTemplateContext({ aiEnabled: resolveLinkAiEnabled(link) })` | `src/application/use-cases/visual-templates/link-template.ts` | même fichier | Preview, embed, standalone et runtime reçoivent le flag | Contexte réel aligné |
| A008 | Ajouter `aiEnabled` au type SDK | `TemplateContext.aiEnabled: boolean` + commentaire de contrat | `packages/template-sdk/src/types.ts` | même fichier | Contrat template public | Type SDK aligné |
| A009 | Ajouter `aiEnabled` aux contextes mock/test | `createMockContext` (`default true`, surchargeable) | `packages/template-sdk/src/testing/create-mock-context.ts` | même fichier | Permettre les tests true/false des templates | Mock configurable |
| A010 | Tester persistance, contexte et défauts | tests migration/repository/context/create | `tests/**` (nouveaux tests ciblés) | — | Verrouiller défaut false site et legacy true | Tests verts |
| A011 | Exposer les capacités/modes du template aux options manuelles | `VisualTemplateOption.versions[].capabilities`, `identificationModes` | `src/components/links/types.ts`, `chatbot-form-options.ts`, `apercu/page.tsx` | mêmes fichiers | Décider IA disponible et modes d’identification réels | Options enrichies |
| A012 | Ajouter `aiEnabled` au brouillon manuel | propriété `aiEnabled`, défaut orientation, sérialisation/hydratation | `src/components/links/chatbot-draft-state.ts` | même fichier | Mémoriser le toggle sans casser les brouillons legacy | Draft state + défauts |
| A013 | Réordonner et conditionner les étapes site | `projectCreationStepIndices`, `projectCreationStepDetails`, helper IA | `src/components/links/project-creation-flow.ts` | même fichier | Parcours cible et omission des étapes IA/revue | Séquences site avec/sans IA |
| A014 | Gérer l’état IA et la disponibilité dans le formulaire | `aiEnabled`, `aiFeatureAvailable`, template sélectionné | `src/components/links/ChatbotCreateForm.tsx` | même fichier | IA optionnelle, conditionnée par template/capacités | Toggle et état cohérents |
| A015 | Rendre les validations/soumissions conditionnelles | `firstInvalidStep`, `config`, payload création | `src/components/links/ChatbotCreateForm.tsx` | même fichier | Aucun fournisseur/source/quota IA requis si false | Validation et payload site sans IA |
| A016 | Adapter le sélecteur de canaux/identification | prop `aiEnabled`/`aiAvailable`, masquer widget/chat, filtrer les modes | `src/components/links/LinkChannelsFields.tsx` | même fichier | Site-only et site sans IA sans UI IA | Contrôles conditionnels |
| A017 | Adapter la redirection post-création | redirection directe `/liens/{id}/apercu` sur paramètres d’affichage | `src/components/links/ChatbotCreatePage.tsx` / `ChatbotCreateForm.tsx` | mêmes fichiers | Éviter revue/étapes inutiles | Studio affichage direct |
| A018 | Mettre à jour les tests du parcours | `projectCreationStepIndices` website avec/sans IA | `tests/project-creation-flow.test.ts` | même fichier | Verrouiller le nouvel ordre | Tests unitaires |
| A019 | Mettre à jour les tests de brouillon | défauts/hydratation `aiEnabled` | `tests/chatbot-draft-state.test.ts` | même fichier | Compatibilité brouillons legacy | Tests unitaires |
| A020 | Tester les écrans site et hybride | rendu `ChatbotCreateForm`/`LinkChannelsFields` | `tests/project-creation-render.test.ts`, `tests/visual-template-usecase-selection.test.ts` | mêmes fichiers | IA absente pour site-only, toggle off par défaut, IA visible si activée | Tests SSR/React |
| A021 | Ajouter un test contrat de contexte | `buildTemplateContext` true/false, messages vidés si false | `tests/template-contract.test.ts` (ou fichier existant) | même fichier | Verrouiller la forme du contexte | Tests unitaires |
| A022 | Ajouter le scénario E2E site sans IA | création site avec template site-only | `tests/e2e/liens-manual-usecase.spec.ts` | même fichier | Vérifier l’expérience observable | Spec E2E |
| A023 | Garder les tests existants de création site verts | fixtures `aiEnabled`/capabilities, attentes de parcours | tests existants (`project-creation-*`, `project-entry-render.test.ts`) | mêmes fichiers | Non-régression | Suite ciblée verte |
| A024 | Interdire les appels IA sur lien désactivé | garde `!resolveLinkAiEnabled(link)` | `src/application/use-cases/chat/start-conversation.ts`, `send-message.ts`, `finish-conversation.ts` | mêmes fichiers | Sécurité : masquage template ne suffit pas | Erreur/aucun appel IA |
| A025 | Protéger les routes/actions de chat | propager la garde dans les routes chat/embed | `src/app/api/chat/**`, `src/app/api/embed/**` | mêmes fichiers | Aucun contournement HTTP | Réponses d’erreur cohérentes |
| A026 | Ne plus exiger la configuration IA quand false | saut `assertAssignableProvider`, quotas IA, sources IA | `src/application/use-cases/links/create-chat-link.ts`, `manage-chat-links.ts`, `chat/chat-link-quota.ts` | mêmes fichiers | Création/activation site sans IA | IA non requise |
| A027 | Conserver les réglages IA à la désactivation | ne pas effacer `aiProviderId/aiModel/quotas` lors d’un update `false` | `manage-chat-links.ts` | même fichier | Réactivation sans perte | Configuration conservée |
| A028 | Tester garde-fous serveur | création sans IA, chat refusé si false, bascule true/false | `tests/links-*.test.ts`, `tests/chat-*.test.ts` | mêmes fichiers | Sécurité et non-régression | Tests verts |
| A029 | Documenter `aiEnabled` dans le skill template | section contrat `ctx.aiEnabled`, exemple chat masqué, règles | `skills/onirtech-template-sdk/SKILL.md` | même fichier | Les agents créateurs de templates appliquent le contrat | Skill à jour |
| A030 | Documenter les défauts et impacts dans le skill projet | site `aiEnabled: false`, assistant `true`, bundle | `skills/onirtech-project-bundle/SKILL.md` | même fichier | Création de projet/bundle cohérente | Skill à jour |
| A031 | Porter `aiEnabled` dans le contrat/schéma de projet | champ additif `project.config.aiEnabled` + export/import | `src/domain/project-bundle/schema-v1.ts`, `contracts.ts`, `export-project-bundle.ts` | mêmes fichiers | Portabilité du réglage | Schéma + round-trip testés |
| A032 | Mettre à jour la documentation publique | templates visuels, SDK, README SDK | `src/app/documentation/templates-visuels/page.tsx`, `sdk/page.tsx`, `packages/template-sdk/README.md` | mêmes fichiers | Documentation parfaite du flag | Docs à jour |
| A033 | Tester SDK/contrat/bundle | types, mock, `aiEnabled` export/import | `packages/template-sdk/tests/**`, `tests/project-bundle-*.test.ts` | mêmes fichiers | Verrouiller SDK et bundle | Tests verts |
| A034 | Ajouter `aiEnabled` aux tests de templates pilotes | mocks/assertions true/false | tests des 3 templates | mêmes fichiers | Préparer les cobayes | Tests de base |
| A035 | Adapter Immersive au masquage IA | lecture `ctx.aiEnabled`, masquer chat/sas/actions IA si false | `template-kit/template-immersive/src/host/adapter.js`, `src/index.js`, `src/state/machine.js` | mêmes fichiers | Premier cobaye site | Rendu site sans IA |
| A036 | Versionner/empaqueter Immersive | `version: 4.50.0`, `supportedUsecase: ["website"]` | `template-kit/template-immersive/onirtech.template.json`, `release` | archive `immersive-4.50.0.onirtech-template` | Publier une nouvelle version immuable | Manifeste + archive validée |
| A037 | Adapter Natural World au masquage IA | `ctx.aiEnabled === false` masque chat, bouton flottant, CTA/menu chat | `/tmp/opencode/natural-world-template/src/ui.js` | même fichier | Deuxième cobaye site | Rendu statique sans chat |
| A038 | Versionner/tester/empaqueter Natural World | `1.5.0`, tests contrat/rendu true/false | `src/manifest.mjs`, `package.json`, `tests/contract.test.mjs` | archive `natural-world-1.5.0.onirtech-template` | Publier nouvelle version | Tests + archive |
| A039 | Adapter Nutri Editorial au masquage IA | `ctx.aiEnabled === false` masque panneau/floating/contact/actions chat | `/tmp/opencode/nutri-src/src/index.js` | même fichier | Troisième cobaye site | Rendu statique sans chat |
| A040 | Versionner/tester/empaqueter Nutri Editorial | `1.8.0`, tests manifeste/rendu true/false | `tools/generate_manifest.py`, `config/manifest-base.json`, `package.json`, `tests/manifest.test.mjs`, `tools/validate_local.py` | archive `nutri-editorial-1.8.0.onirtech-template` | Publier nouvelle version | Tests + archive |
| A041 | Tester les trois templates en true/false | tests de non-appel actions IA et chat masqué | tests Immersive/Natural/Nutri | mêmes fichiers | Prouver le comportement des cobayes | Tests verts |
| A042 | Committer/pousser les sources | commits main onir-cms, Natural World, Nutri Editorial | tous repos concernés | — | Traçabilité et publication | Commits poussés |
| A043 | Importer les trois versions en préprod | imports archives `4.50.0`, `1.5.0`, `1.8.0` | archive + API | base préprod | Templates disponibles en création | Versions importées vérifiées |
| A044 | Mettre à jour la doc skill/template testée | exemples de test `ctx.aiEnabled` true/false | `tests/template-skill-documentation.test.ts` | même fichier | Éviter dérive doc/code | Tests doc verts |
| A045 | Vérifier la non-régression création IA | aucun fichier `project-creation` modifié | diff + tests `template-recommendation` | — | Hors périmètre respecté | Aucun diff IA |
| A046 | Gate principal complet | typecheck, lint, tests, build | dépôt onir-cms | — | Qualité globale | Résultats verts |
| A047 | Gate SDK/outils/templates | `npm run verify` SDK, `npm run smoke` générateur, tests des 3 templates | dépôts concernés | — | Qualité outils/templates | Résultats verts |
| A048 | Déploiement préprod + vérification finale | workflow Rapid Preprod, import templates, smoke health, contrôle DB `aiEnabled` et `supportedUsecase` | préprod | — | Résultat attendu vérifié | Site sans IA créé, IA masquée sur cobayes |

---

## Détail des étapes atomiques

### Bloc 1 — Persistance et contexte hôte

#### A001 — Migration `chat_links.ai_enabled`
- **Fichier** : `src/infrastructure/db/migrations/0197_link_ai_enabled.sql` (nouveau, prochain numéro après `0196_project_spec_recovery.sql`).
- **Éléments** :
  - `ALTER TABLE chat_links ADD COLUMN IF NOT EXISTS ai_enabled boolean NOT NULL DEFAULT true;`
  - commentaire SQL : réglage backoffice, false par défaut pour les nouveaux sites côté création, true pour compatibilité lignes existantes.
  - aucune mise à jour destructive des lignes existantes ; aucun secret.
- **Livrable** : migration idempotente, exécutable en préprod sans downtime.

#### A002 — Domaine `ChatLink`
- **Fichier** : `src/domain/entities/chat.ts`.
- **Éléments** :
  - ajouter `aiEnabled?: boolean;` dans `ChatLink` (optionnel pour fixtures legacy) ;
  - exporter `export function resolveLinkAiEnabled(link: Pick<ChatLink, "aiEnabled">): boolean { return link.aiEnabled !== false; }` (ou signature équivalente) ;
  - commenter : false = aucune IA runtime, true = IA autorisée sous réserve des validations de contrat.
- **Raison** : source unique de vérité côté domaine, tout appel backend et template passe par le helper.

#### A003 — Repository `chat-link-repository.ts`
- **Fichier** : `src/infrastructure/db/chat-link-repository.ts`.
- **Éléments** :
  - SELECT : ajouter `ai_enabled` et mapper `aiEnabled: row.ai_enabled === true` ;
  - INSERT/UPDATE : accepter `aiEnabled` et écrire `ai_enabled` ;
  - garantir que les colonnes JSONB et canaux ne sont pas affectées ;
  - vérifier le port `src/application/ports/chat-link-repository.ts` si sa signature d’entrée de création/mise à jour doit exposer le champ.
- **Livrable** : toute lecture de lien retourne `aiEnabled`.

#### A004 — Création de lien avec `aiEnabled`
- **Fichier** : `src/application/use-cases/links/create-chat-link.ts`.
- **Éléments** :
  - parser `source.aiEnabled` : booléen strict ou absent ;
  - si absent et template sélectionné sans support IA (`supportedUsecase` sans `ai_assistant` ou sans capacité `messages`) ⇒ `false` ; sinon `true` (compatibilité API assistant) ;
  - si explicitement `true` : vérifier avant persistance que la version de template sélectionnée déclare `ai_assistant` **et** `messages` ; sinon `ValidationError` explicite ;
  - persister `aiEnabled` dans le lien ;
  - ne plus exiger fournisseur/modèle IA ni `assertAssignableProvider` quand `aiEnabled === false` ; ne pas créer d’affectation IA implicite.
- **Livrable** : création site sans IA possible ; création assistant existante préservée.

#### A005 — Mise à jour et API
- **Fichiers** : `src/application/use-cases/links/manage-chat-links.ts`, `src/app/api/links/route.ts`, `src/app/api/links/[id]/route.ts` (ou routes existantes équivalentes), DTO de liste des liens.
- **Éléments** :
  - accepter `aiEnabled` en update (booléen) ;
  - si bascule vers `true`, appliquer la même validation template `ai_assistant` + `messages` ;
  - si bascule vers `false`, conserver `aiProviderId`, `aiModel`, quotas et sources IA (aucun effacement) ;
  - exposer `aiEnabled` dans le DTO/API de lecture pour le backoffice et le studio ;
  - ne pas ajouter `aiEnabled` dans `params` du template.
- **Livrable** : bascule backoffice fonctionnelle et réversible sans perte de configuration.

#### A006 — Contexte de template hôte (`template-contract.ts`)
- **Fichier** : `src/domain/template-contract.ts`.
- **Éléments** :
  - ajouter `aiEnabled: boolean;` à `TemplateContextPayload` (documenté « réglage hôte, lecture seule ») ;
  - ajouter `aiEnabled?: boolean` à `BuildTemplateContextInput` ;
  - dans `buildTemplateContext`, produire toujours `aiEnabled: input.aiEnabled !== false` ;
  - si `aiEnabled === false`, forcer `state.messages = []` et `state.typing = false` (aucun message IA/aucune action de chat ne doit fuiter) ; conserver les capacités déclaratives pour que le template sache ce qu’il ne doit pas afficher ;
  - conserver `params`, `data`, `consent`, `theme`, `modelForm` inchangés.
- **Livrable** : contrat sérialisable, gelé selon les conventions existantes, testable.

#### A007 — Propagation dans `link-template.ts`
- **Fichiers** : `src/application/use-cases/visual-templates/link-template.ts`, éventuels builders de preview/embed utilisant `buildTemplateContext`.
- **Éléments** :
  - passer `aiEnabled: resolveLinkAiEnabled(link)` dans tous les appels `buildTemplateContext` ;
  - vérifier que preview studio, page publique, widget/embed et standalone partagent la même valeur ;
  - pour un lien legacy sans champ, `resolveLinkAiEnabled` retourne `true`.
- **Livrable** : aucun rendu de template sans le flag.

#### A008/A009 — SDK et mock
- **Fichiers** : `packages/template-sdk/src/types.ts`, `packages/template-sdk/src/testing/create-mock-context.ts`.
- **Éléments** :
  - `TemplateContext.aiEnabled: boolean;` documenté (contrôle hôte, jamais dans `params`) ;
  - `createMockContext` : `aiEnabled: true` par défaut pour compatibilité des exemples conversationnels, surchargeable via `overrides.aiEnabled = false` ;
  - vérifier les builders React/Vue (`react/context.ts`, `vue/context.ts`) s’ils créent un contexte partiel : conserver `aiEnabled` dans les types et transmissions.
- **Livrable** : SDK et harness exposent le flag.

#### A010 — Tests du socle
- **Nouveaux/étendus** : tests repository/migration si infrastructure, `tests/template-contract.test.ts`, `tests/link-ai-enabled.test.ts`.
- **Cas** :
  - lien sans champ legacy ⇒ `resolveLinkAiEnabled` true ;
  - création site explicite false ⇒ stocké false, aucun fournisseur requis ;
  - création avec template site-only et aucune valeur ⇒ default false ;
  - création avec template hybride + IA demandée true ⇒ true accepté ;
  - `aiEnabled=true` avec template site-only ou sans `messages` ⇒ refus ;
  - `buildTemplateContext({ aiEnabled: false })` expose false, messages vides, typing false ; true expose les messages ;
  - update false conserve provider/model/quotas.
- **Livrable** : tests unitaires verts.

---

### Bloc 2 — Création manuelle du site

#### A011 — Options template enrichies
- **Fichiers** : `src/components/links/types.ts`, `src/app/(fullscreen)/liens/chatbot-form-options.ts`, `src/app/(standalone)/liens/[id]/apercu/page.tsx`.
- **Éléments** :
  - ajouter `capabilities: string[]` et `identificationModes: TemplateIdentificationMode[]` (ou types équivalents) par version de `VisualTemplateOption` ;
  - les remplir depuis `version.manifest` (défauts existants : `identificationModes ?? ["contact", "anonymous"]`) ;
  - conserver `supportedUsecase` de ADR-0209 ;
  - mettre à jour les fixtures de tests qui construisent `VisualTemplateOption`.
- **But** : calculer `aiFeatureAvailable` et respecter les modes d’identification déclarés sans appeler le serveur.

#### A012 — Brouillon `aiEnabled`
- **Fichier** : `src/components/links/chatbot-draft-state.ts`.
- **Éléments** :
  - ajouter `aiEnabled: boolean` à `ChatbotDraftState` ;
  - défaut : `false` pour `projectOrientation === "website"`, `true` pour les autres orientations (compatibilité assistant/suivi) ; ne jamais déduire true d’un template non compatible ;
  - sérialisation : inclure `aiEnabled` ; hydratation : si absent d’un brouillon legacy, utiliser `fallback.aiEnabled` ; conserver une valeur explicitement enregistrée ;
  - ne pas changer les règles de `isChatbotDraftStateMeaningful` au-delà du nécessaire (un site vierge avec IA false reste non significatif).
- **Livrable** : état site sans IA par défaut, brouillons existants lisibles.

#### A013 — Parcours et étapes site
- **Fichier** : `src/components/links/project-creation-flow.ts`.
- **Éléments** :
  - définir un helper pur `siteCreationStepIndices(aiEnabled: boolean, aiSupported: boolean): number[]` ou enrichir `projectCreationStepIndices(orientation, mission, options?: { aiEnabled?: boolean; aiSupported?: boolean })` ;
  - ordre cible `website` avec IA : `[0, 4, 3, 2]` = titre → template/identification/confidentialité (section 4) → IA optionnelle (section 3) → paramètres d’affichage/mappings (section 2) ; sans IA : `[0, 4, 2]` ; si mission collect et nécessaire, conserver l’étape 1 selon les règles existantes mais ne jamais rendre l’IA obligatoire ;
  - supprimer l’étape 5 « Vérifier le projet » du parcours website (création directe depuis la dernière étape), ou la masquer explicitement pour website ;
  - renommer les détails website : section 4 « Template, identification et confidentialité », section 3 « Fonctionnalités IA » (si active), section 2 « Affichage et mappings » ;
  - `orientedDraftProgress` doit connaître `aiEnabled` et la compatibilité IA du template pour calculer le total/position ;
  - conserver les ordres assistant et suivi inchangés.
- **Livrable** : séquence cible testable et lisible par le wizard.

#### A014 — État IA et disponibilité dans `ChatbotCreateForm`
- **Fichier** : `src/components/links/ChatbotCreateForm.tsx`.
- **Éléments** :
  - ajouter state `aiEnabled` initialisé depuis `initial.aiEnabled` avec défaut `creationOrientation === "website" ? false : true` ;
  - dériver `selectedTemplateVersion` à partir de `channels.page.visualTemplate` et des `visualTemplates` ;
  - dériver `aiFeatureAvailable = selectedTemplateVersion !== null && selectedTemplateVersion.supportedUsecase.includes("ai_assistant") && selectedTemplateVersion.capabilities.includes("messages")` ;
  - si `!aiFeatureAvailable`, forcer `aiEnabled=false` (sans écraser un brouillon dont le template reste compatible ? : si brouillon explicite true mais template devenu incompatible, forcer false et afficher l’explication) ;
  - afficher l’interrupteur « Fonctionnalités IA » uniquement si `aiFeatureAvailable`, désactivé par défaut pour website ;
  - changer de template : recalculer `aiFeatureAvailable` et invalider proprement l’IA si incompatible ; ne pas supprimer les réglages IA conservés pour un brouillon.
- **Livrable** : décision IA pilotée par template + capacité réelle.

#### A015 — Validations et soumission conditionnelles
- **Fichier** : `src/components/links/ChatbotCreateForm.tsx` (+ `project-creation-flow.ts`).
- **Éléments** :
  - ne plus parcourir/vérifier les étapes IA (3) et de collecte inutiles quand `aiEnabled === false` ;
  - ne plus exiger fournisseur/modèle IA, mission IA, sources conversationnelles, quota IA quand false ;
  - si `aiEnabled === true`, conserver les validations IA existantes (mission, sources/collecte, fournisseur/modèle selon règles) ;
  - soumettre `aiEnabled` dans le payload `/api/links` ; quand false, ne pas envoyer de configuration IA requise (ou envoyer explicitement false sans fournisseur) ;
  - depuis la dernière étape active website, le bouton « Créer le projet » crée directement (pas de passage obligatoire par la revue) ;
  - rediriger après création vers `/liens/{id}/apercu` (paramètres d’affichage) pour website.
- **Livrable** : création site sans IA en 3–4 étapes, IA configurable seulement si activée.

#### A016 — Canaux et identification dans `LinkChannelsFields`
- **Fichier** : `src/components/links/LinkChannelsFields.tsx`.
- **Éléments** :
  - ajouter props `aiEnabled?: boolean` et `aiAvailable?: boolean` (ou objets équivalents) ;
  - si `aiAvailable === false` ou `aiEnabled === false` : masquer/désactiver le canal widget et les contrôles IA/chat ; conserver page + identification + confidentialité + template ;
  - filtrer les modes d’identification proposés avec `identificationModes` de la version de template sélectionnée ; garder `anonymous` par défaut et ne pas proposer `registered` si le template ne le déclare pas ;
  - en mode brouillon repris, conserver une sélection existante visible même si le template n’est plus compatible (même logique ADR-0209) ;
  - ne pas casser l’édition hors mode compact.
- **Livrable** : formulaire site sans chat/widget et identification alignée template.

#### A017 — Redirection et studio d’affichage
- **Fichiers** : `src/components/links/ChatbotCreatePage.tsx`, `src/components/links/ChatbotCreateForm.tsx`, `src/components/links/LinkDisplaySettings.tsx` (lecture/éventuel lien).
- **Éléments** :
  - pour website, rediriger après création vers `/liens/{id}/apercu` (déjà cible actuelle) en veillant à ce que la section « Paramètres d’affichage » soit accessible immédiatement ;
  - les paramètres du template et mappings dynamiques restent éditables dans le studio ; si le template a des contrats requis non résolus, l’activation doit rester bloquée (réutiliser readiness/validateurs natifs, pas de nouvelle règle) ;
  - aucune redirection vers un écran IA ou une revue vide.
- **Livrable** : expérience directe vers l’affichage.

#### A018 — Tests du parcours
- **Fichier** : `tests/project-creation-flow.test.ts`.
- **Cas** :
  - `website` sans IA : `[0, 4, 2]` ; avec IA disponible : `[0, 4, 3, 2]` ; IA non supportée : `[0, 4, 2]` ;
  - `aiSupported=false` ne doit jamais produire l’étape 3 ;
  - `orientedDraftProgress` avec `aiEnabled` et sans `aiEnabled` legacy ;
  - assistant/suivi inchangés.
- **Livrable** : tests déterministes des séquences.

#### A019 — Tests de brouillon
- **Fichier** : `tests/chatbot-draft-state.test.ts`.
- **Cas** : website default `aiEnabled=false`, assistant default true, hydratation d’un brouillon legacy sans `aiEnabled` sans perte, sérialisation stable, conservation d’un false explicite.
- **Livrable** : tests verts.

#### A020 — Tests de rendu site et hybride
- **Fichiers** : `tests/project-creation-render.test.ts`, `tests/visual-template-usecase-selection.test.ts` (+ nouveaux fixtures).
- **Cas** :
  - site avec template `supportedUsecase: ["website"]`, sans `messages` : pas d’interrupteur IA, pas d’étape IA, pas de widget ; titre/template/identification/confidentialité puis affichage/mappings puis création ;
  - site avec template hybride `["website","ai_assistant"]` + `messages` : interrupteur présent, désactivé par défaut ; sans activation, pas d’étape IA et payload `aiEnabled:false` ; activation affiche l’étape IA et exige les champs IA ; désactivation les masque ;
  - site sans template : aucun mapping obligatoire, aucune erreur de source, `anonymous` par défaut ;
  - après création website, redirection `/liens/[id]/apercu` et pas d’étape revue ;
  - identification proposée filtrée par `identificationModes`.
- **Livrable** : tests React/SSR verts.

#### A021 — Contrat de contexte testé
- **Fichier** : `tests/template-contract.test.ts` (ou test existant dédié).
- **Cas** : `ctx.aiEnabled` toujours booléen, messages vidés/typing false si false, données easer/layout inchangées, JSON sérialisable.
- **Livrable** : tests hôte verts.

#### A022 — E2E site sans IA
- **Fichier** : `tests/e2e/liens-manual-usecase.spec.ts` (étendre) ou nouveau spec `manual-site-no-ai.spec.ts`.
- **Scénario** : login fixture, création manuelle website, template site-only, vérifier absence de toggle IA/étape IA/widget, création, URL `/liens/[id]/apercu`, lien stocké avec `aiEnabled=false` ; variante hybride si fixture disponible : toggle visible désactivé, activation affiche étape IA.
- **Livrable** : spec gated/documenté.

#### A023 — Non-régression des fixtures/tests existants
- **Fichiers** : `tests/project-entry-render.test.ts`, `tests/project-creation-*.test.ts`, fixtures `VisualTemplateOption`, tests UI.
- **Actions** : ajouter les champs requis (`capabilities`, `identificationModes`, `aiEnabled`) aux fixtures ; mettre à jour uniquement les attentes devenues fausses (ordre website, absence de revue) sans affaiblir les invariants de sécurité ; lancer la suite ciblée.
- **Livrable** : tests existants verts.

---

### Bloc 3 — Garde-fous serveur et API

#### A024 — Garde runtime chat
- **Fichiers** : `src/application/use-cases/chat/start-conversation.ts`, `send-message.ts`, `finish-conversation.ts`, éventuellement `runtime-plan.ts` / `intent-analysis.ts`.
- **Éléments** :
  - ajouter un helper de garde `assertLinkAiEnabled(link)` / early return erreur lorsque `resolveLinkAiEnabled(link) === false` ;
  - aucune résolution de fournisseur/modèle, aucun appel IA, aucune consommation de quota IA, aucune création de message assistant lorsque false ;
  - ne pas supprimer ni modifier les réglages IA existants ;
  - les endpoints d’identité purement non-IA restent disponibles si nécessaires au template, mais aucune transition vers chat IA n’est permise.
- **Livrable** : sécurité côté serveur indépendante du template.

#### A025 — Routes chat/embed
- **Fichiers** : `src/app/api/chat/**`, `src/app/embed/**`, `src/app/api/embed/**` concernés.
- **Éléments** : propager/retourner une erreur contrôlée (400/409/403 selon convention existante) sans fuite technique ; aucun appel LLM ; vérifier que les pages publiques ne chargent pas de conversation IA quand false.
- **Livrable** : API protégée et cohérente.

#### A026 — Création/mise à jour sans IA
- **Fichiers** : `create-chat-link.ts`, `manage-chat-links.ts`, `chat-link-quota.ts`, routes API liens.
- **Éléments** :
  - sauter la validation fournisseur/modèle et les quotas IA si `aiEnabled === false` ;
  - sur création site avec template site-only, forcer/valider false ;
  - sur update toggle true, valider template + `messages` ; toggle false conserve tout ;
  - ne pas exiger de source d’information pour un site (déjà ADR-0208), ni de mission IA.
- **Livrable** : création/édition site sans IA robuste.

#### A027 — Tests serveur
- **Fichiers** : tests liens/chat/API.
- **Cas** : création site sans provider avec `aiEnabled:false` ; appel `startConversation`/`sendMessage` refusé sans appel provider ; assistant avec `aiEnabled:true` inchangé ; bascule false→true avec template incompatible refusée ; bascule true→false conserve provider/model/quotas ; template hybride + messages accepté.
- **Livrable** : tests serveur verts.

---

### Bloc 4 — SDK, skills et contrat projet

#### A028 — Skill template SDK
- **Fichier** : `skills/onirtech-template-sdk/SKILL.md`.
- **Éléments** :
  - documenter `ctx.aiEnabled` (booléen hôte, lecture seule, jamais dans `params`) ;
  - tableau des responsabilités : `supportedUsecase` (proposition), `capabilities` (capacité réelle), `aiEnabled` (activation backoffice) ;
  - exemple `renderChat` conditionnel `if (ctx.aiEnabled && hasCapability(ctx, "messages"))` et fallback site statique ;
  - règle : si false, ne pas appeler `submitIdentity`/`sendMessage`/`finish`, ne pas rendre chat/floating/CTA chat ;
  - tests attendus true/false et template site-only.
- **Livrable** : skill parfaitement documenté.

#### A029 — Skill projet
- **Fichier** : `skills/onirtech-project-bundle/SKILL.md`.
- **Éléments** :
  - site : `aiEnabled: false` par défaut, aucun provider/modèle/sources IA/quotas IA requis, IA optionnelle seulement si template hybride ;
  - assistant : `aiEnabled: true` par défaut ;
  - hybride : conserver `aiEnabled` dans le bundle et les réglages IA en cas de désactivation ;
  - exemples de projet site sans IA et assistant ; mis à jour sans changer le format majeur `onir.project-bundle` v1.
- **Livrable** : skill projet aligné.

#### A030 — Contrat/schéma projet
- **Fichiers** : `src/domain/project-bundle/schema-v1.ts`, `contracts.ts`, `export-project-bundle.ts`, éventuels parseurs/imports.
- **Éléments** :
  - ajouter `aiEnabled` de manière additive dans la configuration projet/`project.config` selon le schéma existant ; défaut documenté (false site, true assistant) ;
  - transport export/import sans perte ; aucun nouveau format majeur ;
  - tests de schéma/round-trip ; garantir que les bundles existants sans champ restent valides (valeur par défaut).
- **Livrable** : portabilité du réglage.

#### A031 — Documentation publique
- **Fichiers** : `src/app/documentation/templates-visuels/page.tsx`, `src/app/documentation/sdk/page.tsx`, `packages/template-sdk/README.md`, éventuellement `template-kit/README.md`.
- **Éléments** : documenter `ctx.aiEnabled`, exemples true/false, template site-only, distinction `supportedUsecase`/`capabilities`/`aiEnabled`.
- **Livrable** : docs utilisateurs/développeurs à jour.

#### A032 — Tests SDK/skill/bundle
- **Fichiers** : `packages/template-sdk/tests/**`, `tests/template-skill-documentation.test.ts`, tests project-bundle.
- **Cas** : `createMockContext({ aiEnabled:false })`, types compilent, exemples du skill valides, schéma bundle accepte/refuse correctement, export/import conserve `aiEnabled`.
- **Livrable** : tests verts.

---

### Bloc 5 — Templates pilotes

#### A033 — Immersive : masquage IA
- **Fichier(s)** : `template-kit/template-immersive/src/host/adapter.js`, `src/index.js`, `src/state/machine.js`, `src/ui/discussion.js` (selon point d’entrée réel).
- **Éléments** :
  - lire `ctx.aiEnabled !== false` dans l’adaptateur hôte ;
  - quand false : ne pas démarrer la phase identité/chat, masquer la salle de discussion, les contrôles d’entrée chat, les actions IA ; conserver la vue site/landing et les contenus statiques ;
  - ne jamais appeler `submitIdentity`, `sendMessage`, `finish` si false.
- **Livrable** : rendu site Immersive sans chat IA.

#### A034 — Immersive : version/package
- **Fichiers** : `template-kit/template-immersive/onirtech.template.json` (`version: 4.50.0`, garder `supportedUsecase: ["website"]`).
- **Actions** : tests Immersive true/false, `validate`, `pack` (archive `release/immersive-4.50.0.onirtech-template`), vérifier SRI.
- **Livrable** : archive valide et version immuable.

#### A035 — Natural World : masquage IA
- **Fichier** : `/tmp/opencode/natural-world-template/src/ui.js`.
- **Éléments** :
  - si `ctx.aiEnabled === false` : masquer la section conversation, le panneau de chat, le bouton flottant, les CTA/boutons de menu de type chat et les actions qui ouvrent le chat ; conserver hero, mission, bénéfices, impact, témoignages, footer, pages légales et navigation non-chat ;
  - le rendu ne doit pas appeler `submitIdentity`, `sendMessage`, `finish` ; les actions non-chat restent fonctionnelles ;
  - si true : comportement actuel conservé.
- **Livrable** : site Natural World statique sans chat.

#### A036 — Natural World : version/tests/package
- **Fichiers** : `src/manifest.mjs` (`1.5.0`), `package.json` (`1.5.0`), `tests/contract.test.mjs`, tests de rendu true/false.
- **Actions** : `npm run build`, `npm run validate`, `npm test`, `npm run pack` (archive `1.5.0`), commit/push.
- **Livrable** : source poussée, archive valide.

#### A037 — Nutri Editorial : masquage IA
- **Fichier** : `/tmp/opencode/nutri-src/src/index.js`.
- **Éléments** :
  - si `ctx.aiEnabled === false` : masquer panneau de chat, bouton flottant, bouton contact/island, actions de carte/menu/CTA qui ouvrent le chat ; conserver pages, navigation interne, vidéos et liens externes ;
  - ne pas appeler `submitIdentity`/`sendMessage`/`finish` si false ;
  - si true : comportement actuel conservé.
- **Livrable** : site Nutri sans chat IA.

#### A038 — Nutri Editorial : version/tests/package
- **Fichiers** : `tools/generate_manifest.py` (`1.8.0`), `config/manifest-base.json` (`1.8.0`), `package.json` (`1.8.0`), `tests/manifest.test.mjs`, `tools/validate_local.py`.
- **Actions** : `npm run build`, `npm run validate`, `npm test`, `npm run pack` (archive `1.8.0`), commit/push (token autorisé du dépôt).
- **Livrable** : source poussée, archive valide.

#### A039 — Tests des trois pilotes
- **Fichiers** : tests Immersive/Natural/Nutri.
- **Cas** : `aiEnabled:false` masque chat/entrées et n’appelle aucune action IA ; `aiEnabled:true` rend le chat/les actions comme avant ; contenu/navigation/identification inchangés ; le manifeste reste `supportedUsecase: ["website"]`.
- **Livrable** : preuve du comportement des cobayes.

#### A040 — Commits/push des templates
- **Actions** : Immersive dans `onir-cms` (même branche), Natural World et Nutri sur leurs dépôts respectifs (respecter l’identité/le token autorisé), tags/versions cohérents.
- **Livrable** : versions sources publiées.

#### A041 — Import préprod des templates
- **Actions** : importer les archives `4.50.0`, `1.5.0`, `1.8.0` via `/api/visual-templates/import`, vérifier les versions et les manifests en base (`supportedUsecase: ["website"]`), vérifier que les anciennes versions restent en place.
- **Livrable** : trois nouvelles versions disponibles en préprod.

---

### Bloc 6 — Vérifications et sortie

#### A042 — Documentation de test du skill
- **Fichier** : `tests/template-skill-documentation.test.ts` (ou équivalent).
- **Éléments** : vérifier que le snippet `ctx.aiEnabled` du skill est valide et compile / correspond au type SDK ; vérifier les exemples site-only et hybride.
- **Livrable** : tests documentation verts.

#### A043 — Non-régression création IA
- **Action** : vérifier le diff qu’aucun fichier du parcours IA (`/projets/nouveau`, `project-creation`, `template-recommendations`, `template-recommendation.ts`, `frame-project-brief.ts`) n’a été modifié ; exécuter les tests de recommandation existants.
- **Livrable** : création IA inchangée.

#### A044 — Gate principal onir-cms
- **Commandes** : `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`.
- **Critère** : zéro erreur ; tests ciblés et suite complète verts ; build production OK.

#### A045 — Gate SDK/outils/templates
- **Commandes** :
  - `npm run verify --prefix packages/template-sdk` ;
  - `npm run smoke --prefix packages/create-onirtech-template` ;
  - `npm run test:immersive --prefix template-kit` ;
  - `npm run validate && npm test && npm run pack` dans Natural World ;
  - `npm run build && npm run validate && npm test && npm run pack` dans Nutri Editorial.
- **Critère** : toutes les validations/archives/SRI verts.

#### A046 — Déploiement préprod et recette
- **Actions** :
  - déclencher Rapid Preprod sur `review/ui01-ui02` avec les tests ciblés ;
  - importer les trois archives après déploiement ;
  - vérifier `/api/health` ;
  - contrôler en base : `chat_links.ai_enabled`, migrations appliquées, versions templates importées ;
  - contrôle fonctionnel : `/liens/nouveau?orientation=website` ne propose que « Affichage par défaut », Immersive, Natural World, Nutri Editorial (versions `website`), aucun toggle IA pour ces templates site-only, aucune étape IA/widget, création avec `aiEnabled=false`, puis studio d’affichage ; chat masqué sur les trois templates pilotes quand `aiEnabled=false`.
- **Livrable** : préprod validée, résultat attendu démontré.

---

## Critères de sortie

- [ ] Un site manuel se crée sans fournisseur/modèle IA, sans source conversationnelle et sans quota IA, avec `aiEnabled=false` persisté.
- [ ] `TemplateContext` expose `aiEnabled: boolean` pour tous les rendus ; le SDK, le mock et les skills le documentent.
- [ ] Un template `supportedUsecase: ["website"]` sans `messages` est accepté et ne montre aucune UI IA.
- [ ] L’IA n’est proposée que si le template supporte `ai_assistant` + `messages` ; toggle désactivé par défaut pour un site.
- [ ] Le parcours site suit titre → template → identification/confidentialité → IA optionnelle → affichage/mappings → création/redirection studio.
- [ ] Aucun appel IA n’est possible côté serveur quand `aiEnabled=false` ; les réglages IA sont conservés si désactivés.
- [ ] Immersive `4.50.0`, Natural World `1.5.0` et Nutri Editorial `1.8.0` masquent leur chat quand `ctx.aiEnabled === false`, restent `supportedUsecase: ["website"]` et sont importés en préprod.
- [ ] La création IA et le contrat `onir.project-bundle` v1 restent compatibles (ajout additif seulement).
- [ ] Suites de tests, typecheck, lint, build et validations de templates vertes.
