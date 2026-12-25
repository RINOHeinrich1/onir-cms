# ADR 0177 — Mode d’identification « utilisateur inscrit » : compte `app_user`, 2FA email et inscription par application

- **Statut :** Accepté — à implémenter
- **Date :** 2026-12-15
- **Références :** ADR-0033 (modes d’identification), ADR-0041 (canaux), ADR-0099 (OTP email), ADR-0138 (assistants internes), ADR-0175 (portabilité des chatbots).
- **Complète :** ADR-0033 (ajout d’un mode d’identification).

## Contexte

ONIR-CMS propose aujourd’hui quatre modes d’identification distincts :

| Mode | Comportement actuel |
|---|---|
| `contact` | Le visiteur saisit nom + email ; un `app_user` est créé ou retrouvé dans l’organisation. |
| `anonymous` | Aucune identité, aucun `app_user`. |
| `otp` | Vérification ponctuelle de l’email visiteur par code, sans compte ni mot de passe. |
| `internal` | Utilisateur ONIR-CMS authentifié par la session backoffice et autorisé sur l’assistant. |

Le renommage `prospects` → `app_users` a clarifié la notion d’utilisateur final des applications IA. Il manque cependant un mode permettant à une application IA d’avoir ses **propres utilisateurs inscrits**, avec compte, authentification et autorisation d’accès à l’application.

Ce mode doit être distingué de :

- l’utilisateur interne ONIR-CMS (`internal`), qui appartient à l’équipe et utilise la session du backoffice ;
- l’utilisateur `contact`, simple fiche créée lors d’une conversation ;
- l’utilisateur `otp`, dont l’email est vérifié pour une conversation ponctuelle ;
- tout futur abonnement commercial ou système de facturation, qui n’est pas traité ici.

Le terme retenu côté produit est **« Utilisateur inscrit »** (et non « utilisateur souscrit », qui évoque à tort un abonnement commercial).

## Décision

### 1. Nom et périmètre du mode

- Libellé interface : **Utilisateur inscrit**.
- Valeur technique du mode d’identification : **`registered`**.
- Le mode est disponible uniquement pour :
  - un lien **`standard`** ;
  - le canal **`page`**.
- Le mode est **interdit** pour :
  - un lien **`specifique`** ;
  - le canal **`widget`**.
- L’inscription porte sur un **`chat_link` précis** : un même `app_user` peut être inscrit à plusieurs applications, avec un statut indépendant pour chacune.

### 2. Modèle de données

#### 2.1 `app_users` reste le profil de l’utilisateur final

`app_users` reste la table de profil / contact existante. Elle n’est pas transformée en table de comptes : les contacts créés par `contact`, `otp` ou les imports ne deviennent pas automatiquement des comptes connectables.

Les données d’authentification et d’inscription sont stockées séparément.

#### 2.2 Compte d’authentification : `app_user_credentials`

```text
app_user_credentials
- app_user_id uuid primary key references app_users(id) on delete cascade
- organization_id uuid not null
- email_normalized text not null
- password_hash text not null
- email_verified_at timestamptz null
- failed_attempts integer not null default 0
- locked_until timestamptz null
- created_at timestamptz not null
- updated_at timestamptz not null
- unique (organization_id, email_normalized)
```

- Un compte d’authentification est rattaché à un seul `app_user` par organisation.
- Un email normalisé est unique par organisation.
- Le mot de passe est toujours hashé ; aucune valeur en clair n’est stockée ou renvoyée.
- La création d’un compte par auto-inscription réutilise le profil `app_user` existant de la même organisation et du même email s’il existe, sinon crée un `app_user` ; aucune duplication d’identité n’est créée.

#### 2.3 Inscription à une application : `app_user_registrations`

```text
app_user_registrations
- id uuid primary key
- organization_id uuid not null
- app_user_id uuid not null references app_users(id) on delete cascade
- link_id uuid not null references chat_links(id) on delete cascade
- active boolean not null default false
- expires_at timestamptz null
- registered_at timestamptz not null
- activated_at timestamptz null
- deactivated_at timestamptz null
- created_by uuid null
- source text not null check (source in ('self_signup', 'admin', 'invitation', 'import'))
- unique (link_id, app_user_id)
```

