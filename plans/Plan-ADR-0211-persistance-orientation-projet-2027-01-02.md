# Plan atomique ADR-0211 — Persistance de l’orientation projet (création manuelle)

- **Date** : 2027-01-02
- **Base** : branche `review/ui01-ui02`, commit `87f7564c` (ADR-0211)
- **ADR de référence** : `docs/adr/0211-persistance-orientation-projet-creation-manuelle.md`
- **ADR liés** : ADR-0208, ADR-0209, ADR-0210
- **Dépôt** : `/tmp/opencode/onir-cms-ui01-ui02`
- **Objet** : persister l’orientation choisie lors de la création manuelle (`website`, `assistant`, `business-monitoring`), la restituer dans « Gérer » et permettre le filtrage des projets par type sans inférence ni régression de la création IA.
- **Hors périmètre** : création par IA (`/projets/nouveau`, `project-creation`, `frame-project-brief`, `template-recommendations`), modification de `supportedUsecase`, changement majeur de `onir.project-bundle`, backfill heuristique des projets legacy.

---

## Principes directeurs

1. `projectOrientation` est une **intention produit persistée**, valeurs fermées `website | assistant | business-monitoring | null`.
2. Elle ne se déduit **jamais** du template, de ses `supportedUsecase`, de `aiEnabled` ou de ses capacités.
3. `null` reste valide : projets legacy / non classés, expérience générique, filtre « Non classés ».
4. Le mapping vers les usages template reste unique : `website → website`, `assistant → ai_assistant`, `business-monitoring → observability`.
5. Aucune réécriture silencieuse : changer de template ou perdre la compatibilité n’écrase pas l’orientation ; l’utilisateur voit un avertissement.
6. Les bundles et la création IA ne changent pas dans ce lot ; `ProjectSpec.project.orientation` garde son contrat actuel.
7. Migration additive nullable, aucun backfill forcé.

---

## Tableau de synthèse

| ID | Action | Élément de code | Fichier | Livrable |
|---|---|---|---|---|
| A001 | Migration colonne nullable + contrainte | `project_orientation text` check enum/null | nouvelle migration `0198_project_orientation.sql` | Migration idempotente |
| A002 | Type/parseur domaine | `LinkProjectOrientation`, `parseLinkProjectOrientation`, `ChatLink.projectOrientation` | `src/domain/entities/chat.ts` | Type + parseur testables |
| A003 | Mapping repository + port | `project_orientation ↔ projectOrientation`, create input, update patch | `src/infrastructure/db/chat-link-repository.ts`, `src/application/ports/chat-link-repository.ts` | Persistance complète |
| A004 | Création explicite | parser/valider/persister `projectOrientation` | `src/application/use-cases/links/create-chat-link.ts` | Orientation créée |
| A005 | Lecture/mise à jour explicite | DTO/list/update, aucune inférence | `manage-chat-links.ts`, `link-urls.ts` | Orientation exposée |
| A006 | Routes API | POST/GET/PATCH + filtre éventuel | `src/app/api/links/**` | API alignée |
| A007 | Brouillon → création | envoyer `projectOrientation` dans le payload | `ChatbotCreateForm.tsx` | Plus de perte après création |
| A008 | API liste filtrée | query/repository optionnelle par orientation | `chat-link-repository.ts`, `manage-chat-links.ts`, `liens/page.tsx` | Filtre serveur |
| A009 | Gestion « Gérer » | lire `link.projectOrientation`, expérience guidée + fallback null | pages/studio/lien concernés | Même expérience |
| A010 | Filtre UI liste | « Tous / Site / Assistant IA / Observabilité / Non classés » | `LinksTable.tsx`, `liens/page.tsx` | Filtre visible |
| A011 | Avertissement template incompatible | comparer orientation ↔ `supportedUsecase` | `LinkDisplaySettings.tsx`/studio | Alerte sans écrasement |
| A012 | Tests domaine/migration/repository | parseur, legacy null, SQL mapping | tests ciblés | Socle couvert |
| A013 | Tests création manuelle | 3 orientations + libre, payload, reprise | `project-creation-render/flow`, `chatbot-draft-state` | Création couverte |
| A014 | Tests gestion/filtre | « Gérer » même contexte, filtre serveur/UI | tests render/repository/E2E | Expérience couverte |
| A015 | Non-régression IA/bundles | aucun fichier IA modifié, tests existants | diff + tests ciblés | IA inchangée |
| A016 | Documentation skills | projet/manuel : orientation persistée, filtre, legacy null | `skills/onirtech-project-bundle/SKILL.md` ou doc projet | Docs à jour |
| A017 | Gate principal | typecheck, lint, tests, build | dépôt | Vert |
| A018 | Déploiement préprod + recette | migration, création site/assistant/observabilité, filtre, Gérer | préprod | Recette OK |

