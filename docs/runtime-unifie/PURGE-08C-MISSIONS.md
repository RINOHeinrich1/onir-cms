# Purge 08.C — Missions sur les données unifiées

Base de référence : `16ad8a8179ed36cc13696cdacb11089ac22a33d8` (08.B bis).

## Contrat runtime

- `collect` : aucune récupération de données métier. La collecte de fiches reste inchangée.
- `inform` : une seule capacité `data`, sans analyseur supplémentaire sauf le mécanisme existant de récupération différée. Une configuration sans modèle actif est valide.
- `hybrid` : analyse d'intention existante, limitée à `data` pour les recherches. Les intentions collect/inform/clarify sont inchangées.
- Une configuration non migrée est refusée avec `LEGACY_CONFIGURATION_NOT_MIGRATED` ; le garde de 08.B avant quota et persistance reste intact. Le plan et l'exécuteur de mission refusent également une configuration non migrée.
- Aucun outil historique n'est invoqué par `sendMessage` ou les missions. Les ports connaissances, médias, outils de fiches et sessions de recherche historiques ne sont plus injectés dans les deux points d'entrée conversationnels.

`mission-sources.ts` appelle exclusivement `resolveUnifiedDataSources`. Les stratégies Index, Search V1, Hybride et Search V2, les permissions par champ, la sélection finale, le fallback de récupération différée et les marqueurs de publication restent inchangés.

## Compatibilité

`message.medias`, `connaissances` et `mediaPending` restent présents dans les contrats de transport. Les deux premiers proviennent de la projection de la sélection finale générique ; `mediaPending` vaut false pour les nouveaux envois. Le formatage média existant est déplacé vers `legacy-source-projection.ts` sans changer son comportement. Les anciens messages et le endpoint `/api/chat/media` ne sont pas migrés dans ce lot.

Les implémentations des repositories et outils historiques restent dans le dépôt jusqu'aux lots 08.D et 09, après vérification des consommateurs hors envoi de messages. Ne pas les supprimer sur la seule base de ce patch.

## Qualification

Aucune migration SQL. Ne déployer que sur une base convertie (zéro snapshot historique) avec les protections de 08.B bis. Vérifier l'audit avant/après.

Exécuter typecheck, Biome, tests et build. Tests ciblés : `runtime-plan`, `intent-analysis`, `send-message-mission`, `search-v2-runtime`, `source-enrichment`, `conversation-intervention`, `send-message-attachments`.

Sur rapid-preprod, tester Starter (page et widget), collect/inform/hybrid, clarification, reprise de conversation, sources immédiates et différées. Créer des fixtures photo et lien autorisées, vérifier `message.sources`, URLs et rendu DOM. Confirmer Search V2 par une trace de stratégie et une opération `search_v2_plan` sur un modèle effectivement configuré pour V2. Vérifier `source_enrichment` pending puis état terminal, avec deux nœuds. Les health checks ne remplacent pas ces validations.

Ne pas toucher à la production. Ne pas modifier les stratégies de recherche, le cache ou les migrations de conversion.
