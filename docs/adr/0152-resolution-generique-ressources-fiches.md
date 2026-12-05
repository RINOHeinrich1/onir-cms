# ADR 0152 — Résolution générique des ressources de fiches (lot 04)

- Statut : Proposé, implémentation à challenger.
- Prérequis : ADR 0083, 0148, 0149, 0150 et 0151.
- Base : archive `onir-cms-challenge-field-usage-complete (1).zip` (après lot 03).

## Contexte

Le lot 03 restitue les compositions `fiche` et `tableau_de_fiches`, mais refuse
les références internes imbriquées. Le jeton historique identifie uniquement un
champ racine. Le stockage de données du dashboard n'importe que des photos ; les
pièces jointes de conversation représentent une autre catégorie de données. Un
simple élargissement de `PHOTO_MIME_TYPES` n'apporterait ni un stockage cohérent
ni une autorisation de chemin et risquerait d'exposer des fichiers de collecte.

## Décisions

### Frontière et formats

Le domaine décrit les capacités techniques dans `domain/fiche-resource.ts`.
La projection associe les ressources aux valeurs des champs `file` et `image`
indépendamment du modèle. `image` n'accepte que les images internes ; `file`
accepte tous les formats de ressource supportés. `url` demeure un lien externe.
Le moteur de sélection finale (ADR 0150) ne change pas. Il sélectionne des fiches,
non des formats, et ne reçoit pas les clés de stockage ni les signatures HMAC.
Le MIME reste indicatif dans `SourceField.mime` ; dans une liste hétérogène il
est omis. Une référence déclarée n'est pas une preuve d'existence : la projection
ne lit pas chaque binaire ; le contexte indique que la disponibilité doit être
vérifiée et que le binaire n'a pas été inspecté. La résolution effective valide
le fichier au moment de l'accès. Le template décide du rendu.

Formats autorisés pour les nouveaux imports : PNG, JPEG, WebP, GIF, AVIF, PDF,
MP3 (`audio/mpeg`), WAV (`audio/wav`), Ogg (`audio/ogg`), MP4, WebM. Taille maximale
10 Mio par fichier. Les MIME non listés (dont HTML et SVG) sont refusés ; la
signature binaire minimale doit correspondre au format déclaré. Ce contrôle
n'est ni un parseur complet du format ni un antivirus. Le PDF est téléchargé
(`attachment`) ; images, audio et vidéo sont servis en ligne avec MIME contrôlé,
`nosniff`, `no-store`, `no-referrer` et CSP restrictive. Les requêtes Range simples
reçoivent 206 ou 416 ; la lecture reste bornée et mise en mémoire, pas un
streaming de fichiers volumineux. La compatibilité codecs/navigateurs reste à
valider. Aucun téléchargement des URL externes par le backend ; ONIR-CMS ne
contrôle ni leur contenu, ni leur disponibilité, ni leur révocation.

### Stockage et import

La route authentifiée `/api/fiches/resource` (POST `fichier`, droit project:write ;
GET `key`, droit project:read) utilise le port de stockage existant, explicitement
dans l'espace `fiche-resource`. Les adaptateurs disque et S3 utilisent les clés
`orgs/<orgId>/fiche-resources/<uuid>.<extension>`. Une lecture/suppression legacy
ne peut accéder à cet espace ; le mode fiche-resource ne peut lire l'espace
legacy. Les identifiants de pièces de conversation ne sont pas des ressources
importées. En particulier, les PDF historiques du stockage des pièces jointes
ne sont pas automatiquement rendus publics. Les anciennes images organisationnelles
`orgs/<orgId>/<uuid>.<ext image>` restent compatibles ; l'ancien format global
non attribuable à un tenant demeure interdit pour les sources signées. Ce format
historique ne permet pas de distinguer par la clé seule une image d'une pièce
jointe d'une image de fiche ; cette dette existait déjà et n'est pas migrée ici.

