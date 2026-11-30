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

## Amendements — dépendances et exploitation du contrat

### Dépendances typées

Une dépendance doit être déclarée :

```text
hard : l’objectif dépendant exige satisfied
soft : accepted_with_gaps peut suffire
```

Par défaut : `hard`.

Conséquence :

```text
accepted_with_gaps ne débloque pas automatiquement une dépendance hard
```

### Effets distincts des interactions

```text
clarification
→ complète le contexte
→ ne change pas le statut de l’objectif

validation
→ porte sur un candidat réel
→ peut produire satisfied ou accepted_with_gaps

correction
→ rouvre une tentative
→ ne vaut pas acceptation

authorization
→ autorise une action
→ ne vaut pas validation du résultat
```

### Contrat réellement exploité

Transmettre les critères ne suffit pas.

La boucle interne doit :

- recevoir les contraintes ;
- recevoir les critères d’acceptation ;
- recevoir les preuves attendues ;
- recevoir le scope ;
- recevoir les dépendances.

La vérification doit produire une preuve par critère, pas seulement un succès global.



## Amendement — handoff structuré entre objectifs dépendants

Une dépendance ne doit pas seulement débloquer un statut. Elle doit transmettre
un résultat exploitable.

```ts
type ObjectiveHandoff = {
  objectiveKey: string;
  status: MissionObjectiveStatus;
  summary: string;
  evidence: unknown[];
  outputs: unknown[];
  errors: string[];
  revisionId?: string;
  stateHash?: string;
};
```

`runObjective` reçoit les handoffs des dépendances déjà exécutées.

Règles :

- une dépendance `hard` doit être `satisfied` ;
- une dépendance `soft` peut transmettre un `accepted_with_gaps` avec ses limites ;
- un objectif `failed` ou `blocked` ne fournit pas de handoff exploitable ;
- les logs bruts ne sont pas transmis, seulement une synthèse structurée.

### Objectifs d’audit

Un objectif d’audit :

- ne modifie pas le template ;
- ne crée pas de checkpoint de template ;
- produit une synthèse et des preuves ;
- peut être `satisfied` sans révision ;
- expose ses sorties aux objectifs dépendants.

Un objectif de mutation reste soumis au checkpoint transactionnel.

Les catégories `audit`, `mutation`, `verification` servent au comportement
transactionnel ; le handoff sert à la transmission des résultats.
