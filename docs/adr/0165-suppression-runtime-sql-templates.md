# ADR 0165 — Suppression du runtime SQL legacy des templates

## Statut

Accepté (lot 08.F).

## Contexte

ADR-0026 avait introduit des bindings SQL pour les ressources de données des
templates. ADR-0161 a remplacé ce modèle par des bindings de fiches. Les deux
runtime ont coexisté pendant la migration, avec un fallback SQL, des tables
legacy, un rôle PostgreSQL de lecture et une UI de configuration séparée.

Les tables legacy étaient vides en préprod et tous les liens actifs utilisent
désormais les bindings de fiches.

## Décision

Supprimer totalement le runtime SQL :

- plus de fallback SQL dans `loadTemplateData` ;
- résolution limitée aux bindings de fiches publiés ;
- suppression des APIs et écrans de configuration SQL ;
- suppression des tables `template_data_bindings`, `chat_link_data_bindings`
  et `template_reader_credentials` ;
- suppression du schéma `template_read`, des vues et des rôles
  `template_reader` / `template_reader_login` ;
- suppression du cache, de l'exécuteur et du provisioning de lecture SQL.

La migration `0122_drop_legacy_template_data.sql` porte la suppression.

## Conséquences

- un template sans binding de fiches retourne `DATA_UNBOUND` ;
- les sources sont configurées par lien, dans « Sources de fiches » ;
- il n'existe plus d'écran de configuration SQL par version de template ;
- le modèle de données de template est unique ;
- la surface d'attaque SQL côté template disparaît.

## Alternatives écartées

- conserver le fallback SQL pour compatibilité : maintient deux modèles et deux
  surfaces de sécurité ;
- conserver les tables sans code : dette et confusion opérationnelle.
