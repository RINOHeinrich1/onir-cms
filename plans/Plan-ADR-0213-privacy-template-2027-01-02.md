# Plan atomique ADR-0213 — Privacy gérée par le template en mode anonyme

- **Date** : 2027-01-02
- **Base** : branche `review/ui01-ui02`, commit `4026c388` (ADR-0213)
- **ADR** : `docs/adr/0213-privacy-geree-par-template-mode-anonyme.md`
- **ObjET** : permettre aux templates déclarant `privacy` d’afficher leurs propres documents de confidentialité et de recueillir le consentement en mode anonyme, y compris avec `aiEnabled=true`, sans `ContactGate` générique, tout en conservant la vérification serveur du consentement.
- **Hors périmètre** : liens legacy sans template, création IA, refonte du stockage des politiques, nouveaux documents légaux pour Immersive.

## Principes

1. `capabilities` du manifeste gagne `privacy` ; un template sans `privacy` garde le portail générique actuel.
2. `ctx.consent` reste fourni par l’hôte ; le template rend son propre document (`legal_pages` ou lien).
3. Le consentement est explicite : `ctx.state.privacyAccepted` + `ctx.actions.acceptPrivacy(accepted)`.
4. L’hôte ne transmet `consentement: true` à `/api/chat/session` que si l’utilisateur a accepté ; le serveur reste l’autorité.
5. Aucun verrouillage de fonctionnalité, aucune donnée légale codée en dur dans le cœur.

## Tableau de synthèse

| ID | Action | Élément | Fichier |
|---|---|---|---|
| A001 | Ajouter capacité `privacy` | `TemplateCapability` core + SDK | `src/domain/template-contract.ts`, `packages/template-sdk/src/types.ts` |
| A002 | Typer l’état/action de consentement | `state.privacyAccepted`, `acceptPrivacy(accepted)` | `src/domain/template-contract.ts`, `packages/template-sdk/src/types.ts` |
| A003 | Parser/iframer l’action | `acceptPrivacy` dans parseur + pont iframe | `src/domain/template-contract.ts`, `src/domain/iframe-frame.ts` |
| A004 | État/action dans `TemplateHost` | state `privacyAccepted`, ref, `acceptPrivacy` | `src/components/templates/TemplateHost.tsx` |
| A005 | Envoyer consentement à la session | `ensureConversation` envoie `consentement` seulement si accepté | `src/components/templates/TemplateHost.tsx` |
| A006 | Bypass portail générique | `AnonymousTemplatePortal` : `privacy` => montage direct | `src/components/templates/AnonymousTemplatePortal.tsx` |
| A007 | Fallback préservé | sans `privacy` ou `aiEnabled=false` comportement actuel | même fichier + page `/l/[token]` |
| A008 | Mock SDK | `acceptPrivacy` + `privacyAccepted` dans `createMockContext` | `packages/template-sdk/src/testing/create-mock-context.ts` |
| A009 | Wrappers React/Vue | exposer `acceptPrivacy` | `packages/template-sdk/src/vue/use-template.ts`, React si proxy |
| A010 | Tests core contexte/action/SDK | parse/iframe/mock/types | tests template-contract/iframe/SDK |
| A011 | Tests portail/consentement | privacy bypass ContactGate, session consentement true/false, fallback | nouveaux tests/TemplateHost render |
| A012 | Natural World `privacy` | capacité + UI consentement/legal en chat anonyme | `/tmp/opencode/natural-world-template/src/manifest.mjs`, `src/ui.js` |
| A013 | Natural World tests/version/package | `1.8.0`, tests privacy avec `aiEnabled=true` | manifest/package/tests, rebuild/pack |
| A014 | Nutri Editorial `privacy` | capacité + UI consentement/legal en chat anonyme | `/tmp/opencode/nutri-src/config/manifest-base.json`, `src/index.js` |
| A015 | Nutri Editorial tests/version/package | `2.0.0`, tests consentement | generator/package/tests/validate |
| A016 | Skills & docs | documenter `privacy`, `acceptPrivacy`, fallback | skills/template SDK, norme-v1, README SDK |
| A017 | Immersive inchangé | pas de `privacy` tant que pas de legal pages | pas de modif métier |
| A018 | Gate principal | typecheck/lint/tests/build | onir-cms |
| A019 | Gate SDK/templates | verify SDK, tests Immersive, Natural, Nutri | dépôts |
| A020 | Push/import/déploiement | versions Natural/Nutri importées, préprod déployée | préprod |

