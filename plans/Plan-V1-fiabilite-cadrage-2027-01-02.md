# Plan atomique V1 — Fiabilité du cadrage (T1 + T2 + T4)

- **Date** : 2027-01-02
- **Base prévue** : `56e09213fd9316c8cdd4194b84949817d520f29f` (HEAD L4)
- **Livraison** : V1 — cadrage cohérent, compréhensible et confirmable
- **Fondements** : ADR-0198, ADR-0206 (sections 11–14), ADR-0203/0204, audit I01/I03/I04/I05/I06/I08/I11/I12/I13/I14
- **Prérequis internes** : appliquer d'abord le plan T1
  `plans/Plan-T1-source-verite-decisions-2027-01-02.md` (sous-lot V1.1).
- **Hors périmètre V1** : T3 (réponses libres en patchs ciblés), T5 (extension des décisions
  métier), T6 (qualification globale), modification du contrat `onir.project-bundle` v1,
  migration SQL, refonte graphique, nouvel appel LLM dédié au dialogue.
- **Principe de sortie** : chaque sous-lot a ses tests métier + PostgreSQL ciblés avant
  le suivant ; la preuve finale V1 combine cadrage public administré, assistant natif,
  inscription registered, protections owner/registered/2FA et non-régression L1–L4.

## Principes directeurs V1

1. Les décisions structurées (`ProjectDecision[]`) sont la seule source de vérité ;
   `criteria` et le `ProjectSpec` sont des projections calculées et vérifiées.
2. Le domaine détermine les dépendances, la validité et la complétude.
3. Le LLM comprend, propose, interprète et dialogue ; il ne décide jamais seul de la
   complétude ni de la sécurité.
4. **Interdiction des heuristiques sémantiques** : le serveur ne doit jamais interpréter
   une intention ou une décision utilisateur à partir de règles heuristiques
   (expressions régulières, listes de mots-clés, conditions sur le texte libre,
   correspondances approximatives de libellés). Le LLM gère toujours la compréhension
   sémantique ; le serveur autoritaire valide uniquement les structures, codes,
   références, permissions et contrats natifs. Les contrôles de complétude et de
   cohérence portent sur les décisions structurées, jamais sur une lecture heuristique
   du texte utilisateur.
5. Une seule question présentée à la fois ; plusieurs paramètres peuvent être
   renseignés dans une même réponse libre, sans heuristique de découpage.
6. Compatibilité ancienne et contrat `onir.project-bundle` v1 préservés ; aucune
   migration SQL.

## Architecture cible V1

```
ProjectFramingDraft (décisions = source de vérité, criteria = projection)
  └─ resolveProjectDecisionState()              [T1 — domaine]
       └─ computeCreationReadiness()            [T2 — domaine, dérivé des validateurs natifs]
            ├─ missing[] / contradictions[] / optional[] / next
            ├─ canConfirm / canPrepare
            └─ actions[] (code → action métier structurée)
  ├─ parse/frame/select/answer/createRevision/confirm → même validateur [T1/T2]
  ├─ publicState.readiness → Wizard + GuidedPanel      [T2 — UI = serveur]
  └─ decisionSpecMismatches(ProjectSpec, framing)      [T1 — couverture]
```

---

## Sous-lot V1.1 — T1 : source de vérité des décisions (détail dans le plan T1)

Étapes atomiques reprises du plan T1, dans l'ordre :

1. **V1.1.1 — Domaine** `creation-decisions.ts` : `resolveProjectDecisionState`,
   `materializeIdentificationDecisions`, `decisionErrors` unique ; suppression de la
   logique dupliquée de `confirmationDecisionErrors` (wrapper).
2. **V1.1.2 — Normalisation** `brief-framing.ts` : décision d'identification
   autoritaire, `criteria` dérivé, contradiction rejetée, fallback lecture legacy.
3. **V1.1.3 — Gardes mutations** `project-creation-revisions.ts` : validation des
   dépendances après proposition, `merge` d'option, réponse libre et dans
   `createNextRevision` ; `confirmProjectCreationRevision` réutilise le même validateur.
4. **V1.1.4 — Parité ProjectSpec** `decision-spec-parity.ts` + intégration dans
   `generate-project-spec.ts`/`spec-coverage.ts` : comparaison des canaux, registration,
   profileModelRef et ownershipPolicy assemblés aux décisions ; mismatch bloquant.

Tests du sous-lot : `tests/project-decision-source-of-truth.test.ts`,
`tests/project-decision-spec-parity.test.ts` + R1/D2/D3 concernés.

