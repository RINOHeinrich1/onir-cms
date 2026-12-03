# 0146. Runtime conversation unifié autour des modèles de fiches

- **Statut** : Proposé
- **Date** : 2026-12-03
- **Référence** : ADR-0140, ADR-0141, ADR-0142.

## Contexte

Le runtime connaît encore trois sources distinctes : connaissances, médias et
fiches. L'objectif est de raisonner en modèles de fiches, tout en conservant
les adaptateurs historiques.

## Décision

- Le plan d'intention et les sources raisonnent sur des modèles de fiches.
- Chaque modèle fournit une stratégie de récupération.
- Les anciennes configurations `sources.connaissances` et `sources.medias`
  sont converties en sources de modèles par adaptateur.
- Les caches runtime sont indexés par modèle, pas par type historique.
- Les références exposées aux templates restent compatibles.
- Les citations et blocs média restent disponibles.

## Conséquences

- Le runtime doit être testé avec les trois stratégies.
- Les budgets de contexte et les limites de candidats sont configurables par
  modèle.
- Les anciens comportements restent observables via les adaptateurs.
