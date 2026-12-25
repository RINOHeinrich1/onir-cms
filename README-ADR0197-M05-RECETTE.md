# ADR-0197 M05 — qualification transversale locale

**Base exacte : 532a0f6d2ba031a591fb24828ee8cf89fcec8024.**
M01–M04 validés localement (rapport externe). Ce patch n'est pas une recette
PASS : les nouveaux scénarios doivent être exécutés. Aucune migration après 0178,
aucun changement de protocole de credential, aucune nouvelle fonctionnalité métier. Pas de
nouveau numéro de Starter/SDK/générateur ni réécriture des assets Starter 1.14.0.
Ne pas confondre M05 de l'ADR-0197 avec les anciennes recettes M05 de l'ADR-0196.

## 1. Corrections ciblées

- Standalone : pour **tout** runtime registered, vérifier le cookie serveur au
  chargement. Une session active reprend son historique (conversion DTO
  createdAt → at, sources/pièces selon le contrat) ; sinon afficher la connexion.
  Pas de repli sur un historique static. Ancien Starter et nouvelle version
  conservent leurs rendus respectifs. Les exports existants ne sont pas remplacés :
  un rebuild futur autorisé est nécessaire pour recevoir le runtime corrigé.
- Un iframe d'organisation n'a pas les actions historiques de credentials du
  web-component. Sa connexion/inscription registered passe par le portail natif
  de confiance, même si le manifeste annonce registered. Après connexion :
  profil et sécurité médiés par le host ; la déconnexion depuis l'iframe
  démonte le runtime sans simuler une confirmation. Aucune lecture directe
  du document parent/cookie ; aucun secret dans les actions de sécurité.
- Aperçu registered : compte fictif, phase auth pour le web-component compatible,
  état de démonstration pour fallback/iframe, bandeau simulé, profil fictif,
  sécurité sans champ secret, reset après logout. Clé sessionStorage isolée
  pour cet aperçu ; pas de préchargement de data eager réelle dans cet aperçu
  registered. Les aperçus non registered conservent leurs parcours/data.
- Harness Starter et générateur : compte simulé, logout vers auth, nettoyage des
  messages/profil mock, reconnexion fictive, écoute loopback uniquement.
  Les templates générés par défaut ne prétendent pas rendre le compte ; le test
  opt-in active les capacités dans le manifeste jetable **après** pack réel.
- M04 : même email ET mot de passe sur liens différents en HTTP. Rejeu du
  renvoi login OTP en natif et candidat ; Starter historique n'annonce pas
  forcément le bouton de renvoi. Les preuves précédentes restent acquises.

## 2. Préparer des environnements jetables séparés

- Node compatible avec le dépôt ; dépendances racine, template-kit, SDK,
  générateur depuis lockfiles. Chromium installé localement. Aucune publication.
- TEST_DATABASE_URL → **onir_account_m05_suite_test**, instance PG locale
  jetable, distincte du serveur de recette. Attention : le helper DROP public.
- Base **onir_account_m05_test**, migrations 0001→0178 ; 2 nœuds Next
  3312/3313 sur le même HEAD final, runtime onir_app non owner, non superuser,
  NOBYPASSRLS. Valkey caches locaux distincts + sync commun, disque partagé
  explicitement jetable (STORAGE_DRIVER=disk, MEDIA_DIR même valeur dans
  runner et deux nœuds). Pas de S3, de SMTP externe ni de provider IA requis.
- PLATFORM_DATABASE_URL limitée au contexte local de l'importateur
  superadmin temporaire. Les logins positifs utilisent les vraies routes ;
  aucun cookie forgé/injecté. L'admin normal importe l'iframe d'organisation.
  Les deux comptes d'administration de recette sont désactivés après usage.
- Flag ONIR_FICHE_OWNERSHIP inchangé dans les environnements réels ; les
  tests owner sur base distincte activent le flag dans leur contexte isolé.

## 3. Exécution (depuis la racine)

Sur la suite technique séparée :

~~~bash
export TEST_DATABASE_URL='<URL migration locale onir_account_m05_suite_test>'
export ONIR_ACCOUNT_M05_ALLOW_RESET=yes
bash scripts/run-account-m05-tests.sh
bash scripts/run-account-m05-harness.sh
~~~

Premier script : tests ciblés, PostgreSQL M01–M04 concernés et
régression owner ADR-0196, typecheck, lint M04/M05, builds, SDK/Starter.
Si un groupe est bloqué, poursuivre les autres. Le second génère 3 projets
temporaires, utilise **le tarball local du SDK compilé** (npm pack,
pas npm publish), installe leurs dépendances, test/build/validate/pack puis
Chromium. Le pack par défaut est intact ; opt-in account uniquement sur les
manifestes temporaires ensuite. Une erreur d'installation/build = BLOCKED/FAIL,
jamais simulée PASS. Ne pas substituer un SDK npm publié.

Sur la recette HTTP, démarrer le sink M04 (réutilisé, local uniquement) :

~~~bash
export ONIR_ACCOUNT_M04_SMTP_PORT=51025
export ONIR_ACCOUNT_M04_SMTP_HTTP_PORT=51026
export ONIR_ACCOUNT_M04_SMTP_HTTP=http://127.0.0.1:51026
node scripts/account-m04-smtp-local.mjs
~~~

Dans le terminal de recette (mêmes secrets locaux et stockage que les nœuds,
sans les afficher) :

