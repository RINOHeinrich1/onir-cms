# Lot 06 — Mesurer les sources conversationnelles

Référence : ADR 0154. Cette procédure est à exécuter en préproduction avec
un jeu de données stable ; ce document ne rapporte aucun benchmark réalisé.

## Traces et consommation

Activer `ONIR_DATA_SOURCE_TRACE=1` sur les processus de test, puis désactiver
les traces détaillées à l'issue du diagnostic. Corréler par organisation,
chatbot, configuration et conversation ; `messageId` est disponible sur
l'enrichissement. Ne pas exporter de texte utilisateur, données métier,
URLs signées, secrets ou traces brutes en dehors de l'environnement autorisé.

| Étape | Indicateur |
|---|---|
| `intent_plan` | Durée analyse d'intention et nombre de modèles reportés |
| `deferred_plan_fallback` | Repli synchrone, contexte principal indisponible |
| `models`, `repository`, `retrieval` | Durées des sous-étapes, résultats, stratégie |
| `context` | Temps total de récupération/projection, nombre de candidats |
| `final_selection` | Durée de chaque tentative, résultat et références présentées |
| `final_selection_used` | Nombre de sources déclarées utilisées |
| `deferred_claim` | Réservation, conflit, expiration ou configuration changée |
| `source_enrichment` | Durée du traitement de publication, résultat ou conflit |
| `deferred_retrieval` | Échec de recherche facultative |

Les temps de sous-étapes se recouvrent avec `context` : ne pas les sommer pour
obtenir la latence. Un appel sans IA est possible pour `search` ou `hybrid`
lexical. Un statut d'échec de tentative peut être suivi d'un succès. Les logs
ne sont pas un système de facturation ni une source exhaustive de statistiques.

Opérations IA : `intent` (planification), `chat_reply` (réponse et sélection
finale intégrée), `data_source_immediate_selection` (index immédiat à partir du
lot 06-bis), `data_source_deferred_selection` (index différé à partir du lot 06),
`source_enrichment_selection` (sélection complémentaire). Les anciennes
opérations `knowledge_selection`, `media_selection` et `data_source_selection`
restent valides. Ne pas renommer l'historique : la phase des lignes portant
`data_source_selection` est indéterminée. Le catalogue `domain/ai-operations.ts`
conserve également toute opération inconnue.

Le dashboard `/dashboard` affiche les tokens par phase et par opération sur
l'historique réconcilié (ADR 0084). Le CSV agrégé est téléchargeable depuis la
carte IA ou `GET /api/organization/ai-usage` avec session et permission
`dashboard:view`. Les compteurs du CSV (`usage_records`, `prompt_tokens`,
`completion_tokens`, `total_tokens`) utilisent cette même population. Le total
du dashboard est la somme des opérations, y compris non déterminées. La période
de quota et l'historique complet sont deux périmètres distincts. Les recherches
immédiates postérieures à 06-bis utilisent la nouvelle clé ; les rapports
externes doivent accepter les trois clés de recherche unifiée. Aucun ancien
identifiant n'est modifié en base.

Exemple de requête **en lecture seule**, avec paramètres liés par le client SQL,
compte autorisé et tenant explicite (`$1` organisation, `$2` chatbot,
`$3` et `$4` bornes UTC) :

```sql
SELECT operation,
       count(*) AS usage_records,
       sum(prompt_tokens) AS prompt_tokens,
       sum(completion_tokens) AS completion_tokens,
       sum(total_tokens) AS total_tokens
FROM chat_link_ai_usage
WHERE organization_id = $1 AND link_id = $2
  AND created_at >= $3 AND created_at < $4
GROUP BY operation
ORDER BY operation;
```

`usage_records` compte les usages journalisés, pas nécessairement tous les
appels tentés. Ne pas ajouter ces sommes au total `ai_usage_events` : les deux
journaux peuvent représenter les mêmes appels. Pour les coûts monétaires,
utiliser les tarifs effectifs des modèles, pas un prix uniforme par token.

## Protocole de mesure comparative

1. Fixer la branche, version du SDK, fournisseur/modèle, données, configuration,
   prompt de test, stratégie index/search/hybrid et conditions de charge.
2. Comparer trois configurations par le même Host : immédiate, 05.A seule,
   05.B activée. Prévoir demandes simples, explicites, ambiguës, recherche vide,
   plusieurs modèles, réponse dégradée. Ne pas changer les politiques de champs.
3. Effectuer 5 essais de chauffe, puis au moins 30 essais par scénario et mode
   sur des conversations indépendantes ; équilibrer l'ordre des modes et noter
   les caches, erreurs/rate limits et les éventuelles réparations JSON.
4. Mesurer côté navigateur `envoi → texte rendu` et `envoi → état terminal`
   (si applicable), par identifiant du même message. Relever les headers
   `Server-Timing` de POST `/api/chat` et `/api/chat/sources` dans le réseau.
   Le premier est le temps serveur jusqu'à réponse, pas la latence d'affichage.
   Le second mesure une requête d'enrichissement, pas toute l'attente client.
5. Reporter médiane, p95, taux d'échec, taux de report, taux de repli, taux de
   `empty`, tokens par opération et nombre d'usages. Pour 05.A/B, distinguer
   le temps d'apparition du texte du temps jusqu'aux compléments. Comparer la
   pertinence et l'absence de contradiction avant de conclure à un gain.

## Contrôles manuels Host et SDK avant le lot 07

- Réponse HTTP avant/après SSE terminal, reconnexion, polling, historique et
  changement de conversation alors qu'un enrichissement est en cours.
- Même identifiant, aucun doublon, pas de régression vers pending, pas de
  changement du texte, aucune donnée provenant de la conversation quittée.
- Ressource imbriquée, lien externe, ressource interne révoquée ; vérifier
  que le template gère l'URL indisponible sans re-récupérer de données.
- Réserver le même plan depuis deux onglets et deux instances serveur ; vérifier
  une seule exécution logique IA et le résultat persisté ; tester expiration.
- Tester au moins deux fournisseurs OpenAI-compatibles et des réponses JSON
  invalides/tronquées. Une classification sémantique n'est pas infaillible.
- `npm run check:full` à la racine ; dans `packages/template-sdk`, installer
  les dépendances selon le workflow du dépôt puis `npm run verify`.

Ne pas publier le SDK, migrer les templates ni déployer en production dans le
cadre de ce protocole sans validation explicite.
