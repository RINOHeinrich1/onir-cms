# ADR 0175 — Import/export portable des chatbots et de leurs dépendances

- **Statut :** Proposé — à valider avant implémentation
- **Date :** 2026-12-09
- **Révision :** 2 — arbitrage sécurité, multitenance et portabilité facultative des données (2026-12-09)
- **Base inspectée :** `826a70ea0ad4958658cf76d826a896a1b77179ac` (commentaire de l'archive Git ZIP)
- **Références :** ADR 0162 (bundle de modèles), 0161/0163/0164 (données et bindings), 0149 (fieldUsage), 0035/0061 (webhooks), 0041 (canaux), 0049/0060 (configuration et provisioning), 0174 (révisions de cache), 0005 (RBAC actuel), 0166 (RBAC personnalisable, décision acceptée mais mise en œuvre à planifier).
- **Contrat compagnon :** `CONTRAT-CHATBOT-BUNDLE-V1.md`. Exemple : `hotel-demo.chatbot.json`.

## Contexte

La préparation d'un assistant de démonstration mobilise plusieurs opérations indépendantes : sélection du template et de sa version, configuration du lien et de ses canaux, création de modèles, sélection des sources, création de fiches, associations de données et éventuels webhooks. Les assistants générés par IA dans ONIR-CMS utilisent déjà des composants de création. L'objectif est de permettre à un agent externe, sans accès à la base, de produire une configuration exploitable et de permettre le transfert d'un assistant existant entre organisations ou installations.

Le ZIP inspecté contient le manifeste Starter 1.8.1, alors que la préproduction a été annoncée en 1.8.2. Les contrats du code reçu constituent la référence de cette proposition, pas un inventaire des versions réellement déployées. Rebaser sur le HEAD courant et vérifier les manifestes avant développement. Le numéro 0175 suit le dernier ADR présent (0174) ; vérifier qu'il reste libre.

## Décision

Adopter un format déclaratif `onir.chatbot-bundle`, `formatVersion: 1`, indépendant des UUID de l'environnement. Le document représente un chatbot, ses canaux, son comportement, ses définitions de collecte, ses dépendances de données et de présentation, ses préférences IA et ses automatisations sortantes. Il n'est ni un export SQL ni une sauvegarde des données d'exploitation.

Le JSON est la source canonique. Première livraison : JSON, références exactes aux packages de templates déjà installés ou installés explicitement, modèles et fiches de démonstration, bindings, politiques de confidentialité et webhooks. Prévoir la représentation des fichiers et des packages dès V1 ; les livrer dans un ZIP `.onir-chatbot` avec `chatbot.json`, sans encodage Base64 des gros binaires. Un import JSON dépourvu d'un binaire requis signale la dépendance manquante et ne crée pas une fiche cassée. Aucun téléchargement automatique d'URL distante en V1. La version de format ne dépend pas de la version du SDK ou de celle d'un template.

### Principes non négociables

- Réutiliser la validation et les fonctions d'écriture métier existantes ; aucun nouveau moteur de création, de recherche, d'événements ou de rendu.
- Aucune IA appelée pendant l'import/export ; l'IA externe ne fait que produire le document déclaratif.
- Références locales stables et typées, réécriture structurée ; pas de remplacement global des chaînes JSON ni de réutilisation d'UUID d'origine.
- Aucune suppression/écrasement implicite de dépendance partagée. Import = création d'un nouvel assistant. Réemploi vérifié ou nouvelle clé explicite.
- Aucune extension silencieuse des permissions, aucun secret ni jeton exporté, aucune exécution de webhook pendant l'import. Les workflows sont des configurations, pas des événements à rejouer.
- Rapport de couverture : un export déclaré complet ne peut réussir en masquant une dépendance non portable. Le mode partiel est explicite et produit un diagnostic de résolution.

## Briques constatées dans le code

| Brique | Réutilisation et limite actuelle |
|---|---|
| `src/domain/fiche-model-bundle.ts`, `import-fiche-model.ts`, `export-fiche-model.ts` | ADR 0162 : `ExportedFicheModel`, graphe `ficheKey`, validation, tri, création atomique. Format à racine unique, 20 modèles/1 Mio, sans versions ni webhooks. Réutiliser le DTO et les règles, pas appeler un import autonome par racine. |
| `ChatbotConfigInput`, `parseChatbotConfigForPersistence` | Config unifiée, missions, guided/expert, collecte, fallback, budget. Les snapshots `FicheDefinition` peuvent différer du modèle courant. |
| `CreateChatLinkInput`, `create-chat-link.ts`, `link-channels.ts`, `link-fields.ts` | Canaux, tokens, identification, prospect, confidentialité, templates, quotas et IA. La façade actuelle ne provisionne transactionnellement que le chemin connaissances historique ; réutiliser les validations/fonctions génériques, ne pas passer par ce payload. |
| `ChatbotProvisioningRepository`, `src/infrastructure/db/chatbot-provisioning-repository.ts` | Transaction lien + canaux + fiches + config. Retour actuel : compteurs, pas une correspondance portable par fiche ; `insertRecords` lit le modèle courant et appelle `validateDataResources` sans lecteur de métadonnées. Les modèles, bindings, webhooks, confidentialité et fichiers ne sont pas couverts. Étendre la coordination à la transaction existante, pas chaîner des commits indépendants. |
| `validateTemplateData`, `validateDataResources`, `fiche-resource.ts` | Validation des valeurs imbriquées et binaires ; réécriture des références avant validation. Une sous-fiche est un objet (ou tableau d'objets), pas une FK vers une autre fiche. |
| `TemplateFicheBinding`, `compileFicheMapping`, `compileTemplateFicheConditions`, `resolve-template-fiche-binding.ts` | Binding par version de template et contrat, override par lien/surface puis défaut organisation. Les mappings imbriqués contiennent `modelId` et `modelVersion`. Matérialiser le binding effectif au niveau du nouveau lien sans modifier le défaut de l'organisation. |
| `install-visual-template.ts`, `import-template.ts`, `import-organization-template.ts` | Importer packages via le mécanisme existant et contrôler manifeste, SRI, droits et confiance. |
| `validateConfidentialite`, `assertAssignableProvider`, `resolveLinkChannels` | Résolution autorisée dans l'organisation cible, jamais de création automatique de credentials. |
| `WebhookEndpoint`, `parseWebhookConfig`, `assertMappingsForDefinition`, `missingRequiredMappings`, `createWebhookEndpointForOrganization` | Webhook rattaché au lien et à la clé d'une définition de collecte du snapshot courant. Auth et secrets obligatoires pour certains types même si endpoint désactivé : résoudre avant création ou conserver comme plan non appliqué, ne jamais inventer de secret. |

## Export : calculer la fermeture des dépendances

À partir du lien et de son snapshot courant, lire sous autorisation et vue cohérente de la base (transaction de lecture avec snapshot cohérent ou contrôle des révisions). Résoudre les deux canaux et leurs versions exactes, paramètres et assets, bindings effectifs de chaque contrat, modèles de collecte et sous-modèles récursifs, modèles de sources et modèles de bindings, versions figées requises, politiques de confidentialité, webhooks non supprimés, préférences IA et éventuelles fiches sélectionnées. Inclure les fichiers appartenant aux fiches exportées et aux paramètres si demandés. Distinguer le modèle courant, les définitions figées de collecte, de fiche et les versions de modèle référencées par les mappings. Ne pas réconcilier automatiquement les divergences.

Les modèles de source en `all` représentent une sélection dynamique : ne jamais les transformer implicitement en `selected` à l'export. Un export avec données peut produire un instantané des fiches accessibles ; l'import reste limité aux données du nouvel assistant par défaut. Le maintien d'une sélection dynamique sur un modèle réutilisé exige approbation explicite de sa portée effective. `selected` vide reste vide. Si les fiches ne sont pas exportées mais sont explicitement sélectionnées, conserver leurs références comme dépendances non résolues, exiger un mapping cible ou une décision explicite de réduction ; pas de fallback `all`.

## Import : inspecter, planifier, confirmer, exécuter

1. **Inspection pure** : limite de taille/profondeur, version, clés uniques, propriétés connues, graphe fermé, validation structurelle, aucune écriture, aucun accès distant, aucun appel IA.
2. **Résolution** : catalogues de l'organisation cible, droits, quotas, modèles et versions, templates, canaux, IA, confidentialité, fiches, assets, bindings, webhooks et slots secrets. Prévisualisation en lecture seule. Chaque conflit est décrit par un code et un chemin JSON.
3. **Plan** : SHA-256 du document canonique et des fichiers, décisions de réemploi/renommage, révisions des dépendances, choix de portée, secrets à fournir via interface protégée, avertissements et impact. Plan lié à l'acteur et à l'organisation, expiration courte, sans secrets en clair dans les journaux. Pas de jeton de validation autorisant des changements ultérieurs.
4. **Préparation des ressources** : validation des archives, limites décompressées, pas de traversée de chemin, MIME/signature, quotas et autorisations. Stager dans un espace temporaire identifié, pas de publication de template non validé. Ne jamais accepter clé S3/URL signée comme preuve de propriété.
5. **Commit** : revalidation des autorisations, limites, quotas, versions et conflits sous transaction. Créer/réutiliser les modèles et versions, politiques, lien et canaux, fiches restreintes, snapshot de config, bindings locaux et endpoints désactivés. Préallouer le nouvel ID du lien si nécessaire pour les scopes, via le mécanisme d'écriture actuel. Utiliser les helpers transactionnels des repositories plutôt que des transactions imbriquées autonomes. Journaliser le résultat d'idempotence dans la même transaction. En cas de conflit, annuler et demander un nouveau plan.
6. **Après commit** : invalidations existantes (ADR 0174) et nettoyage des objets temporaires. Les objets validés doivent être accessibles au moment où une référence DB devient visible ; en cas de rollback, compensation sur les seuls objets créés par cet import, tâche de récupération si interruption. Un template installé au préalable et partagé n'est jamais supprimé pour compenser un échec. Aucun message, fiche événementielle ou livraison de webhook généré par le provisioning. Activation/publication et test volontaire après validation ; si le modèle de lien ne permet pas un état brouillon fiable, ne remettre aucun jeton public avant succès et arbitrer l'activation explicite dans le lot d'implémentation.

### Atomicité et idempotence

Transaction PostgreSQL unique pour toutes les écritures propres au nouvel assistant. Les appels au stockage objet ou à l'installateur de templates ne peuvent pas faire partie d'une transaction distribuée ACID : staging et compensation explicites. Installation d'un template manquant autorisée comme prérequis distinct validé et affiché ; pas de garantie de rollback d'un package partagé. Réutiliser les révisions transactionnelles existantes, ne pas introduire de cache d'import ou d'autorisation. Même clé d'idempotence et même plan = même résultat, sans nouveau lien ni double fiche ; même clé et contenu différent = conflit. Deux imports intentionnels avec deux clés créent deux assistants distincts.

### Décision de compensation physique — B06.B

Décision du mainteneur : pour cette version, la cohérence logique et transactionnelle est prioritaire sur la reprise automatique des crashes.

- La transaction PostgreSQL B04 reste l’autorité : aucune donnée métier partielle, aucun chatbot à moitié créé, aucun doublon d’idempotence.
- Les fichiers sont préparés et journalisés avant écriture ; en cas d’échec avant COMMIT, une compensation synchrone supprime les objets créés par cette opération uniquement.
- Aucun worker automatique de reprise de crash n’est requis dans cette version.
- `cleanup_pending` est un résidu explicite à traiter manuellement ; il ne doit jamais être présenté comme un succès d’import.
- Le système ne garantit pas l’absence d’orphelin physique dans les cas rares suivants : arrêt brutal entre PUT et compensation, DELETE indisponible, issue de COMMIT inconnue.
- Dans ces cas, la sécurité métier impose de ne jamais supprimer un objet potentiellement référencé : le journal et l’inventaire sont conservés, l’anomalie est signalée, et le nettoyage reste manuel.
- Une réponse COMMIT incertaine ne doit pas être interprétée comme un rollback ; le client rejoue la même clé et le résultat 0133 fait foi.
- Les alias et quotas de plusieurs templates planifiés sont évalués cumulativement avant écriture et revalidés sous verrou au commit, sans réservation persistante.

Cette décision accepte explicitement un risque résiduel d’objet orphelin physique en panne rare, en échange d’une garantie stricte contre la corruption logique, les doublons et les états intermédiaires métier.

### Webhooks et événements de fiches

Exporter l'endpoint et les cinq déclencheurs existants, les mappings, les paramètres HTTP et de reprise, le mode d'auth et les références de secrets. Un endpoint sans trigger est manuel. Ne pas ajouter de nouveaux événements au runtime. Les déclencheurs `field_filled` et `fields_filled` désignent des champs du snapshot de collecte (groupe ET pour le second). Le webhook sans `ficheKey` a un scope global au chatbot ; le code actuel valide contre la fiche primaire, ne pas élargir ce comportement ; vérifier les autres fiches applicables avant activation et signaler l'ambiguïté. Vérifier que chaque mapping requis est garanti par tous les triggers, y compris les champs conditionnels et les pièces jointes. Ne pas confondre les permissions de restitution `fieldUsage` avec l'autorisation de transmettre des données à un tiers.

Tous les endpoints sont désactivés à l'import, même si le document indique une activation souhaitée. Les secrets ne sont ni exportés ni importés depuis le JSON : renseigner les slots séparément, en mémoire côté serveur au commit puis chiffrement via la persistance existante. Si les secrets requis sont absents, le plan complet ne peut pas être appliqué ; l'utilisateur peut explicitement choisir d'omettre les endpoints concernés avec rapport de perte, ou terminer la résolution. Ne pas persister un endpoint invalide. Les URL cibles, redirections, paramètres et corps sont sensibles ; vérifier avant export (masquer secrets déclarés et détecter les secrets intégrés dans URL/texte, avec revue si doute). Validation SSRF, DNS/redirections et TLS existantes conservées et recontrôlées à l'activation et à l'envoi. Aucun test HTTP automatique, aucun rejeu d'événement, aucun export des livraisons ou payloads de conversation.

## Sécurité, multitenance et RBAC

### Deux périmètres de portabilité indépendants

Le choix configuration seule / configuration avec données est indépendant du choix JSON / archive autonome. Les modèles, versions, snapshots de collecte, paramètres, règles de sélection, bindings et définitions de webhooks sont de la configuration. Les fiches instanciées, valeurs, sous-fiches et fichiers de fiches sont des données métier. Les contenus éditoriaux des paramètres, prompts, exemples et packages peuvent néanmoins être sensibles : configuration seule ne signifie pas anonymisation. Les ressources de présentation nécessaires (assets de paramètres et packages de templates) sont des dépendances distinctes des fichiers de fiches et soumises à leurs propres autorisations.

- Export par défaut : configuration et définitions, sans fiches ni fichiers de fiches. L'utilisateur peut inclure explicitement des fiches autorisées, puis leurs fichiers. Aucun export massif implicite, même en mode `all`. Afficher le périmètre et les quantités autorisées avant confirmation ; ne pas révéler l'existence ou les métadonnées d'objets non autorisés.
- Import par défaut : configuration seule. Si le document contient des fiches, proposer explicitement leur création et l'import des fichiers associés. Les données non retenues ne sont ni persistées ni utilisées pour résoudre une référence. Le plan est recalculé après modification de ces choix. Une sélection dépendante de fiches omises reste non résolue jusqu'au mapping autorisé ou à la réduction explicitement acceptée ; jamais de fallback `all` ni d'omission silencieuse.
- Un export sans données conserve les sélections au moyen de références locales opaques sans titre, valeur, aperçu, identifiant réel, URL signée ou clé de stockage de fiche. Les références sont nécessaires pour exprimer la configuration, mais ne confèrent aucun droit de lecture. Une référence non résolue bloque l'import complet. L'aperçu et les rapports ne doivent pas exposer de données métier à une personne sans permission de lecture et d'export correspondante.
- Les conversations, prospects, fiches issues d'historiques de collecte client, brouillons, pièces jointes de conversations, utilisateurs, rôles, historiques d'événements/livraisons, secrets et jetons sont hors périmètre de cette fonctionnalité. Les fiches de démonstration admissibles restent soumises aux règles de confidentialité et aux droits de leur organisation. Pas de contournement par un asset, une sous-fiche, un mapping, un champ libre ou un package.

### Permissions proposées (nouvelles actions, pas de nouveaux rôles)

Le code inspecté (`src/domain/rbac.ts`, `src/app/api/_lib/require-user.ts`) dispose des cinq rôles système et du flag super-admin. Ajouter au catalogue d'actions existant :

| Action nouvelle | Admin | Marketeur | Lecteur | Opérateur | Utilisateur assistant |
|---|---|---|---|---|---|
| `links:import` | Oui | Oui | Non | Non | Non |
| `links:export` | Oui | Oui | Non | Non | Non |
| `links:import_data` | Oui | Oui | Non | Non | Non |
| `links:export_data` | Oui | Non | Non | Non | Non |

Ces quatre actions s'ajoutent aux contrôles métier existants, ne les remplacent pas. Elles concernent les bundles seulement et ne modifient pas les permissions des autres API (notamment l'export individuel de modèle ou de fiche). Les permissions de données exigent également l'action de base `links:import` ou `links:export`. L'ADR 0166 pourra ultérieurement permettre leur délégation via rôles personnalisés ; ne pas implémenter cette refonte RBAC dans ce chantier.

| Opération orchestrée | Permissions cumulatives / règles existantes (à revérifier sur HEAD) |
|---|---|
| Inspection/confirmation d'import | `links:import` + `links:create`, droits de lecture nécessaires à la résolution ; aucune écriture en preview |
| Export configuration | `links:export` + `links:list`, accès réel au chatbot et droits de lecture de chaque dépendance : `fiches_collecte:read`, `visualtemplates:read`, `confidentialites:read`, `webhooks:read`, `ai:read` lorsque concernés |
| Créer modèles/versions | `fiches_collecte:create` ; toute autre action requise par le service natif ; modèle existant en lecture seule, pas de mutation implicite |
| Importer fiches et fichiers de fiches | `links:import_data` + `project:write`, droits et limites natifs de création/upload |
| Exporter fiches, sous-fiches et fichiers de fiches | `links:export_data` + `project:read` et contrôle individuel des objets ; fichiers liés et autorisés uniquement |
| Créer binding local | `visualtemplates:create` (garde actuelle des bindings), plus droits natifs sur le lien et les modèles ; jamais modifier un défaut partagé |
| Importer/installer template d'organisation | `visualtemplates:upload` pour import, `visualtemplates:install` pour installation selon opération ; import dans le catalogue plateforme réservé au super-admin, hors provisionnement d'organisation |
| Exporter package ou asset de présentation | droits de lecture/téléchargement et de redistribution applicables au package/asset ; pas d'accès direct au stockage ni de droit implicite créé par `links:export` ; si aucun chemin autorisé ne permet de livrer les octets, bloquer ou fournir une référence avec omission explicite |
| Créer politique de confidentialité | `confidentialites:create` ; réemploi en lecture sans modification |
| Créer webhook et résoudre ses secrets | `webhooks:create` + droits natifs ; activation ultérieure soumise à `webhooks:update` et contrôles existants ; `webhooks:trigger` ne permet pas la création |
| Affecter fournisseur/modèle IA | `ai:assign` + contrôle `assertAssignableProvider` ; jamais importer de credentials |

Avec la matrice actuelle, un marketeur peut importer/exporter la configuration et importer des fiches, mais ne peut pas exporter leurs données, créer des bindings, créer des webhooks ou installer/importer des templates d'organisation. Un admin possède les droits d'organisation sous réserve des contrôles de propriété, quotas et règles métier ; le super-admin n'a pas d'accès transversal implicite pour une opération de bundle. L'absence d'autorisation sur un composant obligatoire bloque le plan complet ; demander à un acteur autorisé de réaliser l'opération séparément ou de reprendre l'import. Une omission facultative exige un choix explicite et un plan cohérent, sans référence pendante ; ne pas permettre de contourner un refus en appelant directement le commit. L'interface masque les actions indisponibles, mais la décision de sécurité appartient au serveur.

### Isolation des organisations et portée des données

- L'organisation source pour l'export et cible pour l'import est l'organisation active de la session authentifiée, non un champ du bundle ou un UUID transmis par le client. Exiger une organisation active non suspendue, y compris pour le super-admin. Refuser une membership absente/révoquée pour un acteur ordinaire. Les API publiques, visiteurs et jetons de conversation ne donnent aucun accès à ces opérations ; aucune extension aux clés API existantes sans décision distincte.
- Toute lecture, résolution, création et lecture d'objet stocké est filtrée par l'organisation active et les ACL métier. Les catalogues de templates réellement accessibles constituent la seule exception de lecture partagée, via les mécanismes normaux. Pas de recherche de modèle, fiche ou asset dans un autre tenant ; même un hash identique n'est pas une preuve de propriété. Les références du bundle n'accordent aucun droit. Les erreurs ne révèlent pas l'existence de ressources étrangères.
- Le transfert inter-organisations est un export autorisé dans A suivi d'un nouvel import autorisé dans B ; aucun accès direct de B aux données de A. Nouveaux IDs et références de stockage pour les objets créés, réemploi seulement dans le tenant cible avec contrôle de compatibilité et d'autorisation. Aucun utilisateur, rôle, membership, permission ou quota d'organisation n'est importé.
- Portée des fiches importées : `global` devient `restricted` au nouveau lien (`self`) par défaut ; `restricted` reste restreint à `self` seulement si cette relation était exportable, sinon aucune association ; `none` reste `none` ; `inherit` est résolu selon la portée effective puis confiné, sans élargissement. Une fiche non accessible au chatbot source ne devient pas accessible au chatbot importé par simple réécriture. Les nouveaux modèles sont également confinés et leurs défauts ne doivent pas exposer de futures fiches aux autres chatbots. Toute exception globale doit être une décision séparée, explicite, autorisée par les contrôles natifs et évaluée dans le plan ; aucun élargissement automatique ni changement de portée d'un modèle/record réutilisé. Les fiches non accessibles restent non sélectionnables. `fieldUsage` est une politique d'exploitation conversationnelle et ne remplace jamais une autorisation de lecture/export.
- Les sélections dynamiques `all` sur un modèle réutilisé ou les contrats de données peuvent exposer des données locales non contenues dans le bundle : prévisualiser et confirmer la portée effective, ou bloquer ; préserver `selected: []` et les restrictions. L'import ne doit pas altérer le comportement d'autres chatbots.

### Contrôles temporels et audit

Réévaluer l'acteur, l'organisation, les permissions cumulatives, les droits sur chaque dépendance, quotas et révisions à chaque opération serveur, à la confirmation transactionnelle et avant la remise d'un export ou d'un fichier préparé. Le plan et son idempotence sont liés à l'acteur et à l'organisation ; revalidation après révocation/changement de rôle ou de tenant, même sur un retry. Aucun lien de téléchargement public réutilisable ; réponses d'export non mises en cache partagée. Réutiliser les mécanismes d'audit existants ou un port d'audit adapté : acteur, organisation, lien (si créé/existant), type d'opération, options, quantités autorisées, résultat, date et identifiant de corrélation, y compris refus significatifs. Ne jamais journaliser le JSON brut, valeurs des fiches, prompts, secrets, payloads ou URLs signées. Les erreurs et rapports sont filtrés par les mêmes droits que les lectures. Aucun appel IA ni exécution de webhook à l'import.

## Interfaces et séparation hexagonale

Proposition d'API authentifiée : `POST /api/links/[id]/export` (options JSON explicites, téléchargement privé), `POST /api/links/import/preview`, `POST /api/links/import` ; choix final des routes selon conventions existantes. `GET /api/chatbot-bundles/schema` expose le JSON Schema du format, généré/maintenu avec le parseur. UI : importer fichier ou coller JSON, aperçu, résoudre, confirmer, rapport et ouvrir l'assistant. Export depuis le chatbot, options données/fichiers/packages/IA. Skill séparé pour générer un chatbot, avec schéma, catalogue des manifestes exacts et exemples fictifs. L'IA ne doit jamais avoir besoin d'un UUID interne.

Domaine : types et validation pure du format. Application : use cases export, inspect, build plan, import ; réutilisation des ports métier. Infrastructure : composition transactionnelle PostgreSQL, stockage et archive. Composition root : authentification, RBAC, limites. Un port d'orchestration transactionnelle peut être nécessaire ; ne pas dupliquer les repositories existants. Aucune dépendance framework dans le domaine/application. Pas de changement des moteurs Index/Search/Hybride/Search V2, du runtime conversationnel, du SDK runtime, des templates ou du cache.

## Alternatives rejetées

- Dump SQL : identifiants et données d'exploitation non portables.
- Rejouer des appels REST CRUD successifs : risque d'états partiels, élargissement des scopes et effets de bord.
- Générer un chatbot par nouvel appel IA à l'import : non déterministe et coûteux.
- JSON monolithique avec toutes les vidéos Base64 : taille, mémoire, validation, transfert difficiles.
- Installer automatiquement un template de provenance inconnue : risque de supply chain et contournement des validations.

## Lots de réalisation

| Lot | Livrable / sortie attendue |
|---|---|
| B01 | Inventaire vérifié sur HEAD, matrice d’actions proposée et tests de couverture sécurité, JSON Schema Draft 2020-12, parseur strict, contrat des références, jeux de fixtures et tests de couverture. Pas d'écriture. |
| B02 | Export cohérent et graphe de dépendances, opt-in données, RBAC par objet, audit et rapport de complétude ; fixtures réelles anonymisées. |
| B03 | Preview, résolution, collisions, contrôle RBAC cumulatif, opt-in import données, quotas, scopes, secret slots, validation dry-run. |
| B04 | Import JSON transactionnel, modèles, versions, fiches, canaux, bindings, confidentialité, webhooks désactivés, revalidation des droits, audit, idempotence et rollback. |
| B05 | UI import/export, publication/activation explicites, skill IA et exemples, recette en préproduction. |
| B06 | ZIP autonome, packages et binaires, staging/compensation, sécurité archives ; même manifeste JSON. |

Le lot B04 doit inclure les webhooks dès la première livraison complète du JSON ; ne pas reporter la modélisation des triggers à un format ultérieur. B06 complète le transfert physique, pas la définition des dépendances. Les lots ne doivent pas devenir un chantier de refonte générale.

## Qualification et critères d'acceptation

- Round-trip entre deux organisations distinctes (et installations distinctes pour B06) : équivalence canonique du comportement configuré, versions et mappings, politiques, contenus et automatisations, hors IDs, dates locales, secrets, activation et décisions de portée explicitement acceptées.
- Démo générée de zéro par un agent externe : import sans UUID, sans IA serveur supplémentaire ; fonctionnement des missions et du template sélectionné.
- Tous types de champs, sous-fiches, tableaux, fichiers, paramètres imbriqués, snapshots différents du courant, versions de bindings, statuts et sélections vides.
- Webhooks : cinq déclencheurs, manuel, mappings obligatoires incompatibles refusés, secrets manquants refusés, endpoint désactivé, zéro livraison pendant l'import. Après configuration/activation explicite, déclencher une vraie collecte sur un serveur de test contrôlé.
- Réemploi/renommage, modèles verrouillés, isolation inter-org, aucune extension de portée et aucune mutation du défaut de binding, accès aux fichiers révoqué, absence de secrets dans exports et logs.
- Matrice des cinq rôles + super-admin avec/sans organisation active ; refus sans droit de base ou droit cumulatif, preview/commit/téléchargement directs, changement de tenant, révocation de membership/permission entre aperçu et commit, retry idempotent après révocation, organisation suspendue. Aucun renseignement sur un objet inter-tenant.
- Configuration seule sans données, titres de fiches ni binaires de fiches ; opt-in distinct import/export, refus du marketeur sur export data y compris sous-fiches/assets, sélection sans données non résolue, refus d’un binding/webhook non autorisé, portée `global`/`inherit` confinée et aucun élargissement sur réemploi, audit sans contenu ni secrets.
- Injection de panne à chaque étape, concurrence sur clé/quota, revalidation plan périmé, retry idempotent, interruption stockage, zip bomb/path traversal, absence d'objets orphelins et de lien partiel.
- Typecheck, Biome, unitaires, PostgreSQL jetable, build, tests navigateur, test inter-nœuds de visibilité après import. Aucun déploiement production dans ce chantier sans décision distincte.

## Conséquences

Le format devient un contrat public versionné. Les nouveaux paramètres métier devront être ajoutés à l'inventaire de portabilité et au test de couverture. Une fonctionnalité non portable est signalée, pas ignorée. Les échanges de bundles peuvent partager des données sensibles et de la propriété intellectuelle : export soumis à droits et sélection explicite. Un bundle peut être techniquement valide sans produire une réponse IA identique (fournisseur, contexte, données dynamiques) ; le round-trip mesure l'équivalence de configuration, non l'identité mot à mot des réponses.