## Détail des étapes atomiques

### Bloc 1 — Contrat et SDK

#### A001 — Capacité `privacy`
- **Fichiers** : `src/domain/template-contract.ts`, `packages/template-sdk/src/types.ts`.
- **Éléments** : ajouter `"privacy"` à l’union `TemplateCapability` ; vérifier la validation du manifeste (`validateTemplateManifest`) pour l’accepter sans autre changement ; aucun effet runtime automatique hormis le bypass portail.
- **Livrable** : manifeste avec `capabilities: [..., "privacy"]` valide.

#### A002 — État et action de consentement
- **Fichiers** : mêmes fichiers + `TemplateContextPayload`, `TemplateActions`.
- **Éléments** :
  - `state.privacyAccepted: boolean` (optionnel dans le type, toujours fourni par l’hôte : `false` par défaut) ;
  - `actions.acceptPrivacy(accepted: boolean): Promise<void>` ou action hôte typée ;
  - documenter que le template doit l’appeler après un contrôle explicite.
- **Livrable** : types core/SDK compilent.

#### A003 — Parseur et pont iframe
- **Fichiers** : `src/domain/template-contract.ts`, `src/domain/iframe-frame.ts`.
- **Éléments** : ajouter `{ action: "acceptPrivacy"; payload: { accepted: boolean } }` au parseur (accepter uniquement booléen strict) ; exposer `actions.acceptPrivacy` dans le pont iframe.
- **Livrable** : action disponible pour web-component et iframe.

#### A004/A005 — `TemplateHost`
- **Fichier** : `src/components/templates/TemplateHost.tsx`.
- **Éléments** :
  - état `privacyAccepted` initialisé à `false` (ou `baseContext.state.privacyAccepted === true`) + ref synchronisée ;
  - action `acceptPrivacy(accepted)` met à jour état + ref ; exposer `privacyAccepted` dans le contexte live (`state.privacyAccepted`) ;
  - `ensureConversation` : inclure `consentement: privacyAcceptedRef.current === true` dans le POST `/api/chat/session` lorsque la politique est requise (et ne jamais forcer true) ;
  - si `acceptPrivacy(false)` → ref false ;
  - ne pas modifier le comportement des templates sans `privacy` (portail générique gère la session).
- **Livrable** : session anonyme créée avec consentement explicite seulement.

#### A006/A007 — `AnonymousTemplatePortal`
- **Fichier** : `src/components/templates/AnonymousTemplatePortal.tsx`.
- **Éléments** :
  - condition du portail générique : `confidentialite !== null && conversationId === null && baseContext.aiEnabled !== false && !template.capabilities.includes("privacy")` ;
  - si `privacy` déclaré : monter directement `TemplateHost` avec `baseContext` et `consent` (déjà dans le contexte), pas de `ContactGate` ;
  - conserver le fallback pour template sans `privacy` et pour `aiEnabled=false` (déjà bypassé) ;
  - page `/l/[token]` passe le bon `phase` (`chat` pour anonyme) et ne crée pas de session en amont.
- **Livrable** : template privacy jamais masqué par l’écran générique.

#### A008/A009 — SDK mock et wrappers
- **Fichiers** : `packages/template-sdk/src/testing/create-mock-context.ts`, `src/vue/use-template.ts`, proxy React si présent.
- **Éléments** : `acceptPrivacy: async () => undefined`, `state.privacyAccepted: false` ; proxy expose `acceptPrivacy`.
- **Livrable** : SDK outillé pour tester le consentement.

#### A010 — Tests contrat/SDK
- **Fichiers** : `tests/template-contract.test.ts`, `tests/iframe-frame.test.ts`, `packages/template-sdk/tests/**`.
- **Cas** : parse `acceptPrivacy` booléen strict, refus non booléen ; capability `privacy` validée ; mock expose action/état ; pas de régression `submitFiche`/`acceptPrivacy`.

### Bloc 2 — Portail et hôte (tests)

#### A011 — Tests consentement/session
- **Fichiers** : nouveaux tests portail/TemplateHost ou tests render existants.
- **Cas** :
  - template `capabilities:["privacy"]` + politique + `aiEnabled=true` ⇒ pas de `ContactGate`, `TemplateHost` monté ;
  - template sans `privacy` + politique + `aiEnabled=true` ⇒ `ContactGate` générique conservé ;
  - site `aiEnabled=false` ⇒ pas de `ContactGate` (déjà) ;
  - `acceptPrivacy(true)` puis envoi ⇒ POST `/api/chat/session` contient `consentement:true` ;
  - refus → `consentement` absent/false et le serveur refuse (test use case existant) ;
  - `ctx.state.privacyAccepted` reflète l’action.
