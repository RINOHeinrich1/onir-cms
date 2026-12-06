# Search V2 — lot 09.D1 : branchement conversationnel contrôlé

Base : f4ef43c425fb49fd2184e270631340eb18806754 (archive Git fournie).
Référence : ADR 0169, lots A, B1, B2 et C. D2 (administration/observabilité)
et E (benchmark et décision de déploiement) restent distincts.

## Contrat et activation

Le mode stocké `search_v2` est désormais reconnu par le domaine, le parseur,
l'API de configuration de récupération et l'import des modèles. Les champs
sélectionnés doivent être des champs racines compatibles (text, textarea,
select ou number). Le parseur rejette les index V2 vides, dupliqués ou mal
formés ; un mode V2 explicite invalide ne redevient jamais Index/V1/Hybrid.
Les configurations historiques et leurs défauts restent inchangés ; un mode
inconnu est refusé au lieu d'être interprété comme hybride.

Le mode enregistré n'est pas une activation. La composition de `/api/chat`
(nouvelle requête utilisateur, après `requireConversationAccess`) est la seule
à injecter le lecteur. Deux variables doivent être configurées simultanément :

```dotenv
ONIR_SEARCH_V2_ENABLED=1
ONIR_SEARCH_V2_ORGANIZATIONS=<UUID exact de l'organisation pilote>
```

Liste séparée par virgules ; liste vide ou flag absent/différent de 1 = aucun
pilote. Les fichiers Compose dev, release et préprod propagent les variables,
avec valeur désactivée par défaut. Recréer les conteneurs applicatifs après
modification de leur environnement (ne pas modifier la base directement).
D2 ajoutera l'expérience d'administration ; l'option UI reste non sélectionnable
pour un modèle historique. Une configuration V2 déjà stockée reste affichée et
peut être remplacée explicitement par un mode historique.

Pour un test contrôlé en préprod, utiliser l'API authentifiée existante
`PATCH /api/fiches-collecte/{id}/retrieval` (permission fiches_collecte:update)
avec, par exemple, le corps suivant (adapter aux vrais champs) :

```json
{"mode":"search_v2","indexFields":[{"name":"nom"}],"maxCandidates":40,"maxResults":5}
```

Configurer le modèle comme source unifiée active du chatbot, avec `fieldUsage`
explicite et `retrievalTiming: "immediate"`. Aucun échantillonnage de valeurs
n'est activé par D1. Un modèle V2 configuré mais désactivé rend sa source
indisponible, pas une recherche historique de secours. Le retour administratif
au mode antérieur est explicite et réversible ; le flag peut couper le pilote
sans effacer les configurations stockées.

## Flux

1. `sendMessage` crée une capacité `SearchV2Turn` une fois, avec conversation,
   canal d'origine, config courante, question utilisateur originale, client IA
   du tour et signal d'annulation HTTP. Le visiteur ne fournit aucun de ces
   éléments d'autorisation à Search V2. Les gardes message/quota restent actifs.
2. Propagation dans les missions et dans le parcours sans mission.
3. `executeUnifiedDataSources` résout le mode avant `listForModelRuntime`.
   Search V2 appelle directement la capacité ; les trois autres stratégies
   empruntent leur parcours historique. Aucune lecture intégrale en cas d'erreur,
   de plan vide, de port absent, de révocation ou de flag désactivé.
4. La capacité revendique le budget de manière synchrone avant tout await.
   Un seul modèle peut être recherché par tour, même si plusieurs plans sont
   exécutés parallèlement ou si un plan est rejoué. Si plusieurs modèles V2 sont
   configurés, le premier modèle admissible rencontré dans l'ordre du repository
   est traité ; les suivants sont signalés indisponibles (pas de fallback).
   Ce n'est pas un sélecteur sémantique inter-modèles : limiter les configurations
   pilotes à un seul modèle V2 par chatbot.
5. C utilise le lecteur B2, conserve ses budgets et transmet les opérations IA
   search_v2_plan / search_v2_repair au journal de consommation du lien. La
   question originale est conservée même si le routeur d'intention propose une
   reformulation ; aucune contrainte utilisateur n'est perdue par cette étape.
