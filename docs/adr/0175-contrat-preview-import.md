# Contrat de preview d'import — ONIR Chatbot Bundle V1

- **Statut :** implémenté pour B03, avant B04
- **Date :** 2026-12-10
- **Références :** ADR 0175 portabilité, contrat `onir.chatbot-bundle` V1, plan ADR-0175 révision 2
- **Portée :** enveloppe HTTP de preview uniquement. Ce document ne modifie pas le contrat portable V1.

## Route

`POST /api/links/import/preview`

- Session serveur obligatoire ; le tenant et l’acteur viennent exclusivement de la session.
- `Content-Type: application/json`, corps borné, réponse privée `no-store`.
- Aucune clé `organizationId`, `secrets`, `assets`, `planHash`, `confirmation` ou `renameModels` n’est acceptée à la racine de l’enveloppe.
- Aucune écriture métier, installation, activation, lecture de fichier, exécution de webhook ou appel IA.
- Seule écriture autorisée : l’audit append-only `chatbot_bundle_audit` (`operation='preview'`).

## Enveloppe

```json
{
  "bundle": "<JSON portable V1>",
  "bindingOptions": {
    "reuseModelRefs": ["..."],
    "reusePrivacyRefs": ["..."],
    "privacyLinks": { "privacy-ref": "/lien-local" },
    "aiChoice": { "mode": "inherit" },
    "renameModels": [{ "ref": "reservation-demo", "key": "reservation-importee" }]
  },
  "dataOptions": {
    "omitRecordRefs": ["..."],
    "approveModelRefs": ["..."],
    "allRecordRefs": ["..."]
  },
  "webhookOptions": {
    "omitWebhookRefs": ["..."],
    "reviewWebhookRefs": ["..."]
  }
}
```

`renameModels` est une option de l’enveloppe, jamais une propriété du bundle portable.

## Diagnostics

- `issues[]` d’un document invalide contient uniquement `{ code, path }`.
- Chaque décision contient `stage`, `ref`, `action`, `code`, `path` ; les assets ajoutent `paths[]` dédupliqués.
- `path` pointe vers le document soumis ou vers un parent structurel sûr, jamais vers une valeur, un message natif, une URL, un secret, un identifiant cible ou une définition interne.
- Le filtre suit le JSON Schema : une propriété n’est conservée que si elle existe à la position courante ; un index n’est conservé que pour un tableau ; une clé dynamique inconnue est tronquée à son parent.
- Un chemin racine indisponible donne une chaîne vide.
- `blocked` exprime un blocage indépendant ; `choice_required` exprime une décision ou une confirmation encore possible.
- Priorité globale : `blocked` > `choices_required` > `secrets_required` > `ready`.
- Une dépendance aval non encore évaluée peut révéler un blocage après résolution : `choices_required` ne garantit pas un futur `ready`.

## Renommage explicite de modèles

- `ref` reste stable. `key` est une nouvelle clé native canonique, longueur maximale 80.
- Une destination déjà occupée, une collision de clé, une permutation, un alias ou la combinaison `reuseModelRefs` + `renameModels` pour la même `ref` sont refusés.
- Le renommage ne modifie que : la clé racine du modèle et de ses versions liées, les `ficheKey` structurés de type `fiche`/`tableau_de_fiches`, les clés des sous-snapshots liés et la clé racine d’un snapshot de fiche lié au modèle source.
- Ne sont jamais modifiés : les `ref`, les clés de collecte `chatbot.config.fiches`, les textes, prompts, libellés, noms de champs, valeurs, constantes, mappings, bindings, `webhooks[].ficheKey` et `fieldUsage`.
- Un snapshot historique ou de fiche dont la clé racine ne concorde pas avec le modèle lié est ambigu et refusé ; il n’est jamais modifié silencieusement.
- Le manifeste est transformé sur une copie, revalidé B01, puis repasse par tous les inspecteurs.
- Le digest lie le manifeste original, le manifeste résolu et les choix.
- `model_rename_planned` est une action `validated` uniquement si la cible est effectivement une création ; sinon elle est `blocked` avec `model_rename_target_unavailable`.

## Expiration

- Une date `chatbot.expiresAt` déjà dépassée produit `chatbot_expired` avec `action='warning'` et `path='/chatbot/expiresAt'`.
- Aucun prolongement n’est effectué. B04 devra créer le chatbot importé désactivé, indépendamment de cet avertissement.
- Le diagnostic et l’expiration font partie du digest.

## Confirmation temporaire

Un plan `ready` ou `secrets_required` renvoie :

```json
{
  "confirmation": {
    "expiresAt": "2026-12-10T12:10:00.000Z",
    "proof": "<64 hex>"
  }
}
```

- `proof` est un HMAC-SHA-256 détaché, domaine `onir.bundle.preview.v1`, clé = secret de session géré existant.
- Il lie : acteur, tenant, rôle, flag super-admin, ID de session, `planHash` et `expiresAt`.
- TTL : 10 minutes. Aucune dépendance à une horloge cliente.
- Aucun plan, bundle, secret métier ou secret de signature n’est persisté ou exposé.
- Aucune preuve n’est renvoyée pour `invalid`, `blocked` ou `choices_required`.
- La preuve n’est ni une autorisation, ni une réservation, ni une protection d’idempotence.
- B04 devra revalider l’acteur et les droits, recalculer le digest et toutes les dépendances/quotas dans sa propre transaction. La preuve ne dispense jamais de cette revalidation.
- Une rotation du secret de session invalide les preuves antérieures.
- Aucune route de commit n’existe dans B03.

## Qualification HTTP

Le test Playwright `tests/e2e/chatbot-bundle-preview.spec.ts` est opt-in (`E2E_BUNDLE_PREVIEW=1`) et refuse une base sans « test » dans son nom ou une URL non locale. Il vérifie : session, deux tenants, refus anonyme, refus du tenant client, cross-site, suspension d’organisation, révocation de membership et de session, audit PostgreSQL, aperçu privé, absence de mutation du contenu métier et deux preuves distinctes.
