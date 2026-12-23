# ADR 0196 — Propriété des fiches et isolation par utilisateur authentifié

- **Statut :** Proposé — expérimental, validation d’isolation préalable, désactivé par défaut.
- **Date :** 2026-12-23
- **Références :** ADR-0175, ADR-0179, ADR-0193, ADR-0194, ADR-0195.
- **Portée :** propriété individuelle opt-in des fiches par un utilisateur inscrit, isolation RLS et refus des parcours non pris en charge en V1.

## Contexte

Les fiches sont isolées par organisation et les associations historiques par `app_user_id` ne portent pas de preuve durable de propriété privée. Certains modèles doivent pouvoir collecter des données individuelles sans exposer les fiches d’un utilisateur à un autre utilisateur du même lien ou de la même organisation.

## Décision

1. **Opt-in à la création d’un modèle.** `ownership_policy` vaut `shared` par défaut et devient `owner` uniquement à la création d’un nouveau modèle lorsque `ONIR_FICHE_OWNERSHIP=true`. La politique est immuable.
2. **Identité et marqueur durables.** La fiche réutilise `app_user_id` et ajoute `owner_link_id`, non nul pour une fiche privée même après suppression du compte ou du modèle. Aucune duplication dans le JSONB ; `owner_id` est une projection système en lecture seule du catalogue de vues métier, réservée et non modifiable.
3. **Identité serveur uniquement.** La création d’une fiche privée exige une session `registered` vérifiée pour le bon lien et la bonne organisation. Contact, OTP, anonyme et session expirée ou révoquée sont refusés ; les identités fournies dans le JSON de collecte sont ignorées ou refusées.
4. **Défense en profondeur PostgreSQL.** La migration `0174_fiche_ownership.sql` ajoute les triggers d’immutabilité et d’attribution, ainsi qu’une politique RLS `RESTRICTIVE` AND-ée avec l’isolation tenant. Le contexte `app.fiche_access`, `app.fiche_app_user_id` et `app.fiche_link_id` est transaction-local. Sans contexte, les fiches privées sont exclues ; le backoffice n’accède qu’avec un contexte serveur explicite.
5. **Pas de cache partagé.** Les vues individuelles désactivent le cache runtime partagé. Search V2, templates, ressources et assistant ne doivent jamais retomber sur un périmètre global.
6. **Limites V1 explicites.** La création manuelle backoffice d’une fiche privée, le changement de propriétaire, la migration de fiches existantes, le partage complexe, l’export/import individuel, l’usage comme modèle de profil et les sous-modèles privés sont refusés.

## Conséquences

- Le flag reste `false` hors environnement isolé de validation.
- Une activation exige la vérification réelle des migrations, de la RLS avec un rôle runtime non owner/non BYPASSRLS, des ressources signées, des historiques et des parcours chat/templates/recherche.
- Les parcours non branchés échouent sans données privées ; ils ne doivent pas être remplacés par un repli partagé.
