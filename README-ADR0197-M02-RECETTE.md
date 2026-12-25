# ADR-0197 — recette M02 profil personnel (local uniquement)

Base cible : f121e0c3d4f91b2c143d52910707650e3c81e9be. Pas de migration.
Starter candidat 1.12.0 ; conserver 1.10.2 / 1.11.0 déjà publiés.
Ne pas publier SDK ni template. Pas de fournisseur IA ou SMTP nécessaire.

## 1. Validation ciblée
- `npx vitest run tests/account-profile.test.ts tests/template-account-profile.test.ts tests/registered-account-logout.test.ts` (si le dernier fichier porte un autre nom, reprendre les suites M01 existantes).
- `TEST_DATABASE_URL=<URL owner de base jetable distincte> npm run test:integration -- tests/integration/account-profile.test.ts` : ce helper détruit le schéma public de sa seule base de test.
- SDK : test, typecheck, build ; Starter : tests JS, validate, pack.
- Root : typecheck, build, build:standalone-runtime.

## 2. Recette HTTP + Chromium
Réutiliser la procédure M01 réussie (README-ADR0197-M01-RECETTE.md) :
nouvelle base jetable `onir_account_m02_test`, PostgreSQL 0001→0176, deux
processus Next distincts sur le HEAD corrigé, deux caches locaux, sync commun,
stockage disque partagé. `DATABASE_URL` = rôle onir_app non owner/non BYPASSRLS.
`PLATFORM_DATABASE_URL` = connexion plateforme locale autorisée pour le seul
importateur superadmin temporaire ; ne jamais remplacer DATABASE_URL par ce
rôle. Vérifier les deux healthchecks et l'organisation renvoyée au login.

```bash
export ONIR_ACCOUNT_RECIPE=m02
export ONIR_ACCOUNT_M01_DB_URL='<URL migration locale de onir_account_m02_test>'
export ONIR_ACCOUNT_M01_CONFIRM_DB=onir_account_m02_test
export ONIR_ACCOUNT_NODE1=http://127.0.0.1:3312
export ONIR_ACCOUNT_NODE2=http://127.0.0.1:3313
bash scripts/run-account-m01-local.sh
```

Le kit importe réellement Starter 1.10.2 et 1.12.0, crée trois applications
(2 modèles distincts avec champs canoniques, legacy sans modèle).
Il exécute Playwright sans cookie injecté pour l'authentification et sans
mock des opérations de profil : ouverture du bouton, édition, typed values,
lecture sur autre nœud, conflit en concurrence, refus ID/email/fichier,
refus session étrangère/ancienne, Bob ne voit pas Alice, révision modèle
dans le test PostgreSQL, préservation des valeurs historiques en DB.
Le même email entre applications ne leur donne aucun accès commun.
Ne pas passer à M03 si un échec de sécurité persiste.
Rejouer le kit M01 existant en mode m01, avec l'archive immuable 1.11.0,
si des chemins M01 ont été modifiés. Les tests iframe / standalone / preview
plus larges restent à qualifier en M05, pas à déclarer PASS par déduction.
Nettoyer uniquement les bases et processus jetables créés pour ces tests.

## 3. Retour minimal
Tableau PASS/FAIL/BLOCKED : unités, PostgreSQL, SDK/Starter, typecheck/build,
3 variantes Chromium, revue M01, iframe/standalone si exécutés. Pour un
échec : première assertion, cause démontrée, correction minimale et rejeu.
HEAD final et archive. Aucun secret, aucune donnée réelle, aucune
publication, aucun déploiement préprod/production.
