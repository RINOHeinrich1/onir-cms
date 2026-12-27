# UI05-A — Audit ciblé ADR-0198

- Base auditée : `bcf390bc93374b5e3b78521c6cc9490fab7adb6f` (UI01–UI04), branche `review/ui01-ui02`.
- Statut : audit de conception UI05-A, complète l'ADR-0198 sans implémentation produit.
- Périmètre : documentation uniquement. Aucun changement de code produit, d'API, de RBAC, de RLS, de schéma, de dépendance ou de lock. Aucun lot UI05-B/C, aucune publication, aucun déploiement, aucun rejeu M01–M05.
- Environnement des preuves runtime : PostgreSQL/Valkey locaux jetables, migrations existantes jusqu'à `0178`, Next local avec rôle runtime `onir_app` non-owner / NOBYPASSRLS, fixtures SQL séparées, aucune donnée ni secret de production/préproduction. Logs joints à l'archive de preuves UI05-A.

## 1. Synthèse des verdicts

| Contrôle | Verdict | Preuve |
|---|---|---|
| SHA256SUMS du kit UI05-A et application documentaire | PASS | vérification des 4 entrées ; patch limité à `docs/adr/0198-composition-creation-projets-ia.md` et `docs/adr/README.md` |
| Audit catalogue / disponibilité / compatibilité | PASS | matrice ci-dessous + `catalog-audit.log` (droits, visibilité, états) |
| Matrice de couverture du bundle V1 | PASS | schéma V1, writers/guards et tests de non-régression existants |
| Reproduction perte `registered` (approbation + 2FA + profil) | **FAIL fonctionnel confirmé** | export HTTP 200 sans les 3 champs ; import cible `registered` avec approbation/2FA à `false` et profil `null` |
| Modèle `owner` | PASS (refus sûr) | export HTTP 400, aucun import possible, aucune conversion owner→shared |
| Binding `business_view` | PASS (refus/choix explicite) | export 200 avec hashes/attachmentRef seuls ; preview `binding_view_target_required` ; aucune définition de vue dans le bundle |
| Compteur IA par phase et retries (fixture déterministe + PostgreSQL réel) | PASS pour la mesure fixture | appels, événements, sommes, budget et allocation concordants ; voir matrice IA |
| Compteur IA avec fournisseur réel autorisé | **BLOCKED** | aucun fournisseur réel autorisé configuré dans l'environnement jetable ; aucun PASS déduit |
| Sécurité démontrée : perte de politique à l'import V1 | **ANOMALIE À TRAITER AVANT UI05-B/E** | reproduction sur base jetable ; aucun correctif appliqué dans cette passe |

## 2. Audit du catalogue et de la disponibilité

### 2.1 Trois dimensions et état actuel

| Dimension ADR-0198 | État constaté | Preuve source |
|---|---|---|
| Connaissance (fiche catalogue autorisée, provenance, usages, compatibilité descriptive) | **Absent** : aucune table/modèle de fiche catalogue externe ; seules les lignes `visual_templates` importées existent | `src/application/use-cases/visual-templates/manage-visual-templates.ts:34-51` ; `src/infrastructure/db/visual-template-repository.ts:168-219` |
| Disponibilité organisation : installé | Présent : jointure `organization_visual_templates`, templates `disabled_at IS NULL` | `visual-template-repository.ts:176-189` |
| Disponibilité : plateforme disponible non installé | Présent : `owner_organization_id IS NULL`, `disabled_at IS NULL`, non installé dans l'organisation | `visual-template-repository.ts:191-207` |
| Disponibilité : connu mais package absent | **Absent** : aucune représentation d'un package non importé ; impossible de recommander un modèle non installé sans en inventer les métadonnées | schéma `visual_templates` / routes `organization/visual-templates` |
| Disponibilité : privé d'une autre organisation | Correctement caché du catalogue et du détail ; installation transverse refusée | `visual-template-repository.ts:220-247, 410-425` ; `catalog-audit.log` (`CATALOG_B_HAS_PRIVATE false`, détail/install 404) |
| Compatibilité effective | **Partielle** : le catalogue expose le template, pas la compatibilité de versions ; `listAvailableForOrganization` ne vérifie ni version, ni asset, ni santé, ni protocole hôte | `visual-template-repository.ts:191-207` ; comparaison avec `loadChatbotFormOptions` qui expose `disabled`/`healthStatus` sans filtrer le catalogue |
| Filtrage UI des versions | Partiel : versions `disabled_at` ou `health_status=error` désactivées dans le sélecteur ; `unknown` reste sélectionnable ; protocole hôte validé à l'import seulement | `src/app/(dashboard)/liens/chatbot-form-options.ts` ; `src/components/links/LinkChannelsFields.tsx:345-366` ; `src/domain/entities/visual-template.ts:290-360` |
| Santé `unknown` | Non preuve de fonctionnement : aucun contrôle de santé bloquant l'installation ou la sélection par défaut | `LinkChannelsFields.tsx` (`unavailable = disabled || healthStatus === "error"`) |

