# Recette 50 scénarios — vues métier (préprod)

- Date : 2026-12-22
- Compte temporaire : `recette-50-1797942844@example.com` (mot de passe stocké hors dépôt dans `/tmp/opencode/recette50_pass`)
- 50 vues temporaires créées en préprod, préfixées `RECETTE-S01` à `RECETTE-S50`, conservées à la demande du demandeur.
- Les vues sont des clones de la vue `80da461f-db60-4437-925c-5999ef4c971b` avec titres, questions et spécifications de visualisation variés (table, metric, bar, line, pie, donut, scatter, histogram).

## Test navigateur réel Playwright

Scénario exécuté : `tests/e2e/recette-50.spec.ts` (base locale préprod `http://127.0.0.1:3200`).

Résultat : **1 passed**.

Vérifié :
- login UI avec le compte temporaire ;
- `/donnees?onglet=vues` affiche `RECETTE-S01` ;
- ouverture de `/donnees/vues-metier/<id>` ;
- affichage du formulaire `Paramètres de l’analyse` ;
- saisie du filtre `Recherche sur le nom = chaise` ;
- clic `Exécuter l’analyse` : aucune erreur 500, message `Aucune ligne ne correspond à ce calcul.`

## Incohérences / limites observées

1. **Vue existante non recompilée avec ADR-0195** : la vue de base `80da...` (et donc ses clones) contient un `compiled_sql` historiquement stocké avec les anciens prédicats `AND field = $param` sans `($param IS NULL OR ...)`. Le correctif compilateur ADR-0195 s’applique aux nouvelles compilations ; une recompilation des vues existantes sera nécessaire pour que le comportement null-safe soit actif partout.
2. **Résultat vide non concluant** : avec `nom=chaise`, l’UI retourne « Aucune ligne… ». Sans jeu de données de référence contenant `chaise`, ce résultat ne permet pas de distinguer absence de données et défaut de filtre. Un jeu de données de recette contrôlé est nécessaire.
3. **Clones non équivalents à 50 scénarios métier distincts** : les 50 vues partagent le même plan et le même SQL de base (mêmes champs produits). Les scénarios templates, assistants IA, fiches 360, sécurité cross-tenant et multi-sources ne sont pas couverts par ces seules vues clonées.
4. **Visualisations non toutes validées** : les specs `metric`, `line`, `pie`, `donut`, `scatter`, `histogram` ont été posées sur les clones, mais plusieurs peuvent retomber en table selon la forme du résultat (metric exige 1 ligne, line exige une date, pie ≤ 8 lignes, etc.). Non testées individuellement via Playwright.
5. **Base de test partagée** : les 50 vues et le compte temporaire sont conservés en préprod ; aucun nettoyage effectué conformément à la consigne.
6. **Scénarios restants à exécuter** : 49 scénarios sur 50 restent à dérouler réellement; le test Playwright S01 a servi de premier smoke test.

## État des scénarios

- S01 : smoke Playwright exécuté (UI + formulaire + exécution), résultat vide à qualifier.
- S02–S50 : vues temporaires créées et visibles, mais scénarios fonctionnels non exécutés individuellement.
