# Plan de réalisation — ADR 0175, révision 2

**Statut :** proposition à valider avant développement.  
**Référence :** ADR 0175 révision 2 et CONTRAT-CHATBOT-BUNDLE-V1.md, relus dans ONIR-ADR-0175-v2.zip.  
**Dernière base source disponible :** `826a70ea0ad4958658cf76d826a896a1b77179ac`. Ce ZIP contient Starter 1.8.1, et non la version 1.8.2 annoncée en préproduction. Confirmer le HEAD courant et les versions installées avant tout patch.

## Objectif et périmètre

Créer ou transférer un chatbot complet avec un JSON déclaratif généré par une IA externe ou exporté depuis ONIR-CMS. Le JSON contient la configuration et les définitions de ses dépendances ; les fiches et fichiers métier sont optionnels, soumis à opt-in et droits propres. Le mode archive autonome B06 transporte les octets des packages et assets, avec le même manifeste `onir.chatbot-bundle`, `formatVersion: 1`.

Pas de nouvel appel IA serveur ; pas de modification de la recherche, du runtime conversationnel, du SDK, des templates, des algorithmes de cache ou de l'infrastructure. Les extensions aux écritures transactionnelles nécessaires sont autorisées, sans dupliquer les règles métier. Utiliser les invalidations existantes après commit. Aucun déploiement production dans ce chantier.

## B00 — Préflight (contrôle, pas un chantier)

- Confirmer HEAD, numéro ADR, révision 2 intégrée et acceptée, état des tests et manifestes réels. Établir une baseline de typecheck, Biome, unitaires, intégration PostgreSQL et build.
- Inventorier les contrats réels ; tenir une matrice de couverture (propriété métier → représentation portable → validateur → résolution → export → import → test). Classer explicitement portable, référence à résoudre, exclu, non portable avec diagnostic.
- Confirmer les droits natifs dans `src/domain/rbac.ts` et `src/app/api/_lib/require-user.ts`, et ceux des opérations orchestrées ; ne pas élargir les droits existants.
- Aucun patch métier avant arbitrage des divergences matérielles avec l'ADR. Utiliser des secrets de test locaux, jamais ceux de production.

## B01 — Contrat portable et validation pure

**Entrée :** ADR révision 2, contrat compagnon, exemple hôtelier. **Sortie :** format versionné, schéma JSON Draft 2020-12 et parseur exécutable, tests, matrice de couverture et spécification des permissions. Pas d'écriture métier, pas de route d'import publique.

1. Créer un module domaine dédié au bundle : enveloppe, DTOs portables, schéma, erreurs à chemins JSON, validation des références et limites. Maintenir le schéma public et le parseur à partir d'une source cohérente ou tester leur parité ; les contraintes métier dépendantes de la base restent distinctes.
2. Réutiliser `src/domain/fiche-model-bundle.ts` et les règles ADR 0162 : modèles, clés, sous-modèles, statuts et stratégies. Préserver modèles courants, versions figées et snapshots de collecte/fiche distincts. Vérifier les types réels (audio et vidéo sont des champs fichier, pas de nouveaux types de fiche inventés).
3. Couvrir lien, canaux page/widget, config mission/fallback/collecte, paramètres, IA, confidentialité, quotas, sources et fieldUsage, sélections, bindings effectifs, conditions et mappings imbriqués, webhooks, assets. Distinguer les références d'assets de leurs octets. Inclure les cinq événements de fiche, le mode manuel, les sept modes d'authentification, mappings et paramètres HTTP/retry natifs. Secrets par slots uniquement.
4. Valider les références typées (uniques, existantes, pas de collision, graphe acyclique selon les règles des modèles), propriétés inconnues, limites de taille/profondeur et types ; ne pas accepter un UUID d'origine comme preuve de propriété. Fixer des limites applicatives documentées compatibles avec les validateurs natifs ; ne pas supposer des plafonds arbitraires définitifs.
5. Formaliser les quatre nouvelles actions (`links:import`, `links:export`, `links:import_data`, `links:export_data`) et leurs tests de matrice. Ajouter leur catalogue RBAC ici ou au premier lot qui expose une opération protégée, sans créer de voie d'accès active prématurée. Admin : quatre ; marketeur : les trois premières ; autres rôles : aucune. Super-admin : organisation active obligatoire. Tous les droits natifs restent cumulatifs.

