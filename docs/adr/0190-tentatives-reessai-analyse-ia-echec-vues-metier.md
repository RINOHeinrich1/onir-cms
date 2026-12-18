# ADR 0190 — Tentatives configurables, analyse IA des échecs et réessai guidé des vues métier

- **Statut :** Proposé
- **Date :** 2026-12-18
- **Références :** ADR-0187, ADR-0188.
- **Portée :** nombre de tentatives, post-mortem IA après échec définitif, bouton Réessayer avec guidage des erreurs passées.

## Contexte

La génération d’une vue métier peut échouer après plusieurs tentatives de validation/compilation/test. Aujourd’hui :

- le nombre de tentatives est fixe (1 génération + 2 réparations = 3) ;
- après épuisement, l’utilisateur ne reçoit que les erreurs de la dernière tentative ;
- rien ne résume les causes d’échec accumulées ;
- réessayer relance la même demande sans rappeler à l’IA ce qu’elle doit éviter.

## Décision

### 1. Tentatives configurables

`generateBusinessView()` reçoit `maxAttempts` (défaut 3, borné côté serveur entre 1 et 8 ; plafond configurable). `maxRepairs = maxAttempts - 1`.

L’UI propose un réglage discret :

```text
Tentatives maximales : 3 (rapide) | 5 (équilibré) | 8 (approfondi)
```

Chaque tentative reste tracée en SSE et dans `attemptLogs`.

### 2. Analyse déterministe + IA après échec définitif

Quand toutes les tentatives échouent :

1. **Agrégation déterministe** de tous les échecs : erreurs par code, par path, par catégorie de diagnostic, tentatives concernées ;
2. **Analyse IA structurée** (post-mortem) à partir de la question, du périmètre, du catalogue, des diagnostics et des erreurs de toutes les tentatives ;
3. validation stricte de la réponse IA ; fallback déterministe si l’appel IA échoue ;
4. retour à l’utilisateur d’un objet `FailureAnalysis` :

```json
{
  "summary": "...",
  "rootCauses": [{ "category": "...", "cause": "...", "evidenceAttempts": [1, 2] }],
  "attemptedFixes": ["..."],
  "remainingBlockers": ["..."],
  "mustDoOnRetry": ["..."],
  "mustNotDoOnRetry": ["..."],
  "retryable": true,
  "confidence": 0.82
}
```

L’analyse ne produit ni plan ni SQL et n’est pas injectée comme vérité dans le compilateur.

### 3. Run persistée et réessai guidé

Chaque run est persistée (`business_view_build_runs`) avec : organisation, utilisateur, question, périmètre, `maxAttempts`, tentatives, analyse d’échec, date.

Le flux SSE renvoie `runId` + `failureAnalysis`.

Le bouton UI `Réessayer en tenant compte de l’analyse` relance une nouvelle run avec `retryOfRunId`. Le serveur :

- vérifie l’appartenance de la run à l’organisation ;
- recharge tentatives et analyse ;
- construit un bloc de guidage (`mustDoOnRetry`, `mustNotDoOnRetry`, causes racines, sections à éviter) ;
- l’injecte dans le prompt de génération initiale ;
- trace la nouvelle run et ses tentatives.

Le client ne fournit jamais de texte de guidage libre : seul `retryOfRunId` est accepté.

### 4. UI/UX

Après échec définitif :

```text
Le calcul n’a pas pu être stabilisé après N tentatives.

Analyse de l’échec
- Cause principale
- Causes secondaires
- Corrections déjà tentées
- Points restants
- À faire au prochain essai
- À éviter

[ Réessayer en tenant compte de l’analyse ]
[ Copier le journal ]
```

Pendant l’analyse, la timeline affiche les événements `analyze.failure.started`, `analyze.failure.completed`. Le journal structuré `{ trace, attemptLogs, failureAnalysis }` reste copiable.

Si l’échec est un bug compilateur SQL (`42601`, `42P18`), l’analyse le signale et précise que réessayer ne suffira pas nécessairement.

## Conséquences

- coût IA maîtrisé : une seule analyse finale par run, nombre de tentatives plafonné ;
- réessai plus utile car guidé par les erreurs passées ;
- traçabilité complète des runs et analyses ;
- aucune donnée inter-tenant, aucun texte client arbitraire injecté.

## Plan d’implémentation

1. types + validation `FailureAnalysis`, agrégation déterministe, prompt IA et fallback ;
2. `maxAttempts` dans `generateBusinessView` + API + UI ;
3. migration `business_view_build_runs` + repository ;
4. intégration SSE (`runId`, `failureAnalysis`, `retryOfRunId`) ;
5. bouton Réessayer + carte d’analyse dans `BusinessViewsPanel` ;
6. tests : échec définitif, analyse IA, fallback, retry guidé, isolation organisation, non-régression.
