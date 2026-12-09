# Challenge — contrat conversationnel générique

> État actuel (08.D2) : récupération et restitution des fiches avant la fin de la
> réponse, via `message.sources`. Les lots 05.A/05.B ci-dessous sont historiques :
> leurs endpoints et traitements différés ont été supprimés. Le chargement des
> fichiers relève du template ; `ctx.data.load()` reste disponible.
> Depuis 09.A/B, les repositories spécialisés sont supprimés. 09.C retire
> les routes fantômes d’OpenAPI et la génération de liens vers `/api/medias/:id/file`.
> Les photos des projections historiques utilisent la route générique signée
> uniquement lorsque le champ `fichier` est autorisé à la restitution.
> Les descriptions des anciens lots sont conservées comme historique, non comme
> instructions d’implémentation.

Base : archive `onir-cms-challenge-unified-data-runtime(1).zip`.

## Périmètre de ce patch

- Projection indépendante des clés métier ; métadonnées des ressources dans le contexte IA.
- Contrat `sources` dans l'API publique, le Host et le SDK ; bloc de persistance interne.
- Adaptateur historique sans deuxième récupération.
- Sélection explicite des champs restituables dans la configuration des sources.
- Résolution des images internes de fiches par URL signée et revalidation de la portée.
- Documentation, skill et tests de contrat.

## Configuration

Dans la modification du chatbot, activer un modèle de fiches puis définir les usages
par champ. L'ADR 0149 introduit une politique explicite `fieldUsage` : exclu,
information ou information et restitution. Les configurations historiques restent
compatibles tant qu'elles ne sont pas migrées. L’activation explicite exclut les champs
non publics précédents ; un champ autorisé ne devient pas nécessairement indexable. Les données de contexte peuvent être
reformulées dans le texte. Voir [Politiques des champs](POLITIQUES-CHAMPS.md)
pour la migration et les limites des canaux historiques.

## Validation avant fusion

1. Appliquer le patch sur la base exacte : `git apply --check ...`, puis `git apply ...`.
2. `npm ci`, `npm run typecheck`, `npm run lint`, tests unitaires et d'intégration, build.
3. Tester le même modèle personnalisé avec deux images et un champ privé, la réouverture
   de conversation, le widget et la pleine page du template compatible.
4. Tester les URL expirées, la révocation de portée, le retrait d'un champ public,
   la suppression de la fiche et l'isolation entre organisations en PostgreSQL réel.
5. Vérifier les missions de collecte et hybrides ainsi que les anciennes configurations.

## Hors périmètre / limites du premier patch (historique)

Pas de migration SQL : réutilisation du stockage des blocs. Les sources textuelles
restent des instantanés historiques ; les images internes sont revalidées à l'accès.
Seules les images internes du stockage organisationnel sont résolues par la nouvelle
route ; un fichier externe HTTP(S) peut être référencé mais pas révoqué par ONIR.
Les champs imbriqués, l'illustration différée générique, la migration des templates
externes, les générateurs de templates et la publication du SDK restent à finaliser.
Ce lot n'est pas une validation de déploiement en production.

## Vérifications locales du patch

- Application sur copie intacte : `git apply --check`, `git apply`, `git diff --check` OK.
- Six scénarios exécutés avec un lanceur local et des dépendances simulées :
  projection typée, métadonnées, persistance/DTO, signature, validation des valeurs,
  sélection de champs publics (dont absence de sélection).
- Analyse syntaxique TypeScript des fichiers modifiés : aucune erreur.
- Vitest, Biome, build et validation PostgreSQL non exécutés : dépendances npm
  indisponibles dans l'environnement de préparation. Les résultats locaux ne
  constituent pas une validation de la CI.

## Lot 02.B — sélection finale

La récupération produit des candidats ; la réponse IA choisit les références
utilisées et celles à restituer dans la même complétion. Le backend valide les
références et conserve les valeurs originales. Une sélection vide est normale ;
une sortie invalide ne déclenche jamais la restitution automatique de toutes les
fiches. Un seul retry de réparation est autorisé. Seules les sources présentées
sont persistées dans le bloc `conversation_sources` v1. Le contrat public reste
inchangé. Voir [ADR 0150](../adr/0150-selection-finale-sources-conversationnelles.md)
pour les non-régressions, limites et cas d'erreur.

### Vérifications locales 02.B

