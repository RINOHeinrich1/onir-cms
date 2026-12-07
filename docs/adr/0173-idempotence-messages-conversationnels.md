# ADR 0173 — Idempotence des messages conversationnels

## Statut

Accepté — phase 1 implémentée.

## Contexte

Une requête `POST /api/chat` peut être réémise après une erreur réseau ou un
502. Le message utilisateur était persisté avant la génération, puis réinséré
au retry, produisant des doublons.

## Décision

- Le client fournit un `clientMessageId` UUID stable pour une même demande.
- Un identifiant différent est utilisé pour un nouveau message volontaire.
- Contrainte unique :
  ```text
  (conversation_id, client_message_id)
  ```
- Le message assistant est lié au message utilisateur par
  `reply_to_message_id`.
- Un retry avec le même identifiant retourne :
  - le message utilisateur existant ;
  - la réponse assistant existante si elle est déjà commitée.
- Aucune déduplication sur le contenu.
- Aucun message existant n'est supprimé automatiquement.
- Les erreurs d'autorisation restent propagées.

## Limite actuelle

La phase 1 ne possède pas encore de lease de génération atomique :

- un retry pendant une génération en cours retourne l'état pending ;
- il ne relance pas le message utilisateur ;
- la déduplication complète de la génération et des effets outils reste à
  traiter dans une phase ultérieure.

## Conséquences

- plus de duplication du message utilisateur sur un retry HTTP ;
- la réponse assistant est réutilisée si elle existe ;
- le polling/SSE reçoit les mêmes identifiants ;
- la compatibilité des clients sans `clientMessageId` reste assurée.
