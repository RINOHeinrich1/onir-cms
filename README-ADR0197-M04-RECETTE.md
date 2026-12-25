# ADR-0197 — M04 : préférence 2FA email et politique obligatoire immédiate

**Base : `5cf1ff053698d4f2e22965d8b7822d9e5141207e`.** Migration 0178.
Starter candidat 1.14.0 ; SDK/générateur sources uniquement. M05 non commencé.

## Contrat et invariants

- Préférence false par credential d'application. Effective = projet OU personnel.
- `GET /api/app-auth/two-factor/preference?token=...` : état personnel,
  obligatoire, effectif, configuration SMTP résoluble. Aucun email, code, secret,
  identifiant compte ou version.
- `POST /api/app-auth/two-factor/preference` JSON strict :
  `{token,action:"start",enable:boolean,currentPassword}`,
  `{token,action:"resend",challengeId}`, ou
  `{token,action:"confirm",challengeId,code}`. Cookie courant vérifié.
  Retour d'émission : challengeId + expiresAt **uniquement** après SMTP réussi ;
  confirmation : `{ok:true}`, cookie effacé. Aucun secret SDK.
- 6 chiffres / 10 min / 5 tentatives. Mot de passe : compteur M03 partagé
  sur toutes les instances (5 erreurs / 15 min). Pour les challenges
  personnels : 5 émissions par fenêtre glissante de 15 min, 30 s
  entre émissions (démarrage ou renvoi). Pour login/email : 5/15 min
  par usage, 30 s avant renvoi. Nouveau code remplace l'ancien ; renvoi lié à
  l'opération et au credential, au même cookie pour le changement personnel.
  Une vérification d'email expirée peut être renvoyée, jamais si consommée.
- SMTP non résoluble ou échec réel : pas de nouvelle session si 2FA requise,
  pas de challenge utilisable sans confirmation d'envoi. Les sessions
  optionnelles sans préférence ne dépendent pas de SMTP.
- Projet obligatoire false→true : avertissement backoffice puis révocation
  atomique de toutes les sessions du lien, préférence personnelle inchangée ;
  le trigger avance la version des credentials vérifiés. Un login contemporain
  ne peut conserver de session fondée sur une preuve obsolète. Retour à false
  ne change pas les préférences personnelles. Sécurité d'un lien legacy
  indépendant de son modèle de profil (activation registered/édition modèle et
  approbation conservent les validations).
- Migration : une fois, les liens déjà obligatoires invalident leurs sessions
  antérieures (ancien repli SMTP possible, preuve MFA absente) et challenges
  de comptes vérifiés ; sessions optionnelles et email-verification de comptes
  non vérifiés conservés. Aucun changement de hash, historique ou identité.
- Les erreurs de transport enregistrent uniquement l'état générique du dernier
  test/envoi, pas de destinataire ni code. L'administration ne peut garantir
  une disponibilité temps réel sur la seule configuration.

## 1. Tests techniques sur base jetable distincte

Installer les dépendances depuis les lockfiles si nécessaire sur l'environnement
agent (aucun publish). Vérifier que la base n'est ni partagée ni préprod.
`TEST_DATABASE_URL` doit être celle de migration d'une base locale jetable
dédiée (**le helper DROP le schéma public**) ; les tests ouvrent ensuite le
rôle `onir_app` par SET ROLE ; vérifier non-owner/NOSUPERUSER/NOBYPASSRLS.

```bash
npx vitest run tests/account-two-factor.test.ts tests/update-chat-link.test.ts \
  tests/account-password.test.ts tests/account-profile.test.ts \
  tests/template-account-profile.test.ts tests/registered-account-logout.test.ts \
  tests/template-sdk-contract.test.ts
npm run test:integration -- tests/integration/account-two-factor.test.ts \
  tests/integration/account-two-factor-migration.test.ts \
  tests/integration/account-password.test.ts tests/integration/account-password-migration.test.ts \
  tests/integration/account-profile.test.ts
npm run typecheck
npm run build
npm run build:standalone-runtime
node --test template-kit/template/tests/*.mjs
```

SDK : test/typecheck/build dans `packages/template-sdk` ; générateur : tests
ciblés si disponibles (ni publication ni changement de versions npm).
Valider/packer Starter 1.14.0. Biome ciblé : liste exacte des fichiers modifiés,
diagnostiquer les nouveaux échecs (ne pas reformatter le dépôt). Pas de
statut PASS pour une commande non exécutée.

Intégration PostgreSQL : politique/migration, code non délivré, mauvaise
preuve, expiration, renvoi/ancien code, nombre de tentatives, cookie étranger,
verrou de préference, version, deux transactions concurrentes, rollback forcé
de la modification personnelle ET de la politique projet, autre application
même email intacte. Tester la révocation effective des anciens cookies sur les
deux nœuds en HTTP réel ensuite ; le repository seul n'est pas cette preuve.

## 2. SMTP local sans livraison extérieure

Reprendre la topologie M03 éprouvée : base **onir_account_m04_test** migrée
0001→0178, PostgreSQL runtime non owner/NOBYPASSRLS, deux nœuds locaux
3312/3313, Valkey séparés et sync commun, stockage jetable partagé.
`PLATFORM_DATABASE_URL` locale réservée à l'importateur temporaire.

Sur la même machine que les deux nœuds (si conteneurs, utiliser un réseau
local isolé permettant leur accès à ce sink, sans relai externe) :

