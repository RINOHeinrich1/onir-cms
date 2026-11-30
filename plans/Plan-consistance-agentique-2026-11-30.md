# Plan — Consistance du moteur agentique

- **Date** : 2026-11-30
- **Références** : ADR-0122, ADR-0124, ADR-0125, ADR-0126, ADR-0127, ADR-0128, ADR-0129.
- **Objectif** : rendre cohérentes les quatre représentations de l’état agentique.
- **Principe** : corriger d’abord les invariants, ensuite les capacités avancées.

## Les quatre états à garantir

```text
template réel
session agentique
progression des objectifs
preuves de satisfaction
```

## Phase P0 — Consistance

### Lot C1 — Persistance complète et versions d’état

Fichiers :
- `agent-session.ts`
- route session POC
- `AgentPocPanel.tsx`
- tests.

Contenu :
- persister `missionProgress`, `missionObjectives`, `missionPending` ;
- ajouter `stateVersion` ;
- sauvegarde conditionnelle ;
- refuser une sauvegarde obsolète ;
- compatibilité des anciennes sessions.

Tests :
- sauvegarde/rechargement complet ;
- version ancienne refusée ;
- champs mission absents non écrasés.

### Lot C2 — Exécution unique et lease de mission

Fichiers :
- `agent-session.ts`
- orchestrateur POC
- route session
- tests.

Contenu :
- `MissionLease` ;
- acquisition, renouvellement, expiration ;
- une seule exécution active ;
- rejet des résultats produits sous un lease expiré ;
- reprise après expiration.

Tests :
- deux onglets ne peuvent pas exécuter ;
- resultat tardif rejeté ;
- lease expiré récupérable.

### Lot C3 — Cycle de vie mission

Statut : fait.

Fichiers :
- `agent-session.ts`
- `AgentPocPanel.tsx`
- tests.

Contenu :
- transitions `active / waiting_user / paused / completed / cancelled` ;
- `completed` réellement posé ;
- annulation pendant exécution ;
- nouvelle mission depuis le dernier état accepté ;
- réinitialisation séparée vers `initialParams`.

Tests :
- mission completed non reprise ;
- cancelled non reprise ;
- nouvelle mission conserve l’état accepté ;
- transition interdite refusée.

### Lot C4 — Checkpoint transactionnel et preuves

Statut : partiel — preuves, checkpoint et invalidation faits ; séparation formelle exécution/validation/acceptation encore à compléter.

Fichiers :
- `mission-objective.ts`
- `run-mission.ts`
- `AgentPocPanel.tsx`
- tests.

Contenu :
- valider le checkpoint avant toute révision ;
- persister atomiquement révision + valeurs + état + preuve ;
- preuves liées à mission/objectif/attempt/revision/stateHash/critère ;
- kinds attendus respectés ;
- invalidation après révision ou modification ultérieure ;
- `executionStatus` distinct de `validationStatus`.

Tests :
- aucune révision si preuve invalide ;
- objectif `render` refusé avec preuve `state` seule ;
- restauration d’une révision rouvre les objectifs affectés ;
- mission exécutée mais non validée reste non validée.

### Lot C5 — Interactions et dépendances

Statut : fait.

Fichiers :
- `mission-objective.ts`
- `run-mission.ts`
- `AgentPocPanel.tsx`
- tests.

Contenu :
- `interactionKind` explicite ;
- clarification ≠ validation ;
- dépendances `hard` / `soft` ;
- `accepted_with_gaps` ne débloque pas une dépendance hard ;
- contrat complet de l’objectif transmis à `runAgentLoop` ;
- `accepted_with_gaps` uniquement sur candidat réel.

Tests :
- clarification sans bouton Garder ;
- validation avec Garder/Corriger/Annuler ;
- dépendance hard bloquée par accepted_with_gaps ;
- dépendance soft acceptée ;
- critères transmis au planner.

### Lot C6 — Clôture et validation globale

Fichiers :
- `validate-mission.ts`
- `run-mission.ts`
- `AgentPocPanel.tsx`
- tests.

Contenu :
- distinguer fin d’exécution et validation ;
- aucune mission affichée validée sans `validateMission` ;
- validation globale relit les objectifs et les régressions ;
- corrections uniquement proposées ;
- aucun déclenchement automatique.

Tests :
- execution completed + validation pending → non validée ;
- régression rouvre un objectif ;
- correction proposée non exécutée.

## Phase P1 — Robustesse et capacités

### Lot C7 — Exceptions, annulations et budget préventif

- exceptions structurées dans l’orchestrateur ;
- budget réservé avant appel ;
- annulation non retryée ;
- comptage décomposition/routage/planification/vérification/explication ;
- tokens inconnus à `null`.

### Lot C8 — Perception visuelle et provenance

- `TemplateRenderAdapter` ;
- suppression de `onirtech-template-puzzle` du core ;
- styles calculés, contraste, dimensions, visibilité ;
- mapping rendu → CSS → binding → paramètre ;
- preuves `render` contextualisées.

### Lot C9 — Orchestration adaptative et découverte

- `ObjectivePatch` ;
- préservation de l’intention et des preuves ;
- détection de stagnation globale ;
- contrat de découverte progressive ;
- budget de replanification ;
- objectifs `superseded` traçables.

## Ordre d’exécution

```text
C1 → C2 → C3 → C4 → C5 → C6
puis
C7 → C8 → C9
```

Justification :

- C1/C2 garantissent la continuité ;
- C3 garantit le cycle de vie ;
- C4/C5 garantissent la véracité des objectifs ;
- C6 garantit la clôture ;
- C7/C8/C9 ajoutent la robustesse et l’adaptation.

## Critère de sortie P0

Aucune mission ne peut être :

- terminée sans cycle de vie correct ;
- validée sans preuve conforme ;
- reprise sur un état obsolète ;
- débloquée par une acceptation avec écarts incompatible ;
- affichée comme validée alors que la validation globale a échoué.

## Tests de non-régression globaux

- mission simple avec 1 objectif ;
- mission complexe avec dépendances ;
- validation humaine ;
- clarification ;
- annulation ;
- rechargement ;
- double onglet ;
- révision restaurée ;
- preuve `render` manquante ;
- budget épuisé ;
- résultat tardif.
