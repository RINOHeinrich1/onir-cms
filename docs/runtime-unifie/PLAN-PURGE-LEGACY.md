# Plan de purge du stockage legacy et de backfill

## Objectif

Supprimer progressivement les tables, triggers, repositories et UI historiques
`base_connaissances` / `medias`, tout en conservant les APIs publiques
compatibles en façade.

Principe :

```text
API publique conservée
→ interface REST et paramètres inchangés
→ implémentation interne sur les fiches
```

Aucune interface produit ne doit dépendre directement des tables legacy avant
la suppression.

---

## 1. Inventaire

### APIs à supprimer

Aucun utilisateur ni application connue ne consomme ces APIs. Il n’y a donc pas
de contrat de compatibilité à maintenir.

```text
/api/v1/medias
/api/v1/medias/:id
/api/v1/medias/:id/file
/api/v1/connaissances
/api/v1/connaissances/:id

/api/medias
/api/medias/photo
/api/medias/:id
/api/medias/:id/file
/api/connaissances
/api/connaissances/:id
/api/connaissances/conflicts
/api/connaissances/ai
/api/connaissances/ai/extract
/api/connaissances/scope-options
```

### Pages UI candidates à la suppression

```text
src/app/(dashboard)/medias/page.tsx
src/app/(dashboard)/connaissances/page.tsx
```

À vérifier par recherche d’imports, navigation et analytics avant suppression.

### Composants UI candidats

```text
src/components/medias/*
src/components/connaissances/*
src/components/links/ChatbotDataSelection.tsx
src/components/assistant/KnowledgeImportDialog.tsx
```

`ChatbotDataSelection` doit être supprimé s’il n’est plus importé.

`KnowledgeImportDialog` ne peut être supprimé qu’après migration de
`AssistantWidget`.

### Dépendances encore actives

- `/categories` est dans le menu et utilise encore :
  ```text
  media_categories
  connaissance_categories
  ```
- Les templates publics utilisent encore `pgMediaRepository` :
  ```text
  /l/[token]
  /embed/[token]
  /embed/assistant/[linkId]
  /liens/[id]/apercu
  /api/chat/template-resource
  ```
- `storage-quota-repository` lit encore `medias`.

---

## 2. Ordre de migration

### Phase A — Audit d’usage

- [ ] vérifier les imports de chaque page/composant ;
- [ ] vérifier les accès URL directs ;
- [ ] vérifier les logs API ;
- [ ] vérifier les consommateurs de l’API publique ;
- [ ] vérifier les médias utilisés par les templates publics ;
- [ ] vérifier les catégories réellement utilisées ;
- [ ] compter `categories`, `fiche_categories`, `link_categories` et associations legacy ;
- [ ] exporter les catégories si des données doivent être conservées hors production.

### Phase B — Suppression de l’UI morte

- [ ] supprimer `/medias` ;
- [ ] supprimer `/connaissances` ;
- [ ] supprimer les composants associés ;
- [ ] supprimer `ChatbotDataSelection` s’il est orphelin ;
- [ ] migrer `KnowledgeImportDialog` ou le supprimer avec son parcours ;
- [ ] vérifier qu’aucun lien ne subsiste.

### Phase C — Suppression des APIs

- [ ] supprimer les routes `/api/medias*` ;
- [ ] supprimer les routes `/api/connaissances*` ;
- [ ] supprimer les routes `/api/v1/medias*` ;
- [ ] supprimer les routes `/api/v1/connaissances*` ;
- [ ] supprimer la documentation API correspondante ;
- [ ] supprimer les tests API correspondants ;
- [ ] vérifier qu’aucun client interne ne les appelle encore.

Aucune compatibilité de chemin, de paramètre ou d’identifiant legacy n’est
nécessaire.

### Phase D — Suppression de la fonctionnalité Catégories

Décision de périmètre : la fonctionnalité Catégories est retirée pour le moment.
Elle n’a pas d’exploitation runtime actuelle et sera réintroduite plus tard, si
besoin, sous une nouvelle conception.

- [ ] supprimer `/categories` et son entrée de menu ;
- [ ] supprimer `/api/categories` et `/api/categories/assignments` ;
- [ ] supprimer les composants `categories/*` ;
- [ ] retirer `categoryIds` de l’édition et de l’édition en masse des fiches ;
- [ ] retirer `categoryIds` du domaine, des DTO et du repository de fiches ;
- [ ] supprimer `fiche_categories` ;
- [ ] supprimer `categories` ;
- [ ] supprimer `link_categories` ;
- [ ] supprimer les tests et permissions `categories:*` devenus inutiles ;
- [ ] vérifier qu’aucune projection ou template ne dépend des catégories.

### Phase E — Templates publics

- [ ] remplacer `pgMediaRepository` par la lecture fiches ;
- [ ] vérifier les images, liens et ressources signées ;
- [ ] vérifier les aperçus et embeds.