La migration additive `0118_fiche_resources.sql` crée un registre des nouveaux
imports (organisation, clé, MIME, taille, date). Le quota inclut ce registre ;
les octets ne sont pas déduits d'un champ `sizeBytes` fourni par le client.
L'import contrôle le quota avant l'écriture, puis le contrôle à nouveau dans
une transaction avec verrou organisation pour sérialiser les nouveaux imports.
En cas d'échec du registre, le fichier est supprimé au mieux. Les anciens
mécanismes de quota n'utilisent pas tous le même verrou : ce n'est pas une
transaction distribuée entre stockage et PostgreSQL. Une interruption entre
l'écriture et l'enregistrement peut laisser un objet orphelin non accessible
par la route de ressources. Le retrait d'une référence dans une fiche ne supprime
pas le fichier, potentiellement partagé ; le registre le comptabilise encore.
Le nettoyage des objets non référencés et la suppression physique sûre sont hors
périmètre, à planifier avant une exploitation importante des imports.

Le dialogue de données sait importer et consulter un fichier racine. Pour le
modèle système photos, l'interface conserve l'ancien import et la compatibilité
avec les galeries ; cette condition reste uniquement dans la frontière UI
historique. Le nouvel endpoint peut être utilisé avant l'insertion d'une valeur
imbriquée via l'API des fiches. Le présent lot ne refond pas le formulaire de
composition des sous-fiches ni les contraintes des pièces collectées auprès des
visiteurs. Les fichiers nouvellement importés ne sont pas injectés dans les
anciennes galeries. La migration des templates externes reste un ADR futur.

### Référence interne et contrôle d'accès

Le format racine historique `onir-resource:<linkId>:<digest>` et le jeton HMAC
v1 restent lisibles pour les images legacy. Les nouvelles ressources, ainsi que
les images legacy imbriquées, utilisent `onir-resource-v2:<linkId>:<digest>:<locator>`.
Le digest SHA-256 porte sur la clé, pas sur le contenu binaire ; il n'est pas un
contrôle d'intégrité cryptographique des octets. Le locator décrit le chemin
original, par exemple `variantes[2].notice` ; `fieldKey` reste le chemin de
politique sans indice (`variantes.notice`). Les indices correspondent aux données
originales même si une ligne vide est omise du DTO. Une liste de fichiers d'un
même champ est autorisée par appartenance du digest à ce champ, non par indice
individuel. Le bloc persisté v1/v2 du lot 03 et la forme publique du SDK restent
inchangés : ce sont les références internes et les signatures qui évoluent.

