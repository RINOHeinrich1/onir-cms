# M05 — kit 2 : HTTP réel, deux nœuds, non-régression
Référence inspectée : bbc8ebc80d4b748214bf345032a4a14239fa5059.
Ce kit est proposé, **pas encore exécuté**. Il ne contient aucun patch applicatif,
aucune migration, aucun secret. Il complète les 108 tests du premier kit, sans les
remplacer. Les scénarios sont des assertions, pas des résultats acquis.

## Exécution
Extraire à la racine du dépôt (le dossier scripts doit se fusionner, ne pas
supprimer les anciens scripts). Le serveur Next doit déjà tourner sur le HEAD
réel testé. Si un correctif applicatif est fait, reconstruire/redémarrer *les deux*
nœuds avant de rejouer le groupe. Vérifier en amont DATABASE_URL du serveur :
onir_app, sans SUPERUSER, BYPASSRLS ni propriété des tables.

Conserver l'environnement M04B existant : PostgreSQL 55460, base
onir_m04b_test, Next 3310/3311, Valkey 56379/56380/56381. Ne pas utiliser la
préproduction. Le script refuse les autres hôtes/ports/bases, et vérifie les noms
des deux organisations. Aucun reset. Il crée des fixtures de suffixe aléatoire
et supprime les sessions temporaires à la fin ; les fixtures restent pour
diagnostic. Ne pas lancer deux exemplaires simultanés (rollback ciblé).
Ne pas afficher les URL DB, cookies ou jetons.

Entrer la véritable URL postgres propriétaire de **cette base locale** via
l'environnement (pas l'URL onir_app, réservée aux serveurs). Réutiliser la config
M04B existante. Ne pas envoyer de secrets au superviseur.

    export M05_ALLOW_LOCAL_FIXTURES=yes
    # export M05_FIXTURE_DATABASE_URL=... depuis votre config locale
    npx --no-install tsx scripts/m05-live-final.ts sse runtime bundle

Puis, pour les cas IA et ressources :

    export M05_LIVE_CASES=/tmp/m05-live-cases.json
    npx --no-install tsx scripts/m05-live-final.ts chat

Sans argument, exécute tout. Sortie 0 : assertions exécutées OK, 1 : échec,
2 : cas bloqué. Chaque scénario rapporte PASS / FAIL / BLOCKED. Les groupes
peuvent être repris individuellement. Les sessions sont générées avec le hash
réel dans la base locale, elles traversent les routes HTTP réelles ; la connexion
par mot de passe n'est pas retestée ici (déjà validée). Le script crée un nouveau
modèle shared, les fiches via repository, le plan compilé et les snapshots via
repository de production, puis attachement et binding via API authentifiées.
Le setup n'est pas une preuve du parcours navigateur.

## Ordre et traitement
1. P0 SSE : Alice peut lire, Bob et anonyme refusés, contrôle positif SSE en
   envoyant un message opérateur sur l'autre nœud, logout, nouveau SSE refusé,
   flux déjà ouvert ne doit plus recevoir de message. Vérifier en cas d'échec
   src/app/api/chat/stream/route.ts : contrôle au moment de la connexion ne
   garantit pas le contrôle au moment de la livraison d'un événement.
   Ne pas corriger en supprimant simplement le SSE pour tous.
2. P1 runtime : valeurs omises/null/0/false/chaîne vide, filtres combinés, vide,
   deux nœuds ; endpoint public du template pour categorie. Promotion HTTP,
   ancien contrat épinglé, revalidation et nouvelle version. Le scénario
   bundle s'exécute avant promotion pour conserver des politiques identiques.
