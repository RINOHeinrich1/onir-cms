# Plan — Autocorrection contextuelle des phases IA de création de projet

- **Date** : 2026-12-31
- **ADR** : `docs/adr/0201-autocorrection-contextuelle-creation-ia.md`
- **Référence** : mécanisme de réparation des vues métier (`generateBusinessView`, `business-view-failure-analysis`, `buildBusinessViewPrompt`, `BusinessViewsPanel`)
- **Objectif** : appliquer aux phases IA de `/projets/nouveau` (cadrage, réponse libre, composition ProjectSpec) le cycle diagnostic → réparation contextuelle bornée → analyse persistée → réessai manuel contextualisé.
- **Statut** : à exécuter.

## Non-objectifs

- Ne pas modifier les règles de validation natives, les décisions confirmées, protections `registered`/`owner`, RLS, permissions, quotas, comptabilité IA.
- Ne pas créer un second moteur de réparation : extraire/réutiliser le socle des vues métier.
- Aucun réessai sur les phases déterministes (sélection template, confirmation, résolution, commit).
- Ne pas exposer de prompt brut, secret, UUID local ou sortie IA complète dans l’UI/SSE.
- Pas de grande recette Playwright ni de déploiement pendant les lots de développement.

## Architecture cible

```text
Phase IA (cadrage | réponse | composition)
  └─ boucle bornée maxAttempts (plafond 3)
       ├─ attemptKey = hash(phase, hashBase, repairRound, attempt)
       ├─ executeProjectAiAttempt  (comptabilité existante)
       ├─ validation native
       ├─ si invalide :
       │    ├─ diagnostic déterministe (category/rootCause/rule/errors/mustDo/mustNotDo/lockedPaths)
       │    ├─ si retryable && attempt < maxAttempts : repairPromptContext → tentative suivante
       │    └─ sinon : persistance failure_analysis + résultat/erreur exploitable
       └─ si succès : résultat canonique idempotent inchangé
  └─ réessai manuel explicite : round+1 + retryGuidance persistée (nouvelle clé d’essai)
```

## Lot 0 — Socle partagé diagnostic/réparation

Fichiers : `src/domain/repair-diagnostics.ts` (nouveau), `src/application/use-cases/repair/analyze-repair.ts`, `src/application/use-cases/repair/prompt-context.ts`, adaptation des vues métier sans régression.

Contenu :
- types `RepairDiagnostic`, `RepairGuidance`, `RepairAttemptLog` (troncature/redaction) ;
- diagnostic déterministe, `retryable`, `mustDo`/`mustNotDo`, verrouillage de chemins ;
- `repairPromptContext`, détection d’essai inchangé.

Tests : unitaires classification/redaction ; non-régression vues métier.

## Lot 1 — Persistance et rounds de réessai

Fichiers : migration additive `0193_project_ai_repair_runs.sql`, `src/infrastructure/db/project-framing-store.ts`, `src/infrastructure/db/project-spec-generation-store.ts` et ports.

Contenu : `repair_round`, `attempt_logs`, `failure_analysis`, compatibilité des anciens enregistrements ; clés d’essai incluant le round ; aucun double comptage.

Tests PostgreSQL : migration `0192 → 0193`, anciens enregistrements lisibles, collision concurrente, reprise d’un round supérieur.

## Lot 2 — Cadrage initial (`frameProjectBrief`)

Fichiers : `frame-project-brief.ts`, `project-creation-orchestrator.ts`, `ProjectCreationWizard.tsx`, `project-creation-progress.ts`.

Contenu : remplacement de la boucle « même prompt » par diagnostic + `repairPromptContext` (brouillon précédent borné, erreurs de schéma, inventaire verrouillé) ; `maxAttempts` défaut 3/plafond 3 ; arrêt sur `ai_uncertain`/non réparable/quota ; persistance analyse ; bouton de réessai avec round supérieur.

Tests : JSON invalide corrigé au 2e essai, échec persistant → analyse + réessai guidé, comptage par essai, aucun appel si incertain.

## Lot 3 — Réponse libre (`answerProjectCreationQuestion`)

Fichiers : `project-creation-revisions.ts`, route `answers`, wizard/types.

Contenu : prompt avec cadrage courant + question + réponse + proposition rejetée + erreurs ; idempotence `answerHash` par round ; réessai manuel (`repairRound`/`retryOf`) ; persistance tentatives/analyses ; aucune révision créée en échec.

Tests : réponse ambiguë corrigée au 2e essai ; même réponse/round rejouée sans IA ; réessai manuel compté ; décisions confirmées intactes.

## Lot 4 — Composition ProjectSpec (`generateProjectSpec`)

Fichiers : `generate-project-spec.ts`, `project-creation-orchestrator.ts` (`composeProjectCreation`, route compose), `src/domain/project-bundle/spec-generation.ts`, wizard/timeline.

Contenu :
- diagnostics par sous-étape : `generation_json`, `generation_draft` (règle + chemin), `generation_resources`, `generation_assembly` (étape), `generation_bundle` (issues), couverture ;
- prompt de réparation : brouillon précédent borné, erreurs structurées, `lockedPaths` des modèles/vues valides, contraintes serveur verrouillées ;
- `maxAttempts` défaut 3/plafond 3, arrêt non réparable, détection brouillon identique ;
- clé de génération = hash de base + `repairRound`, succès canonique rejoué sans IA ;
- réessai manuel par `retryOfGenerationHash`/`repairRound` sans doublon de commit/projet.

Tests PostgreSQL/intégration : `models.definition` corrigé au 2e essai ; vue/référence/assemblage/bundle/couverture diagnostics exacts ; reclic sans round idempotent ; réessai manuel contextualisé ; succès rejoué sans IA ; tokens/quota par tentative.

## Lot 5 — UI, SSE, non-régression

Fichiers : wizard, `ProjectTimeline.tsx`, `project-creation-progress.ts`, routes SSE.

Contenu : tentative/plafond, diagnostic/chemin/durée/tokens, aucune sortie brute ; carte « Analyse de l’échec » avec résumé, causes, `À faire au prochain essai`, `À éviter` ; bouton « Réessayer en tenant compte de l’analyse » ; désactivation si non réparable/analyse absente ; anti-double-clic/409.

Tests : composants/SSE affichage et réessai, idempotence/non-doublon, suite unitaire ciblée, typecheck, lint, build, non-régression vues métier et création IA.

## Critères d’acceptation

- Les 3 phases IA ont réparation contextuelle bornée + réessai manuel guidé ; phases déterministes inchangées.
- Échec transitoire corrigé sans nouvelle demande utilisateur dans la limite des tentatives/budget.
- Échec final = analyse expurgée rejouable ; réessai n’est plus bloqué par l’échec mémorisé.
- Aucun double appel IA par round, aucun double débit, aucun doublon révision/projet.
- Permissions, RLS, décisions confirmées et protections `registered`/`owner` inchangées.
- Preuves : tests unitaires + PostgreSQL + HTTP/SSE local, sans appel DeepSeek réel pendant le développement.
