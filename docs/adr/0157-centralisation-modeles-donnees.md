# 0157. Centralisation de la gestion des modèles dans `/donnees`

- **Statut** : Proposé
- **Date** : 2026-12-04
- **Référence** : ADR-0140, ADR-0146, ADR-0155

## Contexte

`/donnees` est devenu le point d’entrée des modèles et des fiches. La création
d’un modèle redirige encore vers `/fiches-collecte`, et la configuration d’un
modèle reste sur `/fiches-collecte/[id]`.

Cette séparation entretient deux interfaces concurrentes pour une même
responsabilité.

## Décision

1. La configuration d’un modèle est déplacée vers :
   ```text
   /donnees/{modelKey}/parametres
   ```
2. La création d’un modèle est déplacée vers :
   ```text
   /donnees/modeles/nouveau
   ```
3. Après création ou modification, l’utilisateur est redirigé vers :
   ```text
   /donnees/{modelKey}
   ```
4. Les anciennes routes restent compatibles par redirection :
   - `/fiches-collecte` → `/donnees` ;
   - `/fiches-collecte/nouveau` → `/donnees/modeles/nouveau` ;
   - `/fiches-collecte/[id]` → `/donnees/{modelKey}/parametres`.
5. Les liens « configuration » des cartes de modèles pointent vers
   `/donnees/{modelKey}/parametres`.
6. Les APIs `/api/fiches-collecte` restent inchangées.
7. Aucune suppression physique immédiate de `/fiches-collecte` :
   elle devient une couche de compatibilité.

## Conséquences

- Nouvelle route serveur pour la configuration.
- Nouvelle route de création.
- Redirections legacy.
- Mise à jour des liens dashboard et chatbot.
- Aucun changement de modèle de données, d’API ou de permissions.
- Aucune migration SQL.

## Hors périmètre

- Suppression des pages legacy.
- Refonte complète du formulaire de modèle.
- Modification des règles de configuration.
