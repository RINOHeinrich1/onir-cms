# 0125. Cohérence transactionnelle des checkpoints, preuves et révisions

- **Statut** : Proposé
- **Date** : 2026-11-30
- **Référence** : ADR-0113, ADR-0116, ADR-0121, ADR-0122.
- **Complète** : ADR-0116 et ADR-0122.
- **Remplace** : aucune.

## Contexte

L’analyse confirme :

- la révision est créée avant la validation complète du checkpoint ;
- un checkpoint échoué peut laisser une révision et un état client modifiés ;
- `restoreRevision()` ne réévalue pas les objectifs satisfaits ;
- les preuves sont contrôlées structurellement mais pas selon les kinds attendus ;
- la validation globale reste dissociée de la clôture.

## Décision

### 1. Checkpoint transactionnel

Ordre obligatoire :

```text
1. valider l’objectif et le checkpoint
2. valider les preuves attendues
3. persister la révision
4. mettre à jour l’état accepté
5. marquer l’objectif satisfied
```

Aucune révision ne doit être visible avant les étapes 1 et 2.

### 2. Preuves conformes aux attentes

Chaque objectif déclare des `evidence.kind` attendus.

Un objectif exigeant :

```text
render
```

ne peut pas être satisfait avec une preuve uniquement :

```text
state
```

Un checkpoint doit contenir au moins une preuve pour chaque kind requis, ou déclarer explicitement une limitation `not_verified`.

### 3. Restauration de révision

`restoreRevision()` doit :

- restaurer les paramètres ;
- invalider ou rouvrir les objectifs dont la preuve n’est plus valide ;
- recalculer les dépendances ;
- ne jamais laisser un objectif `satisfied` sur un état qui ne contient plus sa modification.

### 4. Clôture de mission

Distinguer :

```text
executionStatus : completed
validationStatus : not_validated | validated | accepted_with_gaps | failed | inconsistent
```

`runMission` peut terminer l’exécution des objectifs, mais la mission ne doit être déclarée validée qu’après `validateMission`.

Aucun succès global sans validation globale.

### 5. Rollback partiel

Un rollback partiel n’est autorisé que si le snapshot contient réellement les valeurs de l’objectif.

Sinon, l’objectif est rouvert et doit être réexécuté.

## Conséquences

- Aucun objectif satisfait sur preuve insuffisante.
- Aucune révision fantôme après échec de validation.
- Une restauration ne laisse pas la progression mentir.
- La clôture d’exécution et la validation globale sont explicites.

## Tests attendus

- checkpoint refusé si la preuve `render` attendue manque ;
- révision non créée si le checkpoint échoue ;
- restauration d’une révision rouvre les objectifs impactés ;
- mission exécutée mais non validée n’est pas affichée comme validée.
