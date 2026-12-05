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
