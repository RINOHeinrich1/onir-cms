# Search V2 — Lot 09.C : planification IA et correction bornée

Référence : ADR 0169, lots 09.A, 09.B1 et 09.B2. Base de livraison :
`3a66d5e206523f94e08fa2b3be2d248234431e4e`.

## Périmètre

Cas d'utilisation `executeSearchV2`, à appeler une seule fois par tour public
préalablement authentifié, pour un seul modèle. Aucune route, migration,
activation du mode `search_v2` ou modification des stratégies historiques.
Le lecteur est créé une fois par le cas d'utilisation, avec le signal commun.
Le client IA doit être celui autorisé pour l'organisation et le lien, issu de
la factory instrumentée (quotas existants) ; ne jamais construire une cible
à partir du plan IA. Les échantillons restent opt-in serveur et ne sont pas
activés par ce lot. Les données hydratées restent serveur ; D1 devra appliquer
les projections conversationnelles récursives et les politiques de restitution
avant la génération de réponse. Ne pas exposer directement ce cas d'utilisation.

## Flux

1. Observer le modèle autorisé via le lecteur B2 ; arrêter sans IA si refus,
   absence de champs ou question vide/hors budget.
2. Envoyer un seul prompt de planification : catalogue à alias, métadonnées
   bornées, question et échantillons déjà approuvés. Aucun ID interne, chemin
   JSON, fiche complète, SQL, clé métier réelle ou outil n'est ajouté au prompt.
   Les descriptions et valeurs sont des données non fiables, pas des instructions.
3. Valider strictement le JSON via 09.A. Les stratégies invalides sont écartées
   entièrement. Exécuter les stratégies valides via le mode combined de B1/B2.
4. En présence d'erreurs récupérables de validation ou de compilation localisées
   dans les stratégies, recharger les autorisations via `reader.recheck`.
   En cas de refus, abandonner même les résultats partiels. Ne pas resampler ni
   retransmettre la collection d'échantillons lors de la correction.
5. Une seule correction globale : transmettre les codes/positions nettoyés,
   le précédent texte IA borné (jamais un diagnostic SQL), les alias autorisés,
   les IDs à corriger et les filtres verrouillés. Les IDs de correction sont
   vérifiés côté serveur. Les stratégies réussies ne sont jamais réexécutées.
   Si le compilateur a refusé l'ensemble du premier plan avant tout SELECT,
   préserver les stratégies valides non exécutées pour la deuxième compilation.
6. Fusionner les lots disjoints par ID canonique et somme des scores ; tri
   décroissant puis ID, limite maxCandidates, puis maxResults. Hydrater via B2
   les seuls IDs issus des lots authentiques. Revalidation des droits et des
   filtres dans B2. Aucun fallback V1, Index ou hybride.

## Contrat et réparation

Le schéma JSON reste celui de 09.A. `filters` = AND global, `all` = AND par
stratégie, stratégies = OR, termes = alternatives littérales. Le serveur ne
fabrique pas de synonymes ; il ne transforme pas une condition en une autre.
Les priorités restent 1..3 et les motifs restent exclusivement construits
par B1. `filter_only` est réservé aux plans avec une seule stratégie et au
moins un filtre ; une correction d'un plan à plusieurs stratégies ne peut
pas contourner cette règle en ne retournant que filter_only.

Le validateur fournit au cas d'utilisation, par callback optionnel interne,
les filtres canoniques effectivement valides même quand une autre partie du
plan est invalide. Si tous sont valides, verrouillage exact du jeu de filtres.
S'ils sont partiellement invalides, préserver chaque filtre valide et exiger
au minimum autant de filtres canoniques valides que de filtres valides uniques
plus de filtres initialement invalides. Cela est conservateur en cas de doublons.
Les plans hors budget d'octets ou avec trop de filtres globaux sont refusés
sans tentative de réduction. Une erreur de compilation d'un filtre global
est également terminale dans cet incrément : ne pas modifier une contrainte
obligatoire déjà validée dans le domaine. Une erreur de compilation générique
ou SQL inattendue est terminale ; le LLM ne corrige pas le compilateur.

Un JSON illisible ou des IDs de stratégies non interprétables peut nécessiter
une régénération complète, seulement si aucune stratégie n'a réussi. Les
filtres effectivement validés sont conservés quand ils peuvent être extraits.
La correction est refusée si elle réintroduit une stratégie réussie, un ID non
sollicité, une stratégie structurellement équivalente à une stratégie réussie
ou non exécutée, ou un motif structurellement identique déjà refusé par le
compilateur. Une deuxième sortie partiellement invalide n'est pas exécutée.
Une correction peut omettre des stratégies en échec, mais ce cas est marqué
`degraded`. Les résultats valides sont alors conservés si l'hydratation reste
autorisée et dans le budget. Un refus de portée, une erreur DB, une annulation
ou un timeout global est terminal. Pas de reprise sur résultat vide, panne du
fournisseur, quota, refus fournisseur explicite ou finish_reason non-stop.
La validation ne peut pas prouver que l'IA a compris tous les filtres exprimés
naturellement par l'utilisateur, en particulier après une réponse illisible.
La qualité sémantique doit être évaluée en E.

