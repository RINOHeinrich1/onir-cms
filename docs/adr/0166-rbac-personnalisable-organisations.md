# ADR 0166 — RBAC personnalisable par organisation

## Statut

Accepté — mise en œuvre à planifier.

## Contexte

ADR-0005 centralise les rôles dans une matrice statique `can(role, action)`.
Les rôles sont un enum fixe (`admin`, `marketeur`, `lecteur`, `operateur`,
`utilisateur_assistant`) et les permissions sont des constantes de code.

Ce modèle est sûr et simple, mais il ne répond plus aux besoins :

- chaque nouvelle fonctionnalité impose de choisir un rôle fixe et de modifier
  la matrice ;
- les organisations ont des métiers et des découpages différents ;
- les combinaisons de rôles se multiplient ;
- les contrôles de rôle commencent à se disperser dans les routes et les
  composants ;
- les administrateurs d'organisation ne peuvent pas déléguer finement les
  accès.

Les permissions, elles, doivent rester connues et contrôlées par le code :
une permission qui n'est vérifiée nulle part est une fausse permission.

## Décision

### 1. Catalogue de permissions global et contrôlé

Les permissions sont définies par le code et synchronisées en base :

- clé stable `resource:action` ;
- domaine fonctionnel ;
- libellé et description ;
- portée `platform` ou `organization` ;
- niveau de risque éventuel.

Les organisations ne peuvent pas créer de nouvelles clés de permission.
Le super-admin peut consulter le catalogue et gérer ses métadonnées d'affichage,
mais l'ajout d'une permission reste une décision de développement.

### 2. Rôles personnalisables

Un rôle est un ensemble nommé de permissions.

Deux catégories :

- **rôles système** : issus de la matrice actuelle, non modifiables, clonables ;
- **rôles personnalisés** : créés et modifiés par une organisation.

Un membre peut porter plusieurs rôles ; les permissions effectives sont
l'union des permissions de ses rôles.

Les rôles système par défaut sont :

```text
admin
marketeur
lecteur
operateur
utilisateur_assistant
```

### 3. Portée des rôles

- `roles.organization_id IS NULL` : rôle système global ;
- `roles.organization_id = X` : rôle propre à l'organisation X.

Une organisation ne voit et ne manipule que ses rôles et les rôles système en
lecture seule.

### 4. Autorisations de gestion

- **Super-admin** : gère le catalogue, les rôles système et toutes les
  organisations ; contourne les restrictions d'organisation.
- **Admin d'organisation** : crée, modifie, supprime et attribue uniquement les
  rôles personnalisés de son organisation ; ne peut pas modifier un rôle
  système ; ne peut pas attribuer une permission de portée `platform`.
- Un admin d'organisation ne peut pas supprimer le dernier membre portant le
  rôle admin de son organisation.
- Un rôle encore attribué ne peut pas être supprimé sans réaffectation.

### 5. Résolution centrale

L'acteur expose ses permissions effectives :

```ts
type Actor = {
  userId: string;
  organizationId: string | null;
  isSuperAdmin: boolean;
  permissions: ReadonlySet<PermissionKey>;
};
```

Un point unique vérifie les accès :

```ts
authorize(actor, "links:update");
```

Les contrôles `role === "admin"` sont remplacés progressivement. La navigation,
les pages, les APIs et les composants utilisent les permissions de l'acteur,
jamais son nom de rôle.

### 6. Cache et invalidation

Les permissions sont résolues avec la session. Toute modification d'un rôle,
d'une attribution ou d'un rôle système invalide le cache concerné.

Le cache doit rester borné et ne jamais être la source de vérité.

### 7. UI centralisée

Une page « Rôles et permissions » permet :

- lister les rôles système et personnalisés ;
- dupliquer un rôle système ;
- créer/modifier/supprimer un rôle personnalisé ;
- cocher les permissions par domaine ;
- rechercher et filtrer ;
- voir le nombre de membres affectés ;
- assigner un ou plusieurs rôles à un membre.

Les permissions sont présentées avec un libellé métier, pas uniquement leur clé
technique.

### 8. Audit

Toute création, modification, suppression ou attribution de rôle est auditée :

- acteur ;
- organisation ;
- rôle ;
- permissions ajoutées/retirées ;
- date.

### 9. Migration

1. Ajouter `permissions`, `roles`, `role_permissions`,
   `organization_member_roles`.
2. Seeder le catalogue depuis les actions de code.
3. Seeder les rôles système depuis la matrice actuelle.
4. Associer chaque membre à son rôle système équivalent.
5. Introduire un adaptateur temporaire `ancien rôle → rôle système`.
6. Basculer les contrôles vers `authorize`.
7. Retirer la matrice statique et l'enum lorsque plus aucun code ne les utilise.

Le champ historique `organization_members.role` reste en lecture pendant la
transition, puis devient obsolète.

### 10. Périmètre

Cette ADR couvre l'autorisation d'actions dans le panneau.

Ne sont pas couverts :

- les règles par ressource ou par ligne (ABAC) ;
- les scopes des jetons d'API publique ;
- les permissions runtime des visiteurs d'un lien ;
- les permissions de templates eux-mêmes.

Ces mécanismes restent séparés.

## Conséquences

### Positives

- plus besoin d'ajouter un rôle fixe à chaque fonctionnalité ;
- personnalisation par organisation ;
- centralisation de la logique et de l'UI ;
- meilleure délégation ;
- audit des changements d'accès ;
- base saine pour de futures permissions par ressource.

### Négatives et risques

- risque d'escalade de privilèges si les portées sont mal contrôlées ;
- cache de session à invalider correctement ;
- tests de sécurité plus nombreux ;
- UI potentiellement complexe si le catalogue devient trop fin ;
- nécessité de garder le catalogue de permissions aligné avec le code ;
- migration des rôles existants à ne pas interrompre.

## Alternatives écartées

- **Rester sur la matrice statique** : sûr mais rigide et de plus en plus
  coûteux à faire évoluer.
- **CRUD libre des permissions par organisation** : permissions décoratives et
  risque de divergence avec le code.
- **Rôles entièrement libres sans rôles système** : perte des comportements de
  base et migration difficile.
- **Permissions stockées en JSON dans le membre** : moins lisible, plus difficile
  à auditer et à requêter.

## Mise en œuvre

```text
Phase 1 — socle : tables, seed, résolveur, adaptateur, tests de parité
Phase 2 — API et UI de gestion des rôles et attributions
Phase 3 — migration des contrôles, retrait de la matrice statique, audit complet
```
