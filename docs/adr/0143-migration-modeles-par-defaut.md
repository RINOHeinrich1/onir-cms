# 0143. Modèles par défaut et migration des données

- **Statut** : Proposé
- **Date** : 2026-12-03
- **Référence** : ADR-0140, ADR-0142.

## Contexte

Les données connaissances, photos et liens existent déjà. Elles doivent
rejoindre les modèles de fiches sans perte d'identifiant, de portée, de
catégorie ni de fichier.

## Décision

- Créer par organisation les modèles verrouillés `connaissances`, `photos`,
  `liens`.
- Migrer chaque enregistrement en fiche avec :
  - `legacy_id` et `legacy_kind` ;
  - le modèle cible ;
  - les valeurs de champs ;
  - la portée de compatibilité ;
  - les catégories ;
  - les métadonnées de stockage pour les photos.
- Le backfill est idempotent et rejouable.
- Une double lecture est activée avant la bascule.
- Un feature flag permet de revenir aux anciennes tables.
- Les identifiants historiques restent exposés par les adaptateurs.

## Conséquences

- Migration additive avant toute suppression.
- Tests de réconciliation obligatoires.
- Aucun changement UX brutal : les anciens écrans fonctionnent pendant le
  backfill.
