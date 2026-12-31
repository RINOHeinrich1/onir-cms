# Plan — Journal d’exécution JSON exportable de la création IA

- **Date** : 2026-12-31
- **ADR** : `docs/adr/0205-journal-execution-creation-ia.md`
- **Objectif** : persister chaque sous-étape/événement des phases de création IA et
  fournir un export JSON unique, expurgé, en lecture seule.
- **Statut** : à exécuter.

## Lot 0 — Persistance des événements

- Migration additive `src/infrastructure/db/migrations/0195_project_creation_journal_events.sql` :
  table append-only + index + RLS tenant + grants `onir_app` select/insert.
- Port `src/application/ports/project-creation-journal-store.ts` et adapter
  `src/infrastructure/db/project-creation-journal-store.ts` (`append`, `listByFlow`).
- Brancher l’écriture dans `project-creation-http.ts`/orchestrateur via
  `ProgressObserver`, avec `runId` (round manuel), `attempt`, `seq`, `phase` ;
  en cas d’échec d’écriture : log serveur, jamais d’échec métier.
- Enregistrer aussi un événement `result`/`failure` final par phase avec résumé
  expurgé.

## Lot 1 — Agrégation exportable

- Use case `exportProjectCreationJournal(deps, actor, flowId)` :
  charge flow (contrôle d’accès existant), révisions, framings, générations,
  repair runs, ai usage events, plan/commit/projet, événements journal ;
  assemble le JSON `journalVersion: 1`.
- Expurgation centralisée (liste blanche des champs, pas de prompt brut, pas de
  secret, pas de sortie fournisseur, pas d’état token/cookie).
- Limite 2 Mo + `truncated`/`omittedSections` ; `eventsIncomplete: true` si aucun
  événement pour un parcours antérieur.
- Route `GET /api/project-creations/[id]/journal` : auth, RLS, `Content-Disposition`
  JSON, `Cache-Control: no-store`, aucun appel IA, aucune mutation.

## Lot 2 — UI

- `ProjectCreationWizard` / écran de suivi : deux actions « Copier le journal JSON »
  (clipboard, fallback message) et « Télécharger le journal JSON », disponibles
  après échec, plan prêt et projet créé.
- Aucun secret ni hash interne affiché à l’écran ; le fichier contient les champs
  expurgés prévus par l’ADR.

## Lot 3 — Tests et preuves

- Tests unitaires : construction/redaction, troncature 2 Mo, version de schéma.
- Tests PostgreSQL : RLS A/B (autre org → 403/404), append-only, lecture
  événements ordonnés, parcours antérieur `eventsIncomplete`.
- Test HTTP local : exécution complète (succès + échec + réessai manuel), export
  contient phases/étapes/erreurs/tentatives/tokens/livrables, aucun secret.
- Non-régression : flux SSE inchangé, tests création IA existants, build/typecheck/lint.

## Critères d’acceptation

- Un JSON unique exportable couvre toutes les phases et sous-étapes exécutées avec
  erreurs (code/chemin), diagnostics, tentatives, tokens et livrables.
- Export strictement lecture seule, expurgé et isolé par tenant.
- Parcours anciens clairement marqués incomplets, sans reconstruction inventée.
