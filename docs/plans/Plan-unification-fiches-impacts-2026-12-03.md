# Unification connaissances / photos / liens vers les modèles de fiches

- **Date** : 2026-12-03
- **Statut** : cadrage, aucun code métier engagé.
- **Objectif** : remplacer les objets séparés `Connaissance`, `Photo` et `Lien` par des
  **fiches** appartenant à des **modèles de fiches par défaut**, tout en conservant
  les routes, APIs et contrats actuels pendant la migration.

## Décisions déjà acquises

- Deux modèles par défaut distincts : `Photos` et `Liens`.
- Modèles par défaut **non modifiables** dans un premier temps.
- Stratégie de récupération portée par le modèle.
- Modèles par défaut :
  - `Connaissances` : titre, contenu ;
  - `Photos` : libellé, description, fichier ;
  - `Liens` : libellé, description, URL.
- Anciennes routes et anciens contrats conservés par des adaptateurs.
- La récupération est d’abord index/search/hybrid, avec stratégie au niveau du modèle.
- Recommandation retenue : abstraction de récupération avant migration des données.

## ADR à produire

| ADR | Titre | Objet |
|---|---|---|
| 0140 | Socle unifié des modèles de fiches | Modèle, fiche, version, champs, statuts, modèles par défaut non modifiables. |
| 0141 | Stratégies de récupération des fiches | `index`, `search`, `hybrid`, `indexFields`, sélection par identifiant, limites et coûts. |
| 0142 | Portée des modèles de fiches | `chatLinkIds` au niveau modèle, override temporaire par fiche, isolation inter-chatbots. |
| 0143 | Modèles par défaut et migration des données | Backfill connaissances/photos/liens, conservation des IDs, catégories, stockage, rollback. |
| 0144 | Compatibilité APIs, routes et templates | Anciennes routes, `/api/v1`, `ConnaissanceRef`, médias, data bindings, adaptateurs. |
| 0145 | IA de création de chatbot et import de connaissances | Brouillons IA, extraction, provisioning, écriture dans le modèle `Connaissances`. |
| 0146 | Runtime conversation unifié | Sources par modèle, plan d’intention, prompts, fallback, missions, cache et citations. |

Les ADR 0138 (assistants internes) et 0139 (historique conversations) sont déjà
livrées et ne font pas partie de ce lot.

## Impact — surfaces existantes

### A. Templates et rendu

Routes et contrats à conserver :

- `/liens/[id]/apercu`
- `/agent-beta`
- `/l/[token]`
- `/embed/[token]`
- `/embed/assistant/[linkId]`

Impacts :

- `TemplateHost` : ressources `media`, références `ConnaissanceRef`, blocs média ;
- `buildLinkContext` et `link-template.ts` ;
- data bindings `connaissances` / `medias` des templates ;
- documentation templates et SDK.

Principe : aucune route ne disparaît. Les anciens contrats sont servis par un
adaptateur vers les modèles de fiches par défaut.

### B. Création de chatbot par IA et import de connaissances

Impacts :

- `generate-chatbot-ai-draft.ts` ;
- `chatbot-ai-prompt.ts` ;
- `chatbot-ai-draft.ts` ;
- `manage-chatbot-builder.ts` ;
- `parse-build-turn.ts` ;
- `manage-chatbot-drafts.ts` ;
- `extract-knowledge-from-sources.ts` ;
- `/api/connaissances/ai/extract` ;
- `KnowledgeImportDialog` ;
- `builder-to-draft.ts`.

Le brouillon IA continue de produire des candidats `titre/contenu`. L’adaptateur
les écrit comme fiches du modèle par défaut `Connaissances`.

### C. Gestion de contenu

- Pages `/connaissances`, `/medias` ;
- formulaires `ConnaissanceForm`, `PhotoUploadForm`, `LienForm` ;
- panneaux `ConnaissancesTable`, `PhotosPanel`, `LiensPanel` ;
- conflits de connaissances ;
- filtres par créateur, catégories et portée ;
- APIs `/api/connaissances`, `/api/medias` ;
- APIs publiques `/api/v1/connaissances`, `/api/v1/medias` ;
- clés API `connaissances:*`, `medias:*` et OpenAPI.