- `active` est le drapeau d’activation administrative de l’inscription (« colonne active Yes »).
- `expires_at = NULL` signifie une durée **illimitée** (valeur par défaut).
- Une date d’expiration peut être fixée par un administrateur.
- Une inscription est effective si et seulement si :

```text
active = true
et (expires_at est null ou expires_at > now())
```

- Une inscription inactive, expirée ou révoquée ne permet ni authentification ni accès au chat.

#### 2.4 Sessions : `app_user_sessions`

```text
app_user_sessions
- id uuid primary key
- organization_id uuid not null
- app_user_id uuid not null references app_users(id) on delete cascade
- link_id uuid not null references chat_links(id) on delete cascade
- token_hash text not null unique
- created_at timestamptz not null
- expires_at timestamptz not null
- revoked_at timestamptz null
- last_seen_at timestamptz null
- ip text null
- user_agent text null
```

- Les sessions `app_user` sont **strictement distinctes** des sessions ONIR-CMS (`users` / `SESSION_COOKIE`).
- Un utilisateur ONIR-CMS connecté au backoffice n’accède pas automatiquement à une application en mode `registered`.
- Les sessions sont révocables ; la désactivation ou l’expiration d’une inscription révoque immédiatement ses sessions actives.

#### 2.5 Challenges d’authentification : `app_user_auth_challenges`

```text
app_user_auth_challenges
- id uuid primary key
- organization_id uuid not null
- app_user_id uuid null
- link_id uuid not null
- purpose text not null check (purpose in ('email_verification', 'login_two_factor'))
- email_normalized text not null
- code_hash text not null
- expires_at timestamptz not null
- attempts integer not null default 0
- max_attempts integer not null
- consumed_at timestamptz null
- ip text null
- user_agent text null
- created_at timestamptz not null
```

Les challenges d’authentification des utilisateurs inscrits sont séparés des challenges OTP visiteurs (`chat_otp_challenges`). Le transport email et les règles de sécurité (code hashé, expiration, tentatives, renvoi limité) peuvent être mutualisés techniquement, mais aucune confusion de finalité n’est introduite.

### 3. Réglages par application

Deux réglages sont portés par le `chat_link` (canal `page`, mode `registered`) :

```text
chat_links.registration_requires_approval boolean not null default false
chat_links.registration_two_factor_required boolean not null default false
```

#### Validation administrateur

- **Désactivée par défaut** (`registration_requires_approval = false`).
- Si elle est désactivée : l’inscription devient active automatiquement après vérification de l’email.
- Si elle est activée : l’inscription reste en attente (`active = false`) et l’admin doit l’activer avant tout accès au chat.
- L’admin peut dans tous les cas activer ou désactiver une inscription existante.

#### 2FA obligatoire

> **Évolution normative ADR-0197 M04 (§5)** : les règles historiques de
> repli sans 2FA ci-dessous sont remplacées. Une 2FA exigée (projet OU préférence
> personnelle) n'est jamais désactivée par l'indisponibilité SMTP ; pas de
> nouvelle session sans preuve. Le passage du projet à obligatoire révoque
> immédiatement toutes ses sessions inscrites. Voir [ADR-0197](0197-espace-compte-utilisateur-inscrit.md).
> Le parcours historique de vérification email/pending reste distinct.

- **Désactivée par défaut**, paramétrable par l’admin sur le lien.
- La 2FA email n’est active que si une **configuration SMTP valide** est disponible pour l’organisation (ou le défaut plateforme selon ADR-0099).
- Sans configuration SMTP valide :
  - le réglage `registration_two_factor_required` est inopérant : la 2FA n’est pas exigée ;
  - l’administration affiche que la 2FA est indisponible faute de transport email valide ;
  - aucun code email ne peut être émis.
- La vérification d’email et les codes 2FA utilisent le même transport. Sans SMTP valide, une auto-inscription ne peut pas être vérifiée par email et ne peut donc pas être activée automatiquement : elle reste en attente d’activation admin.

### 4. Parcours d’inscription et d’authentification

#### 4.1 Auto-inscription

L’utilisateur peut s’inscrire depuis l’application (ou l’interface fournie par le template) :

