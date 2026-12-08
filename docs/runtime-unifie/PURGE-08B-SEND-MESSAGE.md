# Purge 08.B — Orchestrateur sendMessage unifié

Base de référence : 0b1e0c7. Applicable après les scripts 08.A / 08.A bis (pas de dépendance de code entre les lots).

## Changement

- Le chemin direct de `sendMessage` ne charge plus de connaissances/médias historiques et n'exécute plus l'ancien tool loop. Il appelle uniquement `resolveUnifiedDataSources`, puis le mécanisme existant de formulation / sélection finale.
- Les configurations avec mission conservent `runMissionReply`. Avec une configuration unifiée, ce dernier utilise déjà la branche générique de `executeMissionSource`. Les ports historiques nécessaires à son contrat sont retirés au lot 08.C, pas ici.
- Le champ API `mediaPending` reste présent et vaut false pour les nouveaux envois. Les projections compatibles `connaissances` / `medias` et les blocs génériques sont conservés. L'enrichissement générique n'est pas modifié. Les anciens messages ne sont pas réécrits.
- Un tour IA textuel avec un snapshot non converti est refusé (503, `LEGACY_CONFIGURATION_NOT_MIGRATED`, trace `legacy_configuration_not_migrated`) avant quota, hot set, rattachement à la configuration et persistance du message. Une configuration unifiée sans modèles activés ou avec sélection vide reste valide. Les messages humains et les fichiers seuls ne sont pas concernés par ce garde-fou.
- Le contrôle du quota de messages intervient après résolution de la configuration, mais avant enregistrement du message. Aucune règle de quota n'est modifiée.
- Aucun changement des stratégies Index / Search V1 / Hybride / Search V2, de `fieldUsage`, des caches, des webhooks, des contrats SDK ou des mécanismes de collecte. Pas de migration SQL dans ce lot.

## Conditions de mise en service (obligatoires)

Ne pas déployer ce lot sur une base non convertie, y compris en préproduction. Le garde-fou est au niveau du tour, pas une vérification globale au démarrage. Un chatbot historique ne répondra plus aux tours IA textuels.

1. Valider la continuité fonctionnelle 08.A bis et les politiques de champs, exécuter la conversion contrôlée sur la base cible pendant la maintenance prévue par 08.A.
2. Auditer toutes les configurations, y compris celles des conversations existantes. Le script `scripts/audit-chatbot-source-configs.mjs` et le planificateur 08.A doivent confirmer zéro snapshot historique / bloqué. Sur la base migrée, un contrôle SQL complémentaire est :

   ```sql
   SELECT count(*) AS non_unified
   FROM chatbot_configs
   WHERE jsonb_typeof(information_sources->'dataSources'->'models')
         IS DISTINCT FROM 'object';
   ```

   Ce comptage structurel ne remplace pas la validation des schémas et des politiques.
3. Purger les caches des snapshots modifiés (L1/L2 de tous les nœuds) conformément à 08.A. Ne pas mélanger les versions pendant cette opération.
4. Vérifier tous les chemins d'écriture de configurations (création, édition, duplication, provisioning, API et scripts). Le parseur historique accepte encore des payloads sans `dataSources` ; ce lot ne durcit pas le contrat d'écriture. Ne pas remettre en service les écrivains historiques susceptibles de recréer ces snapshots ; ils devront être convertis ou refusés avant mise en production. Contrôler de nouveau l'inventaire après les tests de création/édition.
5. Qualifier les parcours publics et API avec Starter, les missions collect/inform/hybrid, la configuration unifiée sans mission, les modèles désactivés et les sélections vides, ainsi que les ressources photos/liens et l'enrichissement différé. Les anciens tests E2E ADR 0067 de pagination par outils ne sont plus des comportements cibles : les migrer vers des assertions génériques au lot 09, sans supprimer les contrôles d'isolation.

## Tests

- `tests/send-message-mission.test.ts` : configurations historiques avec/sans mission refusées sans quota ni écritures, configurations unifiées, absence de repli spécialisé, sélection vide, dégradation et sources finales.
- `tests/send-message-attachments.test.ts`, `tests/conversation-intervention.test.ts` : fixtures unifiées et conservation des envois sans IA sur les configurations historiques.
- `tests/search-v2-runtime.test.ts` : exécuter sans modification, notamment avec et sans mission et pilote désactivé.

Le lot 08.C traitera le routage et les dépendances internes des missions, 08.D les consommateurs de `mediaPending` et l'endpoint historique. Ne pas supprimer ces ports ou contrats prématurément.