Critère de sortie V1.1 : aucun nouveau parcours ne peut persister une révision ou un
spec contredisant une décision ; les anciennes révisions restent lisibles.

---

## Sous-lot V1.2 — T4 : backoffice central et collecte unifiée (I01, I11)

### V1.2.1 — Clarifier le rôle du backoffice ONIR-CMS dans les instructions

Fichiers :
- `docs/adr/0206-creation-conversationnelle-progressive.md` (nouvelle section 15
  « Backoffice central et collecte unique », statut inchangé)
- `src/domain/project-bundle/guided-creation.ts` (`GUIDED_INSTRUCTIONS`)
- `src/domain/project-bundle/creation-capabilities.ts`
  (`CREATION_CAPABILITY_INSTRUCTIONS`)
- `src/application/use-cases/project-bundle/frame-project-brief.ts` (prompt système)
- `src/application/use-cases/project-bundle/project-creation-revisions.ts`
  (`ANSWER_SYSTEM_PROMPT`)

Contenu exact :
1. Distinguer explicitement :
   - administration centrale d’ONIR-CMS (backoffice) = gestion des fiches/modèles par
     l’équipe autorisée ; ne nécessite ni compte visiteur public ni modèle `owner` ;
   - espace public/visiteur = consultation/collecte sans propriété individuelle ;
   - espace individuel `owner` uniquement si l’utilisateur demande que chaque personne
     possède ses propres fiches.
2. Règle métier : « Un catalogue administré par l’entreprise dans le backoffice reste
   `shared` et peut être affiché publiquement ; ne propose `owner` que sur demande
   explicite de données propres à chaque utilisateur. »
3. Règle pour la collecte : une seule intention fonctionnelle de collecte, canal
   (formulaire natif `modelForm` ou conversation `messages`), destination (`data_collection`
   / `lead_capture` legacy) et champs choisis ; ne jamais exiger deux fois.
4. Ne pas imposer puis créer `owner` + registered + profil par défaut pour un site public.

Tests :
- `tests/project-creation-capabilities.test.ts` : cas « site vitrine catalogue
  formations administré » → décision `shared`, aucun `owner_required`, aucun profil
  inutile ; cas « demandes propres à chaque client » → `owner` seulement avec
  identification/registration/profile cohérents.
- `tests/project-guided-creation.test.ts` / `tests/integration/project-brief-framing.test.ts` :
  fixture A2DM publique produit `shared` et se confirme sans le blocage
  `owner_requires_registered_page`.

### V1.2.2 — Unifier `lead_capture` et `data_collection`

Fichiers :
- `src/domain/project-bundle/creation-capabilities.ts`
- `src/domain/project-bundle/creation-rendering.ts`
- `src/domain/project-bundle/spec-coverage.ts`
- `src/domain/project-bundle/brief-framing.ts` (adaptation/normalisation)

Actions atomiques :
1. Ajouter dans `creation-capabilities.ts` :
   - `isCollectionCapability(capability)` (accepte `lead_capture` et `data_collection`) ;
   - `canonicalCapability(capability)` retourne `data_collection` pour les deux alias ;
   - `canonicalCapabilities(capabilities)` déduplique selon `canonicalCapability` ;
   - conserver les deux valeurs dans `PROJECT_BRIEF_CAPABILITIES` pour la lecture des
     anciennes demandes/révisions.
2. Dans `parseProjectFramingOutput`/`adaptCreationCapabilities` :
   - conserver le brief brut lisible (`requestedCapabilities` d’origine ou normalisé
     documenté) mais exposer une capability fonctionnelle unique pour les critères et
     la couverture ;
   - ne jamais exiger `modelForm` pour une collecte conversationnelle (`messages` +
     `assistant/public_chat`, sans formulaire visuel) ;
   - si formulaire visuel explicitement demandé, exiger `modelForm` une seule fois.
3. Dans `creation-rendering.ts` : remplacer les branches dupliquées par
   `isCollectionCapability` ; un seul motif de capacité.
4. Dans `spec-coverage.ts` :
   - itérer sur `canonicalCapabilities(requestedCapabilities)` (ou équivalent) pour
     n’émettre qu’une obligation et un seul diagnostic de collecte ;
   - `evidence.capability` utilise la capacité canonique (ex. `data_collection`) ;
     conserver le libellé legacy dans les réponses `ProjectFramingResult` si nécessaire
     pour compatibilité, sans double comptage ;
   - `lead_capture`/`data_collection` gardent le même `resourceRefs` de destination.
5. Mettre à jour les tests existants qui attendent deux entrées `lead_capture` et
   `data_collection` : vérifier une seule obligation canonique + conservation des deux
   alias dans le brief si requis.

