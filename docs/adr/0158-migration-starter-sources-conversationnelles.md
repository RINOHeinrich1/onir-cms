# ADR 0158 — Migration de Starter vers les sources conversationnelles génériques (lot 07)

- **Statut** : Proposé — implémentation Starter 1.8.0, validation avant diffusion.
- **Date** : 2026-12-05.
- **Décideurs** : équipe ONIR-CMS.
- **Références** : ADR 0019, 0024, 0034, 0040, 0067, 0077, 0139, 0148 à 0154 ; compléments 04-bis, 04-ter et 06-bis.
- **Périmètre** : template Starter, pleine page et widget ; tests, documentation et packaging du template.
- **Base examinée** : dépôt ONIR-CMS `b280340fe12304cc657dfdbc67a297f4670d073d`, `template-kit/template` (Starter 1.7.0). Version publiée en ligne non vérifiée.

## 1. Contexte et objectif

Le runtime unifié d'ONIR-CMS fournit désormais du texte naturel et des sources sélectionnées, typées, éventuellement récursives. Les politiques de portée et d'exploitation des champs, la sélection finale, la résolution des ressources et la publication différée relèvent du backend et du Host. Le template ne doit ni réexécuter ces décisions ni reconstruire les données absentes.

Starter doit devenir le template de référence pour l'exploitation de ce contrat, sans dépendre des modèles métier (`connaissances`, `photos`, `liens`, `produits`, etc.). L'objectif du premier lancement est la stabilité, la lisibilité et la compatibilité des thèmes existants. La migration de Puzzle est explicitement exclue : son évolution vers un outil autonome de composition de templates constitue un chantier distinct.

Le présent ADR concerne Starter uniquement. Il doit servir de base technique à l'adaptation ultérieure des autres thèmes, sans imposer leur design ni introduire un moteur de rendu universel dans le cœur CMS.

## 2. État constaté dans Starter 1.7.0

| Fichier | Constat | Conséquence |
|---|---|---|
| `src/index.js` | `appendMessageBlocks` exploite les blocs historiques et le texte de secours ; `#chat` affiche séparément `medias`. | Les nouvelles sources ne sont pas rendues. |
| `src/widget.js` | `#messageNode` utilise le Markdown et `medias`, sans rendre les blocs génériques de la pleine page. | Les deux surfaces n'ont pas la même couverture fonctionnelle. |
| `src/widget.js` | `messageSignature` ne tient compte que de l'identifiant, du rôle, de l'auteur, du texte, des médias et de la date. | Une modification des sources ou de leur état seul peut passer inaperçue. |
| `src/blocks.js` | Normalisation propre aux blocs historiques, excluant notamment les champs `file` ; valeurs limitées. | Ne pas réutiliser ce normaliseur tel quel pour le nouveau contrat. |
| `src/widget.js` | `#messageNode` appelle `assistantAvatar(ctx)` alors qu'aucun `ctx` n'est déclaré localement dans cette méthode sur l'archive examinée. | Vérifier et corriger la portée du contexte si cette anomalie est toujours présente. |
| `onirtech.template.json` | Web Component, Shadow DOM ouvert, entrées page et widget distinctes, capacité `messages`, version 1.7.0, SRI des deux entrées. | Conserver le mode de distribution et le contrat de paramétrage ; versionner et recalculer l'intégrité. |

Constats confirmés sur le dépôt source intégré ; le widget appelait également `enhanceRichContent` sans import.

## 3. Décision architecturale

Séparer clairement les responsabilités :

```text
Backend : récupération, sélection, autorisations et projection
    ↓
Host / SDK : contrat public et synchronisation des messages
    ↓
Starter : normalisation défensive et description de rendu
    ↓
Pleine page / Widget : DOM, styles et interactions
```

1. Utiliser `message.sources` comme contrat de présentation des sources unifiées. La capacité `messages` existante suffit ; aucune nouvelle capacité obligatoire.
2. Partager dans Starter la lecture des sources, les règles de présentation, les validations d'URL et la détection des mises à jour. Les deux surfaces conservent leurs styles et comportements ergonomiques spécifiques.
3. Rendre selon le type technique, la valeur et les métadonnées fournies ; ne jamais décider selon `modelKey`, un nom de champ métier (`titre`, `prix`, `fichier`) ou une famille de fiche prédéfinie.
4. Préserver les fonctionnalités historiques. Le nouveau rendu n'est pas un remplacement des blocs d'outils, pièces jointes, formulaires ou ressources de galerie.
5. Ne pas ajouter de logique d'autorisation, de récupération métier, de sélection IA, de résolution des clés de stockage, de traitement SSE ou de retry réseau propre à Starter.

