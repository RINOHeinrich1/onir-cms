# 0138. Identification et accès des assistants internes ONIR-CMS

- **Statut** : Proposé
- **Date** : 2026-12-02
- **Référence** : ADR-0025, ADR-0033, ADR-0043, ADR-0099, ADR-0137.

## Contexte

Deux familles d’accès protégés sont demandées :

1. **assistants internes** : accessibles uniquement depuis le backoffice ONIR-CMS,
   par des utilisateurs nommément autorisés de l’organisation ;
2. **assistants privés SaaS** : intégrés dans un service client, avec une
   identité fournie par le SaaS.

Cette ADR traite **uniquement le cas interne**. Le cas privé SaaS fera l’objet
d’une décision séparée.

Le socle existant ne permet pas encore ce cas :

- `internal` est réservé dans `CHAT_LINK_IDENTIFICATION_MODES`, mais exclu des
  modes actifs ;
- `/l/<token>` ne vérifie pas un éventuel mode interne ;
- `startConversation()` ne gère que `contact`, `anonymous` et `otp` ;
- les APIs de chat utilisent l’UUID de conversation comme capacité ;
- `chat:use` existe déjà dans le RBAC mais n’est pas exploité ;
- `MemberDto` n’expose pas le nom d’usage, seulement l’email.

## Décision

### 1. Un assistant interne est un lien backoffice

Un assistant interne est un lien `standard`, canal `page`, avec :

```text
identificationMode = "internal"
```

Règles :

- le canal `widget` est interdit ;
- `/l/<token>` renvoie `404` ;
- le token public n’est ni affiché, ni copiable, ni accepté par les APIs
  internes ;
- la page d’accès est protégée par la session ONIR-CMS ;
- l’accès se fait par une URL backoffice, jamais par un token public.

### 2. Lien d’accès

Le lien d’accès est :

```text
/assistants/<linkId>
```

Comportement :

- sans session : redirection vers `/login?next=/assistants/<linkId>` ;
- après connexion : vérification de l’organisation active et du lien ;
- utilisateur non autorisé : refus sans révélation de l’existence du lien ;
- lien d’une autre organisation : `404`.

Le lien peut être copié et partagé dans l’organisation, mais il ne donne jamais
accès sans authentification.

### 3. Accès nominatif par lien

L’accès est accordé à des **utilisateurs nommés**, pas à des rôles entiers.

Le filtre par rôle est une aide UX ; il ne crée aucun droit automatique.

Table dédiée, par exemple :

```text
chat_link_internal_members
- link_id
- user_id
- created_by
- created_at
- UNIQUE(link_id, user_id)
```

Contraintes :

- l’utilisateur doit être membre actif de l’organisation du lien au moment du
  grant ;
- l’appartenance est revérifiée à chaque ouverture ;
- retirer un utilisateur de l’organisation retire son accès ;
- l’administrateur de l’organisation et le super-admin actif ont accès à tous
  les assistants internes de l’organisation sans sélection nominative.

### 4. Rôle « Utilisateur d’assistants »

Ajout d’un rôle de membership :

```text
clé     : utilisateur_assistant
libellé : Utilisateur d’assistants
```

Il peut uniquement :

- accéder à ses assistants internes autorisés ;
- démarrer et reprendre ses propres conversations ;
- consulter ses propres conversations.

Il ne peut pas :

- gérer les liens, prospects, templates, fiches ou paramètres ;
- voir les conversations des autres utilisateurs ;
- accéder aux liens publics ou aux fonctions d’administration.

Le rôle dispose de `chat:use`, mais pas de `links:list`,
`conversations:list`, `users:*` ou `project:*` en écriture.

### 5. Conversations internes

Une conversation interne porte son contexte d’accès :

```text
access_mode      = "internal"
internal_user_id = <utilisateur ONIR-CMS>
```

Règles :

- une conversation interne est rattachée à son lien et à son utilisateur ;
- l’utilisateur voit uniquement ses conversations internes ;
- l’administrateur de l’organisation voit toutes les conversations internes ;
- l’utilisateur peut reprendre une conversation ouverte pour le même lien ;
- le mécanisme de reprise suit le même principe que les modes existants
  (`link + identité`) ;
- les conversations publiques existantes ne sont pas modifiées.

