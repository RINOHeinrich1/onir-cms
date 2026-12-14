# Proposition de contrat JSON — ONIR Chatbot Bundle V1

**Statut : proposition de conception, révision 2 (sécurité/RBAC), pas encore importable.** Base : ZIP `826a70e`. Ce document spécifie l'enveloppe portable et les adaptations nécessaires ; le JSON Schema exécutable et le parseur doivent être livrés au lot B01 à partir des types et des validateurs du HEAD. Le JSON exemple associé est syntaxiquement valide, mais n'a pas été soumis à un importateur qui n'existe pas encore. Les noms nouveaux ci-dessous sont des choix de contrat, non des propriétés déjà acceptées par les APIs.

## 1. Enveloppe

| Chemin | Forme proposée | Règle |
|---|---|---|
| `format` | chaîne constante `onir.chatbot-bundle` | Obligatoire |
| `formatVersion` | entier 1 | Obligatoire ; version inconnue refusée |
| `metadata` | `{name, description?, language?, exportedAt?}` | Nom requis, purement descriptif |
| `chatbot` | objet §2 | Requis, un seul assistant |
| `dependencies` | objet §3 | Requis, collections éventuellement vides |
| `records` | tableau §4 | Facultatif, absence = aucun contenu livré, pas absence des dépendances |
| `bindings` | tableau §5 | Facultatif ; export complet décrit chaque contrat effectif |
| `webhooks` | tableau §6 | Facultatif, ensemble complet des endpoints sélectionnés pour export |
| `exportReport` | objet informatif §9 | Facultatif, généré par exportateur, jamais utilisé comme autorisation |

`dependencies` contient `templates`, `models`, `modelVersions`, `privacyPolicies`, `assets`, `recordReferences`, `secrets`. Les collections sont des tableaux de déclarations indexés par références locales uniques. Aucun ID d'organisation/source, clé SQL, token, ou secret. Les noms `ref`, `modelRef`, `modelVersionRef`, `templateRef`, `assetRef`, `recordRef`, `secretRef` appartiennent au format portable. Clés ASCII stables, par exemple `reservation`, `reservation-v1` ; pas de clé prototype dangereuse. Une référence typée doit résoudre exactement un objet du type attendu.