---

## Détail des étapes atomiques

### Bloc 1 — Persistance, domaine, API

#### A001 — Migration `project_orientation`
- **Fichier** : `src/infrastructure/db/migrations/0198_project_orientation.sql` (prochain numéro après `0197_link_ai_enabled.sql`).
- **Éléments** :
  - `ALTER TABLE chat_links ADD COLUMN IF NOT EXISTS project_orientation text;`
  - contrainte `CHECK (project_orientation IS NULL OR project_orientation IN ('website','assistant','business-monitoring'))` si absente (idempotente) ;
  - commentaire SQL : intention produit persistée, `NULL` pour legacy/non classé, aucun backfill forcé ;
  - aucun index obligatoire dans cette étape ; prévoir index si filtre volumineux selon EXPLAIN.
- **Livrable** : migration idempotente, compatible lignes existantes.

#### A002 — Domaine `ChatLink`
- **Fichier** : `src/domain/entities/chat.ts`.
- **Éléments** :
  - `export const LINK_PROJECT_ORIENTATIONS = ["website", "assistant", "business-monitoring"] as const;`
  - `export type LinkProjectOrientation = (typeof LINK_PROJECT_ORIENTATIONS)[number];`
  - `export function parseLinkProjectOrientation(value: unknown): LinkProjectOrientation | null` : accepte `null`/`undefined`/chaîne valide, rejette toute autre valeur (ou retourne null selon convention de parsing ; privilégier un parseur strict pour les payloads API et un `is…` pour la lecture DB) ;
  - `ChatLink.projectOrientation?: LinkProjectOrientation | null;` (optionnel pour fixtures legacy) ;
  - ne pas importer `src/components/links/project-orientation.ts` dans le domaine (pas de dépendance UI) ; le type UI reste compatible structurellement.
- **Livrable** : type + parseur exportés, aucune valeur `ai_assistant`/`observability` dans ce champ.

#### A003 — Repository et port
- **Fichiers** : `src/infrastructure/db/chat-link-repository.ts`, `src/application/ports/chat-link-repository.ts`.
- **Éléments** :
  - `ChatLinkRow.project_orientation: string | null` ;
  - `COLUMNS` inclut `project_orientation` ;
  - `toEntity` mappe `projectOrientation` via parseur (valeur inconnue → `null` plutôt que casser la lecture) ;
  - `CreateChatLinkInput` et `updateDetails` patch acceptent `projectOrientation?: LinkProjectOrientation | null` ;
  - INSERT ajoute la colonne/paramètre ; UPDATE écrit `project_orientation = $N` en conservant la valeur existante si `undefined` ;
  - vérifier la cohérence du nombre de paramètres SQL (test d’intégration/repository ou au minimum requête contrôlée).
- **Livrable** : colonne lue/écrite partout, fixtures legacy tolérées.

#### A004 — Création de lien
- **Fichier** : `src/application/use-cases/links/create-chat-link.ts`.
- **Éléments** :
  - lire `source.projectOrientation` (absent ⇒ `null`) ;
  - si fourni, valider strictement l’enum `website|assistant|business-monitoring` (refus explicite sinon) ;
  - persister `projectOrientation` sans jamais la déduire du template, de `supportedUsecase` ou d’`aiEnabled` ;
  - conserver les règles existantes `aiEnabled`, templates, identification, sources.
- **Livrable** : création manuelle/API enregistre l’orientation explicite ; API legacy sans champ crée `null`.

#### A005 — Lecture, mise à jour et DTO
- **Fichiers** : `src/application/use-cases/links/manage-chat-links.ts`, `src/application/use-cases/links/link-urls.ts`, types DTO associés.
- **Éléments** :
  - exposer `projectOrientation` dans les objets retournés (les spreads existants doivent suffire ; vérifier `ChatLinkListItem`) ;
  - accepter une mise à jour explicite `projectOrientation` (enum ou `null`) dans `manage-chat-links` si le produit autorise la correction ; ne jamais la modifier lors d’un changement de template/canal/IA ;
  - refuser les valeurs inconnues ; pas de recalcul automatique de l’expérience côté serveur au-delà de la valeur stockée.
