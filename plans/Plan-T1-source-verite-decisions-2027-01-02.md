# Plan atomique T1 — Source de vérité unique des décisions et interdépendances

- **Date** : 2027-01-02
- **Base** : `56e09213fd9316c8cdd4194b84949817d520f29f`
- **Objet** : traiter I05, I06, I08, I12 (audit ADR-0206, consolidation L4)
- **Périmètre** : domaine des décisions, normalisation du cadrage, gardes sur les
  mutations, parité décisions ↔ ProjectSpec assemblé.
- **Hors périmètre** : nouveaux types de décisions (I10/T5), référentiel complet de
  paramètres (I03/A02), questions générées côté serveur (I04/A07), dialogue UX (T2/T3),
  migration SQL. Aucun changement du contrat `onir.project-bundle` v1.

## Principes directeurs

1. Les décisions structurées (`ProjectDecision[]`) sont la seule source de vérité des
   décisions d'identification, de propriété, d'inscription et de profil.
2. `framing.criteria` et les champs dérivés sont **calculés** depuis les décisions ;
   ils ne sont plus une seconde autorité modifiable.
3. Les règles d'interdépendance vivent dans un seul module de domaine et sont appelées
   à chaque proposition, sélection structurée, réponse libre et confirmation.
4. La couverture vérifie la configuration **réellement assemblée** dans le
   `ProjectSpec` (canaux, inscription, profil, ownership), pas les mêmes décisions
   recopiées dans `criteria`.
5. Les anciennes révisions restent lisibles : normalisation à la lecture, aucune
   réécriture silencieuse de l'historique, aucune migration SQL.

---

## Étape 0 — Verrouiller la base et inventorier les points d'appel

Fichiers lus : `src/domain/project-bundle/creation-decisions.ts`,
`brief-framing.ts`, `project-creation-revisions.ts`, `spec-coverage.ts`,
`generate-project-spec.ts`, `creation-rendering.ts`.

Actions :
1. Vérifier `git status` propre et HEAD `56e09213`.
2. Recenser tous les appels à `effectiveCriteria`, `channelIdentificationMode`,
   `confirmationDecisionErrors`, `mergeProjectDecisions`, `parseProjectFramingOutput`,
   `parseProjectDecisionList`.
3. Créer la liste des tests existants qui utilisent `decisions: []` + `criteria`
   (fixtures legacy) pour prévoir la compatibilité.

Critère de sortie : inventaire complet, aucun code modifié.

---

## Étape 1 — Créer l'état canonique des décisions dans le domaine

Fichier : `src/domain/project-bundle/creation-decisions.ts`.

Nouveaux types/fonctions exportés :

1. `ProjectDecisionState` :
   ```ts
   {
     criteria: CatalogCriteria; // dérivé
     pageIdentification: TemplateIdentificationMode;
     widgetIdentification: TemplateIdentificationMode;
     ownership: ReadonlyMap<string, "shared" | "owner">;
     registration: Extract<ProjectDecision,{kind:"set_registration_policy"}> | null;
     profile: Extract<ProjectDecision,{kind:"set_profile_model"}> | null;
     errors: readonly string[]; // codes techniques de dépendance
   }
   ```
2. `resolveProjectDecisionState(baseCriteria, decisions, resourceIntents, options?: {legacyCriteriaFallback?: boolean})` :
   - parse/valide les décisions via `validateDecisionsAgainstIntents` (doublons,
     références inconnues, profil owner) ;
   - déduit `pageIdentification`/`widgetIdentification` uniquement depuis
     `set_identification_mode` ; si absent et `legacyCriteriaFallback` vrai, utilise
     `baseCriteria.identificationMode` (page) et `"anonymous"` (widget) — anciens
     cadrages ;
   - construit `criteria = {...baseCriteria, identificationMode: pageIdentification}`
     (widget reste accessible via channel) ;
   - calcule `ownership`, `registration`, `profile` ;
   - calcule `errors` selon les règles centralisées :
     * `decision.model_ref.unknown`, `decision.profile_ref.unknown`,
       `decision.conflict` (existants) ;
     * `decision.ownership_missing` pour chaque intent model ;
     * `decision.profile_owner` si profil owner ou non déclaré shared ;
     * `decision.owner_requires_registered_page` si au moins un `owner` et
       `pageIdentification !== "registered"` ;
     * `decision.registration_missing` si `owner` ou page `registered` sans décision
       `set_registration_policy` ;
     * `decision.profile_missing` si `owner` ou page `registered` sans décision
       `set_profile_model` ;
     * `decision.profile_not_shared` si profil présent et ownership !== shared.
   - Retourne aussi `actions: Array<{code, parameter, value}>` (structure minimale
     réutilisable par T2/T13, sans texte UX ici).