Les propriétés inconnues sont refusées (à l'exception des sacs de données/paramètres/mapping validés par leurs propres schémas). Les valeurs par défaut métier sont celles du code existant ; l'export matérialise les valeurs effectives non sensibles, notamment les politiques de champs et sélections. Pas de coercition ou troncature silencieuse ; une normalisation avec perte doit être signalée. Dates ISO 8601. Les champs facultatifs ne doivent pas être interprétés comme autorisant davantage de données.

## 2. Chatbot

| Chemin sous `chatbot` | Proposition / correspondance actuelle |
|---|---|
| `label`, `type` | `standard` ou `specifique` (`CreateChatLinkInput`). Pour `specifique`, `prospectBinding: "required"` impose un choix local d'un prospect autorisé ; jamais son dossier ni son ID dans le fichier. V1 peut bloquer les spécifiques tant que l'UI ne sait pas les résoudre. |
| `expiresAt` | ISO ou null ; date dépassée signalée ; aucun prolongement automatique |
| `userStateEnabled` | booléen |
| `activationRequested` | booléen indicatif, activation non automatique |
| `quotas` | `maxFiches`, `maxTokens`, `tokenResetMode` (`manual`/`duration`), `tokenResetDays`; valeurs et contraintes actuelles de `parseLinkQuotas`. Pas de compteurs ni début de période. |
| `ai` | absent ou `{mode:"inherit"}` ; ou `{mode:"preferred", preset, providerLabel?, model, required}`. Le preset actuel est `infomaniak`, `openai`, `deepseek`, `openrouter`, `deepinfra`, `custom`. Un nom seul n'identifie pas un fournisseur de façon unique. Résoudre parmi les fournisseurs autorisés, demander confirmation si absent/ambigu ; si `required`, refuser toute substitution. Pas de base URL ni de credentials de provider. |
| `channels.page`, `channels.widget` | Chaque canal : `enabled`, `identificationMode` (`contact`, `anonymous`, `otp`, `internal`), `templateRef` ou null, `privacyRef` ou null, `theme` (équivalent `visualTemplateConfig`), `params` (équivalent `visualTemplateParams`), `widgetConfig` (position si applicable). Valider capacités de la version exacte, y compris surface widget et identification. Les deux canaux existent même si désactivés. Ne pas dupliquer les colonnes historiques `surface`, `visualTemplateId`, etc. Les dériver par les helpers actuels. Le null explicite de confidentialité ne doit pas être confondu avec une omission déclenchant une politique par défaut : vérifier `resolveLinkChannels` et afficher la politique réellement résolue. |
| `config.mission` | `collect`, `inform`, `hybrid` |
| `config.behaviorMode`, `collectionMode` | `guided`/`expert`, `ai`/`semi_heuristic` |
| `config.systemPrompt` | Chaîne en expert ; en guided, conserver `simple` et reconstruire avec `buildGuidedChatbotPrompt`, contrôler divergence si un prompt est fourni |
| `config.simple` | `role`, `objective`, `language:{mode:"auto"}` ou `{mode:"fixed",value}`, `tone`, `guardrails`, `extraInstructions` |
| `config.replyMaxTokens` | Entier 100–2000, défaut actuel 400 |
| `config.fallback` | `{enabled,intro,questions:[{id,label,answer}],showCollectionForm}`; limites actuelles 20 questions, 120 caractères label, 4000 réponse, 500 intro |
| `config.fiches` | Tableau des définitions de collecte figées (§3), 8 maximum selon `MAX_FICHES_PER_CHATBOT`. Vide pour `inform`. Les clés sont celles de la collecte, pas nécessairement du modèle source. |
| `config.informationSources.dataSources.models` | Objet indexé par `modelRef` ; `{enabled,mode:"all"|"selected",recordRefs:[],fieldUsage:{...}}`. Transformer en `modelKey` cible et `ficheIds` par le résolveur. `recordRefs` requis en selected, vide autorisé. Aucun ancien champ de sélection par média/connaissance. |

Les anciennes structures encore exigées par `ChatbotConfigInput` (`dataSelection`, `searchTool`, etc.) et les drapeaux `ChatLinkSources` sont uniquement générées par l'adaptateur avec des valeurs compatibles, sans fonctionnalité legacy. Ne pas les demander à une IA génératrice. Les configurations historiques non converties sont refusées à l'export V1 avec diagnostic. `fieldUsage` : `excluded`, `context`, `context_and_source`. Politique explicite requise dans le format V1 ; exporter la politique effective d'un ancien snapshot qui utilise `publicFields` à partir des champs éligibles réels, pas seulement recopier les propriétés présentes. Attention à la différence entre politique absente et vide. Toute différence due à l'exclusion par défaut de nouveaux champs est signalée. Pas de réactivation du différé.

## 3. Dépendances

### Templates

`{ref, publisherId, key, version, manifestSha256?, packageAssetRef?}`. `key` correspond au `manifest.id` (pas au slug supposé) ; `publisherId` au `publisher.id`. Version exacte obligatoire. Digest canonique du manifeste recommandé, obligatoire pour vérification d'identité quand exporteur le connaît ; package hash distinct via asset. L'installateur vérifie le manifeste/SRI complet et la confiance effective. Deux packages différents de même identité/version = conflit, pas de substitution. Template référencé absent = résolution/installation explicite. Ne pas intégrer arbitrairement un manifeste incomplet ou un code JS dans le bundle.

### Modèles réutilisables

`{ref, definition: ExportedFicheModel, scope, defaultScope}`. `definition` reprend les propriétés fonctionnelles de l'ADR 0162, sans réinventer les types :

| Champ | Type / détails |
|---|---|
| `key`, `label`, `description`, `intent`, `instructions`, `renderTemplate` | Chaînes, clé canonique, rendu requis, limites du validateur existant |
| `fields` | `TemplateField[]` : `name`, `label`, `type`, `required`, `options?`, `requiredIf?:{field,equals}`, `example?`, `file?`, `unit?`, `ficheKey?` |
| `statuses` | `{key,label,order,color?,isDefault,archivedAt?,updatedAt?}` ; dates locales de mise à jour générées si omises, état archivé préservé |
| `retrieval` | `{mode:"index"|"search"|"hybrid"|"search_v2",indexFields:[{name,label?,multiple?}],maxCandidates?,maxResults?,fallback?:"index"|"title"}` ; appliquer `parseRetrieval` et les gardes Search V2 déjà existantes |

Types de champs de fiche constatés : `text`, `textarea`, `select`, `multi`, `url`, `email`, `number`, `date`, `image`, `file`, `fiche`, `tableau_de_fiches`. **Pas de type de champ fiche `boolean`, `audio`, `video` dans ce code** : audio/vidéo sont des fichiers acceptés par les contraintes, boolean existe dans les paramètres de template et certaines projections, ne pas inventer ces types. `file` : `{accept:[MIME autorisés], customExtensions?, maxFiles, maxBytes}` ; contraintes 1–5 fichiers, 1–10 Mio maximum par fichier selon code. Sous-modèles référencés par `ficheKey` de l'ADR 0162 ; clés uniques et graphe acyclique. Les références `modelRef` de l'enveloppe distinguent modèle courant et dépendances ; lors du renommage, réécrire `ficheKey` structurés, y compris les snapshots. Les `key` de définition de collecte restent stables sauf collision dans le chatbot lui-même.

`scope` : `{mode:"global"|"restricted", links?:["self"]}` ; `defaultScope` : `{mode:"global"|"restricted"|"none",links?:["self"]}`. `self` = futur lien. Ces wrappers complètent la représentation portable `defaultScopeMode` de l'ADR 0162 (ne pas dupliquer les deux champs dans `definition`). Les scopes des autres liens sont non portables ; les rapporter et ne pas les recréer. Par défaut création confinée à `self` et `defaultScope:none` ou `restricted` approuvé ; un mode global n'est accepté qu'après aperçu et validation explicite. Pour un modèle réutilisé, jamais modifier scope, version, défaut ou statut verrouillé. Comparer schéma, instructions, statuts, stratégies et versions, pas juste le nom. Si incompatible, créer une nouvelle clé ou bloquer.

### Versions figées et snapshots

`modelVersions: [{ref,modelRef,sourceVersion?,definition}]` où `definition` contient les champs `FicheCollecteInput` à la version exportée (sans ID). Une version locale de modèle n'est pas un identifiant portable ; `sourceVersion` est indicatif. Générer ou réutiliser une version cible équivalente et conserver la correspondance `modelVersionRef → (id,version)`. Le modèle courant et la version figée peuvent diverger. Ne jamais remonter silencieusement une ancienne version de modèle en version courante. Si le provisioning actuel ne sait pas reconstruire les versions nécessaires, ajouter seulement la coordination d'écriture requise ou bloquer avec diagnostic. Pas de réécriture des snapshots d'autres chatbots.

`config.fiches[]` : `{key,label,description,intent,fields,statuses,renderTemplate,instructions,subFiches?,sourceModelRef?,sourceModelVersionRef?}`. C'est `FicheDefinition` sans `sourceFicheId`, `sourceVersion`, remplacés par les références locales. `subFiches` récursif, préserver les snapshots même si le catalogue actuel a changé. Une fiche prédéfinie peut aussi avoir un `definitionSnapshot` de type `TemplateDefinition` avec `systemPrompt`, `simple`, `statuses`, `subFiches` et références de provenance portables. N'utiliser les définitions courantes que si elles sont réellement équivalentes. Ces distinctions sont essentielles pour le round-trip et les triggers.

### Confidentialité

`privacyPolicies: [{ref,titre,texte,lien,actif}]` : reprendre `ConfidentialiteInput`. Liens internes à l'installation à résoudre ; jamais exporter les acceptations des visiteurs. Pas de réemploi basé uniquement sur le titre.

### Références de fiches non livrées

`recordReferences: [{ref,modelRef}]` décrit les fiches explicitement sélectionnées mais non livrées, uniquement au moyen de références locales opaques (sans titre, label, valeur, identifiant d’origine ni métadonnée métier). Résolution manuelle vers une fiche cible autorisée ; pas d'identifiant d'origine, pas de rapprochement automatique par texte. Toute référence dans `recordRefs` résout vers `records` ou `recordReferences`, jamais les deux. Un export `all` sans données demeure une déclaration de sélection dynamique, pas une promesse de mêmes résultats.

### Assets (packages, paramètres, fichiers de fiches)

`assets: [{ref,kind:"template_package"|"template_param"|"fiche_resource",fileName,mime,sizeBytes,sha256,customExtension?,archivePath?}]`. SHA-256 hex des octets, taille vérifiée et chemin relatif canonique sous `templates/` ou `assets/`. Pas d'URL signée, UUID, clé S3, URL interne ou accès réseau automatique. JSON seul : si `archivePath` absent ou bytes non joints, asset à fournir explicitement pendant résolution. ZIP : fichier présent et hash vérifié, pas d'entrées non déclarées ou chemins ambigus. Pour les champs `image` et `file`, remplacer les valeurs de stockage par `{ "$asset": "ref" }` ou tableau de tels objets pour un champ multi-fichier. Pour les paramètres typés image/URL représentant un asset interne, même marqueur ; remplacer après upload par la valeur native attendue (`/api/template-param-assets/...` pour les assets de paramètre, clé de ressource de fiche autorisée pour les fiches). Les liens externes ordinaires peuvent rester des valeurs URL selon le validateur du champ ; ne pas les télécharger. Ne traiter ces marqueurs que dans les positions déclarées par le schéma, pas dans un texte, un prompt ou une constante arbitraire. Les tailles, quotas, types, MIME réels et droits sont validés après résolution. Référence partagée = même contenu logique, isolation de stockage respectée ; pas de déduplication entre tenants par hash seul.

## 4. Fiches prédéfinies

`records: [{ref,modelRef,modelVersionRef?,definitionSnapshot?,data,scope,qualificationStatusKey?,archivee?}]`.

- `data` est un objet selon les champs de la définition applicable. Sous-fiche = objet ; tableau de fiches = tableau d'objets ; pas de `$record` inventé dans ces valeurs. Fichiers par marqueurs §3. Validation récursive et strictement typée par les validateurs existants.
- `scope: {mode:"inherit"|"global"|"restricted"|"none",links?:["self"]}`. Exporter le scope effectif et les restrictions portables. À l’import, `global` est confiné par défaut à `restricted:self`, `restricted` ne conserve que la relation exportable à `self` (sinon `none`), `none` reste `none`, `inherit` est évalué puis confiné. Aucune nouvelle visibilité d’une fiche auparavant inaccessible. Toute exception globale exige une décision explicite autorisée et validée par les règles métier. Aucune association à d’autres liens ni modification de scope sur réemploi. Refuser toute sélection incompatible.
- `qualificationStatusKey` doit exister dans la définition et satisfaire les règles existantes ; pas de dates/auteurs du statut. `archivee` conservé si l'utilisateur a explicitement inclus les fiches archivées ; ne jamais les réactiver pour les besoins d'une sélection. Par défaut exporter les fiches actives nécessaires, non les prospects, pièces de conversation, brouillons, fiches de clients ou historiques de collecte. Autorisation et sélection explicite des données personnelles nécessaires.
- Chaque `ref` est distinct, même si deux fiches ont des données identiques. Pas de déduplication automatique par titre. La résolution de `recordRefs` doit être exacte. `ProvisioningFicheInput` actuel ne représente pas toutes ces métadonnées ni ne retourne un mapping individuel : étendre le provisioning avec un plan typé et résultat par ref, pas inventer une deuxième insertion métier.

## 5. Bindings de données

`bindings: [{surface:"page"|"widget",templateRef,contractKey,mode:"disabled"|"unbound"|"fiche_model",modelRef?,modelVersionRef?,mapping?,conditions?,maxRows?}]`.

Unicité `(surface,templateRef,contractKey)`. Chaque contrat existe dans le manifeste exact et correspond au canal. Le chargement `eager`/`lazy` appartient au manifeste du template, pas au binding portable. Capturer l'override effectif ou le défaut organisation résolu ; à l'import créer seulement un override local au nouveau lien. `unbound` est un état d'export : l'absence de ligne locale laisserait hériter un défaut cible, donc si un défaut existe, demander confirmation ou publier un override `disabled` pour garantir l'absence d'accès (signaler la différence d'état). `disabled` explicite est conservé.

Pour `fiche_model` : modèle et version résolus, `maxRows` (limite actuelle 1000), `conditions: [{field,operator,value?}]` (`eq`, `neq`, `contains`, `startsWith`, `gt`, `gte`, `lt`, `lte`, `empty`, `notEmpty` ; autres contraintes existantes), et mapping natif portable :

```json
{
  "collection": "items",
  "constants": {},
  "item": {
    "id": {"kind":"meta","key":"id"},
    "label": {"kind":"field","field":"nom"},
    "image": {"kind":"field","field":"photo"},
    "adresse": {"kind":"object","field":"adresse","modelRef":"adresse","modelVersionRef":"adresse-v1","item":{"ville":{"kind":"field","field":"ville"}}}
  }
}
```

Exemple de forme seulement : les clés `collection`, `item` et leurs types doivent correspondre exactement au schéma du contrat réel. Nœuds autorisés : `field`, `meta` (`id`/`index`), `constant` avec `value`, `object`, `array` avec `field`, `modelRef`, `modelVersionRef`, `item`. Remplacer récursivement les refs par `modelId`, `modelVersion` avant `compileFicheMapping` ; appliquer `compileTemplateFicheConditions`. Les constantes susceptibles de contenir des URL internes/secret sont signalées. Pas de SQL, code d'exécution ou changement de contrat. Les versions de modèles référencées doivent être équivalentes et compatibles avec le runtime actuel. Pas d'activation de binding automatique en dehors du nouveau lien.

## 6. Webhooks et événements : contrat exhaustif du périmètre actuel

Un webhook est une dépendance du chatbot, pas un attribut de `FicheCollecteInput`. Le scope est `self` (lien importé) + `ficheKey` d'une définition de collecte du snapshot (ou null, portée chatbot). Préserver cette clé indépendamment du renommage d'un modèle réutilisable. Les événements sont générés par le moteur existant, pas importés comme données.

| Champ `webhooks[]` | Type / règle |
|---|---|
| `ref`, `ficheKey` | Référence locale ; clé de collecte ou null ; aucun `chatLinkId` dans le document |
| `name`, `description`, `enabledRequested` | Métadonnées ; activation souhaitée seulement, `enabled:false` au commit |
| `httpMethod`, `url` | `GET`, `HEAD`, `POST`, `PUT`, `PATCH`, `DELETE` ; URL validée, pas d'identifiants ni secret littéral ; l'URL peut être un slot à compléter si sensible |
| `headers`, `queryParams` | `{name,value,secret:false}` ou `{name,secret:true,secretRef}`. Les en-têtes sensibles doivent être des slots même si leur drapeau originel était faux. |
| `bodyMode`, `bodyTemplate` | `json`, `form_urlencoded`, `multipart`, `raw`. Conserver le DSL du corps existant ; aucun nouveau langage. En multipart, template de corps vide. Si contenu sensible, exiger revue ou slot séparé ; pas de substitution implicite dans le texte. |
| `fieldMappings` | `{source:"field"|"meta"|"prospect"|"attachment",field,target,required,fileMode:"signed_url"|"base64"|"multipart"}`. Utiliser les champs autorisés du parseur actuel, vérifier les modes fichiers et les chemins cibles. |
| `triggers` | Tableau d'objets §6.1 ; `[]` = manuel |
| `auth` | Union discriminée §6.2 |
| `timeoutMs`, `maxAttempts`, `retryBackoffMs` | Paramètres d'exécution natifs ; défauts actuels 10000, 3, 30000 ; respecter bornes de `WEBHOOK_LIMITS` |
| `followRedirects`, `tlsVerify`, `allowInsecureHttp`, `allowPrivateNetwork` | Préférences exportées, jamais autorisations effectives ; valeurs sûres par défaut false/true/false/false, toute exception réapprouvée par la politique locale. |

### 6.1 Déclencheurs exacts du code

| `eventType` | `fieldKey` | `fieldKeys` |
|---|---|---|
| `fiche.draft.all_fields_filled` | null | null |
| `fiche.draft.field_filled` | nom d'un champ | null |
| `fiche.draft.fields_filled` | null | au moins deux champs distincts (ET) |
| `fiche.draft.required_fields_filled` | null | null |
| `fiche.validated` | null | null |

Pas de déclencheur « fin de conversation » ou « changement de statut » inventé : non présent dans `FICHE_WEBHOOK_EVENT_TYPES` de ce ZIP. `qualificationStatusKey` n'est pas un déclencheur. Ne pas rejouer d'événements au moment de créer les fiches de démo. Les mappings `required` doivent être garantis pour chaque trigger (fonction `missingRequiredMappings`) ; `field_filled` ne garantit que son champ, `fields_filled` son groupe, les champs conditionnels ne sont pas garantis par défaut. Contrôler aussi le payload réel via le moteur existant. Un webhook sans trigger reste manuel. Les noms d'événements et cibles sont validés contre la définition de collecte, pas contre le catalogue courant.

### 6.2 Authentification et secrets

`dependencies.secrets: [{ref,label}]` déclare uniquement des besoins. Les valeurs sont fournies via une requête séparée protégée au moment de l'application/activation ; jamais enregistrées dans le bundle, l'aperçu ou les logs.

| `auth.type` | Autres propriétés portables |
|---|---|
| `none` | aucune |
| `bearer` | `tokenRef` |
| `basic` | `username` (ou `usernameRef` si sensible), `passwordRef` |
| `api_key_header` | `headerName`, `keyRef` |
| `api_key_query` | `paramName`, `keyRef` |
| `hmac` | `secretRef` |
| `oauth2_client_credentials` | `tokenUrl`, `clientId` (ou `clientIdRef`), `clientSecretRef`, `scope` |

Chaque `*Ref` sensible résout vers un slot, puis l'adaptateur produit les propriétés natives `token`, `password`, `key`, `secret`, `clientSecret`, etc. `url` et `tokenUrl` sensibles peuvent être fournis comme `urlRef`/`tokenUrlRef` (exclusifs du littéral). Même stratégie pour `bodyTemplateRef`. Ne jamais importer des placeholders vides en contournant `parseAuth` ; ce parseur exige des secrets réels même si l'endpoint est désactivé. Les URL de token OAuth2 sont aussi soumises aux contrôles réseau. Le contenu d'un export peut inclure des URLs privées ou des secrets non marqués dans un texte : revue et redaction bloquante si suspect, impossibilité de garantir une détection automatique exhaustive.

`meta` autorise les clés présentes dans `webhook.ts` (`id`, `createdAt`, `conversationId`, `prospectId`, `archivee`), `prospect` uniquement les clés de `WEBHOOK_PROSPECT_FIELDS` (`id`, `nom`, `prenom`, `nature`, `email`, `activite`, `fonction`, `detail`, `origine`, `lienId`, `lienLabel`, `createdAt`, `updatedAt`). Les autorisations de sortie et de données personnelles sont distinctes de la restitution conversationnelle. Ne jamais exporter les valeurs réelles des prospects ni les payloads/historiques.

## 7. Règles de référence et versionnement

| Référence | Résolution |
|---|---|
| `templateRef` | package exact par publisher + manifest.id + version (+ digest) |
| `modelRef` | modèle cible équivalent, éventuellement nouvelle clé |
| `modelVersionRef` | paire modèle/version cible équivalente ; version source indicative |
| `ficheKey` | clé de sous-modèle ou clé de collecte selon le chemin typé ; ne pas les confondre |
| `recordRefs` | IDs précis de fiches créées/résolues dans l'organisation |
| `privacyRef` | politique locale créée ou réutilisée après comparaison |
| `assetRef` / `$asset` | upload contrôlé et nouvelle référence native |
| `*Ref` sensible | secret slot fourni séparément |
| `self` | ID du lien nouvellement créé |

La collision d'un modèle n'est pas une permission de le modifier. Le plan de résolution est distinct du document et inclut les décisions utilisateur ; ne pas exporter d'IDs cibles dans le document. Recalculer les hashes canoniques après toute modification de plan. Le JSON Schema contrôle les types et propriétés ; les règles de graphe, les versions, le RBAC, la compilation des bindings, les contraintes métier et les quotas requièrent une validation sémantique réelle. Le parseur B01 doit refuser le document en cas d'inconnue non supportée, pas seulement vérifier le JSON Schema.

## 8. Couverture / exclusions explicites

| Source constatée | Portable | Hors contrat |
|---|---|---|
| `ChatLink`, `CreateChatLinkInput` | Libellé, type, expiration, état utilisateur, canaux, quotas de configuration, affectation IA souhaitée | IDs, hash/chiffré/jeton, compteurs, prospect, créateur, activité, dates locales |
| `ChatbotConfigInput`, `FicheDefinition` | Comportement, mission, collecte, simple, prompt, fallback, budget, snapshots, sources unifiées | versions historiques de config non utilisées, sélection/outils legacy |
| `FicheCollecte`, `FicheCollecteVersion` | Définition, statuts, récupération, permissions portables, versions nécessaires | marque système/verrouillage auto-attribué, IDs, dates techniques, autres liens |
| `Fiche` | Contenu et définition des fiches choisies, statut, archive, scope portable | provenance historique, conversations, prospects, catégories legacy, auteurs, IDs |
| `TemplateManifest`, `TemplateParamValues`, `TemplateFicheBinding` | Référence package, paramétrage, thèmes, binding effectif par surface, assets | sessions d'édition, audits, défauts globaux modifiés, révisions locales |
| `ConfidentialiteInput` | Titre, texte, lien, état | consentements historiques |
| `AiProvider` | préférence et modèle souhaité | clé API, URL privée du fournisseur, configurations globales et credentials, traces |
| `WebhookEndpoint`, `WebhookTrigger` | Configuration complète (secrets sous forme de slots), scope et déclencheurs | état de livraison, événements enregistrés, snapshots d'exécution, erreurs, credentials |
| Infrastructure/organisation | Aucun | utilisateurs, rôles, clés API, quotas d'organisation, SMTP, S3, cache, sessions, migrations, secrets, flags d'infrastructure |

L'exhaustivité signifie toutes les **configurations fonctionnelles du chatbot** et leur fermeture de dépendances, avec exclusions explicites et choix de sécurité. Ce n'est pas une promesse de transporter toute l'organisation. L'inventaire doit devenir un test de couverture lors de B01 : comparer les champs des types/écritures réelles à cette liste, identifier toute nouvelle fonctionnalité, décider portable/non portable avant mise en production.

## 9. Rapport et limites proposés

`exportReport:{complete:boolean,warnings:[{code,path,message}],omissions:[{code,path,message}],options:{includeRecords,includeAssets,includeRecordAssets,includeTemplatePackages,includeAiPreference,includeWebhooks}}`. `includeRecords` et `includeRecordAssets` valent false par défaut ; `includeRecordAssets` requiert `includeRecords`. `includeAssets` désigne les assets de présentation (paramètres), indépendants des fiches ; les packages sont contrôlés séparément. Ces options décrivent le périmètre demandé et ne constituent jamais des permissions. `complete` porte sur ce périmètre déclaré ; les omissions et références non résolues restent visibles. L’importateur utilise ses propres choix explicites et autorisations, jamais les options de l’exportateur. Informer explicitement des données non incluses et des références manquantes. L'importateur recalcule ses propres diagnostics. Un import partiel exige des décisions précises, pas un bouton « ignorer toutes les erreurs ». Rapport final contient nouveaux IDs dans l'interface protégée uniquement, statut de chaque dépendance, actions restant à réaliser, activation désactivée des webhooks, aucun secret.

Bornes de départ à arbitrer avant B01 : JSON non compressé 5 Mio, 20 modèles courants, 8 définitions de collecte, 500 fiches de démo, 100 assets, 20 webhooks, 32 niveaux JSON et budgets cumulés (archive 100 Mio compressés, 250 Mio décompressés). Ce sont des **propositions nouvelles**, pas les limites actuelles du produit. Toute limite métier plus restrictive prime, notamment ADR 0162 (1 Mio pour son propre bundle), taille fichiers, paramètres template, graphe de modèles et quotas d'organisation. Ne pas élargir les limites existantes pour faire passer un import. Les volumes importants feront l'objet d'une fonctionnalité d'import métier dédiée, pas d'un bundle de démonstration.

## 10. Sécurité du contrat et options d'application

L'ADR 0175 révision 2 fixe la matrice RBAC et les règles d'isolation. Les options d'import et les choix de résolution appartiennent au plan serveur authentifié, pas aux données déclaratives du bundle. Ne pas ajouter de champ de rôle, permission, tenant ou identifiant d'utilisateur au format. Une configuration ne peut jamais s'auto-autoriser. Toute propriété de sécurité inconnue est refusée par le parseur.

| Option (hors bundle, dans requête/plan) | Défaut | Conditions |
|---|---|---|
| Import/export configuration | Oui | `links:import` ou `links:export` et droits de chaque dépendance |
| Inclure les fiches (`includeRecords`) | Non | Opt-in ; import : `links:import_data` + droits de création ; export : `links:export_data` + droits de lecture |
| Inclure les fichiers de fiches (`includeRecordAssets`) | Non | Inclure les fiches et droits de stockage/lecture par objet ; contrôle de propriété et quotas |
| Inclure les assets de présentation (`includeAssets`) | Non | Autorisation sur les assets et traitement des références requises |
| Inclure les packages (`includeTemplatePackages`) | Non | Permissions et droits de distribution/installation applicables |

Le mode configuration seule exclut les valeurs de fiches, sous-fiches, titres et fichiers de fiches ; il ne garantit pas l'anonymisation des prompts, paramètres éditoriaux, schémas et constantes de configuration. Les références non résolues sont signalées et bloquent une importation complète jusqu'à résolution ou réduction explicitement approuvée. Une fiche exclue ne peut pas être importée indirectement via un asset, un binding, un autre objet ou une référence. Les données client d'exploitation restent hors périmètre. Les messages d'erreur et rapports ne divulguent pas de données non autorisées ; un exportReport n'est jamais une preuve de droit.

Le modèle de droits est cumulatif : autorisation bundle + opérations natives + périmètre effectif de l'organisation active. Admin et marketeur disposent par défaut de l'import/export de configuration et de l'import de fiches ; seuls les admins disposent de l'export de données du bundle. Les autres rôles ne disposent d'aucune des quatre actions. Les templates, bindings, webhooks, secrets et affectations IA conservent leurs propres contrôles. Aucun tenant source ou cible fourni dans le JSON ne peut être utilisé comme autorité. Le super-admin sélectionne une organisation active ; toute résolution hors tenant est refusée sauf catalogues partagés accessibles par les contrôles natifs. Le serveur revalide droits et révisions au commit et au téléchargement. Voir la matrice détaillée dans l'ADR ; aucune modification du RBAC existant hors ajout des quatre actions nécessaires au bundle.

## 11. Skill et tests à écrire

Publier un skill séparé, spécifiant le JSON Schema réel, les versions et manifestes des templates accessibles, les cinq triggers et les modes d'auth, la différence entre collecte et source, les exemples de données fictives, les références et les secrets. Pas de code ou de champs obsolètes. Le skill ne doit annoncer un exemple comme importable qu'après un test de round-trip automatisé. Inclure une fixture minimale `inform` sans données, une hybride avec webhooks, une galerie avec mapping imbriqué, et une archive avec assets. L'exemple compagnon couvre le parcours hybride avec réservation et données fictives, sans fichiers physiques ni contrat galerie ; il ne prétend pas tester tous les cas. Les tests B01–B06 doivent couvrir les autres variantes séparément.