## 4. Contrat consommé

Référence normative : `packages/template-sdk/src/types.ts` de la branche du cœur, documentation `/documentation/conversation-sources` et skill SDK correspondant.

```ts
// Extrait du contrat existant ; ne pas créer une seconde version incompatible.
type SourceFieldValue = string | number | boolean | string[]
  | SourceObject | SourceObject[] | null;

type SourceField = {
  key: string;
  label: string;
  type: string;
  value: SourceFieldValue;
  unit?: string;
  mime?: string;
};
type SourceObject = { modelKey: string; label: string; fields: SourceField[] };
type ConversationSource = {
  id: string;
  modelKey: string;
  label: string;
  fields: SourceField[];
};
// Propriétés additives du TemplateMessage existant :
// sources?: ConversationSource[];
// sourceEnrichment?: "pending" | "completed" | "empty";
```

`content`, `blocks`, `medias`, `attachments`, `knowledge`, `authorName`, `at` et les autres propriétés de `TemplateMessage` restent compatibles. Les blocs internes `conversation_sources` v1/v2 et `source_enrichment` ne font pas partie du protocole de rendu : le Host fournit les champs publics extraits.

Une source absente ou une liste vide ne signifie ni qu'aucune donnée n'a été consultée ni que le chatbot n'a aucune connaissance. Ne pas compléter par un autre appel. Les valeurs publiques sont des instantanés ; un champ `context` peut avoir été reformulé dans le texte mais ne doit jamais être reconstitué comme donnée structurée. Les valeurs omises, tronquées ou révoquées ne doivent pas être inventées.

## 5. Présentation de référence

### 5.1 Message et groupes de données

- Afficher le texte naturel immédiatement, en conservant le moteur Markdown sécurisé et les blocs historiques exploitables. Ne pas rendre une deuxième fois `content` si les blocs représentent déjà le même texte ; conserver le repli texte si aucun bloc exploitable.
- Sous la réponse, présenter chaque source comme un groupe cohérent : libellé, champs et ressources appartenant à cette source. Respecter l'ordre reçu. Ne pas mélanger les prix, images et caractéristiques de différentes fiches.
- Préserver les valeurs `0` et `false` ; traiter `null`, une valeur absente ou mal formée sans plantage. Un champ non affichable ne doit pas effacer le reste du groupe.
- Présenter les champs à partir de leur libellé ; pas de convention imposant un champ titre, prix ou image principale. Conserver les unités et la lisibilité locale sans modifier les valeurs métier.
- Les sources sont des compléments à la réponse, pas une nouvelle bulle ni un nouveau tour conversationnel.

### 5.2 Capacités de rendu minimales de Starter

| Type ou valeur | Rendu de référence |
|---|---|
| `text`, `textarea` | Texte sûr, retour à la ligne lisible ; pas d'HTML interprété. |
| `number` | Nombre formaté selon la locale, unité si présente ; zéro conservé. |
| `date` | Date lisible sans décalage de fuseau pour une date simple ; repli textuel si invalide. |
| Booléen | Valeur lisible (Oui/Non, selon la locale). |
| `select`, `multi`, autres listes de chaînes | Texte ou liste de valeurs, dans l'ordre reçu. |
| `email` | Texte ; lien mailto uniquement si validé séparément. |
| `url` | Lien HTTP(S) validé. |
| `image` | Image native si URL autorisée, texte alternatif ; repli lien/indisponible. |
| `file` avec MIME image compatible | Aperçu natif, accès à la ressource. |
| `file` avec MIME audio/vidéo compatible | Lecteur natif avec contrôles, sans autoplay, `preload="none"`, lien de secours. |
| `file` document, format opaque ou MIME absent | Lien d'accès/téléchargement sûr ; aucune interprétation automatique dans Starter. |
| `fiche` | Groupe enfant récursif. |
| `tableau_de_fiches` | Collection de groupes enfants ordonnés, lisibles aussi sur mobile. |
| Type inconnu | Repli textuel sûr lorsque la valeur le permet, sinon omission ou état indisponible. |

