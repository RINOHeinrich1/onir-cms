# ADR-0205 — Journal d’exécution JSON exportable de la création IA

- **Statut** : Proposé
- **Date** : 2026-12-31
- **Contexte** : parcours `/projets/nouveau`, phases cadrage / réponse libre / composition / résolution / commit

## Contexte

Le suivi de création expose un flux SSE `trace`/`result` (étapes, durées, tentatives,
tokens, règles) consommé par l’UI, mais ce journal n’est pas persisté. Seuls les
échecs de tentative (`attempt_logs`, `failure_analysis`), les révisions, les résultats
de cadrage/génération et `ai_usage_events` sont en base. Il est impossible de
reconstituer après coup toutes les sous-étapes d’une exécution ni de les transmettre
en un JSON unique pour diagnostic/support/audit.

## Décision

1. **Persister chaque événement de progression** dans une table additive
   `project_creation_journal_events` (migration `0195`) :
   - `id bigserial`, `organization_id`, `flow_id`, `session_id`, `actor_id`,
     `revision_id nullable`, `generation_hash nullable`, `phase`
     (`describe|resume|answers|select|confirm-revision|compose|resolve|commit|read`),
     `run_id` (run manuel / round), `attempt nullable`, `seq`, `stage`, `tone`,
     `rule`, `duration_ms`, `tokens nullable`, `quality`, `attempt_limit`,
     `metrics jsonb`, `payload jsonb` expurgé, `created_at`.
   - Écriture append-only via l’observer `ProgressObserver` existant, sans bloquer
     le flux SSE : un échec d’écriture journal ne fait jamais échouer l’opération
     métier (log serveur uniquement).
   - Index `(organization_id, flow_id, created_at)` et `(flow_id, run_id, seq)`.
   - RLS tenant (`organization_id = current_org_id()`), grants `onir_app`
     select/insert uniquement (pas d’update/delete applicatif).
2. **Schéma JSON d’export versionné** (`journalVersion: 1`) via
   `GET /api/project-creations/{id}/journal` :
   ```json
   {
     "journalVersion": 1,
     "exportedAt": "...",
     "flow": { "id", "request", "status", "useExistingResources", "rendering",
               "selectedTemplate", "generationHash", "projectId", "stateToken" masqué },
     "revisions": [ { "id", "number", "status", "brief", "framing",
                      "provenance", "canonicalDigest" } ],
     "phases": {
       "framing":  { "attempts": [...], "failureAnalysis", "failureCode",
                     "validationCodes", "result" },
       "answer":   { "attempts": [...], "failureAnalysis", "failureCode" },
       "spec":     { "attempts": [...], "failureAnalysis", "failureCode",
                     "result": { "bundle", "diagnostics", "coverage",
                                 "selectedTemplate", "ai" } }
     },
     "repairRuns": [...],
     "aiUsageEvents": [ { "attemptId", "phase", "model", "promptTokens",
                          "completionTokens", "totalTokens", "quality",
                          "accountingState", "createdAt" } ],
     "plan": { "status", "operations", "decisions", "summary" },
     "commit": { "projectId", "replayed", "operations" },
     "project": { "id", "label", "active", "version" },
     "events": [ { "runId", "phase", "attempt", "seq", "stage", "tone",
                   "rule", "durationMs", "tokens", "limit", "metrics",
                   "createdAt" } ]
   }
   ```
3. **Exécution sans IA** : l’export est strictement en lecture, aucun appel
   fournisseur, aucune mutation du parcours. Mêmes contrôles d’accès que le parcours
   (utilisateur authentifié propriétaire, isolation organization, 404/403 pour un
   autre tenant).
4. **Expurgation obligatoire** : jamais de cookies, tokens de session, secrets,
   clés API, prompts système complets, réponses brutes fournisseur, données
   privées de fiches. Les livrables conservés sont ceux déjà persistés et non
   secrets : ProjectSpec/bundle borné, plan, opérations, diagnostics, erreurs
   (code/chemin), tentatives et compteurs. Limite de taille totale (ex. 2 Mo) avec
   troncature déclarée (`truncated: true`, sections omises listées) plutôt qu’une
   réponse illimitée.
5. **UI** : bouton « Télécharger le journal JSON » et « Copier le JSON » sur la vue
   de suivi du parcours (`/projets/nouveau?parcours=...`), y compris après échec,
   succès, plan ou projet créé. Aucun détail technique sensible affiché dans la page ;
   le JSON téléchargé reste expurgé.
6. **Portée rétroactive** : les parcours antérieurs à la migration n’auront pas
   d’événements de sous-étapes (seuls les résultats/tentatives déjà persistés seront
   exportés, avec `events: []` et `eventsIncomplete: true`). Aucune reconstruction
   artificielle.

## Conséquences

- Support/tech lead peut obtenir un dossier JSON complet d’une exécution (étapes,
  erreurs, tentatives, tokens, livrables) sans accès SQL.
- La table est additive et sans impact sur les transactions métier ; le volume est
  borné par l’écriture d’événements SSE existants.
- Aucun changement de règles métier, sécurité, facturation ou pipeline de commit.
- Nécessite migration `0195`, tests RLS/export/redaction et non-régression du flux
  SSE (l’export ne remplace pas le streaming).
