---
name: onirtech-template-sdk
description: Use when creating, modifying, testing, building, validating, or packaging an Onirtech visual template (React, Vue, or vanilla HTML/CSS/JS) with @onirtech/template-sdk. Covers the host contract, capabilities, params, zones d’inspection (ADR-0105), actions, the mock harness, build, validation, packing, and known pitfalls.
---

# Onirtech template SDK

## Quand utiliser ce skill

- Créer un template visuel Onirtech (React, Vue ou HTML/CSS/JS).
- Modifier un template existant : UI, paramètres, capacités, actions.
- Tester en local (harness), construire (`vite`), valider et empaqueter.
- Diagnostiquer un template qui ne s'affiche pas ou dont les données sont vides.

Ne l'utilise **pas** pour modifier le cœur du dashboard, l'API ou le contrat hôte :
le template est une interface UI-only.

## Règles non négociables

1. Le template **ne fait jamais de requête métier directe**. Il lit le contexte,
   appelle `actions` et charge les contrats déclarés via `ctx.data.load`. Jamais
   d’accès direct aux API métier, à la base ou au LLM. Le navigateur peut charger
   les ressources fournies par l’hôte ; la lecture des fichiers opaques signés
   est encadrée dans la section « Formats personnalisés ».
2. N'invente **aucune** API : seules les fonctions exportées par
   `@onirtech/template-sdk` existent (voir plus bas).
3. Le **nom de l'élément** passé à `defineTemplate` / `defineReactTemplate` /
   `defineVueTemplate` doit être **identique** à `ui.element` du manifeste.
4. Modifie le manifeste source (`src/manifest.ts` pour React/Vue,
   `onirtech.template.json` pour vanilla). Ne modifie jamais les sorties générées
   ni les signatures SRI manuellement.
5. Déclare dans `capabilities` chaque donnée utilisée (`messages`, `data`,
   `modelForm`, `theme`, `userState`, etc.).
6. Les `params` sont **publics** : jamais de secret, jamais de token.
7. Pour une mise à jour : vérifie la version installée, incrémente `version`
   dans le manifeste source, rebuild si nécessaire, revalide et repack.
   Importe et sélectionne la nouvelle version uniquement avec autorisation.
8. Vanilla reste **sans build**. React/Vue/TS passent par Vite.
9. Ne modifie pas `dist/` ni `release/` à la main.
10. Ne déclare pas un succès sans avoir exécuté les vérifications ci-dessous.
11. Chaque entrée de `params[]` doit avoir un `default`. Pour `type: "image"`,
    le défaut doit être `""` ou une URL `http(s)` : jamais `null`, jamais un
    chemin relatif, jamais un champ omis.
12. Une configuration structurée se déclare en `object` ou `array` : jamais dans
    un `string`/`text` contenant du JSON à parser.
13. Toute clé de schéma, à **toute profondeur** (`params[]`, `properties[]`,
    `items.properties[]`…), doit respecter `^[a-z][a-z0-9_]{1,40}$`.
14. Un template généré doit inclure `preview.png` (ou `assets/preview.png`) dans
    le package : c’est l’aperçu du catalogue et de la fiche. Sans lui, l’URL
    `/api/template-assets/<id>/<version>/preview.png` répond 404.
15. Dans une iframe, ne jamais utiliser `<a href="#section">` : le `<base>` de
    la frame transforme l’ancre en URL d’asset. Utiliser un bouton ou
    `event.preventDefault()` + `scrollIntoView()`.
16. Par défaut, déclarer `editor.version: 2` et les marqueurs
    `data-onir-region` pour permettre l’inspection et l’édition dans le studio.
    Un template sans bloc `editor` n’a pas d’inspecteur V2 éditable.

## Modèle mental

```
Template (UI) ──actions──▶ Hôte (harness | dashboard) ──HTTP──▶ API / DB / LLM
      ▲                                                │
      └──────── contexte (state, resources, params) ◀──┘
```

- **Mock** : le harness fabrique un contexte et simule les actions (hors-ligne).
- **Production** : le dashboard construit le contexte réel et exécute les actions
  (session, chat, collecte, contrats de données, fin). Le template est identique dans les deux cas.

## Démarrage

```bash
npx @onirtech/create-onirtech-template <id> --stack react   # ou vue | vanilla
cd <id>
npm install
npm run dev      # http://localhost:4500
npm test
npm run build    # React / Vue / TypeScript uniquement
npm run validate
npm run pack     # release/<id>-<version>.onirtech-template
```

Prérequis : Node.js 22.12+ (LTS 22), npm. Utilisez le tarball local du SDK tant que 0.5.0 n’est pas publié.

## Structure d'un projet

```
<id>/
├─ src/
│  ├─ index.js          enregistre le Custom Element
│  ├─ Aurora.jsx        UI (React) / Aurora.vue (Vue) / ui.js (vanilla)
│  ├─ styles.css        styles (inlinés) — vanilla : styles.js (constante CSS)
│  └─ manifest.ts       manifeste typé (React/Vue) — vanilla : onirtech.template.json
├─ tests/               Vitest + happy-dom
├─ preview.png          aperçu 16:9 du catalogue (obligatoire pour la génération)
├─ harness/host.mjs     hôte simulé (mock)
├─ tools/               validate, pack, dev (React/Vue)
├─ vite.config.ts       React/Vue/TS
├─ package.json
└─ onirtech.template.json   généré (React/Vue) / source (vanilla)
```

