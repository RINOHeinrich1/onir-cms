# Plan — Absorption de la session agentique par la conversation

- **Date** : 2026-11-30
- **Références** : ADR-0130, ADR-0119, ADR-0121, ADR-0122, ADR-0123, ADR-0124, ADR-0125, ADR-0126, ADR-0127, ADR-0129.
- **Objectif** : supprimer la session agentique comme concept indépendant et faire porter la continuité par la conversation, l’intention par la mission et l’exécution par l’orchestration.
- **Principe** : migration progressive, sans perte de l’état opérationnel existant.

## Avancement

- M0 — fait : inventaire et tests de caractérisation.
- M1 — fait : conversation versionnée comme source de vérité.
- M2 — fait : missions stockées dans `conversation.missions`.
- M3 — fait : « Nouvelle mission » remplacé par « Nouvelle conversation » ; nouvelle mission automatique.
- M4 — fait : connaissances durables séparées des erreurs de mission et des données de tentative.
- M5 — fait : budget et lease rattachés à la mission active.
- M6 — fait : migration v1 → v2 à la lecture et compatibilité legacy.
- M7 — fait : suppression des miroirs plats à la racine de `agentPoc`.

## Non-objectifs

- Ne pas réécrire la boucle agentique.
- Ne pas modifier le Plan DSL ni le compilateur.
- Ne pas introduire immédiatement une nouvelle table.
- Ne pas supprimer les garanties de lease, budget, checkpoint ou rollback.
- Ne pas exposer la mission comme concept UX obligatoire.
- Ne pas modifier le template Puzzle dans cette migration.

## Modèle cible

```text
Conversation
├── messages
├── contexte durable
├── connaissances réutilisables
├── acceptedValues / acceptedHash
├── revisions
├── missions
└── activeMissionId

Mission
├── goal
├── constraints
├── status
├── budget
├── memory
├── objectives
├── objectiveStates
├── checkpoints
├── interactions
└── lease
```

Cardinalités :

```text
Conversation 1 ─── 0..* Mission
Mission      1 ─── 1..* Objectif
Objectif     1 ─── 0..* Tentative
```

## Invariants à conserver

- Une seule mission mutante active à la fois.
- Une mission terminée est immuable.
- Une nouvelle mission démarre depuis l’état accepté de la conversation.
- Un checkpoint ne promeut jamais un état non validé.
- Le lease appartient à la mission active.
- Le budget appartient à la mission.
- Les erreurs d’une tentative ne polluent pas les connaissances durables.
- Les interactions en attente survivent au rechargement.
- L’annulation d’une mission ne ferme pas la conversation.

## Phase M0 — Inventaire et verrouillage du comportement

Objectif : figer l’existant avant migration.

Fichiers :

- `src/application/use-cases/visual-templates/agent-poc/agent-session.ts`
- `src/application/use-cases/visual-templates/agent-poc/run-mission.ts`
- `src/application/use-cases/visual-templates/agent-poc/conversation-turn.ts`
- `src/components/agent-poc/AgentPocPanel.tsx`
- routes `agent-poc/*`
- tests existants.

Contenu :

- inventorier les champs de `AgentPocSessionState` ;
- inventorier les usages de `missionStatus`, `missionProgress`, `missionObjectives`, `missionPending`, `budget`, `lease` ;
- recenser les transitions de mission ;
- recenser les messages qui doivent créer une mission ou la poursuivre ;
- ajouter des tests de caractérisation avant tout déplacement de champ.

Tests :

- mission simple ;
- mission multi-objectifs ;
- mission suspendue puis reprise ;
- mission terminée puis nouvelle demande ;
- rechargement avec interaction en attente ;
- double onglet ;
- budget épuisé.

Critère de sortie :

```text
Le comportement actuel est couvert par des tests avant refactor.
```

## Phase M1 — Conversation comme conteneur durable

Objectif : faire de `template_edit_sessions` la conversation, sans casser l’existant.

Fichiers :

- `agent-session.ts`
- route session POC
- tests de persistance.

Contenu :

- introduire un type de state conversationnel versionné :
  - `conversationId` ou identifiant de session existant ;
  - `messages` ;
  - `acceptedValues` ;
  - `acceptedHash` ;
  - `revisions` ;
  - `knowledge` ;
  - `missions` ;
  - `activeMissionId` ;
- conserver temporairement les champs legacy à la racine pour compatibilité ;
- garantir que le state accepté reste au niveau conversation ;
- ne pas déplacer encore les champs opérationnels de mission.

Tests :

- un rechargement restaure l’état accepté ;
- les révisions restent attachées à la conversation ;
- une session legacy reste lisible ;
- une sauvegarde partielle n’efface pas l’état accepté.