**Acceptation :** l'exemple hôtelier passe le parseur après ajustement documenté si nécessaire ; les cas négatifs échouent avec codes/chemins précis ; `selected: []` préservé ; pas de secret ou références internes dans les fixtures ; parité schéma/parseur ; aucune écriture et aucun appel réseau/IA. Vérifier l'exhaustivité sur HEAD, pas seulement sur une fixture.

## B02 — Exportation cohérente

**Dépend de B01.** Construire `export-chatbot` en application ; composition HTTP authentifiée selon les conventions de `/api/links/[id]`. Mettre en place les actions RBAC nécessaires avant d'exposer la route.

- Lire le snapshot courant, ses canaux et leurs versions exactes, paramètres, bindings effectifs, modèles/sous-modèles, versions/snapshots, confidentialité, webhooks, options IA. Utiliser une vue cohérente de la base ou un contrôle de révisions équivalent. Dédupliquer par identité logique, jamais par nom seul. Ne pas modifier les dépendances.
- Export configuration seule par défaut. Opt-in fiches uniquement pour les acteurs autorisés, sélection explicite et quantité autorisée ; fichiers de fiches séparément. Ne pas exporter prospects, conversations, historiques de collecte client, brouillons, jetons, secrets ni livraisons. Pas d'export implicite de toutes les fiches en mode `all`.
- Convertir les identifiants en refs locales. Les fiches explicitement sélectionnées mais non livrées deviennent `recordReferences` opaques sans titre, valeur ni ID. Préserver `all` comme déclaration dynamique ; `selected: []` reste vide. Rapporter les dépendances non portables et les assets physiques à fournir ; un export partiel n'est jamais annoncé complet.
- Filtrer secrets déclarés et secrets potentiellement intégrés dans les URL/headers/corps/paramètres ; en cas de doute, demander revue ou bloquer, ne pas prétendre anonymiser les prompts. Aucune lecture inter-tenant, même sur hash identique. Revalider droits avant remise, pas de cache partagé ni lien de téléchargement public ; audit sans contenu.

**Acceptation :** export de chatbots réels collect/inform/hybrid avec page/widget, versions divergentes, bindings et webhooks ; tests admin/marketeur/autres rôles et deux tenants ; export configuration sans fiches ni métadonnées ; export données refusé au marketeur, y compris sous-fiches et assets ; absence de secrets et jetons ; aucun effet de bord. JSON validé B01. Route proposée `GET /api/links/[id]/export` (options/confirmation selon conventions du projet).

## B03 — Inspection et plan d'import (dry-run)

**Dépend de B01 et utilise les exports B02 comme fixtures.** Route proposée `POST /api/links/import/preview` ; lecture seule, pas de staging public ni d'installation.

- Résoudre exclusivement dans l'organisation active issue de la session. Vérifier membership, état de l'organisation, `links:import` + `links:create`, droits de lecture nécessaires, droits cumulatifs sur création de modèles, fiches, politique, bindings, webhooks, installation et affectation IA. Ne pas résoudre dans un autre tenant.
- Pour chaque dépendance : réutiliser si compatible, créer si définition fournie et droits suffisants, demander renommage/mapping explicite, ou bloquer. Template identifié par publisher/id/version exacte et digest si disponible ; ne jamais remplacer automatiquement par latest. JSON seul : installer séparément un package manquant par les mécanismes autorisés, puis recalculer le plan. Aucun téléchargement d'URL distante automatique.
- Import des données désactivé par défaut ; opt-in distinct pour fiches/fichiers. Une référence omise doit être résolue manuellement ou faire l'objet d'une réduction explicite. `all` et bindings sur un modèle réutilisé : évaluer l'exposition des données locales et obtenir confirmation, sans élargir silencieusement les scopes. Fiches importées confinées à `self` par défaut, `none` conservé ; modèles et defaults également confinés. Aucun changement de portée sur objet réutilisé.
- Contrôler les versions et mappings, les contraintes des fichiers, quotas et limites, les slots secrets requis, les préférences IA et leurs alternatives autorisées. `unbound` ne doit pas hériter silencieusement d'un binding organisationnel cible. Webhooks : valider déclencheurs/mappings/conditions et auth, sans appel HTTP ; omission facultative explicite ou blocage.
- Produire un plan d'import typé, déterministe, lié à l'acteur/tenant, digest du manifeste et des assets, décisions, révisions, expiration, actions autorisées, diagnostics. Le client ne peut pas éditer ce plan pour obtenir des droits. Aucun secret en clair dans plan durable ou logs. Le mécanisme de conservation du plan (signé ou serveur) doit être choisi selon l'infrastructure existante, sans affaiblir la revalidation.

