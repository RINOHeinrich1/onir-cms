# 0130. Absorption de la session agentique par la conversation

- **Statut** : Proposé
- **Date** : 2026-11-30
- **Référence** : ADR-0119, ADR-0121, ADR-0122, ADR-0123, ADR-0124, ADR-0125, ADR-0126, ADR-0127, ADR-0129.
- **Remplace** : ADR-0119.
- **Complète** : ADR-0123 et ADR-0124.

## Contexte

L’ADR-0119 a introduit la session agentique pour corriger un problème réel :
chaque message utilisateur relançait une exécution, avec perte du dernier
`Attempt`, des révisions et du budget.

Depuis, la mission orchestrée porte déjà :

- l’objectif global ;
- les objectifs intermédiaires ;
- la progression ;
- les dépendances ;
- les checkpoints ;
- les preuves ;
- les interventions humaines ;
- la mémoire opérationnelle ;
- le budget ;
- la reprise et l’annulation.

La session agentique conserve encore des responsabilités, mais elles recouvrent
largement celles de la mission. Il n’existe plus de responsabilité métier
exclusive qui justifie un troisième concept durable.

Cette confusion a des conséquences UX et techniques :

- un bouton « Nouvelle mission » qui crée aussi une nouvelle session ;
- une mission terminée artificiellement maintenue active ;
- un budget épuisé qui bloque une nouvelle demande ;
- des objectifs d’une ancienne mission réutilisés ;
- une continuité conversationnelle limitée à une mission ;
- un routage et des transitions d’état plus complexes que nécessaire.

## Décision

### 1. Deux périmètres durables

Le modèle conceptuel ne conserve que deux objets durables :

```text
Conversation
Mission
```

L’orchestration n’est pas une entité métier supplémentaire. C’est le mécanisme
de résolution d’une mission.

```text
La conversation porte la continuité.
La mission porte l’intention d’exécution.
L’orchestration porte l’exécution.
```

### 2. Cardinalités

```text
Conversation 1 ─── 0..* Mission
Mission      1 ─── 1..* Objectif
Objectif     1 ─── 0..* Tentative
```

- Une conversation peut ne contenir aucune mission.
- Une conversation peut contenir plusieurs missions successives.
- Une mission appartient à une seule conversation.
- Une seule mission mutante peut être active à la fois.
- Les missions terminées restent consultables comme historique.

### 3. La conversation

La conversation est l’espace durable d’interaction. Elle porte :

- les messages ;
- le contexte conversationnel ;
- les intentions et préférences exprimées ;
- les décisions déjà prises ;
- les connaissances réutilisables encore valides ;
- l’état accepté du template ;
- les révisions ;
- l’historique des missions ;
- la référence vers la mission active.

La conversation ne porte pas :

- le budget d’exécution ;
- le lease ;
- les erreurs propres à une tentative ;
- les identifiants temporaires d’une mission.

### 4. La mission

La mission est une intention d’exécution. Elle porte :

- l’objectif global ;
- les contraintes ;
- les objectifs intermédiaires ;
- la progression ;
- le budget ;
- la mémoire opérationnelle ;
- les checkpoints ;
- les preuves ;
- les interventions humaines en attente ;
- le lease ;
- l’état d’exécution.

Une mission peut être suspendue, reprise, terminée, échouée ou annulée sans
fermer la conversation.

### 5. Frontière d’une mission

Un message `execute` crée une nouvelle mission si aucune mission mutante n’est
active.

Une mission active peut recevoir plusieurs messages lorsqu’ils constituent :

- une clarification ;
- une correction ;
- une validation ;
- une précision sur le traitement en cours.

Une nouvelle demande après une mission terminée crée une nouvelle mission.

Une correction après clôture crée également une nouvelle mission, avec référence
explicite à la mission précédente. Une mission terminée reste immuable.

### 6. État accepté et état de travail

La conversation est la source de vérité de l’état accepté.

Une mission travaille sur un état candidat :

```text
état accepté de la conversation
→ état de travail de la mission
→ checkpoint
→ validation
→ promotion vers l’état accepté de la conversation
```

Une mission ne remplace jamais directement l’état accepté sans checkpoint ni
validation.

### 7. Budget

Chaque mission possède son propre budget.

Une mission terminée ne peut pas laisser un budget épuisé qui bloque une
nouvelle mission de la même conversation.

Le budget couvre au minimum :

- les tentatives ;
- la durée ;
- les appels IA ;
- les replanifications.

### 8. Lease

Le lease est rattaché à la mission active :

```text
missionId + leaseId
```

Il garantit qu’une seule mission mutante ne s’exécute à la fois dans une
conversation.

La conversation ne porte pas le lease.

### 9. Mémoire

La mémoire est répartie en trois portées :

```text
Conversation :
  connaissances durables sur le template,
  contraintes structurelles,
  préférences utilisateur.

Mission :
  erreurs et stratégies propres au traitement,
  objectifs et progression.

Tentative :
  informations temporaires,
  identifiants,
  révisions.
```

Une connaissance découverte pendant une mission ne devient réutilisable au
niveau conversation que si elle reste valide indépendamment de la mission.

### 10. UX

Les concepts internes ne doivent pas être exposés comme des étapes obligatoires.

