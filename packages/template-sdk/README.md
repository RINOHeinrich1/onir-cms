# @onirtech/template-sdk

SDK TypeScript des **templates visuels ONIRTECH** (contrat `onirtech.template-host.v1`,
ADR-0024). Le SDK est **embarqué dans le bundle du template** : l'hôte ne sert aucun
runtime partagé (les templates sont isolés).

> **Version publiée : 0.5.0.** Les scaffolds ciblent `^0.5.0`. Le générateur
> `@onirtech/create-onirtech-template` 0.2.0 est publié sur npm et génère les trois
> stacks avec cette dépendance.

## Installation

```bash
npm install @onirtech/template-sdk@^0.5.0
```

`react`, `react-dom`, `vue` et `vite` sont des **peer dependencies optionnelles** :
installez uniquement celles de votre stack.

## Sous-chemins

| Sous-chemin | Exports | Stack |
| --- | --- | --- |
| `@onirtech/template-sdk` | `defineTemplate`, `h`, `param`, `hasCapability`, `defineManifest`, `TEMPLATE_HOST_PROTOCOL`, `CONTRACT_VERSION`, types | vanilla / TS |
| `@onirtech/template-sdk/react` | `defineReactTemplate`, `useTemplate`, types | React |
| `@onirtech/template-sdk/vue` | `defineVueTemplate`, `useTemplate`, types | Vue |
| `@onirtech/template-sdk/testing` | `createMockContext`, `mountTemplate` | tests |
| `@onirtech/template-sdk/vite` | `defineTemplateConfig` | React / Vue / TS |

## Démarrage rapide — vanilla (aucun build)

```js
// src/index.js
import { defineTemplate, h, param } from "@onirtech/template-sdk";
import { CSS } from "./styles.js"; // export const CSS = `...`

defineTemplate(
  "onirtech-template-aurora",
  (ctx) =>
    h(
      "section",
      {},
      h("h2", { text: param(ctx, "titre", "Discutons de votre projet") }),
      h("p", { text: "Bonjour " + ctx.brand.name }),
    ),
  { css: CSS },
);
```

`h(tag, props, ...children)` crée un nœud (`text` = texte, `onclick` = écouteur, le
reste = attributs) ; il n'injecte jamais de HTML depuis le contexte. En vanilla, les
styles sont une **chaîne** dans `src/styles.js` (constante `CSS`) : le stack n'a
aucun bundler pour importer un `.css` brut.

## Démarrage rapide — React

```jsx
// src/index.jsx
import css from "./styles.css?inline";
import { defineReactTemplate, useTemplate } from "@onirtech/template-sdk/react";
import { Aurora } from "./Aurora.jsx";

defineReactTemplate("onirtech-template-aurora", Aurora, { css });
```

```jsx
// src/Aurora.jsx
import { useTemplate } from "@onirtech/template-sdk/react";

export function Aurora() {
  const { phase, messages, params, actions } = useTemplate();
  // phase: "identity" | "otp" | "auth" | "chat" ; messages, params, capabilities, actions
}
```

`useTemplate()` renvoie `ctx`, `phase`, `messages`, `params`, `capabilities` et
`actions`, avec re-render à chaque nouvelle assignation de `onirtechContext`.

## Démarrage rapide — Vue

```js
// src/index.js
import css from "./styles.css?inline";
import { defineVueTemplate } from "@onirtech/template-sdk/vue";
import Aurora from "./Aurora.vue";

defineVueTemplate("onirtech-template-aurora", Aurora, { css });
```

```vue
<script setup>
import { useTemplate } from "@onirtech/template-sdk/vue";
const { phase, messages, params, actions } = useTemplate();
</script>
```

## Pièces jointes (ADR-0034)

Déclarez les capacités `attachments` et `modelForm`, puis rendez un champ fichier par
information à collecter :

```jsx
const fileFields = (ctx.resources.modelForm ?? []).filter((f) => f.type === "file");

<input
  type="file"
  accept={champ.accept?.join(",")}
  onChange={(event) => {
    const file = event.target.files?.[0];
    if (file) void actions.attachFile(champ.name, file);
  }}
/>;

// Les pièces en attente sont dans ctx.state.pendingAttachments.
// sendMessage("") accepte un envoi composé uniquement de fichiers.
```

