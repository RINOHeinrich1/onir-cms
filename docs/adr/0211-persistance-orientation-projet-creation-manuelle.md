# ADR-0211 — Persistance de l’orientation projet pour la création manuelle

- **Statut** : Proposé
- **Date** : 2027-01-02
- **Complète** : [ADR-0210](./0210-creation-site-manuelle-sans-ia-optionnelle.md), [ADR-0209](./0209-supported-usecase-templates-creation-manuelle.md), [ADR-0208](./0208-defauts-creation-manuelle-site-anonyme-sources.md)
- **Portée** : création manuelle de projets (`/liens/nouveau`), liste des projets et expérience de gestion (« Gérer »)
- **Hors périmètre** : modification du parcours de création par IA, refonte du moteur de recommandation, nouveau format de bundle majeur

## Contexte

L’orientation choisie en création manuelle (`website`, `assistant`, `business-monitoring`)
est aujourd’hui utilisée pour :

- guider le parcours (étapes, libellés, sections, ordre des écrans) ;
- filtrer les templates proposés via le mapping vers `supportedUsecase` (`website`,
  `ai_assistant`, `observability`) ;
- appliquer certains défauts (site anonyme, IA désactivée par défaut, etc.).

Or, `projectOrientation` n’est conservée que dans le brouillon (`ChatbotDraftState`).
Le payload de création `/api/links` ne la transmet pas et `ChatLink` ne la stocke pas :
après création, l’orientation initiale est perdue. Les réglages concrets résultants
(template, identification, `aiEnabled`, canaux) subsistent, mais on ne peut plus :

- rouvrir « Gérer » avec la même expérience guidée que celle choisie à la création ;
- filtrer les projets par type (site, assistant IA, observabilité) ;
- distinguer un projet site d’un projet assistant/observabilité lorsque les templates
  sont hybrides (`supportedUsecase` avec plusieurs valeurs).

À l’inverse, la création par IA (`ProjectSpec.project.orientation`) possède déjà une
orientation persistée avec exactement les mêmes valeurs canoniques.

## Décision

### 1. Champ persistant canonique

Ajouter un champ persistant `project_orientation` sur les projets manuels (`chat_links`),
exposé dans le domaine comme `ChatLink.projectOrientation` :

- valeurs fermées : `website | assistant | business-monitoring` ;
- `null` autorisé pour les projets legacy/non classés ;
- aucune valeur `ai_assistant` ou `observability` dans ce champ : ces valeurs sont celles
  de `supportedUsecase` (manifeste template) et ne doivent pas être confondues ;
- migration additive et nullable, sans réécriture forcée des lignes existantes ;
- aucune déduction automatique depuis le template, ses `supportedUsecase`, ses capacités
  ou `aiEnabled` : l’orientation est une intention produit, pas une capacité technique.

Le champ est **descriptif** : il ne donne aucun droit, ne remplace ni les capabilities,
ni `supportedUsecase`, ni `aiEnabled`, ni les contrats de sécurité. Le mapping existant
reste la seule correspondance vers les usages template :
`website → website`, `assistant → ai_assistant`, `business-monitoring → observability`.

### 2. Création manuelle

- Le brouillon continue de porter `projectOrientation` (déjà sérialisé/hydraté).
- À la création, `projectOrientation` est envoyée dans le payload `/api/links` puis
  validée côté serveur (enum ou `null`) et persistée sur le lien.
- Le serveur ne la déduit pas du template : c’est la valeur explicite de création qui
  est enregistrée. Pour les appels API legacy sans champ, la valeur reste `null`.
- Une reprise de brouillon conserve l’orientation ; la création aboutit avec le même
  champ que celui affiché dans le wizard.

### 3. Expérience « Gérer »

- L’écran de gestion (« Gérer », studio, édition) lit `link.projectOrientation` pour
  réappliquer le contexte et l’expérience correspondants : libellés, sections,
  paramètres et raccourcis adaptés au type de projet.
- Si `projectOrientation === null` (projet legacy), l’expérience générique actuelle est
  conservée, sans deviner l’orientation.
- Si le template sélectionné ne supporte plus l’usage correspondant à l’orientation,
  l’orientation reste conservée et un avertissement est affiché ; on ne réécrit jamais
  silencieusement l’orientation ni le template.
- Le champ est retourné dans les DTO/API de lecture du lien et disponible dans la liste
  des projets.

### 4. Filtrage des projets par type

- La liste des projets peut filtrer explicitement sur `projectOrientation` :
  `website`, `assistant`, `business-monitoring`, plus une catégorie « Non classés »
  pour `null` et « Tous » par défaut.
- Le filtrage repose uniquement sur la valeur persistée ; les projets legacy/null ne
  sont jamais classés par inférence de template ou d’usage.
- Un filtre serveur ou une requête paramétrée est préféré pour que la liste reste
  correcte avec la pagination ; un index peut être ajouté si nécessaire selon la
  volumétrie.

### 5. Alignement avec la création par IA et les bundles

- `ProjectSpec.project.orientation` reste la référence pour les projets générés par IA
  et conserve les mêmes valeurs canoniques.
- Aucune migration forcée entre `onir.project-bundle` et les liens manuels dans ce lot ;
  si un lien est relié à un `ProjectSpec`, la correspondance doit être additive et ne
  jamais écraser une orientation explicite manuelle.
- Les bundles existants sans champ restent valides (`orientation: null`).

## Impacts et alignement

- **Migration** : nouvelle migration `0198_project_orientation.sql` — colonne nullable
  `project_orientation text` avec contrainte de valeurs (`website`, `assistant`,
  `business-monitoring` ou `NULL`), sans backfill automatique.
- **Domaine / persistance** : `ChatLink.projectOrientation`, enum/parseur domaine,
  mapping repository `project_orientation ↔ projectOrientation`, DTO `ChatLinkListItem`.
- **Use cases** : `create-chat-link` (validation et persistance), `manage-chat-links`
  (lecture, éventuelle correction explicite) ; aucune modification du comportement IA.
- **API / UI** : payload création manuelle dans `ChatbotCreateForm`, lecture dans
  `ChatbotCreatePage` / studio « Gérer », affichage et filtre dans `LinksTable` /
  `src/app/(dashboard)/liens/page.tsx`.
- **Tests** : création manuelle des trois orientations + libre/null, conservation après
  reprise, expérience « Gérer », filtre liste, non-régression des tests existants
  (dont l’attente actuelle qui vérifiait que `projectOrientation` n’était pas envoyée).
- **Documentation** : ADR-0211 et skills de création de projet ; pas de changement de
  `supportedUsecase` ni des templates.

## Conséquences

- L’orientation choisie à la création est retrouvée à l’identique lors de la gestion
  et peut être utilisée pour filtrer les projets par type.
- Les projets legacy restent utilisables via l’expérience générique et sont visibles
  dans « Non classés ».
- `supportedUsecase` conserve son rôle de proposition de templates ; l’orientation
  projet reste une intention utilisateur persistée et indépendante.