**Acceptation :** preview ne modifie aucune table métier et ne déclenche ni IA, ni webhook, ni installation ; résultats explicables ; conflits de nom, modèle incompatible, template absent, secret absent, permissions partielles, quota, dépendance manquante et changement de tenant couverts. Pas de fuite de données étrangères dans erreurs/rapports.

Le contrat HTTP détaillé de cette preview est documenté dans `docs/adr/0175-contrat-preview-import.md` : diagnostics filtrés, `renameModels`, expiration, preuve de confirmation courte et qualification HTTP réelle.

## B04 — Importation transactionnelle JSON

**Dépend de B03.** Découper en trois sous-lots internes ; ne pas exposer un import incomplet entre eux. Le commit final doit garantir l'atomicité du graphe métier complet. Les tests de chaque sous-lot portent sur ses helpers et la composition ; aucune suite de créations CRUD indépendantes.

### B04.A — Fondation transactionnelle et dépendances structurelles

- Examiner `src/application/ports/chatbot-provisioning-repository.ts`, `src/infrastructure/db/chatbot-provisioning-repository.ts`, `import-fiche-model.ts`, `export-fiche-model.ts` et fonctions d'écriture natives. Extraire/étendre des helpers partageant une transaction si nécessaire, sans changer le comportement des autres appelants.
- Créer/réutiliser modèles, versions figées, politiques de confidentialité et dépendances autorisées ; préallouer la ref locale du futur lien si nécessaire pour scope `self`. Conserver un mapping typé ref → ID/version cible ; ne jamais réutiliser les UUID du bundle.
- Tester ordre des dépendances, clés, collisions concurrentes, divergence courant/snapshot, quotas et rollback des créations. Les templates référencés sont déjà installés et autorisés ou import bloqué ; ne pas installer automatiquement un package absent en B04 JSON.

### B04.B — Provisioning du chatbot, fiches et bindings

- Créer lien, canaux et tokens locaux, appliquer la configuration validée par `parseChatbotConfigForPersistence`, utiliser le provisioning et les validateurs de fiches existants. Étendre le résultat du provisioning pour exposer un mapping par ref de fiche et conserver versions/statuts/scopes/snapshots.
- Résoudre `recordRefs` dans les sélections, les mappings imbriqués et `ficheKey` structurés. Valider `fieldUsage`, données imbriquées, ressources, quotas, affectation IA, confidentialité. Ne pas activer automatiquement le lien. Les assets physiques requis mais absents bloquent ou doivent être fournis/résolus par un chemin natif autorisé ; pas de fiche cassée. L'automatisation du transport des octets est B06.
- Créer uniquement les overrides de bindings propres au lien/surface, via les compilateurs natifs. Aucun changement des défauts d'organisation ni des autres chatbots.
- Tester collect/inform/hybrid, page/widget, sélection vide, confinement, réemploi, sous-fiches, modèle IA facultatif non disponible et erreur d'écriture intermédiaire.

### B04.C — Webhooks, commit, idempotence et sécurité finale

