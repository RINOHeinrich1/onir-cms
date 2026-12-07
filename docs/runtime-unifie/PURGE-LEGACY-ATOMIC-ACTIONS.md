# Plan d’exécution atomique — purge legacy

Référence : `PLAN-PURGE-LEGACY.md`.
Règle : une action = un fichier, une route, une migration ou un test clairement
identifiable. Les actions sont ordonnées et ne doivent pas être fusionnées hors
des lots indiqués.

## État initial

```text
Code de purge appliqué : non
APIs médias/connaissances : à supprimer
Catégories métier : à supprimer
/leads : à consolider puis supprimer
Triggers/tables legacy : à supprimer après backfill
Production : non touchée
```

---

# Lot 0 — Préparation

## A000 — Figer et auditer

- [ ] vérifier `git status` ;
- [ ] noter le HEAD ;
- [ ] exécuter typecheck/tests/build de référence ;
- [ ] inventorier les consommateurs API ;
- [ ] compter les lignes legacy ;
- [ ] vérifier les fichiers S3 concernés.

## A001 — Décision fichiers Leads

Décision : suppression de l’onglet Fichiers Leads.

- [x] supprimer `/leads?onglet=fichiers` ;
- [x] supprimer `LeadFilesTable` ;
- [x] ne pas créer `/donnees/fichiers`.

## A002 — Décision catégories

Décision : suppression complète, sans export historique.

- [x] supprimer la fonctionnalité Catégories ;
- [x] aucun export de catégories ;
- [x] aucun backfill catégories.

---

# Lot 1 — Consolidation Leads → Données

## A010 — Archive filter backend

- [ ] ajouter le filtre `archive` dans `/donnees/[key]` ;
- [ ] défaut : actives ;
- [ ] valeurs : `actives`, `archivees`, `toutes` ;
- [ ] transmettre à `listFiches`.

## A011 — Archive filter UI

- [ ] ajouter le sélecteur dans `donnees/[key]/page.tsx` ;
- [ ] préserver la recherche `q` ;
- [ ] afficher le compteur actives/archivées.

## A012 — Archive action

- [ ] exposer Archiver/Désarchiver dans la carte ou le détail fiche ;
- [ ] réutiliser `PATCH /api/fiches/:id` ;
- [ ] mettre à jour la liste après action ;
- [ ] toast de succès/erreur.

## A013 — Liens et statuts

- [ ] conserver les filtres par lien ;
- [ ] conserver les filtres par statut ;
- [ ] conserver le libellé prospect.

## A014 — Fichiers

Décision : suppression.

- [x] supprimer l’onglet Fichiers Leads ;
- [x] supprimer `LeadFilesTable` ;
- [x] ne pas créer `/donnees/fichiers`.

## A015 — Tests Leads

- [ ] actives par défaut ;
- [ ] archivées masquées ;
- [ ] filtre toutes ;
- [ ] archivage/désarchivage ;
- [ ] fichiers ;
- [ ] permissions.

## A016 — Suppression Leads

- [ ] retirer `/leads` du menu ;
- [ ] supprimer `src/app/(dashboard)/leads/page.tsx` ;
- [ ] supprimer `src/app/(dashboard)/leads/[id]/page.tsx` ;
- [ ] supprimer `FichesTable` si plus utilisé ;
- [ ] supprimer tests/permissions orphelins.

---

# Lot 2 — Catégories

## A020 — UI

- [ ] retirer `/categories` du menu ;
- [ ] supprimer `src/app/(dashboard)/categories` ;
- [ ] supprimer `src/components/categories/*` ;
- [ ] retirer le sélecteur de catégories de `DataRecordDialog` ;
- [ ] retirer les actions de catégories de `DataBulkEditor`.

## A021 — API

- [ ] supprimer `/api/categories` ;
- [ ] supprimer `/api/categories/[id]` ;
- [ ] supprimer `/api/categories/assignments`.

