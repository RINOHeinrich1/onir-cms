# Plan — Historique des conversations

- **Date** : 2026-12-02
- **Références** : ADR-0138, ADR-0139.
- **Objectif** : construire l’historique des conversations comme socle commun aux assistants internes et aux chatbots OTP, avant d’ajouter le template et l’identité interne.
- **Principe** : l’hôte est propriétaire de l’identité, des droits et des données ; le template ne reçoit que des conversations autorisées.

## Avancement

- Lot 0 — à valider : ADR-0138 et ADR-0139.
- Lot 1 — fait : socle serveur historique + session OTP.
- Lot 2 — fait pour l’UI publique OTP par défaut ; template au lot 4.
- Lot 3 — fait : capacité `history`, types et actions SDK.
- Lot 4 — fait : actions d’historique, fallback liste standard et aperçu simulé.
- Lot 5 — fait : rôle, grants nominatifs, route backoffice, gardes APIs, sélection UI.
- Lot 6 — fait : Mes assistants, Mes conversations, reprise, vue admin filtrée.
- Lot 7 — fait : template appliqué à la route interne, Starter déclare `internal`.
- Lot 8 — fait hors publication : E2E interne, CI complète, SDK 0.3.0 préparé ; merge/prod/npm en attente d’accord.

## Lot 0 — Décisions

- Valider les ADR-0138 et ADR-0139.
- Figer les DTO d’historique.
- Confirmer les identités autorisées : interne et OTP uniquement.
- Confirmer qu’un `conversationId` seul ne donne jamais accès à une conversation interne.

## Lot 1 — Socle historique serveur

### Objectif

Permettre à un visiteur OTP vérifié de lister ses conversations et d’en rouvrir une.

### Contenu

- types `ConversationHistorySummary` et `ConversationHistoryPage` ;
- principal d’historique ;
- méthodes repository :
  - lister par email vérifié + lien ;
  - charger une conversation vérifiée ;
  - pagination par curseur ;
- session visiteur OTP signée, HttpOnly, liée au lien ;
- use-case `listConversationHistory` / `openConversationHistory` ;
- API `/api/chat/history` et ouverture ;
- tests d’isolation et de pagination.

### Fichiers probables

- `src/domain/entities/conversation-history.ts`
- `src/application/ports/conversation-repository.ts`
- `src/infrastructure/db/conversation-repository.ts`
- `src/lib/chat-history-session.ts`
- `src/application/use-cases/chat/conversation-history.ts`
- `src/app/api/chat/history/route.ts`
- `src/app/api/chat/otp/verify/route.ts`
- tests.

### Definition of done

- OTP vérifié : liste OK ;
- contact, anonyme et lien spécifique : refus ;
- cross-organisation : `404` ;
- pagination et reprise testées ;
- aucune régression des parcours publics.

## Lot 2 — Historique public OTP

- liste « Mes conversations » sur le parcours public OTP ;
- reprise d’une conversation ouverte ;
- conversation terminée en lecture seule ;
- état vide ;
- tests UI et API.

## Lot 3 — Contrat template + SDK

- capacité `history` ;
- `TemplateConversationSummary` et `TemplateConversationPage` ;
- actions :
  - `loadConversations` ;
  - `openConversation` ;
  - `startConversation` ;
- `state.activeConversationId` ;
- React/Vue, mocks, harness, README, tests d’assignabilité.

## Lot 4 — Host template + fallback

- actions d’historique médiées par `TemplateHost` ;
- liste standard si le template ne déclare pas `history` ;
- liste personnalisée si capacité déclarée ;
- aperçu éditeur avec plusieurs conversations ;
- tests de reprise et d’état terminé.

## Lot 5 — Identité interne

- migration des grants nominatifs ;
- `access_mode` et `internal_user_id` sur les conversations ;
- rôle `Utilisateur d’assistants` ;
- route `/assistants/<linkId>` ;
- vérification session + organisation + grant ;
- `/l/<token>` et widget interdits ;
- APIs internes protégées ;
- réutilisation du service d’historique avec un principal interne.

Découpage :

- 5a : données, permissions, APIs, tests ;
- 5b : sélection nominative ;
- 5c : route d’accès et reprise.

## Lot 6 — UX interne

- `Mes assistants` ;
- `Mes conversations` ;
- vue admin `Toutes les conversations internes` ;
- filtres utilisateur / assistant / statut ;
- reprise et conversations terminées en lecture seule ;
- templates compatibles `internal + history`.

## Lot 7 — Template de référence

- ajouter `history` et `internal` au template de référence ;
- nouvelle version ;
- archive et manifeste ;
- test de liste, reprise et état terminé.

## Lot 8 — Sécurité et production

- E2E internes et OTP ;
- isolation inter-organisations ;
- audit cookies/sessions ;
- migration préprod ;
- recette manuelle ;
- release production.

## Ordre de livraison

```text
PR 1 → socle historique + OTP
PR 2 → UI publique OTP
PR 3 → contrat + SDK
PR 4 → host + fallback + aperçu
PR 5 → identité interne + grants + route
PR 6 → UX interne + admin
PR 7 → template de référence
PR 8 → E2E + release
```

## Règles invariantes

- aucun template n’accède directement à la base ;
- aucun historique pour contact simple ou anonyme ;
- aucun historique pour un lien spécifique seul ;
- aucun accès à une conversation interne par UUID seul ;
- la vue admin reste une vue hôte ;
- toute réponse d’historique est filtrée côté serveur ;
- les modes publics existants restent inchangés.