Exemple runtime (`catalog-audit.log`) : après avoir désactivé la seule version éligible et forcé `health_status='error'`, le catalogue continue d'exposer le template dans `available` pour B et `installed` pour A. Le sélecteur UI désactiverait cette version, mais l'API catalogue ne porte pas cette compatibilité.

### 2.2 Droits réels d'installation et d'import

| Opération | Droit / garde réel | Vérification runtime |
|---|---|---|
| Import plateforme | `requireSuperAdmin` puis `assertSuperAdmin` ; crée un template `owner_organization_id=NULL` et l'assigne aux organisations lors d'un nouveau template uniquement | admin d'organisation refusé **403** (`PLATFORM_IMPORT_ORG_ADMIN`) ; import superadmin temporaire **201** pour le template de test local |
| Import privé organisation | `visualtemplates:upload` (admin uniquement dans `rbac.ts`) ; force le propriétaire à l'organisation ; clés plateforme réservées ; quota `MAX_OWNER_TEMPLATES` | `import-organization-template.ts:39-44` ; RBAC `MARKETEUR`/`READ_ONLY` sans `upload` |
| Installer un template | `visualtemplates:install` ; `findByIdForOrganization` limite aux templates plateforme ou possédés par l'organisation | admin **200**, marketeur **403**, lecteur **403** (`INSTALL_*`) |
| Désinstaller | `visualtemplates:uninstall` ; vérifie l'usage par des liens avant retrait | `install-visual-template.ts:44-68` |
| Lister / lire | `visualtemplates:list/read` ; lecteur et marketeur autorisés | `CATALOG_RD` **200** |
| Import/édition de lien | `links:create` distinct de `visualtemplates:upload/install` ; aucune confusion dans les routes | routes `visual-templates/import` et `organization/visual-templates/import` |

### 2.3 Visibilité tenant et résolution version/hash

- Catalogue/détail/versions : les requêtes filtrent `(owner_organization_id IS NULL OR owner_organization_id = $1)` ; un template privé d'un autre tenant est absent du catalogue, détail 404, installation 404.
- Résolution d'export : une version est résolue par `findVersionForOrganization` puis contrôlée sur `templateId`, `version`, `disabledAt`, `manifest.version`, `manifest.id`, `manifest.publisher.id` (`export-link-dependencies.ts:230-285`). Le paquet de template n'est joint que sur option archive, avec vérification de taille, `sha256`, `manifestSha256` et type ZIP (`export-link-dependencies.ts:264-305`).
- Résolution d'import : le préview compare l'identité template/version et le hash du manifeste cible ; une version cible absente est bloquée (`template_install_required`), une identité divergente n'est pas substituée. En l'absence de paquet, `manifestSha256` n'est pas obligatoire dans le bundle ; seule l'identité éditeur/clé/version permet le rapprochement.
- Point de vigilance sécurité (non exploité dans cette passe) : les routes publiques `/api/template-assets/...` et `/api/template-frame/...` résolvent les assets par identifiant/version sans contrôle d'assignation tenant ; elles ne servent aucune métadonnée privée mais pourraient exposer les assets UI d'un template privé à qui connaît UUID/version/chemin. À trancher avant de présenter le catalogue comme une barrière de visibilité. Voir `src/app/api/template-assets/[templateId]/[version]/[...path]/route.ts` et `src/app/api/template-frame/[templateId]/[version]/route.ts`.

## 3. Matrice de couverture du bundle V1

Légende : **couvert** = schéma + export + import ; **partiel** = présent mais perte/condition/refus ; **bloqué** = refus sûr ; **hors contrat** = volontairement exclu.

