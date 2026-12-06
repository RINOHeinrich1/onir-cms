# Lot 09.B2 — Lecteur PostgreSQL borné et multitenant

Référence : ADR 0169, lots 09.A et 09.B1. Aucun mode activé, aucune route,
aucune migration, aucun nouveau service, aucun appel IA. Le patch est construit
sur l'archive d3e4ad69 + patches ADR 0169, 09.A et 09.B1, et non sur un checkout
réel de d895eb5. Les éventuelles différences de formatage/merge doivent être
vérifiées sur la branche de l'agent.

## Contrat applicatif

`SearchV2Reader` est un port créé une fois par tour via `pgSearchV2Reader(pool,
signal)`. Un seul modèle pilote. Les méthodes :

1. `observe(identity, approval?)` : résout le contexte courant en base, construit
   un catalogue A authentique, calcule les limites effectives ; retourne un
   contexte opaque (identité d'objet) et une observation explicitement projetée.
2. `search(context, validatedPlan, mode?)` : compile via B1, vérifie à nouveau
   l'autorisation au début de chaque transaction, exécute et retourne IDs et
   scores. Le mode combined est la référence ; separate est expérimental.
3. `hydrate(context, batches, ids)` : vérifie la provenance des lots et des IDs,
   relit les droits, charge uniquement les IDs canoniques choisis, applique à
   nouveau les filtres obligatoires et restitue les champs racines autorisés.

Pas de transaction pendant l'appel IA. `context.observation` est le seul objet
à communiquer au planificateur ; le contexte, les plans complets, les IDs, les
paramètres et les erreurs SQL brutes ne doivent pas être transmis. `Fiche` est
un résultat **serveur**, jamais une sortie IA/visiteur : le lot D1 doit appliquer
les projections conversationnelles existantes, y compris les politiques des
sous-fiches, avant toute restitution. B2 ne détermine pas la publication des
sources. Les snapshots de définition ne sont pas renvoyés par B2, et les listes
relationnelles optionnelles ne sont pas hydratées ; vérifier les éventuels
besoins des projections existantes en D1.

## Frontière d'autorisation

`SearchTurnIdentity` est construit exclusivement dans le serveur **après** les
gardes du chat existants (capability/session, consentement, OTP, quota). Ce port
n'est pas un mécanisme d'authentification public et ne doit jamais être exposé
comme API acceptant ces IDs du navigateur. L'appartenance d'une conversation ne
prouve pas à elle seule la possession de sa capability.

Lecture directe, sans cache, à chaque phase : organisation non suspendue,
lien actif/non expiré, canal persisté activé, conversation du même tenant/lien/
canal non archivée et publique, configuration courante du même tenant/lien,
modèle stable du tenant, source activée et immédiate. Pas de repli sur les canaux
legacy absents : refus. Les assistants internes sont **refusés dans ce pilote** ;
leur prise en charge exige l'intégration du contexte de session et des grants
actuels dans un lot distinct ou D1 explicitement validé. D1 doit tester les
capabilities publiques et les quotas réels avant activation.

Chaque transaction utilise REPEATABLE READ READ ONLY avec contexte
`app.organization_id` local, vérifie les droits persistés dans le même snapshot
que les lectures de fiches. La projection ne sort pas du modèle/tenant/lien,
réutilise FICHE_RUNTIME_SCOPE_SQL et la sélection explicite. Le catalogue est
produit par les champs courants, l'index résolu et fieldUsage, jamais fourni par
l'IA ou réinterprété sur un autre modèle. Un index explicite vide reste vide ;
une configuration invalide n'entraîne pas de fallback automatique. Les sélections
legacy restent compatibles dans la recherche, mais l'hydratation exige un ID
canonique effectivement retourné par ce lecteur. Une sélection vide reste fermée.

Empreinte interne de la forme du modèle, de sa révision, de la récupération et
de la politique effective : modification entre phases => arrêt sans réexécution.
Les règles de portée individuelles et les filtres obligatoires sont réévalués
au dernier SELECT. Les racines exclues sont omises en SQL avant transfert ;
les sous-structures autorisées au niveau racine sont conservées uniquement
côté serveur, puis filtrées par la projection récursive existante en D1.
Une révocation après le snapshot final ne peut pas annuler des données déjà
lues ; D1 reste responsable de la vérification finale avant projection/envoi.
Pas de promesse d'isolation RLS ou de rôle DB dédié : la transaction est en
lecture seule, le filtrage tenant explicite reste l'invariant de l'ADR 0025.

## Échantillonnage

Désactivé par défaut : aucun SELECT de valeurs pour observation sans opt-in.
`SearchSampleApproval` est un objet **serveur** lié à l'organisation et au modèle,
avec liste des champs approuvés et confirmation de l'autorisation du fournisseur
choisi. Le code ne persiste aucun réglage ni consentement et n'en crée aucun.
D2 devra construire cet objet depuis une configuration vérifiée (ou laisser
l'échantillonnage désactivé). `fieldUsage` seul ne suffit pas à l'autoriser.
Au maximum trois fiches dans la portée, quatre champs texte/select approuvés,
douze valeurs scalaires au total, 150 caractères par valeur ; les longues
valeurs sont exclues, sans troncature. Aucun ID dans la sortie. Les emails,
URLs et certains motifs suspects sont omis par prudence, mais ce filtre n'est
ni une anonymisation ni un dispositif DLP exhaustif. N'activer que pour des
champs dont la nature non sensible est attestée. Aucun échantillon issu d'un
champ exclu, non indexable, d'un autre tenant/lien ou d'une fiche archivée.

## Budgets et cycle de vie

| Limite initiale | Valeur |
| --- | --- |
| Lecteur | un par tour, un modèle |
| Observation/hydratation | une chacune |
| Appels search | deux au total, correction incluse |
| Stratégies réussies | quatre IDs distincts maximum, pas de replay d'un ID réussi |
| SELECT candidats | huit maximum, reprises comprises |
| Concurrence dans un tour | deux, mode separate |
| Réservations de connexion Search V2 | quatre par processus, deux par tenant |
| Timeout statement | 1 s maximum, réduit au budget restant |
| Budget DB cumulé | 3 s de temps mural, attente pool et phases incluses |
| Deadline lecteur | 8 s, horloge monotone depuis création |
| Vivier / résultats | limites effectives de récupération, max 40/50 |
| Projection hydratée | 1 Mio de JSON projeté cumulé (hors métadonnées) |

Le budget DB est cumulé par phase (temps mural d'une phase parallèle compté une
fois) et n'est jamais réinitialisé pour une correction. Les tâches de chaque
groupe se terminent/échouent avant de passer au suivant (`allSettled`). Aucun
résultat partiel après une défaillance DB/autorisation ; une erreur de compilation
structurée reste réparable. Verrouiller les filtres valides d'une première
compilation, y compris si seuls les motifs de stratégies sont invalides.
La correction C doit encore empêcher les stratégies sémantiquement dupliquées,
préserver les filtres validés par A même si aucun plan exécutable n'a été émis,
borner réellement les appels IA et ne pas réessayer après un vide.

Les dépassements/annulations pendant une requête détruisent la connexion au lieu
de la remettre au pool. `statement_timeout` serveur constitue la seconde borne ;
la fermeture de connexion n'est pas une garantie d'arrêt instantané du backend.
Erreur SQL ordinaire : ROLLBACK avant recyclage ; si impossible, destruction.
Acquisition du pool : attente de l'appel bornée, une acquisition sous-jacente
tardive est immédiatement libérée sans SQL, sa réservation reste comptée jusqu'à
résolution. Pas de file d'attente applicative illimitée. Le sémaphore est
**local au processus**, pas un quota global distribué ni une preuve du nombre de
requêtes PostgreSQL encore actives après destruction du socket. Évaluer les
pools et quotas agrégés sur toutes les instances avant pilote ; une saturation
entraîne BUSY sans fallback massif. La deadline DB n'annule pas un fournisseur
IA : C doit utiliser un signal global et son budget restant. Aucune erreur SQL
brute ne traverse le port.

Le plafond d'hydratation est contrôlé en SQL sur le JSON projeté total ; au-delà,
retour d'un indicateur et refus de l'ensemble, sans transfert des valeurs.
PostgreSQL peut néanmoins matérialiser des données plus grandes en interne ; le
timeout est une borne de durée, pas un plafond absolu de mémoire serveur. Les
limites de transfert ne constituent pas une preuve de performance ; E doit
mesurer CPU/IO, EXPLAIN, pool, latence, charge concurrente et qualité du vivier.

## Validation

- 47 scénarios A/B1 conservés, 7 nouveaux tests de budget/transaction, 5 de
  contrôle du lecteur avec double DB : 59/59 exécutés via transpilation TS et
  adaptateur d'assertions Node local (pas Vitest réel).
- Typecheck strict ciblé, avec déclarations locales minimales pg/Vitest, y
  compris la nouvelle suite d'intégration : aucun diagnostic. Le typecheck
  officiel avec dépendances, Biome, build et CI restent à exécuter.
- 14 scénarios d'intégration PostgreSQL ajoutés : scope A/B, liens/canaux,
  suspension/expiration/interne, legacy, selected vide, politique/index vide,
  échantillonnage, changement des valeurs/portée/politique/version, lots forgés,
  taille, separate, équivalence héritée, annulation et READ ONLY/timeout.
  **Non exécutés ici** : aucune base PostgreSQL de test disponible.
- EXPLAIN / mesures sous charge non exécutés. Ne pas déclarer B2 validé avant
  exécution réelle de ces tests et revue des guards de sécurité.

```bash
npm test -- tests/search-v2-catalog.test.ts tests/search-v2-plan.test.ts tests/search-v2-merge.test.ts tests/search-v2-sql-compiler.test.ts tests/search-v2-read-budget.test.ts tests/search-v2-reader.test.ts
npm run test:integration -- tests/integration/search-v2-sql-compiler.test.ts tests/integration/search-v2-postgres.test.ts
npm run typecheck
npm run lint
npm run check:full
```

La suite d'intégration utilise le helper `setupDb` qui recrée le schéma public.
Utiliser exclusivement `TEST_DATABASE_URL` vers une base jetable.