## Contrat (contexte reçu)

```ts
type TemplateContext = {
  surface: "page" | "widget";
  host: { protocol: string; version: number };
  link: { type: "standard" | "specifique"; label: string; userStateEnabled: boolean };
  locale: string;
  brand: { name: string; logoUrl: string | null };
  theme: Record<string, string>;
  capabilities: TemplateCapability[];
  // Valeurs JSON complètes : scalaire, objet ou tableau
  params: Record<string, string | number | boolean | null |
    TemplateParamValue[] | { [key: string]: TemplateParamValue }>;
  consent: { texte: string; lien: string } | null;
  state: {
    phase: "identity" | "otp" | "auth" | "chat";
    status: "en_cours" | "finalisee";
    messages: TemplateMessage[];
    typing: boolean;
    account?: { mode: "registered"; authenticated: boolean };
  };
  resources: {
    data?: Record<string, unknown>;
    modelForm: TemplateFormField[] | null;
  };
};
```

Propriétés utiles de `TemplateMessage` : `id`, `role`, `content`, `at`,
`sources?`, `attachments?`, `userState?`, `authorName?`. Rendre le texte et
les sources structurées à partir du snapshot fourni par l’hôte.

Capacités et données :

| Capacité | Donnée | Si absente |
| --- | --- | --- |
| `messages` | `state.messages`, dont `message.sources` si disponibles | liste vide |
| `modelForm` | `resources.modelForm` | `null` |
| `theme` | `theme` | objet vide |
| `userState` | `message.userState` | absent (double garde lien) |
| `attachments` | `state.pendingAttachments`, `message.attachments` | absents |
| `fallback` | `state.fallback`, `actions.selectFallback()` | absent |
| `data` | `ctx.resources.data`, `ctx.data.load(key, options?)` | contrats `data` indisponibles |
| `history` | `actions.loadConversations()`, `openConversation(id)`, `startConversation()` | historique navigable indisponible |
| `account` | interface du compte inscrit, `state.account`, `actions.logoutAppUser()` | bouton de secours hôte |

## Identification (`identificationModes`)

Le manifeste peut déclarer les interfaces d'identification que le template sait
rendre :

```json
"identificationModes": ["contact", "anonymous", "otp", "registered"]
```

- absent → défaut `["contact", "anonymous"]` ;
- `otp` est optionnel pour un rendu personnalisé : sans déclaration, le host
  affiche `OtpGate` à la place ;
- le template ne fait jamais l'authentification OTP lui-même : il utilise les
  actions du host ;
- `registered` (utilisateur inscrit, ADR-0177) : compte `app_user`, email + mot de passe, vérification email et 2FA optionnelle ; uniquement sur lien standard + canal page ;
- actions hôte `registerAppUser`, `loginAppUser`, `verifyAuthOtp`, `logoutAppUser` et état `ctx.state.auth` (`step`, `email`, `challengeId`, `message`, `error`) ;
- le template ne stocke jamais mot de passe, cookie ou jeton de session ;
- ADR-0197 M01 : déclarer `account` seulement si le template fournit une
  déconnexion accessible. Afficher l'action lorsque `ctx.state.account?.authenticated === true`.
  Cette indication ne donne aucun droit côté serveur ; l'état peut être absent
  sur un ancien hôte. Appeler `ctx.actions.logoutAppUser()`, sans masquer soi-même
  les messages ni créer une nouvelle session. L'hôte démonte le runtime pendant
  l'opération et recharge après confirmation ; en cas d'erreur, il propose de
  réessayer. Ne pas interpréter une erreur comme une déconnexion réussie.
  Sans capacité `account`, le host rend le contrôle de secours. Les opérations
  de profil et de sécurité ne sont pas encore disponibles dans M01 ;
- sans rendu `registered` dans le template, l’hôte affiche son écran d’authentification de secours ;
- le fallback host ne change jamais le mode effectif du lien ;
- capacité `history` en mode `registered` : `loadConversations`, `openConversation` et `startConversation` retournent uniquement les conversations créées en mode `registered` pour l’`app_user` connecté sur ce lien (ADR-0178).

## Données d’affichage dynamiques : galerie, album, bibliothèque, catalogue

Toutes les données métier proviennent des fiches. Une galerie est une présentation
choisie par le template, pas une source spéciale du CMS.

- Déclarer la capacité `data` et un contrat de données dans `data.contracts`
  du manifeste (clé, libellé, description, version, schéma, `inputs` et mode `eager` ou `lazy`). L’exploitant associe le
  contrat à un modèle de fiches et configure les mappings et filtres dans le CMS
  (paramètres d’affichage dynamiques, ADR-0161).
