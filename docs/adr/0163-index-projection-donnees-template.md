# 0163. Index de projection pour les données de template

- **Statut** : Proposé
- **Date** : 2026-12-06
- **Référence** : ADR-0161, ADR-0162

## Contexte

Certains contrats de template demandent un champ `index` entier pour ordonner
des éléments d’une collection, par exemple les pages d’un livre Immersive.

Ce champ ne représente pas une donnée métier stable. Il représente la position
de l’élément dans le tableau projeté.

Ajouter une séquence PostgreSQL ou un champ auto-incrémenté serait inadapté :

- les valeurs dépendent de l’environnement ;
- les suppressions créent des trous ;
- l’ordre peut changer ;
- l’import/export ne serait pas portable ;
- une fiche peut être réutilisée dans plusieurs contextes.

## Décision

Ajouter une métadonnée de mapping :

```ts
{ "kind": "meta", "key": "index" }
```

### Règles

- `meta:index` n’est autorisé que si la cible est un entier ;
- uniquement pour un élément de tableau ;
- la valeur est la position de l’élément dans le tableau projeté ;
- l’index commence à `0` ;
- il est calculé après filtrage et ordre déterministe du reader ;
- il n’est jamais stocké en base ;
- aucune migration SQL ;
- aucun auto-increment.

### Identité

```text
meta:id    → identifiant stable de la fiche
meta:index → position dans le tableau
```

`meta:index` ne doit jamais être utilisé comme identité.

### UI

Pour une cible `integer`, proposer :

```text
Index de la ligne
```

En plus des champs `number`.

Pour une cible texte ou objet, ne pas proposer cette option.

## Conséquences

- extension du type `FicheMappingNode.meta.key` ;
- compilation stricte pour les cibles entières ;
- projection avec index d’élément ;
- éditeur visuel enrichi ;
- tests d’index racine et imbriqué ;
- aucun changement de stockage ni de contrat de template.

## Hors périmètre

- auto-increment PostgreSQL ;
- champ `position` métier ;
- réordonnancement manuel des fiches ;
- index global stable entre requêtes.