- **Livrable** : API/DTO portent l’orientation, mise à jour contrôlée.

#### A006 — Routes API
- **Fichiers** : `src/app/api/links/route.ts`, `src/app/api/links/[id]/route.ts` (et éventuel endpoint liste).
- **Éléments** :
  - POST : accepter `projectOrientation` et le transmettre au use case ;
  - GET/list : exposer `projectOrientation` dans chaque item ;
  - PATCH : accepter `projectOrientation` si mis à jour explicitement, sans l’exiger ;
  - ne pas confondre avec les payloads de création IA ni modifier leurs contrats.
- **Livrable** : routes compatibles et documentées par les tests.

#### A007 — Payload création manuelle
- **Fichier** : `src/components/links/ChatbotCreateForm.tsx` (+ `ChatbotCreatePage.tsx` si nécessaire).
- **Éléments** :
  - vérifier que l’état `projectOrientation` est bien dérivé du brouillon / `initialOrientation` ;
  - inclure `projectOrientation: projectOrientation ?? null` dans le body `/api/links` (ou omettre seulement si la convention API l’exige ; dans ce cas documenter le défaut null) ;
  - mettre à jour l’attente de test existante qui vérifiait l’absence de `projectOrientation` ;
  - conserver la redirection website → `/liens/{id}/apercu`.
- **Livrable** : l’orientation choisie arrive jusqu’au serveur et est persistée.

#### A008 — Filtre serveur de liste
- **Fichiers** : `src/infrastructure/db/chat-link-repository.ts`, `src/application/use-cases/links/manage-chat-links.ts`, `src/app/(dashboard)/liens/page.tsx`.
- **Éléments** :
  - ajouter une option de filtre au repository/use case : `projectOrientation?: LinkProjectOrientation | "unclassified" | null` ou query SQL paramétrée équivalente ;
  - `unclassified` ⇒ `project_orientation IS NULL` ; une valeur ⇒ `project_orientation = $n` ; absence ⇒ tous ;
  - lire `searchParams.orientation` dans la page serveur (valeur invalide ignorée ou « tous ») et transmettre au use case ;
  - conserver l’ordre et les contrôles d’accès existants.
- **Livrable** : filtre fiable côté serveur, compatible pagination.

#### A009 — Expérience « Gérer »
- **Fichiers** : `src/components/links/LinksTable.tsx`, page(s) de gestion/studio (`src/components/links/LinkDisplaySettings.tsx`, `ChatbotCreatePage.tsx`, routes `/liens/[id]/*` selon le point d’entrée réel).
- **Éléments** :
  - lire `link.projectOrientation` à l’ouverture de « Gérer » et l’utiliser pour le contexte/libellés/sections/expérience du studio ;
  - si `null`, conserver strictement l’expérience générique actuelle ;
  - ne pas recalculer l’orientation à partir du template ; ne pas la modifier lors d’un changement de template ;
  - vérifier le parcours direct post-création vers le studio pour les trois orientations.
- **Livrable** : même expérience guidée qu’à la création, fallback legacy sûr.

#### A010 — Filtre UI liste
- **Fichier** : `src/components/links/LinksTable.tsx` (et page serveur associée).
- **Éléments** :
  - ajouter un filtre « Type de projet » : Tous / Site web dynamique / Assistant IA / Suivi de l’activité (Observabilité) / Non classés ;
  - utiliser les valeurs canoniques (`website`, `assistant`, `business-monitoring`, `unclassified`) et des libellés UI cohérents ;
  - synchroniser avec le filtre serveur (`searchParams.orientation`) ou filtrer la liste chargée si la pagination n’est pas encore en place, sans double source de vérité ;
  - afficher un badge/indication d’orientation sur les lignes si utile, sans casser les colonnes existantes.
- **Livrable** : filtre accessible et testable.

#### A011 — Avertissement compatibilité template
- **Fichiers** : `src/components/links/LinkDisplaySettings.tsx` et/ou composant de gestion.
- **Éléments** :
  - comparer `link.projectOrientation` (via mapping `usecaseForOrientation`) à `supportedUsecase` de la version de template sélectionnée ;
  - si incompatible, afficher un avertissement non bloquant (ex. « Le template sélectionné ne déclare pas l’usage site ») sans changer l’orientation ni le template ;
  - aucun avertissement si `projectOrientation` est `null` ou si le template est le rendu natif.