L’hôte valide le format réel, la taille et le nombre, stocke le fichier et le
rattache au message. Aucun OCR ni aucune analyse IA n’est effectué en v1.

## Historique des conversations (ADR-0139)

Déclarez la capacité `history` si le template sait rendre une liste de
conversations et en ouvrir une. L’hôte filtre toujours les conversations
autorisées ; le template ne contacte jamais directement la base.

```jsx
const { capabilities, actions } = useTemplate();

if (capabilities.includes("history")) {
  const page = await actions.loadConversations({ limit: 20 });
  // page.conversations : résumés sans messages.
  // page.nextCursor : curseur de la page suivante.

  await actions.openConversation(page.conversations[0].id);
  // L’hôte vérifie l’accès puis pousse messages et statut dans le contexte.

  await actions.startConversation();
  // La reprise ou la création dépend du mode d’identification du lien.
}
```

`loadConversations`, `openConversation` et `startConversation` sont disponibles
uniquement si la capacité `history` est déclarée. L’historique serveur n’est
disponible que pour les identités vérifiées : assistant interne, session OTP
ou `app_user` inscrit (`registered`, ADR-0178). En mode `registered`, seules les
conversations créées en mode `registered` pour l’utilisateur connecté et le
`link_id` courant sont retournées ; les conversations `contact`/`otp` créées
avec le même email restent exclues. Les modes contact simple, anonyme et lien
spécifique seul sont exclus.

## Compte inscrit (ADR-0197, M01)

Sur un lien page `registered`, `ctx.state.account?.authenticated === true`
indique qu'un compte est connecté. Un template avec capacité `account` doit
afficher une action de déconnexion accessible :

```ts
if (ctx.state.account?.authenticated === true) {
  // Relier au bouton explicite « Se déconnecter ».
  await ctx.actions.logoutAppUser();
}
```

L'hôte masque/démonte les données privées, demande la révocation serveur puis
recharge l'application ; les erreurs ne valent pas déconnexion. Sans la capacité,
le contrôle de secours de l'hôte reste disponible. Les templates ne doivent
jamais conserver de token, mot de passe ni code OTP. Profil et sécurité seront
livrés dans les lots suivants ; ils ne font pas partie de cette API M01.

## Configuration Vite

```ts
// vite.config.ts
import react from "@vitejs/plugin-react";
import { defineTemplateConfig } from "@onirtech/template-sdk/vite";

export default defineTemplateConfig({
  entry: "src/index.ts",
  element: "onirtech-template-aurora",
  manifest: "src/manifest.ts",
  plugins: [react()], // option additive : @vitejs/plugin-react / @vitejs/plugin-vue
});
```

`defineTemplateConfig` impose un bundle ESM unique, `cssCodeSplit: false`, des assets
inlinés et `target: es2022`, et émet `onirtech.template.json` depuis `manifest.ts`.
React/Vue passent leurs plugins de compilation via l'option **additive** `plugins` ;
les plugins du SDK restent toujours appliqués.

## Manifeste et variables

`defineManifest` produit l'objet `onirtech.template.json` (défauts injectés,
objet **gelé**). Les variables (`params`, ADR-0023 et ADR-0095) arrivent résolues
dans `ctx.params` :

```ts
import { defineManifest } from "@onirtech/template-sdk";

export default defineManifest({
  id: "aurora",
  name: "Aurora",
  version: "1.2.0",
  publisher: { id: "onirtech", name: "ONIRTECH", trustLevel: "official" },
  ui: { mode: "web-component", entry: "./index.js", element: "onirtech-template-aurora" },
  capabilities: ["messages", "theme"],
  params: [{ key: "titre", label: "Titre", type: "string", default: "Discutons" }],
});
```

Pour une configuration structurée, utilisez `object` (propriétés fermées) ou
`array` (éléments homogènes, `items` obligatoire). Ne transportez jamais du JSON
sérialisé dans un `string`/`text` : les valeurs structurées arrivent déjà
résolues dans `ctx.params`.

## Recommandation de templates (ADR-0198)

Le bloc facultatif `recommendation` du manifeste v1 décrit des usages, pas des
capacités ni des droits. Préférer un template généraliste, personnalisable :

```json
"recommendation": {
  "scope": "generalist",
  "orientations": ["assistant", "website", "business-monitoring"],
  "useCases": ["Catalogue produits", "Espace client"]
}
```

