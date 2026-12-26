# Prompt — adapter un template existant au contrat ONIR-CMS unifié

Tu es chargé de migrer un template visuel ONIR-CMS existant, sans réécrire son design ni modifier le CMS. Lis d'abord le skill `onirtech-template-sdk` (`/documentation/skill`), puis la référence `/documentation/conversation-sources`. Utilise le contrat réellement disponible dans la version cible, et non des exemples historiques ou des API supposées.

## 1. Inventaire et protection contre les régressions

- Inspecte le dépôt fourni, le manifeste source, la version du SDK réellement installée, les entrées page/widget, les fixtures, les tests, les paramètres et les zones d'édition. Compare avec la version actuellement installée si elle est accessible. Si elle ne l'est pas, signale cette limite et ne propose aucun déclassement.
- Préserve l'identifiant du template, le design, le responsive, les paramètres existants et leurs valeurs, les comportements d'identification, de collecte, d'envoi, de reprise, les pièces jointes et les zones/bindings d'édition. N'enlève pas une fonctionnalité utilisateur sous prétexte de supprimer une dépendance interne.
- Distingue les ressources d'affichage indépendantes de la conversation, les sources d'un message, et les fichiers eux-mêmes. Inventorie les usages suivants avant de modifier le code :

| Ancienne dépendance | Adaptation cible |
| --- | --- |
| `ctx.resources.media.photos`, `ctx.resources.media.liens`, `actions.request("media")` | Contrats `data.contracts` liés aux modèles de fiches dans le CMS, pour une galerie, un catalogue ou un album indépendant du chat. La galerie ancienne est vide. |
| `message.medias`, `message.knowledge`, `connaissances`, capacités `media` / `knowledge` | `message.sources` et capacité `messages` pour les réponses. Supprimer ces dépendances du rendu courant. |
| `blocks` de type `tool_search_result`, anciens outils de recherche et pagination des résultats | Rendre les sources typées retenues par le moteur. Ne pas réimplémenter la recherche, les outils ou leur pagination dans le template. |
| `sourceEnrichment`, `mediaPending`, `deferSources`, `retrievalTiming`, `restitutionTiming` | Retirer les indicateurs, polling et traitements spécifiques au différé métier. Les fiches sélectionnées arrivent avec la réponse ; les fichiers se chargent indépendamment. |
| `/api/chat/sources`, `/api/chat/media`, `/api/medias/:id/file`, anciens endpoints CRUD médias/connaissances | Ne plus appeler ces routes et ne pas les restaurer. Consommer les références fournies par le Host. |
| `publicFields` | Réglage historique côté CMS ; préférer une politique explicite `fieldUsage` lorsque la configuration doit évoluer. Ne jamais modifier les autorisations depuis le template. |

Ne pas supprimer indistinctement tous les `blocks`, ni toutes les fonctionnalités de pagination visuelle. Un rendu de texte riche, des pièces jointes, la pagination de l'interface et `actions.openMedia(url)` sont distincts des anciens outils de récupération.

## 2. Données hors conversation

Déclarer `data` dans `capabilities` et un contrat de données par besoin d'affichage dans `data.contracts` du manifeste. Définir un schéma, une clé, un libellé, une description, une version, `inputs` et `loading` (`eager` ou `lazy`). Voir le contrat `library` d'Immersive pour un exemple de manifeste dans le dépôt, sans recopier son ancien repli média.

Pour un contrat fiche_model (provider absent ou explicite), l'exploitant doit lier chaque contrat au modèle de fiches approprié et configurer mappings, filtres et limites dans le CMS. Ce binding ne se fait pas depuis le template. Ne pas présumer que les fiches seront automatiquement visibles ni que le modèle doit s'appeler `photos` ou `liens`. Fournir à l'exploitant la liste des bindings et des champs requis pour conserver les galeries existantes.

- `eager` : lire `ctx.resources.data?.[key]` selon le schéma déclaré.
- `lazy` : appeler `ctx.data.load(key, { inputs: ... })` avec les entrées déclarées (ou sans options s'il n'y en a pas). Traiter `status: "ok"` avec `data` et `meta`, ou `status: "error"` avec `code` et `message`. Prévoir états vide, chargement, indisponibilité et changement de contexte. En Vue, accéder au contexte live via `ctx.value` dans le script.

