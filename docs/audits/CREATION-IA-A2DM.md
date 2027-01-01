# Création IA — Stabilisation A2DM (ADR-0198, missions A→D)

- Base initiale : `b476d61c` (branche `review/ui01-ui02`).
- Head livré (hors présent document) : `b6c38895` + `docs` final.
  - A contrat/causes : `6cf4720c`
  - B template/couverture : `bc31a71c`
  - C reprise/journal (migration 0196) : `532c6b11`
  - D réparation ciblée/politique d'arrêt : `ccaabaf6`
  - correctif régression ambiguïté modèle réutilisé : `b6c38895`
- Aucun push, déploiement, publication, appel DeepSeek, accès préproduction ni campagne Playwright.

## 1. Périmètre et séparation des preuves

### Fournisseur local déterministe (preuves exécutées)
Tous les tests d'intégration D3/R1 utilisent un serveur HTTP local déterministe
(`tests/integration/project-spec-generation-d3.test.ts`,
`tests/integration/project-r1-scenarios.test.ts`) et la base PostgreSQL locale
jetable `m05-pg` (`127.0.0.1:55461`). Les tokens indiqués sont ceux réellement
enregistrés par D1 (`ai_usage_events`) avec la réponse synthétique du serveur
local. Ce ne sont **pas** des mesures DeepSeek.

### Fournisseur externe (non exécuté)
Aucun appel fournisseur externe, aucune clé réelle, aucun budget monétaire réel.
Le journal A2DM fourni par le kit (18 appels, 315 579 tokens) est uniquement
rejoué comme **fixture de lecture historique** dans le test F8 (aucun appel IA
rejoué pour ce contrôle).

### Validation humaine (à faire par Rino)
Recette visuelle navigateur, appréciation métier du rendu Natural World 1.3.0
réel, validation préproduction et décisions commerciales restent hors mission.
Le manifeste local disponible est `tests/fixtures/natural-world-1.1.0.template.json` ;
Natural World 1.3.0 n'étant pas disponible localement, les fixtures A2DM sont
explicitement synthétiques (`tests/helpers/project-a2dm.ts`).

## 2. Une ligne par F