`specialized` est possible avec au moins un usage ou secteur (`industries`).
`audiences`, `keywords`, `industries`, `useCases` et les orientations sont
facultatifs ; listes textuelles de 12 libellés distincts maximum, 120 caractères
par libellé. Ne jamais inventer une capacité à partir d'un libellé ; déclarer
les fonctionnalités effectivement implémentées dans `capabilities`,
`identificationModes`, `params` et `data.contracts`. Un ancien manifeste sans
ce bloc reste valide ; aucune installation ni compatibilité n'en est déduite.
Le nouveau helper typé existe dans la version source du SDK du dépôt ; il ne
présume pas une publication npm. Avec une version précédente, ajouter le bloc
au JSON final avant validate/pack si nécessaire. Un template connu sans
package ne peut pas être sélectionné comme template installé.

### `supportedUsecase` (ADR-0209)

Le champ optionnel `supportedUsecase` (camelCase) déclare les usages métier du
template : `website`, `ai_assistant`, `observability`. C'est un tableau non vide
de 1 à 3 valeurs distinctes, par exemple `"supportedUsecase": ["website"]`. S'il
est absent, la lecture et la validation considèrent `["ai_assistant"]` ; aucun
fallback vers `recommendation.orientations` n'est appliqué. Le champ est purement
descriptif : il ne donne aucune capacité, aucun droit et ne prouve pas la
compatibilité technique (`capabilities`, `params`, `dataContracts`,
`identificationModes` restent autoritaires). En création manuelle, il filtre la
proposition des templates : `website` → `website`, `assistant` → `ai_assistant`,
`business-monitoring` → `observability`. Toute modification du manifeste impose
une nouvelle version, un nouveau package et une réimportation.

### `privacy` / `ctx.state.privacyAccepted` (ADR-0213)

Avec la capacité `privacy`, le template affiche son document de confidentialité et un
contrôle explicite qui appelle `ctx.actions.acceptPrivacy(true|false)`. L’hôte ne rend
pas l’écran générique devant un template `privacy` et ne transmet `consentement: true`
à la session anonyme qu’après acceptation.

### `ctx.aiEnabled` (ADR-0210)

Le contexte fournit toujours `aiEnabled: boolean` (lecture seule, réglage backoffice du projet).
Quand il vaut `false`, le template masque son chat/assistant et n’appelle aucune action IA ;
quand il vaut `true`, il peut rendre le chat si la capacité `messages` est présente.
`createMockContext({ aiEnabled: false })` permet de tester les deux états. Ce champ n’est pas
un `param` de template.

### Collecte directe (`modelForm` + `submitFiche`, ADR-0212)

Avec la capacité `modelForm`, le contexte expose `resources.modelForm` /
`state.collectionForm` depuis la liaison de collecte du projet (même sans `messages` ni
`aiEnabled`). Le template rend son formulaire puis appelle
`await ctx.actions.submitFiche({ values, ficheKey? })` ; le résultat
`{ ok, ficheId?, ficheKey?, status?, errors? }` permet d’afficher succès/erreurs sans créer
de conversation. `submitCollection` reste l’action conversationnelle.
Les champs `file` utilisent le même `attachFile`/`removeAttachment` : en collecte directe
l’upload est un staging lié au projet, exposé dans `state.pendingAttachments`, puis associé
automatiquement à la fiche lors du `submitFiche`. `createMockContext({})` inclut un mock
`submitFiche` ; adaptez-le pour tester les erreurs.

## Ressources de données (ADR-0026)

Un template peut déclarer des **ressources structurées** (bibliothèque, galerie,
plan…) et les charger à l'exécution. Le cœur ne connaît aucun nom métier : il
valide les données contre le **contrat** déclaré et projette les fiches du modèle
lié par l'exploitant (paramètres d’affichage dynamiques, ADR-0161).
La galerie historique `ctx.resources.media` et `actions.request("media")` restent
acceptées pour les anciens templates mais l’hôte ne les alimente plus : les deux
listes sont vides. Utilisez les contrats de données pour les contenus hors
conversation et `message.sources` pour les ressources d’une réponse.

### Déclarer un contrat