Base : archive `onir-cms-challenge-field-usage-complete(1).zip`.
58 scénarios des fichiers de test ciblés exécutés via transpilation TypeScript
et un lanceur Node avec assertions et mocks minimaux (pas Vitest).
31 scénarios de résolution déclarative 02.A rejoués avec le lanceur précédent.
Analyse syntaxique et diagnostics directs des fichiers applicatifs modifiés :
aucune erreur détectée ; la vérification de typage partielle ne couvre pas
l'ensemble des dépendances. Pas de dépendances npm ni de PostgreSQL de test
disponibles dans l'environnement : CI complète et préproduction à valider.

## Lot 03 — composition des sources (historique)

Voir ADR 0151. `SourceObject` conserve le schéma et les champs typés de chaque
sous-fiche. Les valeurs `fiche` et `tableau_de_fiches` sont des objets et des
collections, pas des références à des instances indépendantes. L'UI permet de
configurer `fieldUsage` par chemin. La sélection finale du lot 02 reste au niveau
de la fiche racine. Les blocs v1 sont relus et les compositions écrites en v2.
Les ressources internes imbriquées sont volontairement omises jusqu'au lot 04.
Les descendants ne sont pas indexés. Aucun template externe n'est modifié.

Validation locale : les tests du nouveau fichier `tests/conversation-source-nested.test.ts`,
les tests de projection historiques de `tests/conversation-sources.test.ts` et le
nouveau scénario runtime ont été exécutés avec un lanceur Node/TypeScript et des
assertions simulant Vitest (repositories/IA simulés, secret de signature simulé).
La validation CI complète et PostgreSQL restent à exécuter.

## Lot 04 — ressources internes génériques

Voir [ADR 0152](../adr/0152-resolution-generique-ressources-fiches.md). Le résolveur
et les jetons v2 couvrent les chemins racine et imbriqués. Les nouveaux imports
utilisent `/api/fiches/resource`, un namespace dédié et un registre de quota
(migration 0118 obligatoire). Formats : images PNG/JPEG/WebP/GIF/AVIF, PDF/DOCX/TXT UTF-8,
MP3/WAV/Ogg, MP4/WebM ; 10 Mio maximum, téléchargement des documents, Range simple sur
fichiers mis en mémoire. Les URL publiques restent opaques ; le backend vérifie
la portée, les politiques des ancêtres, la présence au chemin original et le
registre. L'ancienne photo racine reste compatible. Pas d'inspection binaire par
l'IA. Le retrait d'une référence n'efface pas automatiquement l'objet stocké.
Depuis le complément 04-bis, l'UI importe les fichiers racine et imbriqués,
avec contrôle des formats, de la taille et de la quantité déclarés par champ.
Les listes et les références scalaires sont compatibles ; les URL externes
restent non inspectées. Voir l'ADR 0152. Aucun changement direct des templates externes ni de la forme publique
SDK. Restent à traiter : illustration différée, nettoyage des orphelins, gros
fichiers et validation de restitution réelle des templates.

### Vérifications locales 04

Base : archive `onir-cms-challenge-field-usage-complete (1).zip`.
Les 27 scénarios des quatre fichiers `conversation-source-nested`,
`conversation-sources`, `fiche-resource` et `fiche-image` passent avec un lanceur
Node/TypeScript et des assertions simulant Vitest ; le test de stockage disque
utilise un répertoire temporaire réel et la signature HMAC un secret de test.
Analyse syntaxique des 29 fichiers TS/TSX modifiés : aucune erreur. Le contrôle
partiel de typage de 19 fichiers non-TSX reste bloqué par les dépendances externes
absentes (Next, pg, ioredis, AWS SDK et diagnostics dérivés). Les nouveaux tests
PostgreSQL/HTTP sont fournis mais non exécutés dans cet environnement. Pas de
validation Vitest/CI complète, Biome, S3 réel, migration exécutée ou build.
Appliquer sur la branche exacte, reformater avec Biome et exécuter la validation
complète avant toute fusion. En préprod, appliquer la migration 0118 avant de
servir le nouveau code ; vérifier également les limites d'upload du proxy.

## Lot 05.A — publication différée (historique, supprimé en 08.D2)