Ces surfaces deviennent des vues/adaptateurs sur les fiches, sans rupture de contrat.

### D. Catégories et taxonomie

- `CATEGORY_CONTENT_TYPES = media | connaissance | link` ;
- `category_repository` et `CategoriesManager` ;
- rattachement des catégories aux connaissances et médias.

À prévoir : conversion des catégories vers les fiches, ou conservation d’une
taxonomie compatible par type de modèle.

### E. Configuration des chatbots

- `ChatbotDataStep`, `ChatbotDataSelection`, `ChatbotMissionField` ;
- `chatbot-config-draft.ts`, `chatbot-data-draft.ts`, `chatbot-draft-state.ts` ;
- `chatbot-information.ts` ;
- `chatbot-config.dataSelection` ;
- sélection `all` / `selected` des connaissances et médias ;
- `chatLink.sources.connaissances` et `sources.medias`.

Cible : sources par modèle de fiches. Les champs historiques restent lus via
adaptateur pendant la transition.

### F. Runtime de conversation

- `intent-analysis.ts` ;
- `runtime-plan.ts` ;
- `mission-sources.ts` ;
- `chatbot-data-runtime.ts` ;
- `send-message.ts` ;
- `mission-reply.ts` ;
- `select-connaissances.ts` ;
- `select-chat-media.ts` ;
- `link-template.ts` ;
- caches `runtime-cache-repositories.ts` ;
- sessions de recherche de fiches.

Cible : une seule notion de source « modèle de fiches » avec stratégie de
récupération. Les modes connaissances/médias restent des adaptateurs.

### G. Portée et autorisations

Aujourd’hui :

- `chatLinkIds` est porté par chaque connaissance ;
- `chatLinkIds` est porté par chaque média ;
- `chatLinkIds` est aussi porté par certaines fiches ;
- une fiche collectée est rattachée au chatbot via `chatLinkIds`.

Cible :

- `FicheModel.chatLinkIds` = portée par défaut ;
- `Fiche.chatLinkIds` = override temporaire de compatibilité ;
- audit des données existantes avant backfill pour éviter d’élargir un accès.

### H. Provisioning, reset et intégrité

- `chatbot-provisioning-repository.ts` copie les connaissances ;
- `reset-chatbot-test-data.ts` ;
- `verify-tenant.ts` ;
- seed et migrations de démonstration ;
- politiques de stockage et quota photo.

### I. Stockage et médias

- stockage disque/S3 des photos ;
- quota de stockage ;
- URL signées ;
- champs `fichier`, `url`, `mime`, `sizeBytes` à porter dans les modèles
  `Photos` et `Liens`.

### J. Recherche et outils

- `fiche-search-tool` et `tool-search` ;
- `plan-fiche-search` ;
- sessions de recherche ;
- projections de champs ;
- statuts de fiches.

La recherche structurée existante devient une stratégie possible, pas le seul
mécanisme de récupération.

## Points à trancher avant ADR 0142 / 0143

1. Les modèles par défaut sont-ils créés par organisation ou au niveau système ?
2. Quand un modèle est dupliqué, la portée et la stratégie sont-elles copiées ?
3. Les modèles par défaut peuvent-ils recevoir des fiches manuelles ?
4. La portée modèle s’applique-t-elle aux fiches collectées ?
5. Les catégories restent-elles une taxonomie transverse ou deviennent-elles
   des champs de fiche ?
6. Les anciennes APIs doivent-elles rester indéfiniment ou être dépréciées
   après une période de compatibilité ?

## Séquence recommandée

1. ADR 0140 et 0141.
2. Abstraction de récupération dans le runtime, sans migration.
3. ADR 0142 et audit des portées existantes.
4. ADR 0143 et backfill avec double lecture.
5. ADR 0144 pour les adaptateurs APIs/routes/templates.
6. ADR 0145 pour l’IA et l’import.
7. ADR 0146 pour le runtime unifié.
8. Bascule UI, nettoyage et suppression des chemins legacy.