### Phase F — Quotas

- [ ] remplacer la lecture `medias.size_bytes` par la ressource de fiche ;
- [ ] préserver les calculs de quota.

---

## 3. Arrêt des écritures legacy

Après migration :

- [ ] plus aucune écriture dans `base_connaissances` ;
- [ ] plus aucune écriture dans `medias` ;
- [ ] plus aucune écriture dans `media_categories` ;
- [ ] plus aucune écriture dans `connaissance_categories` ;
- [ ] plus aucun repository legacy appelé par une interface finale.

Critère :

```text
grep des writers legacy = 0
```

Les triggers ne doivent être supprimés qu’après ce critère.

---

## 4. Backfill production

### Avant maintenance

- [ ] backup PostgreSQL ;
- [ ] test de restauration ;
- [ ] export des compteurs legacy ;
- [ ] vérification des modèles par défaut ;
- [ ] vérification de `fiches_legacy_uidx`.

### Pendant la fenêtre

1. [ ] geler les écritures legacy ;
2. [ ] exécuter le backfill connaissances ;
3. [ ] exécuter le backfill médias ;
4. [ ] exécuter le backfill catégories ;
5. [ ] exécuter le backfill liens de chatbots ;
6. [ ] comparer les compteurs ;
7. [ ] vérifier les doublons ;
8. [ ] vérifier les orphelins ;
9. [ ] vérifier les fichiers et ressources ;
10. [ ] smoke tests.

### Mapping de backfill

```text
base_connaissances.id
→ fiches.legacy_id + legacy_kind='connaissance'

medias.id
→ fiches.legacy_id + legacy_kind='media_photo'|'media_lien'
```

Les modèles associés :

```text
connaissances
photos
liens
```

Le backfill doit être idempotent :

```text
ON CONFLICT (organization_id, legacy_kind, legacy_id)
DO NOTHING
```

### Contrôles de parité

- [ ] nombre de lignes legacy = nombre de fiches mappées ;
- [ ] aucune fiche legacy orpheline ;
- [ ] même statut actif/archivé ;
- [ ] même portée ;
- [ ] mêmes liens chatbots ;
- [ ] mêmes catégories ;
- [ ] mêmes fichiers photo ;
- [ ] mêmes contenus.

---

## 5. Suppression finale

### Triggers

```text
organizations_default_fiche_models
base_connaissances_sync_fiche
medias_sync_fiche
connaissance_categories_sync_fiche
media_categories_sync_fiche
```

### Fonctions

```text
ensure_default_fiche_models
sync_default_models_for_org
sync_connaissance_fiche
sync_media_fiche
sync_connaissance_category_fiche
sync_media_category_fiche
```

### Tables et vues

```text
base_connaissances
medias
media_categories
connaissance_categories
categories
fiche_categories
link_categories
template_read.v_connaissance_categories
template_read.v_media_categories
```

### Ordre

```text
1. triggers
2. fonctions
3. vues
4. tables
5. colonnes legacy devenues inutiles
```

---

## 6. Validation

### Non-régression

- [ ] API v1 médias ;
- [ ] API v1 connaissances ;
- [ ] catégories ;
- [ ] templates publics ;
- [ ] embeds ;
- [ ] aperçus ;
- [ ] quotas ;
- [ ] Search V2 ;
- [ ] Index/V1/Hybride ;
- [ ] import/export de modèles.

### Tests PostgreSQL

- [ ] backfill idempotent ;
- [ ] unicité legacy ;
- [ ] rollback ;
- [ ] compteurs ;
- [ ] fichiers.

### HTTP

- [ ] CRUD média via API publique ;
- [ ] CRUD connaissance via API publique ;
- [ ] catégories ;
- [ ] ressources de templates.

---

## 7. Rollback

Avant suppression :

- dump complet ;
- conservation des tables legacy jusqu’à validation ;
- image applicative précédente ;
- procédure de restauration testée.

Après suppression :

- rollback uniquement par restauration ;
- aucune dépendance applicative legacy ne doit subsister.

---

## 8. Critères de sortie

```text
aucune UI finale ne dépend des tables legacy
aucun writer legacy
APIs publiques compatibles via fiches
backfill parité validé
triggers supprimés
fonctions supprimées
tables supprimées
smoke tests OK
rollback documenté
```

---

## 9. Décision

- Les APIs médias/connaissances sont supprimées.
- Les pages et writers legacy sans interface finale sont supprimés.
- Les catégories sont supprimées et pourront être réintroduites plus tard.
- Les templates publics lisent les fiches.
- Les triggers et tables ne sont supprimés qu’après arrêt total des écritures
  legacy et validation du backfill.

## Vérification SDK

Le SDK `packages/template-sdk` ne contient aucun appel direct à :

```text
/api/medias
/api/connaissances
/api/v1/medias
/api/v1/connaissances
```