- Réutiliser `parseWebhookConfig`, validations des mappings et fonctions natives d'écriture de webhook. Rattacher les déclencheurs au snapshot de collecte effectivement importé ; vérifier les cinq événements, manuel, sept auth, champs conditionnels, pièces jointes et mappings requis.
- Créer les endpoints désactivés. Exiger la résolution des slots secrets requis avant écriture via canal protégé, ou omission explicite avec rapport de perte. Ne pas contourner les validateurs, ne pas inventer de secret, ne faire aucun test HTTP ni livraison ni rejeu pendant import. Activation ultérieure par les permissions et gardes natives.
- Avant et pendant commit : revalider acteur, tenant, actions cumulatives, plan/digest, révisions, quotas, conflits ; refuser le plan périmé. Définir l'idempotence persistante liée à acteur/tenant et contenu/décisions, avec conflit si clé réutilisée pour une autre opération. Même un retry doit revalider les droits. Transaction unique pour toutes les écritures métier, résultat idempotent dans la transaction ; invalidations existantes après commit et audit filtré. Une migration ciblée n'est justifiée que si la persistance nécessaire manque ; faire valider avant ajout.
- Route proposée `POST /api/links/import` exposée seulement lorsque les trois sous-lots sont complets. Résultat : IDs locaux du nouveau chatbot, résumé de créations/réemplois/omissions, avertissements, jamais secrets.

Le contrat de commit, l’idempotence 0133 et la dette technique webhook indépendante sont documentés dans `docs/adr/0175-contrat-import-commit.md`. Aucun changement du schéma webhook n’est autorisé pour ce lot.

**Acceptation B04 complet :** round-trip inter-organisations avec équivalence canonique modulo IDs, dates locales, secrets, activation et choix de portée explicitement approuvés ; import d'un JSON créé de zéro sans appel IA ; tests PostgreSQL de rollback à chaque étape, concurrence, retry, révocation entre preview/commit, changement de tenant, quotas, absence de webhook et d'état partiel. Tester ensuite un webhook activé volontairement avec un récepteur de test contrôlé. Vérifier l'accès inter-nœuds après commit et l'absence de mutation d'une dépendance réutilisée.

## B05 — Interface utilisateur, documentation et skill externe

**Dépend de B02–B04.** Livrer la première fonctionnalité de bêta utilisable.

- Dashboard : action Importer dans la liste, fichier JSON ou texte collé ; aperçu lisible avec conflits, choix de dépendances, options de données par défaut décochées, permissions, secrets séparés, confirmation et rapport. Ouvrir le nouveau chatbot non publié ; publication/activation via les mécanismes habituels.
- Action Exporter depuis le chatbot, options indépendantes : configuration, fiches sélectionnées, fichiers associés (si transport disponible), packages (si B06), préférence IA. Ne pas afficher d'option fonctionnellement indisponible comme active ; différencier export JSON complet selon ses références et archive autonome.
- Respecter RBAC côté UI et serveur ; autorisation sur chaque opération, pas seulement visibilité du bouton. Afficher les références non résolues sans fuite et les omissions acceptées.
- Skill de génération de chatbots séparé du skill de templates, schéma JSON public versionné (`GET /api/chatbot-bundles/schema` proposé), catalogue de manifestes exacts accessibles, exemples vérifiés (assistant inform et hybride avec collecte et webhook). Instruction de ne jamais inventer UUID, secret, type de champ ou paramètre de template. Les exemples passent le vrai parseur et l'importateur.
- Recette E2E : générer un assistant fictif avec une IA externe, importer, tester le chatbot, exporter, réimporter dans une autre organisation ; ne pas utiliser une conversation client réelle. Tester admin et marketeur, y compris blocage webhook/binding si droit absent, refus d'export data au marketeur, permissions révoquées, erreurs sans écriture. Vérifier page/widget, missions et bindings, test inter-nœuds, revue des logs et absence d'appel IA lors de l'import/export.

**Jalon bêta :** B01 à B05 validés, JSON utilisable avec dépendances installées ou résolues explicitement. Une version limitée à la création de configuration sans webhooks/bindings n'est pas le périmètre complet promis par l'ADR.

