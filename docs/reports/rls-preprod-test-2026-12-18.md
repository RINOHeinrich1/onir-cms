# Rapport de tests — RLS multi-tenant (préprod)

Date : 2026-12-18
Périmètre : parties modifiées pour l’isolation RLS des données.

## Environnement
- Base préprod PostgreSQL
- Rôle runtime : `onir_app` (`NOSUPERUSER`, `NOBYPASSRLS`, non propriétaire)
- Rôle migration : `onir_cms` (owner)
- Tables RLS actives : `fiches`, `fiche_collectes`, `business_views`, `classification_classes`, `fiche_classification_audit`, `fiche_field_counters`, `fiche_field_audit`, `business_view_executions`, `business_view_build_runs`

## Tests effectués
1. `scripts/verify-tenant-rls-poc.ts` : SELECT/UPDATE/DELETE/INSERT cross-tenant et absence de contexte.
2. Script runtime avec `onir_app` :
   - `current_user` = `onir_app`
   - requête brute sans contexte sur `fiches` = 0
   - avec contexte org A : 222 fiches
   - lecture cross-tenant org B avec contexte org A : 0
   - repositories `fiche_collectes` (17), `fiches` (222), `business_views` (10), `classification_classes` (8)
3. Moteur local avec IA réelle et exécuteur read-only sur préprod :
   - liste produits : OK
   - produits prix < 100000 : OK (2 tentatives, 5 lignes, visualisation bar)
   - comptage produits : OK
4. `scripts/check-tenant-rls-coverage.ts` : `directAccessFiles: []`
5. `npm run db:verify-tenant` avec le pool owner : `ok: true`, aucune erreur.

## Incohérences détectées
Aucune incohérence bloquante détectée sur le périmètre testé.

## Limites du test
- Les tests sont backend/repositories/base ; pas de scénario navigateur complet sur tous les écrans.
- Les autres groupes de tables ne sont pas encore couverts par RLS.
