# 0135. Rapport d’échec structuré et reformulation IA

- **Statut** : Proposé
- **Date** : 2026-12-02
- **Référence** : ADR-0122, ADR-0126, ADR-0131, ADR-0134.
- **Complète** : ADR-0126 et ADR-0134.

## Contexte

Les échecs de mission sont encore souvent retournés à l’utilisateur sous forme
de messages génériques :

```text
Mission arrêtée : Budget d’itérations épuisé.
Objectif en attente mais dépendance non satisfaite.
Checkpoint impossible.
Lease de mission perdu.
L’aperçu n’est pas prêt.
Aucune valeur du template n’a changé.
Décomposition impossible.
Validation impossible.
```

Ces messages ont plusieurs défauts :

- ils ne disent pas quelle erreur réelle a été rencontrée ;
- ils ne listent pas les tentatives ;
- ils ne distinguent pas erreur technique et erreur métier ;
- ils ne disent pas pourquoi l’objectif n’est pas atteint ;
- ils ne proposent pas de prochaines actions ;
- ils masquent parfois les détails de validation ou de rollback.

La session `a5a74b09-b603-4adc-a91c-0bcebc1cc7a9` en est un exemple :

```text
objectif : sidebar-left-of-page
statut   : failed
erreur   : Budget d’itérations épuisé.
attempts : 0
plans    : 0
lastAttempt : vide
```

Le budget indique pourtant plusieurs tentatives.  
La donnée brute nécessaire à une explication exploitable n’est pas conservée
ou pas exposée.

## Décision

Tout échec terminal doit produire un **rapport d’échec structuré**, conservant
les faits bruts, puis une **synthèse reformulée par l’IA**.

L’IA ne remplace pas les faits. Elle les résume, les explique et propose des
prochaines actions.

```text
faits bruts
→ classification de la cause
→ rapport structuré
→ synthèse IA
→ affichage utilisateur
```

## Périmètre immédiat

L’ADR couvre les erreurs génériques hors budget :

- dépendance non satisfaite ;
- checkpoint impossible ou sans succès ;
- lease perdu ou occupé ;
- aperçu non prêt ;
- no-op ou diff vide ;
- cible non modifiée ;
- preuves DOM ambiguës ;
- preuve attendue absente ;
- rollback ou observation impossible ;
- décomposition impossible ;
- validation impossible ;
- mission suspendue ;
- succès technique ambigu ;
- routage ou mode invalide ;
- actions externes.

Le budget d’itérations est intégré comme cause `budget` dans le rapport.
La refonte fine de la collecte des tentatives et du budget reste toutefois
traitée séparément.

## Modèle de rapport

```ts
type MissionFailureCause =
  | "dependency"
  | "checkpoint"
  | "lease"
  | "preview"
  | "no_op"
  | "wrong_target"
  | "dom_ambiguous"
  | "evidence_missing"
  | "rollback"
  | "decomposition"
  | "validation"
  | "routing"
  | "external"
  | "unknown";

type MissionFailureAttempt = {
  number: number;
  phase: string;
  status: string;
  plan?: unknown;
  operations?: unknown[];
  error?: string;
  reason?: string;
  evidence?: string[];
  startedAt?: string;
  endedAt?: string;
};

type MissionFailureReport = {
  id: string;
  missionId: string;
  objectiveKey?: string;
  cause: MissionFailureCause;
  summary: string;
  rawErrors: string[];
  attempts: MissionFailureAttempt[];
  dependency?: {
    key: string;
    status: string;
    whyUnsatisfied: string;
  };
  renderEvidence?: unknown;
  whyNotReached: string;
  nextSteps: string[];
  retryable: boolean;
  evidence: string[];
  createdAt: string;
};
```

## Collecte des faits

Le rapport doit être alimenté par les données existantes :

```text
mission
objectif
missionProgress
attempts
plans
exécution
observation
diff
preuves DOM
checkpoints
dépendances
handoffs
lease
erreurs brutes
trace d’exécution
```

### Règle de conservation

Aucun message d’erreur brut ne doit être écrasé par un message générique.

```text
erreur brute
→ conservée dans rawErrors / attempts
→ éventuellement résumée par l’IA
```

## Classification

La cause doit être catégorisée selon les faits observés :

```text
Dépendance bloquée
Checkpoint refusé
Lease perdu
Aperçu indisponible
Aucun changement
Cible non modifiée
Preuve DOM ambiguë
Preuve manquante
Rollback impossible
Décomposition invalide
Validation invalide
Routage invalide
Action externe
```

