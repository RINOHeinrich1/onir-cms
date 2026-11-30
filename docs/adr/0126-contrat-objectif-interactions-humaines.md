# 0126. Contrat d’objectif et sémantique des interactions humaines

- **Statut** : Proposé
- **Date** : 2026-11-30
- **Référence** : ADR-0114, ADR-0122, ADR-0123.
- **Complète** : ADR-0114 et ADR-0122.
- **Remplace** : aucune.

## Contexte

Deux confusions subsistent :

- `clarification` et `validation` sont fusionnées en `waiting_user` ;
- l’UI peut proposer « Garder » sur une clarification sans candidat ;
- `runAgentLoop` reçoit surtout `objective.goal`, sans les contraintes, critères et preuves attendues.

## Décision

### 1. Kind d’interaction explicite

```ts
type MissionInteractionKind =
  | "clarification"
  | "validation"
  | "correction"
  | "authorization"
  | "missing_information";
```

Chaque interaction expose son kind.

### 2. Actions par kind

```text
clarification → répondre / préciser
validation   → garder / corriger / annuler
correction   → envoyer la correction
authorization → autoriser / refuser
missing      → fournir l’information
```

« Garder » n’est jamais proposé pour une clarification.

### 3. `accepted_with_gaps`

Uniquement après validation humaine d’un **candidat réel**.

Une clarification ne peut jamais produire un `accepted_with_gaps`.

### 4. Contrat complet d’objectif

`runAgentLoop` doit recevoir :

```text
goal
constraints
acceptanceCriteria
evidence attendus
scope
dependencies
budget
```

Le prompt de planification doit contenir ces éléments, pas seulement `goal`.

### 5. Divergence de satisfaction

Si la boucle interne considère un objectif satisfait mais que les critères d’acceptation ne sont pas couverts, l’objectif reste :

```text
not_verified
```

ou revient à l’utilisateur.

## Conséquences

- Une clarification ne valide plus un objectif.
- Une validation humaine porte toujours sur un candidat réel.
- La boucle interne travaille avec le contrat complet.
- Les critères d’acceptation ne sont plus seulement décoratifs.

## Tests attendus

- clarification → aucun bouton Garder ;
- validation → Garder / Corriger / Annuler ;
- clarification répondue → candidat non accepté automatiquement ;
- objectif avec contraintes/critères transmis au planner ;
- objectif non couvert → `not_verified`.
