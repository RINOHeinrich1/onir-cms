# Gate 1 — audit d'alignement cache et configuration

## 1. ChatbotConfig

Couverture vérifiée entre domaine, persistance et hydratation :

| Champ | Persisté | Relu |
|---|---|---|
| systemPrompt | oui | oui |
| simple / behaviorMode | oui | oui |
| fiches | oui | oui |
| dataSelection | oui | oui |
| fallback | oui | oui |
| collectionMode | oui | oui |
| searchTool | oui | oui |
| mission | oui | oui |
| informationSources | oui | oui |
| replyMaxTokens | corrigé (0125) | corrigé |

`replyMaxTokens` était le seul champ du domaine absent de la persistance.

## 2. Caches réellement présents

- `config` : configuration par identifiant/version ;
- `link-config` : configuration courante par lien ;
- `knowledge` : connaissances historiques ;
- `media` : médias historiques.

## 3. Caches absents

Aucun cache générique identifié pour :

- modèles de fiches ;
- fiches ;
- catalogues Search V2 ;
- projections de templates ;
- ressources de fiches.

Décision Gate 1 : aucun nouveau cache fiches/modèles avant la production.
Les lectures restent PostgreSQL. Le cache existant est aligné et invalidé.

## 4. Invalidation

Le bus central est branché via `VALKEY_URL`.

Correction appliquée : abonnement et publication attendent l'état `ready`.

Éléments validés :

- abonnement présent sur les deux nœuds ;
- purge d'une clé sur les deux caches locaux ;
- `createVersion` invalide le préfixe de configuration du lien ;
- test unitaire ajouté.

## 5. Limites assumées

- rate limiting local best-effort ;
- pas de cache fiches/modèles avant prod ;
- TTL existants conservés ;
- aucun cache de résultats Search V2 ou de réponses IA.

## 6. Reste à valider par l'utilisateur

- sauvegarde UI de `replyMaxTokens` ;
- relecture après rechargement ;
- lecture croisée node1/node2 via le panneau ;
- recette navigateur finale.
