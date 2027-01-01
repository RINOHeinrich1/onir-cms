# UI05-D3-COVERAGE-PREPARATION — Matrice exhaustive des capacités ONIR-CMS

- Base : `f9a9e352` (UI05-D3-DECISIONS-FIX), branche `review/ui01-ui02`.
- Objet : audit de couverture **sans implémentation de l'extension générale**. La matrice
  distingue ce que le contrat `ProjectSpec` sait **représenter**, ce que D3 sait **composer
  directement** (cadrage D2 → `generateProjectSpec`), ce que les résolveurs natifs savent
  **valider/résoudre**, ce que la matérialisation PostgreSQL sait **créer/réutiliser**, et ce
  que l'import/export V1 sait **transporter**. Toute case « non » est un besoin d'extension
  à arbitrer avant UI05-E/D4, pas un engagement de ce lot.
- Preuves principales : `src/domain/project-bundle/contracts.ts`, `schema-v1.ts`,
  `src/application/use-cases/project-bundle/generate-project-spec.ts`,
  `preview-*.ts`, `resolve-*.ts`, `final-plan-coverage.ts`,
  `src/infrastructure/project-bundle/materialize-project-final-plan.ts`,
  `src/application/use-cases/chatbot-bundle/export-*.ts` / `inspect-*.ts` /
  `materialize-*.ts`, `tests/integration/project-spec-generation-d3.test.ts`,
  `tests/integration/project-final-commit-d2*.test.ts` et audits UI05-A.

## Légende

- **Représentation** : `oui` = champ du contrat `ProjectSpec` v1 ; `partiel` = présent mais
  incomplet/conditionnel ; `non` = absent du contrat.
- **D3 direct** : `oui` = `generateProjectSpec` produit le champ depuis le brouillon IA et les
  décisions confirmées ; `partiel` = produit seulement une forme minimale/sans variantes ;
  `non` = aucune composition (éventuellement signalé bloquant par `coverage`).
- **Réutilisation** : capacité du résolveur à réutiliser une ressource existante du tenant
  (jamais une réutilisation implicite inter-tenant).
- **Matérialisation** : opération réellement supportée par
  `materializeProjectFinalPlanInTransaction` (transaction D1/D2/D3).
- **Import/export** : transport V1 (`onir.chatbot-bundle`/V1) ou contrat projet ; préciser
  quelle couche perd/refuse quoi.

## Matrice