6. Les fiches hydratées passent par le même `projectConversationSource`,
   `publicConversationSource`, `projectReplyCandidate` et la même sélection
   finale que les sources historiques. Les données JSONB brutes ne sont pas
   placées directement dans le prompt. Les politiques des sous-fiches sont
   appliquées récursivement par la projection existante.
7. Un statut vide est normal ; un échec ou résultat partiellement valide est
   dégradé. Les autres modèles restent utilisables ; les codes et durées sont
   tracés sans contenu métier, motif, SQL, prompt ou erreur DB brute.

## Frontière de sécurité

- Identité issue exclusivement de la conversation autorisée côté serveur ;
  pas de résolution de tenant par le LLM ni par le corps de la requête.
- `reader.authorize` n'accepte plus de mode stocké historique pour V2 ; les
  fixtures B2 utilisent désormais un vrai modèle V2. Contrôles répétés sur
  organisation, lien, canal, conversation, configuration, modèle, sélection,
  version et politique. Contrôle supplémentaire du consentement courant,
  de l'OTP vérifié si requis et du mode IA (pas de reprise humaine).
- `expectedModelVersion` et `expectedSource` lient la projection à la version
  racine et à la politique du tour ; comparaison JSON indépendante de l'ordre
  des clés. Modification détectée avant observation = pas de prompt.
- La capacité est à usage unique, pas de nouvelle invocation même si la première
  a échoué. Les reprises restent uniquement celles de C.
- Aucun sampleApproval n'est fourni, donc pas d'échantillon de fiche envoyé
  au planificateur. Les champs autorisés et le catalogue restent projetés par B2.
- Les assistants internes et les autres points d'entrée (notamment API v1,
  enrichissement différé, standalone) n'obtiennent pas de capacité V2 dans ce lot.
- Une conversation ne doit pas pouvoir poursuivre la recherche avec un canal
  désactivé, une organisation suspendue, un lien expiré ou un accès révoqué.
  Une révocation après la dernière lecture autorisée reste une limite temporelle
  inhérente aux données déjà lues ; les contrôles ne sont pas un verrou global
  de toutes les autorisations pendant la génération IA.

## Compatibilité et recherche différée

Le routeur historique `retrieveFicheIds` refuse un mode autre que les trois
modes historiques au lieu de l'assimiler à hybrid. Les parcours legacy des
connaissances, des médias et du calcul de disponibilité média vérifient le mode
avant le chargement du catalogue. Une source V2 ne passe pas dans ces parcours.

La récupération ET la publication différées de V2 sont désactivées dans D1.
Lorsqu'un tour a des modèles V2 activés, le choix de récupération différée est
écarté afin d'éviter la réexécution du plan principal par son fallback.
Les tours sans V2 conservent la récupération différée historique. Une ancienne
recherche différée qui viserait un modèle devenu V2 est bloquée à la résolution
avant toute lecture intégrale, et les anciennes références différées de ce modèle
ne sont pas republiées. Aucun changement du SDK ni des URLs signées existantes.

## Validation demandée

```bash
npm test -- tests/search-v2-*.test.ts tests/unified-data-sources.test.ts tests/model-retrieval.test.ts tests/send-message-mission.test.ts tests/source-enrichment.test.ts
npm run test:integration -- tests/integration/search-v2-sql-compiler.test.ts tests/integration/search-v2-postgres.test.ts
npm run check:full
```

Les tests unitaires D1 vérifient notamment le branchement avant la lecture
historique, les autorisations de projection, la question originale, le canal
widget, le flag, le refus de V2 différé et les doubles appels. Les scénarios
PostgreSQL D1 valident la traversée runtime -> C -> B2 sur deux tenants,
l'opt-in réel, la révocation, la version et politique attendues, l'OTP et le
consentement. Exécuter sur une base jetable. Compléter par un test HTTP réel
`/api/chat` en préprod sur un tenant pilote (flag OFF/ON, autre tenant, page et
widget, résultats vides et erreur fournisseur), avec traces SQL/IA expurgées.

Ce patch n'active aucune instance. Pas de benchmark réel ni de migration.
Les tests locaux réalisés sont des tests Node transpilés via adaptateur Vitest
minimal, pas une CI complète. PostgreSQL, Vitest, Biome, typecheck global,
build, coût IA et latence réelle restent à vérifier par l'agent.
