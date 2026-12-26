# ADR 0196 — Propriété des fiches et isolation par utilisateur authentifié

- **Statut :** Proposé — expérimental, fonctionnellement qualifié en local (2026-12-25), désactivé par défaut.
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

## Qualification fonctionnelle locale (2026-12-25)

**Statut de qualification :** fonctionnellement qualifiée en local sur la base du commit `3621ab03`, avec le harnais Immersive final `7f7ae972`. Ces résultats sont **consolidés à partir de plusieurs exécutions** (phases complètes et rejeux ciblés), et **non issus d’un run unique**. Aucun déploiement, aucune publication SDK/Starter et aucun changement produit n’ont été effectués pour cette consolidation.

### Résultats consolidés — 11 scénarios PASS

| ID | Résultat | Preuve conservée |
|---|---|---|
| 05 | PASS | Promotion réelle du zéro dans l’UI montée : contrat +1, badge « À revalider » sans reload, clic Revalider, HTTP 200, version/empreintes SQL, badge compatible après reload (`report-ui.json`, `report-expiry.json`). |
| 09 | PASS | Search V2 réel Alice puis Bob : planification propre à chaque conversation, fiche source du propriétaire, marqueur dans le texte final, aucun marqueur étranger (`evidence-09.json`). |
| 10 | PASS | Assistant Starter OFF, Alice/Bob : appel réel au fournisseur autorisé, aucune carte `business_view`, aucun marqueur privé. |
| 11 | PASS | Assistant Immersive OFF, Alice/Bob : appel réel au fournisseur autorisé, aucune carte `business_view`, aucun marqueur privé. |
| 12 | PASS | Assistant Starter ON : paramètre `categorie=B`, carte de l’attachement exact, ligne B et total 200, texte final correspondant, ni A ni l’autre compte (`diag-report3.json`). |
| 13 | PASS | Template Starter 1.14.0 : cartes réellement visibles pour Alice puis Bob par réouverture des conversations créées par 12, sans second chat IA (`diag-report3.json`). |
| 14 | PASS | Assistant Immersive ON : paramètre `categorie=B`, ligne B et total 200, texte final correspondant, aucune fuite A/autre compte (`diag-report3.json`). |
| 15 | PASS | Template Immersive 4.48.0 : cartes réellement visibles pour Alice puis Bob, source du propriétaire uniquement (`evidence-15.json`, obtenu avec le harnais `3621ab03`). |
| 17 | PASS | URL signée issue du vrai chat, clic dans l’iframe d’organisation, action Host, popup même ressource, HTTP 200 et SHA256 des octets PNG. |
| 18 | PASS | Ressource privée réelle : iframe et octets, rejeu et révocation sur deux nœuds ; Alice 200/SHA256 ; Bob et anonyme refusés ; logout réel et ancien cookie refusé sur les deux nœuds. |
| 18b | PASS | Expiration naturelle après TTL de production 1 h, sans changement d’horloge/TTL/signature : URL du chat expirée 404 ; nouveau login Alice et nouvelle projection du même message, URL fraîche 200 avec les mêmes octets (`report-expiry.json`). |

### Corrections et commits associés

- `1112b083` — intégration du kit de qualification final ADR-0193/0194/0196 (harnais uniquement, aucune migration ni publication).
- `ddb1dbc7` — harnais : activation Search V2 par organisation et redémarrage post-seed ; assistant : ajout du mot littéral `JSON` requis par DeepSeek en mode `json_object`, diagnostics `ONIR_DATA_SOURCE_TRACE` limités aux métadonnées. Après correction, 12/13/14 passent.
- `3621ab03` — harnais Immersive : attente d’initialisation avant clic « Discuter » ; rejeu ciblé 15 PASS avec la réponse IA persistée, sans nouvel appel IA.
- `7f7ae972` — harnais Immersive final : remplacement de `waitForTimeout(3500)` par l’attente de `data-onirtech-ready="1"` sur le composant, toutes les assertions existantes conservées. Vérifications ciblées : syntaxe TypeScript OK, `biome check tests/m07/m07-preprod.spec.ts` OK. **Aucun rejeu revendiqué après ce dernier changement de harnais** ; le PASS 15 reste celui obtenu sous `3621ab03`.

### Mesures #09 et diagnostic

Le TIMEOUT observé chez Bob provenait de la latence de planification du fournisseur IA, pas de SQL ni de l’hydratation : les relevés antérieurs montraient des plans IA de 7 993 ms à 11 634 ms. Le rejeu ciblé consolidé mesure : observation 33 ms (Alice) / 41 ms (Bob), planification IA 3 673 ms / 2 163 ms, aucune correction IA, recherche SQL + validation ≈ 68 ms / 62 ms (par différence), hydratation 18 ms / 23 ms, récupération totale 3 792 ms / 2 289 ms. Aucune constante de timeout produit n’a été augmentée.

### Réserves conservées

- **Variabilité de latence du fournisseur IA** : les durées de planification/réponse peuvent dépasser épisodiquement le budget et produire un TIMEOUT ; le résultat local ne garantit pas la latence en préproduction.
- **BFCache public/natif ADR-0197** : non démontré ; la preuve standalone existante et son assertion ne sont pas rejouées par cette qualification.
- **Qualification S3/DNS/préproduction restante** : stockage disk local uniquement, pas de S3, pas de DNS public, pas de préproduction ni de déploiement. Pas de publication SDK/Starter/npm.
- **Périmètre** : Search V3/V4 conservés hors qualification finale. Les rapports agrégés historiques peuvent contenir d’anciens FAIL ; les fichiers de preuve ciblés et le tableau ci-dessus font foi pour l’état consolidé.
