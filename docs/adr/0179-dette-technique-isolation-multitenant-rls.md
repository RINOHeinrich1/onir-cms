# ADR 0179 — Dette technique : isolation multi-tenant par RLS en défense en profondeur

- **Statut :** Proposé — en cours d’implémentation (POC RLS sur 9 tables actives en préprod)
- **Date :** 2026-12-15
- **Références :** ADR-0025 (socle multi-tenant), ADR-0033 (identification), ADR-0138 (assistants internes), ADR-0177 (utilisateur inscrit), ADR-0178 (historique template).

## Contexte

L’isolation par organisation d’ONIR-CMS est aujourd’hui **principalement applicative** :

- l’organisation active est résolue depuis la session serveur (`sessions.active_organization_id`) ou depuis un token public (lien, session `app_user`, OTP) ;
- les use-cases et repositories filtrent explicitement par `organization_id`;
- la base apporte des garde-fous structurels (`organization_id NOT NULL`, contraintes d’unicité localisées, clés étrangères composites, index) ;
- certaines vues/fonctions utilisent `current_setting('app.organization_id', true)` et `tenant-transaction.ts` positionne ce contexte pour quelques traitements ;
- `db:verify-tenant` vérifie certains invariants.

Cependant, **aucune politique Row Level Security (RLS) n’est activée** et le pool applicatif se connecte avec un rôle qui n’est pas soumis à un filtrage ligne par ligne.

Conséquence : une requête qui oublierait un filtre `organization_id`, ou un traitement de fond mal scopé, pourrait lire ou modifier les données d’une autre organisation. L’isolation n’a pas de véritable défense en profondeur au niveau PostgreSQL.

## Décision proposée

Marquer la mise en place d’une **isolation RLS en défense en profondeur** comme **dette technique planifiée**, à traiter par étapes et non en bascule globale.

### Principes cibles

1. Conserver le filtrage applicatif explicite (aucun remplacement de la logique existante).
2. Ajouter progressivement des politiques RLS par `organization_id` sur les tables tenant.
3. Utiliser un rôle PostgreSQL applicatif **non propriétaire et non superuser** afin que la RLS s’applique réellement.
4. Positionner `app.organization_id` de façon systématique et **transactionnelle** (`set_config(..., true)`) via un wrapper unique `withTenant(organizationId, fn)` ou un pool dédié par contexte.
5. Garantir un comportement **fail-closed** : sans contexte tenant, aucune ligne tenant n’est accessible.
6. Préserver des parcours plateforme explicites pour les super-admins et les opérations globales (gestion des organisations, invitations globales, sessions) via un rôle ou un mécanisme dédié.

## Pourquoi ne pas l’implémenter maintenant

Le coût principal n’est pas la politique SQL mais la propagation du contexte tenant :

- de nombreux repositories appellent directement `pool.query(...)` ;
- `tenant-transaction.ts` et `set_config('app.organization_id', ...)` ne couvrent pas tous les parcours ;
- les traitements hors requête HTTP (worker standalone, webhooks, imports/exports de bundles, recherches V2, scripts de maintenance) doivent être adaptés ;
- les parcours publics par token (chat, OTP, `app_user`, templates standalone, ressources signées) doivent résoudre l’organisation avant toute requête ;
- les accès super-admin et plateforme doivent rester fonctionnels sans affaiblir la RLS ;
- une activation big-bang présenterait un risque élevé de régression de production.

## Plan indicatif si la dette est traitée

### Phase 1 — Cadrage et POC

- créer un rôle PostgreSQL applicatif non propriétaire ;
- instrumenter un wrapper `withTenant` ;
- activer RLS sur 2–3 tables sensibles ;
- vérifier les comportements fail-closed et les accès croisés.

### Phase 2 — Socle transversal

- généraliser le contexte tenant dans les repositories et transactions ;
- adapter les jobs, webhooks, standalone worker, bundle, recherche et scripts ;
- ajouter des tests d’isolation croisée en CI.

### Phase 3 — Extension progressive

- activer RLS par groupes de tables ;
- traiter les tables plateforme / super-admin séparément ;
- conserver `db:verify-tenant` et les tests d’intégration.

## Conséquences

### Si la dette n’est pas traitée

- risque de fuite inter-tenant en cas d’oubli de filtre applicatif ou de nouveau endpoint ;
- dépendance forte à la revue de code et aux tests ;
- absence de garantie base pour les traitements de fond et SQL ad hoc.

### Si la dette est traitée

- défense en profondeur réelle contre les erreurs de filtrage ;
- meilleure maîtrise des accès croisés ;
- coût d’implémentation et de maintenance plus élevé (contexte tenant, rôle DB, tests).

## Décision

**Proposé** : reconnaître l’absence de RLS comme dette technique et planifier son traitement par phases. Aucune politique RLS n’est ajoutée dans le cadre de cet ADR.


## Architecture cible détaillée (2026-12-18)

### Rôles PostgreSQL

```text
onir_cms
  propriétaire / superuser / BYPASSRLS
  → migrations, DDL, maintenance uniquement

onir_app
  LOGIN, NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOBYPASSRLS, non propriétaire
  → runtime normal, toujours soumis à RLS

onir_platform_admin
  LOGIN, NOSUPERUSER, NOCREATEDB, NOCREATEROLE, BYPASSRLS, non propriétaire
  → opérations plateforme explicitement autorisées uniquement
  → pool séparé, jamais exposé au client
  → audit systématique
```

