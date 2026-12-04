# Correctif de challenge — analyse et décisions techniques

## Contexte et degré de certitude

Le snapshot contient les ADR 0140 à 0146. Le modèle de connaissance est désormais une fiche structurée. L'agent de développement rapporte que la fiche `0e92ffb0-652d-45b2-ba84-c86388ec1dbf` est globale, sélectionnée dans `dataSources.models.connaissances`, et que les appels observés ne comprennent pas `knowledge_selection`.

| Hypothèse | Constat sur le snapshot | Traitement |
|---|---|---|
| Colonnes SQL ambiguës | `fiches` et `fiche_collectes` ont des colonnes communes ; `SELECT ${COLUMNS}` sans qualification dans la jointure | Projection dédiée `RUNTIME_COLUMNS` |
| Dépendances absentes | Retours vides silencieux possibles ; `/api/chat` et les dépendances publiques v1 fournissent pourtant les deux repositories | Ports obligatoires dans le moteur, garde explicite à la frontière |
| Contournement du chemin unifié | `sendMessage` peut emprunter le chemin historique si la mission n'est pas présente ; celui-ci lisait les anciens drapeaux | Le chemin historique utilise le moteur unifié si `dataSources` est présent |
| Absence de `knowledge_selection` | Peut aussi correspondre au mode `search`, au succès du premier étage `hybrid`, à une erreur SQL ou à l'échec de journalisation IA | Traces métier indépendantes de la consommation de tokens |
| Source vide | Confondue avec une erreur SQL ou IA | État `degraded` et codes d'échec ; autres modèles conservés si disponibles |

Ces pistes sont compatibles et peuvent coexister. La cause racine réelle de la conversation de préproduction reste à confirmer par une exécution instrumentée.

## Changements par couche

### Infrastructure PostgreSQL

`src/infrastructure/db/fiche-repository.ts` : séparation des colonnes de fiche et des sous-requêtes de relations ; qualification de la projection de la jointure uniquement. Les noms des colonnes retournées restent inchangés, les requêtes CRUD et `RETURNING` conservent leur projection historique.

Pour les portées `restricted`, la relation `fiche_chat_links` est désormais l'autorité dans cette requête, comme dans l'adaptateur runtime historique. Le tableau `fiches.chat_link_ids` backfillé par 0115 pouvait contenir des droits révoqués : le CRUD générique met à jour la relation, pas ce tableau. Ne jamais faire confiance à l'union des deux. Le correctif ne modifie aucune donnée ni migration ; sur une instance présentant des incohérences historiques, comparer les deux représentations et réparer les relations uniquement après un audit des droits. Une restriction peut devenir plus stricte si une ancienne donnée ne possède qu'un tableau et aucune relation : cette décision de sécurité est volontaire.

Filtres maintenus : organisation, modèle, archivage, portée effective, sélection d'IDs de fiche ou IDs legacy. `global` est une portée organisationnelle, non une autorisation générale de publication. L'activation du modèle reste requise ; `none` est exclu et `selected: []` ne signifie jamais « toutes ».

### Application : chemin unique pour les nouvelles configurations

`dataSources` présent = configuration canonique. Les anciens champs restent lisibles pour les configurations qui n'en possèdent pas ; ils ne réactivent pas une source désactivée dans `dataSources`. La validation `inform` / `hybrid` prend désormais en compte les modèles actifs. `collect` garde son contrat sans source d'information. Une intention hybride `collect` ou `clarify` ne force pas une récupération ; son routage est tracé. Le correctif n'invente pas une intention à partir d'une question.

`resolveUnifiedDataSources` adapte les anciens ports optionnels. `executeUnifiedDataSources` reçoit les ports nécessaires, dont `listForModelRuntime` non optionnel. Une dépendance manquante, un modèle activé mais introuvable ou une requête SQL en échec n'est plus interprété comme une recherche métier sans résultat. Le résultat peut être partiellement disponible et `degraded: true`.

`mission-reply.ts` conserve `Promise.allSettled` pour préserver les résultats indépendants, journalise les rejets et ajoute une consigne générique au prompt en cas de dégradation. Une panne ne doit pas faire affirmer au visiteur que la donnée n'existe pas. Cela reste une consigne IA, pas une garantie déterministe du texte généré. Aucun SQL, contenu des fiches ni prompt n'est journalisé par cette nouvelle instrumentation.