| # | Capacité native | Fonctionnalité native | Représentation ProjectSpec | D3 direct | Réutilisation existante | Validation/résolution native | Matérialisation effective | Import/export | Limites et preuves | Extension nécessaire |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Template visuel | Templates vérifiés, versions, manifeste, installation, package | `dependencies.templates` (`publisherId/key/version/manifestSha256`) | Oui : template sélectionné vérifié et épinglé ; jamais d'installation | Oui : template installé visible ou candidat d'installation explicite | `previewTemplates` + `listProjectTemplateCatalog` + `validatedCatalogManifest` ; compatibilité/capacités/santé | `reuse_template` ou `install_template` (installation explicite) | Oui : identité/hash/package ; import V1 résout la version locale | Pas de téléchargement/installation automatique par D3 ; package inconnu bloqué ; preuve `project-spec-generation-d3.test.ts`, `materialize-project-final-plan.ts` | Export/upload de package et choix d'installation dans UI/D4 ; politique de version (pin/upgrade) |
| 2 | Paramètres template / apparence | Paramètres typés, thème, config widget | `channels.page/widget.params/theme/widgetConfig` ; valeurs via `draft.project.templateParams` | Partiel : paramètres typés résolus ; `theme={}`, `widgetConfig={}` | Non (pas de reprise de theme/widget existants) | `validateTemplateParamValues`/`resolveTemplateParams` ; `parseCatalogCriteria` pour `requiredParams` | Configuration canal matérialisée ; assets param `template_param` hors D3 | V1 : thème/params/widgetConfig exportés si droits ; import validé | D3 ne génère ni thème ni widgetConfig ni assets `$asset` ; preuve `buildBundle` | Génération thème/widgetConfig et assets de paramètres ; arbitrage contrat assets |
| 3 | Confidentialité | Politiques de confidentialité par canal | `dependencies.privacyPolicies` + `channel.privacyRef` | Oui : politique principale optionnelle (`privacy-main`) | Oui : `reuse_privacy_policy` si politique identique existante | `parseProjectBundle` + `previewPrivacy` ; politique explicite vide conservée | `create_privacy_policy`/`reuse_privacy_policy` ; lien canal | V1 : export/import si droit `confidentialites:read` | Une seule politique générée par D3 ; pas de politique vide vs absente ambiguë ; preuve `generate-project-spec.ts`, `materialize-chatbot.ts` | Politiques multiples/versions, paramètres par canal |
| 4 | Projet / cycle de vie | Lien projet, type, orientation, quotas, expiration, `activationRequested`, état utilisateur | `metadata`, `project.label/type/standard|specifique/orientation/quotas/expiresAt/activationRequested/userStateEnabled` | Partiel : label, orientation, type `standard`, quotas `null`, expiration `null`, activation `false`, userState `false` | N/A (création) | `parseProjectBundle` + `previewOperational` + `finalPlan` | `create_project_inactive` (jamais actif) ; expiration/quotas recréés | V1 : label/type/quotas/expiration ; `specifique` refusé au provisioning ; activation séparée | D3 ne génère ni `specifique`, ni quotas non nuls, ni userState/expiration ; preuve `buildBundle`, audit UI05-A §3 | Décision produit sur quotas/expiration/userState ; `specifique` et liaison appUser hors contrat |
| 5 | Canal assistant / site | Page/widget, activation canal, identification, template, confidentialité | `project.channels.page/widget` (`enabled`, `identificationMode`, `templateRef`, `privacyRef`, params, theme, widget) | Oui : surface cadrée active, autre canal désactivé anonymous | Non (canaux recréés) | `resolveLinkChannels`, `previewAccess`, `parseProjectBundle` | `create_project_inactive` + config canaux ; `resolveLinkChannels` | V1 : canaux complets ; import recrée | D3 ne compose pas de double canal actif ; identification ciblée par surface (`creation-decisions.ts`) | Multi-canaux actifs, politique d'accès par canal plus fine |
| 6 | Identification publique / interne | Modes `contact/anonymous/otp/internal/registered` | `channel.identificationMode` + `registration` | Oui : décision confirmée ciblée surface ; `effectiveCriteria` | Non | `previewAccess`, `inspectModelComposition`, schéma V1 | Écriture native `identification_mode` via `insertBundleLinkInTransaction` | V1 : export/import modes ; registered amélioré par contrat projet | D3 exige `set_identification_mode` ciblée ; pas de mode `otp` natif spécifique hors template ; preuves D3 décisions | Canal multi-surface avancé, règles OTP/2FA détaillées |
| 7 | Utilisateurs inscrits / registered | Comptes, approbation, 2FA, profil shared | `project.registration = {kind: explicit, approvalRequired, twoFactorRequired, profileModelRef}` + modèle `role=profile` | Oui : décisions confirmées `set_registration_policy`/`set_profile_model` ; protections owner exigent registered | Non (profil créé ou réutilisé selon clé/forme via preview) | `confirmationDecisionErrors`, `parseProjectBundle`, `previewAccess`, `previewModels` | `create_project_inactive` + `registration_requires_approval/two_factor/profile_model_id` ; `assign_profile` | V1 historique ne portait pas ces champs (audit UI05-A FAIL) ; contrat projet les porte ; V1 refus/adaptation à arbitrer | D3 complet pour projet ; V1 export/import reste partiel ; profil doit être `shared` ; preuves D3 test registered/owner | Porter les champs dans V1 ou refuser explicitement l'export/import V1 non complet ; gestion comptes/sessions hors contrat |
| 8 | Modèle `owner` / `shared` | Politique de propriété structurale, portée, ACL par lien | `dependencies.models[].ownershipPolicy/scope/defaultScope` ; modèle owner + profile shared | Oui : décisions `set_model_ownership` par `modelRef` ; multi owner/shared possible | Partiel : réutilisation par clé/forme exacte dans `previewModels` | `previewModels`/`preview-model-policy` ; refused owner si feature indisponible ; pas de downgrade | `create_model`/`reuse_model` + portée confinée ; `assign_profile` | V1 : owner exporté en refus explicite (400), jamais converti shared ; contrat projet porte owner | D3 ne crée pas d'ACL individuelles ; owner exige page registered + profil shared ; audit UI05-A §3 | Politique ACL/transférablité owner dans import V1 et arbitrage global D1 |
| 9 | Modèles de fiches | Définition, champs, statuts, renderTemplate, instructions, retrieval index/Search V2 | `dependencies.models` + `modelVersions` (`definition` complète, `retrievalState`) | Oui : `draft.models` validés, retrieval déclaré (index/Search V2), sources associées | Partiel : `previewModels` compare réellement par clé/forme ; D3 ne reçoit pas les définitions existantes pour guider le LLM | `validateFicheCollecte`, `parseRetrieval`/`searchV2FieldsValid`, `previewModels`, `functionalModels` | `create_model`/`create_model_version` via structuralWriter + validation fiche | V1 : définitions/modèles/versions ; V1 historique partiel sur retrieval des versions | D3 ne génère pas de champs modèle depuis `resourceIntents` (seulement label/description) ; `previewModels` peut exiger revalidation de scope ; preuve D3 + `functionalModels` | Ressources existantes dans l'inventaire D3, champs structurés dans le cadrage, politique retrieval/schéma avancé |
| 10 | Versions historiques de modèles | Versions figées d'une fiche | `dependencies.modelVersions` (`modelRef/sourceVersion/definition/retrievalState`) | Oui : version `v1` déclarée par modèle généré | Oui : `reuse_model_version` si définition/version existante exacte | `previewModels` vérifie versions et retrieval historique ; `functionalModels.modelAt` | `create_model_version` / `reuse_model_version` | V1 : versions exportées ; retrieval historique partiel (audit UI05-A) | D3 ne compose qu'une version initiale par modèle ; pas de versionnement évolutif dans le cadrage | Création de versions historiques/pinned dans D3 et complétude V1 |
| 11 | Données / fiches | Enregistrements métier, snapshots, sous-fiches, records | `records`, `dependencies.recordReferences`, `project.config.fiches` (snapshots de définition) | Non : `records=[]` ; D3 ne génère aucune donnée réelle ; `fiches` de config seulement pour collect/hybrid | Non | `parseProjectBundle` + `previewRecords`/`functionalModels` ; records exigent `links:import_data` à l'import V1 | `create_record` (portée confinée) dans la transaction | V1 : opt-in `includeRecords` + droit `links:export_data`, références externes par défaut | D3 interdit données réelles ; imports records partiels/options explicites ; preuves UI05-A §3 | Génération d'exemples synthétiques contrôlés et politique d'import de données ; pas de données personnelles |
| 12 | Assets de fiches / ressources | `fiche_resource` (fichiers/images de fiches), références `$asset` | `dependencies.assets` (`kind fiche_resource`), `$asset` marqueurs dans définitions/records | Non : `assets=[]` et D3 n'émet aucun marqueur | Non | `previewAssets`/`validateDataResources` ; taille/hash/usage vérifiés | `import_verified_asset` + `registerFicheResourceInTransaction` ; stockage préparé hors transaction | V1 : opt-in assets, limites 100/64 Mio ; pas d'export binaire automatique | D3 ne crée aucun asset ; preuves `materialize-project-final-plan.ts`, audit UI05-A | Génération/upload d'assets et politique de stockage/quota |
| 13 | Binding `fiche_model` | Binding template fiche_model vers un modèle | `bindings[*]` mode `fiche_model` (`contractKey`, `modelRef/modelVersionRef`, mapping, conditions, maxRows) | Oui : `draft.ficheBindings` validé récursivement, provider `fiche_model`, refs modèles générés | Partiel : `previewBindings`/`inspectBindings` vérifie contrat/mapping/version existants | `parseProjectBundle` + `compileFicheMapping`/`validateBundle` | `publish_binding` (`publishTemplateFicheBinding`) ; binding natif | V1 : mapping/conditions/maxRows export/import validés | D3 exige contrat `fiche_model` du template ; pas de contournement vue ; preuves D3 fiche_model produits | Recompilation/mapping avancé multi-modèles et politique de version |
| 14 | Vues métier DSL | `BusinessView` DSL déclaratif (source, métriques, where/group/having, visualisation) | `businessViews` (`ref/title/question/scope/plan/visualization`) | Oui : `draft.views` DSL validé, source `model:<key>`, pas de SQL/UUID | Partiel : `previewViews` recompile sur catalogue natif ; D3 ne réutilise pas une vue existante guidée par inventaire | `parseProjectBundle` + `compileBusinessViewPlan` + `previewViews`/`preview-view-consumers` | `create_view` (`compileBusinessViewPlan` + `create`) | V1 : export hashes/attachmentRef sans définition complète ; cible locale requise | D3 ne génère pas de requêtes SQL brutes ; mappings/résolveurs signalés ; preuves D3 site/monitoring | Réutilisation explicite de vues existantes, compilation multi-source/joins/paramètres avancés |
| 15 | Attachement vue / visualisation | Attachement template `declared`, surfaces, paramètres runtime, colonnes exposées, cache | `attachments` (`kind declared`, viewRef, enabled, surfaces, parameterBindings, runtimeDefaults, exposedColumns, cacheTtlSeconds) | Oui : depuis `draft.views[].binding.attachment` | Non (créé par vue) | `validateAttachmentConfiguration`/`validateAttachmentRuntimeDefaults`, `previewViews`/`previewViewConsumers` | `create_attachment`/`preserve_attachment_disabled` (`upsert` natif) | V1 : expose attachmentRef + politique/hashes, pas définition complète | D3 ne gère pas attachements externes ni politiques de publication locale | Attachements externes, publication de contrat local, paramètres runtime avancés |
| 16 | Binding `business_view` | Binding template vers contrat business_view | `bindings` mode `business_view` (`templateRef`, `contractKey`, `attachmentRef`) | Oui : `draft.views[].binding` contrat déclaré, surface active, attachement | Partiel : résolveur exige cible locale/politique exacte | `previewBindings`/`inspectBindings` ; `binding_view_target_required` si cible absente | `publish_binding` (`publishTemplateBusinessViewBinding`) | V1 : métadonnées/hashes + attachmentRef sans définition ; cible locale explicite | Sans cible locale, preview `choices_required` ; pas de publication implicite ; preuves D3 + audit UI05-A | Résolution/publication native complète de contrat de vue, politique de hash stable |
| 17 | Connaissances / sources | Base de connaissances et sources d'information (modèles, legacy flags) | `project.config.informationSources.dataSources.models` (`enabled/mode/fieldUsage`) + `legacySources` explicite (flags false) + `dependencies.sourceResources` | Partiel : `draft.sources` sur modèles générés ; `legacySources` désactivé ; pas de source `connaissance`/`media` | Non | `parseProjectBundle` + `previewSources`/`inspectSources` ; fieldUsage borné aux champs réels | `materialize_configuration` + `preserve_legacy_sources`/`preserve_source_disabled`/`expose_declared_source` | V1 : seul `dataSources.models` exporté/importé ; sources legacy non exportées (audit UI05-A) | D3 exige `templateCaps.includes("knowledge")` + source modèle activée ; pas de connaissance autonome/média ; preuve capability coverage | Porter les sources legacy/connaissances/médias dans le contrat projet et V1, arbitrage de compatibilité |
| 18 | Médias / photothèque | Bibliothèque médias, sélection de médias, `phototheque` | `dependencies.sourceResources` (`kind media`), `legacySources.medias`, capability `media` | Non : `assets/media` non générés ; capability `media` signalée `capability_not_covered` bloquante | Non | Schéma/source prévu, mais aucun composeur D3 ni preview média dédié complet | `preserve_empty_selection`/`preserve_source_disabled` selon spec ; pas de génération de médias | V1 : sources legacy médias partiellement exportées (audit UI05-A) ; assets média hors D3 | D3 ne crée aucun média ; preuve `evaluateCoverage` capability media | Composition médias/stockage, génération assets, résolution de sélection |
| 19 | Webhooks | Endpoints webhook, authentification, en-têtes, query params, désactivation sûre | `webhooks` + `dependencies.secrets` slots ; `activation.webhooks=disabled_only` | Non : `webhooks=[]`, `secrets=[]` ; capability `webhooks` non couverte/bloquante | Non | `previewWebhooks`/`inspectWebhooksAndQuotas` ; `resolvePortableWebhookConfig`, slots/secret refs | `create_webhook_disabled` + `defer_secret_value` (aucun envoi réseau) | V1 : webhooks/secrets partiels sûrs, valeurs secrètes séparées | D3 ne génère pas webhooks/secrets ; preuve coverage `capability_not_covered` ; `materialize-project-final-plan.ts` | Composition webhooks + politique secrets/revue, arbitrage D4 |
| 20 | Notifications | Notifications produit (échéances/événements) | Aucun champ dédié (capacité brief `notifications` seulement) | Non : `capability_not_covered` bloquante | Non | Aucun résolveur natif projet dédié identifié | Aucune opération de matérialisation notifications | V1 : hors contrat projet | Preuve `evaluateCoverage` capability notifications ; audit UI05-A laisse à inventoriert | Définir contrat natif notifications, résolveur, matérialisation, import/export |
| 21 | Préférence IA / routage | Routage assistant, provider/model préféré, héritage | `project.ai` (`inherit` ou `preferred`), `project.quotas` | Partiel : `ai={mode:"inherit"}` uniquement | Non | `prepare-decision-draft`/`final-plan` opérations `inherit_response_route`/`assign_preferred_model` | `inherit_response_route`/`assign_preferred_model` après vérification provider | V1 : préférence IA opt-in, provider/clé jamais exportés ; partie consommée recordée | D3 ne compose pas de préférence/preferred model ; preuves `materialize-project-final-plan.ts`, audit UI05-A | Choix de modèle IA depuis cadrage, politique de repli/quota dans D3 |
| 22 | Quotas / consommation | Quotas organisation, budget/allocation, compteurs | `project.quotas` (valeurs locales projet) ; `ai` ; pas de compteurs consommés | Partiel : quotas projet à `null` ; consommation IA D1 hors spec | N/A | `parseProjectBundle`, `previewOperational`, `inspectWebhooksAndQuotas` | `create_project_inactive` + `materialize_configuration` ; quota stockage/capacité vérifié | V1 : quotas projet export/import ; compteurs/consommation exclus | D3 ne fixe pas quotas ; D1 compte séparément tokens/phase ; preuve D1/D3 et audit UI05-A | Politique quotas projet/IA dans cadrage (arbitrage commercial) |
| 23 | Import/export portable | Export/import `onir.chatbot-bundle` V1 et contrat `onir.project-bundle` v1 | Bundle portable + `ProjectSpec` ; assets `$asset` ; `exportReport` | D3 produit un bundle v1 schéma-validé, `parseProjectBundle` + preview résolution | N/A | `parseProjectBundle`, `previewImport`/`validate-bundle`, `inspect-*` | Pas de matérialisation par export ; commit/provisioning séparé C3-D1/D2/D3 | V1 : partiel/sûr (registered perdu historiquement, owner refusé, business_view cible requise, sources legacy partielles) ; contrat projet vise complétude | Matrice ci-dessus + audit UI05-A §3 ; aucun second moteur | Adapter V1 vers contrat projet sans perte et exposer les refus explicites (hors ce lot) |
| 24 | Réutilisation de ressources existantes | Modèles, vues, templates, confidentialités déjà présents | `brief.existingResourceRefs`, `dependencies` par clés/refs ; preview compare les structures locales | Non : D3 ne compose que des ressources nouvelles ; `existingResourceRefs` n'est pas consommé par `buildBundle` (hors vue/template) | Oui côté résolveur pour modèles (`previewModels`), templates (`previewTemplates`), confidentialités (`reuse_privacy_policy`) ; vues/modèles D3 non pilotés | `previewModels`, `resolveProjectStructure`/`functionalModels`, `inspectProjectStructure` | `reuse_model`/`reuse_model_version`/`reuse_template`/`reuse_privacy_policy` dans la transaction | V1 : réutilisation explicite par mappings locaux ; pas de réutilisation automatique | D3 n'utilise pas l'inventaire des définitions existantes pour guider les ressources ; preuve `functionalModels.ts` + `generate-project-spec.ts` | Passer l'inventaire des ressources existantes au cadrage/LLM et une décision explicite `reuse|create` |
| 25 | Matérialisation / provisioning | Création inactive, structure, config, vues, bindings, archives/récupération | `ProjectResolutionPlan` + actions `final-plan` ; bundle/plan/reçu | N/A (D3 s'arrête à spec brouillon + preview ; aucune activation) | Oui selon plan | `resolveFinalPlan`, `finalPlanCoverage`, `parseProjectFinalCommit` | Transaction SERIALIZABLE D1, `materializeProjectFinalPlanInTransaction` (D2), archives D3, worker recovery | Commit/provisioning séparé du cadrage/generation ; aucun endpoint public | D3 ne matérialise rien ; `specValid` ≠ `readyToProvision` ; réserves S3 PUT tardif/worker ; preuves tests D1/D2/D3 | Consommation D4/UI et arbitrage des capacités non matérialisées |

## Synthèse des écarts (pour arbitrage)

1. **Contrat riche, composition D3 partielle** : le `ProjectSpec` porte déjà beaucoup de
   structures (modèles, versions, vues, attachements, records, assets, webhooks, secrets,
   préférence IA, sources legacy), mais D3 ne compose aujourd'hui que templates, canaux,
   modèles (création), versions initiales, confidentialité principale, sources modèles,
   vues/bindings, attachement déclaré et registration. Les lignes 2, 4, 9, 11, 12, 18, 19,
   20, 21, 22 et 24 sont les écarts prioritaires.
2. **Réutilisation** : les résolveurs natifs savent réutiliser modèles/templates/privacy,
   mais D3 ne reçoit pas l'inventaire des définitions existantes (seule la liste de refs
   `existingResourceRefs` et le catalogue templates sont transmis). Une décision explicite
   `reuse|create` par ressource reste à arbitrer.
