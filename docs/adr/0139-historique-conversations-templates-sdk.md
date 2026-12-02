# 0139. Historique des conversations dans les templates et le SDK

- **Statut** : Proposé
- **Date** : 2026-12-02
- **Référence** : ADR-0019, ADR-0024, ADR-0034, ADR-0040, ADR-0043,
  ADR-0067, ADR-0099, ADR-0138.

## Contexte

Un template visuel sait aujourd’hui rendre **une seule conversation** :

- `TemplateContextPayload.state.messages` contient les messages actifs ;
- les ressources `media` sont injectées dans le contexte ;
- les actions `sendMessage`, `attachFile`, `finish`, etc. sont médiées par
  l’hôte ;
- aucun contrat ne permet de lister les conversations accessibles ni d’en
  reprendre une.

Or les utilisateurs veulent retrouver leur historique et reprendre une
discussion, y compris avec un template personnalisé.

Le besoin existe pour :

- les assistants internes (session ONIR-CMS) ;
- les chatbots publics avec identité vérifiée par OTP/session.

Il n’existe pas pour :

- un visiteur public en mode contact simple ;
- un visiteur anonyme ;
- un lien spécifique seul, dont le token reste un secret partagé.

Le problème ne se limite pas au rendu : le **SDK template** doit exposer la
capacité, les types, les actions, les mocks et la documentation. Le SDK est un
miroir du contrat hôte et doit rester structurellement compatible.

## Décision

### 1. Nouvelle capacité `history`

Un template peut déclarer la capacité :

```text
history
```

Cette capacité signifie que le template sait rendre une liste de conversations
et demander l’ouverture d’une conversation à l’hôte.

Elle ne signifie pas que le template a un accès direct aux données.

### 2. Historique médié par l’hôte

L’hôte reste seul responsable de :

- l’identification ;
- l’autorisation ;
- le filtrage des conversations ;
- la pagination ;
- le chargement des messages ;
- la reprise d’une conversation ;
- l’application des statuts.

Le template reçoit uniquement des résumés autorisés et des messages de la
conversation ouverte.

Aucun appel direct à la base ou à une API d’administration n’est exposé au
template.

### 3. Contrat de données

Ajout d’un résumé de conversation :

```ts
export type TemplateConversationSummary = {
  id: string;
  title: string;
  assistantName: string;
  lastMessageAt: string | null;
  status: "en_cours" | "finalisee";
  unreadCount?: number;
};
```

Ajout d’une page :

```ts
export type TemplateConversationPage = {
  conversations: TemplateConversationSummary[];
  nextCursor: string | null;
};
```

Les messages ne sont **pas** inclus dans les résumés. Ils sont chargés lors de
l’ouverture.

### 4. Actions SDK

Ajout aux `TemplateActions` :

```ts
loadConversations(options?: {
  cursor?: string;
  limit?: number;
  assistantId?: string;
  status?: "en_cours" | "finalisee";
}): Promise<TemplateConversationPage>;

openConversation(conversationId: string): Promise<void>;

startConversation(): Promise<void>;
```

Comportement :

- `loadConversations` retourne une page filtrée par l’hôte ;
- `openConversation` vérifie l’accès puis met à jour l’état actif ;
- `startConversation` crée ou reprend une conversation selon le mode
  d’identification ;
- un `conversationId` inconnu ou non autorisé est refusé ;
- l’UUID de conversation n’est jamais une capability suffisante.

Après `openConversation` ou `startConversation`, l’hôte émet la mise à jour
d’état normale :

```text
state.messages
state.status
conversationId actif
```

Le contexte doit exposer la conversation active de manière additive, par
exemple :

```ts
state.activeConversationId?: string | null;
```

### 5. Chargement paresseux

L’historique n’est pas injecté intégralement dans le contexte initial.

Le template peut charger une première page, puis utiliser `nextCursor`.

Cela évite :