```bash
export ONIR_ACCOUNT_M04_SMTP_PORT=51025
export ONIR_ACCOUNT_M04_SMTP_HTTP_PORT=51026
export ONIR_ACCOUNT_M04_SMTP_HTTP=http://127.0.0.1:51026
node scripts/account-m04-smtp-local.mjs
```

Ce processus test local écoute exclusivement sur 127.0.0.1, n'envoie rien
vers Internet, stocke les derniers codes en mémoire, n'affiche aucun code.
Il permet une panne SMTP réelle via réponse négative au DATA. Le point
HTTP de contrôle/capture est **uniquement de recette**, ne jamais l'exposer
ou intégrer au serveur de production. Les fixtures d'organisation utilisent
ce SMTP sans authentification et des adresses `example.test` ; aucun SMTP
tiers ni compte réel.

Dans un autre terminal :

```bash
export ONIR_ACCOUNT_M01_DB_URL='<URL migration locale de onir_account_m04_test>'
export ONIR_ACCOUNT_M01_CONFIRM_DB=onir_account_m04_test
export ONIR_ACCOUNT_NODE1=http://127.0.0.1:3312
export ONIR_ACCOUNT_NODE2=http://127.0.0.1:3313
export ONIR_ACCOUNT_M04_SMTP_PORT=51025
export ONIR_ACCOUNT_M04_SMTP_HTTP=http://127.0.0.1:51026
ONIR_ACCOUNT_RECIPE=m04 bash scripts/run-account-m01-local.sh
```

Le runner réutilise M01–M03 : import HTTP des archives réelles Starter
1.14.0 et 1.10.2 ; comptes et organisation de recette ; administrateur normal
de l'organisation créé uniquement pour modifier le lien et SMTP ; importateur
superadmin désactivé après import, admin de recette désactivé en fin de run.
Les trois variantes Chromium font de véritables logins et contrôles SMTP ;
aucun code lu en base, aucun cookie injecté pour réussir une authentification.
Rejeu positif au moyen du navigateur et des routes réelles, anciens cookies
copiés uniquement pour prouver leur rejet. Tester explicitement :

- Activation avec mot de passe + code reçu ; refus SMTP sur une autre
  activation, préférence inchangée ; ancienne session refusée sur les deux nœuds.
- Double authentification personnelle réelle : panne SMTP envoyée par le sink
  et configuration désactivée, pas de session ; compte autre application
  encore connectable. Renvoyer le code sur Starter 1.14.0 avec délai réel de
  31 secondes, refuser ancien code, accepter nouveau ; historique conservé.
- Backoffice réel : avertissement et confirmation activation obligatoire,
  cookie Alice ET Bob révoqué sur deux nœuds, autre application intacte ;
  Bob sans préférence exige un code avec le projet obligatoire, SMTP OFF
  échoue, SMTP ON fonctionne ; préférence verrouillée.
- Politique redevenue optionnelle : préférence Alice conservée ; candidat
  1.14.0 désactive personnellement avec code réellement reçu puis login sans
  code. Les anciennes variantes gardent leur préférence personnelle.
- Le comportement du renvoi en natif est couvert par la même route ; si besoin,
  compléter la variante native sans réécrire un test déjà exécuté. Les versions
  précédemment publiées ne sont jamais reconstruites avec de nouveaux actifs.

Rester sur le rôle runtime réel. Un FAIL de fixture/limiteur/UI doit être
isolé puis corrigé sans affaiblir une assertion et le groupe rejoué. Les
tests M04 sont nouveaux : les statuts ne sont pas acquis par simple livraison
du patch.

## 3. Rejouer M01/M02/M03 sur 0178

Avec la même base **jetable** et les mêmes deux nœuds, après M04 :
```bash
ONIR_ACCOUNT_RECIPE=m01 bash scripts/run-account-m01-local.sh
ONIR_ACCOUNT_RECIPE=m02 bash scripts/run-account-m01-local.sh
ONIR_ACCOUNT_RECIPE=m03 bash scripts/run-account-m01-local.sh
```
Le runner récupère cette fois les packs historiques 1.11.0, 1.12.0 et 1.13.0
respectivement via git archive sur les commits acquis ; 1.10.2 reste intact.
Les organisations de chaque recette sont distinctes. M03 migration 0177 est
contrôlée directement avant 0178, puis via le repository compatible 0178.

## 4. Rapport et limites

Tableau PASS/FAIL/BLOCKED par suite exécutée, preuves synthétiques (nombre
de sessions rejetées, état des préférences, rollback, SMTP refusé, deux nœuds,
vrai backoffice, 3 variantes M04 + rejouées M01–M03). Corrections et causes,
HEAD poussé + ZIP, nettoyage de la base/SMTP/nœuds/Valkey/stockage jetables.
Ne journaliser ni cookies, tokens, mots de passe, OTP, hash ni payloads SMTP.

**Déploiement futur non autorisé dans M04** : nouvelle migration et protocole
producteur de sessions ; bascule coordonnée obligatoire, pas d'ancien code
capable d'émettre pendant l'application des nouvelles règles. La migration
inclut une reconnexion ciblée des applications déjà obligatoires : annoncer
l'impact avant une future mise en service. Pas de production, préprod, tags,
publication npm/Starter ni démarrage M05. Les contrôles iframe/standalone
réels, preview/harness complet et qualification SDK finale restent M05.