La signature v2 couvre organisation, chatbot, fiche racine, modèle racine,
chemin de politique, locator, digest et expiration (1 h). Elle utilise un domaine
de signature distinct du v1. Le DTO ne livre ni clé, ni référence persistée : il
transforme uniquement les références conformes en URL opaques. Une référence
v1 dans une sous-fiche reste refusée. À chaque GET, le backend revalide le lien,
l'organisation, la configuration sans cache, l'activation et la sélection des
sources, la portée de la fiche racine, et la politique de chaque ancêtre. Il
rejoue le locator sur les schémas actuels et les données de la fiche racine
(aucune recherche d'instance enfant), contrôle le digest et le tenant, puis
contrôle le registre, le MIME, la taille et la signature minimale du nouveau
fichier. Les images legacy conservent leur lecture historique sans registre.
Une ligne déplacée ou un fichier remplacé rend l'ancien locator/digest invalide
sauf si la même clé reste au même emplacement. Un schéma supprimé ou devenu
incompatible, une politique révoquée, un fichier manquant ou une erreur de
format ne produisent pas une ressource restituable. Les erreurs d'autorisation
renvoient 404 sans lecture du stockage. Le GET reste une capability transférable
jusqu'à expiration/révocation ; il n'ajoute pas de liaison à la session visiteur.
Les anciens textes et URL externes ne sont pas purgés rétroactivement.

## Non-régressions et changements intentionnels

| Situation | Résultat attendu |
|---|---|
| Ancien jeton / bloc racine photo v1 | Toujours lisible, même vérification de portée |
| Ancien jeton v1 sur un champ enfant | Refusé, jamais converti en jeton v2 |
| Fiche plate avec nouveau PDF / audio / vidéo | URL signée v2 si politique autorisée |
| Image ancienne imbriquée dans une fiche | URL signée v2 si tous les chemins autorisés (nouvelle capacité) |
| Ligne omise avant la ressource | Signature sur l'indice original, pas celui du rendu |
| Ancêtre contexte seul ou exclu | Aucun accès public au descendant |
| Clé étrangère, format inconnu ou nouveau fichier non enregistré | Refus |
| Fichier non-image dans un champ `image` | Refus ; utiliser un champ `file` |
| Ancien import photos système | Inchangé ; pas de nouvelle galerie indépendante |
| Nouveau fichier dans un champ `file` du dashboard | Lien ou image selon MIME, pas de vignette PDF |
| Valeur absente ou sélection finale vide | Pas de source inventée ; lot 02 préservé |
| URL externe | Inchangée, non révocable par ONIR-CMS |

## Validation

Tests unitaires de formats, locators, signatures v1/v2, projection et DTO,
Range, isolation des namespaces sur disque ; tests d'intégration de la route
signée avec vrais repositories, de l'import/lecture avec disque et PostgreSQL,
et du quota. Tests à compléter par `npm run check:full`, migration 0118 sur une
base de test puis recette préproduction sur S3 et navigateur. Ne pas interpréter
une absence de migration SQL comme une exigence des lots précédents : le registre
est le changement intentionnel de ce lot. Aucun changement direct de Starter,
Puzzle, SDK public (structure identique) ou des autres templates.

Hors périmètre : enrichissement différé, analyse binaire par l'IA, streaming
volumineux / transcodage, antivirus, nettoyage des ressources orphelines,
éditeur visuel récursif d'import, retrait des anciens formats, migration des
templates et publication SDK.

## Complément du 5 décembre 2026 — Affichage du dashboard `/donnees`

La nouvelle présentation générique `DataFicheSheet` réutilise le résolveur
`ficheDashboardResourceUrl` pour les champs image/file, y compris dans les
cellules de tableaux, leurs sous-fiches et les listes de ressources. Les clés historiques et les
références déjà encapsulées utilisent `/api/fiches/photo`, les ressources
enregistrées utilisent `/api/fiches/resource`, et les URL HTTP(S) ou chemins
locaux valides restent des liens. Un champ image ne présente pas un fichier
interne non-image. Les schémas actifs et références invalides ne sont pas
transformés en liens. Les ressources inconnues ne reçoivent pas de route
inventée. Le schéma de chaque objet vient de son `ficheKey`, sans recherche
arbitraire dans le modèle d'une autre branche.

La présence d'une image de couverture ne masque plus les autres champs file ;
le lien du champ image peut donc aussi apparaître dans les informations. Les
pièces jointes authentifiées continuent à utiliser leur route historique.
Les anciens identifiants globaux d'images restent cantonnés à la route
historique du dashboard, et ne sont pas autorisés par les signatures publiques.
Aucun changement du moteur, des autorisations backend, du stockage, des jetons,
du SDK ou des templates externes. Les tests de rendu couvrent notamment une
image de couverture accompagnée d'un PDF et une collection imbriquée.

## Complément 04-bis — Formats et contraintes déclaratives unifiés

Les deux catalogues historiques divergeaient : le schéma `file` utilisait les
MIME des pièces jointes ADR-0034, tandis que le stockage de données (lot 04)
autorisait d'autres formats. Le champ était en outre limité à un import dans
`DataRecordDialog` malgré `maxFiles`, sans vérification des contraintes du modèle
à la sauvegarde. Cette divergence empêchait de déclarer certains formats et
permettait d'enregistrer des ressources non conformes.

### Décision

- `domain/file-formats.ts` devient le registre commun MIME, extension, famille et
  libellé ; `file-format-inspection.ts` fournit une détection binaire commune.
  `file-field-constraints.ts` porte le contrat `accept`, `maxFiles`, `maxBytes`
  et sa validation, indépendamment des entités pièces jointes et médias.
  Les exports historiques ADR-0034 restent disponibles comme alias.
- Les 13 MIME sont disponibles pour les nouveaux imports de fiches et, **sur
  autorisation explicite du champ**, pour les pièces jointes de collecte : JPEG,
  PNG, WebP, GIF, AVIF, PDF, DOCX, TXT UTF-8, MP3, WAV, Ogg, MP4, WebM.
  La liste `accept` persistée et les valeurs par défaut de collecte ne sont pas
  élargies automatiquement. Le formulaire des modèles conserve son défaut
  historique et permet une sélection par famille ou format individuel.
- Les contraintes restent 1 à 5 fichiers, 10 Mio au plus par fichier. Le
  modèle historique photos conserve son import image seul, 6 Mio et une
  ressource. Les champs de données historiques sans bloc `file` conservent un
  fallback d'alimentation d'un fichier dans les formats pris en charge ; le
  fallback de collecte reste inchangé (JPEG, PNG, WebP, PDF, 1 fichier).
- Les espaces de stockage, les routes, les droits et les quotas de chaque
  canal restent distincts. Pour les formats natifs, les extensions et le MIME retourné dérivent de la
  détection, jamais uniquement du nom. La détection de conteneur est minimale
  (pas d'antivirus, décodage, analyse complète de codecs ou OCR). Les documents
  internes PDF, DOCX et TXT sont servis en téléchargement, avec `nosniff` et
  CSP sandbox. Les pièces de collecte audio/vidéo restent téléchargeables.
- Les routes d'import backoffice `/api/fiches/resource` et `/api/fiches/photo`
  acceptent un lien optionnel au schéma : `ficheCollecteId` (création) ou
  `ficheId` (édition) et `fieldPath` sans indice de ligne (ex. `variantes.notice`).
  Elles vérifient le MIME et la taille avant stockage. Un import non lié reste
  autorisé comme staging, dans le tenant authentifié. Il ne donne aucun droit
  de rattachement à un champ ; la sauvegarde vérifie les références, la quantité,
  la propriété et les métadonnées du registre, ou lit l'image legacy tenant-scoped.
- Le dialogue d'alimentation exploite les contraintes du modèle et gère les
  listes de fichiers, y compris dans les sous-fiches, avec ajout/suppression
  individuel. À la création les schémas enfants sont résolus depuis la
  bibliothèque de l'organisation et intégrés au snapshot ; à l'édition le
  snapshot de l'instance est la référence. Aucun changement de modèle rétroactif.
  Les nouveaux imports sont contrôlés par le chemin de schéma ; les listes de
  fichiers respectent leur nombre maximal à la sauvegarde. Les valeurs scalaires
  restent acceptées, et le formulaire conserve une chaîne pour maxFiles=1.
- La validation des listes de ressources directes est réservée au parcours
  manuel. Les pièces collectées gardent leur représentation et leur comptage
  existants, sans transformer les résultats de l'IA en références de fichiers.
- Les références historiques inchangées ne sont pas soumises à un nouveau
  contrôle de métadonnées ; les contraintes de forme/nombre restent vérifiées.
  Les nouvelles références internes non résolubles sont refusées. Les URL
  HTTP(S) externes restent des références non inspectées : leur MIME et leur
  taille ne peuvent être attestés sans récupération réseau ; préférer un champ
  `url` pour un simple lien. Une modification de format n'est pas une révocation
  rétroactive des sources historiques ; portée et `fieldUsage` restent les
  autorités de restitution.

### Non-régressions et validation

Aucune migration SQL : les MIME sont enregistrés en texte et les contraintes
sont déjà JSON. Pas de modification de la forme du contrat SDK, de l’orchestration
conversationnelle unifiée ou des templates externes. La signature accepte une
métadonnée optionnelle uniquement pour les formats opaques décrits ci-dessous. Le nouveau support DOCX/TXT
utilise le registre existant, les adaptateurs disque/S3 et les contrôles du lot 04.
L'élargissement explicite des formats de collecte et la vérification des imports
photos par signature sont intentionnels. Les anciens imports sans liaison restent
compatibles. Les anciennes références non attribuables à un tenant restent hors
du résolveur public ; la dette des anciens espaces de clés n'est pas migrée ici.
Les exports Markdown/PDF des livrables ne sont pas refondus par ce complément.
Le nettoyage des ressources orphelines, la réservation concurrente du nombre
de pièces de collecte, le streaming volumineux et la vérification exhaustive des
conteneurs restent hors périmètre.

Tests unitaires de catalogue, détection, contraintes, sauvegarde récursive,
isolation et disque ; test de collecte MP4 explicitement autorisée ; scénarios
HTTP avec PostgreSQL pour le lien au modèle et la sauvegarde. Exécuter Biome,
typecheck, Vitest, PostgreSQL et build, puis vérifier le formulaire en préprod,
les snapshots et les adaptateurs S3. L'éditeur de modèles est accessible dans
`/fiches-collecte/nouveau` et ses routes d'édition, l'alimentation dans `/donnees`.

### Formats personnalisés et liberté de rendu du template (04-bis consolidé)

Le registre des formats natifs est un catalogue de capacités techniques, pas
une frontière métier ni une limite du rendu. Un champ `file` peut déclarer
`customExtensions: ["glb", "stl", "csv"]` en plus de `accept` (ou avec
`accept: []` pour un champ réservé aux imports opaques). Les extensions sont
normalisées, bornées à 16 caractères alphanumériques et 30 entrées ; les extensions
natives sont exclues de ce mécanisme. Aucun MIME arbitraire ni wildcard.

L’administrateur de l’instance autorise explicitement les extensions importables
via `ONIR_CUSTOM_FILE_EXTENSIONS=glb,stl,csv`. La liste est vide par défaut.
L’import authentifié doit être lié à un champ `file` autorisé (`customFormat=true`,
modèle ou fiche + chemin). Les deux autorisations sont nécessaires, même si
le navigateur fournit un MIME ou un nom différent. Le nom n’est jamais utilisé
comme chemin. Le serveur attribue une clé isolée `UUID.opaque-<extension>`
et enregistre `application/octet-stream` et la taille réelle dans le registre
existant. L’extension est déclarative, non une attestation du format interne.
Aucune analyse binaire spécialisée, exécution, extraction, antivirus ou
prévisualisation automatique de ce fichier n’est effectuée par le CMS.
La taille, le nombre, les quotas, le tenant et l’autorisation du champ restent
contrôlés. L’assignation ultérieure d’un fichier existant vérifie le registre
et les extensions déclarées par le champ. Modifier la liste de l’instance
bloque les **nouveaux imports**, pas la lecture des ressources existantes.
La révocation de portée et `fieldUsage` reste applicable comme au lot 04.

La collecte visiteur conserve exclusivement les formats natifs déclarés dans
`accept`. Le champ personnalisé seul ne peut pas recevoir de pièce jointe de
collecte : ne pas le rendre obligatoire dans une mission de collecte. Un format
opaque n’est jamais accepté par la route historique photo. L’activation de
formats opaques en collecte publique et les politiques antivirus sont hors
périmètre de cet incrément.

Le contrat `message.sources` conserve `type: "file"` et `value` URL/liste d’URL.
Chaque URL interne opaque contient un paramètre `extension` signé, par exemple
`extension=glb`, y compris dans une collection hétérogène. Il ne s’agit pas d’un
MIME vérifié. La référence persistée v2 accepte ce suffixe optionnel et les
anciens jetons v1/v2 sont inchangés. Le backend revalide l’extension de la clé
au moment de l’accès. La sélection, la planification et les politiques de
restitution sont inchangées ; seul l’adaptateur de projection ajoute cette
métadonnée. Le contexte IA ne contient pas de clé brute ni de jeton, et indique
que le contenu binaire n’a pas été inspecté.

**Le transport HTTP n’impose pas le rendu.** Pour empêcher l’interprétation
active directe sur l’origine CMS, la réponse opaque est `application/octet-stream`,
`Content-Disposition: attachment` avec une extension normalisée, `nosniff` et
CSP sandbox. Un template peut cependant lire les octets par `fetch(url,
{ credentials: "omit" })`, puis les donner à un parseur ou moteur de rendu adapté
(par exemple un GLB à un moteur 3D). Le GET public signé ajoute CORS sans cookie
(`Access-Control-Allow-Origin: *`, sans `Allow-Credentials`) et expose les en-têtes
de transport ; les routes privées dashboard ne sont pas ouvertes à CORS.
Les jetons sont des capacités temporaires à traiter comme secrets. Pour une
iframe sandboxée, le manifeste doit autoriser l’origine publique du CMS dans
`network` (`connect-src`), conformément à la politique réseau existante ; aucune
restriction CSP de template n’est supprimée. Le template ne doit pas exécuter
le contenu d’un fichier non fiable, ni injecter du HTML brut. Un rendu spécialisé
reste sous sa responsabilité ; sinon il propose un téléchargement.

Les formats natifs conservent leur détection, leurs MIME et leurs routes.
Aucune migration SQL supplémentaire, aucune dépendance, aucune modification de
Starter/Puzzle. L’intégrité du contenu opaque n’est pas attestée par un hash
binaire : le digest signé lie la clé, et le registre vérifie type de transport
et taille. Le test HTTP/PostgreSQL, les adaptateurs S3 et le fetch en iframe
réelle sous CSP doivent être validés dans l’environnement d’intégration.


## Complément 04-ter — Transport média natif et lecteur de ressources du dashboard

### Contexte

La navigation directe vers un MP4 interne dans Chromium a rencontré une
violation de `default-src 'none'` : le document média généré par le navigateur
charge son propre fichier, mais la réponse binaire ne déclarait pas `media-src`.
Les avertissements d'exécution de scripts et de stockage d'une extension du
navigateur ne justifient pas d'ajouter `allow-scripts` ou `allow-same-origin`.

### Décisions et non-régressions

- Le registre commun fournit `nativeMediaKind(mime)` pour les seules familles
  natives image, audio et vidéo. Aucun préfixe MIME arbitraire ne suffit pour
  décider d'une restitution inline. Un MIME non enregistré est servi en
  `application/octet-stream` et en téléchargement ; le résolveur amont continue
  à contrôler les métadonnées, l'autorisation et les signatures binaires.
- L'adaptateur HTTP commun aux ressources de fiches conserve `sandbox`,
  `default-src 'none'`, `nosniff`, `no-referrer`, `no-store` et les règles CORS
  existantes. Il ajoute seulement `media-src 'self'` pour audio/vidéo natifs et
  `img-src 'self'` pour images natives. Documents et formats opaques restent
  en téléchargement avec le CSP précédent. Les réponses 200, 206 et 416
  conservent la politique adaptée. Aucun changement des jetons, des droits,
  des quotas, des stockages, des limites ou du protocole Range.
- La route des pièces jointes de collecte réutilise la même politique pour
  les formats déjà servis inline. Ses règles historiques d'éligibilité ne
  changent pas : images/PDF selon `inline=1`, audio/vidéo en téléchargement.
- Dans `DataFicheSheet`, le dashboard utilise `FicheResourceViewer` pour lire
  les audio/vidéo internes avec `<audio>`/`<video>`, contrôles natifs,
  `preload="none"`, sans autoplay ni iframe binaire. Le lien de téléchargement
  est conservé. Les sous-fiches et listes utilisent le même composant. Le
  navigateur doit disposer des codecs nécessaires ; les URL externes ne
  sont pas chargées automatiquement. Les autres ressources gardent leur lien.
- Le document binaire et le document de rendu sont distincts. La CSP de la
  réponse binaire n'est pas celle du Host ni du template. Les templates
  conservent la liberté de représentation et la lecture des octets autorisés,
  y compris pour les formats personnalisés, conformément au complément 04-bis.
  Aucune modification des templates externes, de leur sandbox ni du SDK.
- Le lecteur intégré est le parcours de consultation privilégié : la lecture
  directe d'un document média sandboxé peut dépendre du navigateur, des codecs
  et de la transmission des cookies de session. Aucun relâchement de sandbox
  n'est prévu pour contourner cette contrainte.

### Validation attendue

Tests unitaires de la politique, des formats non reconnus et des réponses Range ;
tests de rendu React des lecteurs dans les champs racine et imbriqués.
Le test Playwright `tests/e2e/fiche-resource-media.spec.ts` utilise un serveur
HTTP de test et le véritable adaptateur de réponse pour vérifier MP4/WebM,
lecture intégrée et Range. Les deux fichiers vidéo de test sont synthétiques,
créés par FFmpeg (image bleue de deux secondes). Ce test n'exerce pas les
routes authentifiées ni PostgreSQL. Il doit être complété par un test réel en
préproduction : lecture MP4/WebM/audio dans `/donnees`, recherche temporelle,
lecture directe des URL signées, lecture dans une iframe autorisée, accès
révoqués/tenant différent et téléchargement opaque. Le navigateur doit
prendre en charge les codecs des fichiers utilisés. Aucune mesure de
performance ou validation navigateur complète ne peut être déduite des tests
unitaires.