3. **V1 n'est pas un contrat complet** : `registered` (approbation/2FA/profil) a une perte
   historique démontrée (audit UI05-A), `owner` est refusé, `business_view` exige une cible
   locale, les sources legacy ne sont pas toutes exportées. Le contrat projet et D3
   préservent davantage, mais l'adaptateur V1 sans perte est un chantier distinct.
4. **Capacités non représentées** : `notifications` n'a aucun champ/opération native
   identifié ; `media` est représentable comme source mais non composé/matérialisé par D3 ;
   `webhooks/secrets` sont sûrement créés désactivés par le materializer mais pas générés
   par D3.
5. **Décisions différées** : le cadrage `partial` exige désormais une acceptation explicite
   des fonctionnalités différées (`acceptedDeferred`), persistée et contrôlée par D3 ; une
   fonctionnalité non acceptée ne peut pas être silencieusement omise. Le périmètre différé
   reste visible dans `coverage.warnings` (`deferred_feature_accepted`).
6. **Aucune extension générale n'est implémentée dans UI05-D3-COVERAGE-PREPARATION** :
   cette matrice est un support d'arbitrage pour UI05-E/D4 ; elle ne crée aucun endpoint
   public, aucune activation, aucun D4, aucune publication ni déploiement, et conserve les
   réserves S3 (PUT distant tardif après nettoyage, monopolisation des candidats du worker
   de récupération).

