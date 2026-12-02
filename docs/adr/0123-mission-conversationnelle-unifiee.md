# 0123. Mission conversationnelle unifiée et validation inline

- **Statut** : Proposé
- **Date** : 2026-11-30
- **Référence** : ADR-0114, ADR-0119, ADR-0120, ADR-0121, ADR-0122.
- **Complète** : ADR-0119 et ADR-0122.
- **Remplace** : aucune.

## Contexte

Deux problèmes UX et fonctionnels ont été constatés.

### Problème A — deux parcours séparés

Le chat et l’orchestration de mission utilisent encore deux points d’entrée :

```text
chat        → runAgent()   → boucle agentique simple
Objectifs   → Décomposer
            → Exécuter    → runMission()
```

Conséquences :

- une demande dans le chat ne déclenche pas la mission ;
- les objectifs sont dans un drawer ;
- l’utilisateur doit attendre la fin de la boucle simple ;
- il doit ensuite ouvrir le drawer, décomposer puis exécuter ;
- la continuité conversationnelle de la mission est rompue.

### Problème B — validation de mission inaccessible

Quand `runAgentLoop` retourne `awaiting_user_input`, l’interaction contient :

- la question ;
- les valeurs candidates ;
- les valeurs de base ;
- l’observation.

Mais `runMission` ne remonte que :

```text
status: waiting_user
reason
```

L’interaction est perdue. Aucun bouton de validation n’est affiché et l’objectif reste en `running`.

Si l’utilisateur écrit ensuite dans le chat, le composer appelle `runAgent()`, donc l’ancienne boucle simple, au lieu de reprendre la mission suspendue.

## Décision

### 1. Un seul canal conversationnel

Le chat devient le point d’entrée unique de l’édition :

```text
Chat
  ├── édition simple
  └── mission orchestrée
```

Aucun drawer Objectifs.

### 2. Objectifs intégrés dans le chat

Les objectifs sont affichés sous forme de carte de mission dans le fil :

```text
Mission en cours
  Objectif A — satisfied
  Objectif B — running
  Objectif C — blocked
```

La carte contient :

- Décomposer ;
- Exécuter ;
- Reprendre ;
- Valider ;
- les statuts ;
- les preuves et révisions.

### 3. Machine d’état du composer

Le composer choisit son action selon l’état de mission :

```text
aucune mission
  → édition simple ou déclenchement de mission

mission active
  → poursuite de la mission

mission waiting_user
  → réponse à l’interaction de mission

mission terminée
  → nouvelle demande
```

Une mission existante ne doit jamais retomber silencieusement sur `runAgent()`.

### 4. Interaction de mission explicite

`runMission` doit retourner, en cas d’attente :

```ts
type MissionPendingInteraction = {
  objectiveKey: string;
  interaction: AgentInteractionRequest;
  values: TemplateParamValues;
  baseValues: TemplateParamValues;
  observation: AgentObservation;
  baseObservation: AgentObservation;
  lastAttempt: AgentAttempt | null;
};
```

L’UI affiche directement :

```text
Garder
Corriger
Annuler
```

### 5. Sémantique des actions

- **Garder**
  - conserve le candidat ;
  - crée un checkpoint ;
  - marque l’objectif `satisfied` ou `accepted_with_gaps` selon la validation.
- **Corriger**
  - transmet le texte à l’objectif ;
  - reprend la mission sur une base cohérente ;
  - conserve la mémoire opérationnelle.
- **Annuler**
  - restaure `baseValues` ;
  - remet l’objectif en `pending` ;
  - ne détruit pas les objectifs déjà satisfaits.

Aucun `partial` d’objectif.

### 6. Persistance

L’interaction de mission est persistée dans `agentPoc` avec :

- `objectiveKey` ;
- `interaction` ;
- les valeurs candidates ;
- les valeurs de base ;
- la révision ;
- l’état de mission.

Une reprise après rechargement retrouve la validation en attente.

### 7. Validation finale

La validation globale reste une couche de lecture seule :

- bouton **Valider la mission** dans la carte ;
- rapport inline ;
- corrections proposées ;
- aucune correction déclenchée automatiquement.

