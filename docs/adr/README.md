# ADR — ONIR CMS

Index des décisions d'architecture d'ONIR CMS.
Les ADR sont immuables une fois acceptées ; toute évolution passe par une nouvelle
ADR qui remplace la précédente.

| ID | Titre | Statut |
|---|---|---|
| [0001](0001-socle-nextjs-16-app-router.md) | Socle Next.js 16 App Router + TypeScript strict | Accepté |
| [0002](0002-architecture-couches.md) | Architecture en couches (domain / application / infrastructure) | Accepté |
| [0003](0003-postgres-pg-sql.md) | PostgreSQL dédié via `pg` et SQL brut | Accepté |
| [0004](0004-auth-sessions-cookie.md) | Authentification par session cookie + hachage scrypt | Accepté |
| [0005](0005-rbac-matrice-roles.md) | Matrice de rôles centralisée `can(role, action)` | Accepté |
| [0006](0006-ia-infomaniak-openai-compat.md) | IA Infomaniak OpenAI-compatible (chat) | Accepté |
| [0007](0007-liens-chat-specifique-standard.md) | Liens de chat spécifique / standard | Accepté |
| [0008](0008-fiche-projet-markdown.md) | Fiche projet Markdown téléchargeable | Accepté |
| [0011](0011-modeles-raisonnement-db.md) | Modèles de raisonnement pilotés par la base | Accepté |
| [0012](0012-base-connaissances-mini-rag.md) | Base de connaissances — mini-RAG par sélection de titres | Accepté |
| [0013](0013-medias-phototheque-liens.md) | Médias — photothèque et liens proposés par l'IA | Accepté |
| [0016](0016-suivi-conversations.md) | Suivi des conversations (statut, reprise, fiche a posteriori) | Accepté |
| [0017](0017-fiches-multiples-archivage-conversations.md) | Fiches multiples par conversation & archivage des conversations | Accepté |
| [0018](0018-confidentialite-consentement.md) | Politiques de confidentialité & consentement du visiteur | Accepté |
| [0019](0019-templates-visuels-package-ui.md) | Templates visuels — packages UI-only (norme et contrat hôte v1) | Accepté |
| [0020](0020-capacites-coeur-etat-visiteur-connaissances.md) | Capacités du cœur exposées aux templates — état du visiteur & connaissances | Accepté |
| [0021](0021-retex-template-immersif-3d.md) | RETEX template immersif — règles de développement d'un site 3D (performance, tactile, assets async) | Accepté |
| [0022](./0022-contrat-asset-avatar-3d.md) | Contrat d'asset 3D (avatar) et validation automatique en CI | Accepté |
| [0023](./0023-variables-parametrables-templates.md) | Variables paramétrables des templates visuels | Accepté |
| [0024](./0024-sdk-javascript-templates.md) | SDK JavaScript des templates visuels (`@onirtech/template-sdk`) | Accepté |
| [0025](./0025-multitenancy-organisations.md) | Multitenancy par organisation | Accepté |
| [0026](./0026-ressources-de-donnees-templates.md) | Ressources de données des templates visuels — contrats déclarés et fournisseurs SQL | Accepté |
| [0027](./0027-categories-et-cles-de-rattachement.md) | Catégories partagées et clés de rattachement scalaires | Accepté |
| [0028](./0028-contrat-album-template-immersif.md) | Contrat `album` distinct du contrat `library` (template immersif) | Accepté |
| [0029](./0029-fournisseurs-ia-openai-compatible.md) | Fournisseurs IA OpenAI-compatible et modèle par lien | Accepté |
| [0030](./0030-catalogue-modeles-fournisseur.md) | Catalogue de modèles par fournisseur | Accepté |
| [0032](./0032-chat-test-modeles-ia.md) | Chat de test des modèles IA | Accepté |
| [0033](./0033-modes-identification-visiteurs.md) | Modes d’identification des visiteurs — contact, anonyme, OTP, interne | Accepté |
| [0034](./0034-champs-fichier-pieces-jointes-prospection.md) | Champs fichier et pièces jointes de prospection | Accepté |
| [0035](./0035-webhooks-sortants-modeles-raisonnement.md) | Webhooks sortants configurables par modèle de raisonnement | Accepté |
| [0036](./0036-configuration-secrets-applicatifs.md) | Configuration des secrets applicatifs depuis le panneau | Accepté |
| [0037](./0037-environnements-preprod-release.md) | Environnements de préproduction, runners et cadence de release | Accepté |
| [0038](./0038-assistance-ia-modeles-raisonnement.md) | Assistance IA de création des modèles de raisonnement | Accepté |
| [0039](./0039-reglages-libres-mode-simple.md) | Réglages libres du mode Simple (langue, ton, garde-fous, champs) | Accepté |
| [0040](./0040-surface-widget-liens-chat.md) | Surface widget des liens de chat et intégration externe | Accepté |
| [0041](./0041-canaux-diffusion-multiples-liens-chat.md) | Canaux de diffusion multiples des liens de chat | Accepté |
| [0042](./0042-api-publique-v1.md) | API publique v1 — contrat OpenAPI, scopes et architecture | Accepté |
| [0043](./0043-intervention-humaine-operateur-chat.md) | Intervention humaine dans les conversations et rôle « Opérateur chat » | Accepté |
| [0044](./0044-notifications-tableau-de-bord.md) | Notifications du tableau de bord — cloche, compteur non lu et historique | Accepté |
| [0045](./0045-champs-conversation-collectes.md) | Champs de conversation collectés et édition humaine | Accepté |
| [0046](./0046-incidents-conversation-alertes.md) | Incidents de conversation et alertes d’intervention | Accepté |
| [0047](./0047-extraction-structuree-multi-fournisseurs.md) | Extraction structurée multi-fournisseurs — capacités, raisonnement et fallback | Accepté |
| [0048](./0048-quotas-chatbot.md) | Quotas par chatbot — fiches à vie et budget de tokens | Accepté |
| [0049](./0049-configuration-chatbot-fiches-collecte.md) | Configuration du chatbot, fiches de collecte et conversations 0..N fiches | Accepté |
| [0050](./0050-fiches-collecte-reutilisables-versionnees.md) | Fiches de collecte réutilisables et versionnées | Accepté |
| [0051](./0051-brouillons-persistants-creation-chatbot.md) | Brouillons persistants de création de chatbot | Accepté |
| [0052](./0052-selection-donnees-globales-chatbot.md) | Sélection des données globales par configuration chatbot | Accepté |
| [0053](./0053-sauvegarde-obligatoire-nettoyage-controle.md) | Sauvegarde obligatoire et nettoyage contrôlé des données | Accepté |
| [0054](./0054-resume-manuel-conversation.md) | Résumé manuel de conversation, indépendant des fiches | Accepté |
| [0055](./0055-fiches-independantes-modele-raisonnement.md) | Fiches indépendantes du modèle de raisonnement et liées à 0..N chatbots | Accepté |
| [0056](./0056-creation-manuelle-depuis-fiche-collecte.md) | Création manuelle d’une fiche depuis une fiche de collecte | Accepté |
| [0057](./0057-api-publique-medias-connaissances.md) | API publique des médias et des connaissances | Accepté |
| [0058](./0058-ia-usages-clusters.md) | IA par usage, clusters et overrides par chatbot | Accepté |
| [0059](./0059-fallback-heuristique-chatbot.md) | Fallback heuristique des chatbots — questions/réponses fermées et fiche existante | Accepté |
| [0060](./0060-creation-chatbot-assistee-ia.md) | Création de chatbot assistée par IA — préremplissage supervisé | Accepté |
| [0062](./0062-suppression-legacy-modeles-raisonnement.md) | Suppression du stack legacy « modèles de raisonnement » | Accepté |
| [0063](./0063-couleurs-site-vers-variables-template.md) | Extraction et mapping des couleurs du site vers les variables de template | Remplacé |
| [0064](./0064-remplissage-ia-parametres-statiques.md) | Remplissage assisté des paramètres statiques de template | Accepté |
| [0065](./0065-catalogue-ia-partage-quotas-organisation.md) | Catalogue IA partagé, quotas par organisation et provisioning des invitations | Accepté |
| [0066](./0066-profils-de-limites-vivants.md) | Profils de limites vivants | Accepté |
| [0067](./0067-outils-internes-fiches-statuts-qualification.md) | Outils internes sur les fiches et statuts de qualification | Accepté |
| [0068](./0068-missions-chatbot-sources-information.md) | Missions du chatbot et sources d'information | Accepté |
| [0069](./0069-creation-chatbot-assistant-conversationnel.md) | Création de chatbot par assistant conversationnel — intake, génération et revue | Accepté |
| [0070](./0070-resolution-conflits-connaissances-creation.md) | Résolution des conflits de connaissances à la création d’un chatbot | Accepté |
| [0071](./0071-texte-fourni-source-connaissances-chatbot.md) | Texte fourni comme source de connaissances du chatbot | Accepté |
| [0072](./0072-import-connaissances-ia.md) | Import de connaissances assisté par IA | Accepté |
| [0073](./0073-selection-medias-independante.md) | Sélection média indépendante et portée explicite | Accepté |
| [0074](./0074-temps-reel-multi-instance.md) | Temps réel multi-instance — bus local, Valkey et repli polling | Accepté |
| [0075](./0075-modes-deploiement-mono-multi.md) | Modes de déploiement mono-instance et multi-instance | Accepté |
| [0076](./0076-strategie-cache-valkey.md) | Cache runtime local par nœud Next.js | Accepté — v1 |
| [0077](./0077-template-starter-defaut-et-couleurs-ia.md) | Template Starter par défaut et génération IA des couleurs | Accepté |
| [0078](./0078-acces-prive-wireguard-services-donnees.md) | Accès privés aux services de données via WireGuard | Accepté |
| [0079](./0079-rate-limit-ia-bottleneck-multinode.md) | Rate limiting IA avec Bottleneck en mono et multi-instance | Accepté |
| [0080](./0080-type-image-parametres-template.md) | Type image générique pour les paramètres de template | Accepté |
| [0081](./0081-personnalisation-generique-parametres-template.md) | Personnalisation générique des paramètres de template par l’IA | Accepté |
| [0082](./0082-collecte-semi-heuristique-formulaire-multifiche.md) | Collecte semi-heuristique — formulaire assisté et ciblage des instances de fiche | Accepté |
| [0083](./0083-composition-generique-fiches.md) | Composition générique de fiches — relations 1..1 et 1..n | Accepté |
| [0085](./0085-evitement-fee-controles-interactifs.md) | Évitement automatique de la fée ONIR sur les contrôles interactifs | Accepté |
| [0088](./0088-api-plateforme-service-a-service.md) | API plateforme — authentification service-à-service | Accepté |
| [0089](./0089-limite-messages-organisation.md) | Limite de messages par organisation | Accepté |
| [0090](./0090-quota-stockage-organisation.md) | Quota global de stockage par organisation | Accepté |
| [0091](./0091-templates-organisation-upload-installation.md) | Templates visuels gérés par organisation — upload, installation et désinstallation | Accepté |
| [0092](./0092-navigation-post-authentification-document-complet.md) | Navigation post-authentification — rechargement document complet | Accepté |
| [0093](./0093-suggestion-reponse-ia-prise-en-main-humaine.md) | Suggestion de réponse IA en prise en main humaine | Accepté |
| [0094](./0094-cache-chaud-chatbots-hot-set-lru.md) | Cache chaud des chatbots — hot set LRU borné par nœud | Accepté |
| [0095](./0095-parametres-statiques-structures.md) | Paramètres statiques structurés des templates — objets et tableaux | Accepté |
| [0096](./0096-conservation-limites-messages-stockage.md) | Conservation des limites de messages et de stockage dans les profils | Accepté |
| [0097](./0097-medias-illustration-configurable-limite.md) | Illustration des réponses par la photothèque — réglage UI, conservation et limite non bloquante | Accepté |
| [0098](./0098-limite-parametres-templates-64.md) | Limite des paramètres de template portée à 64 | Accepté |
| [0099](./0099-identification-email-otp-multitenant.md) | Identification visiteur par email OTP — transport multi-tenant et portail hôte | Accepté |
| [0100](./0100-webhooks-evenementiels-cycle-vie-fiches.md) | Webhooks événementiels sur le cycle de vie des fiches — outbox et déclenchement par transition | Accepté |
| [0101](./0101-contrat-payload-webhooks-automatiques.md) | Contrat de payload des webhooks automatiques — champs garantis et garde d'exécution | Accepté |
| [0102](./0102-contexte-runtime-erreurs-fiche-webhooks-ia.md) | Contexte runtime des erreurs de fiche et webhooks pour les réponses IA | Accepté |
| [0103](./0103-cycle-vie-versions-templates-test-desactivation.md) | Cycle de vie des versions de templates — test, erreur, désactivation, désinstallation sécurisée et retour arrière | Proposé |
| [0104](./0104-sessions-apercu-token-court.md) | Sessions d’aperçu éphémères — token court à la place des paramètres dans l’URL | Proposé |
| [0105](./0105-mode-edition-rapide-templates.md) | Mode d’édition rapide des templates visuels — curseur d’inspection et variables contextuelles | Proposé |
| [0106](./0106-build-standalone-domaine-personnalise-chatbot.md) | Build standalone et domaine personnalisé par chatbot | Proposé |
| [0107](./0107-build-standalone-telechargeable.md) | Build standalone téléchargeable pour hébergement autonome | Proposé |
| [0108](./0108-structured-template-editor-v2.md) | Structured Template Editor V2 — séparer les données du modèle d’édition | Proposé |
| [0109](./0109-edition-template-assistee-ia-resolution-cible.md) | Édition assistée des templates par IA — résolution de cible sans curseur | Proposé |
| [0110](./0110-template-skills-installes-avec-version.md) | Skills de template installés avec la version du template | Proposé |
| [0111](./0111-planner-edition-ia-references-retry.md) | Planner d’édition IA, références symboliques et retry borné | Proposé |
| [0112](./0112-plan-dsl-et-compilateur-operations.md) | Plan DSL et compilateur d’opérations pour l’édition IA | Proposé |
| [0113](./0113-boucle-agentique-fidele.md) | Boucle agentique fidèle pour l’édition IA de l’interface de template | Proposé |
| [0114](./0114-human-in-loop-workflow-agentique.md) | Human-in-loop dans la boucle agentique d’édition de template | Proposé |
| [0115](./0115-unset-references-optionnelles.md) | Sémantique `unset` pour les références optionnelles | Proposé |
| [0116](./0116-coherence-transactionnelle-apercu-candidat.md) | Cohérence transactionnelle de l’aperçu candidat | Proposé |
| [0117](./0117-contexte-conversationnel-planner.md) | Contexte conversationnel transmis au planner agentique | Proposé |
| [0118](./0118-skills-composition-et-routage-contextuel.md) | Skills de composition et routage contextuel générique | Proposé |
| [0119](./0119-session-agentique-mission.md) | Session agentique par mission utilisateur | Proposé |
| [0120](./0120-delais-annulation-boucle-agentique.md) | Délais et annulation cohérents dans la boucle agentique | Proposé |
| [0121](./0121-memoire-operationnelle-mission.md) | Mémoire opérationnelle de mission et validation préalable | Proposé |
| [0122](./0122-orchestration-adaptative-missions-agentiques.md) | Orchestration adaptative des missions agentiques complexes | Proposé |
| [0123](./0123-mission-conversationnelle-unifiee.md) | Mission conversationnelle unifiée et validation inline | Proposé |

