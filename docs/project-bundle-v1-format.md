# Format portable `onir.project-bundle` v1 — guide agent externe

Un agent externe peut produire un fichier JSON importable par ONIR-CMS sans
accès PostgreSQL ni identifiants locaux. Le contrat de référence est
`ProjectSpec` v1 (`src/domain/project-bundle/contracts.ts`,
`src/domain/project-bundle/schema-v1.ts`). La validation/autorité reste toujours
côté serveur (`parseProjectBundle`, `resolveProjectFinalPlan`,
`commitFinalProjectPlan`).

## Enveloppe minimale

```json
{
  "format": "onir.project-bundle",
  "formatVersion": 1,
  "spec": {
    "specVersion": 1,
    "metadata": { "name": "mon-projet", "description": "Description", "language": "fr" },
    "project": {
      "label": "Mon projet",
      "type": "standard",
      "orientation": null,
      "mission": "inform",
      "behaviorMode": "guided",
      "collectionMode": "ai",
      "systemPrompt": "Réponds de façon synthétique.",
      "simple": { "role": "Assistant", "objective": "Répondre", "language": { "mode": "auto" }, "tone": "neutre", "guardrails": [], "extraInstructions": "" },
      "fallback": { "enabled": true, "intro": "Bonjour", "questions": [], "showCollectionForm": true },
      "privacy": null,
      "registration": { "kind": "explicit", "approvalRequired": false, "twoFactorRequired": false, "profileModelRef": null },
      "channels": {
        "page": { "enabled": true, "identificationMode": "anonymous", "templateRef": null, "privacyRef": null, "theme": {}, "params": {}, "widgetConfig": {} },
        "widget": { "enabled": false, "identificationMode": "anonymous", "templateRef": null, "privacyRef": null, "theme": {}, "params": {}, "widgetConfig": {} }
      },
      "ai": { "mode": "inherit" },
      "quotas": null,
      "expiresAt": null,
      "activationRequested": false,
      "userStateEnabled": false,
      "legacySources": { "kind": "explicit", "flags": { "connaissances": false, "phototheque": false, "lien": false }, "fiches": { "enabled": false, "modelRefs": [], "statusMode": "all", "fixedStatusKeys": [], "sortMode": "relevance", "label": "Fiches", "usageHint": "", "matchMode": "strict" }, "connaissances": { "enabled": false, "selection": { "mode": "selected", "refs": [] }, "maxEntries": 10 }, "medias": { "enabled": false, "types": ["photo"], "selection": { "mode": "selected", "refs": [] }, "access": "on_demand", "maxResults": 3 }, "modelSources": null },
      "config": { "mission": "inform", "behaviorMode": "guided", "collectionMode": "ai", "systemPrompt": "Réponds de façon synthétique.", "simple": { "role": "Assistant", "objective": "Répondre", "language": { "mode": "auto" }, "tone": "neutre", "guardrails": [], "extraInstructions": "" }, "replyMaxTokens": 400, "fallback": { "enabled": true, "intro": "Bonjour", "questions": [], "showCollectionForm": true }, "fiches": [], "informationSources": { "dataSources": { "models": {} }, "fiches": { "enabled": false, "modelRefs": [], "statusMode": "all", "fixedStatusKeys": [], "sortMode": "relevance", "label": "Fiches", "usageHint": "", "matchMode": "strict" }, "connaissances": { "enabled": false, "selection": { "mode": "selected", "refs": [] }, "maxEntries": 10 }, "medias": { "enabled": false, "types": ["photo"], "selection": { "mode": "selected", "refs": [] }, "access": "on_demand", "maxResults": 3 } } }
    },
    "dependencies": { "templates": [], "models": [], "modelVersions": [], "privacyPolicies": [], "assets": [], "recordReferences": [], "secrets": [], "sourceResources": [] },
    "records": [],
    "bindings": [],
    "webhooks": [],
    "businessViews": [],
    "attachments": []
  }
}
```

## Règles pour un agent externe
- Aucun identifiant local (UUID d'utilisateur, organisation, conversation,
  session, secret, provider) : uniquement des références portables (`ref`)
  cohérentes entre `dependencies`, `bindings`, `businessViews` et `channels`.
- Un modèle réutilisé doit correspondre à une ressource locale existante ;
  sinon créer explicitement le modèle (`ownershipPolicy`, champs, statuts,
  retrieval). Jamais de fallback implicite reuse→create, jamais d'extension ACL.
- `registered` exige `registration.kind="explicit"`, `profileModelRef` partagé,
  politiques d'approbation/2FA exactes ; aucune donnée owner ni compte n'est
  exportée/importée.
- Données métier (`records`), assets physiques et packages doivent rester des
  options explicites et fournis séparément ; les secrets sont des slots
  (`secrets`/`webhooks`), jamais des valeurs en clair.
- Toute capacité non représentable doit produire un diagnostic/omission
  explicite ; pas de perte silencieuse.
- L'import est toujours `bundle_import` (permission `links:import` +
  permissions dérivées des opérations natives) ; le client ne choisit pas
  `ai_creation`. L'activation n'est jamais automatique (`activationRequested=false`).
- L'export courant est `POST /api/links/{id}/export/project` avec
  `{ "acknowledgeSensitiveContent": true }` ; l'import/résolution utilisent
  `/api/project-bundles/plan/final` puis `/api/project-bundles/commit` avec les
  choix/plan/reçu natifs et une clé d'idempotence.