Ces contrats restent actifs après la purge. Ils ne servent jamais à compléter artificiellement les sources d'une réponse du chat.

## 3. Sources conversationnelles

Rendre `message.content` et `message.sources ?? []` avec la capacité `messages`. Chaque source contient `id`, `modelKey`, `label`, `fields`. Chaque champ contient `key`, `label`, `type`, `value`, et éventuellement `unit`, `mime`.

- Rendu fondé sur `type` et `value`, jamais sur un nom de modèle particulier. Préserver le regroupement, les labels, les unités, les nombres (dont zéro), les booléens (dont false), les dates et les listes.
- Rendre récursivement `fiche` et `tableau_de_fiches` (objets enfants `{ modelKey, label, fields }`). Respecter les limites du Host et ne pas inventer d'identifiants ni compléter les champs absents.
- Une liste vide est normale, même lorsque des fiches ont alimenté la réponse. `fieldUsage` et la sélection finale limitent les valeurs publiées. Ne jamais élargir la sélection ou déduire des sources à partir du texte.
- Réconcilier les snapshots par `message.id` ; ne pas accumuler de doublons. Préserver les lecteurs multimédias et les composants DOM inchangés. Partager le renderer entre page et widget lorsque les deux existent.
- Pour les anciennes conversations : si un message ne contient réellement pas de contrat générique, un repli de lecture local strictement nécessaire peut être conservé dans un adaptateur isolé. Ne jamais ajouter les anciennes projections à une liste `sources` explicitement vide ou enrichir une liste générique déjà fournie. Préserver le texte et les blocs visuels utiles qui ne doublonnent pas les sources. Ne déclencher aucun appel historique ; ne pas régénérer les anciennes URLs invalides. Documenter et tester tout repli conservé.

## 4. Fichiers et sécurité

Utiliser les URLs fournies par l'hôte, sans reconstruire les chemins de stockage ni modifier leurs signatures. Les ressources internes conversationnelles utilisent `/api/chat/source-resource` ; ne pas appeler directement des routes privées ni construire un token. Valider les URLs HTTP(S), les références relatives explicitement autorisées par le Host et les routes API de ressources permises. Rejeter les schémas dangereux, les URLs avec credentials, et les autres routes API internes. Utiliser `rel="noopener noreferrer"` pour les liens externes. Ne pas injecter de HTML non fiable.

- Image : chargement natif `loading="lazy"` ; prévoir le repli en cas d'erreur.
- Fichier audio/vidéo : lecteur natif si MIME compatible, `preload="none"` ; aucun autoplay imposé.
- Document ou format inconnu : lien sûr au clic. Un MIME absent ou opaque ne permet pas d'inférer un format natif.
- Pour un format personnalisé, suivre exclusivement la règle des fichiers opaques signés du skill : `fetch(url, { credentials: "omit" })` uniquement pour une ressource accessible sans session, validation des octets, origine autorisée pour une iframe. Pour une ressource `owner`, utiliser l’ouverture médiée par l’hôte (section 7), pas un fetch anonyme. Aucune requête métier.
- Les URL signées peuvent expirer ou être révoquées : afficher un état indisponible, utiliser les références nouvelles fournies à la reprise ; ne jamais contourner cette sécurité.

## 5. Validation et livraison

Modifier le manifeste source et les fixtures du harness ; ne pas éditer les artefacts générés ou une version déjà publiée. SDK 0.5.0 et générateur 0.2.0 publiés : choisir une version réellement disponible et compatible avec le Host cible, vérifier `npm ls @onirtech/template-sdk` ; le skill installé évolue indépendamment. Vérifier la version la plus récente installée et incrémenter la version du template sans écraser une version existante. Régénérer les signatures SRI de toutes les entrées (page et widget) via l'outillage du projet.

Exécuter les commandes réelles du projet : installation si nécessaire, tests, build pour les stacks compilées, validate et pack. Pour un template vanilla sans compilation, utiliser son pipeline de validation et packaging. Tester dans un navigateur réel avec les fixtures et, si l'accès est autorisé, dans le Host cible :