- **Livrable** : l’utilisateur est informé, rien n’est écrasé.

---

### Bloc 2 — Tests, documentation, non-régression

#### A012 — Tests socle
- **Fichiers** : nouveaux tests `tests/link-project-orientation.test.ts` + tests repository/migration si présents.
- **Cas** :
  - parseur accepte `website`, `assistant`, `business-monitoring`, `null`, refuse `ai_assistant`, `observability`, chaîne vide/inconnue ;
  - lecture legacy sans colonne/valeur ⇒ `null` ;
  - création explicite persiste la valeur ; absence API ⇒ `null` ;
  - update explicite valide/refuse, changement de template n’écrase pas ;
  - aucune dérivation depuis `supportedUsecase` (template website + absence payload ⇒ `null`).
- **Livrable** : tests unitaires verts.

#### A013 — Tests création manuelle/brouillon
- **Fichiers** : `tests/project-creation-flow.test.ts`, `tests/project-creation-render.test.ts`, `tests/chatbot-draft-state.test.ts`.
- **Cas** :
  - website/assistant/business-monitoring envoient la bonne valeur dans `/api/links` ;
  - parcours libre envoie `null` ou absence cohérente ;
  - reprise de brouillon conserve l’orientation ;
  - les attentes existantes d’absence de `projectOrientation` sont mises à jour de manière ciblée (sans retirer les autres assertions) ;
  - redirection website vers studio inchangée.
- **Livrable** : tests React/flow verts.

#### A014 — Tests Gérer / filtre
- **Fichiers** : tests UI liste/studio + test repository filtre + éventuel E2E.
- **Cas** :
  - `list` sans filtre retourne tout ; filtre `website`/`assistant`/`business-monitoring`/`unclassified` retourne les bons projets ;
  - projet legacy `null` n’est jamais classé par inférence ;
  - ouverture « Gérer » avec orientation stockée applique le contexte ; `null` garde le générique ;
  - template incompatible affiche l’avertissement sans modifier l’orientation.
- **Livrable** : couverture gestion/filtre.

#### A015 — Non-régression IA/bundles
- **Actions** : vérifier le diff qu’aucun fichier du parcours IA (`/projets/nouveau`, `project-creation`, `frame-project-brief`, `template-recommendations`) n’est modifié ; exécuter les tests `template-recommendation`/project-bundle existants ; vérifier que `ProjectSpec.project.orientation` n’est pas altéré.
- **Livrable** : création IA et bundles inchangés.

#### A016 — Documentation
- **Fichiers** : `skills/onirtech-project-bundle/SKILL.md` (ou skill projet manuel), `docs/adr/0211-...` statut si accepté, éventuelle doc projet.
- **Éléments** : documenter `projectOrientation` persistée, `null` legacy, filtre par type, distinction avec `supportedUsecase`, absence d’inférence, compatibilité « Gérer ».
- **Livrable** : documentation alignée.

#### A017 — Gate principal
- **Commandes** : `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`.
- **Critère** : zéro erreur, suite complète verte, build OK.

#### A018 — Déploiement préprod et recette
- **Actions** :
  - déclencher Rapid Preprod sur `review/ui01-ui02` avec tests ciblés ;
  - vérifier migration `0198` et colonne `project_orientation` en base ;
  - créer en préprod un site, un assistant et un projet observabilité, vérifier la colonne persistée et les réponses API ;
  - vérifier « Gérer » restitue l’expérience et que le filtre liste retourne les projets par type + « Non classés » ;
  - vérifier santé `{"ok":true}`.
- **Livrable** : recette préprod validée.

---

## Critères de sortie

- [ ] `chat_links.project_orientation` existe, nullable, contrainte enum, sans backfill.
- [ ] Création manuelle envoie et persiste `website | assistant | business-monitoring` ; API legacy/création libre = `null`.
- [ ] « Gérer » utilise l’orientation persistée ; `null` conserve l’expérience générique.
- [ ] La liste filtre par site / assistant IA / observabilité / non classés sans inférence.
- [ ] Changer de template ou perdre la compatibilité n’écrase jamais l’orientation.
- [ ] `supportedUsecase`, `aiEnabled`, contrats template, création IA et bundles existants restent compatibles.
- [ ] Tests, typecheck, lint, build et recette préprod sont verts.
