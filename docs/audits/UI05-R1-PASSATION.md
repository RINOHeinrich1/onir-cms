# UI05 R1 — Fiche de passation R2/R3

- Base de départ : `17c73f0d` — branche `review/ui01-ui02`.
- Objet : moteur de composition finalisé de bout en bout (cadrage → décisions
  confirmées → composition D3 → ProjectSpec v1 → résolution native → plan →
  provisioning local inactif), sans nouvelle UI ni endpoint public.
- Documents de référence : `docs/adr/0198-composition-creation-projets-ia.md`,
  `docs/audits/UI05-D3-COVERAGE-MATRIX.md`, `docs/audits/UI05-A-audit-adr-0198.md`.

## 1. Services et points d'entrée internes

| Étape | Service / fonction | Rôle |
|---|---|---|
| Inventaire autorisé | `loadProjectAuthorizedInventory(actor, deps)` (`src/application/use-cases/project-bundle/project-framing-inventory.ts`) | Charge templates, modèles (+ versions, champs, statuts, retrieval, ownership/scope), vues, connaissances et médias autorisés. Expose des refs opaques `res_<kind>_<hash>` ; les définitions natives restent serveur. |
| Cadrage D2 | `frameProjectBrief(deps, actor, input)` + `confirmProjectCreationRevision` + `answerProjectCreationQuestion` + `selectProjectCreationOption` | Flux révision autoritaire ; questions clarifications complètes FR/MG, décisions confirmées, `acceptedDeferred` pour `partial`, `unsupported` refusé, CAS `expectedRevision`. |
| Composition D3 | `generateProjectSpec(deps, actor, input)` (`src/application/use-cases/project-bundle/generate-project-spec.ts`) | Consomme uniquement une révision confirmée courante ; compose le `ProjectSpec` brouillon et calcule `specValid`/`coverage`/diagnostics/preview. |
| Résolution réutilisation | `resolveProjectDraftResources(draft, inventory)` (`project-draft-resources.ts`) | Résout les refs opaques de `reuse` (modèles/connaissances/médias), charge les définitions natives, réécrit les alias logiques, préserve ownership/scope/ACL ; refuse explicitement la réutilisation de vue native. |
| Parsing brouillon D3 | `parseProjectSpecGenerationDraft(raw, context)` (`src/domain/project-bundle/spec-generation.ts`) | Valide le contrat interne de composition : metadata/project (dont `ai`, `channels`, `templateParams`, `privacy`), modèles (statuts, relations `ficheKey`, retrieval), `reuse`, sources, vues DSL (joins/paramètres/runtimeDefaults/visualisation), `ficheBindings`. |
| Résolution native C | `previewProjectResolution(...)`, `resolveProjectFinalPlan(...)`, `inspectProjectOperational(...)` (`src/application/use-cases/project-bundle/`) | Valide le bundle `onir.project-bundle` v1 via schémas/résolveurs natifs ; produit décisions, plan final, reçu de confirmation. |
| Provisioning | `commitFinalProjectPlan(pool, actor, session, input, options)` (`src/infrastructure/project-bundle/commit-final-plan.ts`) et `materializeProjectFinalPlanInTransaction` | Transaction PostgreSQL réelle, écritures natives, rollback atomique, rejeu idempotent (`idempotencyKey`), projet créé inactif. |
| Adapter corrigé | `materialize-project-final-plan.ts` : `remapViewPlan`/définitions de paramètres | Préserve joins/orderBy/limit/parameters du plan de vue et valide les paramètres d'attachement depuis les définitions compilées de la vue (`view.definition`) au lieu d'une mauvaise profondeur `plan.parameters`. |
| Composition D3 → DB | Tables `project_creation_revisions`, `project_brief_framings`, `project_spec_generations` (migrations 0188/0189) | RLS tenant, CAS, provenance, hash de réponse, rejeu, comptabilisation D1. |

Aucun point d'entrée HTTP public n'est ajouté. Les tests utilisent les services
internes et la base PostgreSQL réelle avec le rôle runtime `onir_app`
NOBYPASSRLS.

## 2. Contrats utilisables

### 2.1 Contrat portable inchangé
- `onir.project-bundle` v1 / `ProjectSpec` v1 et `parseProjectBundle` **inchangés**
  (aucune évolution incompatible soumise/nécessaire pour R1).
- Le provisioner, les résolveurs, `finalPlanCoverage` et les validateurs natifs
  restent les autorités de validation/matérialisation.

### 2.2 Contrat interne D3 enrichi (brouillon sémantique, non portable)
- `ProjectSpecGenerationDraft` accepte désormais en plus :
  - `project.ai`: `{mode:"inherit"}` ou `{mode:"preferred", preset, model, required, providerLabel?}` ;
  - `project.channels`: `page`/`widget` `{enabled, theme?, widgetConfig?}` ;
  - `reuse`: `[{resourceRef: res_..., kind: "model"|"business_view"|"knowledge"|"media", key, role?}]` ;
  - modèles : `statuses` natifs, relations `fiche`/`tableau_de_fiches` via `ficheKey`, `retrieval` explicite ou défaut natif résolu serveur ;
  - vues : `parameters`, `runtimeDefaults`, `joins`, `orderBy`, `limit`, `visualization`, binding business_view.