- montage, identification/OTP si applicable, chat, collecte, widget, responsive, reprise ;
- galerie/album via contrat eager ou lazy, cas non lié et état vide ;
- message sans sources et avec sources de modèles personnalisés, scalaires, listes, sous-fiches, images, audio, vidéo, fichiers et liens ;
- réconciliation sans doublon et sans interruption des lecteurs inchangés ;
- ancienne conversation lisible, URLs invalides/rejetées, absence d'injection et de requête vers les endpoints supprimés ;
- paramètres existants, zones d'inspection/édition et absence de régression visuelle.

Ne pas toucher au backend, au cache, aux moteurs de recherche ou aux migrations. Ne pas déployer ni importer sans autorisation. Si les accès, dépendances ou fixtures nécessaires manquent, le signaler et ne pas déclarer les contrôles comme réussis.

Livrer : inventaire avant/après des dépendances supprimées, fichiers modifiés, version et archive `.onirtech-template`, signatures générées, résultats exacts des tests (y compris non exécutés), mappings à configurer dans le CMS, éventuels replis de lecture maintenus et procédure de retour à la version précédente. Ne pas créer une implémentation parallèle si un renderer générique plus complet existe déjà.


## 6. Adaptation aux vues métier (`business_view`)

Avant de modifier le template :

- inventorier les usages existants (contrats `data.contracts`, bindings,
  paramètres, sources conversationnelles, appels `ctx.data.load`, états vides et
  erreurs) ;
- déterminer si le besoin relève d’une **consommation directe** d’une vue métier
  (`provider: "business_view"` dans `data.contracts`) ou de **sources
  conversationnelles** (`message.sources`) ; ne pas mélanger les deux ;
- réutiliser le SDK et les API officielles (`ctx.data.load`,
  `ctx.resources.data`, `message.sources`) ; ne pas créer de seconde API ni
  appeler de route métier.

Pour une vue métier directe :

- déclarer `capabilities: ["data"]` et un contrat `provider: "business_view"`
  avec clé, libellé, version, `inputs` et schéma compatible ;
- préserver le design, les fonctionnalités et les paramètres existants ;
- consommer `TemplateBusinessViewData` (`columns`, `rows`, `rowCount`,
  `truncated`, `emptyResult`, `resolvedParameters`, `executedAt`,
  `contractVersion`) sans recalculer filtres, agrégats ou règles métier ;
- distinguer absence d’entrée, `null` explicite, `0`, `false` et `""` ;
- ne jamais fournir `system`/`actor` (identité, organisation, lien, dates) :
  ils viennent du serveur. Respecter les `allowedSources` et distinguer valeurs
  `runtime`, bindings `template` et propositions `assistant`. Ne pas recopier
  `testVariables` ni résoudre `runtimeDefaults` dans l’UI ;
- rendre chargement, succès, vide, tronqué, erreur, refus et contrat
  incompatible ;
- respecter version de contrat, colonnes exposées et autorisations ; prévoir une
  session `registered` vérifiée pour une vue individuelle ; en cas de revalidation
  nécessaire ou incompatibilité, signaler le binding/attachement à vérifier dans
  le CMS, sans passer à un autre contrat ou une ancienne version en silence.
- réutiliser l’exemple manifeste et fixture vérifiés dans le Skill ; `rows`
  contient des cellules hétérogènes, ne pas inventer un schéma tuples/oneOf.

Pour une source conversationnelle, vérifier que `message.sources` reste rendu
par le renderer générique existant sans recalcul métier ; la source `business_view` contient `date`, `count`, `rows` (texte d’un extrait ou message vide/limité), pas le contrat direct `TemplateBusinessViewData`. Si assistant OFF, aucune source `business_view` artificielle ; ne pas compléter par `ctx.data.load` ni relancer le chat. Ne pas ajouter de tableau de bord si le template n’en a pas.

Validation et livraison :

- utiliser une version de SDK réellement disponible ou un tarball local validé
  (`npm pack`), ne pas supposer une version npm non publiée ;
- préparer une **nouvelle version** du template sans écraser une version
  publiée ; régénérer signatures SRI et archives via l’outillage officiel ;
- mettre à jour fixtures/tests, exécuter tests, build, validate, pack et vérifier
  les états vide/erreur/refus/incompatible avant livraison ;
