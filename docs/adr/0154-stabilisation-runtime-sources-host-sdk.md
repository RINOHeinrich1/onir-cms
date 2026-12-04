# ADR 0154 — Stabilisation du runtime des sources, Host et SDK (lot 06)

- Statut : Proposé, implémentation à challenger.
- Base : `onir-cms-challenge-deferred-retrieval-05b.zip`, commit `cfabbe4d5d8163603982437a4afefcc0b9024018`.
- Prérequis : ADR 0148 à 0153 ; ADR 0043 (temps réel) et 0024 (SDK).

## Contexte

Le même message est reçu par la réponse HTTP, le SSE, le polling ou la
restauration de l'historique. Une publication différée peut arriver avant la
réponse HTTP initiale, et des snapshots anciens peuvent arriver après.
Le Host fusionnait déjà par identifiant, mais rejetait entièrement un `pending`
retardé, y compris les références `knowledge` présentes seulement dans le POST.
Le mock SDK ignorait `sourceEnrichment`. Le rattrapage SSE utilisait un curseur
modifié par les événements live, pouvant sauter des messages du backlog.

## Décisions

1. Isoler la fusion des messages dans `template-message-sync.ts`, pure et
   testable. Un état terminal (`completed` ou `empty`) ne régresse pas vers
   `pending`, un état absent ou un autre état terminal. Un snapshot du même
   état reste remplaçable (dont URLs renouvelées). Conserver les métadonnées
   `knowledge`/`userState` absentes du transport ; une liste explicite vide
   reste une valeur. Un POST retardé peut fournir des connaissances manquantes
   sans remplacer les sources terminales. Les gardes du contrat hôte ne changent
   pas. Ne pas fusionner arbitrairement les listes de sources : le snapshot
   backend fait autorité.
2. Le Host accepte comme réponse d'enrichissement uniquement l'identifiant
   attendu et un état terminal explicite, dans la conversation encore active.
   Annuler les temporisations de reprise avec le signal d'abandon. Ignorer les
   retours SSE/polling/réponse du chat issus d'une conversation quittée.
   Réinitialiser curseur, messages optimistes, pièces en attente et état de
   saisie lors de l'ouverture/démarrage d'une autre conversation. Un historique
   vide ne conserve pas le curseur précédent. Le curseur local ne recule pas.
   Le rattrapage SSE utilise le curseur initial de la requête, même si un
   événement live arrive avant sa lecture. Les doublons sont fusionnés par id.
3. Le mock `createMockContext` conserve les trois états de `sourceEnrichment`
   et son absence. Aucune évolution du type public, ni de sa version.
4. Les traces existantes `ONIR_DATA_SOURCE_TRACE=1` sont enrichies de durées
   monotones (`durationMs`), phase (`immediate`/`deferred`), tentative de
   sélection finale, et identifiant du message pour la publication. Les
   événements de claim et de conflit indiquent des codes bornés. Aucune
   question, prompt, valeur métier, URL signée ou exception brute n'est ajoutée.
   Les traces d'échec restent actives selon la règle existante. Ne pas confondre
   une erreur de tentative avec un échec global : un retry peut réussir.
5. Le journal IA conserve `knowledge_selection`, `media_selection`,
   `data_source_selection`, `intent`, `chat_reply`, `source_enrichment_selection`.
   La recherche IA réellement différée émet désormais
   `data_source_deferred_selection`. Les historiques ne sont pas réécrits :
   avant ce lot, `data_source_selection` peut inclure une recherche différée.
   Le nom est appliqué via `withAiUsage` à l'appel existant, pas via une deuxième
   écriture de tokens. Les rapports doivent séparer les deux phases et ne pas
   additionner le journal par lien au journal organisationnel (ADR 0084).
6. `Server-Timing: chat;dur=...` / `sources;dur=...` sur les réponses HTTP
   réussies permet de mesurer le temps serveur de chaque étape. Ne pas les
   assimiler à la latence navigateur, au temps de lecture binaire ou au TTFT.
   Le protocole JSON de sélection n'est pas un streaming de tokens ; aucune
   nouvelle promesse de streaming. Voir `docs/runtime-unifie/OBSERVABILITE.md`.

## Non-régressions et changements intentionnels

- Les droits, la portée, les projections, les signatures, les formats de blocs,
  la politique de report, le claim PostgreSQL et les quotas ne sont pas modifiés.
- Le texte initial n'est pas réécrit. Les sources immédiates ne disparaissent
  pas sur réception d'un ancien `pending`. Un snapshot terminal courant peut
  toujours fournir une liste différente de sources (notamment URLs renouvelées).
- Le rétablissement d'un état terminal par un événement non terminal est
  volontairement refusé. Les métadonnées propres au POST restent fusionnables.
- Les clients historiques, le mode illustration legacy et les templates
  externes restent compatibles. Aucune migration SQL, dépendance, édition de
  Starter/Puzzle, publication npm ou changement des configurations.
- Les durées serveur et opérations détaillées sont des mesures, pas des KPI
  de performance démontrés. Les journaux ne fournissent pas une garantie
  d'exactitude de facturation ni une réservation atomique de quota.

## Validation et dette restante

Tests ciblés de fusion, de reprise, du mock et des noms d'opérations ;
non-régression 05.A/B et des sources imbriquées. La CI complète, le build du SDK,
les essais multi-instance et la mesure navigateur/préproduction restent requis.
Le Host garde des reprises bornées ; il n'y a pas de journal durable de tous
les événements SSE ni de reprise exactement-une-fois du réseau. L'état `empty`
reste volontairement agrégé (échec, expiration ou aucune sélection). Le suivi
exhaustif des sources utilisées, la suppression du legacy, le nettoyage des
fichiers orphelins et la publication du SDK ne font pas partie de ce correctif.
La migration des templates sera traitée dans l'ADR suivant (lot 07).