- **Livrable** : tests verts.

### Bloc 3 — Templates pilotes

#### A012/A013 — Natural World `privacy`
- **Fichiers** : `/tmp/opencode/natural-world-template/src/manifest.mjs`, `src/ui.js`, `package.json`, tests, `onirtech.template.json`.
- **Éléments** :
  - ajouter `privacy` aux capabilities ; version `1.8.0` ;
  - dans le chat anonyme, si `ctx.consent !== null`, afficher un contrôle explicite d’acceptation et le lien/document légal interne (`legal_pages` publié ou `ctx.consent.texte/lien`) ; appeler `ctx.actions.acceptPrivacy(checked)` ;
  - ne pas afficher le chat/send sans acceptation (ou désactiver avec message) ; si `ctx.state.privacyAccepted` déjà true, refléter l’état ;
  - conserver le formulaire direct et `aiEnabled=false` fonctionnels ; tests `privacy` true/false, version/build/pack.
- **Livrable** : Natural World `1.8.0` valide.

#### A014/A015 — Nutri Editorial `privacy`
- **Fichiers** : `/tmp/opencode/nutri-src/config/manifest-base.json`, `tools/generate_manifest.py`, `src/index.js`, `package.json`, `tools/validate_local.py`, tests.
- **Éléments** : `privacy` capability, version `2.0.0` ; dans le chat anonyme (`phase === "identity"`/chat), afficher consentement/lien légal existant et appeler `ctx.actions.acceptPrivacy(checked)` ; bloquer l’envoi tant que non accepté si `ctx.consent` ; préserver `aiEnabled=false` masquage chat ; tests/build/validate/pack.
- **Livrable** : Nutri `2.0.0` valide.

#### A016 — Skills et documentation
- **Fichiers** : `skills/onirtech-template-sdk/SKILL.md`, `docs/templates-visuels/norme-v1.md`, `packages/template-sdk/README.md`.
- **Éléments** :
  - documenter `capabilities: ["privacy"]`, `ctx.state.privacyAccepted`, `ctx.actions.acceptPrivacy(accepted)` ;
  - règles : rendre sa politique, contrôle explicite accessible, appeler l’action, ne pas envoyer avant acceptation, le serveur reste autoritaire ;
  - expliquer le fallback `ContactGate` pour les templates sans `privacy` et les liens legacy.
- **Livrable** : docs/skill à jour.

#### A017 — Immersive
- **Action** : ne pas ajouter `privacy` (pas de documents légaux personnalisés) ; conserver le fallback portail générique. Aucun changement de version.

### Bloc 4 — Vérifications et publication

#### A018 — Gate principal
- **Commandes** : `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`.

#### A019 — Gate SDK/templates
- **Commandes** : `npm run verify --prefix packages/template-sdk`, `npm run smoke --prefix packages/create-onirtech-template`, tests/build/validate/pack Natural World et Nutri, `npm run test:immersive --prefix template-kit`.

#### A020 — Push, import préprod et recette
- **Actions** : pousser Natural World `1.8.0` et Nutri `2.0.0`, importer les archives, déployer `review/ui01-ui02`, vérifier :
  - `/l/<token>` avec template privacy + politique + `aiEnabled=true` n’affiche plus `ContactGate` ;
  - le template affiche son document/consentement et la session n’est créée qu’après acceptation ;
  - template sans `privacy` conserve le portail générique ;
  - health OK.
- **Livrable** : recette préprod.

## Critères de sortie

- [ ] Un template `privacy` n’est plus masqué par `ContactGate` en anonyme, même avec `aiEnabled=true`.
- [ ] `ctx.state.privacyAccepted` et `acceptPrivacy` sont typés, mockés, documentés.
- [ ] `consentement:true` n’est envoyé qu’après acceptation ; le serveur refuse toujours sans consentement.
- [ ] Natural World `1.8.0` et Nutri `2.0.0` déclarent `privacy` et rendent leur consentement/document.
- [ ] Les templates sans `privacy` et les liens legacy gardent le comportement actuel.
- [ ] Tests, typecheck, lint, build, SDK verify et recette préprod verts.