- ne pas migrer automatiquement tous les templates publiés.

## 7. Propriété individuelle et ressources privées (ADR-0196)

- Inventorier les données `shared` / `owner` et les sources signées. Ne pas
  modifier la politique du modèle ni activer le flag expérimental. L'accès owner
  dépend du triplet organisation/lien/utilisateur vérifié en mode `registered` ;
  pas d'identité fournie par le template, pas de repli global pour contact/OTP/
  anonyme, session révoquée ou refus. Ne jamais fabriquer de propriétaire.
- Supprimer les caches et persistances privés (messages, profils, fiches,
  résultats, URLs, octets) et les réutilisations de snapshots entre comptes.
  Garder seulement l'état de rendu courant ; ignorer les réponses tardives
  d'un contexte déjà démonté ou refusé. Ne jamais transmettre de données
  privées en paramètres, logs ou télémétrie.
- URL signée owner : session valide et propriétaire exigés ; dans une iframe
  d'organisation, préférer au clic `actions.openMedia(url)` avec l'URL absolue
  fournie/résolue par le Host. Le parent ouvre, le serveur revalide. Pas de
  fetch sans credentials pour ce cas, ni proxy, ajout de cookie ou retouche de
  signature. Repli sûr si refus/expiration ; reprendre le snapshot frais du Host.
- Recette avec Host autorisé : Alice/Bob dans le même navigateur, autre onglet,
  accès refusé visiteur/anonyme, ancienne URL après logout/rotation, expiration
  naturelle. Harness simulé ≠ preuve d'accès réel. Ne pas changer les TTL ni
  fabriquer une restauration BFCache ou une session pour obtenir un PASS.

## 8. Compte inscrit (ADR-0197 M01–M05)

- Inventorier `identificationModes` et les capacités existantes. Ne pas imposer
  `registered` aux autres modes et ne pas supprimer un fallback Host. Déclarer
  `account`, `accountProfile` ou `accountSecurity` seulement si le template rend
  le contrôle correspondant ; ne pas supposer une autorisation du manifeste.
- Sous `state.account?.authenticated === true`, rendre la déconnexion si
  `account` déclaré : `actions.logoutAppUser()` ; l'hôte démonte le privé,
  confirme la révocation ou propose un retry. Ne pas simuler un succès, ni
  attendre une promesse dans une iframe qui sera détruite.
- Profil : disponibilité effective `profileAvailable` + action optionnelle ;
  `openAccountProfile?.()` recommandé. Si UI personnalisée : `loadAccountProfile?.()`,
  `updateAccountProfile?.({ revision, prenom, profileData })` avec révision
  opaque de la lecture et uniquement les changements éditables ; email en
  lecture seule, `PROFILE_CONFLICT` implique relecture. Aucun fichier privé
  en URL devinée, aucune identité technique ou secret dans le patch.
- Sécurité : disponibilité `securityAvailable` + `openAccountSecurity?.()` sans
  argument, formulaire de changement de mot de passe/2FA dans le Host. La 2FA
  obligatoire du projet prime, les sessions sont révoquées lors de l'activation
  obligatoire et des mutations de credentials ; SMTP indisponible avec 2FA
  exigée = connexion refusée, aucune session. Aucun contournement. Les actions
  historiques de connexion d'un web-component de confiance restent distinctes ;
  iframe d'organisation : connexion/inscription native de confiance.
- Sur `verify_email`/`two_factor`, `resendAuthOtp?.({ challengeId })` seulement
  si disponible ; utiliser le nouveau challenge du contexte, jamais le code
  précédent ou un secret stocké. Respecter les états/refus du Host.
- Preview et harness ne manipulent que du fictif ; aucun secret ou accès privé
  réel. En standalone reconstruire l'export si autorisé, le serveur revalide la
  session. Navigation arrière/BFCache et signal inter-onglets : l'hôte masque
  puis revalide ; ne pas restaurer une vue privée en cache. BFCache réellement
  prouvé seulement sur standalone registered dans la recette locale ; réserve
  public/natif conservée. Tester les anciens templates/fallbacks et noter les
  contrôles réels non exécutés. Ne pas modifier le produit ni publier/importer
  de version sans autorisation.