Le classifieur ne doit pas inventer une cause si les faits manquent.  
Dans ce cas :

```text
cause = unknown
summary = "Je n’ai pas assez d’informations pour identifier la cause exacte."
```

## Synthèse IA

Le prompt de synthèse reçoit :

- objectif ;
- état de la mission ;
- rapport structuré ;
- erreurs brutes ;
- tentatives ;
- dépendances ;
- preuves ;
- prochaines actions possibles.

Il doit produire :

```text
résumé utilisateur
cause lisible
ce qui a été tenté
pourquoi l’objectif n’est pas atteint
prochaines actions concrètes
```

Règles :

- ne pas inventer d’erreur ;
- citer les faits ;
- ne pas masquer une erreur technique ;
- ne pas proposer une action absente des capacités ;
- distinguer :
  - erreur technique ;
  - erreur de compréhension ;
  - erreur de configuration ;
  - validation utilisateur nécessaire.

## Prochaines actions

Le rapport doit proposer des actions concrètes :

```text
Réessayer l’objectif
Relancer avec une précision
Choisir un autre élément
Recharger l’aperçu
Ouvrir une nouvelle conversation
Appliquer uniquement les objectifs satisfaits
Vérifier manuellement le rendu
```

Une action ne doit être proposée que si elle est réalisable.

## Affichage UI

Dans le chat :

```text
Je n’ai pas réussi à déplacer le sidebar à gauche.

Ce qui a échoué :
- tentative 1 : ...
- tentative 2 : ...

Pourquoi :
- ...

Prochaines actions :
1. ...
2. ...
```

Dans l’arbre :

```text
Échec
├── Cause
├── Objectif
├── Tentatives
├── Erreurs brutes
├── Dépendances
├── Preuves
├── Rollback
└── Prochaines actions
```

Les détails techniques doivent être repliables.

## Erreurs concernées

| Erreur actuelle | Cause cible |
|---|---|
| Objectif en attente mais dépendance non satisfaite | `dependency` |
| Checkpoint impossible | `checkpoint` |
| Checkpoint sans succès | `checkpoint` |
| Lease de mission perdu | `lease` |
| Lease occupé | `lease` |
| L’aperçu n’est pas prêt | `preview` |
| Aucune valeur du template n’a changé | `no_op` |
| Le diff des valeurs est vide | `no_op` |
| La cible de l’objectif n’a pas été modifiée | `wrong_target` |
| Preuves DOM ambiguës | `dom_ambiguous` |
| Preuve reference/user attendue | `evidence_missing` |
| Rollback impossible | `rollback` |
| Observation du candidat impossible | `rollback` |
| Décomposition impossible | `decomposition` |
| Validation impossible | `validation` |
| Routage conversationnel impossible | `routing` |
| Mode de conversation invalide | `routing` |
| Application impossible | `external` |
| Suppression impossible | `external` |

## Règles de remplacement

Les messages génériques ne doivent plus être produits directement :

```text
Mission arrêtée : ...
Checkpoint impossible.
Décomposition impossible.
Validation impossible.
```

Ils sont remplacés par :

```text
MissionFailureReport
→ synthèse IA
→ message utilisateur + détails repliables
```

Si la synthèse IA est indisponible, le rapport structuré brut doit être affiché
avec une formulation minimale, sans perdre les causes.

## Tests

- dépendance bloquée avec dépendance nommée ;
- checkpoint refusé avec preuve manquante ;
- lease perdu avec phase et expiration ;
- aperçu indisponible avec cause technique ;
- no-op avec cible et valeurs ;
- cible non modifiée avec scope ;
- preuves DOM ambiguës avec candidats ;
- rollback impossible avec erreur initiale ;
- décomposition invalide avec champs manquants ;
- validation impossible avec critère ;
- synthèse IA indisponible → rapport brut conservé ;
- aucun message générique terminal sans rapport.

## Conséquences

### Positives

- L’utilisateur comprend ce qui a échoué.
- Les développeurs conservent les erreurs brutes.
- Les prochaines actions sont explicites.
- Les faux messages “techniquement satisfait” sont mieux contextualisés.
- Les erreurs ne sont plus perdues dans une chaîne générique.

### Points de vigilance

- Il faut conserver les tentatives avant de pouvoir les résumer.
- Le rapport ne doit pas devenir un dump technique illisible.
- La synthèse IA ne doit pas inventer de cause.
- Les actions proposées doivent respecter les capacités du template.
- Le budget reste un traitement séparé.
