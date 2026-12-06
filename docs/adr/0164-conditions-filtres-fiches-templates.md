# ADR 0164 — Conditions déclaratives des données de fiches

## Statut

Accepté (lot 08.E).

## Contexte

Le mapping projette les fiches d'un modèle vers un contrat de template. Certains
contrats doivent ne recevoir qu'un sous-ensemble : livres publiés, pages d'une
langue, éléments actifs. Exposer du SQL libre recréerait la surface de risque du
runtime historique. Exposer uniquement un JSON technique rendrait la
configuration incompréhensible.

## Décision

Un binding `fiche_model` porte une liste ordonnée de conditions racine, toutes
combinées par `AND` dans cette première version.

```json
{
  "field": "statut",
  "operator": "eq",
  "value": "publié"
}
```

Opérateurs supportés : `eq`, `neq`, `contains`, `startsWith`, `gt`, `gte`,
`lt`, `lte`, `empty`, `notEmpty`. Les champs sont validés contre le modèle
racine ; aucun champ libre ni fragment SQL n'est accepté. Les conditions sont
compilées en prédicats JSONB paramétrés dans la lecture.

L'interface utilise un constructeur `Champ → Opérateur → Valeur`, avec
sélection du champ, opérateurs compatibles avec le type, valeur adaptée et
suppression de ligne. Le JSON reste un mode avancé, jamais le parcours normal.

## Conséquences

- filtre avant projection, donc `maxRows` s'applique au résultat filtré ;
- aperçu et publication partagent les mêmes conditions ;
- `AND` uniquement en phase 1 ; groupes `ET/OU` et conditions sur sous-fiches
  restent des extensions ;
- les conditions sont stockées dans `template_fiche_data_bindings.conditions`
  (migration `0121`) ;
- aucune donnée n'est filtrée côté navigateur.

## Complément de stabilisation (06 décembre 2026)

La projection recompile les conditions du binding contre le modèle racine et
les transmet au port de lecture. Le filtre SQL intervient avant le LIMIT, pour
l'aperçu, le chargement public et la revalidation des ressources signées. Une
condition invalide échoue sans repli sur une lecture non filtrée. Les opérateurs
existants et leurs sémantiques ne sont pas redéfinis par ce correctif.
