# UI05 R2 — Fiche de passation R3

- Base : `5b665361` — branche `review/ui01-ui02`.
- Objet : intégration backoffice du moteur de création IA (orchestrateur
  applicatif, API authentifiées `/api/project-creations`, assistant simple en
  rendu natif, provenance serveur de réutilisation revalidée au commit,
  parcours UI 3 étapes).
- Références : `docs/adr/0198-composition-creation-projets-ia.md`,
  `docs/audits/UI05-R1-PASSATION.md`, `docs/audits/UI05-D3-COVERAGE-MATRIX.md`.

## 1. Points d'entrée et responsabilités des couches

| Couche | Fichier / service | Responsabilité |
|---|---|---|
| Domaine | `spec-generation.ts`, `reuse-provenance.ts`, `creation-revision.ts` | Contrat interne de brouillon D3 (statuts, relations, retrieval, reuse, channels, ai, vues), empreinte serveur de réutilisation, révisions. |
| Application — orchestration | `src/application/use-cases/project-creation/project-creation-orchestrator.ts` | Unique orchestrateur : création/reprise, réponses/choix, confirmation de révision, composition, résolution, commit. Ne contient aucun accès SQL direct. |
| Application — ports | `project-creation-flow-store.ts` | Persistance du parcours, provenance de réutilisation, revalidation transactionnelle des faits de commit. |
| Application — moteur existant | `frameProjectBrief`, `answerProjectCreationQuestion`, `selectProjectCreationOption`, `confirmProjectCreationRevision`, `generateProjectSpec`, `resolveProjectFinalPlan`, `commitFinalProjectPlan` | Réutilisés sans reconstruction ; `generateProjectSpec` accepte le rendu natif sans `selectedTemplate`. |
| Infrastructure | `src/infrastructure/project-creation/container.ts`, `project-creation-flow-store.ts`, `commit-final-plan.ts`, `materialize-project-final-plan.ts` | Wiring, persistance PostgreSQL RLS, hook transactionnel `revalidateCommit`, commit `ai_creation` sans `links:import`. |
| HTTP | `src/app/api/project-creations/**/route.ts`, `src/app/api/_lib/project-creation-http.ts` | Adaptateurs minces : auth, permissions, corps borné, erreurs assainies ; aucune règle métier. |
| UI | `src/app/(fullscreen)/projets/nouveau/page.tsx`, `src/components/project-creation/ProjectCreationWizard.tsx` | Parcours 3 étapes A/B/C ; aucun JSON/DSL/hash/diagnostic interne ; `LinksTable` et `AssistantWidget` redirigent vers `/projets/nouveau`. |

### Endpoints (authentifiés, tenant/acteur-scopés)
- `POST /api/project-creations` : décrire le besoin (idempotence par header
  `idempotency-key`/`x-idempotency-key`, sinon hash serveur de la demande).
- `GET /api/project-creations/[id]` (et `GET ?parcours=`) : reprise/reload.
- `POST /api/project-creations/[id]/answers` : réponse libre D2 FR/MG (D1).
- `POST /api/project-creations/[id]/select` : choix structuré D2.
- `POST /api/project-creations/[id]/confirm-revision` : confirmation du cadrage
  (+ `acceptedDeferred` pour `partial`).
- `POST /api/project-creations/[id]/compose` : D3 avec rendu
  `{mode:"template",publisherId,key,version}` ou `{mode:"native"}`.
- `POST /api/project-creations/[id]/resolve` : résolution native C3 depuis la
  génération persistée ; `choices` pour résoudre les décisions restantes.
- `POST /api/project-creations/[id]/commit` : reconstruction du plan exact,
  reçu natif, commit transactionnel `ai_creation`, projet créé inactif.

## 2. Persistance (migration 0190)
- `project_creations` : parcours serveur (`id` = session de composition,
  `auth_session_id` distincte), demande, statut (`described` →
  `needs_clarification`/`revision_ready` → `confirmed` → `composed` →
  `choices_required`/`plan_ready` → `creating` → `created`/`failed`), révision
  id/numéro/digest, génération, rendu/template, planHash/basisHash, choix, clé
  d'idempotence de commit stable, projet. RLS tenant, index unique
  `(organization_id, actor_id, idempotency_key)`.
- `project_creation_reuse_provenance` : pour chaque ressource explicitement
  réutilisée (modèle/connaissance/média) : ref opaque, alias, ref portable,
  identité native, clé, version, empreinte, intention ; distincte du bundle
  portable ; RLS tenant.

## 3. Protections et concurrence
- Session d'authentification (`requireUser`) séparée de la session de
  composition ; toutes les opérations filtrent organisation + acteur ; RLS
  inchangée ; aucun rôle RBAC inventé.