Critère de sortie :

```text
La conversation peut porter l’état accepté et l’historique sans mission active.
```

## Phase M2 — Extraction de la mission

Objectif : sortir le budget, le lease, la mémoire, les objectifs et les interactions du niveau conversation.

Fichiers :

- `agent-session.ts`
- `run-mission.ts`
- `mission-objective.ts`
- routes session/lease
- tests.

Contenu :

- définir une `MissionState` explicite ;
- stocker les missions dans `conversation.missions` ;
- ajouter `activeMissionId` ;
- déplacer dans la mission :
  - `goal` ;
  - `constraints` ;
  - `status` ;
  - `budget` ;
  - `memory` ;
  - `objectives` ;
  - `objectiveStates` ;
  - `checkpoints` ;
  - `interactions` ;
  - `lease` ;
- conserver des accesseurs de compatibilité pendant la migration ;
- garantir qu’une mission terminée reste immuable.

Tests :

- deux missions successives ont des budgets distincts ;
- le lease d’une mission n’est pas visible comme lease de conversation ;
- une mission terminée ne peut pas être reprise ;
- une nouvelle mission démarre de `acceptedValues` ;
- une interaction en attente est restaurée dans la bonne mission.

Critère de sortie :

```text
Aucune donnée opérationnelle de mission n’est encore lue depuis la racine de session.
```

## Phase M3 — Routage conversationnel et UX

Objectif : supprimer « Nouvelle mission » comme concept utilisateur.

Fichiers :

- `conversation-turn.ts`
- `AgentPocPanel.tsx`
- route `turn`
- tests UI.

Contenu :

- conserver les modes `answer`, `analyze`, `execute` ;
- un message `execute` :
  - reprend la mission active si elle existe ;
  - sinon crée une mission dans la conversation courante ;
- une mission terminée ou annulée n’est jamais reprise ;
- une correction après clôture crée une nouvelle mission avec `previousMissionId` ;
- remplacer l’action « Nouvelle mission » par :
  - « Nouvelle conversation » pour changer d’espace ;
  - création automatique de mission à la prochaine demande d’exécution ;
- afficher la mission comme un traitement, pas comme une session.

Tests :

- message conversationnel sans mission ;
- modification simple créant une mission ;
- clarification poursuivant la mission ;
- correction après clôture créant une nouvelle mission ;
- nouvelle conversation sans réutilisation de la précédente ;
- aucun message utilisateur perdu.

Critère de sortie :

```text
L’utilisateur peut enchaîner plusieurs demandes dans une même conversation sans créer explicitement de mission.
```

## Phase M4 — Mémoire à trois portées

Objectif : empêcher la pollution durable par des erreurs temporaires.

Fichiers :

- `agent-memory.ts`
- `run-mission.ts`
- `agent-session.ts`
- tests mémoire.

Contenu :

- conversation :
  - connaissances structurelles du template ;
  - préférences utilisateur ;
  - décisions durables ;
- mission :
  - erreurs et stratégies du traitement ;
  - progression ;
  - contraintes propres à l’objectif ;
- tentative :
  - IDs temporaires ;
  - révisions ;
  - observations.

Règles :

- une erreur liée à un ID obsolète ne remonte pas en conversation ;
- une contrainte structurelle valide peut être promue en connaissance conversationnelle ;
- une connaissance doit porter une provenance et une date de validité ;
- une connaissance invalidée par une nouvelle révision est retirée ou marquée obsolète.

Tests :

- erreur de tentative non réutilisée dans la mission suivante ;
- connaissance structurelle réutilisée ;
- connaissance invalidée non réappliquée ;
- mémoire de mission non visible dans une autre conversation.

Critère de sortie :

```text
Les connaissances utiles survivent ; les erreurs locales ne contaminent pas la continuité.
```

## Phase M5 — Budget, lease et reprise

Objectif : garantir l’unicité d’exécution et l’indépendance des budgets.

Fichiers :

- `agent-session.ts`
- `run-mission.ts`
- route lease
- `AgentPocPanel.tsx`
- tests.

Contenu :

- budget créé à la création de la mission ;
- budget consommé uniquement par la mission ;
- lease clé `missionId + leaseId` ;
- acquisition refusée si une autre mission mutante est active ;
- reprise d’une mission suspendue avec son budget restant ;
- expiration du lease sans clôture de la conversation ;
- nouvelle mission avec budget neuf.

Tests :

- budget épuisé dans mission A puis mission B possible ;
- lease de mission A non réutilisable par mission B ;
- expiration puis reprise ;
- double onglet ;
- résultat tardif rejeté ;
- annulation suivie d’une nouvelle mission.

Critère de sortie :

