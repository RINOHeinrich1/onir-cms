# Plan atomique ADR-0212 — Collecte directe de fiches depuis un template, sans conversation IA

- **Date** : 2027-01-02
- **Base** : branche `review/ui01-ui02`, commit `aaeae0c6` (ADR-0212)
- **ADR de référence** : `docs/adr/0212-collecte-directe-fiches-templates-sans-ia.md`
- **ADR liés** : ADR-0026, ADR-0034, ADR-0082, ADR-0207, ADR-0210, ADR-0211
- **Dépôt** : `/tmp/opencode/onir-cms-ui01-ui02`
- **Objet** : permettre à un template de créer/valider directement une fiche via `ctx.actions.submitFiche` et une liaison de collecte explicite du backoffice, sans conversation, sans message et sans LLM, en réutilisant exactement le pipeline natif de fiches utilisé par la collecte IA.
- **Hors périmètre** : création par IA, nouveau modèle de stockage, nouvelles règles de sécurité/quotas/webhooks, nouveaux types d’événements, écriture directe du template en base/API interne, modifications des templates existants hors exemple/pilote.

---

## Principes directeurs

1. **Un seul pipeline métier** : validation, statuts, `shared`/`owner`, confidentialité, consentement, isolation multi-tenant, quotas et événements `fiche.*`/webhooks sont ceux déjà utilisés par la collecte IA.
2. **Le template gère le rendu** ; le cœur gère la validation, l’identité, la propriété et le stockage. Aucune logique métier dupliquée dans le template.
3. **La liaison de collecte du projet est la source de vérité** des fiches/champs exposés : le template ne choisit jamais un modèle ou un `ficheKey` hors binding.
4. **`modelForm` est indépendant de l’IA** : capacité `modelForm` valable sans `messages`, `ai_assistant` ou `aiEnabled`.
5. **Aucune conversation** n’est créée par la collecte directe ; `submitCollection` conversationnel reste compatible et peut partager le même use case interne.
6. **Aucun nouveau webhook** : les triggers existants (`fiche.validated`, etc.) partent après commit réussi via le mécanisme existant.
7. **Compatibilité** : les projets IA existants continuent d’utiliser leur configuration de collecte actuelle ; le binding explicite est additif et prioritaire lorsqu’il est défini.

---

## Tableau de synthèse