```ts
export default defineManifest({
  // …
  capabilities: ["messages", "data"],
  data: {
    contracts: [
      {
        key: "library",
        label: "Bibliothèque",
        description: "Livres et pages",
        version: 1,
        loading: "lazy", // ou "eager" (≤ 64 Ko, injecté dans ctx.resources.data)
        inputs: [], // fournisseur de fiches : aucun input
        schema: {
          type: "object",
          required: ["books"],
          properties: {
            books: {
              type: "array",
              maxItems: 50,
              items: {
                type: "object",
                required: ["id", "title", "pages"],
                properties: {
                  id: { type: "string", maxLength: 64 },
                  title: { type: "string", maxLength: 120 },
                  pages: {
                    type: "array",
                    items: {
                      type: "object",
                      required: ["index", "text"],
                      properties: {
                        index: { type: "integer", minimum: 0 },
                        text: { type: "string", maxLength: 2000 },
                        image: { type: "string", format: "uri" },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    ],
  },
});
```

- Schéma = **sous-ensemble strict de JSON Schema 2020-12** : `type`, `properties`,
  `required`, `items`, `enum`, `const`, `format`, `minLength`/`maxLength`,
  `minimum`/`maximum`, `minItems`/`maxItems`, `additionalProperties`. Tout autre
  mot-clé est refusé à l'import (`$ref`, `pattern`, `oneOf`, `anyOf`, `not`…).