- `ProjectFramingDraft` (D2) accepte toujours le contrat complet ; les réponses
  libres produisent un nouveau brouillon complet avec diff `changes` et
  provenance ; aucune heuristique sémantique.
- Références opaques : `projectResourceRef(org, kind, nativeId)` (models,
  model_version, view, knowledge, media). Les templates conservent leur identité
  catalogue (publisher/key/version) nécessaire à la sélection ; aucune UUID
  locale ni clé native de modèle/vue n'est envoyée au LLM.

## 3. Scénarios qualifiés en local (procédure reproductible)

Test : `tests/integration/project-r1-scenarios.test.ts` (PostgreSQL réel jetable
`onir_ui05_r1_test`, runtime `onir_app` NOBYPASSRLS, fournisseur IA HTTP
déterministe local, aucun appel DeepSeek réel).

Variables : `TEST_DATABASE_URL=postgres://.../onir_ui05_r1_test`,
`ONIR_UI05_R1_ALLOW_RESET=1`.

Commande :
`npx vitest run --config vitest.integration.config.mts tests/integration/project-r1-scenarios.test.ts`

Parcours vérifié pour chaque scénario : `frameProjectBrief` → confirmation
révision → `generateProjectSpec` (`spec_valid`) → `resolveProjectFinalPlan`
(décisions/plan/reçu) → `commitFinalProjectPlan` → vérifications SQL des lignes
réellement créées (projet inactif, canaux, modèles, binding, vue, attachement,
données conservées). Rejeu/rollback natif couverts par les tests D1/D2/D3 et le
commit existant ; aucun arrêt à `specValid=true`.

- **S1 Boutique** : modèle Produits existant réutilisé (un seul modèle, fiches et
  instructions natives préservées), Commandes `owner` créées, Profil `shared`
  (scope par défaut `none`), page `registered` approbation+2FA, binding
  `fiche_model` publié. Vérifie absence de doublon et isolation par organisation
  (les requêtes sont tenant-scopées).
- **S2 Assistant d'entreprise** : modèle existant réutilisé par référence
  opaque, source `dataSources.models` activée, fiche et instructions natives
  conservées ; provider/modèle IA préféré lié ; création inactive.
- **S3 Observabilité** : modèles Clients/Ventes liés (`ficheKey` + `subFiches`),
  statuts persistés, vue DSL avec filtre dynamique `paramètre statut`,
  visualisation bar, attachement + binding business_view ; SQL compilé stocké,
  attachement/binding natifs créés, fiche de test cohérente.
- **S4 Projet hybride** : canaux page (`anonymous`) et widget (`anonymous`)
  actifs simultanément sur le même template et le même modèle Support partagé ;
  templateParams `title` appliqué ; aucune duplication de modèle.

Non-régression exécutée : D1 (14), D2 (13), D3 (16), suite unitaire complète,
lint/typecheck/build. Aucun nouvel appel DeepSeek réel.

## 4. Limites et fonctionnalités différées (arbitrage produit)

1. **Webhooks désactivés + slots de secrets** : non composés par D3 dans R1 ;
   la chaîne native existe (`previewWebhooks`, `create_webhook_disabled`,
   `defer_secret_value`) mais le contrat D3 devra interdire toute invention de
   destination/secret et valider les mappings par les schémas natifs.
2. **Assets et données synthétiques** : non composés par D3 ; `assets`/`records`
   restent matérialisables par la chaîne native avec bytes fournis explicitement.
   Toute donnée synthétique devra être encadrée par une politique produit.
3. **Réutilisation de vue native** : inventaire expose `res_view_*`, mais D3 la
   refuse explicitement (`Réutilisation de vue native non supportée par D3`) ;
   nécessite un adaptateur plan natif → ProjectSpec contrôlé.
4. **Sources legacy** (`connaissances`/`medias`/`modelSources` hors
   `dataSources.models`) : représentables partiellement, non composées au-delà
   de la réutilisation des modèles connaissances/photos/liens.
5. **Notifications**, générateur de templates, nouvelle UI, endpoint public,
   D4, publication/déploiement : hors périmètre, non implémentés.
6. **Réserves S3 conservées** : PUT distant tardif après nettoyage ;
   monopolisation des candidats du worker de récupération (traitement séparé).
7. **Templates** : identité catalogue visible pour sélection ; modèles/versions/
   vues/connaissances/médias sont opaques côté LLM. Le package physique reste
   fourni/vérifié par la chaîne native, jamais inventé par D3.