- Aucun nouvel appel IA inutile : création idempotente ; reprise GET après
  reload/réponse perdue ; réponses D1 rejouées par hash ; sélections/reconfirmations
  sans IA ; composition réservée par génération canonique.
- Double clic commit : clé d'idempotence UUID stockée dans le parcours +
  contrainte native `project_final_plan_commits` ; un seul projet.
- `revalidateCommit` s'exécute dans la transaction SERIALIZABLE du commit et
  revérifie le parcours, la révision confirmée courante (id/numéro/digest) et
  chaque ressource réutilisée (`FOR SHARE`) avant matérialisation. Toute
  modification/suppression/remplacement lève un conflit et annule la transaction ;
  aucun fallback reuse→create ni élargissement ACL.
- Permissions : import externe = `bundle_import` ⇒ `links:import` requis ;
  IA = `ai_creation` ⇒ pas de `links:import`, permissions natives des opérations
  conservées. Le navigateur ne fournit ni bundle ni plan ni provenance.

## 4. Rendu natif / templates
- D2 expose les recommandations par états distincts ; pas d'installation
  implicite, pas de Starter imposé.
- `ProjectFramingResult.nativeRendering` (calculé serveur) indique si le rendu
  natif est disponible (page, sans contrat de template, capacités compatibles) ;
  l'UI l'affiche comme choix explicite.
- D3 sans `selectedTemplate` construit un `ProjectSpec` avec
  `templateRef=null`, sans dépendance template fictive ; un widget sans template
  reste bloqué (`widget_template_required`) et un contrat exigeant un template
  bloque le rendu natif (`native_rendering_contracts_unsupported`).

## 5. Tests et reproductibilité
- Services internes : `tests/integration/project-r1-scenarios.test.ts`
  (S1–S4 réels R1 + 2 tests R2 : assistant simple rendu natif → création réelle
  inactive ; ressource réutilisée modifiée → commit refusé, aucun projet créé,
  provenance persistée).
- Non-régression : D1/D2/D3/R1, suites commit C3, unitaires, lint, typecheck,
  build.
- Commande PostgreSQL réel :
  `TEST_DATABASE_URL=postgres://.../onir_ui05_r1_test ONIR_UI05_R1_ALLOW_RESET=1 npx vitest run --config vitest.integration.config.mts tests/integration/project-r1-scenarios.test.ts`
- **À compléter dans l'environnement de recette** : exécution Playwright
  Chromium réelle du nouveau parcours `/projets/nouveau` (login, provider IA
  local, template seedé) avec captures desktop/mobile clair/sombre ; le test
  d'entrée `tests/e2e/project-entry.spec.ts` attend désormais
  `/projets/nouveau`. Cette recette n'a pas été exécutée dans le conteneur de
  développement de ce lot (serveur Next+base jetable dédiés requis) : elle est
  déclarée BLOCKED dans le rapport R2, pas présentée comme PASS.

## 6. Limites / passation R3
- Capacités différées R1 conservées : webhooks/secrets, assets/données
  synthétiques, réutilisation de vue native, sources legacy hors
  `dataSources.models`, notifications, générateur de templates, UI publique/D4.
- Le wizard permet réponse libre, choix structurés, confirmation, choix de
  rendu/template, résolution des choix, récapitulatif et commit ; l'édition
  avancée d'une révision déjà confirmée se fait par « Réécrire mon besoin »
  (nouveau parcours) ou par les services internes de clarification/cadrage.
- Réserves S3 et BFCache conservées, traitées séparément. Aucun déploiement,
  aucune publication npm, aucun nouvel appel DeepSeek réel.

## 7. Correctif de continuité R2 (base b25d40ca)

Migration 0191 (arrêter les anciens writers R2 avant migration) : jeton d'état
opaque serveur `state_token`. Toutes les mutations consomment le jeton de
l'état effectivement affiché (`expectedState`), avec CAS dans le store.
Un jeton n'est ni un reçu ni une autorisation; l'authentification, les droits
natifs et la reconstruction du plan restent obligatoires. Après reconnexion,
la revue est reconstruite avec la session d'authentification courante; un
plan différent doit être revu et confirmé, sans nouvel appel IA.

La publication de la génération et de sa provenance se fait dans une seule
transaction. Le commit compare les preuves au jeu canonique de la génération,
refuse toute opération de création à la place d'une réutilisation déclarée et
verrouille/versionne le parcours et les faits natifs dans le commit natif.
Le callback interne de finalisation enregistre le résultat du parcours dans
la même transaction que le journal C3. Le statut `creating` n'est plus écrit
avant le commit. Le résultat est relu après interruption, sans nouveau débit.
0191 récupère les anciens résultats dont le journal correspond exactement;
un journal préexistant incohérent reste bloqué pour examen, jamais rejoué.