Il ne fait pas de `fetch` vers ces routes.

Le SDK expose en revanche des capacités et ressources de template :

```text
media
knowledge
```

Ces éléments font partie du contrat hôte et doivent être conservés.

L’hôte devra continuer à fournir :

```text
ctx.resources.media
```

mais en lisant les fiches, et non les tables legacy.

`TemplateEditorCategory` dans le SDK est une catégorie d’éditeur
(`content`, `appearance`, `action`) et n’a aucun rapport avec les catégories
métier supprimées.

Conclusion SDK :

```text
contrat SDK conservé
aucune dépendance aux APIs legacy
ressources media/knowledge alimentées par les fiches
catégories métier supprimables sans impact SDK
```

## Consolidation UI — suppression de `/leads`

### Décision

La page `/leads` est une vue de prospection historique. Elle doit être retirée
au profit de `/donnees`, après parité fonctionnelle.

### Fonctionnalités à conserver dans `/donnees`

- [ ] filtre d’archivage :
  - actives par défaut ;
  - archivées masquées ;
  - filtre « toutes » ;
- [ ] action Archiver / Désarchiver ;
- [ ] affichage du statut actif/archivé ;
- [ ] filtres par lien ;
- [ ] filtres par statut de qualification ;
- [ ] libellé prospect ;
- [ ] regroupement par lien/statut ;
- [ ] accès aux fichiers récupérés ;
- [ ] accès à la fiche depuis un fichier ;
- [ ] compteur actives/archivées.

### Routes

- [ ] `/donnees/[key]` accepte un filtre d’archive ;
- [ ] `/donnees/[key]` utilise `listFiches` avec filtre serveur ;
- [ ] `/donnees/[key]/[id]` expose l’action d’archivage ;
- [ ] `/api/fiches/:id` est réutilisé pour `archivee` ;
- [ ] `/api/v1/fiches/:id/archive` et `unarchive` restent compatibles.

### Fichiers

Si l’onglet Fichiers de `/leads` est jugé nécessaire :

- [ ] déplacer l’onglet vers `/donnees/fichiers` ;
- [ ] conserver les liens vers les fiches ;
- [ ] conserver les liens prospects ;
- [ ] conserver les téléchargements.

Sinon :

- [ ] supprimer `LeadFilesTable` ;
- [ ] supprimer `/leads?onglet=fichiers`.

### Suppression finale

- [ ] retirer `/leads` du menu ;
- [ ] supprimer `/leads/page.tsx` ;
- [ ] supprimer `/leads/[id]` après vérification des anciens liens ;
- [ ] supprimer `FichesTable` si plus utilisé ;
- [ ] supprimer `LeadFilesTable` si l’onglet est supprimé ;
- [ ] supprimer les tests et permissions `project:*` devenus inutiles ;
- [ ] conserver les redirections nécessaires pour les anciennes notifications.

### Critère de sortie

```text
/donnees couvre les fiches actives et archivées
les filtres essentiels existent
les fichiers sont accessibles ou explicitement supprimés
aucun parcours final ne dépend de /leads
```

## Vérification Lot 3 — templates et SDK

Vérification effectuée sur le code actuel :

- `pgMediaRepository` lit et écrit déjà dans `fiches`, pas dans `medias` ;
- `pgConnaissanceRepository` lit et écrit déjà dans `fiches` ;
- les pages `/l/[token]`, `/embed/*`, `/liens/[id]/apercu` utilisent déjà
  `pgMediaRepository` ;
- le SDK n’appelle aucune API legacy ;
- `ctx.resources.media` reste le contrat à conserver.

Conclusion :

```text
Lot 3 déjà satisfait fonctionnellement
aucune modification de template
aucune modification SDK
aucune republication nécessaire
```

Reste seulement à supprimer les wrappers legacy devenus inutiles, les APIs
publiques sans consommateur, le fallback quota après backfill et les tables.

## Dette future — migration de l’assistant

L’API interne `/api/connaissances` est conservée pour le moment. Elle utilise
déjà les fiches et ne bloque pas la suppression des tables legacy.

Migration future à planifier :

1. remplacer `/api/connaissances/scope-options` par la lecture des liens ;
2. remplacer `/api/connaissances/conflicts` par une lecture des fiches du
   modèle `connaissances` ;
3. remplacer `POST /api/connaissances` par `POST /api/fiches` ;
4. remplacer `PATCH /api/connaissances/:id` par `PATCH /api/fiches/:id` ;
5. conserver l’extraction IA dans un endpoint dédié ;
6. adapter `KnowledgeImportDialog` ;
7. conserver les scopes `chatLinkIds` et le comportement de fusion ;
8. supprimer l’API interne après validation ;
9. ajouter les tests de conflits, création, mise à jour et scopes.

Cette migration n’est pas un prérequis à la suppression des tables legacy.
