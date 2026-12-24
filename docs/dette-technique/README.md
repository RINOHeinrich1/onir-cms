# Registre des dettes techniques

## Intégrité référentielle historique des politiques de confidentialité

- **Priorité** : basse
- **Statut** : ouvert — nettoyage préprod partiel réalisé, restauration complète à poursuivre
- **Date** : 2026-12-23
- **Contexte** : préproduction `onir_cms`, dump `onir-preprod-20261223T160308Z.dump`

### Anomalie constatée

Deux lignes `chat_link_channels` orphelines référençaient des identifiants
`confidentialite_id` absents de `confidentialites` et des `link_id` absents de
`chat_links` :

```text
link_id 08be9742-c8d4-46bc-9119-bcf36c185285 — page/widget
  confidentialite_id 45eae055-33f9-4201-99a5-db5ac6ec38a1 (page)
link_id ca6c1924-df34-4193-8130-b28f6aac39dd — page/widget
  confidentialite_id 1a5181a3-b9f5-48a4-83da-7cc1d1ee21c2 (page)
```

### Éléments de preuve

- Contraintes `chat_link_channels_confidentialite_id_fkey` et
  `chat_link_channels_link_id_fkey` déclarées `VALID` dans `pg_constraint`.
- Audit 0175 des quatre contraintes composites business_view : 0 incohérence.
- Première restauration isolée du dump : échec
  `chat_link_channels_confidentialite_id_fkey`, clé `45eae055-...` absente.
- Après suppression des lignes orphelines `confidentialite_id`, la restauration
  échoue ensuite sur `fiche_collecte_versions_fiche_collecte_id_fkey`
  (clé `8929318d-a596-4beb-bcb5-70f97081ccd6` absente de `fiche_collectes`),
  révélant d’autres incohérences historiques indépendantes.

### Cause

- **Confirmé** : les données historiques contiennent des références orphelines
  malgré des contraintes marquées validées, ce qui suppose des écritures ayant
  contourné les FK (restauration/import avec triggers désactivés ou
  `session_replication_role=replica`, ou introduction historique avant
  validation).
- **Hypothèse à investiguer** : combinaison d’anciennes restaurations et de
  migrations de canaux (`0048_chat_link_channels.sql`, FK ajoutées après
  données existantes). Aucun mécanisme applicatif fautif n’est démontré à ce
  stade.

### Risque production

Une restauration de sauvegarde sans audit préalable peut échouer sur les FK ou
réintroduire des références orphelines. Les clés étrangères restent une
protection insuffisante si des scripts d’import/restauration désactivent les
triggers sans validation ultérieure.

### Nettoyage préprod réalisé

Suppression ciblée et tracée de 4 lignes orphelines `chat_link_channels`
(uniquement les `link_id` sans projet existant ci-dessus), aucune autre donnée
touchée. Nouveau dump :
`/tmp/opencode/preprod-backup/onir-preprod-clean2-20261223T175225Z.dump`.
La restauration complète reste bloquée par l’orphelin
`fiche_collecte_versions` ; aucune suppression hors périmètre n’a été faite.

### Actions ultérieures à envisager

- Auditer systématiquement toutes les FK avant/après restauration et import.
- Interdire ou tracer les restaurations avec triggers désactivés.
- Nettoyer les orphelins historiques par lots validés métier, puis revalider.
- Ajouter un contrôle de restauration périodique sur une base isolée.


## Définition de prospection legacy des fiches manuelles

- **Priorité** : basse
- **Statut** : ouvert — retrait du vestige à étudier, sans migration automatique
- **Contexte** : recette M08/M09, modification de fiches Commandes liées à un modèle

`MANUAL_FICHE_DEFINITION` (dans `src/domain/entities/fiche.ts`) représente
l'ancien formulaire de prospection. Le cas d'utilisation de modification
l'utilisait comme repli lorsque le snapshot de définition était absent,
même si la fiche était liée à un modèle personnalisé. Les générateurs de
recette M05/M07 omettaient le snapshot dans certaines insertions directes.

La correction limite le repli legacy aux fiches manuelles non rattachées ;
les fiches de modèle dépourvues de snapshot sont réparées à la modification
uniquement si le modèle est en version 1, non composé, et que les données
existantes correspondent exactement au schéma. Les cas historiques ambigus
sont refusés explicitement et nécessitent une réparation dédiée. Aucun
snapshot historique valide n'est régénéré automatiquement.

À faire ultérieurement : inventorier les consommateurs légitimes du mode
manuel et les enregistrements sans snapshot, décider de la migration des
fiches de prospection historiques, puis éliminer le repli legacy lorsque
son retrait est démontré sans perte de données. Ne pas supprimer les
anciens modèles ni modifier les données des organisations réelles dans
la recette de stabilisation.