## B06 — Archive autonome et transport physique

**Dépend de B01–B05.** Même manifeste, extension `.onir-chatbot`, ZIP contenant `chatbot.json`, `templates/`, `assets/`.

- Exporter seulement les packages, ressources de présentation et fichiers de fiches expressément choisis et autorisés ; vérifier droits de redistribution et propriété à chaque lecture. SHA-256, taille, MIME et chemin canonique déclarés ; pas de clé de stockage ni URL signée persistée.
- Importer avec limites compressées/décompressées, nombre d'entrées et profondeur, chemins sûrs, refus entrées non déclarées, traversal, liens symboliques, archives ambiguës, hashes incorrects ; valider les templates par l'installateur existant et les fichiers par les contrôles de ressources existants. Aucun téléchargement distant automatique.
- Stager les octets dans un espace temporaire autorisé ; préparer la disponibilité des objets avant leur référencement, sans rendre de template non validé ni de chatbot partiel visible. Les ressources ne partagent pas une transaction ACID avec PostgreSQL : définir compensation, reprise et nettoyage vérifiable des objets de cet import uniquement. Réemploi compatible local sans écrasement ni déduplication inter-tenant par hash seul.
- Réutiliser le plan et l'import B04 ; intégration des packages manquants selon droits d'organisation et confiance, pas de publication globale implicite. Extension UI pour les choix de transport physique ; pas de second format métier.

**Acceptation :** round-trip entre deux installations, template absent fourni dans archive, fichier imbriqué et asset de paramètre, hash invalide, archive dangereuse, quota, interruption stockage avant/après commit, erreur installation, absence d'objet orphelin après compensation/reprise, absence d'accès inter-tenant. Aucun paquet ni fichier non autorisé importé/exporté.

## Règles transversales et portes de validation

- Pour chaque lot : patch ciblé, tests nouveaux et existants, typecheck, Biome, build ; PostgreSQL jetable pour écritures et isolation ; E2E dès qu'une UI/route est livrée. Documenter les tests ignorés, pas d'assimilation à un succès. Commit distinct et archive source du commit validé.
- Aucun secret de production, pas de déploiement production. Les endpoints restent non exposés tant que leur sécurité et leur périmètre ne sont pas complets. Les migrations éventuelles sont minimales et revues ; ne pas retoucher les migrations historiques.
- Matrice de sécurité systématique : cinq rôles, super-admin avec/sans tenant actif, organisation suspendue, tenant A/B, droits de base + droits natifs, export configuration/données, import configuration/données, plan manipulé/périmé, révocation, idempotence. `fieldUsage` ne confère aucun droit d'export. Audit sans payload, prompt, valeur métier ou secret.
- Pas de modifications collatérales de Starter, des autres templates, du runtime IA, du cache ou de l'infrastructure. Si un bug de conception existant empêche la réutilisation, l'isoler, documenter son impact et proposer un correctif séparé ou limité à la coordination nécessaire.
- Décisions à figer B01/B03 avant écriture : plafonds de taille/profondeur/nombre de dépendances, représentation canonique et versionnement du schéma, durée/mécanisme du plan, persistance d'idempotence, stratégie de résolution des assets JSON et de compensation ZIP. Ces détails ne sont pas encore implémentés.

## Instruction de démarrage pour l'agent

Intégrer l'ADR 0175 révision 2 et son contrat compagnon sur le HEAD réellement courant ; signaler toute divergence de version ou de contrat. Réaliser uniquement B00 puis B01. Livrer la matrice de couverture, le JSON Schema, le parseur strict, les références portables, les tests et la matrice RBAC, avec un exemple hôtelier validé par le parseur. Prévoir dès maintenant les deux modes de transport, les options séparées données/fichiers, les webhooks et leurs déclencheurs. Aucun import/export métier, écriture en base, appel IA, changement du moteur ou déploiement production. Retourner le commit, les tests réellement exécutés, les décisions et les éventuels blocages avant B02.
