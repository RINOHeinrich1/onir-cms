# ADR 0178 — Historique des conversations dans les templates pour l’utilisateur inscrit

- **Statut :** Accepté — à implémenter
- **Date :** 2026-12-15
- **Références :** ADR-0033 (modes d’identification), ADR-0099 (OTP email), ADR-0138 (assistants internes), ADR-0139 (historique template), ADR-0177 (utilisateur inscrit).

## Contexte

Les templates visuels disposent déjà de la capacité `history` et des actions hôte :

- `ctx.actions.loadConversations({ limit, cursor })` ;
- `ctx.actions.openConversation(conversationId)` ;
- `ctx.actions.startConversation()`.

Ces actions appellent `/api/chat/history`, `/api/chat/history/open` et `/api/chat/history/start`.
Dans l’état initial, ces endpoints s’appuient sur la session OTP visiteur (`CHAT_HISTORY_COOKIE`) et ne reconnaissent pas la session `app_user` du mode `registered`.

Un `app_user` inscrit possède pourtant une identité stable et doit pouvoir retrouver ses conversations depuis l’interface fournie par le template, comme les utilisateurs des assistants internes dans le back-office.

## Décision

### 1. Périmètre

- L’historique est limité aux conversations de **l’`app_user` actuellement connecté**.
- Il est limité au **`chat_link` courant** et au canal `page`.
- Le serveur déduit toujours l’`appUserId` de la session `app_user` ; aucun identifiant fourni par le client ne sert d’autorisation.
- Disponible sur les pages ONIR-CMS et les sites standalone ; le mode `registered` reste interdit sur le widget et les liens `specifique`.

### 2. Option B — conversations créées en mode `registered` uniquement

Une conversation créée auparavant via `contact` ou `otp` peut partager le même `app_user_id` (même email). Elle **ne doit pas** devenir visible du simple fait de la création d’un compte.

La table `conversations` porte donc le mode d’identification ayant créé la conversation :

```text
conversations.identification_mode text null
CHECK (identification_mode IS NULL OR identification_mode IN ('contact','anonymous','otp','internal','registered'))
```

- Les conversations créées en mode `registered` enregistrent `identification_mode = 'registered'`.
- Les conversations existantes restent `NULL` (aucun backfill).
- L’historique `registered` filtre strictement :
  - `organization_id`
  - `link_id`
  - `app_user_id`
  - `identification_mode = 'registered'`
  - `channel = 'page'`
  - `archivee = false`.

Un index partiel `conversations_app_user_registered_idx` couvre ce filtre.

### 3. Autorisation des endpoints historique

Pour le mode `registered`, les routes :

- `GET /api/chat/history`
- `POST /api/chat/history/open`
- `POST /api/chat/history/start`

vérifient :

```text
lien valide, actif et en mode registered
+ canal page actif
+ session app_user valide
+ inscription active et non expirée
+ conversation appartenant à cet app_user et à ce link
```

Une session absente/invalide renvoie `401`.
Une conversation appartenant à un autre utilisateur renvoie une erreur sans révéler son existence.

Les parcours OTP visiteur et internes conservent leur logique existante.

### 4. Suspension, expiration et conservation

- Suspension, désactivation ou expiration : sessions révoquées, historique inaccessible.
- Les données restent en base ; aucune suppression.
- Après réactivation, l’utilisateur retrouve son historique `registered`.
- La déconnexion ne supprime pas l’historique.

### 5. Contrat template

Les actions existantes sont conservées :

- `loadConversations({ limit?, cursor? })` → page de résumés (`id`, `linkId`, `assistantName`, `title`, `statut`, `lastMessageAt`, `createdAt`, `nextCursor`) ;
- `openConversation(conversationId)` → conversation + messages ;
- `startConversation()` → nouvelle conversation ou reprise de la conversation ouverte de l’utilisateur.

Un template doit déclarer la capacité `"history"` dans son manifeste pour exposer une interface d’historique. Les appels hôte envoient les credentials de session (`credentials: "include"`) pour fonctionner en page et via le proxy same-origin standalone.

Le template ne voit jamais l’`appUserId` comme autorisation : il manipule uniquement des identifiants de conversation retournés par l’hôte.

### 6. Nouvelle conversation

`startConversation()` conserve la règle existante de reprise de la conversation `en_cours` de l’`app_user` sur ce lien en mode `registered`. Si aucune conversation ouverte n’existe, une nouvelle conversation `registered` est créée.

Une évolution ultérieure pourra permettre plusieurs conversations ouvertes si le produit le souhaite.

## Conséquences

### Positives

- Un utilisateur inscrit retrouve ses conversations sur tous ses appareils.
- Isolation forte par organisation, lien, app_user et mode d’identification.
- Aucune fuite de conversations `contact`/`otp` vers un compte créé après coup.
- Compatibilité totale avec l’historique OTP et les assistants internes.
- Fonctionne en standalone grâce au proxy et à la session existante.

### Négatives / contraintes

- Migration additive `0139` et index partiel à maintenir.
- Les endpoints historique deviennent multi-principaux (`verified_visitor`, `app_user`).
- Les templates doivent gérer pagination, états vide/chargement et reprise de conversation.
- Une conversation créée avant le mode `registered` n’est pas reprise : un utilisateur qui s’inscrit peut avoir une nouvelle conversation distincte de ses anciens échanges contact/OTP.

## Tests attendus

- Un app_user inscrit voit uniquement ses conversations `identification_mode = 'registered'` sur le bon `link_id`.
- Les conversations créées en `contact`/`otp` avec le même email ne sont pas visibles.
- `openConversation` refuse une conversation d’un autre app_user / autre lien / autre organisation.
- `history` sans session `app_user` renvoie `401`.
- Inscription suspendue/expirée : historique inaccessible ; réactivation : historique retrouvé.
- `startConversation` reprend la conversation ouverte `registered` ou en crée une nouvelle.
- Non-régression de l’historique OTP visiteur et des assistants internes.
- Fonctionnement en page ONIR-CMS et en standalone.
