# 0132. Cycle de vie demande ↔ mission

- **Statut** : Proposé
- **Date** : 2026-12-01
- **Référence** : ADR-0122, ADR-0123, ADR-0124, ADR-0126, ADR-0130.

## Contexte

Une nouvelle demande utilisateur pouvait être rattachée à une ancienne mission
encore présente en mémoire, même lorsque cette mission était terminée, en pause
ou en attente d’une interaction.

Exemple observé :

```text
1. Mission A : rétablir le style d’un texte
2. Résultat : mission paused, objectifs encore présents
3. Nouvelle demande : rediriger le bouton Communauté vers Facebook
4. Le nouveau message est ajouté
5. La décomposition est sautée car des objectifs existent déjà
6. L’ancienne mission est exécutée
7. Le résultat affiché est « Le diff des valeurs est vide »
```

La nouvelle demande n’a jamais été décomposée.

La cause n’est pas le nombre d’objectifs. C’est l’absence d’une décision explicite
sur l’action à effectuer pour un nouveau tour.

## Décision

La décision de tour doit être centralisée et dépendre du **cycle de vie de la
mission**, pas de la simple existence d’objectifs.

```ts
decideTurnAction({
  mode: "answer" | "analyze" | "execute",
  missionStatus: "active" | "waiting_user" | "paused" | "completed" | "cancelled",
  hasInteraction: boolean,
}): "answer" | "start_mission" | "continue_mission" | "answer_interaction"
```

Règles :

- `answer` / `analyze` ne touchent pas à la mission ;
- `active` → continuation de la mission ;
- `completed` → nouvelle mission ;
- `cancelled` → nouvelle mission ;
- `paused` → nouvelle mission, même si des objectifs ou une interaction stale
  subsistent ;
- `waiting_user` sans interaction → état incohérent, nouvelle mission ;
- `waiting_user` avec interaction → réponse à l’interaction.

## Variantes couvertes

| Situation | Décision |
|---|---|
| Mission absente | nouvelle mission |
| Mission active | continuation |
| Mission active + précision | continuation |
| Mission paused | nouvelle mission |
| Mission completed | nouvelle mission |
| Mission cancelled | nouvelle mission |
| Mission waiting_user avec interaction | réponse interaction |
| Mission waiting_user sans interaction | nouvelle mission |
| Objectifs échoués encore présents | nouvelle mission |
| Ancienne interaction stale | nouvelle mission |
| `réessaie` explicite | action dédiée de retry |
| `annule` explicite | action dédiée d’annulation |
| `answer` / `analyze` | aucune modification de mission |

## Invariants

- Une mission non active ne doit jamais être exécutée implicitement par un
  nouveau message texte.
- La présence d’objectifs ne suffit pas à décider qu’il faut continuer.
- `waiting_user` doit correspondre à une interaction réellement présente.
- Une interaction stale ne doit pas bloquer une nouvelle demande.
- Une nouvelle mission doit produire une nouvelle décomposition.
- Les arbres précédents restent attachés à leurs demandes précédentes.
- `accepted_with_gaps` satisfait les dépendances, y compris `hard`.

## Implémentation

Fichiers :

- `src/application/use-cases/visual-templates/agent-poc/turn-action.ts`
- `src/components/agent-poc/AgentPocPanel.tsx`
- `tests/turn-action.test.ts`

Le panneau utilise `decideTurnAction` avant d’ajouter le message à la mission.

Si l’action est `start_mission`, il appelle `startNewMission()` avant la
décomposition.

Si l’action est `answer_interaction`, il refuse la demande comme nouvelle
mission et invite à répondre à l’interaction en attente.

## Conséquences

### Positives

- Une nouvelle demande après pause ne réutilise plus les anciens objectifs.
- Les messages sont rattachés à la bonne mission.
- Le traitement affiché correspond à la demande affichée.
- Les interactions stale ne bloquent plus une nouvelle demande.

### Points de vigilance

- Une clarification envoyée pendant une mission active doit rester une
  continuation.
- Une reprise volontaire doit passer par une action explicite de retry ou de
  reprise.
- Les anciens états `waiting_user` sans interaction doivent être normalisés.