Tests V1.2.2 :
- `tests/project-spec-coverage.test.ts` : brief avec les deux alias → une seule
  capacité/diagnostic/evidence ; conversation sans `modelForm` OK ; formulaire explicite
  sans `modelForm` bloqué une seule fois ; `registered_users`/owner/2FA non régressés.
- `tests/project-creation-capabilities.test.ts` : compatibilité `isCollectionCapability`
  et legacy.

Critère de sortie V1.2 : aucun owner inutile sur catalogue public ; une seule
obligation/diagnostic de collecte ; anciens briefs lisibles.

---

## Sous-lot V1.3 — T2 : référentiel des composants et complétude serveur (I03, I04, I13, I14)

### V1.3.1 — Référentiel mince dérivé des validateurs natifs

Nouveau fichier : `src/domain/project-bundle/creation-requirements.ts` (domaine pur).

Contenu :
1. Types :
   ```ts
   type CreationRequirement = {
     id: string; // ex: identification.page
     kind: "decision" | "question" | "selection" | "deferred_acceptance";
     requiredWhen: (state: ProjectDecisionState, framing: ProjectFramingResult) => boolean;
     satisfiedBy: (state, framing) => boolean;
     actionCode: string; // ex: decision.set_identification_mode
     legacyErrorCodes: readonly string[]; // codes techniques existants
   };
   ```
2. Les règles `requiredWhen`/`satisfiedBy` ne lisent jamais le texte libre ni des motifs
   linguistiques : elles évaluent uniquement les décisions structurées, critères dérivés
   et contrats/validateurs natifs. Toute compréhension d’une demande utilisateur reste
   du ressort du LLM (voir principe 4).
3. Registre V1 limité aux décisions de cadrage et à leurs dépendances (pas de
   duplication des validateurs de spec) :
   - `identification.page` : satisfaite par décision `set_identification_mode` page
     (ou fallback legacy en lecture) ;
   - `identification.widget` si widget actif (selon critères/décisions) ;
   - `ownership.<modelRef>` pour chaque `resourceIntent.kind="model"` ;
   - `registration.policy` si `owner` ou page `registered` ;
   - `profile.model` si `owner` ou page `registered` ;
   - `profile.shared` (contrainte) ;
   - `deferred.acceptance` si `feasibility === "partial"` (acceptation explicite à la
     confirmation, pas une décision de cadrage) ;
   - `questions.open` si `openQuestions.length > 0`.
   `satisfiedBy` et `requiredWhen` **appellent** `resolveProjectDecisionState`/les
   validateurs natifs ; aucune règle métier recopiée en parallèle.
4. Fonction `computeCreationReadiness(framing, resourceIntents, options)` retourne :
   ```ts
   {
     status: "described" | "needs_information" | "contradiction" | "ready_to_confirm"
              | "confirmed" | "ready_to_prepare" | "blocked",
     missing: RequirementGap[],       // slots obligatoires non renseignés
     contradictions: RequirementGap[], // erreurs de dépendance centralisées
     optional: RequirementGap[],       // personnalisations facultatives non bloquantes
     openQuestions: number,
     requiresDeferredAcceptance: boolean,
     canConfirm: boolean,
     canPrepare: boolean,
     next: RequirementGap | null,      // une seule prochaine information utile
     actions: RequirementAction[]      // action structurée par code, sans texte sauvage
   }
   ```
   - `canConfirm` = aucune contradiction + aucun openQuestion + aucune `missing`
     obligatoire + (partial ? acceptation différée faite au moment confirmation) +
     feasibility ≠ unsupported ;
   - `canPrepare` = `canConfirm` et révision confirmée (paramètres facultatifs non
     bloquants) ;
   - `next` choisit une seule cible (ordre stable : contradictions, questions, puis
     slots obligatoires) ;
   - `optional` n’entre jamais dans `canConfirm`/`canPrepare` ni dans les erreurs.

Tests unitaires (`tests/project-creation-readiness.test.ts`) :
- révision vide → `needs_information`, `missing` contient identification/ownership,
  `canConfirm=false`, `next` unique ;
- `owner + anonymous` → `contradiction` sur `owner_requires_registered_page`, `canConfirm=false` ;
- `owner + registered + registration + profil shared` → `canConfirm=true`,
  `contradictions=[]` ;
- `feasibility partial` sans acceptation → `requiresDeferredAcceptance=true`,
  `canConfirm=false` jusqu’à acceptation ;
- personnalisations optionnelles absentes → `canConfirm=true`, `optional` non vide ;
- `next` est déterministe et unique (une seule question/slot à la fois).