| ID | Action | Élément de code | Fichier | Livrable |
|---|---|---|---|---|
| A001 | Migration binding de collecte nullable | `collection_binding jsonb` sur `chat_links` | nouvelle migration `0199_link_collection_binding.sql` | Migration idempotente |
| A002 | Type/validation du binding | `LinkFicheCollectionBinding`, `validateFicheCollectionBinding` | `src/domain/entities/chat.ts` ou `src/domain/fiche-collection-binding.ts` | Schéma + parseur |
| A003 | Port/repository binding | mapping `collection_binding ↔ collectionBinding` (select/insert/update) | `src/application/ports/chat-link-repository.ts`, `src/infrastructure/db/chat-link-repository.ts` | Persistance complète |
| A004 | Use case d’enregistrement/lecture du binding | `updateLinkCollectionBinding`, `getLinkCollectionBinding` | `src/application/use-cases/links/manage-link-collection.ts` (nouveau) | API métier |
| A005 | Routes API backoffice binding | PATCH/GET binding projet | `src/app/api/links/[id]/collection/route.ts` | Endpoint protégé |
| A006 | Contexte template : binding prioritaire | `buildLinkContext` alimente `modelForm`/`collectionForm` depuis binding, fallback config IA legacy | `src/application/use-cases/visual-templates/link-template.ts` | Contexte découplé IA |
| A007 | Contrat d’action `submitFiche` | type `TemplateAction` + `parseTemplateAction` | `src/domain/template-contract.ts` | Action standard validée |
| A008 | Pont iframe | `submitFiche` dans `createIframeFrame` | `src/domain/iframe-frame.ts` | Action iframe |
| A009 | Action hôte sans conversation | `submitFiche` dans `TemplateHost` (sans `ensureConversation`) | `src/components/templates/TemplateHost.tsx` | Appel direct |
| A010 | Use case cœur de collecte directe | `submitLinkFiche` : résolution lien/binding → use case natif de fiche → événements | `src/application/use-cases/fiches-collecte/submit-link-fiche.ts` (nouveau) | Pipeline natif partagé |
| A011 | Parité IA : identité/propriété/événements | réutiliser résolution identité, `shared`/`owner`, consentement/confidentialité, événements webhooks | use cases fiche/chat/webhooks existants | Mêmes règles |
| A012 | Route hôte de collecte directe | POST `/api/chat/fiche-collection` (token/lien) sans conversation | `src/app/api/chat/fiche-collection/route.ts` | Endpoint direct |
| A013 | Types SDK `TemplateActions` | `submitFiche(payload): Promise<FicheSubmitResult>` | `packages/template-sdk/src/types.ts` | SDK aligné |
| A014 | Mock/test SDK | `submitFiche` dans `createMockContext`, valeurs de retour | `packages/template-sdk/src/testing/create-mock-context.ts` | Mock testable |
| A015 | Skills template | documenter `modelForm` sans IA, rendu template, `submitFiche`, erreurs, fichiers | `skills/onirtech-template-sdk/SKILL.md` | Skill à jour |
| A016 | Norme/README SDK | contrat d’action, payload, résultat, exemple formulaire autonome | `docs/templates-visuels/norme-v1.md`, `packages/template-sdk/README.md` | Docs à jour |
| A017 | UI backoffice « Collecte de fiches » | sélection modèle/champs, ordre, statut, `shared`/`owner`, webhooks existants | `src/components/links/LinkDisplaySettings.tsx` (ou panneau projet dédié) | Panneau de liaison |
| A018 | Sérialisation formulaire backoffice | charger/enregistrer binding, validation champs/modèle requis | composant panneau + `fetch /api/links/[id]/collection` | Édition binding |
| A019 | Validation d’activation | bloquer activation si binding incomplet ; aucun rôle d’`aiEnabled` | use case/API activation existant | Garde de complétude |
| A020 | Template d’exemple autonome | petit formulaire `modelForm` → `submitFiche` + états succès/erreurs | exemple SDK/template ou fixture de test | Preuve d’usage |
| A021 | Tests domaine/repository | validation binding, legacy null, mapping SQL | `tests/link-fiche-collection.test.ts` + tests repository | Socle couvert |
| A022 | Tests contexte/hôte | `modelForm` sans `aiEnabled=false`/`messages`, fallback config legacy | `tests/template-contract.test.ts`, tests link-template | Contexte couvert |
| A023 | Tests action/SDK/iframe | parse `submitFiche`, iframe, mock, types | `tests/template-contract.test.ts`, `tests/iframe-frame.test.ts`, SDK tests | Contrat couvert |
| A024 | Tests collecte directe | création fiche sans conversation, statut, `shared`/`owner`, identité, consentement, fichiers, webhooks | `tests/submit-link-fiche.test.ts`, tests webhooks | Parité prouvée |
| A025 | Tests API/E2E | site `aiEnabled=false` + formulaire → fiche stockée, aucun appel IA, aucun message | `tests/e2e/liens-manual-usecase.spec.ts` ou nouveau spec | Parcours prouvé |
| A026 | Non-régression IA/conversation | `submitCollection` conversationnel inchangé, création IA inchangée | tests existants + diff | Aucun impact IA |
| A027 | Gate principal | typecheck, lint, tests, build | dépôt | Vert |
| A028 | Gate SDK | `npm run verify --prefix packages/template-sdk`, smoke générateur | dépôt | Vert |
| A029 | Déploiement préprod + recette | migration 0199, binding, template site sans IA, fiche créée, webhook `fiche.validated` | préprod | Recette OK |

