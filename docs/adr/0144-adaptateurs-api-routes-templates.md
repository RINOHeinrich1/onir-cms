# 0144. Adaptateurs APIs, routes et templates

- **Statut** : Proposé
- **Date** : 2026-12-03
- **Référence** : ADR-0140, ADR-0143.

## Contexte

Les routes, APIs publiques et contrats templates existants sont consommés par
des utilisateurs et des intégrations. La migration ne doit pas les casser.

## Décision

Conserver pendant la transition :

- `/api/connaissances`, `/api/medias` ;
- `/api/v1/connaissances`, `/api/v1/medias` ;
- les pages `/connaissances`, `/medias` ;
- les routes templates `/l`, `/embed`, `/apercu`, `/agent-beta` ;
- `ConnaissanceRef`, les blocs média et les data bindings.

Les adaptateurs traduisent les identifiants et contrats historiques vers les
fiches des modèles par défaut.

Les contrats templates restent compatibles. Aucun template existant n'est
obligé de changer.

## Conséquences

- Couche d'adaptation temporaire explicite.
- Les nouvelles fonctionnalités peuvent utiliser les fiches directement.
- La suppression des adaptateurs fera l'objet d'une décision séparée.