- L’utilisateur ouvre ou reprend une **conversation**.
- Il n’a pas à créer explicitement une mission pour chaque demande.
- Le moteur crée ou reprend la mission selon l’intention détectée.
- « Nouvelle conversation » change l’espace de continuité.
- Une nouvelle demande après une mission terminée crée une nouvelle mission dans
  la même conversation.

L’interface peut afficher l’historique des traitements, mais ne doit pas imposer
« Nouvelle mission » comme concept utilisateur.

### 11. Persistance

Cette décision ne présuppose pas la création immédiate d’une nouvelle table.

La persistance peut évoluer dans le state existant de `template_edit_sessions` :

```text
conversation :
  messages
  acceptedValues / acceptedHash
  revisions
  knowledge
  missions
  activeMissionId

mission :
  goal
  constraints
  status
  budget
  memory
  objectives
  objectiveStates
  checkpoints
  interactions
  lease
```

Une extraction vers un stockage dédié reste possible si le volume ou les besoins
de requête le justifient, mais elle n’est pas une condition de cette décision.

### 12. Compatibilité

Les sessions existantes sont interprétées comme des conversations à mission
unique :

- une session active devient une conversation avec une mission active ;
- une session terminée devient une conversation avec une mission historique ;
- l’état accepté existant reste l’état accepté de la conversation ;
- les champs historiques restent lisibles pendant la migration.

Aucune perte de révision, de checkpoint ou d’interaction en attente n’est
acceptée pendant la transition.

## Application globale d’une conversation

Une conversation travaille sur une copie de travail. L’application globale est
une action explicite, jamais automatique.

Procédure :

1. choisir la conversation source ;
2. extraire son état accepté ;
3. écrire les paramètres dans le canal du lien pour la surface cible ;
4. invalider puis rafraîchir les aperçus de cette surface ;
5. tracer l’événement d’audit ;
6. éventuellement créer une nouvelle version de template.

L’action est exposée par un bouton **Appliquer** dans un header dédié au-dessus
de l’aperçu. Le bouton n’est pas flottant et n’est pas présenté comme un sélecteur
de destination : il applique la conversation actuellement ouverte à la surface
courante.

Invariants :

- seuls les paramètres acceptés de la conversation sont appliqués ;
- la surface cible est celle de la conversation ouverte ;
- aucun changement global n’est effectué sans confirmation explicite ;
- les aperçus de la surface sont invalidés après application ;
- un événement d’audit `link_saved` est écrit ;
- la suppression ou la modification d’une autre conversation n’est pas affectée ;
- la création d’une nouvelle version de template reste une option, pas un effet
  automatique.

## Invariants

- Une conversation peut avoir zéro, une ou plusieurs missions.
- Une seule mission mutante est active à la fois.
- Une mission terminée est immuable.
- Une nouvelle mission part de l’état accepté de la conversation.
- Aucun checkpoint ne promeut un état non validé.
- Le budget est propre à la mission.
- Le lease est propre à la mission active.
- Une erreur propre à une tentative ne devient pas une connaissance durable.
- L’historique conversationnel survit à la fin d’une mission.

## Impacts sur les ADR existants

| ADR | Impact |
|---|---|
| ADR-0119 | Remplacé : la session agentique n’est plus une entité indépendante. |
| ADR-0121 | La mémoire opérationnelle est répartie conversation / mission / tentative. |
| ADR-0122 | L’orchestration reste, mais rattachée à une mission. |
| ADR-0123 | Le routage s’applique à une conversation durable. |
| ADR-0124 | Le cycle de vie de la conversation est distinct de celui des missions. |
| ADR-0125 | Les checkpoints et rollbacks restent rattachés aux missions. |
| ADR-0126 | Les interactions humaines restent rattachées à leur mission. |
| ADR-0127 | Le budget est propre à chaque mission. |
| ADR-0128 | Aucun changement conceptuel sur l’observation. |
| ADR-0129 | L’orchestration adaptative reste au niveau mission. |

## Conséquences

### Positives

- Modèle mental plus simple.
- Continuité naturelle entre les demandes.
- Budget non bloquant entre deux missions.
- Historique et connaissances conservés.
- Séparation claire des cycles de vie.
- Suppression de la confusion « session / mission ».

### Points de vigilance

- La conversation peut devenir volumineuse : prévoir archivage ou chargement
  paresseux de l’historique.
- La migration des sessions existantes doit préserver l’état opérationnel.
- Le lease et le budget doivent être déplacés sans affaiblir l’unicité
  d’exécution.
- La promotion de l’état candidat vers l’état accepté doit rester transactionnelle.
- Le routage doit distinguer clairement une clarification d’une nouvelle
  intention.

## Tests attendus

- plusieurs missions successives dans une même conversation ;
- nouvelle mission après mission terminée sans perte de l’état accepté ;
- budget épuisé dans une mission sans blocage de la suivante ;
- lease rattaché à la mission et non à la conversation ;
- reprise d’une mission suspendue sans perdre l’historique conversationnel ;
- correction après clôture créant une nouvelle mission référencée ;
- migration d’une session legacy à mission unique ;
- impossibilité de promouvoir un état non validé ;
- conservation des connaissances valides entre deux missions ;
- non-réutilisation des erreurs temporaires d’une mission précédente.