## Mise à jour R1 — finalisation du moteur de composition (base `17c73f0d`)

Cette section met à jour la matrice après R1 sans modifier le contrat portable
`onir.project-bundle` v1. Les références de ressources existantes exposées au LLM
(modèles, versions, vues, connaissances, médias) sont désormais **opaques**
(`res_<kind>_<hash>`, dérivées de l'organisation et de l'identité native) ; les
identités de templates restent les métadonnées catalogue nécessaires à la
sélection. Le serveur charge les définitions natives complètes et résout les
alias ; le LLM ne reçoit ni UUID local, ni clé native de modèle/vue, ni secret,
ni donnée privée, ni instruction de modèle, ni plan SQL.

| # | Capacité | État R1 | Preuve / limite |
|---|---|---|---|
| 1 | Templates | D3 direct inchangé : sélection vérifiée, package local vérifié au commit ; pas d'installation automatique | Tests R1 S1–S4 via `commitFinalProjectPlan` ; package local vérifié (`template_local_package_verified`) |
| 2 | Paramètres/thème/widget | D3 compose `project.templateParams` et `project.channels` (page/widget `enabled`, `theme`, `widgetConfig`) ; S4 active page+widget partageant template/params | Matrice ligne 2 ; `project.channels` validé schéma natif + `assertChannelCombination` ; thème/widgetConfig restent des objets portables, aucun générateur de template |
| 4 | Projet / cycle de vie / IA | D3 compose `ai` (`inherit` ou `preferred` preset/modèle/required) et `metadata/project` autorisés ; quotas/expiration/userState restent valeurs sûres par défaut | S2–S4 avec `ai.preferred` réellement matérialisé (`ai_provider_id/ai_model`) ; quotas non inventés (permissions/décisions utilisateur) |
| 8 | Owner/shared | Réutilisation modèle conserve ownership/scope natifs ; création owner + profil shared + registered fonctionne ; pas de downgrade | S1 : Produits shared réutilisé sans doublon, Commandes owner, Profil shared/none, `registered` approbation+2FA ; S2 réutilisation shared |
| 9 | Modèles de fiches | D3 compose statuts natifs, champs, relations `fiche`/`tableau_de_fiches` avec `subFiches` cohérents, retrieval explicite ; réutilisation serveur des définitions natives par référence opaque | S3 modèles Clients/Ventes liés, statuts persistés, retrieval déclaré, `subFiches` valides ; S1/S2 réutilisation sans réinvention ; version d'historique sans retrieval (représentable) |
| 10 | Versions historiques | D3 génère version initiale ; la définition de version n'embarque plus le retrieval (aligné résolveur natif) ; retrieval porté par le modèle courant | Correction test D3 associée ; version `v1` créée par provisioning ; réutilisation version existante inchangée |
| 11 | Données / fiches | D3 n'invente toujours aucune donnée métier réelle ; aucun record synthétique facultatif n'est composé dans R1 | Différé explicitement : contrat de génération de données synthétiques/import à arbitrer ; les fiches existantes sont conservées lors du reuse (S2) |
| 12 | Assets de fiches | D3 n'émet pas d'assets ni de `$asset` ; chaîne native `previewAssets/import_verified_asset` conservée | Différé explicitement : fourniture de bytes physiques et politique stockage hors LLM ; aucun fichier inventé |
| 13 | Binding `fiche_model` | D3 compose mapping/conditions/maxRows vers modèle créé ou réutilisé ; alias réécrit vers clé native ; publication native vérifiée | S1 binding produits publié (`template_fiche_data_bindings`) ; S3 binding vue publié |
| 14 | Vues DSL | D3 accepte joins déclaratifs (validés compilateur natif), `parameters`, `parameters/runtimeDefaults`, `orderBy/limit`, visualisation ; scope dérivé des modèles référencés ; adaptateur matériel préserve paramètres pour attachement | S3 vue avec filtre dynamique `statut`, visualisation, paramètres publiés et exécutables ; correction `materialize-project-final-plan` (définitions de paramètres lues depuis le plan compilé) |
| 15/16 | Attachements / binding business_view | D3 compose attachement déclaré + binding ; le materializer valide désormais les paramètres dynamiques (bug corrigé) et publie attachement/binding | S3 : `business_views`, `business_view_attachments`, `template_business_view_bindings`, SQL compilé non vide |
| 17 | Connaissances / sources | Inventaire expose `knowledge` via ref opaque vers le modèle `connaissances` ; D3 réutilise le modèle et configure les sources `dataSources.models` ; S2 conserve données existantes | S2 reuse + source all + fiche existante conservée ; sources legacy `connaissances`/`medias`/`modelSources` hors D3 restent partielles |
| 18 | Médias | Inventaire expose `media` (modèles `photos`/`liens`) via refs opaques ; D3 peut réutiliser ces modèles comme ressources/sources sans générer d'octets | Pas de génération d'assets/médias ; capability `media` non couverte reste bloquante explicite |
| 19 | Webhooks / secrets | Non composé par D3 ; le contrat/les résolveurs/le materializer natifs conservent `webhooks` désactivés et slots de secrets | Différé explicitement (arbitrage produit) : le LLM ne doit pas inventer destinations/secrets ; une extension de contrat D3 dédiée est requise, absente reste signalée `capability_not_covered` |
| 21 | Préférence IA | D3 compose `ai.mode=preferred` (preset/modèle/required) ou inherit ; résolution native `assign_preferred_model`/`inherit_response_route` | S1–S4 `ai.preferred` + provider/model réellement liés ; inherit reste résolu selon route native |
| 22 | Quotas / paramètres projet | Quotas projet non générés (null) : relèvent permissions/décisions utilisateur ; IA et canaux autorisés composés | S4 templateParams + channels ; aucune invention de quotas |
| 24 | Réutilisation ressources | **Implémentée pour modèles/connaissances/médias** : choix `reuse[{resourceRef,kind,key,role}]`, alias logique, résolution serveur native, aucune duplication, ACL/scope/owner natifs conservés ; vues existantes exposées mais réutilisation non supportée par D3 (erreur explicite) | Tests R1 S1/S2 : un seul modèle produits/connaissances, données et instructions natives préservées ; `resolveProjectDraftResources` |
| 25 | Matérialisation / provisioning | Quatre scénarios R1 exécutés jusqu'à création réelle locale via `commitFinalProjectPlan` (inactif), vérification SQL des ressources/configs/bindings/vues | `tests/integration/project-r1-scenarios.test.ts` S1–S4 ; pas d'endpoint public, pas d'activation/déploiement |

