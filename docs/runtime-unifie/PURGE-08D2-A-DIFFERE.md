# 08.D2.A — Retrait du différé métier

Base : 6fb53415ef182b20baef7b3ea88d4fec8fa4e1e7 ; Starter 1.8.1 inchangé.

Décision : les fiches nécessaires sont recherchées pendant le tour, et les sources
retenues sont transmises avec la réponse. Le template charge les fichiers à part.
Les contrats d'affichage `data` eager/lazy ne sont pas concernés.

- Plus de plan de recherche/publication après réponse, plus de seconde sélection IA,
  plus de POST interne `/api/chat/sources` ni de reprise automatique des pending.
- Les anciens timings sont ignorés à la lecture et retirés des nouvelles écritures,
  y compris provisioning. Pas de réécriture SQL des snapshots existants.
- Un ancien marqueur pending est lu comme empty dans le DTO ; les blocs de sources,
  les messages, les états terminaux et les fichiers restent intacts. Aucun plan historique
  n'est exécuté. Les anciens clients qui appellent encore l'endpoint retiré doivent être rechargés.
- `fieldUsage`, les modes de sélection (notamment selected vide), la mission, les limites
  des modèles et les stratégies de recherche ne sont pas modifiés.
- Search V2 : seule l'ancienne condition liée aux timings retirés est supprimée ;
  opt-in, claim unique, scope, recheck et comparaison de la politique canonique restent.
  Toute tentative interne de récupération tardive est refusée avant lecture des modèles.
- Les opérations IA historiques restent connues des rapports d'usage.

Déploiement : éviter une coexistence d'anciennes instances pouvant encore déclencher
un plan différé. Arrêter/drainer les anciens processus concernés avant bascule ;
recharger les hôtes publics ouverts. Aucun changement de schéma ni de données.
Le DTO adapte les anciens plans à la lecture ; les marqueurs bruts restent en base.

Qualification : parser/hydratation des anciens réglages, création/modification/provisioning,
collect/inform/hybrid, une seule sélection finale (retry de réparation existant inchangé),
source-resource et URLs signées, reprise de l'historique, SSE/polling, Search V2 instrumenté,
DOM Starter 1.8.1 et fichiers chargés indépendamment. Tester avec un ancien payload
`deferSources=true` : aucune recherche après réponse. Ne pas installer une version antérieure
à 1.8.1. Si la version installée est plus récente, la conserver et la qualifier.
