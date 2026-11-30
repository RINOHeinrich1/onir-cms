# 0129. Orchestration adaptative des objectifs

- **Statut** : Proposé
- **Date** : 2026-11-30
- **Référence** : ADR-0122, ADR-0126, ADR-0127.
- **Complète** : ADR-0122.
- **Remplace** : aucune.

## Contexte

`runMission` consomme une décomposition statique. Aucun mécanisme ne révise les objectifs après :

- `TOO_MANY_STEPS` ;
- une capacité découverte ;
- une cible introuvable ;
- un objectif redondant ou trop large.

## Décision

### 1. Patch de décomposition

L’orchestrateur peut demander une révision LLM :

```ts
type ObjectivePatch = {
  add?: MissionObjective[];
  update?: Array<{ key: string; patch: Partial<MissionObjective> }>;
  remove?: string[];
  supersede?: Array<{ key: string; by: string }>;
};
```

### 2. Validation structurelle

Le core valide :

- clés ;
- dépendances ;
- cycles ;
- budgets ;
- statuts ;
- supersedes.

Aucune validation sémantique du découpage.

### 3. Déclencheurs

Révision autorisée si :

- objectif trop large ;
- objectif bloqué par capacité ;
- nouvelle cible découverte ;
- objectif redondant ;
- régression détectée.

### 4. Bornes

- nombre de révisions limité ;
- budget partagé ;
- pas de révision sur `inconsistent` ;
- pas de révision pour masquer une erreur déterministe.

### 5. Pas d’exécution automatique de correction

La révision d’objectifs est une décision d’orchestration.
La validation globale peut proposer des corrections, mais ne les exécute pas.

## Conséquences

- Les missions complexes peuvent s’adapter.
- Les objectifs ne sont plus figés.
- Les risques de boucle sont bornés par budget et mémoire.

## Tests attendus

- objectif trop large → patch de décomposition ;
- nouvelle cible → objectif ajouté ;
- cycle de patch refusé ;
- budget de révision respecté ;
- aucune révision après incohérence.

## Amendements — intention, acquis et convergence

### Intention immuable

L’objectif global et les contraintes initiales ne sont jamais remplacés par une replanification.

Chaque patch d’objectif doit référencer :

```text
missionGoal
constraints
```

Une replanification ne peut pas créer une nouvelle intention indépendante.

### Conservation des acquis

Un objectif satisfait ne disparaît pas silencieusement lors d’un patch.

Il peut être :

- conservé ;
- rouvert ;
- marqué `superseded` avec référence explicite au remplaçant.

Ses preuves restent consultables.

### Convergence globale

La stagnation ne se mesure pas seulement par les erreurs répétées.

L’orchestrateur doit suivre :

- objectifs satisfaits ;
- preuves nouvelles ;
- régressions ;
- delta d’état ;
- tentatives consommées ;
- révisions sans progrès.

Une séquence d’objectifs différents sans preuve nouvelle est une stagnation.

### Budget de replanification

Le nombre de patches de mission est borné et consomme le budget global.

### Validation finale

La validation globale peut proposer des corrections mais ne les exécute pas.

Un objectif adapté ne peut pas être déclaré validé sans nouvelle preuve.