### Fonctionnalités différées R1 (soumises à arbitrage produit)

1. **Webhooks désactivés + emplacements de secrets** : la chaîne native
   (`inspectWebhooksAndQuotas`, `previewWebhooks`, `create_webhook_disabled`,
   `defer_secret_value`) existe, mais le contrat de brouillon D3 ne les compose
   pas encore ; toute extension doit préserver l'interdiction d'inventer une
   destination ou un secret et valider les mappings de champs par les schémas
   natifs. Une demande explicite reste bloquée (`capability_not_covered`).
2. **Assets et données synthétiques facultatives** : `assets`/`records` natifs
   sont matérialisables mais D3 ne compose ni octets physiques ni données
   métier réelles ; une politique de données synthétiques contrôlées et de
   fourniture d'assets est à arbitrer avant composition.
3. **Réutilisation de vue métier native** : l'inventaire expose les vues
   (`res_view_*`) mais D3 refuse explicitement leur réutilisation ; il faut un
   adaptateur de plan natif→ProjectSpec contrôlé (remappage des IDs modèles,
   politique/contrat) plutôt qu'une réinvention LLM.
4. **Sources legacy hors modèles** : `connaissances`/`medias`/`modelSources`
   restent représentables partiellement dans `ProjectSpec`/V1 ; seules les
   sources `dataSources.models` (y compris réutilisation des modèles
   connaissances/photos/liens) sont composées.
