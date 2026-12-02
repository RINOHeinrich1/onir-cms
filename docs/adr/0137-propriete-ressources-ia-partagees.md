# 0137. Propriété des ressources IA partagées et administration en lecture seule

- **Statut** : Proposé
- **Date** : 2026-12-02
- **Référence** : ADR-0025, ADR-0065, ADR-0066, ADR-0077.

## Contexte

Le catalogue IA est partagé entre organisations :

- `ai_provider_grants` autorise l’usage d’un fournisseur et de ses modèles ;
- `ai_model_grants` autorise l’usage d’un modèle précis ;
- `ai_cluster_grants` autorise l’usage d’un cluster comme cible d’exécution.

Une ressource reste toutefois **possédée** par son organisation d’origine
(`ai_providers.organization_id`, `ai_clusters.organization_id`). Les grants ne
copient ni la ressource, ni ses secrets.

Les listes de configuration retournent volontairement les ressources possédées
**et** partagées. En revanche, l’interface affichait les actions
`Modifier` / `Supprimer` / `Archiver` dès que l’acteur possédait `ai:manage`,
sans tenir compte de la propriété réelle. Une organisation bénéficiaire voyait
donc des actions sur des ressources appartenant au super-admin.

## Décision

### Principe

```text
grant        = droit d’usage
propriété    = droit d’administration
```

Une organisation bénéficiaire peut :

- voir la ressource partagée ;
- la sélectionner comme fournisseur, modèle ou cluster ;
- l’utiliser dans les défauts, les liens et les clusters ;
- tester la connectivité d’un fournisseur partagé.

Elle ne peut jamais :

- modifier ou supprimer un fournisseur partagé ;
- archiver un fournisseur partagé ;
- gérer les modèles d’un fournisseur partagé ;
- modifier ou supprimer un cluster partagé.

### Interface

Chaque écran compare `resource.organizationId` à l’organisation active :

- ressource possédée : actions d’administration visibles ;
- ressource partagée : badge `Partagé`, aucune action de mutation.

Le bouton `Tester` d’un fournisseur reste disponible pour diagnostiquer une
ressource partagée. Le bouton `Modèles` est masqué : la gestion des modèles est
réservée au propriétaire.

### Backend

La propriété est vérifiée **explicitement** dans les use-cases avant toute
écriture, avant les contrôles d’usage :

```text
resource.organizationId === activeOrganizationId
```

Sinon : `403` avec un message indiquant que la ressource est partagée en
lecture seule.

Le filtre SQL `WHERE organization_id = ...` reste conservé comme défense en
profondeur, mais il n’est plus la seule protection.

### Super-admin

Le super-admin conserve tous les droits RBAC, mais ses écritures restent
limitées à l’organisation active. Pour administrer la ressource d’une autre
organisation, il change d’organisation active ou utilise un endpoint
plateforme. Aucun endpoint d’organisation ne doit permettre une mutation
inter-organisations implicite.

### Profils de limites

Les profils de limites restent le canal de partage administré par le
super-admin. Ils créent des grants avec `managed_by_profile_id`, appliquent les
allocations et les défauts, mais ne transfèrent pas la propriété des ressources.

## Conséquences

- Les organisations bénéficiaires ne voient plus d’actions impossibles.
- Les tentatives directes sur une ressource partagée renvoient `403`, pas
  `404`.
- La protection ne dépend plus uniquement du repository.
- Les tests doivent couvrir fournisseur et cluster partagés.
- Aucun changement de schéma ni de règle de grant n’est nécessaire.

## Tests

- une organisation propriétaire peut modifier/supprimer sa ressource ;
- une organisation bénéficiaire ne peut pas modifier un fournisseur partagé ;
- une organisation bénéficiaire ne peut pas archiver un fournisseur partagé ;
- une organisation bénéficiaire ne peut pas modifier un cluster partagé ;
- une organisation bénéficiaire ne peut pas supprimer un cluster partagé ;
- l’interface masque les actions de mutation sur les ressources partagées ;
- l’interface conserve la sélection et l’usage des ressources partagées.

## Non-objectifs

- Changer le modèle de grants.
- Copier les secrets d’une organisation à une autre.
- Autoriser la suppression d’un grant par l’organisation bénéficiaire.
- Faire du super-admin un propriétaire implicite de toutes les ressources.