Le MIME est indicatif. Une liste de fichiers hétérogènes peut ne pas fournir de MIME au niveau du champ ; ne pas appliquer arbitrairement le MIME d'un fichier à tous les autres. Chaque URL de la liste doit être contrôlée séparément. À défaut d'une information fiable, utiliser un lien de secours plutôt qu'une prévisualisation spéculative.

### 5.3 Structures récursives

Les sous-fiches sont des compositions sans identifiant d'instance autonome. Parcourir `fields` récursivement ; conserver les regroupements et l'ordre des collections. Pour les clés DOM, utiliser le chemin local et l'indice, jamais un identifiant métier inventé. Les limites existantes du backend (profondeur 3, 40 champs par objet, 20 lignes par collection et budgets de projection) ne constituent pas une promesse d'exhaustivité. Prévoir une garde locale contre les structures invalides et les volumes excessifs ; ne jamais demander les descendants manquants.

## 6. Ressources et sécurité

Les URL internes sont fournies par le Host, notamment `/api/chat/source-resource?...` ; utiliser l'URL telle que fournie, en résolvant les chemins relatifs uniquement par rapport à l'origine CMS autorisée. Ne pas fabriquer un lien `/api/fiches/resource`, une clé interne ou une nouvelle signature. Autoriser les URL externes HTTP(S) sans identifiants intégrés et les chemins de ressource Host explicitement prévus ; refuser notamment `javascript:`, `data:`, URLs ambiguës `//`, chemins privés arbitraires et valeurs contenant des caractères de contrôle. Conserver les liens historiques autorisés par leur propre contrat. Ne pas appliquer cette liste restrictive à toutes les actions historiques sans audit préalable.

- Rendre les libellés et valeurs via `textContent` / création de nœuds DOM, jamais via interpolation HTML non assainie.
- Liens externes : `target="_blank"` et `rel="noopener noreferrer"` ; ne pas transmettre les jetons dans les traces ou aux services tiers.
- Pour audio/vidéo natifs, privilégier `<audio>` / `<video>` intégrés ; le lot 04-ter conserve le sandbox des réponses et autorise le transport multimédia natif. Ne pas ouvrir une iframe de document binaire pour contourner cette protection.
- Les lecteurs doivent supporter le repli si le MIME, le codec, la signature, les autorisations ou le chargement réseau échouent. Un fichier référencé n'est pas nécessairement disponible.
- Les URL signées expirent et sont revalidées à l'accès ; une restauration de l'historique peut apporter une nouvelle URL. Ne pas modifier les paramètres signés ni essayer de renouveler une signature en dehors du Host.
- Respecter le CSP et les contraintes réseau de chaque surface. Le widget réel doit être testé sur un site externe, et non uniquement dans le dashboard.

### Formats personnalisés (04-bis)

Le format reste un champ `file`. Un fichier opaque peut être servi avec `application/octet-stream` et `Content-Disposition: attachment`. Son extension déclarative est portée par le paramètre signé `extension` de chaque URL concernée. Cette information n'atteste pas le contenu du fichier.

**Le téléchargement est le rendu de secours retenu pour Starter, pas une contrainte du contrat CMS.** Un autre template peut choisir un rendu spécialisé (GLB, CSV, STL, etc.) et récupérer les octets via `fetch(url, { credentials: "omit" })`, après vérification de `response.ok`, sous réserve des restrictions réseau de son manifeste. Toute interprétation devra valider les octets et éviter l'exécution ou l'injection de contenu actif. Starter n'intègre pas de moteur 3D, parseur d'archives ou convertisseur de documents dans ce lot.

## 7. Compatibilité avec l'historique et déduplication