~~~bash
export ONIR_ACCOUNT_M01_DB_URL='<URL migration locale onir_account_m05_test>'
export ONIR_ACCOUNT_M01_CONFIRM_DB=onir_account_m05_test
export ONIR_ACCOUNT_NODE1=http://127.0.0.1:3312
export ONIR_ACCOUNT_NODE2=http://127.0.0.1:3313
export ONIR_ACCOUNT_M04_SMTP_PORT=51025
export ONIR_ACCOUNT_M04_SMTP_HTTP=http://127.0.0.1:51026
export STORAGE_DRIVER=disk
export MEDIA_DIR='<répertoire disque jetable partagé avec les deux nœuds>'
ONIR_ACCOUNT_RECIPE=m05 bash scripts/run-account-m01-local.sh
~~~

Le runner pack/import HTTP des véritables Starter 1.14.0 + 1.10.2 et de l'iframe
organisation synthétique (HTTP 201, mode iframe community imposé par import).
Utiliser une base neuve pour que les 201 soient des preuves d'import réelles.
M05 exécute Chromium pour Starter récent, historique, natif, iframe :

| Preuve | Attendu |
| --- | --- |
| Public | Login, reload, profil édité et sécurité, logout, onglets, Alice/Bob, historique conservé |
| Iframe | Sandbox sans allow-same-origin, origine opaque, fenêtre étrangère rejetée, compte autorisé, dialogues hors iframe, password rotation réelle, échec logout masqué puis retry et anciens cookies refusés |
| Standalone | Starter 1.14/1.10.2 et iframe, vrai runtime.js/css et assets importés, assembler de production, proxy edge de production vers Next local, restauration cookie, profil/sécurité/logout |
| Preview | Backoffice admin normal, profil fictif, sécurité sans secrets, aucune route API chat/app-auth réelle, logout simulé et reload |
| Legacy | Contact/OTP/anonyme : page Starter + véritables routes de création/OTP local, historique registered artificiel du même lien et email jamais retourné, compte privé refusé |
| BFCache | Navigation arrière et onglet actif après logout, cookie rejeté deux nœuds ; rapporter BFCache réellement observé = true/false par surface |

Le standalone utilise un mapping et stockage d'artefact **en mémoire, jetables**,
pas un DNS/S3 ni un déploiement : vrai assemblage, runtime navigateur, edge et API
réelle. Ne pas le présenter comme une qualification S3, worker persistant,
DNS/TLS ou préproduction. Aucun standalone natif : le builder exige un template.
Si BFCache false, la navigation arrière a été testée mais le chemin restauré
depuis BFCache reste BLOCKED ; ne pas transformer un événement synthétique
en preuve réelle. Garder les autres résultats ; si nécessaire, compléter dans
Chromium compatible (option --disable-back-forward-cache retirée).

Une mutation sécurité iframe réelle tourne en dernier pour ce lien. Aucun envoi
réel d'email à l'extérieur ; pas de code lu en base. Les scénarios legacy
utilisent des routes HTTP réelles (pas l'intégralité de chaque interaction
graphique historique). Aucun appel de modèle IA.

## 4. Rejeu M04 renforcé et M01–M03

Même base recette locale et mêmes deux nœuds (fixtures distinctes par recette) :

~~~bash
ONIR_ACCOUNT_RECIPE=m04 bash scripts/run-account-m01-local.sh
ONIR_ACCOUNT_RECIPE=m01 bash scripts/run-account-m01-local.sh
ONIR_ACCOUNT_RECIPE=m02 bash scripts/run-account-m01-local.sh
ONIR_ACCOUNT_RECIPE=m03 bash scripts/run-account-m01-local.sh
~~~

M04 : même email/mot de passe et renvoi natif réel (ancien code
refusé, nouveau accepté après délai réel) ; candidat idem. Aucun renvoi UI
exigé sur 1.10.2 si cette version ne déclare pas l'action ; ne pas réécrire
les assets publiés. M01–M03 : packs historiques via git archive. Ne relancer
que les suites touchées après une correction, sauf régression transversale.

## 5. Rapport final et portes de sortie

Retour compact PASS/FAIL/BLOCKED par variante/scénario + preuve observable :
typecheck/build/standalone, lint ciblé (diagnostic des échecs nouveaux/préexistants,
pas de reformatage massif), SDK 3 stacks, owner/ressources signées, import HTTP,
preview 0 appel réel, reload et BFCache, 2FA SMTP natif, ancien cookie deux nœuds,
isolation même email. Préciser le périmètre de chaque résultat, les corrections
et causes (rouge → vert). Aucun OTP, mot de passe, cookie, hash, token, URL DB ni
payload SMTP complet dans le rapport. Nettoyer bases/nœuds/Valkey/sink/stockage
jetables, supprimer artefacts locaux des recettes, confirmer.

ADR-0196 : les tests owner/ressources/Search V2 repository sont une
non-régression technique, **pas la clôture** des preuves historiques
Search V2 chat réel provider fiable, assistant ON/OFF, cartes sources
Starter/Immersive, ressources signées issues du chat et UI #5 après promotion.
Si ces preuves restent ouvertes, les signaler séparément. Ne pas activer le
flag ni modifier ADR-0196 pour les faire passer. Les contrôles en préproduction
de l'ADR-0197, S3 et vrai domaine restent soumis à une nouvelle autorisation.

Livraison : commit/push branche de revue selon workflow existant,
archive exacte HEAD et SHA256. Aucun tag/release, publication npm,
Starter, SDK ni déploiement. Le superviseur décide séparément de la
qualification finale et de la publication.