Voir ADR 0153. Le réglage optionnel `restitutionTiming: "deferred"` autorise
les compléments structurés d’un modèle ayant une politique explicite. Le Host
signale `deferSources: true` à POST `/api/chat`. L’IA sélectionne les références
facultatives dans la même complétion. Le message est persisté avec un plan
interne (identifiants, empreintes, version de configuration) ; le DTO ne
transmet que `sourceEnrichment: "pending"`. POST `/api/chat/sources` revalide
les références et publie un complément sur le même message, par compare-and-swap.
`completed` ou `empty` sont terminaux ; un échec transitoire laisse `pending`.
Les clients non opt-in et les médias legacy restent synchrones dans le chemin
unifié. Le Host reprend les plans lors de l'ouverture et de la restauration.
Aucune migration SQL, aucun appel IA supplémentaire à la publication. La recherche
sémantique après la réponse (lot 05.B), le traitement serveur autonome, les
politiques de déclenchement et la migration des templates externes restent à traiter.


## Lot 05.B — recherche facultative après réponse (historique, supprimé en 08.D2)

Voir le complément 05.B de l'ADR 0153. `retrievalTiming: "deferred"` est un opt-in
supplémentaire par modèle, actif seulement avec une politique explicite et
`restitutionTiming: "deferred"`. Le Host opt-in existant reste requis. Le routeur
d'intention peut différer jusqu'à trois modèles facultatifs, sous réserve de ses
contrôles ; les demandes explicites ou incertaines et les contextes principaux
vides restent synchrones. La recherche est exécutée après persistance de la réponse
via `/api/chat/sources`, avec un claim exclusif avant les appels IA. Le plan expire
en cinq minutes sans nouvelle tentative IA après claim ; les compléments sont
sélectionnés puis revalidés avec les mécanismes des lots précédents. Le texte et
les sources immédiates restent inchangés. Le contrat public ne change pas : `empty`
peut aussi signifier expiration ou échec facultatif. Les clients historiques et
configurations sans nouvelle option restent sur 05.A. Aucune migration SQL, aucun
worker autonome, aucun changement des templates externes. Le coût et la latence
réels restent à mesurer ; l'analyse d'intention supplémentaire peut annuler le gain.

## Lot 06 — Stabilisation (historique pour la partie différée)

Les snapshots HTTP/SSE sont fusionnés par identifiant ; un état terminal ne
revient pas à `pending`. Voir [ADR 0154](../adr/0154-stabilisation-runtime-sources-host-sdk.md)
et [le protocole de mesure](OBSERVABILITE.md). La recherche IA différée est
journalisée sous `data_source_deferred_selection` à partir de ce lot.

### Formats personnalisés : le template choisit son rendu

Un champ `file` peut contenir un format opaque (extension explicitement autorisée
par le modèle et par `ONIR_CUSTOM_FILE_EXTENSIONS` lors de l’import interne).
Le MIME de transport est `application/octet-stream`, sans attestation du format
binaire. L’URL signée de chaque fichier opaque contient `extension` (ex. `glb`),
métadonnée déclarative signée, y compris si le champ contient plusieurs fichiers.
Ne pas reconstruire, modifier ou journaliser l’URL signée. Le serveur impose un
téléchargement lors d’une navigation directe, mais **le template reste libre de
récupérer et interpréter les octets** avec son propre parseur ou moteur de rendu.
Utiliser `fetch(url, { credentials: "omit" })`, vérifier `response.ok`, puis
`response.arrayBuffer()`. Une iframe doit autoriser l’origine publique du CMS
dans son manifeste `network` (CSP `connect-src`). La route signée accepte CORS
sans credentials ; les endpoints dashboard restent privés. Prévoir un
téléchargement ou un état indisponible en repli. Ne jamais exécuter un fichier
ou injecter du HTML non fiable. Une extension déclarée ne certifie pas le
contenu ; le parseur doit valider les octets.


### Consultation native des ressources (04-ter)

La réponse binaire des ressources de fiches garde un CSP sandboxé avec
`default-src 'none'` ; une directive `media-src 'self'` (audio/vidéo natifs)
ou `img-src 'self'` (images natives) est ajoutée selon le registre de formats.
Les documents et fichiers opaques restent en téléchargement. Le dashboard
utilise des lecteurs HTML natifs pour les audio/vidéo internes, sans lecture
ni chargement automatique demandé (`preload="none"`). La représentation
choisie par les templates demeure indépendante, et les accès signés/CORS
restent inchangés. Voir le complément 04-ter de l'ADR 0152.
