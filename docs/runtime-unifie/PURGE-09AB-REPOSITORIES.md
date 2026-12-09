# Purge 09.A/B — chaînes spécialisées inactives

Base vérifiée : `a6959111a0c1f52ca87cee3072ff89fc1b2150e2` (archive Git).

## Décision

L'inventaire des imports et des symboles confirme que les quatre anciens ports
`ConnaissanceRepository`, `MediaRepository`, `FicheToolRepository` et
`ChatSearchSessionRepository` ne sont plus consommés par un point d'entrée actif.
Leurs consommateurs applicatifs restants sont eux-mêmes inactifs. Retirer les
chaînes en un seul patch évite de créer un état intermédiaire non compilable.

- Retrait des ports, adapters SQL, lecteurs spécialisés, ancienne sélection
  de connaissances, ancien planner/exécuteur d'outils et boucle d'outils.
- Retrait des validateurs, projections d'outils, rotation et UI d'outil sans
  consommateur ; conservation des parseurs de configurations historiques.
- Retrait des tests propres aux algorithmes supprimés, pas des tests des moteurs
  Index, Search V1, Hybride ou Search V2.
- Garanties SQL de portée, sélection vide, unicité locale des modèles par
  défaut et isolation vérifiées par de nouveaux scénarios du lecteur générique.
- Quota : remplacer les insertions `medias` par `fiche_resources` ; conserver
  les assertions de limite et d'enregistrement.
- Provisioning : utiliser une configuration unifiée, vérifier la sélection de
  la fiche créée et sa politique de champ, conserver le rollback et la garde
  de refus des configurations historiques.

## Compatibilité conservée et limites

Les formats historiques `message.medias`, `connaissances`, blocs d'outils,
parseurs de configuration et projections de transport restent lisibles. Ils ne
réintroduisent aucun accès aux repositories retirés. Les constantes d'upload
photo restent identiques. Les chemins historiques de signature média sont
laissés inchangés dans ce lot ; vérifier leur utilité et les consommateurs
avant le retrait du dernier adaptateur de compatibilité.

Aucun changement des algorithmes actifs, des templates, du cache, du stockage,
des migrations existantes, des modèles par défaut ou du déploiement. La table
`chat_search_sessions` n'est plus utilisée par le code, mais sa suppression
physique est volontairement reportée : audit des données/consommateurs et
compatibilité de rollback requis. Les migrations historiques restent intactes.

## Qualification

Exécutés sur la base `a6959111a0c1f52ca87cee3072ff89fc1b2150e2` :

- typecheck complet : OK ;
- Biome : OK, 21 warnings préexistants, aucune erreur ;
- tests unitaires : 242 fichiers, 1 459 tests passés ;
- tests d'intégration PostgreSQL : 30 fichiers, 151 tests passés, avec
  `LINK_TOKEN_KEY`, `WEBHOOK_SECRET_KEY` et `CONFIG_MASTER_KEY` de test locaux ;
- build Next.js : OK ;
- `git diff --check` : OK ;
- absence des anciens ports, adapters, exécuteurs et imports : vérifiée ;
- `chat_search_sessions` : table et migrations conservées ;
- Starter 1.8.1 et les moteurs Index / Search V1 / Hybride / Search V2 : inchangés.

## Après intégration

09.C/D : audit du contrat de transport historique et des champs de configuration,
des scripts de migration/rollback, de la table de sessions obsolète, de la
documentation/SDK et des consommateurs externes. Qualification complète et
recette inter-nœuds préproduction. Aucun déploiement production dans ce lot.