5. **Notifications, générateur de templates, UI, endpoints publics, D4** : hors
   périmètre R1 comme demandé ; aucun développement correspondant.

## Mise à jour R2 — intégration backoffice et rendu natif

- Rendu natif : `generateProjectSpec` accepte l'absence de template ; le rendu
  natif est explicite pour une page simple compatible, sans Starter imposé ;
  un widget sans template reste bloqué.
- Réutilisation : provenance serveur persistée (`project_creation_reuse_provenance`)
  et revalidée dans la transaction de commit ; modification/suppression/remplacement
  ⇒ conflit explicite, jamais de fallback reuse→create.
- Orchestration : API `/api/project-creations` et UI `/projets/nouveau` (3 étapes)
  remplacent l'entrée historique « Créer avec l'IA » ; imports et création
  manuelle inchangés. Voit `docs/audits/UI05-R2-PASSATION.md`.

## Mise à jour R3 — export/import (projecteur natif)
- Export portable JSON `onir.project-bundle` v1 depuis snapshot natif courant
  READ ONLY (modèles, sources, vues/attachements/bindings par IDs liés, template,
  canaux, registered/owner, confidentialité) ; import via
  `/api/project-bundles/commit` en `bundle_import`.
- Round-trips PostgreSQL réels S1–S4 deux tenants exécutés (dont vue modifiée et
  projet importé) ; limites restantes : records/assets/packages, UI import/export
  projet et projets strictement manuels. Voir passation R2 §9.