## Non-objectifs

- Pas de nouveau drawer Objectifs.
- Pas de seconde interface mission.
- Pas de nouvelle table.
- Pas de couplage à Puzzle.
- Pas de validation sémantique déterministe des objectifs.
- Pas de rollback partiel non prouvé.
- Pas de publication automatique.

## Conséquences

- Un seul fil de discussion porte la mission.
- Les objectifs sont visibles sans modal.
- La validation en attente est toujours actionnable.
- Le composer ne mélange plus boucle simple et mission.
- La reprise conserve l’état, les preuves et la mémoire.

## Tests attendus

- une mission se décompose et s’exécute depuis le chat ;
- une attente de validation affiche Garder / Corriger / Annuler ;
- Garder crée un checkpoint ;
- Corriger reprend la mission ;
- Annuler restaure l’état de base ;
- un message dans le chat ne déclenche pas `runAgent` si une mission est en attente ;
- le rechargement restaure l’interaction ;
- un objectif bloqué ne repasse pas en succès.


## Décision complémentaire — routage conversationnel non heuristique

Le chat devient l’unique point d’entrée et utilise un classifieur IA structuré.
Aucun filtre lexical, aucune liste de mots-clés et aucune heuristique métier ne
décide du mode.

### Trois modes

```ts
type TurnMode = "answer" | "analyze" | "execute";
```

#### `answer`

Pour les messages sans analyse métier et sans action :

- salutation ;
- politesse ;
- remerciement ;
- réponse conversationnelle simple.

```text
ConversationResponder
  → réponse
  → aucune mission
  → aucune mutation
  → aucun budget mission
```

#### `analyze`

Pour les questions et diagnostics :

- “pourquoi tu n’arrives pas à déplacer le bouton ?” ;
- “qu’est-ce qui a échoué ?” ;
- “explique-moi ce résultat”.

```text
AnalysisResponder
  → lecture mission
  → lecture dernier Attempt
  → lecture observation / preuves / mémoire
  → réponse
  → aucune mutation
```

Ce mode peut proposer une correction, mais ne la déclenche jamais.

#### `execute`

Seul mode autorisé à lancer ou poursuivre une mission.

```text
MissionController
  ├── nouvelle mission
  ├── reprise de mission
  ├── contrôle de mission
  └── réponse à interaction
        ↓
     runMission
        ↓
   runAgentLoop par objectif
```

### Contrat du classifieur

```ts
type TurnDecision = {
  mode: "answer" | "analyze" | "execute";
  reason: string;
  clarification?: {
    question: string;
    options: Array<{ id: string; label: string }>;
    allowFreeText: boolean;
  };
  execute?: {
    kind:
      | "new_mission"
      | "resume_mission"
      | "mission_control"
      | "interaction_response";
    instruction?: string;
  };
};
```

Le classifieur est un appel IA séparé avec sortie JSON stricte.
Le core valide le schéma et la cohérence avec l’état, pas la pertinence
sémantique de la décision.

### Séparation architecturale des capacités

```text
answer  → ports de lecture seule
analyze → ports de lecture seule
execute → ports mission + mutation
```

Cette séparation est une garantie de code, pas seulement une consigne de prompt.

### Priorité de routage

```text
mission en attente
→ vérifier si le message est une réponse à l’interaction

message nécessitant une action
→ execute

message demandant une explication
→ analyze

sinon
→ answer
```

### Contexte conversationnel

Tous les tours sont conservés :

```ts
type ConversationTurn = {
  id: string;
  role: "user" | "assistant";
  mode?: TurnMode;
  content: string;
  missionId?: string;
  interactionId?: string;
  createdAt: string;
};
```

Les tours `answer` et `analyze` ne sont jamais transformés en objectifs.
Ils restent dans l’historique et peuvent aider le diagnostic.

### Invariant

```text
Le LLM classe le tour.
Le core valide le contrat.
answer et analyze ne peuvent pas muter.
execute est le seul mode à lancer une mission.
runAgent() disparaît comme entrée utilisateur.
runAgentLoop() reste une brique interne.
```

