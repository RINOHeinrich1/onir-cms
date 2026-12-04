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

## Complément 06-bis — Catalogue et reporting des opérations IA

### Décisions

- `domain/ai-operations.ts` fournit un catalogue de libellés, catégories et
  phases. Il ne remplace pas `AI_USAGES`, qui configure la résolution des
  fournisseurs et des modèles. Les opérations inconnues restent lisibles,
  comptées et exportées avec leur identifiant brut, catégorie `autre` et phase
  `unspecified`. Les clés connues du runtime sont vérifiables à la compilation.
- La recherche unifiée immédiate des **nouveaux appels** utilise désormais
  `data_source_immediate_selection`. C'est un changement intentionnel par
  rapport au lot 06, pour éviter de classer abusivement l'ancien identifiant
  `data_source_selection`, qui a représenté les deux phases avant le lot 06.
  Aucun timestamp de déploiement n'est présumé. Toutes les lignes portant
  l'ancien nom restent `unspecified`, même si certaines ont été écrites après
  le lot 06. Les nouvelles recherches différées gardent
  `data_source_deferred_selection`. Les autres identifiants restent inchangés.
  `media_selection` est également ambigu (illustration ou demande explicite).
  Les intégrations de reporting externes doivent inclure les trois clés de
  recherche unifiée, sans alias qui écraserait les identifiants d'origine.
- Le repository de quotas agrège par opération **la même population** que le
  total historique de l'ADR 0084 : événements organisationnels (live et
  backfill), puis lignes legacy antérieures au premier live global et non
  importées (`legacy_usage_id`). Le `UNION ALL` conserve les usages distincts ;
  pas de déduplication par contenu. Le total et le détail découlent du même
  résultat SQL, sans second scan ni addition des deux journaux complets. Les
  compteurs d'usage mesurent des lignes journalisées, pas tous les appels tentés.
- Le dashboard `/dashboard` affiche une répartition en trois phases
  (immédiate, différée, non déterminée/hors phase) et le détail des opérations.
  L'export agrégé CSV `/api/organization/ai-usage` utilise le même cas
  d'utilisation et les mêmes autorisations `dashboard:view`. Le tenant est
  déterminé par la session ; aucun identifiant d'organisation fourni par le
  client n'est accepté comme filtre. Cache privé désactivé, échappement CSV et
  neutralisation des formules tableur. Le CSV contient uniquement des agrégats
  toutes périodes, sans prompts, identifiants d'utilisateurs ni données métier.
- La classification est une vue analytique, pas une règle de quota ou de
  facturation. Les budgets, allocations, reset, écriture transactionnelle de
  consommation, clés de configuration fournisseur et sélection IA ne changent
  pas. Aucun appel IA supplémentaire, aucune migration, aucune réécriture des
  données, aucune dépendance, aucune modification des templates ou du SDK.

### Validation et limites

- Tester le total avant/après backfill, les doublons live, les opérations
  inconnues, l'isolation des organisations, les phases et le reset de budget.
- Tester le CSV vide, les identifiants spéciaux, l'absence d'accès sans
  permission/organisation active et la cohérence des totaux avec le dashboard.
- Les règles et limitations historiques de réconciliation de l'ADR 0084 sont
  conservées ; elles ne constituent pas une déduplication universelle des appels
  ni une preuve de facturation. La fenêtre est toutes périodes et indépendante
  des périodes de quotas. Les compteurs JS restent des nombres comme avant.
  Tester la performance de l'agrégation sur un historique représentatif avant
  d'envisager des agrégats matérialisés ou une pagination temporelle.
- Les intégrations externes, le navigateur, la CI et PostgreSQL réel doivent
  être validés à l'intégration. Aucune amélioration de latence démontrée par ce lot.