| F | Défaut avant | Test avant → après | Coût observé (fournisseur local + D1) | Limite / réserve | Commande de preuve | Commit |
|---|---|---|---|---|---|---|
| F1 Contrat de génération | Exemple de statuts avec tiret et sans `isDefault` ; deux refus payés | `tests/project-spec-contract.test.ts` : 7 variantes natives identiques ; test prompt/contrat rouge avant correction puis vert. `F1` D3 : exemple extrait du corps HTTP réel validé par `parseProjectSpecGenerationDraft` | 1 tentative, 100 tokens mesurés D1 (fixture F1) | Validateur natif inchangé ; pas de remplacement de `default` ni d'attribution auto | `npx vitest run tests/project-spec-contract.test.ts` + intégration D3 `-t "F1"` | `6cf4720c` |
| F2 Cause racine / dépendants | Modèle invalide écarté, source et binding accusés à tort | `tests/project-spec-diagnostics.test.ts` 4 cas ; `F2` D3 : cause `status_default_missing` chemin `/models/0/statuses`, dépendants suspendus, correction d'un seul statut sans toucher source/galerie | 2 tentatives, 160 tokens mesurés (80+80) | Un modèle jamais déclaré reste bloquant ; diagnostics historiques simples lisibles | `npx vitest run tests/project-spec-diagnostics.test.ts tests/project-ai-repair.test.ts` + D3 `-t "F2"` | `6cf4720c` |
| F6 Template et couverture | Contexte contrat réduit, `data` assimilée à collecte, compteurs trompeurs | `tests/project-spec-coverage.test.ts` + A2DM D3/R1 : contexte complet (contrats/collection/champs requis/params), catalogue compilé, sessions via vue liée, demande synthétique réellement enregistrée via service natif ; template sans formulaire = `template_form_missing`, 1 appel | Positif 1 appel 140 tokens ; négatif 1 appel 90 tokens (mesurés D1) | Administration non représentée = signalée non prouvée ; aucune installation/activation implicite ; Natural World 1.3.0 non testé réellement | `npx vitest run tests/project-spec-coverage.test.ts` + intégration D3 `-t "F6"` et R1 `-t "A2DM"` | `bc31a71c` |
| F3 Brouillon privé vs extrait | `boundedRepairExcerpt` coupait à 12 000 caractères et servait de base de correction | `tests/project-spec-recovery.test.ts` + `F3` D3 : champ après 12 000 présent dans l'entrée du correcteur et dans la fusion ; JSON incomplet ne remplace jamais le candidat ; marqueur privé absent de l'export | 2 tentatives, 180 tokens mesurés (90+90) | `boundedRepairExcerpt` conservé pour présentation expurgée uniquement ; durée de vie brouillon ci-dessous | `npx vitest run tests/project-spec-recovery.test.ts` + D3 `-t "F3"` | `532c6b11` |
| F5 Meilleur candidat | `continue` sautait la sauvegarde ; échec ultérieur laissait `result=null` | `F5` D3 : 4 modèles conservés après échec puis redémarrage des dépendances ; relance concurrente = 1 appel acheté ; mauvais écrivain/tour refusé ; autre acteur/tenant isolé | Reprise : 2 appels/120 tokens en échec initial puis 1 appel/100 tokens après redémarrage ; concurrent retry 1 appel/90 tokens | Aucun brouillon partiel ne passe au plan/commit ; reprise `completed` seulement non exécutable et non utilisée | D3 `-t "F5"` + `tests/project-spec-recovery.test.ts` | `532c6b11` |
| F8 Corrélation et journal | 16 usages composition, 3 diagnostics, aucune corrélation fiable ; fuite potentielle de sorties brutes | Fixture historique PostgreSQL 2 cadrages + 16 compositions : 315 579 tokens, 292 509 composition, dernier tour 62 252, 3 diagnostics, 13 sans diagnostic détaillé ; export expurgé (marqueur absent), `eventsIncomplete` calculé après limite 500, contrôle d'accès journal | Fixture de lecture uniquement : 18 usages historiques, 0 appel IA rejoué ; nouveau parcours F1 : 1 usage corrélé 1 fois | Corrélation historique sans identifiants = inconnue explicite ; pas de réécriture des traces passées | `tests/project-creation-timeline.test.ts` + D3 `-t "F8"` | `532c6b11` |
| F4 Réparation ciblée | Correction d'un statut redemandait tout le site (risque de dérive) | `tests/project-spec-repair.test.ts` + `F4` D3 : statut puis galerie sur 3 appels dont 2 ciblés, palette/textes/modèles intacts ; édition hors périmètre refusée, comptabilisée, état antérieur intact | 3 appels, 160 tokens mesurés (80+40+40) ; cas rejeté 2 appels/120 tokens | Fournisseur simulé strict ; pas d'économie monétaire réelle annoncée | `npx vitest run tests/project-spec-repair.test.ts` + D3 `-t "F4"` | `ccaabaf6` |
| F7 Troncature/contrat/progrès | `finishReason` perdu par l'adaptateur, relances répétitives, plafond 10 000 substituté | `tests/project-spec-retry-policy.test.ts` + `F7` D3 : longueur = arrêt immédiat 1 appel ; plafond sans motif JSON invalide = incertitude 1 appel ; JSON valide au plafond + fin normale = validation normale 1 appel | Longueur 1 appel/12 060 tokens ; incertain 1 appel/12 100 tokens ; valide au plafond 1 appel/12 100 tokens (mesurés D1) | Budget réels fournisseur non testés ; coût monétaire non inventé | `npx vitest run tests/project-spec-retry-policy.test.ts` + D3 `-t "F7"` | `ccaabaf6` |

## 3. Comparatif synthétique avant/après sur la même fixture

Fixture synthétique identique : template `measure-d3` (contrat `gallery`,
statuts manquants + galerie manquante), fournisseur HTTP local déterministe qui
refuse une régénération complète redemandant la présentation/la palette et
répond aux commandes ciblées. Mesures constatées uniquement (script
`/tmp/opencode/measure-a2dm.cjs`, JSON archives) :

