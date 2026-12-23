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

L'exploitant doit lier chaque contrat au modèle de fiches approprié et configurer mappings, filtres et limites dans le CMS. Ce binding ne se fait pas depuis le template. Ne pas présumer que les fiches seront automatiquement visibles ni que le modèle doit s'appeler `photos` ou `liens`. Fournir à l'exploitant la liste des bindings et des champs requis pour conserver les galeries existantes.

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
- Pour un format personnalisé, suivre exclusivement la règle des fichiers opaques signés du skill : `fetch(url, { credentials: "omit" })` si nécessaire, validation des octets, origine autorisée pour une iframe. Aucune requête métier.
- Les URL signées peuvent expirer ou être révoquées : afficher un état indisponible, utiliser les références nouvelles fournies à la reprise ; ne jamais contourner cette sécurité.

## 5. Validation et livraison

Modifier le manifeste source et les fixtures du harness ; ne pas éditer les artefacts générés ou une version déjà publiée. Choisir une version de SDK effectivement disponible et compatible ; ne pas supposer que la version du dépôt est publiée sur npm. Vérifier la version la plus récente installée et incrémenter la version du template sans écraser une version existante. Régénérer les signatures SRI de toutes les entrées (page et widget) via l'outillage du projet.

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
  ils viennent du serveur ;
- rendre chargement, succès, vide, tronqué, erreur, refus et contrat
  incompatible ;
- respecter version de contrat, colonnes exposées et autorisations ; prévoir une
  session `registered` pour une vue individuelle.

Pour une source conversationnelle, vérifier que `message.sources` reste rendu
par le renderer générique existant sans recalcul métier ; ne pas ajouter de
tableau de bord si le template n’en a pas.

Validation et livraison :

- utiliser une version de SDK réellement disponible ou un tarball local validé
  (`npm pack`), ne pas supposer une version npm non publiée ;
- préparer une **nouvelle version** du template sans écraser une version
  publiée ; régénérer signatures SRI et archives via l’outillage officiel ;
- mettre à jour fixtures/tests, exécuter tests, build, validate, pack et vérifier
  les états vide/erreur/refus/incompatible avant livraison ;
- ne pas migrer automatiquement tous les templates publiés.