3. `materializeIdentificationDecisions(baseCriteria, decisions)` : pour les nouveaux
   cadrages, ajoute une décision `set_identification_mode` page (et widget si
   nécessaire) lorsque `criteria.identificationMode` est fourni sans décision
   correspondante ; si une décision existe **et** `baseCriteria.identificationMode`
   diffère, ne pas écraser : retourner une erreur de contradiction
   `framing.criteria.identificationMode` (à traiter à l'étape 2).
4. Conserver `mergeProjectDecisions` (dédoublonnage par cible) mais le faire retourner
   l'état résolu/les erreurs via `resolveProjectDecisionState` ou laisser le merge pur
   et appeler le validateur immédiatement après.
5. `effectiveCriteria` et `channelIdentificationMode` deviennent de fins adaptateurs
   qui délèguent à `resolveProjectDecisionState` avec `legacyCriteriaFallback: true`
   (compatibilité) ou `false` pour les nouveaux cadrages (selon l'appelant).
6. Déplacer/réimplémenter `confirmationDecisionErrors` en simple wrapper retournant
   `resolveProjectDecisionState(...).errors` (une seule implémentation).

Tests (nouveau `tests/project-decision-source-of-truth.test.ts`) :
- décisions vides + `criteria.identificationMode="anonymous"` en mode legacy → état OK
  (pas d'erreur) ;
- décision `set_identification_mode=registered` + `criteria=anonymous` en mode strict
  → erreur `framing.criteria.identificationMode` ou priorité décision documentée ;
- `owner` + page `anonymous` → `decision.owner_requires_registered_page` ;
- `owner` + `registered` sans registration/profile → `decision.registration_missing`
  + `decision.profile_missing` ;
- `owner` + `registered` + registration + profil `owner` → `profile_owner` /
  `profile_not_shared` ;
- `mergeProjectDecisions` remplace une identification `registered` par `anonymous`
  tout en gardant un modèle `owner` → `owner_requires_registered_page` immédiat ;
- aucune mutation des tableaux d'entrée (immuabilité).

Critère de sortie : tests unitaires verts, aucune duplication de règles dans
`confirmationDecisionErrors`.

---

## Étape 2 — Normaliser la lecture du cadrage (I06)

Fichiers : `src/domain/project-bundle/brief-framing.ts`,
`src/application/use-cases/project-bundle/project-creation-revisions.ts`.

Actions atomiques :
1. Dans `parseProjectFramingOutput` :
   - après `parseProjectDecisionList`, appeler
     `materializeIdentificationDecisions(baseCriteria, decisions)` ;
   - appeler `resolveProjectDecisionState(baseCriteria, decisions, resourceIntents)`
     et remplacer le contrôle actuel par ses `errors` (ajouter les codes à `errors`
     avec le préfixe `framing.decisions.<code>`) ;
   - ne plus construire `criteria` via un simple `effectiveCriteria` aveugle : utiliser
     `state.criteria` et refuser (ou normaliser selon le mode) la divergence entre
     `criteria.identificationMode` fourni et la décision d'identification ;
   - conserver la validation des options de question structurées
     (`parseStructuredQuestionOptions`) en appelant le validateur central.
2. Dans `parseProjectFramingOutput`, mettre à jour l'instruction/prompt de cadrage
   (fichiers `frame-project-brief.ts` et `ANSWER_SYSTEM_PROMPT` de
   `project-creation-revisions.ts`) : « `criteria.identificationMode` est déduit de
   `set_identification_mode` ; ne produisez pas de valeur contradictoire ».
3. Définir la compatibilité des révisions anciennes :
   - `revisionToFramingResult` / `effectiveCriteria` avec `legacyCriteriaFallback: true`
     pour les révisions déjà stockées sans décision d'identification ;
   - pour toute nouvelle révision, `createNextRevision` normalise et stocke
     `decisions` + `criteria` cohérents (la décision d'identification est matérialisée
     si absente du legacy).
4. `project-creation-revisions.ts` (`saveGuidedPresentation`, `selectProjectCreationOption`,
   `answerProjectCreationQuestion`, `confirmProjectCreationRevision`) :
   remplacer les appels locaux à `effectiveCriteria` par
   `resolveProjectDecisionState(...).criteria` (mode strict pour toute nouvelle
   proposition).

Tests :
- `tests/project-creation-capabilities.test.ts` : nouvelle assertion qu'une
  proposition avec `criteria.anonymous` + décision `registered` est rejetée/normalisée
  explicitement sans écrasement silencieux ;
- `tests/integration/project-brief-framing.test.ts` : anciennes fixtures sans décision
  d'identification restent valides ; nouveau cadrage matérialise la décision ;
- vérifier que la réponse libre conserve la décision d'identification et les autres
  décisions (hors changement explicite).

Critère de sortie : une seule valeur d'identification est produite dans les nouvelles
révisions ; les anciennes restent lisibles.

---

## Étape 3 — Dépendances validées à chaque mutation (I05/I08)

Fichier principal : `src/application/use-cases/project-bundle/project-creation-revisions.ts`
(+ `project-creation-orchestrator.ts` si nécessaire).

Actions atomiques :
1. Créer dans le domaine `decisionStateErrors(...)` (ou utiliser
   `resolveProjectDecisionState`) et l'appeler :
   - `selectProjectCreationOption` : après
     `mergeProjectDecisions(current.framing.decisions, option.decisions)`, résoudre
     l'état avec les `resourceIntents` courants ; si `errors.length > 0`, rejeter la
     mutation (`ValidationError` technique ou payload structuré prêt pour T2) sans
     créer de révision ; sinon construire `framing.decisions` et
     `framing.criteria = state.criteria` ;
   - `answerProjectCreationQuestion` : après
     `parseProjectFramingOutput(...)` avant `createNextRevision`, résoudre l'état ; si
     erreurs, traiter comme une sortie de cadrage invalide (`invalid_framing_output`)
     afin que la boucle de réparation existante (maxAttempts) reçoive les codes dans
     son contexte ; ne jamais persister une révision proposée incohérente ;
   - `createNextRevision` : garde défensive finale `resolveProjectDecisionState` avec
     mode strict ; refuse la création de révision si erreurs (évite tout contournement
     par un futur appelant) ;
   - `confirmProjectCreationRevision` : remplace le bloc
     `confirmationDecisionErrors(...)` par le même appel unique ; conserve le message
     existant ou le code structuré (T2 transformera en action conversationnelle).
2. Pour `selectProjectCreationOption`, s'assurer que le recalcul de dépendances couvre
   les modifications d'identification : passer d'un modèle `owner` à `anonymous`
   produit immédiatement `decision.owner_requires_registered_page` ; passer de
   `anonymous` à `registered` sans registration/profile produit les deux manquants ;
   un profil devenu `owner` produit `profile_not_shared`.
3. `parseStructuredQuestionOptions` : valider les options contre l'état résolu de la
   fusion (pas seulement `validateDecisionsAgainstIntents`) pour refuser une option
   qui casse une dépendance.
4. Vérifier qu'une sélection d'option n'écrase jamais une décision non liée (test
   `mergeProjectDecisions` + mutation).
5. `frameProjectBrief` : après `parseProjectFramingOutput` réussi, la révision créée
   doit déjà avoir passé les contrôles de dépendance ; si le parseur les a acceptés
   et que l'état strict échoue (cas legacy/chemin de contournement), refuser avant
   enregistrement (ou injecter dans la réparation) — ne jamais laisser une révision
   incohérente visible comme confirmable.

Tests PostgreSQL/unitaires :
- `owner` + `anonymous` rejeté dès la proposition/selection/answer (et non plus
  seulement à la confirmation) ; le parcours peut être réparé dans le même run ;
- `registered` + registration + profil shared valide ;
- changement d'identification par option structurée recalcule immédiatement les
  conflits ;
- révision existante A2DM `owner + anonymous` reste lisible mais confirmation
  retourne toujours les erreurs attendues.

Critère de sortie : aucun chemin de création de révision ne peut persister un état de
décisions incohérent ; la confirmation utilise le même validateur.

---

## Étape 4 — Parité décisions ↔ `ProjectSpec` assemblé (I12)

Nouveau fichier domaine : `src/domain/project-bundle/decision-spec-parity.ts`
(+ intégration dans `spec-coverage.ts` et `generate-project-spec.ts`).

Actions atomiques :
1. Fonction `decisionSpecMismatches(spec: ProjectSpec, framing: ProjectFramingResult)` :
   - compare `spec.project.channels.page.identificationMode` et
     `spec.project.channels.widget.identificationMode` aux décisions canoniques
     (`pageIdentification`, `widgetIdentification`) ;
   - compare `spec.project.registration` :
     `kind === "explicit"`, `approvalRequired`, `twoFactorRequired` à la décision
     `set_registration_policy` ; `profileModelRef` à la décision `set_profile_model` ;
   - compare `spec.dependencies.models[].ownershipPolicy` à `ownership` résolu
     (mapping ref → clé portable `definition.key` ; ne pas comparer par titre) ;
   - vérifie que `profileModelRef` pointe un modèle existant de politique `shared` ;
   - vérifie que si une décision d'identification existe, la configuration assemblée
     ne la contredit pas ; si une décision est absente en legacy, ne signale pas de
     faux écart (fallback legacy uniquement pour old revisions).
2. Retourner des mismatches `{code, path}` déterministes :
   `decision_spec_identification_mismatch`, `decision_spec_registration_mismatch`,
   `decision_spec_profile_mismatch`, `decision_spec_ownership_mismatch`,
   `decision_spec_profile_not_shared`.
3. Dans `generateProjectSpec` après `buildBundle`/`parseProjectBundle` et avant
   `evaluateProjectSpecCoverage` :
   - appeler `decisionSpecMismatches(parsedBundle.bundle.spec, framing)` ;
   - ajouter chaque mismatch dans `blocking` de couverture avec catégorie
     `resolution`/`blocked` (erreur déterministe, pas de réparation IA automatique) ;
   - ne jamais transformer un mismatch en succès `spec_valid` ; préserver le meilleur
     brouillon (workspace C/F3).
4. Dans `evaluateProjectSpecCoverage` :
   - pour `registered_users`, ne plus se contenter de `policy.criteria`/décisions :
     vérifier `spec` assemblé (via la fonction de parité ou les champs du draft/spec)
     pour profil shared + registration explicite ;
   - conserver les règles existantes de capacités (lead_capture/data_collection) sans
     les fusionner ici (T4/I11 hors T1).
5. Vérifier que `decisionSpecMismatches` ne voit pas les décisions dérivées comme
   preuve : comparer les champs réellement présents dans `spec` (channels, registration,
   profileModelRef, ownershipPolicy).

Tests (`tests/project-spec-coverage.test.ts` ou nouveau
`tests/project-decision-spec-parity.test.ts`) :
- construire un bundle valide depuis une révision `registered` + registration + profil
  shared → 0 mismatch ;
- modifier manuellement le `ProjectSpec` : page `anonymous` alors que décision
  `registered` → mismatch dédié, couverture bloquée ;
- suppression de `set_registration_policy` / profil non shared / ownership divergent →
  mismatches attendus ;
- ancienne révision sans décision d'identification : pas de faux mismatch ;
- vérifier que les chemins ne contiennent pas de valeurs privées/identifiants natifs.

Critère de sortie : la couverture échoue si le `ProjectSpec` assemblé contredit une
décision, même si `framing.criteria` semblait cohérent.

---

## Étape 5 — Compatibilité, tests existants et non-régression

Fichiers de tests à adapter/augmenter :
- `tests/project-decision-source-of-truth.test.ts` (nouveau) ;
- `tests/project-creation-capabilities.test.ts` : décisions structurées, sélection
  d'options, rejet des conflits ;
- `tests/integration/project-brief-framing.test.ts` : fixtures legacy `decisions: []`,
  A2DM `owner + anonymous` ;
- `tests/integration/project-r1-scenarios.test.ts` : S1–S4, Garage Rino, A2DM, L2/L3 ;
- `tests/project-spec-coverage.test.ts` : parité décision/spec ;
- `tests/project-final-plan.test.ts` si structure de révision mockée modifiée.

Actions :
1. Adapter les fixtures qui fournissaient `criteria.identificationMode` sans décision
   à la convention legacy explicite (fallback documenté) sans affaiblir les assertions.
2. Si un test existant attendait un rejet à la confirmation, vérifier qu'il ne devient
   pas un rejet silencieux plus tôt : remplacer par une assertion sur le rejet anticipé
   (proposition/sélection/answer) et/ou la réparation, en conservant le scénario
   métier.
3. Ajouter les tests de régression D1/comptage : aucun appel IA supplémentaire lors
   d'un refus local de décision ; le comptage D1 reste inchangé par les validations.
4. Vérifier les types de `ProjectFramingResult`/`ProjectCreationRevision` et la
   sérialisation JSON (pas de champs privés).

Commandes de validation :
- `npx vitest run tests/project-decision-source-of-truth.test.ts tests/project-creation-capabilities.test.ts tests/project-spec-coverage.test.ts tests/project-final-plan.test.ts`
- `TEST_DATABASE_URL=... npm run test:integration -- tests/integration/project-brief-framing.test.ts`
- `TEST_DATABASE_URL=... npm run test:integration -- tests/integration/project-r1-scenarios.test.ts`
- `TEST_DATABASE_URL=... npm run test:integration -- tests/integration/project-spec-generation-d3.test.ts`
- `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`

Critère de sortie : toutes les suites passent, diff ciblé, aucune migration SQL.

---

## Étape 6 — Documentation et clôture T1

1. Mettre à jour la note d'implémentation dans
   `docs/adr/0206-creation-conversationnelle-progressive.md` (section 15 ou
   paragraphe de suivi) : source de vérité = décisions ; `criteria` dérivé ;
   validation à chaque mutation ; parité vérifiée dans la couverture.
2. Documenter la compatibilité legacy (aucune réécriture des anciennes révisions,
   fallback lecture).
3. Mettre à jour la matrice d'audit avec I05/I06/I08/I12 = traités, et lister les
   limites restantes (I03/I04/I07/I09/I10/I11/I13/I14/T2–T5).

Critère de sortie : commit documentaire séparé ou intégré au commit T1, revue des
fichiers modifiés, aucun changement de contrat v1.

---

## Résultats attendus / critères d'acceptation T1

- Une décision d'identification contradictoire ne peut plus être écrasée
  silencieusement ; la décision structurée est l'unique autorité, les critères sont
  dérivés.
- `owner` sans `registered` / registration / profil shared est détecté dès la
  proposition ou la sélection/réponse, avec code stable, et non plus seulement à la
  confirmation ; aucune révision incohérente n'est persistée par un nouveau parcours.
- Les sélections structurées qui remplacent une identification recalculent les
  dépendances et refusent les conflits.
- La couverture compare les valeurs réellement assemblées du `ProjectSpec` aux
  décisions ; un mismatch est bloquant déterministe.
- Les anciens cadrages restent lisibles ; aucun appel IA ni débit supplémentaire
  n'est déclenché par ces contrôles.
- Aucun changement : contrat `onir.project-bundle` v1, droits/RLS,
  registered/owner/2FA, comptabilité D1, pipeline de commit.