Les parcours inachevés sont listés côté serveur pour leur acteur/tenant, et
une préparation démarrée mais non terminée peut être reprise depuis le wizard.
Une sélection de rendu différente masque l'ancien récapitulatif; une
confirmation est désactivée dès que l'état change. Le lien de gestion de
l'activation cible la liste native `/liens`.

Tests ajoutés : garde des mutations obsolètes, refus sans état attendu,
retour d'un résultat déjà créé, et extension de la recette PostgreSQL
`project-r1-scenarios.test.ts` (reconnexion, concurrence, rollback après
finalisation, réponse perdue, provenance manquante). La recette Chromium
complète, les usages réels S1–S4 et les réserves S3/BFCache restent à qualifier.
Aucun déploiement, changement de RBAC/RLS, appel fournisseur réel ou
publication npm dans le correctif.

## 8. Harnais Playwright R2 — qualification fonctionnelle

- Harnais : `tests/e2e/project-creation-r2.spec.ts` ; runner reproductible :
  `scripts/run-r2-functional-e2e.sh` (PostgreSQL 16 jetable `onir_ui05_r1_test`,
  migration 0191, runtime Next `onir_app` non-owner/NOBYPASSRLS, Valkey 8,
  Next dev réel, authentification HTTP réelle, templates importés avec assets,
  fournisseur IA HTTP local déterministe ; seules les réponses fournisseur sont
  simulées).
- Exécution locale du runner : 5 tests PASS — S1 Boutique (réutilisation
  Produits sans doublon, Commandes owner, Profil shared, registered approbation
  + 2FA, binding fiche_model, activation), S2 Assistant (rendu natif
  templateRef=null sans Starter, modèle/source existants réutilisés, fiche
  conservée, relecture sans appel IA, activation), S3 Observabilité (Clients/
  Ventes liés, statuts, vue paramétrée, attachement/binding, exécution native
  réelle de la vue avec paramètre `statut=payee` et résultat exact Client A),
  S4 Hybride (canaux page+widget actifs, template/paramètres, modèle partagé,
  activation), Robustesse (état obsolète 409, réponse commit perdue puis reprise
  avec exactement un projet, aucun appel IA supplémentaire, isolation croisée,
  lecteur HTTP 403).
- Captures générées : étapes A/B/C S1 en desktop 1440 clair/sombre et mobile 390
  clair/sombre, plus résultats S1–S4 et robustesse (`E2E_R2_ARTIFACTS_DIR`).
- Différé / non revendiqué PASS : conversation publique S2 réellement exercée
  avec le fournisseur déterministe (les tours chat natifs n'ont pas été
  simulés par le handler local) et usage runtime complet de la page/widget S4
  après activation ; les créations, ressources, bindings et activations sont
  vérifiés en base et par API native.

## 9. R3 — Export/import portable (projecteur natif)

- Export `POST /api/links/[id]/export/project` : lit le graphe natif courant
  dans un snapshot `REPEATABLE READ READ ONLY` tenant via `withBundleReadSnapshot`
  et les repositories transactionnels (aucune dépendance à `project_creations`
  ni `project_spec_generations`).
- Réutilise les primitives historiques avec paramètres de mode explicites sans
  affaiblir V1 : `exportLinkDependencies` (`allowRegistered`), `exportConfigurationGraph`
  (`allowOwner`), `exportTemplateBindings` (`allowOwner`, modèles additionnels),
  projection des vues/attachements/bindings par identifiants natifs rattachés au
  lien (aucune résolution par titre), empreinte manifeste native
  (`packageManifestDigest`), options records/assets refusées sans support explicite.
- Import : `POST /api/project-bundles/commit` force `bundle_import` avec
  `commitFinalProjectPlan` ; plan/reçu via `/api/project-bundles/plan/final` ;
  aucune activation automatique, V1 standard inchangé (registered refusé).
- Qualifié PostgreSQL réel (`tests/integration/project-r1-scenarios.test.ts`, 4 tests
  `R3 —`) : export natif S1/S2/S3/S4 depuis projets créés hors tables R2 puis import
  réel dans un second tenant (template, owner/registered/profil, binding fiche,
  vues/attachements/bindings, canaux page+widget) ; export d'un projet importé ;
  export d'une vue renommée après création (état courant). Limites restantes :
  records shared/assets/packages non raccordés, UI import/export projet non
  branchée, projets manuels sans passage par D3/commit non testés séparément.
