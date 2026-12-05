# 0146. Runtime conversation unifié autour des modèles de fiches

- **Statut** : Proposé
- **Date** : 2026-12-03
- **Référence** : ADR-0140, ADR-0141, ADR-0142.

## Contexte

Le runtime connaît encore trois sources distinctes : connaissances, médias et
fiches. L'objectif est de raisonner en modèles de fiches, tout en conservant
les adaptateurs historiques.

## Décision

- Le plan d'intention et les sources raisonnent sur des modèles de fiches.
- Chaque modèle fournit une stratégie de récupération.
- Les anciennes configurations `sources.connaissances` et `sources.medias`
  sont converties en sources de modèles par adaptateur.
- Les caches runtime sont indexés par modèle, pas par type historique.
- Les références exposées aux templates restent compatibles.
- Les citations et blocs média restent disponibles.

## Conséquences

- Le runtime doit être testé avec les trois stratégies.
- Les budgets de contexte et les limites de candidats sont configurables par
  modèle.
- Les anciens comportements restent observables via les adaptateurs.

## Complément de stabilisation — longueur des réponses (2026-12-05)

La réponse visible ne doit pas être un préfixe mutilé suivi d'un marqueur de
troncature. Les parcours historiques, collecte, information/clarification et
sélection des sources n'appliquaient pas tous la reprise compacte de la même
façon. La politique rédactionnelle est désormais partagée dans `reply-length.ts`.

- `replyMaxTokens` reste le plafond de génération **par tentative** (100 à 2000,
  défaut 400). Il n'est pas augmenté ; les quotas et l'instrumentation IA existants
  restent applicables. Le fournisseur peut décompter du raisonnement et la
  sérialisation JSON dans ce plafond. Ce n'est pas une limite exacte de mots.
- Cibles indicatives en mots : 35 % du budget pour le texte, 25 % pour le texte
  inclus dans une enveloppe JSON ; reprise à 20 % et 15 % respectivement. Ces
  ratios conservateurs ne sont ni un tokenizer ni une garantie universelle.
- En cas de `finish_reason=length`, une seule reprise rédactionnelle sur le
  même historique, le même contexte autorisé et le même plafond. Le cas d'un
  texte vide signalé `length` avant une exception fournisseur est couvert.
  Le chemin nominal ne change pas le nombre d'appels. Les chaînes de secours et
  retries de transport existants peuvent néanmoins effectuer plusieurs requêtes.
- Si la reprise reste tronquée, vide ou échoue, préférer un court message de
  secours explicite (français, comme l'ancien marqueur) à toute restitution d'un
  fragment. Ne pas couper à la dernière ponctuation : on pourrait supprimer une
  réserve métier essentielle. Une panne initiale sans `length` conserve son
  traitement d'erreur. Une raison d'arrêt absente ne suffit pas à détecter une
  troncature.
- Une reprise ne rejoue pas l'intention, les recherches, les actions de collecte
  ou les outils. Dans la boucle historique, ne pas exécuter les appels d'outil
  d'une sortie marquée `length`, même si leurs arguments semblent complets ;
  générer une réponse compacte sans outil à partir des résultats déjà disponibles.
  Le nombre maximal d'exécutions d'outil demeure inchangé. Le planner garde sa
  réparation de JSON invalide ; si celle-ci est tronquée, il passe au texte compact.
- Ne pas planifier une recherche différée 05.B pour le message de secours.
  La sélection JSON et ses garanties de projection restent celles de l'ADR 0150.
- L'aide de configuration distingue plafond par tentative et budget total du
  chatbot. La reprise éventuelle consomme des tokens supplémentaires et de la
  latence ; aucune réservation ou modification du système de quotas n'est ajoutée.

Tests ciblés : `reply-length.test.ts`, `mission-reply-length.test.ts`,
`send-message-mission.test.ts`, `final-source-selection.test.ts`, `tool-loop.test.ts`.
Vérifier les petits budgets, les deux coupures, les sorties vides et les erreurs,
la conservation des contraintes métier et l'absence de seconde récupération ou
exécution d'outil. Valider en préproduction avec les fournisseurs réels. Aucun
changement de schéma, SDK, Host ou template externe.
