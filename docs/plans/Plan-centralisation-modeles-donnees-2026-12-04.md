# Plan — Centralisation des modèles dans /donnees

1. Créer `/donnees/modeles/nouveau`.
2. Créer `/donnees/[key]/parametres`.
3. Rediriger les anciennes routes `/fiches-collecte`.
4. Mettre à jour les liens de configuration et de création.
5. Rediriger après création/modification vers `/donnees/{modelKey}`.
6. Vérifier les permissions et les redirections.
7. Lint, typecheck, tests, build.