1. saisie de l’email et du mot de passe ;
2. vérification de l’email par code (si le transport email est valide) ;
3. si `registration_requires_approval` est désactivé : activation automatique ;
4. si `registration_requires_approval` est activé : inscription en attente, message explicite, aucun accès au chat avant activation admin ;
5. si `registration_two_factor_required` est actif et le SMTP valide : 2FA email à chaque connexion ;
6. sinon : connexion email + mot de passe, sans 2FA.

#### 4.2 Création / invitation par l’admin

L’admin peut également créer ou inviter un utilisateur :

- créer ou rattacher un `app_user` et ses credentials ;
- créer une inscription active ou en attente selon le réglage ;
- activer, désactiver, suspendre ou révoquer une inscription ;
- fixer ou retirer une date d’expiration ;
- réactiver un utilisateur existant.

#### 4.3 Connexion

- Email + mot de passe hashé vérifié.
- Si la 2FA est effective sur le lien : envoi d’un code OTP par email, vérification avant création de session.
- Si l’inscription est inactive, suspendue, expirée ou inexistante : l’authentification est refusée.
- L’utilisateur suspendu ne peut plus s’authentifier.
- Les tentatives sont limitées et protégées contre l’énumération de comptes.

### 5. Règles d’accès au chatbot

Pour le mode `registered`, chaque requête chat vérifie :

```text
lien valide et actif
+ canal page actif
+ lien standard
+ session app_user valide et non expirée
+ app_user appartient à l'organisation du lien
+ inscription existante pour ce link_id
+ inscription active
+ inscription non expirée
+ 2FA satisfaite si exigée et transport valide
```

La garde s’applique à **tous les endpoints chat**, pas seulement au démarrage de session : session, messages, stream, historique, pièces jointes, données, champs, formulaires, collecte, fin de conversation, ressources de template et de source, état, etc.

La simple possession d’un UUID de conversation ou du token du lien ne suffit jamais pour un mode `registered`.

### 6. Suspension, désactivation et expiration

Lorsqu’une inscription est désactivée, suspendue, révoquée ou expire :

- toutes les sessions `app_user` associées sont révoquées ;
- l’utilisateur est déconnecté ;
- l’authentification suivante est refusée ;
- l’envoi de messages et toutes les actions chat sont bloqués immédiatement ;
- **aucune donnée n’est supprimée** : conversations, messages, historiques et fiches restent en base ;
- l’accès à l’historique est lui aussi bloqué tant que l’inscription n’est pas réactivée ;
- après réactivation par l’admin, l’utilisateur peut se reconnecter et retrouver son historique.

L’expiration est évaluée à chaque requête ; une inscription expirée est traitée comme inactive.

### 7. Sessions et standalone

Le mode `registered` doit fonctionner également sur les pages servies par le **site autonome**.

Les sessions sont portées par l’hôte, jamais par le template :

- page ONIR-CMS / première partie : cookie de session `HttpOnly`, `Secure`, `SameSite` adapté ;
- standalone / cross-origin : jeton de session opaque émis par la plateforme et conservé par le runtime hôte, transmis aux API via `Authorization: Bearer` ;
- aucune session ni aucun mot de passe n’est exposé au template ou à son iframe ;
- les actions d’authentification du template passent par le pont hôte et sont validées côté serveur ;
- les endpoints d’authentification et les API chat acceptent les requêtes standalone avec les contrôles CORS et d’origine appropriés ;
- la session standalone ne donne accès qu’à l’organisation, au `app_user` et au `chat_link` concernés.

### 8. Contrat template

Le mode `registered` peut être :

- rendu par le template lorsqu’il le déclare ;
- ou par l’interface hôte de secours lorsque le template ne fournit pas d’écran dédié, comme pour le mode `otp`.

Évolutions du contrat :

- ajouter `"registered"` à `TEMPLATE_IDENTIFICATION_MODES` et aux modes actifs des liens ;
- ajouter une phase d’authentification au contexte template (par exemple `auth`) avec un état public :
  - étape : `login`, `register`, `verify_email`, `two_factor`, `pending_approval`, `suspended` ;
  - email éventuellement masqué, message, erreur, capacités disponibles ;
