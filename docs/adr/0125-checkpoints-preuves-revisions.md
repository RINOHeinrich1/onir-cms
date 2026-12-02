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

## Amendements — atomicité, provenance et invalidation

### Invariant transactionnel

L’ordre ne suffit pas. Le checkpoint est une opération atomique unique qui persiste ensemble :

```text
révision
valeurs acceptées
stateHash
progression de l’objectif
preuves
```

Si une partie échoue, aucune des autres n’est conservée.

### Provenance des preuves

Chaque preuve doit préciser :

- missionId ;
- objectiveId ;
- attemptId ;
- revisionId ;
- stateHash ;
- source de collecte ;
- critère d’acceptation couvert.

Une preuve sans critère associé est structurellement valide mais ne peut pas satisfaire l’objectif.

### Preuves attendues

Un objectif ne peut pas être `satisfied` si les kinds de preuve requis ne sont pas présents.

Les kinds manquants produisent au minimum :

```text
not_verified
```

et non `accepted_with_gaps` automatique.

### Invalidation continue

Une preuve peut devenir obsolète :

- après restauration d’une révision ;
- après une modification globale ultérieure ;
- après une modification d’une dépendance ;
- après un changement de thème ou de style partagé.

L’orchestrateur doit pouvoir rouvrir un objectif précédemment satisfait.

### Séparation exécution / validation / acceptation

```text
executionStatus = completed
validationStatus = not_validated | validated | failed | inconsistent
acceptanceStatus = pending | accepted | accepted_with_gaps
```

Une mission ne peut pas être affichée comme validée sur le seul `executionStatus`.



## Amendement — vérification sémantique limitée aux no-op

La vérification sémantique globale reste désactivée temporairement. Elle est
réactivée uniquement lorsqu’un objectif de mutation ne produit aucun changement
d’état.

Raison :

- une mutation avec un hash différent est considérée comme une modification
  réelle ;
- un hash identique ne permet pas, à lui seul, de distinguer un no-op raté d’un
  objectif déjà satisfait ;
- le vérificateur sémantique global manque encore du contexte de style effectif,
  de mapping propriété → paramètre et de rendu calculé.

Décision temporaire :

```text
mutation avec hash différent
→ checkpoint
→ validation visuelle utilisateur

mutation sans changement
→ vérification sémantique ciblée
→ si déjà satisfait : succès
→ sinon : no-op rejeté

objectif audit
→ pas de garde no-op
```

Le checkpoint ne bloque que sur les preuves qu’il peut produire lui-même :
`state`. Les preuves `render`, `reference`, `user` et `manual` sont différées
vers la validation utilisateur dans l’aperçu.

Le no-op ne doit jamais produire automatiquement un checkpoint de succès.
La vérification sémantique globale sera réévaluée après l’analyse du contexte
nécessaire : objet ciblé, style effectif, propriété responsable, valeur actuelle,
valeur attendue et rendu observable.
