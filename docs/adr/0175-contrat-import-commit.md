# Contrat de commit d'import — ONIR Chatbot Bundle V1

- **Statut :** implémenté pour B04.C
- **Date :** 2026-12-10
- **Migration approuvée :** `0133_chatbot_bundle_import_idempotency.sql`
- **Migration abandonnée :** 0134 ; aucun changement du chiffrement ou du schéma webhook.

## Route

`POST /api/links/import`

- Session cookie uniquement, tenant et acteur dérivés du serveur.
- CSRF natif, `Content-Type: application/json`, corps borné avant parsing.
- Réponse privée : `Cache-Control: private, no-store, max-age=0`, `nosniff`, `X-Request-Id`.
- Aucun plan interne, tenant, acteur, secret ou URL de webhook fourni par le client.
- Aucun endpoint public partiel : le commit n’est exposé qu’avec l’orchestration transactionnelle complète.

## Enveloppe

```json
{
  "bundle": "{ ... manifeste portable V1 ... }",
  "bindingOptions": {},
  "dataOptions": { "includeRecords": false },
  "webhookOptions": {},
  "planHash": "<64 hex minuscules>",
  "confirmation": { "expiresAt": "<ISO>", "proof": "<64 hex minuscules>" },
  "idempotencyKey": "<UUID canonique minuscule>",
  "secretValues": [{ "ref": "webhook_url", "value": "https://example.invalid/hook" }]
}
```

- `secretValues` est une liste, pas un dictionnaire dynamique ; doublons, valeurs vides et clés incontrôlées sont refusés.
- Limites : 512 slots, 100 000 octets par slot, 2 MiB cumulés ; l’enveloppe HTTP est bornée.
- Toute clé ou propriété supplémentaire est refusée. Le client ne peut pas fournir `planHash` comme autorisation : il est comparé à une recomposition serveur.

## Idempotence et rejeu

- Clé `(organization_id, actor_id, idempotency_key)` dans `chatbot_bundle_import_results`.
- Le MAC HMAC-SHA256 lie domaine `onir.bundle.import.request.v1`, tenant, acteur, clé, planHash, manifeste exact et options/slots canoniques. La preuve temporaire est exclue pour permettre le rejeu après expiration.
- Même clé et même requête : rejeu du résultat, audit `replayed`, aucune nouvelle écriture métier.
- Même clé et requête différente : `409`.
- Le rejeu revalide les droits stockés, l’accès au chatbot cible et la présence du lien ; une révocation, suppression ou rotation de clé est un refus fermé.
- Aucune migration 0134, aucun nouveau secret de signature.

## Transaction et autorisation

- Transaction PostgreSQL unique `SERIALIZABLE READ WRITE` pour B04.A, B04.B, webhooks, résultat idempotent et audit `import`.
- Ordre : verrou organisation, revalidation session/user/membership/organisation, lecture/verrou idempotence, contrôle de preuve et recomposition unique, slots, dépendances, lien désactivé, canaux, fiches, configuration, bindings, webhooks désactivés, résultat, audit, revalidation finale, COMMIT.
- La preuve HMAC n’est jamais une autorisation ; elle est vérifiée une fois pour une nouvelle clé, pas pour un rejeu.
- Tous les chatbots importés sont `actif=false`. Aucun webhook activé, aucun événement, aucun appel IA ni HTTP sortant.

## Webhooks

- Les slots sont résolus avec le parseur natif et uniquement aux chemins approuvés par l’inspection interne.
- HTTPS/TLS, redirections, réseau privé et credentials URL suivent le parseur natif ; aucune requête DNS ou réseau pendant l’import.
- Les endpoints sont insérés désactivés via `insertWebhookEndpointInTransaction`, avec le chiffrement natif des secrets et de l’authentification.
- Les URL et corps HTTP suivent le stockage natif. La dette technique indépendante sur le durcissement du chiffrement des URL/corps et l’audit des fuites n’est pas implémentée ici.

## Après commit

- Les révisions transactionnelles de cache sont rollbackées avec les tables métier.
- Les invalidations de cache sont best-effort après COMMIT ; un échec de pub/sub ne transforme jamais un commit réussi en échec.
- Les résultats idempotents ne sont pas purgés automatiquement. Aucun FK ne permet de recréer un chatbot par rejeu après suppression.

## Réserves

- Les tests de courses de désinstallation de template et de perte de connexion après COMMIT restent à renforcer.
- Les codes `40001`, `40P01`, `55P03` sont traités comme conflits sans retry ; les injections ne couvrent pas chaque étape de manière déterministe.
- Aucun B05/B06, aucune activation automatique.