`send-message.ts` utilise le moteur unifié dans le chemin de réponse historique, même quand `link.sources.connaissances` est faux, et ne lance pas l'ancien outil de recherche sur une configuration unifiée. Les outils historiques restent inchangés pour les configurations anciennes.

Pour les médias unifiés, la récupération est effectuée avec la réponse, comme dans le chemin unifié initial. Le calcul historique séparé est neutralisé pour les nouvelles configurations (hors résultats déjà mémorisés) afin d'éviter une double sélection et la réactivation des sources legacy. **Décision à challenger** : ce choix n'implémente pas la sémantique d'illustration asynchrone des nouveaux modèles. Si ce mode est indispensable, il nécessite une stratégie média déclarative dans le moteur unifié. Les anciens chatbots sans `dataSources` conservent leur traitement asynchrone.

### Récupération

La recherche lexicale examine les valeurs d'index de tous les candidats autorisés avant d'appliquer les limites. Le catalogue IA est préclassé lexicalement avant la limite de 40, avec conservation de l'ordre initial pour les égalités. Ce choix améliore les questions contenant un terme pertinent, sans augmenter le nombre d'entrées transmises à l'IA. Il ne garantit pas la couverture sémantique d'un catalogue arbitrairement grand (synonymes, requêtes sans termes communs, multilingue). L'ensemble des candidats demeure chargé en mémoire ; pagination/index SQL ou RAG restent des améliorations distinctes.

Les fonctions `retrieveFicheIds` et `selectFicheIdsByIndex` acceptent un callback optionnel `onFailure` ; les anciens appelants peuvent conserver leur contrat de résultat. Le moteur unifié l'exploite pour distinguer un échec d'une sélection vide et tracer les erreurs. Un fallback hybride qui récupère effectivement des IDs peut rétablir un résultat exploitable ; une panne du premier étage demeure tracée. Pour les connaissances, les champs supplémentaires déclarés dans le modèle peuvent être projetés dans le contexte, sans dépendre uniquement de `contenu`.

### Observabilité

Activer `ONIR_DATA_SOURCE_TRACE=1` sur le processus serveur de la branche de test (ou passer explicitement la variable au conteneur puis redémarrer). Les échecs sont journalisés même sans ce flag ; les traces détaillées sont opt-in.

Préfixe : `[dataSources]`. Champs : `organizationId`, `linkId`, `configId`, `conversationId` si connu, `modelKey`, `stage`, `status`, `code`, `count`, `strategy`. Aucun contenu métier ni secret. Les logs restent internes et doivent être protégés comme toute télémétrie serveur.

| Étape | Exemple |
|---|---|
| `reply_route` | `inform`, `hybrid`, `legacy_reply_unified_data` |
| `mission_route` | `collect`, `clarify`, `inform` et nombre de plans |
| `dependencies` | `ok`, `missing_fiches`, `missing_models`, `missing_runtime_method` |
| `routing` / `models` | Nombre de modèles activés/résolus, `model_not_found` |
| `selection` | `no_selected_ids` |
| `repository` | Nombre de candidats autorisés ou code SQLSTATE (ex. 42702) |
| `retrieval` | Stratégie, résultats, `ai_failed`, `invalid_response`, `search_failed` |
| `context` | Nombre de projections/médias et statut global |

Ne pas interpréter l'absence de `knowledge_selection` comme une preuve de panne : le mode lexical ne nécessite pas d'appel IA.

## Hors périmètre

Le correctif est volontairement incrémental. Il ne supprime pas les anciennes APIs/DTO ni les catégories `connaissances`, `medias`, `fiches` du planificateur. Il ne refond pas l'UI `/donnee`, la configuration d'illustration ni les budgets de contexte. La politique de publication de champs sensibles et les projections génériques nécessitent un contrat déclaratif séparé avant un élargissement du catalogue. Les changements proposés ne modifient pas les ADR historiques ni leur statut. Voir [protocole de challenge](TESTS.md).