| Domaine / champ | Schéma V1 | Export | Import / garde | Verdict | Écart / preuve |
|---|---|---|---|---|---|
| Identité projet : label, type standard/spécifique, expiration, `activationRequested`, `userStateEnabled` | `chatbot.label/type/expiresAt/activationRequested/userStateEnabled` | présent | `actif` forcé inactif à l'import (`insertedId` → actif false) ; `activationRequested` non activé automatiquement ; `type=specifique` refusé au provisioning | **partiel / sûr** | activation séparée ; `specifique` non portable (`materialize-chatbot.ts:180,267-274` ; `provisioning-writer.ts:69-100`) |
| Orientation de projet (UI03/UI04) | absent | absent | non applicable | **hors contrat** | guidage UI, non type métier ; ne doit pas être inventé |
| Canaux page/widget : enabled, identificationMode, templateRef, privacyRef, theme, params, widgetConfig | `chatbot.channels.page/widget` | présent ; thème + paramètres + position widget | validation + résolution locale ; canaux reconstruits | **couvert** | `export-link-dependencies.ts:223-365` ; `materialize-chatbot.ts:223-250` ; position widget seule |
| Confidentialité par canal | `privacyRef` + `dependencies.privacyPolicies` | présent si droit `confidentialites:read` | crée la politique locale (sans secret) | **couvert** | politique explicitement vide conservée |
| Quotas de configuration (`maxFiches`, `maxTokens`, reset) | `chatbot.quotas` | présent | validé et recréé ; compteurs consommés exclus | **couvert** | `export-link-dependencies.ts:417-431` |
| Préférence IA | `chatbot.ai` (`inherit` / `preferred`) | présent sur opt-in `includeAiPreference` ; `required` forcé à `false` | résolution explicite ou choix IA requis ; fournisseur/clé jamais exportés | **partiel** | `export-link-dependencies.ts:386-407` ; une préférence omise produit un avertissement, pas une perte silencieuse |
| Configuration assistant : mission, behaviorMode, collectionMode, prompt, simple, fallback, replyMaxTokens, fiches | `chatbot.config` | présent ; exige `mission` + `informationSources.dataSources` | parsé et revalidé | **partiel** | config historique sans `mission`/`dataSources` : export refusé ; `searchTool`/`dataSelection` non représentés |
| Sources d'information : `dataSources.models`, mode, fieldUsage, recordRefs | `config.informationSources.dataSources.models` | seul `dataSources.models` est exporté | seul `dataSources.models` est réimporté | **partiel** | les sources natives `fiches`, `connaissances`, `medias`, `modelSources` et leurs sélections/labels ne sont pas exportées ; un projet qui les utilise perd ces sources ; `export-configuration-graph.ts:110,244,346` ; `chatbot-information.ts:105-118` |
| Fiches de collecte (définitions, champs, statuts, sous-fiches) | `chatbot.config.fiches` | snapshot des définitions + refs de modèles/versions | création confinée ou réutilisation explicite | **couvert** | données métier réelles exclues par défaut |
| Modèles de fiches : définition, retrieval, scope, defaultScope | `dependencies.models` / `modelVersions` | définition + retrieval du modèle courant ; versions historiques sans `retrieval` ; `defaultScope` projeté ; portée restreinte réduite à `self` | création/réutilisation explicite ; portée recalculée | **partiel** | `export-configuration-graph.ts:66-75, 150-186, 209-236` ; `FicheCollecte.retrieval` absent de `versionDefinition` ; aucune règle de portée globale silencieuse |
| Modèle `ownershipPolicy="owner"` (ADR-0196) | non représenté dans le schéma | **refus** explicite (`ValidationError`) | impossible ; aucune conversion owner→shared | **bloqué sûr** | `export-configuration-graph.ts:151-152` ; runtime `OWNER_EXPORT_STATUS 400`, message générique sans identifiant |
| Versions historiques de fiches / retrieval | `modelVersions` sans `retrieval` | définitions historiques exportées | recréées | **partiel** | perte de `retrieval` d'une version historique si le type natif en porte un ; à couvrir par UI05-E |
| Données (fiches) : records, recordReferences | `records`, `dependencies.recordReferences` | opt-in `includeRecords` + droit `links:export_data` ; références externes seulement par défaut | import de records nécessite `links:import_data` + choix explicites | **hors contrat par défaut / partiel** | aucune donnée privée n'est exportée sans option ; `export-chatbot.ts:94-111, 149-195` ; les fiches personnelles/conversationnelles/archivées restent hors portabilité |
| Fiches prédéfinies / assets de fiches | `assets` (`fiche_resource`) | opt-in ; limites 100 assets / 64 Mio | vérification taille/hash ; écriture ressource locale | **partiel** | pas d'export automatique des octets ; placeholders et assets doivent être fournis |
| Templates / versions / packages | `dependencies.templates` + `assets` (`template_package`) | identité éditeur/clé/version ; hash manifeste/paquet seulement si paquet inclus | résolution plateforme/privée locale ; installation explicite ; aucun téléchargement automatique | **couvert / partiel** | `export-link-dependencies.ts:230-305` ; `inspect-structural-dependencies.ts:300-445` |
| Assets de présentation (thème/paramètres) | `assets` (`template_param`) | opt-in `includeAssets` + `links:update` | vérification + recréation locale | **partiel** | pas de binaire dans le JSON seul |
| Modèles de fiches → bindings `fiche_model` | `bindings[*]` mode `fiche_model` | mapping, conditions, maxRows, constantes, réfs modèles/versions | recompilation/validation contre manifeste exact | **couvert** | `export-template-bindings.ts:159-228` ; refus si version obsolète ou mapping invalide |
| Bindings `business_view` | `bindings[*]` mode `business_view` : attachmentRef, contractVersion/Hash, semanticHash, policyHash | métadonnées + hashes + `attachmentRef` ; **aucune définition de vue/plan/SQL** | cible locale obligatoire `businessViewTargets` ; correspondance exacte de politique ; aucune création de définition de vue | **partiel / bloqué sans cible** | `export-template-bindings.ts:148-156` ; `inspect-bindings.ts:315-340` ; `provisioning-writer.ts:141-205` ; runtime `VIEW_PREVIEW_STATUS 200 choices_required`, code `binding_view_target_required` |
| Approbation / 2FA / modèle de profil `registered` | **absent** de `channel`/`chatbot` et du schéma | **non exporté** | défauts DB `false/false/null` ; aucune restauration | **FAIL fonctionnel confirmé** | `ChatLink` natif porte ces champs (`chat.ts:320-325`) ; `export-link-dependencies.ts` ne les projette pas ; `insertLink` ne les écrit pas (`chatbot-provisioning-repository.ts:63-100`) ; schéma DB défauts `0138`/`0140` |
| Liaison `specifique` à un utilisateur | `chatbot.appUserBinding="required"` | avertissement, aucun compte exporté | provisioning refuse tout `type !== "standard"` | **bloqué sûr / hors contrat** | comptes/sessions/mots de passe exclus par conception ; à qualifier en diagnostic dédié |
| Webhooks et slots de secrets | `webhooks`, `dependencies.secrets` | forme + slots, destination/corps en slots ; aucun secret | valeurs secrètes requises séparément, endpoints créés désactivés, revue/omission explicite | **partiel / sûr** | `export-link-dependencies.ts:88-173, 409-420` ; `inspect-webhooks-and-quotas.ts:160-285` |
| Préférences / réglages de sécurité hors profil | non listés | non exportés | non réimportés | **à inventorier UI05-E** | aucune revendication d'exhaustivité ; `registered` et sources sont les cas démontrés |
| Compteurs, consommation, visites, sessions, utilisateurs, secrets, historique | absents | exclus | exclus | **hors contrat** | correct ; ne pas les ajouter au contrat portable |
| Orientation / projet publié / SDK | absents | exclus | — | **hors contrat** | pas de propagation d'orientation au projet final |

