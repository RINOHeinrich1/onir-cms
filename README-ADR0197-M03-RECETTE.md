# ADR-0197 — M03, changement personnel du mot de passe

Base : 52b73f14213519f8e3b669f5699a89885941eda5. Migration 0177 additive.
Starter candidat 1.13.0 (non publié). SDK et générateur sources seulement.
Pas de SMTP, fournisseur IA, préprod ou production nécessaires.

## 1. Contrôles techniques
- `npx vitest run tests/account-password.test.ts tests/account-profile.test.ts tests/template-account-profile.test.ts tests/registered-account-logout.test.ts tests/template-sdk-contract.test.ts`
- `TEST_DATABASE_URL=<owner base jetable distincte> npm run test:integration -- tests/integration/account-password.test.ts tests/integration/account-password-migration.test.ts tests/integration/account-profile.test.ts`
  (le helper recrée le schéma public, aucune base partagée). Rôle testé onir_app
  par SET ROLE ; 0177 doit être appliquée. Les assertions portent sur le
  repository réellement utilisé par la route login/2FA, pas un mock.
- Le test de migration fourni vérifie la conservation d'une session existante sur version initiale 1 et
  l'invalidation des seuls anciens challenges login 2FA lors de la migration ;
  et le backfill des challenges email non vérifiés, avec une base isolée.
  Aucune réattribution de comptes ou changement de hash lors de 0177.
- SDK : typecheck/test/build ; Starter : node --test template-kit/template/tests/*.mjs,
  validate/pack 1.13.0 ; root typecheck, build Next, build:standalone-runtime.
  Lint ciblé.

Tests intégration fournis : rotation, compte identique ailleurs, limites
durables sur connexions concurrentes, session/inscription refusée, course
login/rotation et challenge/rotation, challenge déjà consommé avant rotation,
profil refusé après rotation, rollback forcé de l'invalidation.
La preuve 2FA ici concerne la version/consommation des challenges par le
repository PostgreSQL ; le parcours SMTP complet et politique 2FA M04 viendront
dans le lot suivant. Ne pas activer les flags de recette en préproduction.

## 2. Playwright HTTP réel
Reprendre exactement le dernier environnement M02 validé ; nouvelle base
`onir_account_m03_test` avec 0001→0177, deux nœuds du HEAD corrigé, runtime
onir_app non owner/non BYPASSRLS, caches locaux séparés, sync commun et stockage
disque partagé. `PLATFORM_DATABASE_URL` locale autorisée uniquement pour
l'importateur temporaire, jamais à la place du rôle runtime.

```bash
export ONIR_ACCOUNT_M01_DB_URL='<URL migration locale de onir_account_m03_test>'
export ONIR_ACCOUNT_M01_CONFIRM_DB=onir_account_m03_test
export ONIR_ACCOUNT_NODE1=http://127.0.0.1:3312
export ONIR_ACCOUNT_NODE2=http://127.0.0.1:3313
ONIR_ACCOUNT_RECIPE=m03 bash scripts/run-account-m01-local.sh
```
Le runner importe Starter 1.13.0 et 1.10.2, crée trois applications et
un compte dans une autre application (même email/même mot de passe), exécute
les scénarios réels et vérifie l'ancienne version révoquée en DB.
Les logins positifs sont tous réels. Les en-têtes de cookie copiés ne servent
qu'au test de rejeu d'une session obtenue réellement. Aucun mock du changement.
L'UI vérifie le mauvais mot de passe, le succès, l'effacement, les deux anciens
cookies refusés sur chaque nœud, la nouvelle authentification et l'historique,
Bob et le compte de l'autre application inchangés, le compteur partagé.
Les challenges 2FA et le rollback sont testés en PostgreSQL plus haut, sans
envoyer d'email réel à un tiers.

Rejouer les recettes `ONIR_ACCOUNT_RECIPE=m01` et `m02` (mêmes variables,
base jetable sur 0177). Archives immuables par git archive des commits acquis.
Le kit précédent est réutilisé : ne pas remplacer l'étape Playwright par une
simple insertion en base. En cas de problème, montrer la première assertion
en échec, corriger la cause et rejouer le groupe. Aucune assertion affaiblie.
Iframe/standalone/preview complets, contact/OTP/anonyme et publication restent M05.

## 3. Livraison
Tableau des résultats réels, point de preuve des deux nœuds, compteur de
tentatives et scope, versions/stale challenges, rollback, migrations,
commit et archive, nettoyage des seules ressources locales. Ne pas exposer
les mots de passe, tokens, cookies, hash ni codes. Aucun npm publish ni tag.

**Avant toute future livraison partagée** : 0177 modifie le protocole interne
de création de session ; ne pas laisser un ancien nœud Next accepter des
logins pendant que le nouveau autorise les rotations. Planifier une bascule
coordonnée des producteurs de sessions. Pas de déploiement demandé dans M03.