### V1.3.2 — Intégrer la complétude au cadrage et au publicState

Fichiers :
- `src/application/use-cases/project-bundle/project-creation-revisions.ts`
- `src/application/use-cases/project-creation/project-creation-orchestrator.ts`
- `src/application/use-cases/project-bundle/frame-project-brief.ts` (réparation)

Actions :
1. Dans `frameProjectBrief` et les chemins `answer`/`select` :
   - après parse/normalisation T1, appeler `computeCreationReadiness` ;
   - si `contradictions` non vides ou `missing` obligatoires issus d'une proposition
     LLM, les ajouter aux erreurs de parse/réparation (`decision.*`) pour que la
     boucle existante (maxAttempts, budget D1) corrige sans créer de révision
     incohérente ; les réponses structurées suivent la même règle via T1 ;
   - conserver le **fallback legacy** pour les révisions déjà stockées : une ancienne
     révision peut être chargée avec ses erreurs visibles, mais aucune nouvelle
     confirmation ne peut contourner `readiness`.
2. `ProjectCreationPublicState` : ajouter
   `readiness: CreationReadiness` (projection publique minimale : `status`, `canConfirm`,
   `canPrepare`, `missing[]`/`contradictions[]` avec codes/actions, `next`, `optional`
   sans identifiants natifs) calculée dans `publicState` depuis la révision courante.
   Aucune donnée privée/spec brute.
3. `confirmProjectCreationRevision` :
   - utiliser `computeCreationReadiness` (ou `resolveProjectDecisionState` identique)
     comme unique garde ; refuser si `canConfirm=false` ;
   - construire l'erreur utilisateur via V1.3.3 (pas de codes bruts).
4. `getProjectCreation`/routes renvoient `readiness` avec l'état ; aucun nouvel appel IA.

Tests intégration :
- `tests/integration/project-brief-framing.test.ts` : A2DM/public catalogue produit
  readiness `ready_to_confirm` sans owner ; A2DM owner+anonymous → contradiction
  immédiate/après réparation ;
- `tests/integration/project-r1-scenarios.test.ts` : `getProjectCreation` expose
  `readiness` cohérent après chaque étape ; confirmation utilise la même règle ;
- `tests/project-guided-creation.test.ts` : UI lit `readiness`.

### V1.3.3 — Erreurs compréhensibles → actions conversationnelles (I13, I14)

Nouveau fichier : `src/application/use-cases/project-creation/decision-guidance.ts`
(ou extension de `review-guidance.ts` si le périmètre le permet ; ne pas mélanger les
codes de plan natif et les codes de décisions).

Actions :
1. Table fermée code technique → `{ title, message, actions[] }` pour :
   - `decision.owner_requires_registered_page` → explication « vos fiches seraient
     privées par utilisateur ; ce site est public » + actions structurées :
     « Garder le catalogue public (partagé) » / « Créer un espace inscrit » ;
   - `decision.registration_missing` → « définir l’approbation/2FA » ;
   - `decision.profile_missing` / `decision.profile_not_shared` → « choisir le modèle
     de profil partagé » ;
   - `decision.ownership_missing` → « attribuer un propriétaire au modèle » ;
   - `decision.conflict`, `decision.model_ref.unknown`, `decision.profile_owner` ;
   - codes de readiness (`requirement.identification`, `requirement.ownership`, ...).
2. Chaque action porte un code structuré (jamais une phrase interprétée par le
   serveur) réutilisable par les routes/UI (`set_decision` via question/option ou
   `@project`).
3. `confirmProjectCreationRevision` lève une erreur métier stable (message de guidance
   sans `decision.*` brut) ; les codes techniques restent dans `deps.observe` et le
   journal, jamais dans le message utilisateur.
4. Le wizard (`ProjectCreationWizard.tsx`) et `GuidedPanel.tsx` :
   - remplacer `canConfirm` local (`openQuestions.length===0 && partialAccepted`) par
     `state.readiness.canConfirm` ;
   - afficher les `contradictions`/`missing` de `readiness` avec leur libellé/action ;
     une action « Corriger » ouvre le choix structuré ou le champ `@project` existant ;
   - distinguer visuellement « À compléter » / « À corriger » / « Prêt à vérifier »
     à partir de `readiness.status` ;
   - ne jamais afficher les codes bruts ni les identifiants internes.
5. `ProjectCreationWizard` `composeAndPrepare`/`resolve` : utiliser `canPrepare` pour
   activer/désactiver l’action, sans modifier la logique de commit.

