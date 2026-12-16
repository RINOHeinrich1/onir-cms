# ADR 0181 — Parcours d’authentification « utilisateur inscrit » : états explicites, validation admin, 2FA et reprise

- **Statut :** Accepté — à implémenter
- **Date :** 2026-12-16
- **Références :** ADR-0177 (utilisateur inscrit), ADR-0178 (historique template), ADR-0180 (isolation par application).

## Contexte

Un incident préprod a révélé que le parcours d’authentification du mode `registered` n’est pas assez explicite :

- un compte `contact@onirtech.com` existe sur le lien `e93e…` ;
- son email est marqué vérifié ;
- son inscription est `active = false` car `registration_requires_approval = true` ;
- la connexion est refusée avant l’étape 2FA ;
- le template personnalisé n’affiche pas toujours l’erreur ou l’état d’attente ;
- aucun bouton de renvoi de code n’est disponible dans le starter ;
- la migration `0140` a dupliqué `email_verified_at` lors de la création des credentials par application ;
- le modèle de profil configuré sur le lien n’est pas rattaché aux `app_users` existants.

Le problème n’est pas uniquement visuel : il touche l’architecture du parcours d’authentification, le contrat template et les règles de migration.

## Décision

### 1. Machine d’états explicite côtébackend

L’authentification d’un utilisateur inscrit est une machine d’états :

```text
email_non_verifie
pending_approval
active
disabled
expired
suspended
```

Pour une combinaison `(organization_id, link_id, email)` :

| État | Réponse `login` | Réponse `register` |
|---|---|---|
| Identifiants invalides | `401` générique | — |
| Email non vérifié | `200 { step: "verify_email", challengeId, expiresAt }` + renvoi code | renvoie un nouveau code `verify_email` si mot de passe correct |
| Email vérifié, inscription pending admin | `200 { step: "pending_approval", message }` | `200 { step: "pending_approval", message }` |
| Email vérifié, inscription active, 2FA requise | `200 { step: "two_factor", challengeId, expiresAt }` | `200 { step: "login", message }` |
| Email vérifié, inscription active, sans 2FA | session + `{ step: "authenticated" }` | `200 { step: "login", message }` |
| Inscription disabled/expired | erreur métier explicite avec code | erreur métier explicite |

Règles :

- une inscription `pending_approval` n’est **jamais** une erreur générique `403` : c’est un état normal affiché dans l’interface ;
- la 2FA n’est déclenchée qu’après vérification de l’email et confirmation que l’inscription est active et non expirée ;
- un utilisateur en attente admin ne doit pas recevoir de challenge 2FA ;
- l’activation admin est la seule transition `pending_approval → active`.

### 2. Réponses typées et stables

Les réponses d’authentification exposent un `step` ou un code d’erreur stable. Le frontend ne déduit pas l’état à partir d’un message texte libre.

Codes d’erreur métier à prévoir :

```text
EMAIL_NOT_VERIFIED
REGISTRATION_PENDING
REGISTRATION_DISABLED
REGISTRATION_EXPIRED
REGISTRATION_REQUIRED
ACCOUNT_LOCKED
```

Les réponses `pending_approval` incluent un message lisible et un booléen `canResendEmail` si applicable.

### 3. Validation administrateur

- L’admin active/désactive l’inscription depuis `/utilisateurs` → application → `Inscriptions`.
- L’activation exige un email vérifié.
- Si le SMTP est indisponible, une action explicite « valider l’email et activer » avec confirmation est autorisée.
- Un compteur ou un signalement des inscriptions en attente est affiché dans l’administration.
- La désactivation / suspension révoque immédiatement les sessions et bloque les messages ; l’historique est conservé.

### 4. Renvoi de code OTP unifié

Une route et une action template uniques permettent de renvoyer un code :

```text
POST /api/app-auth/auth-otp/resend
{ token, challengeId }
```

- fonctionne pour `email_verification` et `login_two_factor` ;
- rate limiting par lien/email/IP ;
- l’action template `resendAuthOtp({ challengeId })` retourne un nouveau challenge ;
- l’ancien challenge reste consommable jusqu’à son expiration ou est invalidé à la création du nouveau (règle unique à appliquer).

### 5. Contrat template

`TemplateAuthState` expose :

```ts
type TemplateAuthState = {
  step:
    | "login"
    | "register"
    | "verify_email"
    | "two_factor"
    | "pending_approval"
    | "disabled"
    | "expired"
    | "suspended";
  email?: string | null;
  challengeId?: string | null;
  message?: string | null;
  error?: string | null;
  canResend?: boolean;
  profileFields?: TemplateProfileField[];
};
```

Le template et l’hôte :

- rendent toujours `auth.error` et `auth.message` depuis le contexte, pas uniquement depuis un nœud DOM local ;
- affichent un écran dédié pour `pending_approval`,
  `disabled`, `expired` et `suspended` ;
- proposent « Renvoyer le code » sur `verify_email` et `two_factor` ;
- proposent un retour à la connexion depuis les écrans bloquants ;
- mettent à jour `authState` avant de relancer une erreur pour éviter sa disparition au re-render.

### 6. Starter et portail hôte

Le starter de référence et le portail hôte de secours doivent avoir une parité fonctionnelle :

- inscription avec champs dynamiques du modèle de profil ;
- vérification email ;
- renvoi de code ;
- connexion ;
- 2FA ;
- écran d’attente de validation admin ;
- erreurs visibles et persistantes ;
- retour à la connexion.

Une divergence entre le starter et le portail hôte est considérée comme un défaut de contrat.

### 7. Vérification email par application

La vérification email est propre à chaque application :

- lors de la duplication de credentials d’une application vers une autre, `email_verified_at` doit être remis à `NULL` pour la nouvelle application ;
- seule l’application d’origine conserve sa vérification ;
- les données `registered` de production n’existant pas encore, aucune migration de masse n’est requise en production ;
- sur préprod, les données de test peuvent être réinitialisées ou corrigées explicitement.

### 8. Synchronisation du modèle de profil

Lorsqu’un lien reçoit ou change de `profile_model_id` :

- les `app_users` du lien dont `profile_model_id` est nul sont rattachés au modèle avec sa version ;
- les `profile_data` existants sont conservés ;
- les champs manquants sont complétés lors de la prochaine modification du profil ou de la prochaine inscription ;
- un avertissement est affiché si le modèle change pour des profils existants.

### 9. Tests attendus

- inscription → `verify_email` → email vérifié → `pending_approval` (si validation admin) ;
- connexion d’un compte `pending_approval` → état `pending_approval`, pas d’erreur générique, pas de 2FA ;
- activation admin → connexion → challenge `two_factor` ;
- code expiré → renvoi de code → validation ;
- erreur de connexion rendue visible dans le template et le portail hôte ;
- migration : duplication de credentials entre applications remet `email_verified_at` à `NULL` ;
- rattachement des `app_users` existants au modèle de profil du lien ;
- non-régression des modes `contact`, `anonymous`, `otp`, `internal`.