---

## Détail des étapes atomiques

### Bloc 1 — Binding de collecte projet

#### A001 — Migration `collection_binding`
- **Fichier** : `src/infrastructure/db/migrations/0199_link_collection_binding.sql`.
- **Éléments** :
  - `ALTER TABLE chat_links ADD COLUMN IF NOT EXISTS collection_binding jsonb;`
  - commentaire SQL : liaison explicite de collecte directe (ADR-0212), `NULL` = pas de binding, fallback historique IA inchangé ;
  - aucun backfill ; aucune colonne NOT NULL.
- **Livrable** : migration idempotente, compatible existant.

#### A002 — Domaine du binding
- **Fichier** : nouveau `src/domain/fiche-collection-binding.ts` (ou section dédiée de `src/domain/entities/chat.ts`).
- **Types** :
  - `LinkFicheCollectionBinding` : `{ fiches: LinkFicheCollectionTarget[]; ownership: "shared" | "owner" }` ;
  - `LinkFicheCollectionTarget` : `{ ficheKey: string; modelId?: string; label: string; fields: TemplateFormField[]; status?: "draft" | "validated" | ... (mêmes choix que la collecte existante) }` ;
  - réutiliser le type de descripteur de champs existant (`TemplateFormField` / définition de fiche) plutôt que créer un second schéma ;
  - `validateLinkFicheCollectionBinding(value: unknown)` : valide structure, `ficheKey` unique, labels non vides, champs uniques, types autorisés, propriété valide, champs fichiers autorisés si capacité `attachments` ;
  - parser tolérant à la lecture (binding invalide → `null`/erreur explicite sans casser le lien).
- **Livrable** : type + validation testable, aucune règle de sécurité nouvelle.

#### A003 — Port et repository
- **Fichiers** : `src/application/ports/chat-link-repository.ts`, `src/infrastructure/db/chat-link-repository.ts`.
- **Éléments** :
  - `ChatLinkRow.collection_binding: unknown` ;
  - `COLUMNS` inclut `collection_binding` ; `toEntity` mappe `collectionBinding` validé ;
  - `CreateChatLinkInput` accepte `collectionBinding?: LinkFicheCollectionBinding | null` (optionnel) ;
  - `updateDetails` accepte `collectionBinding` avec règle `undefined` = conserver l’existant ; INSERT/UPDATE ajoutent la colonne/paramètre ;
  - exposer `collectionBinding` dans `ChatLink` et les DTO de lecture utiles.
- **Livrable** : binding persisté/lu sans perte.

#### A004 — Use cases binding
- **Fichier** : nouveau `src/application/use-cases/links/manage-link-collection.ts`.
- **Éléments** :
  - `getLinkCollectionBinding(deps, actor, linkId)` (contrôle `links:list`/`links:update` selon convention) ;
  - `updateLinkCollectionBinding(deps, actor, linkId, source)` : valide via A002, vérifie l’organisation et les modèles de fiches/champs existants, enregistre ;
  - accepter `null` pour retirer le binding ;
  - ne jamais modifier `aiEnabled`, `projectOrientation` ni les réglages IA.
- **Livrable** : opérations métier prêtes pour l’API et les tests.

#### A005 — Route backoffice
- **Fichier** : `src/app/api/links/[id]/collection/route.ts`.
- **Éléments** :
  - `GET` : retourne binding (ou `null`) + capacités/modèles requis pour l’UI ;
  - `PATCH` : valide et enregistre binding via A004, renvoie erreurs de champs exploitables ;
  - réutiliser les contrôles d’accès/validation d’erreur existants (`actorCan`, `errorResponse`).
- **Livrable** : endpoint sécurisé aligné sur les routes `/api/links/[id]`.

---

### Bloc 2 — Contexte, contrat et hôte

