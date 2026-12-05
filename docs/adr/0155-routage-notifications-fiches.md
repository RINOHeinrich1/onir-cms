# 0155. Routage des notifications vers l’interface générique des fiches

- **Statut** : Proposé
- **Date** : 2026-12-04
- **Référence** : ADR-0140, ADR-0146, ADR-0154

## Contexte

Les notifications d’activité « Nouveau lead » pointent encore vers l’ancienne
route `/leads/{id}`. Or la même donnée est désormais disponible dans l’interface
générique de fiche :

```text
/donnees/{modelKey}/{ficheId}
```

L’ancienne page hérite d’un rendu historique parfois incohérent avec les fiches
unifiées. La centralisation dans `/donnees` impose que les notifications
conduisent à la fiche générique, quel que soit son modèle.

## Décision

1. `ActivityLeadSource` expose le `modelKey` de la fiche lorsqu’il est résolu.
2. Le repository d’activité résout le modèle via `fiche_collectes.key`, avec
   fallback sur `fiches.definition->>'key'` pour les fiches legacy.
3. Les nouvelles notifications utilisent :
   ```text
   /donnees/{modelKey}/{ficheId}
   ```
4. Si aucun modèle n’est résolu, la notification conserve le fallback
   `/leads/{ficheId}`.
5. `/leads/[id]` est conservé comme route de compatibilité et redirige vers
   l’interface générique lorsqu’un modèle est résolu.
6. Les notifications déjà créées et les emails existants continuent de
   fonctionner via cette redirection.
7. Aucun changement de permission, de payload public ou de rendu de fiche.

## Conséquences

- Ajout de `modelKey` dans les enregistrements d’activité.
- Mise à jour de la construction des notifications.
- Conversion de `/leads/[id]` en redirecteur.
- Tests de notification, de fallback et de redirection.
- Aucune migration SQL.

## Hors périmètre

- Suppression de `/leads`.
- Remplacement de tous les liens historiques de l’administration.
- Modification de la logique de notification ou du filigrane de lecture.
