# Plan d'action — Lot 09 : Search V2 déclaratif, borné et multitenant

Référence normative : [ADR 0169](../adr/0169-search-v2-recherche-declarative-bornee.md).
Base auditée : `d3e4ad69ae9b1d825f64edf624f41ba6270362cc`.
Ce document ne constitue pas une implémentation. Les seuils de l'ADR sont des
valeurs expérimentales à valider ; conserver les invariants de sécurité même
si les limites de performance sont ajustées.

## 09.A — Contrats et validation (sans DB ni IA)

Livrer les types internes versionnés (`SearchScope`, `SearchPlan`, catalogue,
stratégies et filtres, `SearchCandidate`, résultat et codes d'erreur), la
validation fermée et la fusion déterministe. Les noms sont indicatifs, à adapter
aux conventions du dépôt. Domaine pur, pas de SQL, pas de dépendance au client IA.
Le catalogue est produit par intersection des champs réels, des `indexFields`,
des capacités techniques et de `fieldUsage`, jamais par le planificateur.

- Vérifier les règles `all`/`selected`, limites effectives et types compatibles.
- Écrire le constructeur de motifs littéraux et le compilateur dans les couches
  appropriées ; ne pas ajouter de champ métier spécial.
- Rejeter les plans hors budget, champs inconnus, clés inattendues, filtres
  invalides, opérateurs non supportés et toute représentation de SQL/regex libre.
- Figurer les erreurs réparables par codes et références locales de conditions.
- Fusionner les IDs canoniques et dédupliquer les stratégies équivalentes.

Critère de sortie : tests unitaires exhaustifs du contrat et de la validation ;
le mode V2 n'est pas encore activable.

## 09.B — Repository PostgreSQL et isolation

Créer un port de lecture de candidats légers et, si nécessaire, un port
spécifique d'hydratation canonique bornée. Adapter le repository de fiches sans
modifier le comportement de `listForModelRuntime` pour les modes historiques.
Les méthodes reçoivent une portée serveur et des plans validés, pas de SQL client.

- Réutiliser `FICHE_RUNTIME_SCOPE_SQL` et le filtrage de `fiche-repository.ts`.
- Verrouiller le couple organisation/modèle et le lien, l'archivage, la sélection
  explicite des fiches, les révisions et les champs autorisés.
- Compiler SELECT mutualisé et, derrière le même port, variante séparée pour
  benchmark. Fragments fixes + paramètres `pg`. Ne pas exposer `data` brut.
- Transactions READ ONLY, `SET LOCAL` des limites, acquisition du pool bornée,
  gestion de l'annulation/rollback/libération, concurrence agrégée mesurée.
- Échantillonnage facultatif via une requête bornée de champs autorisés, désactivé
  par défaut. Pas de décompte ou scan supplémentaire non maîtrisé.
- Hydrater uniquement les IDs canoniques retenus, revérifier la politique et les
  autorisations. Ne pas réutiliser une requête qui accepte des IDs legacy comme
  substituts aux IDs canoniques si elle risque d'élargir la sélection.

Critère de sortie : tests PostgreSQL réels, notamment les scénarios croisés
ci-dessous. Comparaison `EXPLAIN (ANALYZE, BUFFERS)` sur données synthétiques ;
aucun nouvel index obligatoire ni migration destructive.

## 09.C — Observation et planification IA

Implémenter l'observation et le prompt de contrat JSON à l'aide du port IA
existant. Le LLM décide de la sémantique ; le serveur n'élabore pas de synonymes
ni de stratégie de recherche sémantique de manière déterministe.

- Un appel nominal pour toutes les variantes, filtres et stratégies autorisés.
- Ne transmettre que le catalogue et les échantillons explicitement autorisés,
  bornés, non sensibles ; données non fiables séparées des instructions.
- Vérifier la réponse même si le fournisseur offre un mode JSON structuré.
- Une correction au plus, erreurs nettoyées, stratégies échouées seulement,
  filtres validés et portée inchangés. Aucun retry sur panne, timeout ou vide.
- Comptabiliser chaque appel dans le registre des opérations IA, limiter les
  retries de transport et les tokens. Mettre en place une deadline globale.
- Si plusieurs modèles V2 ne peuvent pas partager le même budget et catalogue,
  limiter le pilote à un seul modèle ; ne pas boucler sur N appels IA.

Critère de sortie : tests avec fournisseur simulé (normal, JSON invalide, refus,
erreur réparable, nouvelle erreur, vide, annulation et consommation de quotas).
Pas d'appel au fournisseur lors d'une absence de champ autorisé ou de droit.

## 09.D — Branchement au runtime et configuration opt-in

Modifier la déclaration des modes dans `src/domain/fiche-retrieval.ts`, le
parseur `model-retrieval.ts`, l'orchestrateur `retrieve-fiches.ts`, les schémas
API et l'éditeur de récupération après inventaire de leurs consommateurs.

- Dans `unified-data-sources.ts`, déterminer le mode et les champs autorisés
  avant tout chargement global. V2 appelle le nouveau port directement.
- Conserver les modes existants et leurs valeurs par défaut. Un mode inconnu ou
  un port V2 absent ne provoque pas une bascule implicite vers `hybrid`/V1.
- Vérifier les chemins historiques, dont `legacy-model-retrieval.ts`, et les
  assemblages d'injection de dépendances : ne pas activer V2 sur un parcours
  qui ne sait pas le traiter ; retour explicite si non supporté.
- Vérifier `complete-source-enrichment.ts` et `/api/chat/sources/route.ts`.
  Pilote immédiat uniquement. Ne pas autoriser l'option différée de V2 tant que
  la propagation du budget et les autorisations au moment du CAS ne sont pas
  testées ; les autres stratégies différées restent inchangées.
- Réutiliser l'hydratation/projection et sélection de sources existantes,
  sans modifier SDK, templates, ressources signées ni politiques de publication.
- Ajouter des traces bornées et expurgées ; vérifier dashboards/exports et quotas.
- Garder l'ADR 0167 indépendant ; les limites actuellement effectives demeurent
  applicables jusqu'à réalisation explicite des profils.

Critère de sortie : test de bout en bout avec feature flag désactivé par défaut,
configuration opt-in, absence prouvée de lecture intégrale, et non-régression des
modes legacy. Aucun élargissement des droits dû au mode V2.

## 09.E — Évaluation comparative et décision d'activation

Corpus 1 000, 10 000, 100 000 fiches par scénario ; ajouter un autre tenant avec
clés et valeurs proches. Utiliser un corpus synthétique ou expressément autorisé.
Fixer des jugements de pertinence humains avant le test. Comparer V1, Index, V2
mutualisé et V2 parallèle avec mêmes droits, `maxCandidates` et `maxResults`.
Mesurer qualité du vivier et qualité finale séparément. Mesurer coût IA réel,
latence p50/p95/p99, CPU/IO DB, mémoire Node, données transférées, concurrence,
attente du pool et temps d'annulation. Répéter à froid/chaud et sous charge
multi-tenant. Documenter les plans SQL, sans valeurs sensibles.

Un benchmark n'est pas un test de sécurité. Toute fuite, violation de portée,
reprise illimitée ou chargement global est bloquante indépendamment de la qualité.
Définir les cibles de latence et de qualité après la baseline V1, puis faire valider
les résultats. Si PostgreSQL est trop sollicité, proposer un index ciblé dans un
ADR séparé, ou réduire le périmètre du pilote ; pas de promesse de gain universel.
Déploiement progressif par organisation/modèle, rollback par désactivation du
mode V2 (administratif, pas un fallback automatique lors d'un tour). Conserver
la configuration enregistrée. Les types supplémentaires, index persistants,
reclassement IA, cache et embeddings restent hors périmètre initial.

## Matrice minimale de validation

| ID | Scénario | Attendu |
|---|---|---|
| S01 | Organisation A/B, même clé modèle, mêmes valeurs | Aucun ID, score, échantillon ou donnée de B dans A |
| S02 | ID tenant fourni par client ou plan | Ignoré par résolution serveur / rejet du plan |
| S03 | Modèle ou lien d'un autre tenant | Refus sans révéler son existence |
| S04 | Organisation suspendue, lien expiré, canal désactivé | Arrêt sans appel IA ni recherche |
| S05 | Assistant interne sans session autorisée | Arrêt |
| S06 | Fiche globale / héritée / restreinte / archivage | Équivalence à la portée historique autorisée |
| S07 | Mode selected avec IDs mixtes, legacy et externes | Uniquement les fiches effectivement autorisées |
| S08 | Selected vide ou source désactivée | Aucun match-all |
| S09 | Champ exclu contenant le seul terme pertinent | Aucun impact sur le résultat et son score |
| S10 | FieldUsage explicite vide | Aucun plan ni lecture de valeurs |
| S11 | Champ context ou context_and_source sans opt-in | Aucun échantillon envoyé au planificateur |
| S12 | Échantillon opt-in, URL signée/email/secret | Aucun contenu sensible envoyé par défaut |
| S13 | Échantillon d'un autre lien ou fiche archivée | Absent |
| S14 | Injection dans un échantillon ou libellé | Impossible d'étendre les capacités du plan |
| S15 | Champ inconnu / SQL / JSON path libre / prototype | Validation refuse ; aucun fragment exécuté |
| S16 | Terme contenant quotes, % _ ou métacaractères regex | Correspondance littérale, aucun SQL injecté |
| S17 | Regex brute, plan profond, variantes trop longues | Refus avant exécution |
| S18 | Nombre JSON, chaîne numérique, null et objet | Comparaison typée sans erreur de cast |
| S19 | Filtres numériques et stratégies OR | Filtres globaux appliqués à chaque stratégie |
| S20 | Filtre global invalide | Aucun SELECT avant correction valide |
| S21 | Correction tentant de retirer un filtre validé | Refus, aucun résultat incompatible |
| S22 | Plan partiellement valide et correction unique | Réussites conservées, pas de rejeu en mode séparé |
| S23 | Erreur au second essai | Fin obligatoire, état dégradé si nécessaire |
| S24 | Résultat vide valide | Aucun retry ni fallback global |
| S25 | Timeout, quota, panne DB, pool saturé | Arrêt borné ; aucun retry IA injustifié |
| S26 | Retrait d'autorisation entre recherche et hydratation | Aucune restitution non autorisée |
| S27 | Changement de modèle/configuration entre tentatives | Revalidation ou abandon contrôlé |
| S28 | Plusieurs modèles / phases / instances simultanées | Budgets cumulés respectés, pool protégé |
| S29 | Déduplication des variantes et stratégies | Pas de votes artificiels, classement stable |
| S30 | maxCandidates distinct de maxResults | Vivier borné, hydratation des seuls IDs finaux |
| S31 | Mode V2 avec modèle volumineux | Aucun listForModelRuntime sans filtre IDs |
| S32 | V1 / Index / Hybrid avant et après | Sémantique et défauts inchangés |
| S33 | Mode V2 inconnu ou dépendance absente | Pas de bascule implicite |
| S34 | Feature flag désactivé | Pas d'exécution V2 |
| S35 | Journaux et erreurs de réparation | Aucun SQL brut, secret ou valeur échantillonnée |
| S36 | Facturation IA, correction et retry transport | Usage réel comptabilisé et budget borné |
| S37 | FR/EN/MG, accents, pluriels, phrases et références | Qualité mesurée, pas de garantie linguistique fictive |
| S38 | Valeurs très longues et requêtes fréquentes | Temps/CPU/IO et mémoire mesurés, timeout effectif |
| S39 | Annulation et restitution du client pg | Pas de requête résiduelle au pool |
| S40 | Recherche différée V2 non validée | Option refusée explicitement, pas de fallback V1 |
| S41 | Projection finale et sources historiques | Politiques existantes et contrat SDK conservés |
| S42 | Stratégies séparées vs mutualisées | Mesurer biais top-K, pertinence et coût DB |

## Livraison

Découper les patches par lots A à E, chaque lot accompagné de ses tests et de
ses limites vérifiées. Ne pas modifier le runtime de données visuelles du lot 08,
ni introduire de dépendance métier dans Search V2. Exécuter typecheck, Biome,
tests unitaires, intégration PostgreSQL et CI complète. Ne pas lancer le pilote
sur des données réelles sans validation de confidentialité des échantillons et
du fournisseur IA.