#### A006 — Contexte template découplé de la config IA
- **Fichier** : `src/application/use-cases/visual-templates/link-template.ts`.
- **Éléments** :
  - si `link.collectionBinding` est présent : construire `modelForm` et `collectionForm` depuis ce binding, **même si `aiEnabled === false`, sans `messages` ni `ai_assistant`** ;
  - `modelForm` = champs du premier modèle cible ou du `ficheKey` actif ; `collectionForm.available=true` + `forms` peuplés depuis tous les modèles du binding ;
  - si `collectionBinding` est absent : conserver strictement le comportement historique (`configs.fiches` + `semi_heuristic`) pour la compatibilité IA ;
  - ne pas exiger `aiEnabled` ni `capabilities.messages` pour exposer `modelForm`/`collectionForm`, seulement la capacité `modelForm` déclarée.
- **Livrable** : template site sans IA reçoit ses champs de formulaire.

#### A007 — Contrat d’action `submitFiche`
- **Fichier** : `src/domain/template-contract.ts`.
- **Éléments** :
  - ajouter au type `TemplateAction` :
    `{ action: "submitFiche"; payload: { values: Record<string, unknown>; ficheKey?: string; ficheInstanceId?: string } }` ;
  - `parseTemplateAction` : même validation que `submitCollection` (objet non vide, clés/strings, limite de taille, `ficheKey` borné) ; refuser les types non conformes ;
  - ne pas modifier le contrat `submitCollection` existant.
- **Livrable** : action standard validée défensivement.

#### A008 — Pont iframe
- **Fichier** : `src/domain/iframe-frame.ts`.
- **Éléments** :
  - exposer `actions.submitFiche(payload)` dans le pont iframe (équivalent `submitCollection`) ;
  - le payload traverse le protocole existant sans fuite de secret ni de logique métier.
- **Livrable** : templates iframe peuvent appeler l’action.

#### A009 — `TemplateHost` sans conversation
- **Fichier** : `src/components/templates/TemplateHost.tsx`.
- **Éléments** :
  - ajouter `actions.submitFiche(payload)` :
    - **ne pas appeler `ensureConversation()`** et ne créer aucune conversation ;
    - appeler la route hôte `/api/chat/fiche-collection` avec le token/lien/canal courant (mêmes credentials de lien que le contexte hôte, jamais un `organizationId` fourni par le template) ;
    - transmettre `values`, `ficheKey`, `ficheInstanceId`, pièces jointes le cas échéant ;
    - retourner un résultat structuré (`{ ok, ficheId?, ficheInstanceId?, errors? }`) via la promesse d’action ; mettre à jour l’erreur affichée/states sans message assistant ;
  - `actions.submitCollection` reste inchangé et continue son flux conversationnel.
- **Livrable** : collecte directe sans création de conversation.

#### A010 — Use case cœur `submitLinkFiche`
- **Fichier** : nouveau `src/application/use-cases/fiches-collecte/submit-link-fiche.ts` (ou service partagé de la collecte existante).
- **Éléments** :
  - entrées : lien + organisation, canal, identité visiteur résolue par le mécanisme existant, binding, `ficheKey`, `values`, `ficheInstanceId?`, pièces jointes ;
  - vérifier que le lien est actif et que la collecte/binding est autorisé ; vérifier `ficheKey` appartient au binding (sinon erreur de validation) ;
  - construire la définition de fiche depuis le binding (champs exposés/types/requis), pas depuis un payload template arbitraire ;
  - appeler **le même chemin natif de création/validation de fiche** que la collecte IA (use case `createFiche`/helper de collecte conversationnelle, selon le statut configuré) ;
  - appliquer les règles existantes d’identité, `shared`/`owner`, consentement, confidentialité, isolation et quotas ;
  - enregistrer les événements de fiche et déclencher les webhooks existants après commit, exactement comme `finish-conversation`/`record-fiche-events` ;
  - retourner `{ ok, ficheId, ficheInstanceId?, errors? }` sans jamais créer de conversation.