### 3.1 Champs manquants et preuves de source

1. **Sécurité `registered`** : approbation, 2FA obligatoire et `profileModelId` existent sur `ChatLink` (`src/domain/entities/chat.ts:320-325`) et dans `chat_links` (`migrations/0138_app_user_registered_mode.sql`, `0140_app_scoped_profiles.sql`), mais n'apparaissent ni dans `schema-v1.json` (`$defs.chatbot`, `$defs.channel`), ni dans `exportLinkDependencies`, ni dans `materializeChatbot`/`insertLink`. Le round-trip réel confirme la perte.
2. **Sources natives hors `dataSources.models`** : `ChatbotInformationSources` contient `fiches`, `connaissances`, `medias`, `modelSources`, `dataSources` (`chatbot-information.ts:105-118`) ; l'export n'émet que `dataSources.models` (`export-configuration-graph.ts:346`) et l'import ne reconstruit que `dataSources.models` (`materialize-chatbot.ts:410`).
3. **Retrieval historique** : `FicheCollecte.retrieval` est dans `exportedModel` (`fiche-model-bundle.ts:14-35`), donc présent sur le modèle courant, mais `definition()` de l'export de graphe le retire des versions historiques et le schéma `versionDefinition` ne le déclare pas (`schema-v1.json:640-657`).
4. **Owner** : `ownershipPolicy === "owner"` est refusé explicitement (`export-configuration-graph.ts:151-152`) ; aucune sortie ne représente la politique de structure.
5. **Business view** : le schéma impose six hashes/références mais aucune définition de vue ; l'export lit la politique publiée (`business-view-policy.ts:12-120`) sans exporter `plan`, `scope`, `exposed_columns`, `parameter_bindings`, `runtime_defaults`, ni les définitions de vues ; l'import exige `businessViewTargets` et une correspondance exacte (`inspect-bindings.ts:315-340`).
6. **Sources/legacy flags** : `ChatLink.sources` et `SearchTool`/`dataSelection` natifs ne sont pas dans le bundle ; l'import appelle `parseLinkSources(undefined)` (`materialize-chatbot.ts:273`) ce qui applique les défauts `true/true/true` et peut changer silencieusement la politique de recherche legacy.
7. **Activation** : `activationRequested` est exporté mais l'import crée toujours un lien inactif (`insertLink` avec `importedId` → `actif=false`, `chatbot-provisioning-repository.ts:99`) : garde-fou sûr, pas une perte silencieuse.

