# ADR 0180 — Isolation complète des profils, comptes et inscriptions par application

- **Statut :** Accepté — à implémenter
- **Date :** 2026-12-15
- **Références :** ADR-0025 (multi-tenant), ADR-0049 (modèles de fiches), ADR-0177 (utilisateur inscrit), ADR-0178 (historique template), ADR-0179 (RLS, dette).
- **Modifie :** ADR-0177 sur la portée de `app_users` et `app_user_credentials` (les inscriptions et sessions par application sont conservées).

## Contexte

L’implémentation initiale du mode `utilisateur inscrit` (ADR-0177) repose sur trois tables distinctes :

```text
app_users               = profil / contact de la personne dans l’organisation
app_user_credentials    = compte d’authentification (email, mot de passe, 2FA)
app_user_registrations  = inscription / autorisation d’accès à un chat_link
```

Aujourd’hui :

- `app_users` est partagé au niveau organisation ;
- `app_user_credentials` est unique par `(organization_id, email_normalized)` ;
- `app_user_registrations` est déjà scopé par `link_id` ;
- les sessions et challenges sont déjà scopés par `link_id`.

Cette conception crée une interdépendance entre applications d’une même organisation : un email existant sur l’application A empêche ou partage le compte de l’application B, et un profil `app_user` peut être partagé implicitement.

La vision produit retenue est différente : **chaque application est une bulle indépendante**. Deux applications de la même organisation ne se connaissent pas fonctionnellement. Le même email peut exister dans plusieurs applications sous forme de profils et de comptes distincts.

Par ailleurs, les applications ont des besoins de profils différents (champ âge pour l’une, entreprise pour l’autre). Le profil ne doit pas être un JSONB libre mais un **modèle de fiches** existant, choisi par l’application et utilisé pour valider et stocker les données du profil.

## Décision

### 1. Périmètre d’isolation

Pour le moment :

```text
application = chat_link
```

La clé d’isolation fonctionnelle des données liées aux utilisateurs finaux devient :

```text
(organization_id, link_id)
```

Sont scopés par application :

- `app_users` ;
- `app_user_credentials` ;
- `app_user_registrations` ;
- `app_user_sessions` ;
- `app_user_auth_challenges` ;
- conversations, fiches et historique rattachés à un `app_user`.

L’organisation reste le périmètre de tenant global. L’admin de l’organisation peut gérer chaque application séparément, mais aucune logique d’une application ne lit ni ne modifie les profils ou comptes d’une autre application.

### 2. `app_users` devient un profil propre à l’application

```text
app_users
- id uuid primary key
- organization_id uuid not null
- link_id uuid not null references chat_links(id) on delete cascade
- email_normalized text not null
- profile_model_id uuid null references fiche_collectes(id)
- profile_model_version integer null
- profile_data jsonb not null default '{}'
- created_at timestamptz not null
- updated_at timestamptz not null
- unique (organization_id, link_id, email_normalized)
```

- `email_normalized` reste un champ système d’identité, séparé du modèle de profil.
- Le même email peut exister dans deux applications différentes de la même organisation : ce sont deux `app_users` distincts.
- Un `app_user` n’appartient qu’à un seul `link_id`.
- La suppression d’une application supprime ses profils, comptes et inscriptions (cascade), sans toucher aux autres applications.

### 3. Modèle de profil basé sur un modèle de fiches

- L’application choisit son modèle de fiches de profil via :

```text
chat_links.profile_model_id uuid references fiche_collectes(id)
```

- Un modèle de fiches ne peut pas être utilisé comme modèle de profil par deux applications de la même organisation :

```text
unique (organization_id, profile_model_id) where profile_model_id is not null
```

- Une tentative de réutilisation par une autre application produit une erreur explicite côté API et côté UI.
- Le modèle de fiches peut rester utilisable comme modèle de fiches métier classique ; l’unicité ne porte que sur son rôle de **modèle de profil d’application**.
- Le modèle de fiches définit les champs personnalisés du profil (nom, âge, entreprise, téléphone, etc.). L’email de connexion reste hors du modèle.
- `profile_data` est un JSONB validé par la définition du modèle de fiches.
- Les valeurs ne sont pas stockées dans la table `fiches` (fiches métier de conversation) afin de ne pas mélanger profils, collecte, retrieval, webhooks et exports.

### 4. Évolution du modèle de profil

- La modification d’un modèle de fiches utilisé comme modèle de profil affiche un **avertissement** et demande une **confirmation explicite**.
- Les profils existants ne sont pas migrés automatiquement dans un premier temps.
- Chaque profil conserve `profile_model_version` pour connaître la version du modèle avec laquelle il a été enregistré.
- Les champs ajoutés sont complétés à la prochaine modification du profil.
- Les champs supprimés ne sont plus affichés dans le formulaire ; les valeurs JSON existantes peuvent rester techniquement en base jusqu’à réécriture.

### 5. `app_user_credentials` devient un compte d’authentification par application

```text
app_user_credentials
- app_user_id uuid primary key references app_users(id) on delete cascade
- organization_id uuid not null
- link_id uuid not null references chat_links(id) on delete cascade
- email_normalized text not null
- password_hash text not null
- email_verified_at timestamptz null
- failed_attempts integer not null default 0
- locked_until timestamptz null
- created_at timestamptz not null
- updated_at timestamptz not null
- unique (organization_id, link_id, email_normalized)
```

- Mot de passe, vérification email, 2FA, compteur d’échecs et verrouillage sont propres à l’application.
- S’inscrire sur l’application B avec le même email qu’une application A crée un nouveau compte d’authentification pour B.
- Le mot de passe de A n’est pas réutilisé automatiquement pour B.