- **Livrable** : un seul pipeline de stockage pour IA et formulaire direct.

#### A011 — Parité identité/propriété/webhooks
- **Fichiers** : use cases d’identité/accès existants, `record-fiche-events.ts`, `dispatch-fiche-events.ts`, `manage-fiche-status.ts` (réutilisation).
- **Éléments** :
  - réutiliser la résolution d’identité déjà appliquée à la collecte IA (anonyme/contact/interne/inscrit) et associer `owner` à l’utilisateur identifié ;
  - `shared` = fiche organisationnelle, sans propriétaire utilisateur, selon les règles existantes ;
  - ne pas inventer de webhook ni de statut : appeler les mêmes événements et mêmes règles de validation/commit ;
  - garantir qu’un échec de validation n’émet aucun événement et qu’un webhook part après commit seulement.
- **Livrable** : tests de parité avec la collecte IA.

#### A012 — Route hôte
- **Fichier** : `src/app/api/chat/fiche-collection/route.ts`.
- **Éléments** :
  - POST accepte token/lien, canal, `ficheKey`, `values`, `ficheInstanceId` (et références de pièces jointes) ;
  - résout le lien sans conversation, via le mécanisme d’accès lien existant ; refuse lien inactif/expiré/capacité `modelForm` absent ;
  - appelle `submitLinkFiche`, répond `{ ok, ficheId, ficheInstanceId?, errors? }` ou erreurs HTTP/validation conventionnelles ;
  - aucun champ `organizationId`/`ficheKey` libre non validé par le binding ; aucune dépendance à `aiEnabled`.
- **Livrable** : endpoint public de collecte directe réutilisant les conventions des routes chat.

---

### Bloc 3 — SDK, skills, documentation

#### A013 — SDK `submitFiche`
- **Fichier** : `packages/template-sdk/src/types.ts`.
- **Éléments** :
  - type `FicheSubmitResult = { ok: boolean; ficheId?: string; ficheInstanceId?: string; errors?: Record<string, string> | string[] }` (ou type existant équivalent) ;
  - `TemplateActions.submitFiche(payload): Promise<FicheSubmitResult>` ;
  - conserver `submitCollection` comme action conversationnelle ;
  - types `modelForm`/`collectionForm` inchangés mais documentés utilisables sans `messages`.
- **Livrable** : SDK expose l’action standard.

#### A014 — SDK mock/harness
- **Fichier** : `packages/template-sdk/src/testing/create-mock-context.ts`.
- **Éléments** :
  - ajouter `submitFiche` dans les actions mock (retour configurable, par défaut `{ ok: true, ficheId: "mock-fiche" }`) ;
  - permettre de tester erreurs de validation et absence de conversation ;
  - conserver `submitCollection` mock inchangé.
- **Livrable** : templates testables hors navigateur.

#### A015 — Skill template SDK
- **Fichier** : `skills/onirtech-template-sdk/SKILL.md`.
- **Éléments** :
  - section « Collecte directe de fiches (`modelForm` + `submitFiche`) » :
    - le template rend le formulaire, le cœur valide/stocke ;
    - `modelForm`/`collectionForm` disponibles sans IA, sans `messages`, sans `aiEnabled` ;
    - arbre d’action `submitFiche`, payload, résultat, erreurs de champ ;
    - ne jamais inventer `ficheKey`/champs hors ressource ;
    - fichiers via `attachFile`/`removeAttachment` ;
    - exemple minimal et règles `shared`/`owner` ;
    - tests vrai/faux succès, `aiEnabled=false`.
- **Livrable** : skill parfaitement documenté.