La propriété est vérifiée côté serveur dans toutes les lectures et écritures.
L’UUID de conversation ne suffit plus pour accéder à une conversation interne.

### 6. Protection des APIs

Toute API de chat doit distinguer :

- conversation publique : comportement actuel ;
- conversation interne : session ONIR-CMS obligatoire.

Pour une conversation interne :

```text
session valide
+ organisation identique
+ (utilisateur propriétaire ou administrateur de l’organisation)
```

Sont concernés au minimum :

- session ;
- messages ;
- flux SSE / polling ;
- champs et état ;
- pièces jointes ;
- données de template ;
- clôture et actions de conversation.

Aucun `userId` fourni par le client n’est accepté comme preuve d’identité.

### 7. Templates

Le mode interne n’affiche pas d’écran d’identification :

- pas de formulaire contact ;
- pas d’anonyme ;
- pas d’OTP ;
- le template démarre directement en phase `chat`.

Le shell de conversation et le template restent réutilisés. Le token public
n’est pas transmis au navigateur pour ce mode.

### 8. UX et nommage

Vocabulaire produit retenu :

- **Assistant interne** ;
- **Accès interne** ;
- **Utilisateurs autorisés** ;
- **Utilisateur d’assistants** ;
- **Mes assistants** ;
- **Mes conversations** ;
- **Toutes les conversations internes**.

Écran d’accès au lien :

```text
Accès interne
Qui peut utiliser cet assistant ?

[ Rechercher par nom ou email… ]     [ Rôle : Tous ▾ ]

☐  Aina Rakoto        aina@…        Administrateur
☐  Jean Dupont        jean@…        Marketeur
☐  Sarah R.           sarah@…       Utilisateur d’assistants
```

Règles d’affichage :

- nom complet en premier, email toujours visible en second ;
- repli sur l’email si le nom est absent ;
- badge de rôle ;
- initiales ou avatar ;
- recherche par nom et email ;
- filtre par rôle pour filtrer uniquement ;
- sélection multiple avec cases à cocher et chips ;
- compteur des sélectionnés ;
- utilisateurs inactifs grisés ou exclus ;
- mention explicite que les administrateurs voient toutes les conversations.

`MemberDto` doit exposer `name` en plus de `email`, `role` et `actif`.

### 9. Liens et pages

- `/assistants/<linkId>` : accès interne protégé ;
- `/mes-assistants` : liste des assistants autorisés ;
- `/mes-conversations` : conversations internes de l’utilisateur ;
- vue administrateur : toutes les conversations internes de l’organisation ;
- aucun bouton « copier le lien public » pour un assistant interne ;
- bouton « Copier le lien d’accès interne » et « Ouvrir l’assistant ».

## Conséquences

- Nouvelle migration pour les grants et le contexte de conversation.
- Nouveau rôle RBAC et impacts sur les invitations, la navigation et les tests.
- `MemberDto` enrichi avec le nom d’usage.
- Les endpoints de chat doivent appliquer une garde supplémentaire pour les
  conversations internes.
- Les modes publics `contact`, `anonymous` et `otp` restent inchangés.
- Aucun accès inter-organisations.
- Le lien public d’un assistant interne reste techniquement stocké, mais il est
  inutilisable.

## Tests

- un utilisateur non connecté est redirigé vers le login ;
- un utilisateur connecté non autorisé est refusé ;
- un utilisateur d’une autre organisation obtient `404` ;
- un administrateur de l’organisation peut utiliser l’assistant sans grant ;
- un utilisateur nommé peut ouvrir l’assistant ;
- `/l/<token>` renvoie `404` pour un assistant interne ;
- le widget est impossible à activer ;
- un utilisateur ne voit que ses conversations ;
- un administrateur voit toutes les conversations internes ;
- une conversation ouverte est reprise par le même utilisateur ;
- une conversation interne n’est pas accessible avec le seul UUID ;
- les APIs de messages, SSE, pièces jointes et clôture refusent sans session ;
- un changement de rôle ne modifie pas les grants nominatifs ;
- le retrait de l’organisation révoque l’accès.

## Hors périmètre

- authentification des utilisateurs finaux d’un SaaS client ;
- JWT/OIDC externe et échange de token ;
- grants par rôle automatiques ;
- fédération d’identité ;
- accès public ou widget pour les assistants internes.