### 6. `app_user_registrations`, sessions et challenges

`app_user_registrations` reste par `(organization_id, link_id, app_user_id)` avec :

- `active` ;
- `expires_at` (illimité par défaut) ;
- `deactivated_at` ;
- `source` / `created_by`.

Les sessions (`app_user_sessions`) et challenges (`app_user_auth_challenges`) sont confirmés comme strictement scopés par :

```text
organization_id, link_id, app_user_id
```

Les règles existantes restent applicables par application :

- validation admin configurable (`registration_requires_approval`, désactivée par défaut) ;
- 2FA configurable (`registration_two_factor_required`, désactivée par défaut). Le repli historique sans SMTP est remplacé par [ADR-0197 §5](0197-espace-compte-utilisateur-inscrit.md) : fail closed et préférence personnelle strictement par application ; activation obligatoire révoque les sessions de ce lien ;
- suspension/désactivation/expiration → sessions révoquées, messages bloqués, historique conservé ;
- réactivation → connexion et historique de nouveau accessibles ;
- historique `registered` limité aux conversations créées en mode `registered` (ADR-0178, option B).

### 7. Aucune catégorie legacy pour les profils existants

Les `app_users` existants (créés par `contact`, `otp`, import ou manuellement) ne sont pas conservés dans une catégorie `legacy`.

Règles de migration des données existantes :

1. déterminer les applications d’un `app_user` à partir des conversations, fiches, inscriptions et de son `link_id` d’origine ;
2. si une seule application est identifiée → rattacher le profil à ce `link_id` ;
3. si plusieurs applications sont identifiées → dupliquer le profil par application et remapper les conversations/fiches vers le bon `app_user_id` ;
4. si aucune application fiable n’est identifiable → supprimer le profil après vérification qu’il n’est plus référencé (ou détacher les références selon la règle de migration retenue) ;
5. aucun compte `registered` n’existe en production aujourd’hui : la migration des credentials/registrations `registered` n’est donc pas nécessaire en production (les données de test préprod sont réinitialisées).

### 8. Règles d’accès et contrats

- Toutes les recherches d’un `app_user` par email se font désormais avec `(organization_id, link_id, email_normalized)`.
- Aucune API ne doit exposer ou accepter un `appUserId` sans vérifier le `link_id` de l’application courante.
- Le template ne voit que le modèle de profil et les données de profil de l’application courante.
- Le formulaire d’inscription/connexion d’une application ne peut lire ni utiliser les profils d’une autre application.
- L’admin de l’organisation peut basculer d’une application à l’autre pour gérer séparément profils, inscriptions et comptes ; aucun écran ne mélange les profils de deux applications.
- Les modes `contact`, `anonymous`, `otp` et `internal` restent compatibles ; `contact` et `otp` créent ou rattachent un `app_user` scopé au `link_id` courant.
- L’historique, les fiches et les conversations restent scopés par `organization_id` + `link_id`.

## Conséquences

### Positives

- Isolation fonctionnelle complète entre applications d’une même organisation.
- Un email peut participer à plusieurs applications avec des profils, mots de passe, 2FA et statuts indépendants.
- Profils flexibles définis par les modèles de fiches existants, avec validation et versionnement.
- Suppression simple d’une application sans impact sur les autres.
- Aucune déduplication implicite ou fuite de profil entre applications.

### Négatives / contraintes

- Changement structurel de `app_users` et `app_user_credentials`.
- Migration nécessaire des contacts existants et remappage des conversations/fiches.
- Tous les repositories et use-cases `app-users` doivent prendre `link_id` en paramètre.
- Les écrans d’administration doivent devenir explicitement applicatifs.
- Les modèles de fiches de profil deviennent une ressource liée à une application (unicité par organisation).
- Les tests d’isolation croisée entre applications deviennent obligatoires.

## Plan de migration indicatif

1. **Audit des données existantes** : compter les `app_users` par application déductible, les profils multi-applications, les profils orphelins, les références `conversations` et `fiches`.
2. **Migration additive** :
   - ajouter `profile_model_id` sur `chat_links` avec contrainte d’unicité partielle ;
   - ajouter `link_id`, `profile_model_id`, `profile_model_version`, `profile_data` sur `app_users` ;
   - ajouter `link_id` sur `app_user_credentials` ;
   - créer/ajuster les index et contraintes d’unicité par application.
3. **Backfill** : rattacher/dupliquer les `app_users` par application et remapper les références ; supprimer les profils orphelins non référencés.
4. **Contraintes finales** : `link_id NOT NULL` sur les tables concernées, clés étrangères et unicité `(organization_id, link_id, email_normalized)`.
5. **Code** : repositories, use-cases, APIs, admin, templates, standalone, tests.
6. **Validation** : migration testée sur copie préprod/prod, puis préprod avant production.

## Tests attendus

- Même email dans deux applications → deux `app_users`, deux credentials, deux inscriptions indépendantes.
- Un compte actif dans A ne permet pas de se connecter dans B.
- Un profil de A n’est jamais visible dans B (admin applicatif, template, API).
- Un modèle de fiches déjà utilisé comme profil par A est refusé pour B.
- Modification d’un modèle de profil : avertissement + confirmation, pas de migration automatique.
- Migration : profil mono-application conservé, profil multi-applications dupliqué et références remappées, profil orphelin supprimé.
- Historique `registered` et option B inchangés.
- Modes `contact`, `anonymous`, `otp`, `internal` non régressés.