#### A016 — Documentation norme/SDK
- **Fichiers** : `docs/templates-visuels/norme-v1.md`, `packages/template-sdk/README.md`.
- **Éléments** :
  - ajouter `submitFiche` au tableau des actions et le résultat structuré ;
  - documenter la distinction `submitCollection` conversationnel vs `submitFiche` direct ;
  - exemple de formulaire autonome et mention que le stockage/validation/webhooks sont hôte ;
  - mettre à jour toute mention « modelForm nécessite une conversation » si présente.
- **Livrable** : norme et README alignés.

---

### Bloc 4 — Backoffice ONIR-CMS

#### A017 — Panneau « Collecte de fiches »
- **Fichier** : `src/components/links/LinkDisplaySettings.tsx` ou nouveau `LinkFicheCollectionSettings.tsx` monté dans les paramètres du projet.
- **Éléments** :
  - sélection d’un ou plusieurs modèles de fiches disponibles dans l’organisation ;
  - sélection/ordre des champs exposés avec libellé et requis (réutiliser `TemplateFormField` et sélecteurs existants) ;
  - choix du statut initial de la fiche et de la propriété `shared`/`owner` ;
  - rappel en lecture seule des webhooks existants du projet (`fiche.validated`, etc.) et des politiques d’identification/confidentialité déjà portées par le lien ;
  - aucun contrôle lié à `aiEnabled` ; afficher que la collecte est indépendante de l’assistant IA.
- **Livrable** : interface de liaison complète.

#### A018 — Chargement/sauvegarde du panneau
- **Fichiers** : panneau A017 + client API.
- **Éléments** :
  - charger le binding via `GET /api/links/[id]/collection` (ou inclure dans le loader du studio si le panneau est rendu côté serveur) ;
  - enregistrer via `PATCH /api/links/[id]/collection` ;
  - afficher erreurs de validation, sauvegarde réussie, état « aucun modèle sélectionné » ;
  - montrer un résumé (modèle(s), nombre de champs, propriété, statut) dans le studio.
- **Livrable** : binding éditable et relu.

#### A019 — Validation d’activation
- **Fichiers** : use case/API d’activation du lien existant + `manage-link-collection.ts`.
- **Éléments** :
  - si un binding de collecte est activé/requis, exiger au moins un modèle cible et un champ valide ;
  - ne pas exiger de binding si aucune collecte n’est configurée ;
  - ne jamais consulter `aiEnabled` pour cette validation ;
  - réutiliser les messages d’erreur conventionnels et la garde d’activation existante.
- **Livrable** : pas d’activation incohérente, pas de blocage IA.

#### A020 — Exemple/template autonome
- **Fichier** : exemple SDK ou fixture de template (`packages/template-sdk/examples/...` ou template pilote) + test.
- **Éléments** :
  - formulaire simple qui consomme `ctx.resources.modelForm` et appelle `ctx.actions.submitFiche` ;
  - états chargement/succès/erreurs de champs ;
  - fonctionne avec `ctx.aiEnabled=false` et sans `messages` ;
  - aucun code de stockage/validation dans le template.
- **Livrable** : exemple exécutable/testable.

---

### Bloc 5 — Tests et non-régression

#### A021 — Tests binding/repository
- **Fichiers** : `tests/link-fiche-collection.test.ts`, tests repository/migration si infrastructure.
- **Cas** : binding absent → `null` ; binding valide multi-fiches ; champs dupliqués/`ficheKey` dupliqué/invalide/`ownership` invalide refusés ; update `undefined` conserve, `null` retire ; aucune dérive de `aiEnabled`/`projectOrientation`.
- **Livrable** : tests verts.

#### A022 — Tests contexte/action
- **Fichiers** : `tests/template-contract.test.ts`, `tests/iframe-frame.test.ts`, tests `buildLinkContext`/link-template.
- **Cas** :
  - binding présent + `capabilities.modelForm` + `aiEnabled=false` + pas de `messages` ⇒ `modelForm`/`collectionForm` présents ;
  - binding absent ⇒ comportement historique IA inchangé ;
  - `parseTemplateAction({ action: "submitFiche", payload })` accepte/refuse comme `submitCollection` ;
  - iframe relaie `submitFiche` ;
  - `submitCollection` conversationnel reste compatible.