- un contexte volumineux ;
- une fuite de données non nécessaires ;
- un chargement de messages avant sélection.

Les médias restent des ressources injectées ou chargées selon le contrat
existant ; l’historique suit une logique paginée et autorisée différente.

### 6. Identités autorisées

L’historique serveur est disponible uniquement lorsque l’identité est
vérifiée :

| Mode | Historique serveur |
|---|---|
| Interne ONIR-CMS | Oui, session + droits |
| Public OTP | Oui, session vérifiée |
| Public contact simple | Non |
| Public anonyme | Non |
| Lien spécifique seul | Non |

Le lien spécifique ne suffit pas : son token peut être partagé. Il pourra faire
l’objet d’une décision ultérieure, mais n’est pas inclus dans cette ADR.

Pour l’interne, l’historique est limité :

- aux conversations de l’utilisateur ;
- à toutes les conversations internes pour l’administrateur de l’organisation.

La vue administrateur reste une vue hôte, pas une capacité template.

### 7. Reprise et conversation terminée

- Une conversation `en_cours` peut être reprise.
- Une conversation `finalisee` reste consultable en lecture seule.
- Le template ne peut pas relancer une conversation terminée.
- Une nouvelle conversation peut être démarrée selon le mode d’identification.
- Le principe de reprise reste : `lien + identité vérifiée`.

### 8. Templates sans `history`

Si un template ne déclare pas `history` :

- l’hôte affiche une liste standard ;
- le template est monté uniquement pour la conversation active ;
- aucune régression n’est introduite pour les templates existants.

Si un template déclare `history` :

- il peut rendre sa propre liste, son état vide, ses filtres et ses actions ;
- l’hôte conserve l’autorité sur les données.

### 9. Éditeur et aperçu

L’éditeur de template doit pouvoir prévisualiser :

- une liste avec plusieurs conversations ;
- une conversation active ;
- une conversation terminée ;
- l’état vide.

Le harness et les mocks du SDK doivent fournir une page d’historique simulée.

### 10. Compatibilité et versionnement

L’ajout est **additif** :

- nouvelle capacité `history` ;
- nouveaux types de résumé et de page ;
- nouvelles actions ;
- nouveau champ optionnel d’état ;
- pas de rupture pour les templates existants.

Un template qui veut l’expérience complète doit publier une nouvelle version.
Les versions de templates restent figées.

## Conséquences

- Mise à jour du contrat hôte `template-contract.ts`.
- Mise à jour du SDK `template-sdk` : types, actions, manifeste, hooks
  React/Vue, mocks, tests, documentation et harness.
- Mise à jour de `TemplateHost` pour exposer les actions d’historique.
- Nouvelle route ou API hôte pour lister les conversations autorisées.
- Aucun accès direct du template à la persistance.
- Les templates sans `history` conservent l’expérience actuelle.
- La vue publique contact/anonyme n’obtient pas d’historique serveur.
- La vue interne dépend de l’ADR-0138 pour l’identité et la propriété des
  conversations.

## Tests

- un template sans `history` continue de fonctionner ;
- un template avec `history` reçoit uniquement les conversations autorisées ;
- la pagination respecte `nextCursor` ;
- un `conversationId` d’une autre identité est refusé ;
- un utilisateur interne ne voit que ses conversations ;
- un administrateur voit toutes les conversations internes via la vue hôte ;
- un visiteur OTP retrouve son historique ;
- un visiteur contact simple ou anonyme n’a pas d’historique serveur ;
- un lien spécifique seul n’ouvre pas d’historique ;
- une conversation terminée est en lecture seule ;
- la reprise ne crée pas de doublon ;
- les actions SDK sont couvertes par les mocks et le harness ;
- les tests d’assignabilité hôte ↔ SDK passent.

## Hors périmètre

- historique local pour les visiteurs anonymes ;
- historique pour les liens spécifiques seuls ;
- authentification externe SaaS ;
- liste globale inter-organisations ;
- administration des conversations par un template.