### 3.2 Reproduction runtime sur base jetable

Base : `onir_ui05a_test` (177 migrations, dernière `0178`), runtime Next `onir_app` (`rolsuper=false`, `rolbypassrls=false`, non-owner), Valkey local, fixtures SQL séparées, nettoyage après passe. Journal : `bundle-audit.log`.

| Scénario | Résultat observé | Interprétation |
|---|---|---|
| Export projet `registered` approbation=true, 2FA=true, `profile_model_id=<modèle>` | HTTP **200** ; `chatbot.channels.page.identificationMode=registered` ; présence approbation **false**, 2FA **false**, profileModelId **false** | champs non représentés dans le bundle |
| Preview puis commit vers tenant B (réutilisation explicite du modèle) | preview **ready** ; commit **201** ; ligne cible `identification_mode=registered`, `actif=false`, `registration_requires_approval=false`, `registration_two_factor_required=false`, `profile_model_id=null` | **perte de politique confirmée** ; la cible est **moins protectrice** que la source ; aucun avertissement bloquant n'a été émis |
| Export projet avec modèle `ownership_policy=owner` | HTTP **400**, corps générique sans identifiant de modèle | refus sûr ; aucune donnée importée |
| Export avec binding `business_view` (template plateforme `ui05a-starter-bv@1.0.0`, contrat `ventes`, modèle `fournisseur`) | HTTP **200** ; binding contient `contractVersion/hash`, `semanticHash`, `policyHash`, `attachmentRef` ; **aucune** définition de vue/plan/SQL dans le bundle | portabilité des hashes uniquement |
| Preview du bundle business_view vers tenant B (template installé, aucune cible locale) | HTTP **200** `choices_required`, `readyToImport=false`, décision `binding_view_target_required` | aucune perte silencieuse : la cible doit être fournie et la politique exacte vérifiée |

Conclusion de couverture V1 : le bundle V1 est adapté à une **projection partielle sûre** pour configuration/templates/modèles/fiches/bindings `fiche_model`/webhooks désactivés, mais il n'est **pas complet** pour `registered` (perte démontrée), `owner` (refus), `business_view` (cible locale requise) et les sources natives hors `dataSources.models` (perte silencieuse potentielle). Toute projection V1 doit être explicitement marquée partielle et bloquer les politiques de sécurité non représentables avant activation.

## 4. Audit du compteur IA actuel

### 4.1 Chaîne de comptage constatée

