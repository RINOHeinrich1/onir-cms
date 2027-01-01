# ADR-0204 — Effort de correction automatique paramétrable des phases IA de création

- **Statut** : Accepté
- **Date** : 2026-12-31
- **Complète** : ADR-0201, ADR-0203

## Contexte

Les trois phases IA de création (cadrage, réponse libre, composition ProjectSpec)
utilisaient par défaut 3 tentatives automatiques mais plafonnaient à 3, et la
validation `generation_bundle` était marquée non réentraînable : un brouillon rejeté
par le parseur natif (ex. `chatbot_config_invalid /spec/project/config`) s’arrêtait
donc après **1 tentative**, sans exploiter les erreurs dans une correction.

Les vues métier permettent déjà un effort paramétrable (3 par défaut, jusqu’à 8).

## Décision

1. **Niveaux d’effort** dans l’UI de création : sélecteur
   `Effort de correction automatique de l’IA` avec trois paliers :
   - **Minimum — 3 tentatives (défaut)** ;
   - **Équilibré — 5 tentatives** ;
   - **Approfondi — 8 tentatives**.
   La valeur est transmise aux appels IA (`maxAttempts`, entier 1..8 côté API pour
   préserver les tests/administrateurs ; l’UI propose 3/5/8).
2. **Périmètre du plafond** : `maxAttempts` s’applique uniquement à la boucle
   automatique d’un run manuel (ADR-0203). Un clic manuel ouvre toujours un nouveau
   run avec le même plafond configuré.
3. **Erreurs de bundle correctables** : les échecs `generation_bundle` redeviennent
   réparables automatiquement. Les erreurs structurées (`code`, `path`) et le
   brouillon précédent borné sont réinjectés dans le prompt de réparation ; les
   références inventées/injection (`view.*`, `generation_resources`) restent non
   réentraînées. Les tentatives, erreurs et analyses sont persistées par `attempt_logs`
   et `failure_analysis`.
4. **Traçabilité** : la timeline montre `attempt / limit` pour chaque essai ; l’UI
   d’échec affiche `remainingBlockers` (code + chemin), les causes et consignes.

## Conséquences

- Par défaut 3 essais automatiques ; 5 ou 8 disponibles pour les projets complexes.
- Les erreurs de validation du bundle (ex. configuration chatbot) peuvent être
  corrigées dans le même run avec contexte, au lieu d’échouer après 1 essai.
- Les coûts restent plafonnés par `maxAttempts` et les quotas de tokens ; les
  réessais manuels restent illimités (ADR-0203).

## Contrôle du cycle

Le premier essai est inclus dans le nombre choisi. Un cycle peut finir plus
tôt en cas de succès, de troncature, de correction sans progrès ou de quota
épuisé. Les 3, 5 ou 8 essais ne sont pas minorés par les appels précédents
de la session. Un rejeu sans demande explicite de relance n'ouvre pas de cycle.