### Pools et variables d’environnement

```text
DATABASE_URL            → onir_app (runtime normal)
PLATFORM_DATABASE_URL   → onir_platform_admin (actions plateforme)
MIGRATION_DATABASE_URL  → onir_cms (migrations / DDL)
```

Pools :

```text
getPool()          → onir_app
getPlatformPool()  → onir_platform_admin
getMigrationPool() → onir_cms
```

Le pool plateforme n’est utilisé que par des cas d’usage serveur explicites après contrôle de `actor.isSuperAdmin` :

```text
superAdminListOrganizations
superAdminSwitchOrganization
superAdminManageGlobalUsers
superAdminDiagnostics
```

Il ne doit jamais être utilisé par les repositories métier normaux.

### Super-admin : règle d’accès

```text
Super-admin fait une action métier normale
  → onir_app + organisation active → RLS normale

Super-admin fait une action plateforme explicite
  → contrôle serveur isSuperAdmin
  → getPlatformPool()
  → audit obligatoire
```

Un simple flag `users.is_super_admin` ne donne jamais un bypass RLS implicite à tout le runtime. Les administrateurs d’organisation restent toujours confinés à leur organisation.

### Politiques RLS

Tables avec `organization_id` :

```sql
ALTER TABLE ... ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation_<table> ON <table>
  USING (organization_id = current_org_id())
  WITH CHECK (organization_id = current_org_id());
```

Tables enfants sans `organization_id` : politique via `EXISTS` sur la table parente ou ajout d’`organization_id` dénormalisé.

Tables plateforme/système (`organizations`, `users`, `sessions`, `platform_*`, `schema_migrations`, `app_secrets`) : politiques et accès auth/pool plateforme conçus séparément ; `schema_migrations` reste inaccessible à `onir_app`.

### Groupes de migration RLS

```text
Groupe 0 — déjà couvert (POC 9 tables)
  fiches, fiche_collectes, business_views, classification_classes,
  fiche_classification_audit, fiche_field_counters, fiche_field_audit,
  business_view_executions, business_view_build_runs

Groupe 1 — identités / organisations
  organizations, users, sessions, organization_members, organization_invitations,
  platform_email_settings, platform_provisioning_requests

Groupe 2 — projets IA / liens / configuration chatbot
  chat_links, chatbot_configs, chat_link_channels, chat_link_ai_usage,
  chat_link_ai_usage_overrides, chat_link_internal_members, chat_link_operators,
  chat_operator_scopes, chatbot_domains, chatbot_drafts,
  chatbot_standalone_builds, chatbot_standalone_settings

Groupe 3 — conversations
  conversations, chat_messages, conversation_attachments,
  conversation_fiche_instances, conversation_field_analyses,
  conversation_field_values, conversation_incidents, conversation_summaries,
  chat_search_sessions

Groupe 4 — utilisateurs d’application / auth
  app_users, app_user_credentials, app_user_registrations, app_user_sessions,
  app_user_auth_challenges, chat_otp_challenges

Groupe 5 — modèles de fiches / enfants / ressources
  fiche_collecte_versions, fiche_attachments, fiche_chat_links,
  fiche_lifecycle_events, fiche_resources, fiche_classification_audit,
  template_fiche_data_bindings

Groupe 6 — templates
  visual_templates, visual_template_versions, visual_template_assets,
  visual_template_audit, organization_visual_templates, template_param_assets,
  template_data_audit, template_edit_sessions, template_edit_audit_events

Groupe 7 — IA
  ai_providers, ai_provider_models, ai_clusters, ai_provider_grants,
  ai_model_grants, ai_cluster_grants, ai_cluster_members, ai_usage_events,
  organization_ai_settings, organization_ai_budgets,
  organization_ai_allocations, organization_ai_usage_defaults

Groupe 8 — bundles / webhooks / notifications / divers
  chatbot_bundle_*, webhook_endpoints, webhook_deliveries,
  webhook_delivery_attempts, webhook_endpoint_triggers, notification_states,
  api_keys, api_key_audit, app_secrets, app_secret_audit, preview_sessions,
  runtime_cache_revisions
```

### Étapes par groupe

```text
1. inventaire des accès SQL directs et enfants sans organization_id
2. migration RLS + index pour EXISTS
3. adaptation des accès (tenantQuery / withTenantTransaction / withTenant)
4. jobs, workers, webhooks, imports/exports, tokens publics et scripts
5. tests cross-tenant SELECT/INSERT/UPDATE/DELETE + absence de contexte
6. tests super-admin : action plateforme autorisée vs action métier toujours org-scopée
7. vérification check-tenant-rls-coverage + verify-tenant
8. validation préprod puis groupe suivant
```

### Garanties attendues

- aucun rôle métier (`admin`, `marketeur`, `lecteur`, `operateur`, `utilisateur_assistant`) ne bypass RLS ;
- `onir_app` est toujours soumis à RLS ;
- seul `onir_platform_admin` peut lire/écrire cross-organisation, par un chemin serveur explicite et audité ;
- les opérations de migration restent sur `onir_cms` ;
- absence de contexte tenant = fail-closed ;
- la production n’est basculée qu’après validation complète du groupe et des parcours.
