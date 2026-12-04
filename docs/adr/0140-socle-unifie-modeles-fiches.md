# 0140. Socle unifié des modèles de fiches

- **Statut** : Proposé
- **Date** : 2026-12-03
- **Référence** : ADR-0049, ADR-0055, ADR-0067, ADR-0025.

## Contexte

Les connaissances, photos et liens sont aujourd'hui trois objets séparés.
Ils partagent pourtant le même besoin : stocker des valeurs structurées,
les rattacher à une organisation, les scoper à des chatbots et les exposer
au runtime selon une stratégie de récupération.

Les fiches de collecte fournissent déjà un modèle versionné avec des champs,
des statuts et des formulaires. La duplication de concepts entre les trois
sources et les fiches rend l'architecture difficile à maintenir.

## Décision

### Modèle

Une **fiche** est une instance d'un **modèle de fiches**.

```text
FicheModel
  id, organizationId, key, label
  fields[]
  statuses[]
  retrieval
  chatLinkIds[]
  version
  isDefault, locked

Fiche
  id, organizationId, modelId
  data
  chatLinkIds[] (override temporaire)
  archivee
  createdAt
```

Les champs sont ceux du schéma de fiche existant. Les statuts sont ceux de
fiche-status. Le modèle est versionné ; une fiche conserve la version de
définition utilisée.

### Modèles par défaut

Trois modèles par défaut sont créés par organisation :

- `connaissances` : titre, contenu ;
- `photos` : libelle, description, fichier ;
- `liens` : libelle, description, url.

Ils sont **non modifiables** dans un premier temps (`locked = true`).
Pour personnaliser, l'utilisateur duplique le modèle.

### Portée

La portée principale est portée par le modèle :

```text
FicheModel.chatLinkIds
```

Pendant la migration, une fiche peut conserver un override :

```text
Fiche.chatLinkIds
```

Le runtime applique l'override s'il existe, sinon la portée du modèle. Cela
préserve les droits existants sans autoriser d'élargissement silencieux.

### Alimentation et collection

L'alimentation et la collection utilisent le même modèle et le même formulaire.
Les écrans Connaissances, Photos et Liens deviennent des vues filtrées sur les
modèles par défaut, ou des adaptateurs vers ceux-ci.

### IA

Les brouillons IA continuent de produire des candidats `titre` / `contenu`.
L'adaptateur les écrit comme fiches du modèle `connaissances`.

## Conséquences

- Nouveau modèle de données et migration des objets existants.
- Conservation des identifiants legacy.
- Conservation temporaire des APIs et contrats historiques.
- Les modèles par défaut ne peuvent pas être modifiés directement.
- Les fiches restent éditables.
- Les routes templates existantes restent disponibles.

## Hors périmètre

- Suppression immédiate des anciennes routes.
- Modification des modèles par défaut.
- Migration des portées sans audit préalable.