```text
Le cycle de vie de la conversation ne dépend plus du budget ni du lease d’une mission.
```

## Phase M6 — Persistance, migration et compatibilité

Objectif : migrer sans perte.

Fichiers :

- `agent-session.ts`
- route session
- scripts de migration éventuels
- tests de compatibilité.

Contenu :

- state versionné `v2` ;
- migration paresseuse à la lecture d’une session legacy ;
- une session legacy à mission unique devient :
  - une conversation ;
  - une mission active ou historique ;
  - un état accepté conservé ;
- sauvegarde optimiste conservée ;
- refus des écritures obsolètes ;
- aucune suppression automatique des révisions legacy.

Tests :

- session active legacy ;
- session `waiting_user` legacy ;
- session terminée legacy ;
- session annulée legacy ;
- rechargement après migration ;
- double écriture concurrente ;
- interaction en attente conservée.

Critère de sortie :

```text
Aucun utilisateur existant ne perd sa mission, sa révision ou son interaction en attente.
```

## Phase M7 — Nettoyage et durcissement

Objectif : supprimer les restes du modèle à trois concepts.

Fichiers :

- `agent-loop.ts`
- `agent-session.ts`
- `AgentPocPanel.tsx`
- tests.

Contenu :

- supprimer les champs legacy devenus inutiles ;
- supprimer le bouton et les branches « Nouvelle mission » ;
- supprimer les transitions de session agentique ;
- conserver `runAgentLoop` comme brique interne ;
- vérifier qu’aucun chemin conversationnel ne recrée une session agentique ;
- documenter les APIs publiques du POC ;
- vérifier qu’aucun test ne dépend d’un statut de session agentique.

Tests :

- aucune référence à `missionStatus` au niveau session ;
- aucune création de session agentique par message ;
- tous les tests de non-régression passent ;
- build et smoke test préprod.

Critère de sortie :

```text
Le code ne présente plus la session agentique comme entité indépendante.
```

## Ordre d’exécution

```text
M0 → M1 → M2 → M3 → M4 → M5 → M6 → M7
```

Justification :

- M0 fige le comportement ;
- M1 crée le conteneur conversation ;
- M2 déplace les responsabilités opérationnelles ;
- M3 aligne l’UX ;
- M4 sépare les mémoires ;
- M5 sécurise budget et lease ;
- M6 garantit la migration ;
- M7 supprime les restes.

## Stratégie de migration

### Compatibilité de lecture

Le serveur doit accepter :

```text
state.agentPoc legacy
state.agentPoc v2
```

### Compatibilité d’écriture

Pendant la transition, écrire :

- le nouveau modèle ;
- les champs legacy strictement nécessaires.

Supprimer les miroirs legacy après validation de la migration.

### Rollback

Le rollback doit être possible tant que les données legacy sont conservées.

Conditions :

- aucun champ legacy n’est supprimé avant M6 ;
- les révisions et checkpoints restent lisibles dans l’ancien format ;
- le lease reste récupérable ;
- une mission en cours ne doit pas être perdue.

## Tests de non-régression

- mission simple ;
- mission multi-objectifs ;
- mission avec audit sans checkpoint ;
- clarification ;
- validation humaine ;
- correction ;
- annulation ;
- reprise ;
- rechargement ;
- double onglet ;
- budget épuisé ;
- lease expiré ;
- résultat tardif ;
- migration legacy ;
- plusieurs missions dans une conversation ;
- nouvelle conversation ;
- mémoire conversationnelle réutilisée ;
- erreur de mission non réutilisée.

## Critères d’acceptation

- Une conversation peut contenir plusieurs missions.
- Une seule mission mutante est active à la fois.
- Une nouvelle mission démarre de l’état accepté.
- Un budget épuisé ne bloque pas la mission suivante.
- Un lease est rattaché à la mission.
- Une mission terminée est immuable.
- Les interactions en attente survivent au rechargement.
- Les connaissances durables sont séparées des erreurs de mission.
- L’utilisateur n’a plus besoin de créer une mission explicitement.
- Les sessions legacy sont migrées sans perte.
- La suite de tests complète et le smoke test préprod passent.

## Risques

| Risque | Mitigation |
|---|---|
| State conversationnel trop volumineux | Archivage, chargement paresseux, extraction ultérieure. |
| Perte de l’état opérationnel | Migration M6 + tests legacy. |
| Double exécution | Lease par mission + tests double onglet. |
| Budget qui fuit entre missions | Budget créé et consommé par mission. |
| Mémoire contaminée | Trois portées + provenance + invalidation. |
| UX à nouveau confuse | Aucun concept « mission » obligatoire dans l’interface. |
| Régression de reprise | Tests de rechargement et de reprise obligatoires. |