## A022 — Domaine/repository

- [ ] retirer `categoryIds` de `DataFiche` ;
- [ ] retirer `categoryIds` de `DataFicheInput` ;
- [ ] retirer `categoryIds` de `pgFicheRepository` ;
- [ ] supprimer `pgCategoryRepository` ;
- [ ] supprimer les tests catégories.

## A023 — SQL

- [ ] supprimer `fiche_categories` ;
- [ ] supprimer `link_categories` ;
- [ ] supprimer `categories` ;
- [ ] supprimer `media_categories` ;
- [ ] supprimer `connaissance_categories`.

---

# Lot 3 — Lecture fiches pour les templates

## A030 — Contrat SDK

- [ ] conserver `media` et `knowledge` dans le SDK ;
- [ ] ne pas modifier `TemplateContext` ;
- [ ] ne pas changer `ctx.resources.media`.

## A031 — Hôte template

- [ ] remplacer `pgMediaRepository` par la lecture fiches dans `TemplateHost` ;
- [ ] vérifier `resources.media.photos` ;
- [ ] vérifier `resources.media.liens`.

## A032 — Pages publiques

- [ ] `/l/[token]` ;
- [ ] `/embed/[token]` ;
- [ ] `/embed/assistant/[linkId]` ;
- [ ] `/liens/[id]/apercu`.

## A033 — Ressource signée

- [ ] `/api/chat/template-resource` ;
- [ ] conserver les signatures ;
- [ ] vérifier les images internes.

## A034 — Tests templates

- [ ] photos ;
- [ ] liens ;
- [ ] ressources internes ;
- [ ] absence de fuite.

---

# Lot 4 — Assistant et quotas

## A040 — Assistant

- [ ] migrer `KnowledgeImportDialog` vers les fiches ;
- [ ] ou supprimer le parcours ;
- [ ] vérifier `AssistantWidget`.

## A041 — Quotas

- [ ] remplacer `medias.size_bytes` par la ressource de fiche ;
- [ ] vérifier les calculs de quota ;
- [ ] tests.

---

# Lot 5 — Suppression des APIs

## A050 — Routes internes

- [ ] `/api/medias` ;
- [ ] `/api/medias/photo` ;
- [ ] `/api/medias/[id]` ;
- [ ] `/api/medias/[id]/file` ;
- [ ] `/api/connaissances` ;
- [ ] `/api/connaissances/[id]` ;
- [ ] `/api/connaissances/conflicts` ;
- [ ] `/api/connaissances/ai` ;
- [ ] `/api/connaissances/ai/extract` ;
- [ ] `/api/connaissances/scope-options`.

## A051 — Routes publiques

- [ ] `/api/v1/medias` ;
- [ ] `/api/v1/medias/[id]` ;
- [ ] `/api/v1/medias/[id]/file` ;
- [ ] `/api/v1/connaissances` ;
- [ ] `/api/v1/connaissances/[id]`.

## A052 — Application publique

- [ ] supprimer `src/application/public-api/medias.ts` ;
- [ ] supprimer `src/application/public-api/connaissances.ts` ;
- [ ] supprimer leurs tests.

## A053 — Use cases

- [ ] supprimer `manage-medias` ;
- [ ] supprimer les use cases connaissances ;
- [ ] supprimer les tests associés.

## A054 — Repositories

- [ ] supprimer `media-repository` ;
- [ ] supprimer `connaissance-repository` ;
- [ ] supprimer `unified-fiche-runtime-repository` ou le remplacer entièrement.

## A055 — Vérification writers

- [ ] `grep` aucun `INTO medias` / `INTO base_connaissances` ;
- [ ] aucun import legacy ;
- [ ] aucun appel API supprimé.

---

# Lot 6 — Backfill production

## A060 — Backup

- [ ] dump PostgreSQL ;
- [ ] test de restauration ;
- [ ] export compteurs.