3. P1 bundle : export JSON sans records, cible absente/inter-org étrangère,
   cible locale équivalente mais modèle physique distinct, commit vérifié en
   DB. La fixture génère les vraies empreintes, ne jamais les égaliser à la
   main. Examiner src/infrastructure/chatbot-bundle/business-view-policy.ts
   (policyHash inclut planHash) si la cible équivalente est rejetée. Comparer
   au contrat ADR avant de changer : ne pas accepter des plans différents
   arbitrairement, ne pas supprimer un contrôle d'intégrité.
   Le rollback forcé utilise un trigger + séquence non transactionnelle :
   preuve que l'insertion a réellement été atteinte, puis contrôle des comptes
   avant/après et import positif après retrait du trigger. Le contrôle
   rollback intra-org est indépendant de l'import inter-org. Examiner les logs
   serveur si un import échoue avant le trigger. Nettoyer le trigger/fonction/
   séquence si le processus a été tué en plein test.
4. Si setup incompatible avec un détail réel du dépôt : adapter uniquement
   la fixture ou le DTO de test, conserver les assertions. Ne pas marquer
   les cas non exécutés PASS. La variante plateforme 1.0.0 de M04B est ciblée
   (M05_TEMPLATE_ID facultatif). Si l'admin M04B n'a pas accès à ORG-B,
   créer une session d'un admin local de recette autorisé, pas de bypass RLS.
   Vérifier que le modèle shared est bien global et que toutes les lignes
   attendues existent avant de diagnostiquer le runtime.
5. Les tests de versions doivent être complétés avec snapshot ancien sans
   planHash, hash altéré et plan modifié, sur une fixture distincte ; tester
   refus, ne pas écrire d'empreintes fictives pour obtenir un succès.

## Chat / provider IA / ressources réellement stockées
Les identifiants/credentials du fournisseur IA et les fichiers de storage
ne sont pas contenus dans l'archive. Les cas exigent une préparation locale
minimale. Exemple de configuration fourni (ne pas lancer son exemple sans
remplacer les valeurs). S'appuyer sur le setup existant
tests/integration/m05-owner-consumers.test.ts : config information_sources,
retrieval search_v2 et legacy, champs indexés, modèles owner. Utiliser les
fiches Alice/Bob existantes ou ajouter deux marqueurs synthétiques uniques.
Pour chaque mode, fixer la configuration par les routes usuelles ou fixture
dédiée, et fournir un fichier de cas ne contenant que ce mode. Exécuter avec
deux utilisateurs, sources positives et négatives, flag assistant OFF/ON
sur les deux nœuds après redémarrage, sans simuler la réponse du chat.
Avant chaque cas, s'assurer que la conversation est neuve / en mode IA.
Le fichier n'impose pas les flags des serveurs : donner la preuve de la
configuration effective. Pour une ressource signée, utiliser une URL réellement
obtenue par la conversation et son hash de bytes connu, pas un storage mock.
Pour le contrôle négatif, confirmer que la réponse ne retourne ni bytes ni
redirection. Ajouter un scénario jeton modifié/expiré. Les cas IA et ressource
sans fixture sont BLOQUÉS et ne qualifient pas M05.

## Restant manuel ou à automatiser localement
- Chromium : M02/M03 (null, absence, valeurs typées, conflits PATCH, promotion et
  revalidation) et RBAC (admin/lecture/autre org), Starter/Immersive
  (consommation conversationnelle générique, pas d'UI ajoutée).
- Chargement lazy/eager réel via Host, et navigation iframe/ressource.
- Version incompatible, snapshots historiques (voir ci-dessus).
- Pas de publication npm, modification d'ADR, déploiement, nouvelle fonctionnalité.

## Retour court
Tableau groupe / nombre OK / FAIL / BLOCKED / preuve, anomalies applicatives
(file:line + cause + fix + test reproduit), HEAD final et archive. Ne pas
répéter les 108 tests acquis sauf après modification susceptible de les affecter.
Si bug : reproduction rouge → correction minimale → vert, puis typecheck,
build, tests liés. Si véritable blocage : commande et erreur exacte, une
seule demande de décision. Enchaîner les autres groupes utilisables sans
attendre un prompt intermédiaire. Pas de secret, pas de dump SQL.