- Pour un contrat `eager`, lire `ctx.resources.data?.[key]` : la valeur est
  directement le contenu du contrat (par exemple `{ "items": [...] }`). Pour un
  contrat `lazy`, appeler `ctx.data.load(key, options?)` avec les entrées
  déclarées (`options.inputs` si nécessaire). Le retour a exactement la forme :

  ```ts
  type TemplateDataResult<T> =
    | { status: "ok"; data: T; meta: { cached: boolean; generatedAt: string; revision: number; truncated: boolean } }
    | { status: "error"; code: string; message: string };
  ```

  Pour un contrat de collection, `T` est `{ items: Item[] }`. Ne jamais déballer
  `result.data.data` et ne jamais envelopper une seconde fois un résultat déjà
  stocké :

  ```ts
  // Correct — eager
  const itemsEager = ctx.resources.data?.series?.items ?? [];

  // Correct — lazy
  const result = await ctx.data.load("series");
  if (result.status !== "ok") return renderError(result.code);
  const items = result.data.items;

  // Incorrect — double niveau
  // const items = result.data.data.items;
  ```

  Prévoir l’état vide et l’état d’erreur ; ne jamais supposer que `items` existe
  sans vérifier le schéma du contrat. Ne jamais lire les fiches ou le stockage
  directement depuis le template.
- `ctx.params` contient les paramètres visuels résolus (couleurs, textes,
  libellés, options de mise en page, paramètres structurés du manifeste) ;
  il ne contient pas les fiches métier. Les bindings de fiches restent côté
  serveur et leurs résultats passent par les contrats de données
  `ctx.data.load` / `ctx.resources.data`. Ne pas utiliser les paramètres pour
  simuler une galerie ou un catalogue : utiliser un contrat de données.
- Rendre les ressources retournées sans reconstruire leurs URL. Respecter les
  champs projetés, les limites et les erreurs du contrat ; prévoir un état vide.
- Pour illustrer une réponse de chat, utiliser `message.sources` (voir ci-dessous), pas les contrats d’affichage
  pour compléter artificiellement une sélection conversationnelle.

## Sources conversationnelles génériques