| Situation | Décision |
|---|---|
| Ancien message sans `sources` | Conserver les rendus existants du texte, blocs, médias et autres éléments déjà supportés. |
| `sources` vide ou absent sur runtime unifié | Ne pas reconstruire de sources, ne pas effectuer de recherche indépendante. Les projections historiques effectivement reçues restent traitables. |
| `sources` et `medias` coexistants | Prioriser le rendu structuré ; supprimer uniquement les doublons dont l'équivalence est démontrable. |
| Blocs d'outils coexistants | Préserver leurs informations propres ; ne pas les supprimer globalement. Dédupliquer seulement les ressources clairement identiques. |
| `resources.media` | Conserver l'usage historique de galerie s'il existe ; ne jamais le traiter comme un complément automatique à chaque message ni essayer de le réalimenter. |
| `attachments` | Pièces jointes utilisateur, distinctes des sources de réponse ; conserver le parcours existant. |

L'égalité d'URL validée est un premier critère de déduplication locale au message. Deux URLs signées peuvent cependant différer par leur expiration ; ne comparer que des identités de ressource certaines, sans altérer les URL de transport. Ne pas dédupliquer par libellé, type, nom de fichier ou `modelKey` seul. Si les routes legacy et génériques ne fournissent pas d'identité commune démontrable, préserver le contenu et documenter le cas résiduel ; ne pas supprimer arbitrairement tous les médias legacy. Une déduplication globale entre messages n'est pas souhaitée.

La nouvelle logique ne doit pas réutiliser `normalizeField` de `blocks.js` pour les sources si ce dernier supprime les fichiers ou les objets. Les contrats de blocs d'outils historiques et des sources sont distincts.

## 8. Cycle de vie et synchronisation

Le Host est l'autorité sur les snapshots de `TemplateState`. Le template lit l'état courant et utilise l'identifiant du message pour actualiser son rendu.

| `sourceEnrichment` | Comportement de Starter |
|---|---|
| Absent | Rendu normal, pas d'indicateur d'attente. |
| `pending` | Texte et sources immédiates visibles ; indicateur discret « Recherche de compléments… ». |
| `completed` | Actualiser le même message avec les sources courantes, retirer l'indicateur. |
| `empty` | Retirer l'indicateur ; conserver texte et sources immédiates. Aucun message d'erreur bloquant. |

`empty` peut correspondre à une absence de résultat, une expiration ou un échec facultatif ; ne pas affirmer qu'aucune donnée n'existe. Ne pas attendre l'enrichissement pour débloquer la saisie ni déclencher soi-même `/api/chat/sources`. Le Host gère la reprise, les demandes concurrentes et les événements HTTP/SSE/polling. Starter ne réalise ni fusion métier ni nouvelle récupération.

La signature d'un message dans le widget doit inclure les changements de `sources`, des valeurs imbriquées, des URL de ressources, de `sourceEnrichment`, des blocs et des autres propriétés réellement rendues. Ne pas s'appuyer seulement sur `id`, longueur du tableau ou texte. Réconcilier les nœuds par message et, si possible, par groupe de source pour éviter de redémarrer les lecteurs, déplacer le focus ou perdre la position de lecture lorsque seul l'état d'enrichissement change. Ne jamais laisser un indicateur obsolète sur un état terminal. La fusion des événements obsolètes reste la responsabilité du Host (ADR 0154).

Lors d'un changement de conversation, supprimer les anciens nœuds, états locaux et ressources temporaires. Tester la réouverture avec nouvelles URL signées et les changements d'état sans changement de texte.

## 9. Organisation proposée du code

Noms indicatifs à adapter au dépôt source réel. Aucune dépendance au code interne Next.js ou aux repositories du CMS.

```text
src/
  index.js           # pleine page : consomme les utilitaires partagés
  widget.js          # widget : mêmes capacités de restitution
  blocks.js          # contrat historique des blocs ; compatibilité conservée
  rich-content.js    # Markdown/contenus riches existants
  sources.js         # normalisation et parcours purs du contrat sources
  source-renderer.js # rendu DOM générique partagé, styles injectés par surface
  resource-url.js    # vérification d'URL et choix de capacité de rendu
  message-view.js    # décision commune texte/blocs/sources/legacy et signature
 tests/
  blocks.test.mjs    # tests existants
  sources.test.mjs
  message-view.test.mjs
  ...               # tests navigateur page et widget
```

Les fonctions pures doivent être testables sans Host ni DOM. Les renderers peuvent recevoir un adaptateur DOM ou des classes de style propres à Starter. Éviter une duplication de la récursion entre page et widget. Ne pas créer un package partagé obligatoire pour tous les thèmes à ce stade : isoler des utilitaires réutilisables, stabiliser leur contrat, puis décider de leur mutualisation après la migration de Starter. Ne pas intégrer une bibliothèque de rendu dans le SDK sans ADR distinct.

