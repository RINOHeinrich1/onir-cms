# 0124. Persistance et cycle de vie des missions agentiques

- **Statut** : Proposé
- **Date** : 2026-11-30
- **Référence** : ADR-0119, ADR-0122, ADR-0123.
- **Complète** : ADR-0119 et ADR-0122.
- **Remplace** : aucune.

## Contexte

L’analyse du commit `4d72f24` confirme plusieurs incohérences :

- `missionProgress` et `missionObjectives` sont restaurés mais absents de la sauvegarde ;
- `missionPending` n’est pas persisté ;
- une mission terminée est remise en `active` ;
- une nouvelle mission repart de `initialParams` au lieu du dernier état accepté ;
- le serveur remplace entièrement `agentPoc`.

## Décision

### 1. Persistance complète

`AgentPocSessionState` doit contenir et persister :

```text
missionProgress
missionObjectives
missionPending
```

Une sauvegarde partielle ne doit jamais effacer un champ de mission déjà présent côté serveur.

### 2. Fusion explicite côté serveur

Le serveur ne remplace pas aveuglément `agentPoc`.

Il valide et fusionne les sous-états connus. Un champ absent du payload client ne supprime pas le champ serveur, sauf commande explicite de suppression.

### 3. Statut `completed`

Une mission terminée passe réellement en `completed`.

Interdiction de faire :

```ts
missionStatus = result.status === "completed" ? "active" : ...
```

Transitions autorisées :

```text
active → waiting_user
active → completed
waiting_user → active
waiting_user → cancelled
completed → nouvelle mission uniquement
```

### 4. Nouvelle mission

Une nouvelle mission démarre par défaut du **dernier état accepté du brouillon**, pas de `initialParams`.

La réinitialisation à l’état initial est une action distincte et explicite.

Cela évite de perdre les modifications acceptées non publiées.

### 5. Mission pending persistée

`missionPending` doit être sauvegardé avec :

- `objectiveKey` ;
- interaction ;
- valeurs candidates ;
- valeurs de base ;
- observations ;
- dernier attempt ;
- assistantId de rattachement UI.

Une reprise après rechargement doit retrouver l’interaction.

### 6. Reprise cohérente

Au chargement :

- si `completed`, ne pas reprendre automatiquement ;
- si `waiting_user`, restaurer l’interaction ;
- si `active`, reprendre l’objectif actif ;
- si aucune mission, créer une nouvelle mission.

## Conséquences

- Les objectifs ne disparaissent plus après sauvegarde.
- Une mission terminée ne peut pas être reprise silencieusement.
- Les interventions humaines survivent au rechargement.
- Le dernier état accepté est conservé entre missions.

## Tests attendus

- sauvegarde puis rechargement conserve `missionProgress`, `missionObjectives`, `missionPending` ;
- mission `completed` non reprise par un nouveau message ;
- nouvelle mission démarre du dernier état accepté ;
- une sauvegarde partielle n’efface pas les champs mission absents.

## Amendements — concurrence, transitions et reprise

### Version d’état et sauvegarde optimiste

Ajouter un `stateVersion` monotone à `AgentPocSessionState`.

Toute sauvegarde doit préciser la version attendue :

```text
save si stateVersion == expectedVersion
sinon rejet de la sauvegarde obsolète
```

Une fusion de champs ne suffit pas à protéger contre une écriture retardée.

### Exécution unique

Une mission possède un lease d’exécution :

```ts
type MissionLease = {
  ownerId: string;
  acquiredAt: string;
  expiresAt: string;
};
```

- une seule exécution active par mission ;
- un lease expiré peut être récupéré ;
- un résultat produit sous un lease expiré est rejeté ;
- aucun second onglet ne peut exécuter la même mission.

### Transitions complètes

```text
none → active
active → waiting_user
active → paused
active → completed
active → cancelled
waiting_user → active
waiting_user → paused
waiting_user → completed
waiting_user → cancelled
paused → active
paused → completed
paused → cancelled
completed → (nouvelle mission uniquement)
cancelled → (nouvelle mission uniquement)
```

Toute transition non listée est refusée.

### Annulation pendant exécution

Une annulation utilisateur :

- interrompt le lease ;
- ne crée pas un `completed` ;
- ne relance pas automatiquement ;
- conserve le dernier checkpoint accepté ;
- laisse la mission en `paused` ou `cancelled` selon l’action explicite.

### Nouvelle mission et état de départ

La nouvelle mission démarre du **dernier état accepté du brouillon**.

La remise à `initialParams` est une action distincte :

```text
Nouvelle mission        → dernier état accepté
Réinitialiser l’aperçu → état initial
```