| Mesure constatée | Avant `b476d61c` | Après `6aa41542` |
|---|---:|---:|
| Appels fournisseur (`calls`) | 2 | 3 |
| Appels D1 (`ai_usage_events`, phase spec) | 2 | 3 |
| Octets requêtes envoyées (JSON HTTP corps) | 16 902 | 15 394 |
| Octets réponses reçues | 1 677 | 2 387 |
| Consommation D1 (tokens mesurés serveur local) | 100 (1er appel ; 2e incertain) | 180 (100 + 40 + 40) |
| Tentative conservée (working_state) | non (colonne absente avant C) | non à la fin valide (supprimé) ; conservée tant que bloqué (prouvé F5) |
| Causes restantes | `ai_uncertain · $` (échec)` | aucune |
| État génération | `failed` | `completed` |
| Statut résultat | aucun | `spec_valid` |
| Projets créés | 0 | 0 (aucun commit dans ce comparatif) |

Interprétation mesurée : sur ce simulateur, l'après est le seul à produire un
`spec_valid` en conservant les parties valides ; il utilise 3 appels ciblés
(180 tokens simulés) contre un échec après 2 appels (100 tokens simulés +
tentative incertaine). Aucune extrapolation monétaire ni taux de réussite réel
n'est tiré de ce simulateur.

## 4. Durée de vie et suppression du brouillon privé (F5)

`project_spec_generations.working_state` (jsonb borné ≤ 512 Kio, versionné) est
privé au trio organisation/acteur/session/empreinte et n'est jamais exporté
brut. Il est remplacé sous garde propriétaire/tour, conservé lors d'un échec
ou résultat bloqué pour une reprise explicite, et **supprimé** (`working_state =
NULL`) lorsque `complete` persiste un résultat `spec_valid`. Une reprise d'un
`completed` non exécutable est refusée s'il est déjà lié à un projet créé ; le
résultat bloqué précédent est déplacé dans `previous_result`. La purge des
parcours existants s'applique à la ligne `project_spec_generations` complète ;
aucune donnée n'est copiée en télémétrie.

## 5. Commandes de reprise

```bash
# Tests ciblés unitaires (12 fichiers, 106 tests)
npm test -- tests/project-spec-contract.test.ts tests/project-spec-diagnostics.test.ts \
  tests/project-spec-coverage.test.ts tests/project-spec-recovery.test.ts \
  tests/project-spec-repair.test.ts tests/project-spec-retry-policy.test.ts \
  tests/project-ai-repair.test.ts tests/project-creation-capabilities.test.ts \
  tests/project-creation-timeline.test.ts tests/project-timeline-render.test.ts \
  tests/project-creation-orchestrator-guards.test.ts tests/project-bundle-contract.test.ts
npm run typecheck && npm run lint && npm test && npm run build
git diff --check b476d61c HEAD

# Intégrations PostgreSQL (bases jetables locales, séquentielles)
TEST_DATABASE_URL="postgresql://postgres:test@127.0.0.1:55461/onir_ui05_d1_test" \
  ONIR_UI05_D1_ALLOW_RESET=1 npx vitest run --config vitest.integration.config.mts \
  tests/integration/project-ai-execution-d1.test.ts
TEST_DATABASE_URL="postgresql://postgres:test@127.0.0.1:55461/onir_ui05_d2_test" \
  ONIR_UI05_D2_ALLOW_RESET=1 npx vitest run --config vitest.integration.config.mts \
  tests/integration/project-brief-framing.test.ts
TEST_DATABASE_URL="postgresql://postgres:test@127.0.0.1:55461/onir_ui05_d3_test" \
  ONIR_UI05_D3_ALLOW_RESET=1 npx vitest run --config vitest.integration.config.mts \
  tests/integration/project-spec-generation-d3.test.ts
TEST_DATABASE_URL="postgresql://postgres:test@127.0.0.1:55461/onir_ui05_r1_test" \
  ONIR_UI05_R1_ALLOW_RESET=1 npx vitest run --config vitest.integration.config.mts \
  tests/integration/project-r1-scenarios.test.ts
```

Résultats consolidés exécutés : 343 fichiers / 2412 tests unitaires verts,
D1 14/14, D2 13/13, D3 25/25, R1 16/16, typecheck vert, lint vert (warnings
hérités), build vert, migration 0196 validée sur base neuve et sur copie 0195
avec lignes historiques (RLS et privilèges `onir_app` conservés), aucun
`git diff --check` en erreur.