## 10. Non-régressions et ergonomie

Conserver l'identité visuelle de Starter, ses paramètres de manifeste et ses valeurs historiques. Ne pas modifier les clés de paramètres, les zones `data-onir-region`, le nom des Custom Elements, la compatibilité Host ou les capacités existantes sans nécessité documentée.

Préserver les parcours contact, anonyme, OTP ; accueil, consentement, saisie et envoi, état typing, fallback, collecte et pièces jointes existantes, finalisation et téléchargement des fiches générées, opérations humaines et ouverture de médias lorsqu'ils sont déjà supportés. Toute anomalie préexistante qui bloque ces parcours doit être distinguée de la migration et corrigée de manière ciblée.

Les cartes de sources ne doivent pas provoquer de débordement horizontal (URL longues, valeurs longues, tableaux imbriqués), notamment dans le widget. Prévoir libellés accessibles, focus clavier, alternative textuelle, lecteurs avec contrôles natifs, images de dimensions stables et zone de complément à annonce discrète (`aria-live="polite"` si pertinent). Respecter la position de lecture de l'utilisateur et ne pas imposer un scroll à chaque publication complémentaire.

## 11. Plan d'implémentation et critères d'acceptation

| Priorité | Travail | Critère |
|---|---|---|
| P0 | Vérifier la version réelle de Starter et la base Host/SDK. | Contrat et périmètre figés avant édition. |
| P0 | Ajouter utilitaires de sources et tests purs. | Valeurs scalaires, récursion, URL, MIME inconnus, valeurs invalides couvertes. |
| P0 | Intégrer le rendu commun pleine page + widget. | Même jeu de sources rendu sur les deux surfaces ; ancien message encore lisible. |
| P0 | Corriger la signature et la mise à jour des messages. | Une mutation de sources seule et chaque transition d'état sont visibles sur le même message. |
| P0 | Vérifier ressources signées, audio/vidéo et repli. | Lecture réelle sur le Host ; échec isolé, jamais un chat inutilisable. |
| P0 | Validation des parcours historiques et sécurité. | Pas de régression bloquante, aucune requête privée ajoutée par le template. |
| P0 | Nouvelle version et package installable. | SRI valides, archive installable, tests sur les deux surfaces. |
| P1 | Documentation développeur et exemples de sources. | Base réutilisable par les autres thèmes. |
| P1 | Ajustements fins de présentation. | Lisibilité mobile et desktop, sans élargir le périmètre de lancement. |

### Matrice de tests obligatoire avant diffusion

| Scénario | Résultat attendu |
|---|---|
| Réponse texte seule, `sources` absent ou vide | Texte normal ; aucun chargement supplémentaire ni carte vide. |
| Fiche métier arbitraire, sans `titre` ni `libelle` | Groupe rendu depuis les champs déclarés. |
| Nombre zéro, booléen faux, date, unité, listes et null | Affichage fidèle, aucun plantage. |
| Sous-fiche et collection à plusieurs niveaux | Groupements et ordre conservés ; valeurs exclues absentes. |
| Image externe, image interne signée, PDF/DOCX/TXT | Accès conforme au contrat ; repli en cas d'erreur. |
| Audio et vidéo natifs, MP4/WebM, seek | Lecture effective, contrôles et requêtes Range supportés par le serveur ; absence d'autoplay. |
| Fichiers multiples, MIME hétérogène, opaque GLB/CSV | Liens individuels ; aucun parseur implicite. |
| Type inconnu et données mal formées | Rendu dégradé sûr, autres champs conservés. |
| URL hostile, libellé HTML, chemin privé | Aucune exécution ; aucune requête non autorisée. |
| URL expirée, ressource révoquée, 404 | État indisponible ou lien de secours ; aucune tentative de contournement. |
| `pending` avec sources immédiates, puis `completed` | Texte visible dès le départ ; enrichissement du même message, pas de doublon. |
| `pending` puis `empty` | Indicateur retiré, texte et sources immédiates conservés. |
| Snapshot avec contenu identique mais valeurs sources différentes | DOM actualisé dans page et widget. |
| HTTP/SSE désordonnés, reconnexion et polling | État final du Host reflété ; pas de retour visuel à l'attente dû au template. |
| Changement de conversation pendant enrichissement | Aucun complément de l'ancienne conversation affiché dans la nouvelle. |
| Message historique avec blocs, médias et pièces jointes | Fonctionnalités précédentes conservées ; pas de doublon identifiable. |
| Widgets sur site tiers, petite largeur et mobile | Pas de débordement, contrôles accessibles, réseau conforme aux permissions. |
| Identité, OTP, collecte, fallback, finalisation | Parcours existants toujours fonctionnels. |

