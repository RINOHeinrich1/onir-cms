# Plan — Routage des notifications vers /donnees

- **ADR** : 0155
- **Objectif** : les notifications de fiches pointent vers l’interface générique.

## Étapes

1. Ajouter `modelKey?: string | null` à `ActivityLeadSource`.
2. Ajouter `model_key` au `listLatestLeads` SQL :
   - `COALESCE(fiche_collectes.key, fiches.definition->>'key')`.
3. Adapter `leadNotification` :
   - modèle résolu → `/donnees/{modelKey}/{id}` ;
   - fallback → `/leads/{id}`.
4. Remplacer `/leads/[id]` par un redirecteur :
   - résoudre la fiche et son modèle ;
   - rediriger vers `/donnees/{modelKey}/{id}` ;
   - fallback `/fiches/{id}` si le modèle est introuvable.
5. Mettre à jour les tests :
   - URL avec modèle ;
   - fallback sans modèle ;
   - query activity ;
   - redirection legacy.
6. Valider lint, typecheck, tests, intégration et build.

## Non-régression

- Les notifications de conversation restent inchangées.
- Les permissions `project:read` et le filigrane de lecture restent inchangés.
- Aucune migration SQL.