## Mise à jour R4 — portabilité complète, transports et UI entrepreneur

- Export natif enrichi (`POST /api/links/[id]/export/project`) : mêmes options
  explicites que V1 (records sélectionnés, assets de fiches, assets de
  présentation, packages de templates en archive, préférence IA, webhooks),
  transport JSON ou ZIP projet `.onir-project`, diagnostics d’omission explicites.
  Les sources legacy (`flags`, `fiches`, `connaissances`, `medias`) sont
  projetées depuis l’état natif courant ; les sélections non résolvables sont
  refusées explicitement. Les templates utilisent l’identité native exacte
  (deux templates page/widget distincts, widget seul, package optionnel).
- Commit projet ZIP : `POST /api/project-bundles/commit` accepte l’enveloppe
  archive (métadonnées commit + ZIP `project.json`/assets) et fournit les
  octets vérifiés au provisioner natif existant. Aucun second pipeline.
- UI : l’export propose le format projet portable (JSON/archive) avec options
  compréhensibles et structure seule par défaut ; l’import `/liens/importer`
  détecte et accepte le contrat projet commun tout en conservant l’import
  historique V1 ; le parcours IA renvoie vers l’import/réutilisation.
- Documentation/agents : contrat, archive, API et options opérationnelles
  documentés ; schéma public `/api/project-bundles/schema` ; trois exemples
  valides (site, assistant, suivi métier) ; skill `onirtech-project-bundle`.