| Étape | Comportement actuel | Source |
|---|---|---|
| Instrumentation client | `createAiClientFactory` enveloppe chaque client avec `instrumentClient` : `assertCanCall` avant chaque tentative, puis `recorder.record` sur `onUsage` ; le `usage` journalisé est `input.usageOperation ?? operation ?? "other"` | `src/infrastructure/ai/ai-client-factory.ts:145-199` |
| Quota | Contrôle souple avant appel : budget global ou allocation modèle/cluster épuisée → `AiQuotaExceededError` avant HTTP ; écritures event + budget + allocations dans une transaction PostgreSQL | `record-organization-ai-usage.ts:45-88` ; `organization-ai-quota-repository.ts:317-390` |
| Retry structuré | `callStructuredAi` boucle sur `4k → 8k → 12k` ; chaque tentative est un nouvel appel client et donc un nouvel événement si usage retourné | `structured-ai-call.ts:6-56` |
| Retry transport | `runWithProviderRetry` : max 3 tentatives sur réseau/429/5xx ; chaque tentative traverse le client instrumenté (contrôle quota avant chaque essai) | `provider-retry.ts:38-73` ; `ai-client-factory.ts:200-228` |
| Phases de création | Cadrage (`continueChatbotBuildSession`), génération (`generateChatbotAiDraft`) et paramètres template (`generateChatbotTemplateParams`) appellent `forTarget(..., "assistant")` sans `usageOperation` dédié ; ils sont journalisés sous `usage="assistant"` | `manage-chatbot-builder.ts:147-172, 220-238` ; `generate-chatbot-ai-draft.ts:325-345` ; `generate-chatbot-template-params.ts:125-142` |
| Vues métier | `generateBusinessView` pose explicitement `usageOperation`: `business_view_plan` (plan), `business_view_explanation` (confirmation), puis `chooseBusinessViewVisualization` (`business_view_visualization`) ; une 3e requête est donc normalement émise après plan+explication | `generate-business-view.ts:262-297, 634-660` ; `choose-business-view-visualization.ts:12-62` |
| Usage absent | Le client OpenAI-compatible estime `promptTokens`/`completionTokens` par `ceil(longueur / 4)` et `total=prompt+completion` ; l'événement n'indique pas qu'il est estimé | `openai-client.ts:214-230` |
| Erreurs / abandon | Une erreur HTTP, un timeout ou une annulation avant réponse ne produit aucun `onUsage` : aucun événement n'est écrit ; le coût fournisseur éventuel est **inconnu**, pas nul | `openai-client.ts:265-305` ; `infomaniak-client.ts:60-100` |
| Panne de persistance | `instrumentClient` et `withAiUsage` attrapent l'échec d'écriture, loguent et continuent ; l'appel fournisseur reste non débité côté journal/budget | `ai-client-factory.ts:161-171` ; `with-ai-usage.ts:8-19` |
| Legacy Infomaniak | Le client legacy Infomaniak ne rappelle jamais `onUsage` ; les événements `ai_usage_events` ne sont donc pas alimentés par ce chemin | `infomaniak-client.ts` (absence d'appel `onUsage`) |
| Qualité estimé/mesuré | Aucun champ `estimated`/`source`/`quality` dans `ai_usage_events` ; impossible de distinguer une estimation d'une mesure fournisseur après coup | `migrations/0073_organization_ai_quotas.sql:76-90` |

### 4.2 Mesures fixture déterministe (PostgreSQL réel + recorder réel)

Fixture : serveur HTTP OpenAI-compatible local déterministe, provider/modèle en mémoire, `createOrganizationAiUsageRecorder` + `pgOrganizationAiQuotaRepository` sur PostgreSQL jetable, budget organisation 100 000, allocation modèle 100 000. Aucun secret réel. Journal : `ai-audit.log`.

| Phase / scénario | Appels HTTP | Événements | Prompt | Completion | Total | Δ budget | Δ allocation | `usage` constaté | Erreur |
|---|---:|---:|---:|---:|---:|---:|---:|---|---|
| Cadrage (`continueChatbotBuildSession`) | 1 | 1 | 100 | 50 | 150 | +150 | +150 | `assistant` | — |
| Génération (`generateChatbotAiDraft`) | 1 | 1 | 120 | 60 | 180 | +180 | +180 | `assistant` | — |
| Paramètres template (`generateChatbotTemplateParams`) | 1 | 1 | 80 | 20 | 100 | +100 | +100 | `assistant` | — |
| Retry JSON invalide puis valide | 2 | 2 | 80 | 40 | 120 | +120 | +120 | `assistant` (2 événements) | — |
| Réponse sans `usage` (usage estimé) | 1 | 1 | 397 | 8 | 405 | +405 | +405 | `assistant` | — |
| Vues métier (plan + explication + visualisation) | 3 | 2 | 350 | 150 | 500 | +500 | +500 | `business_view_plan`, `business_view_explanation` | 3e appel (visualisation) sans usage retourné dans la fixture, donc non journalisé |
| Reprise sans appel (`types` sans paramètre remplissable) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | — | — |
| Abandon avant envoi (signal déjà annulé) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | — | `BadGatewayError: Requête IA annulée` ; coût inconnu en cas d'annulation après envoi |
| Quota budget organisation saturé | 0 | 0 | 0 | 0 | 0 | 0 | 0 | — | `AiQuotaExceededError` avant appel |
| Quota allocation modèle saturé | 0 | 0 | 0 | 0 | 0 | 0 | 0 | — | `AiQuotaExceededError` avant appel |
| **Total fixture** | **9** | **8** | **1127** | **328** | **1455** | **+1455** | **+1455** | `assistant`, `business_view_plan`, `business_view_explanation` | — |

Constats mesurés :

- Budget et allocation modèle augmentent exactement du total des événements enregistrés (`1455`), dans la même transaction (`ai_usage_events` + `organization_ai_budgets` + `organization_ai_allocations`).
- Chaque tentative réussie avec usage est enregistrée séparément : un retry JSON (2 appels) produit 2 événements et 2 débits ; les tokens d'une tentative échouée ne sont pas gratuits si le fournisseur a retourné un usage.
- Les trois phases de création (cadrage, génération, paramètres template) sont **indistinguables** dans `ai_usage_events` (`usage="assistant"`) ; seule la phase « vues » porte un `usageOperation` dédié.
- Une réponse sans bloc `usage` est enregistrée avec une estimation (`397/8/405`) sans marqueur estimé/mesuré ; le budget est débité de cette estimation.
- Le 3e appel de la vue (choisir la visualisation) a échoué sans usage dans la fixture : 3 requêtes HTTP pour 2 événements ; le coût de la tentative non mesurée est inconnu et n'a pas été débité. Une réponse fournisseur réussie aurait créé un 3e événement `business_view_visualization` (code source).
- Quota saturé (budget ou allocation) : arrêt **avant** HTTP, 0 événement, 0 delta. Reprise sans paramètre remplissable : 0 appel, 0 delta. Abandon avant envoi : 0 appel, 0 delta ; l'abandon après envoi reste un coût inconnu.
- Aucun fournisseur réel autorisé n'était configuré dans l'environnement jetable ; la partie « fournisseur réel » est **BLOCKED**, pas PASS par déduction. Les mesures ci-dessus sont des mesures de fixture avec le vrai recorder et les vraies tables PostgreSQL, sans appel externe.

## 5. Proposition de contrat commun et d'adaptation V1 (sans implémentation)

### 5.1 Objets et enveloppe

- `ProjectBrief` : brouillon versionné (besoin, audience, orientation, ressources possédées, choix et contraintes).
- `ProjectSpec` : graphe déclaratif portable, source sémantique commune IA / import / manuelle progressive ; références locales stables, dépendances, politiques demandées, aucun UUID local, aucun secret, aucun compteur consommé, aucun historique de compte.
- `ProjectResolutionPlan` : résolution par organisation/acteur, versions/hashes effectifs, réemplois/créations, installations explicites, diagnostics/blocages, révisions, hash canonique du Spec.
- `ProjectProvisioningResult` : résultat par référence, identifiants autorisés, diagnostics, révision.
- Enveloppe `onir.project-bundle` v1 autour du Spec + assets portables, avec adaptateur explicite `onir.chatbot-bundle` v1 → même graphe/interpréteur. **Pas de second moteur** : les services natifs `preview`, `inspect`, `materialize`, `provisioning-writer`, `import-commit-transaction` restent la base ; l'adaptateur V1 produit un Spec/diagnostic, pas un chemin d'écriture parallèle.

### 5.2 Adaptation V1 et cas non portables

| Cas V1 | Décision proposée avant implémentation |
|---|---|
| `registered` avec approbation/2FA/profil non représentés | **Bloquer l'export/import V1 comme complet** tant que UI05-E n'a pas porté ces champs. Ne jamais convertir `true → false` ni `profil → null`. Pour un bundle V1 entrant sans ces champs, refuser ou exiger une décision explicite qui ne peut jamais réduire la politique cible ; préserver la politique avant activation. |
| Modèle `owner` | Le ProjectSpec porte `ownershipPolicy: owner` (structure) sans transférer propriétaires, ACL individuelles ni données. Le résolveur crée la politique de structure dans le tenant cible ou bloque ; aucune conversion owner→shared. |
| Binding `business_view` | Le ProjectSpec porte la définition déclarative/version/contrat/politique/exposition de la vue (ou une dépendance explicite à résoudre), les attachements template et assistant, les paramètres runtime et surfaces. Le planificateur recompile et recalcule les hashes ; sans compilateur/source compatible → diagnostic bloquant. V1 reste « hash + attachmentRef » avec cible explicite uniquement. |
| Sources natives hors `dataSources.models` | L'adaptateur V1 détecte toute source non vide non projetée (`fiches`, `connaissances`, `medias`, `modelSources`, sélections, labels, modes d'accès) et refuse la projection partielle silencieuse ou exige une décision explicite avec avertissement ; le nouveau contrat les porte intégralement. |
| Retrieval de versions historiques | Ajouter `retrieval` au modèle/version du ProjectSpec ; V1 doit avertir/bloquer si une version historique porte un retrieval non projeté. |
| Templates / packages | Référence par éditeur/clé/version/hash manifeste/package ; installation explicite par acteur autorisé, jamais de téléchargement automatique ; `unknown` de santé n'est pas une preuve ; version désactivée/erreur = indisponible. |
| Webhooks/secrets | Slots uniquement ; aucune valeur secrète dans le Spec ; endpoints créés désactivés et soumis à revue/reconfiguration explicite. |
| Données, fiches d'exploitation, comptes | Hors contrat portable : uniquement exemples synthétiques explicites, jamais données personnelles, sessions, mots de passe, codes 2FA, historiques ou consommation. |
| `specifique` / appUsers | La liaison à un utilisateur est une dépendance locale explicite, pas un compte importé ; sans résolution sûre → bloqué. |

