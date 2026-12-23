# M05 : kit de tests ciblés (base c5b642cc)

Ce kit ne contient aucune modification applicative. Copier les deux nouveaux tests et le script sous les mêmes chemins du dépôt. Les tests existants sont réutilisés, pas recopiés.

## Exécution

Prérequis : Node/npm et dépendances du projet installées, instance PostgreSQL locale **jetable distincte** de celle de M04-B (port libre), base vide `onir_m05_suite_test`, compte de migration capable de créer les rôles, appliquer toutes les migrations, et effectuer SET ROLE onir_app. Ne pas utiliser une base préprod ni `onir_m04b_test`. `setupDb()` supprime le schéma `public` à chaque suite ; les migrations peuvent également gérer des rôles au niveau de l'instance. Ne jamais utiliser un cluster partagé. Conserver l'environnement M04-B pour les tests navigateur ultérieurs.

```bash
# exemple, adapter port/identifiants à l'instance jetable
export TEST_DATABASE_URL='postgresql://postgres:<mot-de-passe-local>@127.0.0.1:55461/onir_m05_suite_test'
export M05_ALLOW_RESET=yes
bash scripts/run-m05-tests.sh
```

Le script exécute les groupes indépendamment même après échec, et écrit les journaux et statuts dans `/tmp/onir-m05-results/` (modifiable par `M05_RESULT_DIR`). Il ne démarre pas de serveur HTTP. Aucun secret de test réel ni URL de production inclus. Les groupes existants utilisent leur propre setupDb ; certains tests anciens peuvent utiliser le compte de migration, seul le nouveau test impose explicitement `current_user=onir_app`, NOSUPERUSER, NOBYPASSRLS, non propriétaire.

## Couverture nouvelle

- Search V2 : observation (échantillons), recherche combined/separate, hydratation et absence de contexte, modèle owner unique, Alice/Bob distincts, mêmes mots-clés, même pool à rôle runtime.
- Legacy : méthode réelle listForModelRuntime, sélection explicite de la fiche étrangère, absence de contexte, alternance Alice/Bob ; ce n'est pas le test complet du chat legacy.
- Flag ownership OFF : modèle owner conservé inaccessible au repository et Search V2.
- Ressources signées : handler réel, signatures et sessions stockées en PostgreSQL, rejeu Bob, accès sans session, expiration/altération du jeton, révocation/expiration de session/inscription, pas d'appel au stockage si refus. Seul stockage binaire mocké, et secret de signature de test. Les sessions sont seedées sans parcours login.
- Flag cache OFF : singleton remis à zéro ; lecture/écriture business_view sans cache.

## Limites / suite M05

Ce kit est préparé sur la base de l'inspection des sources au commit c5b642cc. Il n'a pas été exécuté contre PostgreSQL/Next dans l'environnement de l'auteur ; l'agent doit le lancer et corriger d'éventuelles incompatibilités de fixtures, sans affaiblir les assertions.

Il ne clôture pas M05 : il reste à relier les résultats à un vrai parcours HTTP chat (Search, legacy, assistant flag ON/OFF et SSE), aux ressources réellement stockées, à la recette navigateur/RBAC, aux paramètres runtime, snapshots/version épinglée, et au bundle avec binding business_view et rollback. Les suites bundle et runtime existantes sont des preuves complémentaires, pas une preuve de roundtrip businessViewTargets. Pour accélérer, réutiliser les données de M04-B pour ces parcours et versionner les scripts déjà exécutés dans /tmp.

En cas de test en échec, distinguer défaut de fixture et défaut du système ; poursuivre les autres groupes. Ne pas désactiver RLS ni remplacer onir_app par le superuser pour faire passer les tests.