- Objets **fermés** (`additionalProperties: false` par défaut).
- La capacité `data` exige le mode **web-component** (pas d'iframe).
- Limites : 20 contrats, bloc ≤ 64 Ko, 10 entrées, profondeur 12.

### Charger une ressource

```ts
const result = await ctx.data.load<{ books: Book[] }>("library");

if (result.status === "ok") {
  render(result.data.books);
  // result.meta = { cached, generatedAt, revision, truncated }
} else {
  // DATA_UNBOUND | DATA_DISABLED | DATA_INPUT_INVALID | DATA_TIMEOUT |
  // DATA_LIMIT | DATA_UNAUTHORIZED | DATA_CONTRACT_INVALID | DATA_PROVIDER_ERROR
  showFallback(result.code);
}
```

- `ctx.data` est **injecté par l'hôte** avec les actions ; le template ne voit
  jamais SQL, base ou credentials.
- Le fournisseur de fiches exige `inputs: []` ; les mappings et conditions du
  binding sont configurés côté serveur.
- **Eager** : `ctx.resources.data[key]` contient l'instantané au chargement
  (absent si le contrat n'est pas lié).
- Erreur typée : ne supposez jamais une ressource disponible, prévoyez un repli.
- Les ressources **non liées** renvoient `DATA_UNBOUND` — jamais de requête
  implicite.

### Tester

`createMockContext` fournit un `ctx.data` par défaut (`DATA_UNBOUND`) ; surchargez-le :

```ts
import { createMockContext } from "@onirtech/template-sdk/testing";

const ctx = createMockContext({
  data: {
    load: async (key) =>
      key === "library"
        ? { status: "ok", data: { books: [] }, meta: { cached: false, generatedAt: new Date().toISOString(), revision: 1, truncated: false } }
        : { status: "error", code: "DATA_UNBOUND", message: "inconnue" },
  },
});
```

En développement hors ligne, le **harness** injecte un `ctx.data` mocké depuis
`harness-data.json` (à la racine du template) :

```json
{
  "library": { "books": [{ "id": "b1", "title": "Exemple", "pages": [{ "index": 0, "text": "Bonjour" }] }] }
}
```

## Tester

```js
import { expect, it } from "vitest";
import { createMockContext, mountTemplate } from "@onirtech/template-sdk/testing";
import "../src/index.js";

it("affiche le titre du paramètre", () => {
  const ctx = createMockContext({ params: { titre: "Album souvenirs" } });
  const { el } = mountTemplate("onirtech-template-aurora", ctx);
  expect(el.shadowRoot.textContent).toContain("Album souvenirs");
});
```

`createMockContext(overrides?)` produit un contexte complet et conforme ;
`mountTemplate(element, ctx)` monte le **vrai** élément et expose `update(ctx)` /
`unmount()`.

## Peer dependencies

| Paquet | Version | Requis pour |
| --- | --- | --- |
| `react` / `react-dom` | `^18 \|\| ^19` | `./react` |
| `vue` | `^3.4` | `./vue` |
| `vite` | `>=6` | `./vite` |

Toutes sont **optionnelles** : le cœur vanilla n'a **zéro dépendance runtime**.

## Budget de taille

Le cœur (`.`, hors adaptateurs) est plafonné à **5 Ko gzip**, contrôlé en CI par
`npm run size`. React et Vue ajoutent leur propre poids dans le bundle du template.

## Références

- [ADR-0024 — SDK JavaScript des templates visuels](../../docs/adr/0024-sdk-javascript-templates.md)
- Page publique du workflow : `/documentation/sdk`
- Norme du contrat hôte : [`docs/templates-visuels/norme-v1.md`](../../docs/templates-visuels/norme-v1.md)

## Licence

MIT.

## Fallback heuristique (capacité `fallback`)

Déclarez `fallback` dans le manifeste pour rendre vous-même le menu de secours :

```ts
const { ctx, actions } = useTemplate();
const fallback = ctx.state.fallback;

if (fallback) {
  return h(
    "section",
    null,
    h("p", null, fallback.intro),
    ...fallback.questions.map((question) =>
      h("button", { onClick: () => actions.selectFallback(question.id) }, question.label),
    ),
    fallback.showCollectionForm
      ? h("button", { onClick: () => actions.openCollectionForm() }, "Remplir le formulaire")
      : null,
  );
}
```

- `ctx.state.fallback` est absent hors panne IA.
- `actions.selectFallback(id)` valide l’ID côté hôte, ajoute la question comme message utilisateur puis la réponse comme message assistant.
- `actions.openCollectionForm()` ferme le menu ; le template affiche ensuite son propre formulaire existant.
- `actions.submitCollection(values)` enregistre les champs du formulaire dans la fiche de collecte.
- Sans la capacité `fallback`, l’hôte conserve son menu générique.


## Sources conversationnelles (v1/v2 du dépôt)

`TemplateMessage.sources?` contient des `ConversationSource` avec des `SourceField`
(identité, modèle, champs typés, valeur, unité et MIME éventuels). La capacité
`messages` suffit. Le template choisit le rendu par type, sans branchement sur
le modèle. Les champs publics sont explicitement sélectionnés côté chatbot.
Les URL sont fournies par le Host ; ne pas reconstruire de chemin de stockage.
Pour `fiche`, la valeur est un `SourceObject` (`modelKey`, `label`, `fields`),
pour `tableau_de_fiches` un tableau de ces objets ; rendre récursivement les
champs en conservant les lignes. Les objets enfants n'ont pas d'ID autonome.
Les politiques d'exploitation peuvent cibler des chemins de composition. Les
anciens messages v1 restent lisibles ; le SDK étend l'union des valeurs.
Les fiches sélectionnées sont fournies avec la réponse. Le template ne relance
aucune recherche de fiches. Il charge indépendamment les binaires : images
`loading="lazy"`, audio/vidéo `preload="none"`, documents au clic.
`sourceEnrichment` est déprécié et ne concerne que la lecture historique.
Les anciens plans en attente ne sont pas relancés ; les sources publiées restent lisibles.
Les ressources internes autorisées peuvent être
racine ou imbriquées ; leurs URL sont signées et revalidées. `mime` est indicatif,
notamment absent pour une liste hétérogène. Les images, PDF/DOCX/TXT UTF-8 (téléchargement),
audio et vidéo compatibles sont supportés (nouveaux imports 10 Mio maximum).
Prévoir un repli par lien et un état indisponible ; ne jamais reconstruire un
jeton ni une clé. Les champs inconnus ont besoin d'un rendu de repli. Voir `/documentation/conversation-sources`.

Le mock `createMockContext` conserve les anciens états `sourceEnrichment` pour
les tests de compatibilité. Tester le remplacement du même identifiant sans
doublon ni nouvelle recherche.

### Formats personnalisés : le template choisit son rendu

Un champ `file` peut contenir un format opaque (extension explicitement autorisée
par le modèle et par `ONIR_CUSTOM_FILE_EXTENSIONS` lors de l’import interne).
Le MIME de transport est `application/octet-stream`, sans attestation du format
binaire. L’URL signée de chaque fichier opaque contient `extension` (ex. `glb`),
métadonnée déclarative signée, y compris si le champ contient plusieurs fichiers.
Ne pas reconstruire, modifier ou journaliser l’URL signée. Le serveur impose un
téléchargement lors d’une navigation directe, mais **le template reste libre de
récupérer et interpréter les octets** avec son propre parseur ou moteur de rendu.
Pour une ressource autorisée accessible sans session, utiliser `fetch(url, { credentials: "omit" })`, vérifier `response.ok`, puis
`response.arrayBuffer()`. Une iframe doit autoriser l’origine publique du CMS
dans son manifeste `network` (CSP `connect-src`). La route signée accepte CORS
sans credentials ; les endpoints dashboard restent privés. Prévoir un
téléchargement ou un état indisponible en repli. Ne jamais exécuter un fichier
ou injecter du HTML non fiable. Une extension déclarée ne certifie pas le
contenu ; le parseur doit valider les octets. Pour une ressource `owner`, la signature ne suffit pas : une session valide du propriétaire est requise. En iframe, ouvrir au clic via `actions.openMedia(url)` avec l’URL absolue fournie/résolue par le Host ; ne pas tenter de fetch anonyme, de proxy ou de retouche du token. Repli sûr si refus ou expiration.


## Vues métier (`business_view`)

Un contrat déclaré avec `provider: "business_view"` se charge exactement comme
un contrat `fiche_model` : `capabilities: ["data"]`, contrat dans
`data.contracts[]`, puis `ctx.data.load(key, { inputs })` (ou
`ctx.resources.data?.[key]` pour `eager`). Le retour `ok` contient
`TemplateBusinessViewData` :

```ts
type TemplateBusinessViewData = {
  columns: { key: string; label?: string; type: string }[];
  rows: (readonly unknown[])[];
  rowCount: number;
  truncated: boolean;
  emptyResult: boolean;
  resolvedParameters: Record<string, unknown>;
  executedAt: string;
  contractVersion: number;
  visualizationHint?: Record<string, unknown>;
};
```

Les entrées acceptent `string | number | boolean | null`. `null` explicite est
transporté sans être confondu avec l’absence ; `system` et `actor` restent
exclusivement fournis par le serveur. Le template rend les colonnes/lignes et
les états chargement, vide, tronqué, erreur, refusé (`DATA_UNAUTHORIZED`) et
incompatible, sans recalculer la logique métier. Les sources conversationnelles
restent consommées via `message.sources`, distinctement du contrat direct : la carte `business_view` contient `date`, `count` et `rows` (texte d’un extrait). Ne pas la recalculer si absente/assistant OFF.


### Profil personnel — ADR-0197 M02

Capacité additive `accountProfile`, indépendante de `account` (déconnexion).
Sur une page registered authentifiée, vérifier
`ctx.state.account?.profileAvailable === true`. Le bouton « Mon profil » peut
appeler `ctx.actions.openAccountProfile?.()` (formulaire hôte, recommandé).
Pour un rendu personnalisé, `loadAccountProfile?.()` retourne
`{status:"ok", profile}` ou `{status:"error", code, message}` ;
`updateAccountProfile?.({ revision: profile.revision, prenom: "Alice" })`
retourne le profil actualisé. Envoyer seulement les modifications souhaitées (`nom`/`prenom` au niveau du patch, champs personnalisés dans `profileData`) ; ne jamais inventer un identifiant de compte ou modifier
l'email de connexion. Sur `PROFILE_CONFLICT`, recharger avant toute nouvelle
sauvegarde. Respecter `editable`, et ne pas chercher à télécharger les
ressources privées du profil. Ne pas persister le profil dans un cache partagé.
Ces actions sont à la demande, pas des ressources eager. Sur un ancien hôte
elles peuvent être absentes ; sur un ancien template l'hôte fournit un bouton.
Harness local : `?phase=chat&registered=1` (données fictives uniquement).



### Sécurité personnelle — ADR-0197 M03

Déclarer `accountSecurity` si le template fournit le bouton « Sécurité du
compte ». Vérifier `ctx.state.account?.securityAvailable === true`, puis
appeler `ctx.actions.openAccountSecurity?.()` sans paramètre. L'hôte affiche
son propre formulaire (mot de passe actuel, nouveau, confirmation) et
déconnecte le compte après la rotation. Ne jamais collecter, relayer, mettre
en cache ni afficher le mot de passe à travers une action template.
La réussite implique une nouvelle authentification ; ne pas supposer qu'un
simple clic a changé le mot de passe. Anciennes versions : fallback hôte.
Harness `?phase=chat&registered=1` : simulation sans aucun secret.
Le réglage personnel 2FA est décrit dans M04.


### ADR-0197 M04 — Double authentification email personnelle

La capacité `accountSecurity` et `actions.openAccountSecurity?.()` restent
inchangées. Le formulaire de préférence, le mot de passe courant et le code
de confirmation sont **dans l’hôte**, y compris pour un template iframe ;
aucune action de changement de sécurité SDK ne reçoit ces secrets. Le parcours historique de connexion d’un composant de confiance conserve ses signatures ; l’iframe d’organisation utilise l’authentification native du Host. Le réglage obligatoire du créateur
prime, la préférence est conservée et tout changement personnel confirmé
provoque une reconnexion. L'activation obligatoire du projet révoque les
sessions déjà ouvertes de l'application ; ne pas conserver du contenu privé
après le refus d'une session. 2FA exigée (projet OU compte) et SMTP indisponible : connexion refusée, aucune session créée, aucun contournement.

Sur le parcours d'authentification historique (`state.auth.step` =
`verify_email` ou `two_factor`), tester la présence de l'action additive
`actions.resendAuthOtp?.({challengeId})`. Utiliser le **nouveau**
`state.auth.challengeId` fourni par l'hôte ; le précédent est invalidé.
Ne pas transmettre de mot de passe ou de code à cette action de renvoi.
Les limites et l'autorité sont côté serveur ; les aperçus/harness simulent,
sans envoi SMTP. Un ancien template reste utilisable ; le bouton de sécurité
est fourni par l'hôte si nécessaire. Starter 1.14.0 ; ce contrat est inclus dans le SDK 0.5.0.


### ADR-0197 M05 — qualification transversale

- Vérifier les capacités effectives `ctx.state.account?.profileAvailable` et
  `securityAvailable`, et la présence des actions optionnelles avant usage.
  La déclaration d'une capacité ne donne aucune autorisation.
- Un template iframe d'organisation utilise la connexion/inscription native
  de confiance ; après authentification, les demandes `openAccountProfile`,
  `openAccountSecurity` et `logoutAppUser` sont prises en charge par le parent.
  Les mots de passe/codes de sécurité restent dans le document hôte. La
  déconnexion détruit le runtime iframe : ne pas attendre une résolution de
  promesse avant de nettoyer un état local, ni afficher de faux succès.
- Dans l'aperçu registered, données de compte synthétiques uniquement, pas de
  data eager réelle. Les formulaires de sécurité sont des simulations sans
  secrets. Les autres contextes d'aperçu ne changent pas.
- Harness : `?phase=chat&registered=1` donne un compte fictif et
  `?phase=auth&registered=1` une simulation de connexion. Les actions
  d'authentification sont des mocks, pas une preuve de sécurité. Le harness
  écoute uniquement sur 127.0.0.1 ; le générateur par défaut n'annonce pas de
  capacité account et n'ajoute pas automatiquement les boutons.
- Ne jamais restaurer de données privées persistées ou partagées après logout, refus ou navigation arrière ; l’hôte masque puis revalide. BFCache réel qualifié localement en standalone registered, réserve public/natif conservée. Le runtime standalone vérifie une session réelle au reload. Un export
  précédemment produit doit être reconstruit, après autorisation, pour
  intégrer ce runtime ; les releases historiques restent immuables.

Recette locale : [ADR-0197 M05](../../README-ADR0197-M05-RECETTE.md) ; contrat inclus dans le SDK 0.5.0.

### Contrat de développement actuel (ADR-0193/0194/0196/0197)

Le Skill `skills/onirtech-template-sdk/SKILL.md` du dépôt ou `/documentation/skill`
sur le Host cible fournit les exemples validés et les règles à jour. Les entrées
interactives déclarées sont des valeurs `runtime` ; `template` désigne le binding
publié, `assistant` la proposition IA. Seul le serveur fournit `system` et
`actor`, valide les sources puis les défauts ; `testVariables` ne sont pas des
valeurs de production. Une vue à revalider ne doit jamais être contournée.
Les fiches `owner` exigent une session registered du propriétaire ; aucun repli
partagé, aucun stockage privé persistant, aucune reconstruction de ressource
signée. Une ressource privée en iframe s’ouvre via le Host selon ses droits.
Le harness et le preview restent des simulations sans preuve d’autorisation.
La documentation du dépôt peut évoluer indépendamment de la version npm déjà
publiée ; vérifiez la version du SDK, du Skill et du Host.