### 5.3 Corrélation et réconciliation des tokens IA

- Conserver un seul chemin de débit : `pgAiClientFactory` → `instrumentClient` → `createOrganizationAiUsageRecorder` → `pgOrganizationAiQuotaRepository`. Les nouveaux appels IA passent par ce chemin ; aucun client HTTP parallèle.
- Étendre les métadonnées d'événement (sans second registre comptable) avec une corrélation serveur : `correlationId`/`sessionId`, `phase` (par exemple `project_creation.brief`, `.plan`, `.template_params`, `.business_view.plan`), `attempt`, `specHash`, `usageQuality` (`measured | estimated | unknown`), `providerRequestId` si fourni. Les vues conservent leurs opérations actuelles (`business_view_plan`, `business_view_explanation`, `business_view_visualization`).
- Les reprises d'enregistrement/idempotence ne doivent pas créer de double événement : clé d'idempotence par tentative fournisseur ; un rejeu métier qui ne rappelle pas le fournisseur ne débite rien (cache/reprise liés à l'empreinte Spec/version/droits). Un nouvel appel réel au fournisseur crée une nouvelle tentative et un nouvel événement.
- En cas de timeout/annulation/erreur sans usage retourné : enregistrer un diagnostic `usage_unknown` corrélé (sans texte privé ni secret) et le rendre visible ; ne jamais transformer l'absence d'usage en zéro prouvé. Prévoir une réconciliation idempotente ultérieure par `providerRequestId`/période fournisseur, avec états `recorded`, `uncertain`, `reconciled`, et correction auditée sans double débit.
- Échec de persistance du recorder : ne pas se contenter d'un log console ; mettre en file/état de reprise ou exposer l'incertitude dans le contrôle administratif. Tant que l'écriture budget+allocations n'est pas confirmée, distinguer « décompte incertain » de « décompte enregistré ».
- Le contrôle quota reste souple avant appel (comportement historique) ; ne pas le confondre avec une réservation stricte. Une réservation/plafond par session/phase/tentatives est une décision distincte à valider avant UI05-C.
- Diagnostics proposés : `USAGE_MEASURED`, `USAGE_ESTIMATED`, `USAGE_UNKNOWN_NO_RESPONSE`, `USAGE_PERSIST_FAILED_UNCERTAIN`, `USAGE_QUOTA_BLOCKED_BEFORE_CALL`, `USAGE_REPLAY_NO_CALL`, `USAGE_RETRY_ATTEMPT`, `USAGE_PROVIDER_RETRY_ATTEMPT`, `USAGE_UNCORRELATED_PHASE`, `USAGE_DOUBLE_ENTRY_SUSPECTED`.

## 6. Preuves et reproductibilité

- `catalog-audit.log` : catalogue installé/disponible/privé, refus 403 marketeur/lecteur, 200 admin, isolement privé 404, version désactivée/erreur toujours cataloguée, import plateforme refusé à l'admin d'organisation.
- `bundle-audit.log` : export/preview/commit `registered` avec perte confirmée, refus owner 400, export binding `business_view` + preview `binding_view_target_required`.
- `ai-audit.log` : mesures par phase, retries, estimé, vues, reprise sans appel, abandon, quotas saturés, total budget/allocation.
- Template local réel de test : `ui05a-starter-bv@1.0.0`, import HTTP 201 avec superadmin temporaire ensuite désactivé et sessions supprimées ; aucun template simulé dans les tests runtime.
- Aucun produit, schéma, RBAC, RLS, dépendance, lock, SDK, Starter, Skill, ADR ni format publié modifié. Les seuls fichiers commités sont documentaires (ADR-0198 et le présent rapport).

## 7. Limites

- Aucun fournisseur IA réel autorisé n'a été utilisé ; les chiffres IA sont des mesures de fixture déterministe avec le vrai recorder et PostgreSQL réel, pas une attestation de facturation fournisseur.
- Le risque d'accès public aux assets/frames de templates privés par identifiant/version est signalé statiquement ; il n'a pas été exploité dans cette passe.
- La couverture V1 n'est pas exhaustive pour toutes les fonctions récentes : le présent inventaire cible les domaines demandés (catalogue, bundle, `registered`, `owner`, `business_view`, compteur IA) et laisse UI05-E établir la matrice exhaustive champ par champ après décision de contrat.