| [0124](./0124-persistance-cycle-vie-mission.md) | Persistance et cycle de vie des missions agentiques | Proposé |
| [0125](./0125-checkpoints-preuves-revisions.md) | Cohérence transactionnelle des checkpoints, preuves et révisions | Proposé |
| [0126](./0126-contrat-objectif-interactions-humaines.md) | Contrat d’objectif et sémantique des interactions humaines | Proposé |
| [0127](./0127-robustesse-exceptions-budget.md) | Robustesse des exceptions et budget IA réel | Proposé |
| [0128](./0128-perception-visuelle-decouplage-template.md) | Perception visuelle générique et découplage du template | Proposé |
| [0129](./0129-orchestration-adaptative.md) | Orchestration adaptative des objectifs | Proposé |
| [0130](./0130-absorption-session-agentique-conversation.md) | Absorption de la session agentique par la conversation | Proposé |
| [0131](./0131-politique-contexte-ia-performance.md) | Politique de contexte IA : performance avant économie de tokens | Proposé |
| [0132](./0132-cycle-vie-demande-mission.md) | Cycle de vie demande ↔ mission | Proposé |
| [0133](./0133-inspection-entites-rendu-template.md) | Inspection générique des entités de rendu du template | Proposé |
| [0134](./0134-recherche-preuves-dom-apercu.md) | Recherche intelligente de preuves dans le DOM de l’aperçu | Proposé |
| [0135](./0135-rapport-echec-structure-et-reformulation-ia.md) | Rapport d’échec structuré et reformulation IA | Proposé |
| [0136](./0136-resume-contexte-conversationnel.md) | Résumé structuré du contexte conversationnel | Proposé |
| [0137](./0137-propriete-ressources-ia-partagees.md) | Propriété des ressources IA partagées et administration en lecture seule | Proposé |
| [0138](./0138-assistants-internes-identification-acces.md) | Identification et accès des assistants internes ONIR-CMS | Proposé |
| [0139](./0139-historique-conversations-templates-sdk.md) | Historique des conversations dans les templates et le SDK | Proposé |
| [0140](./0140-socle-unifie-modeles-fiches.md) | Socle unifié des modèles de fiches | Proposé |
| [0141](./0141-strategies-recuperation-fiches.md) | Stratégies de récupération des fiches | Proposé |
| [0142](./0142-portee-modeles-fiches.md) | Portée des modèles de fiches | Proposé |
| [0143](./0143-migration-modeles-par-defaut.md) | Modèles par défaut et migration des données | Proposé |
| [0144](./0144-adaptateurs-api-routes-templates.md) | Adaptateurs APIs, routes et templates | Proposé |
| [0145](./0145-ia-creation-chatbot-import-connaissances.md) | IA de création de chatbot et import de connaissances | Proposé |
| [0146](./0146-runtime-conversation-unifie.md) | Runtime conversation unifié | Proposé |
| [0147](./0147-ui-donnees-permissions-fiches.md) | UI données et permissions fiches | Proposé |
| [0148](./0148-contrat-sources-conversationnelles.md) | Contrat de sources conversationnelles génériques | Proposé |
| [0149](./0149-politiques-exploitation-champs.md) | Politiques d’exploitation des champs des sources conversationnelles | Proposé |
| [0150](./0150-selection-finale-sources-conversationnelles.md) | Sélection finale des sources conversationnelles (lot 02.B) | Proposé |
| [0151](./0151-sources-conversationnelles-imbriquees.md) | Composition des sources conversationnelles (lot 03) | Proposé |
| [0152](./0152-resolution-generique-ressources-fiches.md) | Résolution générique des ressources de fiches (lot 04) | Proposé |
| [0153](./0153-restitution-differee-sources-conversationnelles.md) | Publication différée des sources conversationnelles (lot 05.A) | Remplacé par 08.D2 |
| [0154](./0154-stabilisation-runtime-sources-host-sdk.md) | Stabilisation du runtime des sources, Host et SDK (lot 06) | Proposé |
| [0159](./0159-migration-immersive-sources-conversationnelles.md) | Migration d’Immersive vers les sources conversationnelles génériques (lot 07.B) | Proposé |
| [0161](./0161-donnees-dynamiques-templates-depuis-fiches.md) | Données dynamiques des templates depuis les modèles de fiches (lot 08) | Proposé |
| [0162](./0162-export-import-modeles-fiches.md) | Export et import JSON des modèles de fiches | Proposé |
| [0163](./0163-index-projection-donnees-template.md) | Index de projection pour les données de template | Proposé |
| [0164](./0164-conditions-filtres-fiches-templates.md) | Conditions déclaratives des données de fiches | Accepté |
| [0165](./0165-suppression-runtime-sql-templates.md) | Suppression du runtime SQL legacy des templates | Accepté |
| [0166](./0166-rbac-personnalisable-organisations.md) | RBAC personnalisable par organisation | Accepté |
| [0167](./0167-limites-candidats-recuperation.md) | Limites configurables des candidats de récupération | Proposé |
| [0168](./0168-search-v2-planificateur-ia-postgresql.md) | Search V2 : planificateur IA contraint sur PostgreSQL | Refusé — remplacé par 0169 |
| [0169](./0169-search-v2-recherche-declarative-bornee.md) | Search V2 : recherche déclarative assistée par IA, bornée et multitenant | Accepté (à implémenter) |
| [0170](./0170-formulation-messages-statiques-conversationnels.md) | Formulation des messages statiques conversationnels | Accepté |
| [0171](./0171-compatibilite-runtime-avant-cache-distribue.md) | Compatibilité du runtime avant alignement du cache distribué | Accepté |
| [0172](./0172-chemins-generation-finale-conversationnelle.md) | Chemins de génération finale conversationnelle | Accepté |
| [0173](./0173-idempotence-messages-conversationnels.md) | Idempotence des messages conversationnels | Accepté — phase 1 |
| [0174](./0174-cache-modeles-generations-persistees.md) | Caches des modèles et de la configuration courante — révisions transactionnelles et clés versionnées | Accepté — implémenté |
| [0175](./0175-portabilite-chatbots-import-export.md) | Import/export portable des chatbots et de leurs dépendances | Proposé — révision 2 |
| [0177](./0177-mode-identification-utilisateur-inscrit.md) | Mode d’identification « utilisateur inscrit » : compte app_user, 2FA email et inscription par application | Accepté — à implémenter |
| [0178](./0178-historique-conversations-template-utilisateur-inscrit.md) | Historique des conversations dans les templates pour l’utilisateur inscrit | Accepté — à implémenter |
| [0179](./0179-dette-technique-isolation-multitenant-rls.md) | Dette technique : isolation multi-tenant par RLS en défense en profondeur | Proposé |
| [0180](./0180-isolation-app-users-par-application.md) | Isolation complète des profils, comptes et inscriptions par application | Accepté — à implémenter |
| [0181](./0181-parcours-authentification-utilisateur-inscrit-etats-explicites.md) | Parcours d’authentification utilisateur inscrit : états explicites, validation admin, 2FA et reprise | Accepté — à implémenter |
| [0182](./0182-search-v2-1-champs-multi-et-recherche-floue.md) | Search V2.1 : champs multi et recherche floue bornée | Proposé |
| [0183](./0183-search-v2-echantillons-obligatoires-et-options-completes.md) | Search V2 : échantillons systématiques et options de champs exhaustives | Accepté — implémenté |
| [0184](./0184-search-v2-budgets-planificateur-par-modele.md) | Search V2 : budgets du planificateur IA paramétrables par modèle de fiches | Accepté — implémenté |
| [0185](./0185-search-v3-extraction-intention-et-moteur-deterministe.md) | Search V3 : extraction d’intention IA et moteur de matching déterministe | Accepté — implémenté |
| [0186](./0186-search-v4-classification-fonctionnelle.md) | Search V4 : champ classe dynamique, sélection IA et recherche hybride | Proposé |
| [0187](./0187-vues-metier-assistees-par-ia.md) | Vues métier assistées par IA : DSL de calcul, compilation SQL, JSONB et multi-tenant | Proposé |
| [0188](./0188-compilateur-dsl-sql-observabilite.md) | Compilateur DSL vers SQL : architecture, fidélité, observabilité et audit | Proposé |
| [0189](./0189-valeurs-par-defaut-et-auto-generation-des-champs.md) | Valeurs par défaut et politiques d’auto-génération des champs de fiches | Proposé |
| [0190](./0190-tentatives-reessai-analyse-ia-echec-vues-metier.md) | Vues métier : tentatives configurables, analyse IA des échecs et réessai guidé | Proposé |
| [0191](./0191-visualisation-declarative-des-vues-metier.md) | Visualisation déclarative des vues métier | Proposé |
| [0192](./0192-extensions-structures-visualisation-vues-metier.md) | Extensions des structures de visualisation des vues métier | Proposé |
| [0193](./0193-exploitation-vues-metier-templates-assistants-ia.md) | Exploitation des vues métier dans les projets IA, templates et assistants IA | Proposé |
| [0194](./0194-parametrage-runtime-vues-metier.md) | Paramétrage runtime complet des vues métier (prérequis templates et assistants IA) | Accepté — partiellement implémenté |
| [0195](./0195-filtres-optionnels-parametres-nullables.md) | Filtres optionnels et paramètres nullables dans les vues métier | Accepté — implémenté |
| [0197](./0197-espace-compte-utilisateur-inscrit.md) | Espace compte autonome des utilisateurs inscrits ; complète ADR-0177/0180/0181 | Accepté — implémentation en cours |
| [0198](./0198-composition-creation-projets-ia.md) | Composition, création et portabilité des projets assistées par IA | Proposé — conception à valider |
| [0206](./0206-creation-conversationnelle-progressive.md) | Création conversationnelle progressive de projets | Proposé |
| [0207](./0207-constructeur-progressif-unifie-enrichissement-onir-cms.md) | Constructeur progressif unifié et enrichissement des créations de projets ONIR-CMS | Proposé |
| [0208](./0208-defauts-creation-manuelle-site-anonyme-sources.md) | Défauts de création manuelle par orientation : site anonyme et sources non imposées | Proposé |
| [0209](./0209-supported-usecase-templates-creation-manuelle.md) | `supportedUsecase` des templates et proposition selon l’orientation en création manuelle | Proposé |
| [0210](./0210-creation-site-manuelle-sans-ia-optionnelle.md) | Création manuelle d’un site : IA optionnelle, template site-only et priorité aux paramètres d’affichage | Proposé |
| [0211](./0211-persistance-orientation-projet-creation-manuelle.md) | Persistance de l’orientation projet pour la création manuelle | Proposé |
| [0212](./0212-collecte-directe-fiches-templates-sans-ia.md) | Collecte directe de fiches depuis un template, sans conversation IA | Proposé |
| [0213](./0213-privacy-geree-par-template-mode-anonyme.md) | Consentement et documents de confidentialité gérés par le template en mode anonyme | Proposé |

## Dettes techniques

| Priorité | Titre | Statut |
|---|---|---|
| Basse | [Intégrité référentielle historique des politiques de confidentialité](../dette-technique/README.md) | Ouvert |
