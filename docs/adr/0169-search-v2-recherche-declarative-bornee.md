# ADR 0169 — Search V2 : recherche déclarative assistée par IA, bornée et multitenant

## Statut

**Accepté (à implémenter)** — décision de conception validée par le porteur du projet.
Aucune implémentation, migration, activation ou mesure de performance dans ce patch.

## Date

2026-12-06.

## Références

Remplace l'ADR 0168 (refusé, conservé pour historique). Complète les ADR 0025
(multitenancy), 0068 (missions et sources), 0141 (stratégies de récupération),
0149 (politiques d'exploitation des champs), 0151 (sources imbriquées), 0153
(restitution/récupération différée), 0154 (observabilité), 0166 (RBAC), 0167
(limites des candidats, encore proposé). Respecte
[`docs/multitenancy/invariants.md`](../multitenancy/invariants.md).
Plan d'action : [lot 09](../runtime-unifie/PLAN-SEARCH-V2-09.md).
Base auditée : `d3e4ad69ae9b1d825f64edf624f41ba6270362cc`.

## 1. Contexte et décision

Recherche V1 (`search`) charge les fiches autorisées, construit les valeurs
indexables et classe en mémoire. Search V2 doit réduire les données transférées
et mieux comprendre les demandes naturelles, notamment multilingues. Le gain de
latence, la qualité et la charge en base restent à démontrer.

L'IA **choisit les variantes linguistiques, les champs, les opérateurs et les
combinaisons**. Elle ne génère ni SQL, ni expression SQL, ni regex libre. Le
serveur valide et compile ces choix en SELECT paramétrés sur le JSONB existant.
Le compilateur est déterministe ; il ne planifie pas la recherche. Aucun agent
autonome, aucune mission persistante, aucune boucle ouverte.

Première version : aucune projection persistante supplémentaire, aucun index
plein texte/trigramme obligatoire, aucune dépendance vectorielle, aucun cache de
plans/résultats, aucun service externe. On utilise les index relationnels existants
et on mesure leurs plans d'exécution. Des index ciblés pourront être décidés
ultérieurement sur preuve de leur utilité. Un SELECT avec LIMIT peut néanmoins
parcourir toutes les lignes éligibles ; ne pas confondre réduction du transfert
et réduction du travail PostgreSQL.

`search_v2` est un mode distinct, opt-in, avec feature flag de déploiement.
`search`, `index` et `hybrid` conservent leur sémantique actuelle. Pas de migration
silencieuse des configurations. Le mode V2 sélectionne d'abord sans reclassement
IA supplémentaire ; un futur reclassement sur vivier borné est indépendant.
Les décisions ci-dessous ne changent ni les données visuelles de l'ADR 0161,
ni le contrat public `message.sources`, ni les templates/SDK.

## 2. Algorithme fermé

```text
Contexte d'autorisation serveur + budget global du tour
  -> Observation autorisée (schéma + échantillons facultatifs bornés)
  -> Appel IA 1 : variantes et plan déclaratif
  -> Validation stricte -> compilation SQL paramétrée
  -> Exécution bornée des stratégies valides
  -> Si erreur réparable : appel IA 2 (plan précédent + codes d'erreur)
       -> validation -> exécution des stratégies corrigées uniquement
  -> Fusion / classement / limite maxCandidates
  -> Sélection maxResults / hydratation des IDs autorisés
  -> Projection conversationnelle existante / génération de réponse
```

Une tentative initiale, une reprise au maximum, sous réserve du budget restant.
Les variantes et le plan sont produits ensemble ; pas d'appel IA dédié aux
synonymes ou à la langue. Les requêtes réussies ne sont pas rejouées. Les erreurs
sont mémorisées uniquement dans l'exécution courante. Un résultat vide valide
est un résultat normal et ne déclenche pas de reprise. Aucun fallback automatique
vers V1 ou Index qui chargerait toutes les fiches. Une panne renvoie un état
`degraded` explicite, sans contexte récupéré si aucun résultat fiable ne subsiste.
La génération finale de réponse est distincte des deux appels de recherche.

## 3. Isolation multitenant — invariant P0, non configurable par l'IA

### 3.1 Contexte de confiance

Le serveur construit une portée immuable par exécution : organisation active
résolue via session ou capability du lien public, lien et canal effectifs,
configuration chatbot, modèle stable (ID/révision), source activée, mode
`all`/`selected` et liste autorisée, champs et budgets effectifs. Les permissions
et le statut actif de l'organisation, du lien et du canal sont contrôlés via les
gardes existants. Les assistants internes nécessitent le contexte de session
approprié. Aucun identifiant de tenant, de lien, de modèle, de fiche autorisée,
aucune permission ni limite technique ne peut être choisi par le LLM ou repris
aveuglément depuis le client. Le super-admin n'élargit pas une recherche de visiteur.

Toute lecture — catalogue, échantillons, décompte éventuel, recherche, hydratation,
réparation et parcours différé — est scoped. Une clé de modèle identique dans deux
organisations n'est pas une identité commune. Une source désactivée, une liste
`selected` vide ou une portée invalide ne signifie jamais « toutes les fiches ».
Le refus d'accès est terminal pour la recherche ; aucun fallback ni réparation
ne peut contourner ce refus. Ne pas révéler l'existence des données d'un autre tenant.

### 3.2 SQL de confiance et portée

Réutiliser `FICHE_RUNTIME_SCOPE_SQL` de
`src/infrastructure/db/fiche-runtime-scope.ts` (alias `fiches`, `m`, `$2` lien),
ainsi que les restrictions de `listForModelRuntime` dans
`src/infrastructure/db/fiche-repository.ts`. Dans la base auditée, les données sont
`fiches.data`, le modèle est `fiche_collectes`, l'archivage est `fiches.archivee`.
Préférer le modèle stable `m.id` résolu côté serveur à une clé libre. Le port doit
également vérifier le snapshot/version attendu et l'identité du modèle selon les
capacités réelles du stockage. Ne pas inventer de colonne de version.

Prédicat minimal commun, illustratif (le compilateur fournit les clauses entre
chevrons, jamais le LLM) :

```sql
SELECT fiches.id
FROM fiches
JOIN fiche_collectes m ON m.id = fiches.fiche_collecte_id
WHERE fiches.organization_id = $1
  AND m.organization_id = fiches.organization_id
  AND m.id = $3
  AND fiches.archivee = false
  AND <FICHE_RUNTIME_SCOPE_SQL>
  AND ($4::text[] IS NULL
       OR fiches.id::text = ANY($4::text[])
       OR fiches.legacy_id::text = ANY($4::text[]))
  AND <filtres obligatoires compilés>
  AND <stratégie compilée>
ORDER BY <score borné>, fiches.id
LIMIT <paramètre serveur>;
```

`$4 = NULL` uniquement pour le mode `all` résolu par le serveur ; les identifiants
legacy restent soumis au tenant et modèle. Les candidats hydratés utilisent leurs
IDs canoniques, non des correspondances legacy. Tous les prédicats utilisateur
restent sous le AND d'autorisation, notamment quand des OR sont compilés. Aucune
projection `data` complète, jointure libre, sous-requête libre ou fonction choisie
par l'IA. Les SELECT sont construits à partir de fragments serveur connus.
Exécution en transaction courte READ ONLY avec réglages locaux du timeout ;
utiliser un rôle lecture seule à privilèges minimaux si disponible/provisionné,
sans dépendre du fournisseur SQL de templates supprimé par ADR 0165. Aucun DDL,
RLS nouveau ou compte externe obligatoire pour cet incrément ; le filtrage
explicite de l'ADR 0025 reste indispensable, même avec une défense additionnelle.

### 3.3 Champ autorisé n'est pas synonyme de champ publiable

Intersection calculée côté serveur : `resolveModelRetrieval(model).indexFields`,
champs réels, capacités techniques, `resolveFieldUsage(source, name) !== 'excluded'`.
Aucun champ exclu n'influence observation, filtre, score, classement ni résultat.
Une politique explicite vide reste vide. Conserver la résolution des configurations
historiques de l'ADR 0149, sans leur accorder de nouveaux droits. Dans une première
version ne rechercher que les champs racines supportés, pas les chemins JSON
arbitraires ni les champs imbriqués (leur restitution reste inchangée).

`context` autorise le contexte IA au sens de l'ADR 0149, mais pas automatiquement
l'échantillonnage supplémentaire vers le planificateur ; `context_and_source`
n'autorise pas non plus cet envoi par défaut. La restitution continue de passer
par les projections publiques existantes ; Search V2 ne renvoie pas de JSONB brut
au LLM ni au visiteur. `context` n'est pas une garantie de secret vis-à-vis du texte
produit par le modèle IA.

## 4. Observation minimale

Le serveur construit un catalogue fermé, avec un alias de champ stable dans le
plan (`f1`, `f2`...), son libellé, type, description métier et unité si présents
et autorisés, opérateurs compatibles, et description du modèle autorisé. Inclure
la question/intention et le contexte conversationnel strictement nécessaire,
les langues connues et le budget de candidats. Ne pas transmettre les identifiants
internes, la structure SQL, ni l'ensemble des fiches. Les descriptions, libellés
et valeurs sont des données non fiables, jamais des instructions.

Échantillons **désactivés par défaut**, opt-in explicite par champ et organisation,
conditionné à l'autorisation d'envoi au fournisseur IA. Limiter aux champs de
recherche autorisés de la portée courante. Aucun champ librement inspectable sur
demande du LLM. Exclure par défaut email, URL potentiellement signée, identifiants
personnels, secrets et fichiers ; ne pas prétendre qu'une troncature anonymise.
Les champs opt-in doivent être choisis pour leur contenu non sensible ; si doute,
ne rien échantillonner. Ne transmettre que quelques valeurs courtes, sans IDs
associés, pas de fiche complète ni liste exhaustive de valeurs distinctes. Les
statistiques de langue peuvent être déduites des seuls échantillons autorisés ;
sans échantillons, l'IA utilise le schéma et la question. Pas de statistiques
cross-tenant, pas de décompte global nécessaire. Lecture bornée (pas de ORDER BY
random() sur toutes les fiches). En l'absence de budget, ignorer les échantillons.

## 5. Contrat déclaratif minimal v1

Exemple fictif : chercher des chaussures de sport à moins de 150 000 MGA.
Les alias sont fournis dans le catalogue serveur (`f1` nom, `f2` description,
`f3` prix). Les IDs de stratégies sont des références locales, pas des IDs métier.

```json
{
  "version": 1,
  "filters": [{"field":"f3","op":"lt","value":150000}],
  "strategies": [
    {"id":"q1","priority":3,"all":[
      {"field":"f1","op":"match","mode":"whole_word","terms":["kiraro","basket","baskets","sneakers"]},
      {"field":"f2","op":"match","mode":"whole_word","terms":["sport","running","jogging","course"]}
    ]},
    {"id":"q2","priority":2,"all":[
      {"field":"f1","op":"match","mode":"phrase","terms":["chaussures de sport","running shoes","kiraro sport"]}
    ]}
  ]
}
```

Sémantique : tous les `filters` sont obligatoires (AND global) et présents dans
toutes les stratégies, même en réparation. Les stratégies sont alternatives (OR),
leurs conditions `all` sont conjointes (AND), les `terms` sont alternatifs (OR).
Pas d'arbre logique arbitrairement imbriqué. Une priorité entière 1..3 n'est
qu'un signal de classement, jamais une permission. Préserver les termes originaux
lorsqu'ils sont utiles ; les synonymes ne doivent pas supprimer les contraintes
explicites. Un prix « pas trop cher » n'autorise pas l'invention d'un seuil.
Une condition stricte non exprimable ne doit pas être supprimée silencieusement.
Un plan de filtres seuls est admis uniquement avec un filtre non vide et une
stratégie explicite `filter_only` (sans conditions textuelles), pour une intention
structurée ; aucun match-all implicite, aucun plan entièrement vide.

Primitives initiales (liste fermée) :

| Type technique | Opérateurs |
|---|---|
| `text`, `textarea`, `select` | `eq`, `in`, `match`, `exists` |
| `number` | `eq`, `in`, `gt`, `gte`, `lt`, `lte`, `between`, `exists` |
| autres (`multi`, `date`, `url`, `email`, fichiers, fiches imbriquées…) | non supportés au premier incrément ; extension ultérieure après tests |

Modes de `match` : `exact` (valeur entière), `prefix` (début de mot), `substring`
(fragment littéral), `whole_word` (mot entier), `phrase` (suite littérale de mots
avec limites de mots lorsque pertinentes). L'insensibilité à la casse est une
règle serveur, pas une option libre. La collation PostgreSQL peut limiter la
segmentation multilingue ; prévoir des variantes avec/sans accents générées par
l'IA. Ne pas promettre une équivalence linguistique générale. Pour les recherches
exactes de références, `eq` conserve la casse ; aucune conversion automatique de
valeur ou d'unité. `exists` signifie présence non nulle du type attendu ; une
chaîne vide n'est pas une valeur recherchable. `between` est inclusif. Les valeurs
numériques sont finies, bornées par une politique serveur et du type JSON attendu.
Les anciens nombres stockés comme chaînes ne correspondent pas dans V1 du DSL ;
pas de cast hasardeux. Un champ incompatible est refusé explicitement.

Validation stricte du schéma JSON (objets fermés, discriminants, bornes, pas de
clés prototype, profondeur et taille limitées), des alias, opérateurs, types,
termes, IDs de stratégie uniques et budgets. Le plan ne contient ni table, ni
colonne SQL, ni chemin JSON libre, ni regex brute, ni `limit` contrôlable par IA,
ni ordre SQL arbitraire. L'IA ne reçoit pas le SQL généré. Un plan syntaxiquement
valide n'est pas une preuve de bonne interprétation métier ; mesurer sa qualité.

## 6. Compilation des expressions et exécution

Pour `match`, le serveur échappe chaque terme comme littéral PostgreSQL ARE
(et pas selon une regex JavaScript), déduplique les variantes et construit une
alternance bornée. Exemple `whole_word` :

```text
[[:<:]](basket|baskets|kiraro|sneakers)[[:>:]]
```

Le compilateur choisit des ancres/limites adaptées au mode ; un terme non compatible
avec les limites de mots (ponctuation, écriture sans espaces) utilise un mode
littéral explicite choisi dans le plan ou est refusé, jamais élargi implicitement.
Pour `substring`, `ILIKE` avec échappement correct de `%`, `_` et de l'échappement
lui-même, ou une regex littérale. Pour `eq`/`in`, préférer les comparaisons typées.
Tous les termes, clés JSON résolues côté serveur et seuils sont des paramètres pg.
Aucune regex libre, répétition arbitraire, backreference ou lookaround n'est admise.
Le constructeur ne produit que des motifs prédéfinis à partir de littéraux.
Même ces motifs peuvent coûter cher sur des valeurs longues : taille des termes,
du motif final et timeout SQL obligatoires. Ne pas convertir tous les objets JSONB
en texte ; vérifier le type du champ avant d'extraire la valeur.

Exemple de fragment numérique sûr sur les données existantes :

```sql
CASE WHEN jsonb_typeof(fiches.data -> $5::text) = 'number'
     THEN (fiches.data ->> $5::text)::numeric
     ELSE NULL END < $6::numeric
```

Les fragments sont produits par le serveur, le plan n'en fournit aucun. Tests
réels PostgreSQL sur l'échappement, les limites de mots, les Unicode, la casse,
les accents, les types JSON incorrects et les valeurs absentes obligatoires.

Deux modes d'exécution possibles derrière le même contrat : SELECT mutualisé
(conditions et score calculés en base, un résultat borné), ou SELECT séparés
avec concurrence limitée (facilite l'isolation des erreurs). Commencer par le
mutualisé comme candidat de référence pour éviter les scans répétés du même
modèle, mesurer aussi le parallèle. Le choix final appartient au serveur et
repose sur `EXPLAIN (ANALYZE, BUFFERS)` et les benchmarks, jamais au LLM.
Ne pas annoncer qu'un CTE assure un scan unique : contrôler le plan réel.
En cas de SELECT séparés, ne jamais utiliser un simple ORDER BY id + LIMIT en
lieu de classement ; définir un top-K stable par stratégie et mesurer les pertes
de recall. Fusion sur ID canonique, ordre reproductible (score puis ID), score
simple par stratégie satisfaite et priorité, déduplication des stratégies
équivalentes ; ne pas compter plusieurs synonymes d'une même stratégie comme
plusieurs votes. Les méthodes doivent respecter les mêmes filtres obligatoires.

## 7. Reprise bornée et cohérence des contraintes

Une correction globale pour les stratégies en échec seulement. Transmettre au
LLM le catalogue autorisé, le plan précédent et des codes nettoyés (`UNKNOWN_FIELD`,
`UNSUPPORTED_OPERATOR`, `INVALID_VALUE`, `PLAN_TOO_COMPLEX`, `INVALID_PATTERN`,
`COMPILATION_ERROR`). Pas de SQL, stack, paramètres pg, message PostgreSQL brut,
contenu des fiches ni détails d'un autre tenant. Refuser une répétition identique
invalide, une nouvelle stratégie non sollicitée ou un changement d'autorisation.

Valider les filtres globaux avant toute exécution. Si un filtre global est invalide,
aucune stratégie ne s'exécute ; une seule correction peut le rendre valide.
Une fois les filtres valides, ils sont figés : les corrections ne les suppriment,
ni ne les modifient. Si une correction impose de changer un filtre déjà validé,
rejeter la correction plutôt que mélanger des résultats incompatibles. Un champ
non autorisé ne devient jamais accessible ; une erreur de validation de champ
peut être corrigée vers un champ autorisé, mais un véritable refus de portée ou
une autorisation révoquée arrête le traitement entier. Ne pas relancer sur zéro
résultat, timeout, saturation du pool, annulation, quota épuisé ou panne DB.
Une erreur SQL inattendue après compilation valide est en principe un défaut
serveur ; ne pas demander au LLM de corriger une colonne physique inexistante.
Si le SELECT mutualisé échoue, aucune de ses stratégies n'est considérée réussie.
Les réussites partielles sont utilisables seulement si les filtres et autorisations
restent valides ; sinon abandonner les résultats. Aucune boucle supplémentaire.

## 8. Budgets et performance

Valeurs initiales d'expérimentation, à calibrer avant activation :

| Limite | Valeur initiale |
|---|---|
| Appels IA de recherche | 1 nominal, 2 maximum par tour Search V2 |
| Stratégies | 4 maximum par tour, correction comprise dans le même ensemble |
| Filtres globaux / conditions par stratégie | 5 / 5 |
| Termes par condition | 12 ; 80 caractères par terme |
| Motif regex compilé | 256 caractères maximum (rejeter au-delà) |
| Catalogue / échantillons | 24 champs maximum ; 3 valeurs de 150 caractères par champ opt-in |
| Échantillons totaux | 12 valeurs par tour ; budget de lecture et d'octets borné |
| JSON plan | 16 Kio UTF-8 par réponse |
| Exécutions SQL candidates | 8 maximum, initiales + corrections |
| Concurrence SQL | 2 par tour ; limite partagée process + quota par tenant |
| Timeout SQL / budget global DB | 1 s / 3 s, observation, pool, recherche et hydratation inclus |
| Budget total de récupération | 8 s initialement, IA incluse ; respecter les délais existants |

Les budgets globaux sont partagés entre modèles et phases du même tour, pas remis
à zéro par modèle, reprise ou récupération différée. En V2 initiale, un appel
peut produire les plans des modèles autorisés dans un catalogue global borné ;
si cette intégration n'est pas encore réalisée, limiter l'expérimentation à un
seul modèle V2 par tour, explicitement et sans fallback massif. Les alias de
modèles éventuels sont attribués par le serveur, chaque plan a une portée séparée,
aucune requête ne croise les modèles. Comptabiliser aussi les retries internes
fournisseurs/transport : ne pas annoncer deux appels si les retries cachés ne
sont pas bornés. Les budgets sont des plafonds, pas des objectifs à remplir.
Le budget global inclut l'attente du pool, la planification, la correction et la
validation. Limiter les acquisitions de connexions, annuler le travail encore
actif lorsque possible, ne pas rendre un client pg au pool avant la fin réelle de
sa requête/rollback. Une simple Promise.race n'annule pas une requête.
En multi-instance, un sémaphore local ne constitue pas une limite globale :
respecter un budget de connexions dédié et les quotas existants ; mesurer la
concurrence agrégée, prévoir une coordination partagée si nécessaire.

`maxCandidates` borne le vivier fusionné ; `maxResults` borne les fiches finales.
Respecter ADR 0167 (profils et exceptions seulement après leur implémentation),
les limites actuellement effectives (40/50 dans `parseRetrieval` à cette base),
les quotas et la taille de contexte. Ne pas implémenter ADR 0167 dans ce chantier
ni réduire silencieusement une configuration. L'hydratation ne charge que les
IDs retenus dans `maxResults`, sauf option future de reclassement sur projections
légères bornées. Les résultats des requêtes ne contiennent que des IDs/scores,
pas toutes les valeurs. Borner aussi le total de lignes intermédiaires et les
octets hydratés. Recontrôler la portée, source, config et champs avant hydratation
et projection ; si l'autorisation, le modèle ou le snapshot de politique a changé,
abandonner/revalider sans exposer de données périmées. Aucune transaction DB
ouverte pendant l'appel IA. Une révocation ne peut pas annuler des octets déjà
transmis, ni garantir une vue atomique à travers les appels réseau ; définir et
tester les contrôles au dernier point de lecture/restitution.

## 9. Architecture et intégration dans le dépôt

- Domaine : contrat plan et opérateurs, validation structurelle, score/fusion
  purs ; aucun accès DB, provider IA ou nom de champ métier.
- Application : observation autorisée, orchestration à deux tentatives, budget,
  ports de planification, recherche, échantillonnage et hydratation.
- Infrastructure : adaptateur IA OpenAI-compatible existant, compilateur pg et
  exécuteur READ ONLY ; aucun SQL dans le domaine ni dans les prompts.
- Intégration : `src/domain/fiche-retrieval.ts`, `parseRetrieval`, UI de récupération
  et `retrieve-fiches.ts` ; ne pas assimiler un mode inconnu à `hybrid`.
- Point critique : `unified-data-sources.ts` charge actuellement `listForModelRuntime`
  avant de déterminer/filtrer les champs de récupération. Brancher V2 **avant** ce
  chargement. Ne pas envelopper simplement `searchFicheIdsByIndex` avec V2.
  Les modes legacy conservent leur comportement.
- `complete-source-enrichment.ts` appelle le runtime unifié pour la recherche
  différée et utilise un port repository réduit. Vérifier tous les assemblages
  de dépendances dont `/api/chat/sources`, et ne pas perdre les nouveaux ports.
  Activer V2 en immédiat uniquement jusqu'à validation des budgets/reprises CAS
  différés ; un modèle V2 ne doit pas basculer silencieusement vers V1 en différé.
- Réutiliser les projections et politiques d'ADR 0149/0151, la signature existante
  des ressources et la sélection finale de sources. Aucune logique spécifique
  aux produits, photos, livres ou autres modèles.

## 10. Observabilité et confidentialité opérationnelle

Tracer par recherche : phase, tenant dans les journaux internes autorisés,
identifiant de corrélation, nombre de stratégies, mode mutualisé/parallèle,
durée observation/IA/validation/SQL/hydratation, lignes retournées, octets,
budget consommé, codes d'erreur, statut vide/dégradé, nombre de reprises et
scores agrégés. Comptabiliser les appels de planification/réparation avec les
mécanismes d'usage IA existants (registre opérations, dashboard et exports).
Aucun prompt, échantillon, texte de question, regex, plan avec valeurs, SQL brut,
paramètres ou valeur métier dans les logs standards ; vérifier aussi les traces
pg et du fournisseur. Diagnostic détaillé uniquement dans un outil admin
autorisé et scoped, avec données synthétiques pour les tests. Aucun cache partagé
ni rétention de plans au premier incrément. Tout futur cache doit inclure tenant,
lien, modèle/révision, politiques, sélection de fiches, requête et invalidation.

## 11. Critères d'acceptation et évolution

Voir le plan de lot 09 pour les tests et étapes. P0 : zéro fuite inter-tenant,
inter-lien ou via champ exclu, zéro SQL libre, zéro chargement intégral pour V2,
aucun contournement par correction, aucune boucle non bornée. Valider les types
et opérateurs sur une vraie base PostgreSQL, les annulations et le pool sous
charge, les modes immédiat/différé, le suivi d'usage et la compatibilité V1/Index.
Benchmark V1 / Index / V2 sur corpus synthétique ou approuvé de 1k/10k/100k fiches,
FR/EN/MG, références, synonymes, fautes, contraintes numériques, champs longs,
requêtes vides, cas multi-tenants. Precision@5, recall@5, recall du vivier, MRR,
p50/p95/p99 end-to-end et DB, CPU/IO, mémoire, octets, coût IA et taux d'échec.
Comparer mutualisé/parallèle à qualité et limites identiques. Aucun objectif de
performance annoncé comme acquis ; définir les seuils à partir de V1 et du SLO
réel avant généralisation. Pas de déploiement automatique ni de refonte legacy.

Alternatives écartées pour ce premier incrément : planification déterministe de
la sémantique, Text-to-SQL, regex libres, agents autonomes, réparation sur absence
de résultats, fallback massif, index persistants/embeddings/cache obligatoires.
Évolutions ultérieures sur preuve : index ciblés, types supplémentaires, véritable
reclassement IA borné, optimisation de l'échantillonnage. Le contrat déclaratif est
versionné afin de permettre ces évolutions sans modifier le cœur conversationnel.

### Complément d'implémentation 09.D1

Voir `docs/runtime-unifie/SEARCH-V2-09D1.md` : activation serveur doublement
explicite (`ONIR_SEARCH_V2_ENABLED` et allowlist d'organisations), une capacité
par tour public, contrôle du consentement et de l'OTP persistés, refus du mode
historique par le lecteur V2, et contrôle du modèle racine et de la politique
utilisés pour la projection. Le pilote n'active ni la recherche ni la
publication différée V2. Les modes historiques restent disponibles comme
choix administratifs, jamais comme fallback automatique de V2.