Les erreurs indexées du compilateur sont exprimées sur le plan canonique ;
elles sont remappées sur les positions du plan original pour la correction.
Aucune erreur brute ni trace du fournisseur n'est retournée par ce cas d'usage.
Le résultat serveur expose `status`, `records`, `aiCalls` et un code optionnel.
`aiCalls` compte les demandes logiques au client, même refusées par le quota;
il ne prétend pas mesurer le nombre d'envois facturés. Une fusion après reprise
peut perdre des candidats à cause du top-K par lot, à évaluer au benchmark.

## Budgets et appels IA

- Deadline totale de 8 s, incluant observation, attente du fournisseur,
  planification, éventuelle correction, revalidation et hydratation. Signal
  unique transmis au lecteur et au fournisseur. Un résultat tardif de l'IA
  est ignoré et ne déclenche aucune requête ; sa promesse reste observée.
- Deux demandes logiques maximum (1 + 1). `singleAttempt: true` désactive le
  retry fournisseur 429/5xx/réseau, le fallback de chaîne de modèles et la
  reprise de compatibilité `max_tokens` -> `max_completion_tokens`. Le garde
  d'annulation vérifie le signal au début du travail en file et après quota.
  Un fournisseur nécessitant exclusivement max_completion_tokens pourra être
  indisponible en V2 tant que le choix de paramètre n'est pas résolu sans retry.
  Ne pas réactiver les retries pour masquer cette limitation. Les modes
  historiques conservent leur politique existante en l'absence de cette option.
- L'adapter HTTP utilise le signal ; le limiteur partagé peut conserver un
  travail annulé en file jusqu'à son passage, mais il ne doit plus effectuer
  d'envoi après annulation. Le fournisseur distant peut avoir déjà commencé
  son travail ; l'annulation ne garantit pas son arrêt ou l'absence de coût.
- Plafond expérimental de sortie 1600 tokens par demande, question 4000
  caractères sans troncature, corps JSON du prompt 40 Kio UTF-8 (hors system
  fixe), plan 16 Kio. Les métadonnées sont tronquées ; les plans hors budget
  sont refusés. Les limites DB existantes restent inchangées ; recheck compte
  dans les 3 s cumulées et ne peut être appelé qu'une fois par lecteur.
- Nouvelles opérations du journal IA `search_v2_plan` et `search_v2_repair`,
  phase immediate. La factory continue d'appliquer les quotas et d'enregistrer
  l'usage réel fourni ; le callback facultatif permet le comptage conversationnel
  en D1 sans enregistrer deux fois l'usage organisationnel. Ne pas envelopper
  avec une opération fixe qui écraserait ces clés. Les quotas restent ceux du
  système existant, pas une nouvelle réservation atomique de tokens.

## Confidentialité

Réutilisation du lecteur B2 et de son fingerprint de configuration. Un contrôle
`recheck` de la même capacité locale est obligatoire juste avant toute correction
IA. Aucune nouvelle donnée de fiche n'est lue pour la correction ; le plan IA
précédent peut naturellement contenir des termes qui avaient été observés au
premier appel. La révocation ne peut pas retirer au fournisseur une donnée déjà
transmise. Les autorisations et l'approbation du fournisseur doivent être résolues
avant l'observation, et revalidées à l'hydratation. Les métadonnées du modèle
peuvent elles-mêmes contenir des informations métier : leur exposition au
fournisseur configuré doit être acceptée par l'administrateur. Ne pas logger
prompts, plans, termes, données hydratées ni erreurs SQL en production.

## Tests à exécuter

```sh
npm test -- tests/search-v2-*.test.ts tests/ai-client-factory.test.ts tests/openai-client.test.ts tests/ai-operation-reporting.test.ts
npm run test:integration -- tests/integration/search-v2-sql-compiler.test.ts tests/integration/search-v2-postgres.test.ts
npm run typecheck
npm run lint
npm run build
```

Les tests de l'orchestration couvrent le nominal, les échecs de validation,
les filtres globaux, le maintien des stratégies réussies, le remappage des
positions, la fusion, la révocation avant correction et l'annulation. Les
nouveaux tests transport vérifient la suppression de la reprise de compatibilité
et des retries HTTP. Le test PostgreSQL vérifie la révocation du canal avant
correction. Les tests locaux avec mocks ne constituent pas une preuve de
sécurité ou de performance en production.

D1 devra garantir un seul appel au cas d'utilisation par tour, créer le lecteur
avec la factory fournie et le signal, brancher l'usage et ne jamais appeler
listForModelRuntime sur un modèle V2. Prévoir un flag désactivé par défaut.
