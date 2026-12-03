# Plan confirmé — Unification des connaissances, photos et liens vers les fiches

- **Date** : 2026-12-03
- **Statut** : plan validé pour préparation ; aucun code métier engagé.
- **Principe directeur** : abstraire la récupération avant de migrer les données.

## 1. Décisions confirmées

### Modèles

- Trois modèles par défaut :
  - `Connaissances` : `titre`, `contenu` ;
  - `Photos` : `libelle`, `description`, `fichier` ;
  - `Liens` : `libelle`, `description`, `url`.
- Deux modèles distincts pour les médias : `Photos` et `Liens`.
- Les modèles par défaut sont **non modifiables** dans un premier temps.
- Les fiches restent éditables.
- Pour personnaliser un modèle par défaut, on le duplique.

### Récupération

- Stratégie portée par le modèle dans un premier temps.
- Une surcharge par chatbot pourra être ajoutée plus tard.
- Stratégies cibles :
  - `index` : 1..N champs d’index présentés au LLM ; retour par identifiant de fiche ;
  - `search` : recherche structurée existante ;
  - `hybrid` : recherche structurée puis fallback par index/titre.
- Le LLM ne sélectionne jamais un titre comme autorité : il sélectionne un identifiant stable.

### Portée

- `FicheModel.chatLinkIds` devient la portée par défaut.
- `Fiche.chatLinkIds` reste un **override temporaire de compatibilité**.
- Objectif : ne pas élargir ni réduire les droits existants pendant la migration.

### Compatibilité

- Toutes les anciennes routes restent accessibles.
- Les anciens contrats templates restent disponibles.
- Les anciennes APIs connaissances/médias restent des adaptateurs.
- La migration est progressive : double lecture, feature flag, rollback.

## 2. ADR

| ADR | Titre | Statut |
|---|---|---|
| 0140 | Socle unifié des modèles de fiches | À rédiger |
| 0141 | Stratégies de récupération des fiches | À rédiger |
| 0142 | Portée des modèles de fiches | À rédiger |
| 0143 | Modèles par défaut et migration des données | À rédiger |
| 0144 | Adaptateurs APIs, routes et templates | À rédiger |
| 0145 | IA de création de chatbot et import de connaissances | À rédiger |
| 0146 | Runtime conversation unifié | À rédiger |

Documents existants :

- ADR-0138 : assistants internes ;
- ADR-0139 : historique conversations ;
- `docs/plans/Plan-unification-fiches-impacts-2026-12-03.md` : inventaire d’impact.

## 3. Séquence par lots

### Lot 0 — ADR et décisions

- Rédiger ADR-0140 et ADR-0141.
- Figer le schéma `FicheModel` / `Fiche`.
- Figer le contrat `retrieval`.
- Figer la règle de portée modèle + override fiche.

**Sortie** : ADR validées, aucun code métier.

### Lot 1 — Abstraction de récupération

Objectif : valider index/search/hybrid **sans migrer les données**.

- Créer une interface de stratégie de récupération.
- Adapter les connaissances existantes à une stratégie `index`.
- Adapter les médias existants à une stratégie `index` (libellé).
- Conserver les fiches actuelles en stratégie `search`.
- Le runtime choisit une stratégie par source/modèle.
- Tests de non-régression sur les conversations existantes.

**Aucune migration de table, aucun changement de routes.**

### Lot 2 — Audit et modèle cible

- Auditer les `chatLinkIds` réels des connaissances, photos, liens et fiches.
- Auditer les catégories par type de contenu.
- Définir les modèles par défaut par organisation.
- Définir `legacy_id` / `legacy_kind` pour la correspondance.
- Décider du sort des catégories transverses.

**Sortie** : rapport d’audit + schéma de migration.

### Lot 3 — Modèles par défaut et backfill

- Créer les modèles `Connaissances`, `Photos`, `Liens`.
- Migrer les enregistrements existants en fiches.
- Conserver les identifiants historiques dans `legacy_id`.
- Migrer les catégories.
- Migrer les fichiers photo et les URLs.
- Conserver les statuts actifs/inactifs.
- Poser les portées modèle et les overrides de compatibilité.
- Activer la double lecture.
- Prévoir un rollback par feature flag.

### Lot 4 — Configuration chatbot et runtime

- Introduire les sources par modèle de fiches.
- Conserver les adaptateurs `sources.connaissances` et `sources.medias`.
- Basculer le plan d’intention et les prompts sur les modèles.
- Inclure les modèles par défaut dans l’outil de recherche de fiches.
- Adapter les caches runtime.
- Conserver les citations/références de connaissances et médias.

### Lot 5 — IA, import, APIs, UI et templates

- Adapter la génération IA : `knowledge[]` devient des fiches du modèle `Connaissances`.
- Adapter l’extraction de connaissances et l’import.
- Adapter le provisioning et les invitations.
- Conserver les APIs v1 par adaptateurs.
- Transformer les pages Connaissances/Médias/Liens en vues filtrées sur les fiches.
- Conserver toutes les routes templates et data bindings.
- Mettre à jour la documentation et les tests.

### Lot 6 — Bascule et nettoyage

- Basculer la lecture principale sur les fiches.
- Passer les anciens chemins en lecture seule.
- Supprimer les caches et tables legacy après validation.
- Décider de la dépréciation des anciennes APIs.

## 4. Points d’impact confirmés

### A. Templates

Routes conservées :

- `/liens/[id]/apercu`
- `/agent-beta`
- `/l/[token]`
- `/embed/[token]`
- `/embed/assistant/[linkId]`

Contrats conservés :

- `TemplateHost` ;
- `ConnaissanceRef` ;
- blocs média ;
- data bindings `connaissances` / `medias`.

Un adaptateur traduit les anciennes références vers les fiches par défaut.

### B. Création IA et récupération IA

- `generate-chatbot-ai-draft.ts`
- `chatbot-ai-prompt.ts`
- `chatbot-ai-draft.ts`
- `manage-chatbot-builder.ts`
- `manage-chatbot-drafts.ts`
- `extract-knowledge-from-sources.ts`
- `/api/connaissances/ai/extract`
- `KnowledgeImportDialog`
- `builder-to-draft.ts`
- provisioning IA

Le format `titre/contenu` est conservé en entrée, puis écrit dans le modèle `Connaissances`.

### Autres surfaces

- pages et formulaires connaissances / photos / liens ;
- catégories ;
- sélection de sources des chatbots ;
- intention, plan runtime, prompts et missions ;
- APIs publiques v1 et clés API ;
- stockage photo, quotas et URL signées ;
- provisioning, reset et vérification tenant ;
- caches runtime ;
- outil de recherche de fiches ;
- documentation et tests.

## 5. Garanties de migration

- aucune route supprimée ;
- aucune API supprimée pendant la transition ;
- aucun modèle par défaut modifiable ;
- aucune perte d’identifiant legacy ;
- aucune modification silencieuse de portée ;
- double lecture avant bascule ;
- rollback possible par feature flag.

## 6. Prochaine action

Rédiger ADR-0140 et ADR-0141, puis démarrer le lot 1 sans toucher aux données.