Exécuter les tests unitaires et navigateur du dépôt Starter, vérifier le package sur la préproduction réellement déployée et faire une session page/widget avec les trois politiques `fieldUsage`, les modes immédiat, 05.A et 05.B. Les tests du mock SDK ne suffisent pas à démontrer la compatibilité navigateur, HTTP Range, SSE et stockage S3. Consigner version du template, commit Host, navigateur et résultats. Tout échec P0 bloque la diffusion du template concerné.

## 12. Versionnement et livrables

- Proposer `1.8.0` si la dernière version publiée est effectivement 1.7.0 ; sinon incrémenter la dernière version réelle selon la convention du projet. Ne jamais écraser un artefact publié.
- Conserver `id: starter`, `hostProtocol: onirtech.template-host.v1`, le mode web-component, le Shadow DOM ouvert et les identifiants des éléments page/widget.
- Vérifier l'intégrité SRI `sha256-<base64>` de chaque entrée après les modifications et inclure tous les modules importés dans l'archive. Conserver la structure du package `.onirtech-template` et les règles de validation du Host.
- Utiliser le pipeline de build/validation/packing réel du dépôt. L'archive 1.7.0 examinée ne contient pas de `package.json` ; ne pas supposer que `npm run pack` ou `npm run validate` sont exécutables directement depuis cette archive. Les tests `node:test` existants doivent être conservés et rejoués dans l'environnement source adapté.
- Vérifier la disponibilité du SDK compatible si le dépôt source importe le package npm ; la version de la branche du cœur ne prouve pas que le package est publié. Starter vanilla peut consommer le contrat Host sans imposer une nouvelle dépendance npm.
- Livrer le diff ou commit du template, le package installable versionné, la documentation des changements, une fixture de référence des sources et le rapport de tests. Tester installation, choix de version et restauration de la version précédente. Ne pas modifier automatiquement les versions épinglées des chatbots existants.

## 13. Conséquences et hors périmètre

Starter devient une implémentation de référence, pas une limite aux capacités des autres thèmes. Les autres thèmes pourront reprendre les utilitaires et la matrice de tests tout en conservant leur identité graphique.

Aucune modification du moteur conversationnel, du modèle de fiche, des politiques de portée, de la sélection IA, des quotas, des endpoints de publication différée, du registre serveur, du SDK public ou du stockage n'est prévue. Si un défaut réel du contrat Host est découvert en test, le documenter et traiter dans un correctif séparé, sans masquer le problème par un contournement dans Starter.

Sont exclus : migration de Puzzle, plateforme de composition, nouveau WYSIWYG, moteur de rendu spécialisé de formats opaques, refonte visuelle générale, suppression du legacy, publication du SDK, benchmark de performance global et migration automatique des autres thèmes.

**Décision de livraison** : priorité aux correctifs P0 et à la validation avant le lundi 7 décembre 2026. Ne pas introduire de nouvelles fonctionnalités de conception dans ce périmètre. Le patch implémente Starter uniquement. La validation de la matrice complète sur Host réel reste requise.

### Complément d’implémentation

`src/sources.js` réunit normalisation et validation des URL, `source-renderer.js` réalise le rendu DOM, `message-view.js` mutualise les blocs historiques et la réconciliation. La pleine page conserve les nœuds lors d’un changement limité aux messages ; les changements de phase, de contexte ou de formulaire conservent le cycle de rendu historique. Les formats hétérogènes sans MIME restent des liens. Déduplication limitée aux URL strictement équivalentes des ressources de message ; les identités legacy et signées distinctes ne sont pas assimilées. Aucun changement de Host ou SDK. Version 1.8.0 proposée à partir du dépôt ; vérifier le catalogue avant publication.