Tests :
- `tests/project-decision-guidance.test.ts` : couverture de tous les codes → message
  non technique, action structurée, aucun code `decision.*` dans le texte utilisateur ;
- `tests/project-guided-creation.test.ts` : bouton confirmation reflète
  `readiness.canConfirm`, panneau affiche l’action, clic appelle l’action structurée ;
- `tests/integration/project-r1-scenarios.test.ts` : confirmation d’un état
  contradiction retourne le message guidance et non `decision.owner_requires_registered_page`.

Critère de sortie V1.3 : l’UI et le serveur partagent `readiness` ; aucune invitation à
confirmer un état que le serveur refusera ; un entrepreneur comprend l’action à faire
sans voir de code technique.

---

## Sous-lot V1.4 — Non-régression, compatibilité et documentation V1

Fichiers/tests :
- `tests/project-decision-source-of-truth.test.ts` (T1)
- `tests/project-decision-spec-parity.test.ts` (T1)
- `tests/project-creation-readiness.test.ts` (T2)
- `tests/project-decision-guidance.test.ts` (T2/I14)
- mises à jour `tests/project-creation-capabilities.test.ts`,
  `tests/project-guided-creation.test.ts`, `tests/project-spec-coverage.test.ts`,
  `tests/integration/project-brief-framing.test.ts`,
  `tests/integration/project-r1-scenarios.test.ts`,
  `tests/integration/project-spec-generation-d3.test.ts`
- ADR-0206 note V1 (section 15) + matrice audit I01/I03/I04/I05/I06/I08/I11/I12/I13/I14.

Actions :
1. Adapter les fixtures legacy sans décision d’identification (fallback documenté) et
   les attentes qui toléraient une contradiction jusqu’à la confirmation : nouvelle
   assertion de détection anticipée/réparation, sans affaiblir le scénario métier.
2. Vérifier que les nouveaux contrôles n’appellent jamais le LLM et ne modifient pas
   la comptabilité D1 (tests `project-ai-execution-d1`/R1).
3. Exécuter les commandes de sortie V1 :
   - `npx vitest run tests/project-decision-source-of-truth.test.ts
     tests/project-decision-spec-parity.test.ts
     tests/project-creation-readiness.test.ts
     tests/project-decision-guidance.test.ts
     tests/project-creation-capabilities.test.ts
     tests/project-guided-creation.test.ts
     tests/project-spec-coverage.test.ts`
   - PostgreSQL jetable (`onir_app` NOBYPASSRLS) : R1, D1, D2, D3 (fichiers complets)
   - `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`
4. Mettre à jour l’ADR-0206 avec les limites V1 restantes (T3/T5/T6 non commencés),
   et ne pas déclarer ADR-0206 entièrement implémenté.
5. Livrer un/deux commits cohérents (`V1.1 T1`, `V1.2 T4`, `V1.3 T2` ou un commit V1
   unique si le dépôt/convention le demande), puis archive + preuves SHA256.

---

## Critères d’acceptation V1 (sortie métier)

1. **Cohérence** : une décision structurée est l’unique autorité ; `criteria` et le
   `ProjectSpec` assemblé sont projetés/validés depuis elle ; aucune divergence
   silencieuse.
2. **Détection précoce** : toute contradiction (`owner` + page anonyme, registration
   ou profil manquant, profil non shared, identification contradictoire) est détectée
   à la proposition/sélection/réponse et à la confirmation, avec une action
   compréhensible ; jamais seulement un code technique affiché.
3. **Complétude serveur** : `readiness.canConfirm` est calculé côté serveur et utilisé
   par le bouton/panneau ; les questions ouvertes et paramètres facultatifs sont
   distingués des obligations ; une seule prochaine information est proposée.
4. **Backoffice central** : un catalogue public administré par l’entreprise reste
   `shared` ; `owner` n’est proposé que pour un besoin explicite de fiches propres à
   chaque utilisateur, avec les protections `registered`/profil/2FA complètes.
5. **Collecte unique** : `lead_capture` et `data_collection` sont un alias fonctionnel
   unique (adaptateur legacy), une seule obligation/diagnostic de couverture ;
   conversation sans `modelForm` et formulaire explicite avec `modelForm`.
6. **Compatibilité** : anciennes révisions lisibles, fallback documenté, contrat
   `onir.project-bundle` v1 inchangé, RLS/droits/registered/owner/2FA/D1/idempotence
   préservés.
7. **Aucune régression** : L1–L4, Garage Rino, A2DM, assistant natif, indicateurs/filtres
   et portabilité restent qualifiés ; aucune migration SQL, aucun appel DeepSeek,
   aucune Playwright, aucun déploiement dans les lots de développement.
