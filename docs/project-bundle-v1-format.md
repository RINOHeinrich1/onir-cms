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

## Export réel — options explicites

`POST /api/links/{id}/export/project` accepte un corps JSON strict :

```json
{
  "acknowledgeSensitiveContent": true,
  "includeRecords": false,
  "selections": [],
  "includeAssets": false,
  "includeRecordAssets": false,
  "includeTemplatePackages": false,
  "includeAiPreference": true,
  "includeWebhooks": true,
  "transport": "json"
}
```

- **Par défaut**, seule la structure est exportée : aucune donnée métier,
  aucun asset, aucun package. Les diagnostics (`X-Onir-Export-Diagnostics` et
  `diagnostics` en réponse interne) annoncent explicitement toute omission
  (`records_not_requested`, `template_packages_not_included`, etc.).
- `includeRecords` exige `links:export_data`. Les fiches `shared` explicitement
  choisies dans `selections` (`[{ "modelRef": "<clé modèle>", "recordId": "<uuid>" }]`)
  sont livrées avec leur `definitionSnapshot`; une fiche `owner` n’est jamais
  exportée. Les sélections de source `dataSources.models` non livrées restent
  des `recordReferences` explicites.
- `includeRecordAssets` exige `includeRecords` et transporte les fichiers de
  fiches référencés (`$asset`) ; `includeAssets` transporte les fichiers de
  présentation du template (`template_param`).
- `includeTemplatePackages` exige `transport: "archive"` et ajoute le package
  exact du template visuel (`template_package`, empreinte manifeste vérifiée).
- `transport: "archive"` produit un **ZIP nu** `.onir-project` contenant
  `project.json` et les assets déclarés à leur `archivePath`. Le JSON seul ne
  contient jamais d’octets.
- Aucune donnée privée n’est exportée : comptes, sessions, conversations,
  fiches owner, secrets, credentials, consommation IA historique, compteurs ou
  variantes non portables. Les sources historiques sélectionnées par identifiant
  non résolvable sont refusées explicitement plutôt que désactivées en silence.
- Un reçu d’export n’existe pas : l’export lit un snapshot `REPEATABLE READ
  READ ONLY` du graphe natif courant. Toute modification native ultérieure
  (vue renommée, modèle modifié, source changée) est reflétée au prochain export.

## Import réel — plan, confirmation, commit JSON ou ZIP

1. `POST /api/project-bundles/plan/final`
   - JSON : `{ "bundle": <bundle>, "choices": [ ... ], "basisHash": "..." }`
     puis, après revue explicite, `"confirmPlanHash": "<planHash>"`.
   - Archive : enveloppe binaire (`4 octets BE + métadonnées JSON + ZIP nu`),
     métadonnées `{ "choices": [...], "basisHash": "...", "confirmPlanHash": "..." }`.
     Le serveur vérifie `project.json`, chaque `archivePath`, taille et SHA256.
2. `POST /api/project-bundles/commit`
   - JSON : `{ "bundle": ..., "choices": [...], "basisHash": "...",
     "planHash": "...", "confirmation": { "expiresAt", "proof" },
     "idempotencyKey": "<uuid>", "secretValues": [] }`.
   - Archive : même enveloppe binaire avec métadonnées
     `{ "choices", "basisHash", "planHash", "confirmation", "idempotencyKey",
     "secretValues" }` ; `bundle` est lu depuis `project.json` et les octets
     d’assets sont vérifiés contre les SHA256 déclarés.
   - Le serveur exige `links:import`, les droits natifs de chaque opération et
     l’isolation RLS. Il n’y a ni installation implicite de package, ni
     téléchargement d’URL externe, ni activation automatique : le projet est
     créé inactif et les webhooks désactivés. Un rejeu avec la même clé
     d’idempotence renvoie le projet existant sans doublon ; une perte de
     réponse se répare par rejeu exact de la même demande.
   - Un package de template manquant ou non installable dans l’organisation
     produit un diagnostic explicite (`template_package_required`,
     `template_package_bytes_required`, `template_install_required`) et un plan
     non confirmable ; aucun projet incomplet activé n’est créé.
3. Refus de sécurité : une politique `registered` (approbation, 2FA, profil) ou
   `owner` ne peut jamais être dégradée silencieusement. Les exports/imports qui
   perdent une protection échouent explicitement.

## Exemples publics (trois orientations)

- `docs/examples/project-bundle-website-catalogue-v1.json` —
  `/project-bundles/project-bundle-website-catalogue-v1.json` : site dynamique
  avec catalogue `shared`, fiche de commande et données fictives sélectionnées.
- `docs/examples/project-bundle-assistant-v1.json` —
  `/project-bundles/project-bundle-assistant-v1.json` : assistant interne avec
  modèle de connaissances et source unifiée.
- `docs/examples/project-bundle-business-monitoring-v1.json` —
  `/project-bundles/project-bundle-business-monitoring-v1.json` : suivi métier
  avec modèle `ventes`, vue DSL `metric`, attachement déclaré et source unifiée.

Ces exemples sont validés par le parseur réel (`parseProjectBundle`) et le
schéma servi par `GET /api/project-bundles/schema`. Le skill agent externe est
`/project-bundles/SKILL.md` (source `skills/onirtech-project-bundle/SKILL.md`).