- ajouter des actions hôte typées et validées :
  - `registerAppUser` ;
  - `loginAppUser` ;
  - `requestAuthOtp` ;
  - `verifyAuthOtp` ;
  - `logoutAppUser` ;
- le template ne reçoit jamais le mot de passe stocké, le hash, le jeton de session ou le cookie ;
- le manifeste du template déclare `identificationModes: [..., "registered"]` pour personnaliser les écrans ;
- un template existant sans ce mode reste compatible et ne peut pas activer ce mode sans mise à jour ;
- les bundles export/import, le schéma de manifeste et la validation des canaux intègrent la nouvelle valeur et les deux réglages ;
- les templates `specifique` et les configurations widget refusent le mode `registered`.

### 9. Administration

- La configuration du lien permet d’activer le mode `Utilisateur inscrit`, de régler la validation admin et la 2FA obligatoire (si SMTP valide).
- La page back-office des utilisateurs permet de distinguer :
  - un contact `app_user` sans compte ;
  - un `app_user` avec compte d’authentification ;
  - ses inscriptions par application et leur statut (`active`, `pending`, `disabled`, `expired`).
- L’admin peut activer, désactiver, réactiver et fixer l’expiration d’une inscription.
- Les actions sont tracées (audit) sans exposer les secrets.

### 10. Non-objectifs du lot initial

- pas d’OAuth, SSO ou fournisseur d’identité externe ;
- pas de paiement, facturation ou gestion d’abonnement commercial ;
- pas de mode `registered` sur widget ;
- pas de mode `registered` sur lien `specifique` ;
- pas de fusion automatique avec les comptes ONIR-CMS internes ;
- pas de migration automatique des `app_users` existants vers des comptes connectables ;
- la réinitialisation de mot de passe et les invitations avancées pourront être ajoutées ultérieurement en réutilisant les challenges email.

## Conséquences

### Positives

- Un vrai compte utilisateur final par application, sans confondre avec les comptes internes ONIR-CMS.
- Inscription par application et statut d’accès indépendant par `chat_link`.
- Suspension et expiration immédiatement effectives, avec conservation complète de l’historique.
- Maintien des modes existants `contact`, `anonymous`, `otp`, `internal` sans régression.
- Compatibilité avec les templates personnalisés et le standalone via un contrat hôte explicite.
- Cohérence avec la terminologie `app_users` et sans confusion avec un abonnement commercial.

### Négatives / contraintes

- Nouveau sous-système d’authentification et de sessions à maintenir (credentials, 2FA, challenges, rate limiting, audit).
- Toutes les APIs chat doivent être protégées par une garde commune : aucun endpoint ne doit rester accessible avec le seul UUID de conversation.
- Le standalone impose un transport de session distinct du cookie first-party.
- La 2FA et la vérification email dépendent d’une configuration SMTP valide ; sans transport valide, l’auto-inscription ne peut pas s’auto-activer.
- Les templates existants ne fournissent pas d’écran `registered` : l’interface hôte de secours est nécessaire pour le premier lot.

## Tests attendus

- Migration additive des tables et réglages sans impact sur les données existantes.
- Mode `registered` refusé en validation pour un lien `specifique` et pour un widget.
- Auto-inscription avec validation admin désactivée : compte activé après vérification email.
- Auto-inscription avec validation admin activée : compte en attente, accès chat refusé jusqu’à activation admin.
- Connexion email/mot de passe + 2FA email lorsque le réglage est actif et SMTP valide.
- Réglage 2FA inopérant sans SMTP valide, avec message explicite côté admin.
- Expiration optionnelle : accès bloqué à l’échéance, aucune suppression de données.
- Désactivation/suspension admin : révocation immédiate des sessions, blocage de tous les endpoints chat, historique conservé et retrouvé après réactivation.
- Accès refusé avec un simple UUID de conversation ou le token du lien sans session `app_user` valide.
- Session distincte de la session ONIR-CMS : un utilisateur backoffice n’est pas authentifié comme `app_user`.
- Fonctionnement du formulaire d’inscription/connexion/2FA fourni par un template déclarant `registered`.
- Fonctionnement en page ONIR-CMS et en site standalone.
- Non-régression des modes `contact`, `anonymous`, `otp`, `internal`.
