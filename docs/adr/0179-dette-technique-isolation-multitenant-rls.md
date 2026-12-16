# ADR 0179 — Dette technique : isolation multi-tenant par RLS en défense en profondeur

- **Statut :** Proposé — dette technique, non implémenté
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