`message.sources` expose, lorsqu’il est présent, les fiches sélectionnées
et leurs champs explicitement restituables. La capacité `messages` suffit.
Les champs utilisés pour la génération IA ne sont pas tous restitués.
Le moteur peut récupérer plusieurs fiches mais ne présenter que celles retenues
par la sélection finale, voire aucune. `message.sources ?? []` est donc une liste
de données à rendre, pas la liste exhaustive des informations utilisées par l’IA.
Ne jamais tenter de compléter cette sélection par une récupération indépendante.
Le chatbot peut définir une politique `fieldUsage` par modèle : `excluded` (ni récupération
ni contexte ni restitution), `context` (information reformulable par l'IA),
`context_and_source` (information et restitution structurée). Les champs absents
d'une politique explicite sont exclus. Configurer explicitement les champs à
exploiter. Un champ autorisé peut rester non indexable ou non restituable pour des
raisons techniques. Le template ne reçoit que les champs projetés
et ne peut pas déduire les champs manquants. La récupération utilise la stratégie
du modèle ou, à défaut de configuration exploitable, ses champs indexables ;
aucun champ `titre` ou `libelle` implicite n’est requis dans le runtime unifié.
Un index sans champ autorisé et exploitable ne produit pas de sélection. Ne pas
compenser un résultat vide par une récupération directe depuis le template.
Une donnée de contexte peut toujours être reformulée dans le texte. Lire les
ressources associées aux messages sans élargir la sélection du moteur.

```ts
// Types exportés par le SDK de cette branche
import type { ConversationSource, SourceField, SourceObject } from "@onirtech/template-sdk";
// source : { id, modelKey, label, fields: SourceField[] }
// field : { key, label, type, value, unit?, mime? }
```

- Rendre les champs selon leur `type` et leur `value`, jamais selon `modelKey`.
- Une valeur scalaire peut être une chaîne, un nombre, un booléen, null ou une liste de chaînes.
- `fiche` : `SourceObject` contenant `{ modelKey, label, fields }` ; rendre ses champs récursivement.
- `tableau_de_fiches` : `SourceObject[]` ; préserver l'ordre et le regroupement des lignes. Chaque objet enfant n'a pas d'identifiant d'instance autonome. Ne pas inventer d'ID métier ni rechercher les enfants.
- La politique `fieldUsage` peut désigner des chemins (`variantes.couleur`) ; tous les ancêtres bornent les droits du descendant. Les champs absents sont réellement absents : ne jamais compléter les données depuis une autre API.
- Préserver les groupes de champs par source ; ne pas séparer un prix ou une image de sa fiche.
- `image` : URL d'image ; `file` : URL de ressource, éventuellement `mime` ; `url` : lien.
- Les URL de ressources internes sont résolues et signées par le serveur. Ne jamais reconstruire une clé de stockage ni une URL privée.
- N'autoriser que les URL HTTP(S) et les chemins de ressources autorisés du Host. Refuser les URL de schéma dangereux et les routes API internes non prévues pour le rendu. Pour les liens externes, utiliser `rel="noopener noreferrer"`.
- Un type inconnu doit avoir un repli textuel sûr ; ne jamais interpréter sa valeur comme HTML.
- Les ressources internes et externes peuvent être présentes dans les sous-fiches. Pour un champ `file`, `mime` est indicatif et peut être absent (notamment en cas de liste hétérogène). Prévoir un lien de téléchargement sûr par défaut ; ne rendre une image, un lecteur audio ou vidéo que si le type/MIME est compatible. Les documents internes PDF, DOCX et TXT UTF-8 sont servis en téléchargement. Les formats et limites de fichiers sont déclarés dans le modèle, non par le template.
- Le backend prend en charge les nouveaux imports PNG/JPEG/WebP/GIF/AVIF, PDF/DOCX/TXT UTF-8, MP3/WAV/Ogg, MP4/WebM (10 Mio maximum). Ne pas supposer qu'un fichier référencé est disponible ou que son contenu binaire a été analysé par l'IA. Les URL signées expirent, sont revalidées et peuvent renvoyer 404 ; prévoir un état indisponible, ne pas reconstruire les paramètres, et ne pas contourner le Host. La réouverture de la conversation peut fournir de nouvelles URL. Les liens externes restent hors du contrôle du backend.
- La projection borne la profondeur à 3, les objets à 40 champs et les collections à 20 lignes ; elle applique un budget par source. Un tableau n'est pas nécessairement exhaustif. Les descendants ne sont pas indexables à ce stade.
- Les sources sélectionnées et leurs URLs sont transmises avec la réponse. Ne déclencher aucune recherche complémentaire. Charger les fichiers indépendamment du texte : image avec `loading="lazy"`, audio/vidéo avec `preload="none"`, document au clic. Remplacer le snapshot du même `id` sans créer de doublon et préserver les lecteurs inchangés. Ne pas fusionner les sources avec un état local périmé.
- Prendre en charge `sources` dans le widget et la pleine page. Tester aussi les messages sans sources et la réouverture d'une conversation.

Exemple de rendu conceptuel :

```js
for (const source of message.sources ?? []) {
  for (const field of source.fields) {
    // Renderer du template, pas une action SDK. Récursion pour les deux types composés.
    renderTypedField(field.type, field.value, field.label, field.mime);
  }
}
```

Voir `/documentation/conversation-sources` pour les exemples et limites.
Vérifier que la version du SDK réellement installée exporte ces types et les
API utilisées. La version du dépôt ne prouve pas sa publication npm.

## API du SDK (contrat du dépôt)

Racine :

```ts
defineTemplate(element, render, options?)
h(tag, props?, ...children)
param(ctx, key, fallback)
hasCapability(ctx, capability)
defineManifest(manifest)
TEMPLATE_HOST_PROTOCOL, CONTRACT_VERSION
```

React (`@onirtech/template-sdk/react`) :

```tsx
defineReactTemplate(element, Component, { css })
const { ctx, phase, messages, params, capabilities, actions } = useTemplate();
// Dans le script Vue, le contexte live est accessible via ctx.value.
```

Vue (`@onirtech/template-sdk/vue`) :

```ts
defineVueTemplate(element, Component, { css })
const { ctx, phase, messages, params, capabilities, actions } = useTemplate();
```

Tests (`@onirtech/template-sdk/testing`) :

```ts
const ctx = createMockContext(overrides?);
const { el, update, unmount } = mountTemplate(element, ctx);
```

Build (`@onirtech/template-sdk/vite`) :

```ts
defineTemplateConfig({ entry, element, manifest?, plugins?, minify?, outDir? })
```

## Paramètres : `default` obligatoire

Chaque paramètre déclaré dans `manifest.params` doit fournir un `default`.
L'import échoue avec `params[N].default : ...` si ce n'est pas le cas.

| Type | `default` valide |
| --- | --- |
| `string`, `text` | chaîne (éventuellement `""`) |
| `number` | nombre fini, dans `min`..`max` si fournis |
| `boolean` | `true` ou `false` |
| `color` | couleur `#rrggbb` |
| `url` | URL `http(s)` absolue |
| `image` | **`""` ou URL `http(s)` absolue** ; jamais `null` ni chemin relatif |
| `select` | l'une des `options[].value` |
| `object`, `array` | valeur structurée complète (voir ci-dessous) |

Exemple correct pour une image optionnelle :

```json
{
  "key": "logo",
  "label": "Logo",
  "description": "Logo affiché dans l'en-tête",
  "type": "image",
  "default": ""
}
```

Erreur exacte si le champ `default` est omis ou vaut `null` :
`params[21].default : défaut attendu : vide ou URL http(s)`.

## Paramètres structurés (`object`, `array`)

Les paramètres ne sont pas limités aux scalaires. `object` et `array` reçoivent
de vraies valeurs JSON imbriquées dans `ctx.params` : ne faites pas
`JSON.parse`.

### Quand utiliser `object` ou `array`

- `object` : réglages à clés fixes et connues (thème, en-tête, coordonnées,
  contenu structuré d'une page). Chaque clé est déclarée dans `properties`.
- `array` : liste répétable d'éléments homogènes (cartes, étapes, liens sociaux),
  avec `items` obligatoire.
- `string` / `text` : texte atomique ou long. Ne jamais y sérialiser du JSON :
  un template ne doit pas faire `JSON.parse(ctx.params.x)`.
- `data.contracts` (ADR-0026) : données runtime ; `params` reste de la
  configuration/design statique.

Un paramètre structuré n'est pas un « JSON libre » : le schéma est fermé et les
valeurs sont validées, normalisées et gelées par l'hôte.

### Nommage récursif des clés

La regex `^[a-z][a-z0-9_]{1,40}$` s'applique à **chaque `key` du schéma**, pas
seulement aux paramètres de premier niveau : `properties[].key`,
`items.properties[].key`, etc. La clé doit commencer par une lettre minuscule,
faire 2 à 41 caractères et ne contenir que minuscules, chiffres et `_`.

Lors d'une conversion d'un ancien JSON vers `object`/`array`, ne recopiez pas
les clés du payload :

- `startPage` → `start_page`
- `pageId` → `page_id`
- `imagePosition` → `image_position`
- `nav-home` → `nav_home` **si c'est une clé de schéma**

Les identifiants et URLs restent des **valeurs** : `{ "id": "nav-home" }` est
valide. Le chemin d'erreur `params[29].properties[0].key` désigne un sous-schéma :
corriger la clé déclarée, pas la valeur par défaut.

```json
{
  "key": "apparence",
  "label": "Apparence",
  "description": "Couleurs et arrondis",
  "type": "object",
  "default": { "accent": "#023777", "rayon": 12 },
  "properties": [
    { "key": "accent", "label": "Accent", "description": "Couleur",
      "type": "color", "default": "#023777" },
    { "key": "rayon", "label": "Rayon", "description": "Arrondi",
      "type": "number", "default": 12, "min": 0, "max": 40 }
  ]
}
```

```json
{
  "key": "etapes",
  "label": "Étapes",
  "description": "Étapes du parcours",
  "type": "array",
  "default": ["Bienvenue"],
  "minItems": 1,
  "maxItems": 20,
  "items": { "type": "string", "default": "", "maxLength": 80 }
}
```

Règles : `default` obligatoire sur chaque nœud ; `properties` pour un objet
(clés non déclarées refusées) ; `items` obligatoire pour un tableau ; bornes
`minItems`/`maxItems` ; profondeur 8, 300 nœuds, 64 paramètres, 64 Kio au total.
Un champ absent prend le `default` du nœud ; un objet/tableau invalide retombe
sur le défaut complet.

## Manifeste

React/Vue — `src/manifest.ts` :

```ts
import { defineManifest } from "@onirtech/template-sdk";

export default defineManifest({
  id: "mon-template",
  name: "Mon Template",
  description: "…",
  version: "1.0.0",
  publisher: { id: "onirtech", name: "ONIRTECH", trustLevel: "official" },
  ui: {
    mode: "web-component",
    entry: "./dist/index.js",
    element: "onirtech-template-mon-template",
    shadowDom: "open",
  },
  capabilities: ["messages", "theme"],
  params: [
    { key: "titre", label: "Titre", type: "string", default: "Discutons…", maxLength: 80 },
    { key: "logo", label: "Logo", type: "image", default: "" },
  ],
});
```

Vanilla : même contenu en JSON dans `onirtech.template.json`, avec
`schemaVersion`, `kind`, `compatibility`, `network` explicites.

Règles des paramètres : `default` **obligatoire** sur chaque paramètre, types
`string | text | number | boolean | color | url | image | select | object | array`, ≤ 64
paramètres, ≤ 64 Ko. Pour `image`, le défaut est `""` ou une URL `http(s)` :
un `default` absent ou `null` est refusé à l'import.

## Patterns par stack

React :

```jsx
import { useTemplate } from "@onirtech/template-sdk/react";

export function Aurora() {
  const { ctx, phase, messages, params, actions } = useTemplate();
  if (phase === "identity") return <Identity onSubmit={actions.submitIdentity} />;
  return (
    <>
      <h2>{String(params.titre ?? "Discussion")}</h2>
      <ul>{messages.map((m) => <li key={m.id}>{m.content}</li>)}</ul>
      {ctx.state.typing ? <p>…</p> : null}
      <button onClick={() => actions.sendMessage("Bonjour")}>Envoyer</button>
    </>
  );
}
```

Vue :

```vue
<script setup>
import { useTemplate } from "@onirtech/template-sdk/vue";
const { phase, messages, params, actions } = useTemplate();
</script>
<template>
  <h2>{{ params.titre }}</h2>
  <button @click="actions.sendMessage('Bonjour')">Envoyer</button>
</template>
```

Vanilla :

```js
import { defineTemplate, h, param } from "@onirtech/template-sdk";

defineTemplate("onirtech-template-mon-template", (ctx) =>
  h("section", {},
    h("h2", { text: param(ctx, "titre", "Discussion") }),
    ...ctx.state.messages.map((m) => h("p", { text: m.content })),
  ),
  { css: ":host { display: block; }" },
);
```

## Actions

| Action | Quand | Effet hôte |
| --- | --- | --- |
| `submitIdentity({ nom, email, contacts?, consentement? })` | phase identité | `POST /api/chat/session`, crée la conversation |
| `sendMessage(texte)` | phase chat | `POST /api/chat`, LLM + RAG, réponse |
| `finish()` | fin | `POST /api/chat/finish`, statut `finalisee` |
| `request(capability)` | à la demande | renvoie une ressource autorisée du contexte, par ex. `modelForm` ou `theme` |
| `ctx.data.load(key, options?)` | contrat d’affichage lazy | charge les données du contrat déclaré |
| `openMedia(url)` | clic sur une ressource | nouvel onglet (URL HTTP(S) autorisée) |
| `resize(height)` | iframe | hauteur du cadre |

Règles d'usage :

- `sendMessage` : trim, non vide, ≤ 4000 caractères ; bloquer si `typing`.
- `submitIdentity` : une seule soumission à la fois (pas de déduplication hôte).
- `finish` : une seule fois, masquer le bouton après succès.
- `request` : facultatif, les données sont déjà dans le contexte initial.

## Prévisualisation du catalogue

Le package doit contenir `preview.png` à la racine (ou `assets/preview.png`).
C’est un PNG 16:9 représentatif de la surface page. Le fichier n’a pas de clé
de manifeste : il est découvert par son chemin.

- le joindre dans le ZIP packagé ;
- vérifier `GET /api/template-assets/<id>/<version>/preview.png` après import ;
- toute nouvelle version doit fournir son propre aperçu.

## Navigation interne et ancres (iframe)

Le document hôte d’une iframe contient un `<base href="/api/template-assets/<id>/<version>/">`
pour résoudre les modules et assets relatifs. Conséquence : dans une iframe,
`<a href="#oeuvres">` navigue vers `/api/template-assets/.../#oeuvres` et produit
une 404.

Règles :

- ne pas utiliser `href="#..."` pour naviguer dans la page ;
- utiliser un `<button>` ou un clic avec `event.preventDefault()` puis
  `element.scrollIntoView({ behavior: "smooth", block: "start" })` ;
- tester chaque entrée de menu dans l’iframe, pas seulement dans le harness ;
- les liens externes restent possibles uniquement avec une URL `http(s)` et une
  capacité `network` compatible.

## Zones d’inspection et édition V2 (ADR-0105)

Sans bloc `editor`, le studio ne peut pas afficher l’inspecteur ni éditer les
paramètres du template. Pour une expérience d’édition complète, déclarer
`editor.version: 2`, des régions et des bindings, avec des marqueurs
`data-onir-region` stables dans le DOM.

### Activation minimale V2 (paramètres plats)

```json
{
  "editor": {
    "version": 2,
    "regions": [
      { "id": "header", "label": "En-tête" },
      { "id": "hero", "label": "Hero" },
      { "id": "contact", "label": "Contact" }
    ],
    "bindings": [
      { "param": "brand_name", "regions": ["header", "hero"], "category": "content" },
      { "param": "color_ink", "regions": ["header", "hero", "contact"], "category": "appearance" },
      { "param": "contact_note", "regions": ["contact"], "category": "content" }
    ]
  }
}
```

```html
<header data-onir-region="header">...</header>
<section data-onir-region="hero">...</section>
<footer data-onir-region="contact">...</footer>
```

Règles de base :

- `version` vaut `2` ; `regions` et `bindings` sont non vides ;
- `regions[].id` : `^[a-z][a-z0-9_-]{0,40}$`, unique ; `label` non vide ;
- `bindings[].param` doit exister dans `params` (chemin pointé pour un objet) ;
- `bindings[].regions` référence des régions déclarées (ou un motif dynamique) ;
- `bindings[].category` : `content`, `appearance` ou `action` ;
- `region.parent` doit exister et ne jamais former de cycle ;
- `region.visibilityParam` doit pointer un paramètre `boolean` existant ;
- `data-onir-region` marque la zone cliquable stable ; ne pas le placer sur un
  élément recréé à chaque message ou frappe ;
- `data-onir-param` ne remplace pas `editor` : il est réservé à l’édition
  directe future et n’est pas nécessaire pour activer l’inspecteur V2 actuel.

### V2 avancée : collections, champs et structure

Ajouter ces blocs quand le template expose des paramètres `object`/`array`
structurés :

- `collections[]` : une collection est un paramètre `array` d’objets ;
  `param`, `label`, `itemKey` (champ identifiant), `itemLabel`,
  `itemKind`, `labelFallback`.
- `dynamicRegions[]` : motif `prefix:{key}`, `collection`, `keyField`
  (égal à `itemKey`). Exemple de marqueur : `data-onir-region="items:abc"`.
- `fields[]` : règle d’affichage d’un champ d’objet/collection :
  `{ "param": "items", "field": "title", "visibleWhen": { ... } }`.
  `visibleWhen` accepte un seul opérateur : `equals`, `notEquals`,
  `in`, `notIn`, `truthy` ou `falsy`.
- `groups[]` : regroupement de champs : `param`, `id`, `label`, `fields[]`,
  `collapsedByDefault` optionnel.
- `valueLabels{}` : libellés lisibles de valeurs de champs.
- `references[]` : lien entre collections : `from`, `field`, `to` **ou**
  `targets` + `discriminator`, `targetKey`, `optional`, `onDelete`
  (`clear`, `cascade`, `restrict`).
- `structure{}` : `roots` (collection racine), `regions` (collection de
  régions et champs structurels) et/ou `children` (`collection`, `through`,
  `parentKey`, `childKey`, `parentKindKey`, `orderKey`, `slotKey`).
- `scopes[]` : `{ "param": "...", "scope": "global" | "shared" | "page" | "local" }`.
- `insertion[]` : règles d’ajout : `parentKind`, `childCollection`,
  `allowedKinds[]`, `slot`, `maxItems`, `defaults` optionnels.
- Un binding de collection peut porter `itemKey` et `itemId` ; `itemId` exige
  une région dynamique correspondante.

Tous les chemins de paramètres doivent exister dans `params`. Toute validation
échoue au manifeste si un paramètre, une région, un champ, une collection ou une
clé de référence est inconnu.

### Transports

- **Web Component** : le host accède au `shadowRoot` **open**. Un shadow DOM
  `closed` désactive l’inspection.
- **iframe** : le pont d’inspection est fourni par la frame hôte ; les marqueurs
  `data-onir-region` doivent rester dans le DOM accessible de la frame.
- Vérifier dans `/liens/<id>/apercu?surface=page` que les zones sont
  sélectionnables et que les paramètres sont éditables.

### Versionnement

Toute modification des régions, bindings, marqueurs, structure ou de l’aperçu
impose une **nouvelle version** du template. Ne jamais modifier une version déjà
publiée.

## Vérifications obligatoires

```bash
npm install
npm test          # tests verts
npm run build     # React/Vue/TS : dist/index.js + onirtech.template.json
npm run validate  # ✓ <id>@<version> valide (web-component)
npm run pack      # release/<id>-<version>.onirtech-template
```

Contrôles navigateur (`npm run dev`, http://localhost:4500) :

- l'élément se monte, le Shadow DOM contient l'UI ;
- identité → chat ; envoi → `typing` → réponse ;
- `finish` → statut finalisée ;
- aucun `pageerror` (le 404 `favicon.ico` est sans impact).

Contrôles de cohérence :

- `ui.element` == nom du Custom Element ;
- pas de `process.env.NODE_ENV` dans `dist/index.js` (SDK ≥ 0.1.3) ;
- styles via `?inline` (React/Vue) ou `styles.js` (vanilla) ;
- aucune dépendance runtime ajoutée au cœur ;
- `version` du manifeste incrémentée pour toute mise à jour.

## Échecs fréquents et correctifs

| Symptôme | Cause | Correctif |
| --- | --- | --- |
| Écran blanc, `process is not defined` | SDK < 0.1.3 | choisir une version compatible vérifiée du SDK, rebuild |
| `transformWithEsbuild` / esbuild | SDK < 0.1.2 | choisir une version compatible vérifiée du SDK |
| `Cannot find module 'react'` | dépendances absentes | `npm install` |
| Élément non affiché | `ui.element` ≠ nom enregistré | aligner les deux |
| Styles absents | CSS non inliné | `?inline` / `styles.js` |
| `params[N].default : défaut attendu : vide ou URL http(s)` | `type: "image"` sans `default`, avec `default: null` ou un chemin relatif | mettre `default: ""` ou une URL `http(s)` absolue |
| `params[N].default : défaut attendu : ...` | `default` absent ou du mauvais type | fournir un `default` valide pour le type déclaré |
| `params.x` undefined | paramètre non déclaré | déclarer + `default`, garder un repli |
| Ressource dynamique absente | contrat non lié, désactivé ou données non projetables | vérifier le binding, les mappings, les filtres et le résultat de `ctx.data.load` |
| Réponse sans ressource | aucune source retenue ou champ non restituable | vérifier la configuration des sources et exploiter `message.sources` |
| `ctx.params.x` est une chaîne JSON au lieu d'un objet | type `string`/`text` au lieu de `object`/`array` | déclarer le type structuré + `properties`/`items`, puis retirer `JSON.parse` |
| `params[N].properties[...].key : clé en minuscules...` | clé `camelCase`/`kebab-case` recopiée du JSON, à n'importe quelle profondeur | renommer en `snake_case` (`startPage` → `start_page`) ; garder les identifiants comme valeurs |
| `Invalid hook call` | deux copies de React | supprimer `node_modules`, réinstaller |
| `validate` échoue (SRI) | bundle modifié après build | rebuild puis validate/pack |
| `favicon.ico` 404 | harness sans favicon | ignorer |

## Sortie attendue de l'agent

À la fin d'une tâche, rapporter :

1. fichiers créés/modifiés ;
2. commandes exécutées et résultats exacts ;
3. taille du bundle si pertinent ;
4. écarts ou points restant à arbitrer ;
5. prochaine étape (import, version suivante).

## Références

- Documentation : `/documentation` (index), `/documentation/first-template`,
  `/documentation/sdk`, `/documentation/actions`, `/documentation/host`,
  `/documentation/templates-visuels`, `/documentation/conversation-sources`.
- Pour une adaptation de template existant au contrat courant :
  `/documentation/template-migration` (prompt distinct).
- ADR-0019 (packages UI-only), ADR-0020 (capacités), ADR-0023 (paramètres),
  ADR-0024 (SDK), ADR-0095 (paramètres structurés `object`/`array`),
  ADR-0105 (curseur d’inspection et zones).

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


## Vues métier (`business_view`) — contrat de données

Une vue métier est un contrat de données public `TemplateBusinessViewData`.
Elle se consomme **uniquement** via `ctx.data.load(key, options?)` (ou
`ctx.resources.data?.[key]` pour un contrat `eager`), comme un contrat
`fiche_model` ; ne jamais créer une seconde API de chargement.

### Distinguer les fournisseurs

- `provider: "fiche_model"` (ou absent) : projection de fiches configurée dans
  les bindings de données du template.
- `provider: "business_view"` : résultat d’une vue métier préparée et autorisée
  par l’exploitant (attachement vue métier ↔ projet IA). Déclarer `capabilities:
  ["data"]`, le contrat dans `data.contracts[]` avec `provider: "business_view"`,
  la clé du contrat, sa version, ses `inputs` et un schéma compatible.

### Forme réellement retournée par le runtime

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

Le template reçoit `result.data` tel quel : afficher les colonnes et les lignes
selon `columns[]`, sans recalculer la logique métier, les agrégats, les filtres
ou les règles de l’exploitant. Ne pas déduire de totaux d’un extrait tronqué.

### Paramètres et valeurs

- Déclarer les `inputs` dans le contrat ; ils sont validés par le serveur.
- Distinguer **absence** (`input` omis), **`null` explicite** (`null` est
  transporté et le contrat décide de sa validité), `0`, `false` et `""`.
- `system` et `actor` (identité authentifiée, organisation, lien, dates) sont
  fournis exclusivement par le serveur : un template ne peut jamais les inventer
  ni les passer comme entrée.
- Les valeurs par défaut sont appliquées côté hôte ; ne pas les simuler.

### États à rendre

Prévoir explicitement : chargement, succès, **vide** (`emptyResult` ou
`rowCount === 0`), **tronqué** (`truncated`), erreur (`status: "error"` avec
`code`/`message`), accès refusé (`DATA_UNAUTHORIZED`), contrat incompatible
(`DATA_CONTRACT_INVALID`/`DATA_PROVIDER_ERROR`) et absence de binding
(`DATA_UNBOUND`). En cas d’erreur, afficher un message humain sans données
inventées.

### Direct vs conversationnel

- **Vue métier directe** : contrat `provider: "business_view"` dans
  `data.contracts` + `ctx.data.load`.
- **Sources conversationnelles** : `message.sources` (capacité `messages`) ;
  ne pas utiliser un contrat de données pour compléter artificiellement une
  réponse. Les sources génériques restent rendues par le renderer de sources.

### Versionnement et autorisations

Respecter la version du contrat, les colonnes exposées et les autorisations
définies dans le CMS. Une vue individuelle exige une session `registered`
vérifiée ; ne jamais contourner l’hôte ni appeler une API métier directe. Pour
toute nouvelle version de template, incrémenter sa version et repacker sans
écraser une version publiée.


### Profil personnel — ADR-0197 M02 (candidat non publié)

Capacité additive `accountProfile`, indépendante de `account` (déconnexion).
Sur une page registered authentifiée, vérifier
`ctx.state.account?.profileAvailable === true`. Le bouton « Mon profil » peut
appeler `ctx.actions.openAccountProfile?.()` (formulaire hôte, recommandé).
Pour un rendu personnalisé, `loadAccountProfile?.()` retourne
`{status:"ok", profile}` ou `{status:"error", code, message}` ;
`updateAccountProfile?.({ revision: profile.revision, prenom: "Alice" })`
retourne le profil actualisé. Envoyer seulement les modifications souhaitées
dans `profileData` ; ne jamais inventer un identifiant de compte ou modifier
l'email de connexion. Sur `PROFILE_CONFLICT`, recharger avant toute nouvelle
sauvegarde. Respecter `editable`, et ne pas chercher à télécharger les
ressources privées du profil. Ne pas persister le profil dans un cache partagé.
Ces actions sont à la demande, pas des ressources eager. Sur un ancien hôte
elles peuvent être absentes ; sur un ancien template l'hôte fournit un bouton.
Harness local : `?phase=chat&registered=1` (données fictives uniquement).
Aucune publication npm incluse dans M02.


### Sécurité personnelle — ADR-0197 M03 (candidat non publié)

Déclarer `accountSecurity` si le template fournit le bouton « Sécurité du
compte ». Vérifier `ctx.state.account?.securityAvailable === true`, puis
appeler `ctx.actions.openAccountSecurity?.()` sans paramètre. L'hôte affiche
son propre formulaire (mot de passe actuel, nouveau, confirmation) et
déconnecte le compte après la rotation. Ne jamais collecter, relayer, mettre
en cache ni afficher le mot de passe à travers une action template.
La réussite implique une nouvelle authentification ; ne pas supposer qu'un
simple clic a changé le mot de passe. Anciennes versions : fallback hôte.
Harness `?phase=chat&registered=1` : simulation sans aucun secret.
Le réglage personnel 2FA est M04. Aucune publication npm incluse en M03.


### ADR-0197 M04 — Double authentification email personnelle (candidat non publié)

La capacité `accountSecurity` et `actions.openAccountSecurity?.()` restent
inchangées. Le formulaire de préférence, le mot de passe courant et le code
de confirmation sont **dans l’hôte**, y compris pour un template iframe ;
aucune action SDK ne reçoit ces secrets. Le réglage obligatoire du créateur
prime, la préférence est conservée et tout changement personnel confirmé
provoque une reconnexion. L'activation obligatoire du projet révoque les
sessions déjà ouvertes de l'application ; ne pas conserver du contenu privé
après le refus d'une session.

Sur le parcours d'authentification historique (`state.auth.step` =
`verify_email` ou `two_factor`), tester la présence de l'action additive
`actions.resendAuthOtp?.({challengeId})`. Utiliser le **nouveau**
`state.auth.challengeId` fourni par l'hôte ; le précédent est invalidé.
Ne pas transmettre de mot de passe ou de code à cette action de renvoi.
Les limites et l'autorité sont côté serveur ; les aperçus/harness simulent,
sans envoi SMTP. Un ancien template reste utilisable ; le bouton de sécurité
est fourni par l'hôte si nécessaire. Starter candidat 1.14.0 ; aucun npm publish.


### ADR-0197 M05 — qualification transversale (candidat non publié)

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
- Le runtime standalone vérifie une session réelle au reload. Un export
  précédemment produit doit être reconstruit, après autorisation, pour
  intégrer ce runtime ; les releases historiques restent immuables.

Recette locale : [ADR-0197 M05](../../../README-ADR0197-M05-RECETTE.md) ;
aucune publication ni montée de version npm/Starter dans ce lot.
