# ADR-0197 M01 — recette locale automatisée

Base exacte du patch : e4f1917ec50a0a9aa7020bba0182d5ff43e5a884.
Pas de changement du code applicatif, du SDK, du Starter ni des migrations.

## Prérequis (lancer, ne pas se contenter de les lister)

- Deux processus Next.js différents exécutant ce HEAD (ou son descendant ne
  contenant que le kit), par exemple ports 3310 et 3311.
- PostgreSQL local jetable, nom au format `onir_*_test`, migrations appliquées
  jusqu'à 0176 inclus, connexion applicative **onir_app** non owner, sans
  BYPASSRLS. Connexion distincte owner/migration uniquement pour les fixtures.
- Caches locaux distincts, Valkey sync commun, stockage LOCAL jetable partagé
  entre les deux nœuds (ou S3 de recette isolé). Vérifier l'absence de
  connexion à préprod/production, y compris le stockage. Réutiliser la
  topologie locale M04-B si elle existe, en reconstruisant le code M01 et
  en vérifiant que ses ressources sont réellement isolées.
- Dépendances root et template-kit installées (Node 22 recommandé), Chromium
  Playwright installé. Ancien commit 020ec7b5 disponible dans le Git local
  ou archive officielle Starter 1.10.2 fournie.
- Aucun fournisseur IA, SMTP, compte réel, Basic Auth NGINX, modèle de
  profil ou activation de la propriété de fiches nécessaire : cela teste
  des sessions d'utilisateurs inscrits avec historique préexistant.

## Commande

Renseigner les variables à partir de la configuration LOCALE vérifiée, sans
afficher la chaîne de connexion dans le rapport :

```bash
export ONIR_ACCOUNT_M01_DB_URL='<URL de migration PostgreSQL locale jetable>'
export ONIR_ACCOUNT_M01_CONFIRM_DB=onir_account_m01_test
export ONIR_ACCOUNT_NODE1=http://127.0.0.1:3310
export ONIR_ACCOUNT_NODE2=http://127.0.0.1:3311
bash scripts/run-account-m01-local.sh
```

Le nom confirmé doit correspondre exactement au nom réel de la base
(celui ci-dessus est un exemple). Le kit refuse les hôtes non locaux,
la base `onir_cms`, et une URL de fixture utilisant onir_app. Il vérifie
l'origine, les migrations et le health des deux nœuds. Le responsable de
la recette doit en plus vérifier (avant lancement) les deux PID/conteneurs,
la connexion runtime à la base attendue et les deux révisions.

Pour utiliser des archives existantes plutôt que les repacker, renseigner
`ONIR_ACCOUNT_STARTER_OLD_ARCHIVE` et
`ONIR_ACCOUNT_STARTER_NEW_ARCHIVE`. Le script pack par défaut **les sources
immutables 1.10.2 au commit de base** et le candidat M01 1.11.0. Ne jamais
modifier/renommer une version pour faire passer le test.

Le script crée une organisation dédiée et un importateur super-admin
temporaire uniquement dans la base jetable. Connexion admin réelle,
vérification de l'organisation, import HTTP des versions manquantes, puis
désactivation de l'importateur et suppression de ses sessions. Il crée
ensuite un projet registered/page et deux utilisateurs **par variante**,
avec mots de passe réellement hachés, inscription active, email vérifié,
conversation Alice avec marqueur synthétique. Aucun cookie app_user_session
préfabriqué : Playwright se connecte réellement. Pas de secrets persistés
dans le dépôt ; les identifiants de test générés restent en mémoire.
Les fixtures locales sont conservées dans la base jetable ; ne pas
recopier cette base ni son stockage vers un environnement partagé.
Le script retourne non-zéro sur tout échec.

## Résultats attendus (trois scénarios distincts, mêmes assertions)

1. Starter 1.11.0 : bouton dans le web-component, aucun fallback Host.
2. Starter 1.10.2 : fallback Host affiché, ancien web-component réel.
3. Natif : contrôle natif, aucun web-component Starter/iframe.

Pour chacun : login Alice et marqueur visible, session authentifiée sur
les deux origines AVANT logout, reload, panne HTTP 503 simulée uniquement
sur l'appel logout (session encore valide, données démontées), retry
réel, ancien cookie refusé sur chaque nœud, login Bob dans le même
contexte, aucune donnée/historique Alice, puis reconnexion Alice et
ancien historique encore accessible. Aucun mock pour le login,
la révocation, les données et l'historique.

Les autres scénarios M01 (iframe organisation, standalone, contact/OTP/
anonyme, preview, Back-Forward et recette préprod autorisée) restent à
exécuter avant la qualification finale. Les reporter explicitement
dans M05, sans les marquer PASS ni supprimer les critères ADR-0197.

## Validation du kit lui-même

Conçu et vérifié statiquement sur l'archive e4f1917e. Syntaxe TypeScript
et Bash contrôlée, application du patch à vérifier en Git. Aucune
exécution PostgreSQL, build ou Playwright réelle par l'auteur du kit :
l'agent doit les exécuter. Les éventuelles adaptations SQL de fixtures
sont permises, mais pas l'affaiblissement des assertions ni de la RLS.