- Preuves : tests unitaires et d’intégration PostgreSQL/HTTP ajoutés (round-trip
  records shared + assets, archive, projet manuel, réexport, modification native,
  vues homonymes, package manquant, droits/isolation, rollback/rejeu, refus de
  perte registered/owner). Réserve conservée : recette Playwright élargie et
  validation esthétique en préproduction.

## Mise à jour UI05 — stabilisation A2DM (F1–F8, base `b476d61c`)

Preuves exécutées : `tests/project-spec-{contract,diagnostics,coverage,recovery,repair,retry-policy}.test.ts`,
`tests/integration/project-spec-generation-d3.test.ts` (25 tests),
`tests/integration/project-r1-scenarios.test.ts` (16 tests). Fixtures A2DM
synthétiques (`tests/helpers/project-a2dm.ts`) — Natural World 1.3.0 non
disponible localement, fixture dépôt 1.1.0 seulement.

| Besoin A2DM | Preuve positive | Contrôle négatif / écart | Statut |
|---|---|---|---|
| Catalogue formations | Contexte template projette `gallery` (fiche_model, collection `items`, champs requis/types) ; binding compilé publie le mapping ; paramètre omis conserve le défaut manifeste (`title=A2DM Formation`, `theme_color=#0f766e`) | Zéro binding → `mandatory_contract_unbound` ciblé ; champ inconnu / doublon / modification hors cible refusés | Prouvé (local synthétique) |
| Sessions | Contrat `sessions` business_view lié sur la surface page ; vue DSL compilée et attachement publié dans le scénario R1 A2DM | Un modèle Sessions isolé ou une vue non liée ne suffit pas (`bound_business_view_missing`) | Prouvé (local synthétique) |
| Inscription ou devis | Template avec `modelForm` + modèle `demandes` ; demande synthétique enregistrée via `pgFicheRepository` natif et relue | Template galerie seule sans formulaire → `template_form_missing`, `lead_capture` non couvert, 1 seul appel IA (pas de régénération) | Prouvé (local synthétique) ; collecte runtime réelle non testée navigateur |
| Assistant | Capacité `assistant` liée aux `messages` du template ; sources formations/sessions/demandes déclarées et activées | Aucune donnée nominative dans le contexte public ; la collecte privée n’est pas exposée dans le contexte public | Prouvé structurellement |
| Administration | Aucun espace privé autonome annoncé à partir d'une page anonyme | Besoin d'administration sans représentation structurée = signalé non prouvé ; aucun produit d'administration ajouté | Non prouvé / hors lot |
| Gouvernance/qualité | Couverture sépare besoins, décisions, contrats et preuves ; rôles ambigus signalés (`capability_role_ambiguous`) sans choix aléatoire ; insuffisance template non relancée par IA | Modèles réutilisés exclus de l'ambiguïté de rôle (régression R3 corrigée) | Prouvé |

Comparatif mesuré avant/après et tableau F1–F8 :
[CREATION-IA-A2DM.md](CREATION-IA-A2DM.md). Les limites restent : Natural World
1.3.0 réel, recette visuelle navigateur, fournisseur externe et préproduction
non exécutés dans cette mission.