- **Livrable** : contrat/contexte couverts.

#### A023 — Tests SDK/documentation
- **Fichiers** : `packages/template-sdk/tests/**`, `tests/template-skill-documentation.test.ts`.
- **Cas** : type `submitFiche` exposé, mock retourne succès/erreur configurable, exemple du skill compile/est valide, aucune référence à `messages` obligatoire.
- **Livrable** : SDK/docs verts.

#### A024 — Tests collecte directe cœur
- **Fichiers** : nouveaux tests `tests/submit-link-fiche.test.ts`, tests webhooks/fiches existants.
- **Cas** :
  - création directe avec binding et `aiEnabled=false` sans conversation ;
  - `ficheKey` hors binding refusé ;
  - validation des champs/types/requis identique à la collecte IA ;
  - `shared` vs `owner` avec identité anonyme/contact/inscrite ; isolation organisation ;
  - consentement/confidentialité et pièces jointes ;
  - statut configuré et événements/webhooks existants (`fiche.validated`) émis après commit, aucun événement en cas d’échec ;
  - aucun appel LLM/conversation.
- **Livrable** : parité métier prouvée.

#### A025 — Tests API/E2E
- **Fichiers** : `tests/e2e/liens-manual-usecase.spec.ts` ou nouveau spec `template-fiche-collection.spec.ts`.
- **Scénario** : créer un site `aiEnabled=false` avec binding de collecte + template `modelForm`, soumettre le formulaire, vérifier fiche créée en base, bon propriétaire/statut, aucun message/conversation, webhook émis si configuré.
- **Livrable** : parcours réel couvert.

#### A026 — Non-régression IA/conversation
- **Actions** : exécuter les tests chat/collecte IA et vérifier que `submitCollection` conversationnel, `finish-conversation`, création IA et autres contrats restent inchangés ; vérifier diff limité au périmètre.
- **Livrable** : aucune régression.

#### A027 — Gate principal
- **Commandes** : `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`.
- **Critère** : zéro erreur, suite complète verte, build OK.

#### A028 — Gate SDK
- **Commandes** : `npm run verify --prefix packages/template-sdk`, `npm run smoke --prefix packages/create-onirtech-template`.
- **Critère** : SDK/générateur/modèles verts.

#### A029 — Déploiement préprod et recette
- **Actions** :
  - déployer `review/ui01-ui02` via Rapid Preprod ; vérifier migration `0199` et colonne `collection_binding` ;
  - configurer un binding de collecte sur un projet site sans IA ;
  - soumettre une fiche depuis un template `modelForm` et vérifier : fiche créée, aucune conversation/message, `aiEnabled` inchangé, statut/propriété/confidentialité corrects, webhook éventuel émis ;
  - vérifier `/api/health` et absence de régression sur un projet assistant existant.
- **Livrable** : préprod validée.

---

## Critères de sortie

- [ ] Un template avec `capabilities: ["modelForm"]` reçoit `modelForm`/`collectionForm` et peut appeler `submitFiche` sans conversation, sans IA, même avec `aiEnabled=false`.
- [ ] Le binding de collecte projet est persistant, validé et utilisé comme source unique des fiches/champs exposés.
- [ ] Le cœur appelle le même pipeline natif de fiches que la collecte IA : validation, statuts, `shared`/`owner`, identité, confidentialité, consentement, isolation, quotas et webhooks existants.
- [ ] `submitCollection` conversationnel, création IA et `onir.project-bundle` restent compatibles.
- [ ] SDK, skill template, norme/README et backoffice « Collecte de fiches » documentent et exposent le contrat.
- [ ] Tests, typecheck, lint, build, SDK verify et recette préprod verts.