## A061 — Dry-run

- [ ] compter les lignes à migrer ;
- [ ] détecter les doublons `(organization_id, legacy_kind, legacy_id)` ;
- [ ] vérifier les modèles `connaissances`, `photos`, `liens`.

## A062 — Backfill modèles

- [ ] `ensure_default_fiche_models` pour chaque organisation ;
- [ ] vérifier les modèles existants ;
- [ ] aucun écrasement custom.

## A063 — Backfill connaissances

- [ ] insertion `fiches` legacy_kind `connaissance` ;
- [ ] mapping scope ;
- [ ] mapping statut ;
- [ ] mapping données.

## A064 — Backfill médias

- [ ] photos ;
- [ ] liens ;
- [ ] fichier/mime/taille ;
- [ ] scope/statut.

## A065 — Liens

- [ ] backfill `fiche_chat_links` ;
- [ ] vérifier les liens autorisés ;
- [ ] aucun lien cross-tenant.

## A066 — Parité

- [ ] compteurs legacy = fiches ;
- [ ] aucune fiche orpheline ;
- [ ] aucune catégorie à migrer ;
- [ ] fichiers présents.

---

# Lot 7 — Suppression SQL

## A070 — Backup final

- [ ] dump avant DROP ;
- [ ] validation restauration.

## A071 — Triggers

- [ ] `organizations_default_fiche_models` ;
- [ ] `base_connaissances_sync_fiche` ;
- [ ] `medias_sync_fiche` ;
- [ ] `connaissance_categories_sync_fiche` ;
- [ ] `media_categories_sync_fiche`.

## A072 — Fonctions

- [ ] `ensure_default_fiche_models` ;
- [ ] `sync_default_models_for_org` ;
- [ ] `sync_connaissance_fiche` ;
- [ ] `sync_media_fiche` ;
- [ ] `sync_connaissance_category_fiche` ;
- [ ] `sync_media_category_fiche`.

## A073 — Vues

- [ ] `template_read.v_connaissance_categories` ;
- [ ] `template_read.v_media_categories`.

## A074 — Tables

- [ ] `base_connaissances` ;
- [ ] `medias` ;
- [ ] `media_categories` ;
- [ ] `connaissance_categories` ;
- [ ] `categories` ;
- [ ] `fiche_categories` ;
- [ ] `link_categories`.

## A075 — Colonnes

- [x] supprimer `fiches.legacy_id` ;
- [x] supprimer `fiches.legacy_kind` ;
- [x] supprimer les autres colonnes legacy devenues inutiles.

---

# Lot 8 — Validation

## A080 — Non-régression

- [ ] Search V2 ;
- [ ] Index ;
- [ ] Recherche V1 ;
- [ ] Hybride ;
- [ ] fiches ;
- [ ] templates ;
- [ ] SDK ;
- [ ] quotas.

## A081 — HTTP

- [ ] page publique ;
- [ ] chat ;
- [ ] ressources ;
- [ ] fiches ;
- [ ] templates ;
- [ ] quotas.

## A082 — PostgreSQL

- [ ] backfill idempotent ;
- [ ] aucune table legacy ;
- [ ] aucun trigger legacy ;
- [ ] aucune fonction legacy.

## A083 — Rapport final

- [ ] typecheck ;
- [ ] Biome ;
- [ ] tests unitaires ;
- [ ] intégration ;
- [ ] build ;
- [ ] smoke ;
- [ ] commit ;
- [ ] état préprod ;
- [ ] limites résiduelles.

---

# Ordre d’exécution

```text
Lot 0
Lot 1
Lot 2
Lot 3
Lot 4
Lot 5
Lot 6
Lot 7
Lot 8
```

Les lots 1 et 2 peuvent avancer en parallèle.
Les lots 3 et 4 doivent précéder le lot 5.
Le lot 6 doit précéder le lot 7.
Le lot 8 clôt la purge.
