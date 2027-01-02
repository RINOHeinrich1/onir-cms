---
name: onirtech-template-sdk
description: Use when creating, modifying, testing, building, validating, or packaging an Onirtech visual template (React, Vue, or vanilla HTML/CSS/JS) with @onirtech/template-sdk. Covers the host contract, business views and runtime filters (ADR-0193/0194), private data and signed resources (ADR-0196), registered accounts (ADR-0197), inspection zones, actions, mock harness, build, validation and packing.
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
npx @onirtech/create-onirtech-template@0.2.0 <id> --stack react   # ou vue | vanilla
cd <id>
npm install
npm run dev      # http://localhost:4500
npm test
npm run build    # React / Vue / TypeScript uniquement
npm run validate
npm run pack     # release/<id>-<version>.onirtech-template
```

Prérequis : Node.js 22.12+ (LTS 22), npm. Le SDK 0.5.0 et le générateur 0.2.0 sont publiés sur npm. Le générateur initialise le projet ; le SDK est sa dépendance de développement/runtime. Vérifier `npm ls @onirtech/template-sdk` après installation. Installation/mise à jour du skill (indépendante de npm) : `npx skills add RINOHeinrich1/onir-cms --skill onirtech-template-sdk`. Vérifier la révision du skill installé et celle du Host cible ; une publication npm n'active ni les fonctionnalités du Host ni une nouvelle version de template.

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
  aiEnabled: boolean;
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
    auth?: TemplateAuthState;
    account?: {
      mode: "registered";
      authenticated: boolean;
      profileAvailable?: boolean;
      securityAvailable?: boolean;
    };
  };
  resources: {
    data?: Record<string, unknown>;
    modelForm: TemplateFormField[] | null;
  };
};
```

Ce bloc est un extrait de présentation, pas une redéfinition des types : importer les types du SDK (`TemplateContext`, `TemplateAuthState`, `TemplateMessage`).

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
| `account` | déconnexion, `state.account`, `actions.logoutAppUser()` | bouton de secours hôte |
| `accountProfile` | `state.account.profileAvailable`, actions optionnelles de profil | formulaire/contrôle de secours hôte |
| `accountSecurity` | `state.account.securityAvailable`, `actions.openAccountSecurity?.()` | contrôle de secours hôte |

## Activation IA hôte (`ctx.aiEnabled`, ADR-0210)

`ctx.aiEnabled` est un booléen **fourni par l’hôte**, en lecture seule, qui indique si les
fonctionnalités IA du projet sont activées dans le backoffice ONIR-CMS. Ce n’est jamais un
paramètre visuel du template : ne le déclarez pas dans `params`, ne le déduisez pas de la
présence d’un fournisseur, de `messages` ou de l’orientation.

- `ctx.aiEnabled === false` : le template doit masquer/désactiver toute UI et toute action IA
  (section conversation, panneau de chat, bouton flottant, CTA/menu qui ouvrent le chat,
  identité conversationnelle) et afficher son rendu site sans IA. N’appelez jamais
  `submitIdentity`, `sendMessage`, `finish` ni une action IA dans ce mode.
- `ctx.aiEnabled === true` : le Chat/Assistant peut être rendu uniquement si la capacité
  requise (`messages`) est aussi présente.
- `supportedUsecase` sert à proposer le template (`website`, `ai_assistant`,
  `observability`) ; `capabilities` décrit ce que le template sait réellement rendre ;
  `ctx.aiEnabled` vient du backoffice. Les trois notions sont distinctes.
- Un template site-only (`supportedUsecase: ["website"]`, sans `messages`) n’affiche jamais
  de chat IA. Un template hybride `["website", "ai_assistant"]` avec `messages` masque son
  chat quand `ctx.aiEnabled === false`.

```ts
if (ctx.aiEnabled && ctx.capabilities.includes("messages")) {
  // rendre le chat / l’assistant
} else {
  // rendre le site sans chat IA, sans appeler d’action de conversation
}
```

Tests attendus : exécuter le rendu avec `aiEnabled: false` et vérifier qu’aucun chat/CTA chat
n’est présent et qu’aucune action IA n’est appelée ; puis avec `aiEnabled: true` pour vérifier
le comportement conversationnel existant.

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

## Collecte directe de fiches (`modelForm` + `submitFiche`, ADR-0212)

Un template peut afficher un formulaire de fiches et l’envoyer **sans conversation et sans
assistant IA**, même avec `ctx.aiEnabled === false`. Déclarez la capacité `modelForm` :
l’hôte fournit `ctx.resources.modelForm` et `ctx.state.collectionForm` depuis la liaison de
collecte du projet.

- Le template gère le rendu, les libellés, les états du formulaire et l’affichage des
  erreurs ; le cœur gère validation, stockage, identité, propriété `shared`/`owner`,
  confidentialité, consentement, quotas et webhooks existants.
- Action standard :

```ts
const result = await ctx.actions.submitFiche({ values: { nom: "Awa" } });
if (!result.ok) {
  // afficher result.errors
}
```

- Ne fabriquez jamais un `ficheKey` ou des champs hors de `ctx.resources.modelForm` /
  `ctx.state.collectionForm`. Utilisez les noms de champs du descripteur.
- `submitCollection` reste l’action de collecte conversationnelle existante ;
  `submitFiche` ne crée aucune conversation.
- Champs fichier : `ctx.actions.attachFile` / `removeAttachment` selon la capacité
  `attachments` et les descripteurs `file` du modèle. En collecte directe, l’upload est
  un staging lié au projet (aucune conversation) : la référence est ajoutée à
  `ctx.state.pendingAttachments`, puis automatiquement transmise avec `submitFiche`.
  Le template gère le rendu, l’aperçu et la suppression ; le cœur valide
  `accept`/`maxFiles`/`maxBytes`, stocke et associe les pièces à la fiche.
- Testez le formulaire avec `aiEnabled: false`, sans capacité `messages`.

## Confidentialité gérée par le template (`privacy`, ADR-0213)

Un template qui déclare la capacité `privacy` s’engage à afficher lui-même ses documents
de confidentialité et à recueillir le consentement de l’utilisateur. L’hôte ne montre
plus `ContactGate` ni l’écran générique devant un template `privacy`, y compris en mode
anonyme avec IA activée.

- `ctx.consent` : `{ texte, lien } | null`, politique liée au canal par le backoffice ;
- `ctx.state.privacyAccepted` : état d’acceptation explicite (initialement `false`) ;
- `ctx.actions.acceptPrivacy(accepted: boolean)` : à appeler après la case/le choix
  explicite de l’utilisateur ; l’hôte transmet ensuite `consentement: true` à la
  session anonyme. Le serveur reste l’autorité et refuse sans consentement.
- Le template doit rendre son document (`legal_pages` publié ou lien `ctx.consent.lien`),
  afficher un contrôle explicite, appeler `acceptPrivacy`, et ne pas envoyer de message
  tant que `ctx.consent !== null && ctx.state.privacyAccepted !== true`.
- Sans capacité `privacy`, le portail générique `ContactGate` reste le fallback.
- Ne jamais fabriquer le consentement côté template et ne pas demander d’e-mail/nom en
  anonyme.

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
- `registered` (utilisateur inscrit, ADR-0177) : compte `app_user`, email + mot de passe, vérification email et 2FA effective si imposée par le projet ou activée personnellement ; uniquement sur lien standard + canal page ;
- actions hôte `registerAppUser`, `loginAppUser`, `verifyAuthOtp`, `logoutAppUser` et état `ctx.state.auth` (`step`, `email`, `challengeId`, `message`, `error`) ;
- le template ne stocke jamais mot de passe, cookie ou jeton de session ;
- ADR-0197 M01 : déclarer `account` seulement si le template fournit une
  déconnexion accessible. Afficher l'action lorsque `ctx.state.account?.authenticated === true`.
  Cette indication ne donne aucun droit côté serveur ; l'état peut être absent
  sur un ancien hôte. Appeler `ctx.actions.logoutAppUser()` ; ne pas simuler la déconnexion en effaçant seulement les messages ni créer soi-même une nouvelle session. Nettoyer l’état local au démontage. L'hôte démonte le runtime pendant
  l'opération et recharge après confirmation ; en cas d'erreur, il propose de
  réessayer. Ne pas interpréter une erreur comme une déconnexion réussie.
  Sans capacité `account`, le host rend le contrôle de secours. Profil et sécurité ont leurs propres capacités additives (`accountProfile`, `accountSecurity`) ; ne pas déduire leur disponibilité de `account` seul ;
- sans rendu `registered` dans le template, l’hôte affiche son écran d’authentification de secours ;
- le fallback host ne change jamais le mode effectif du lien ;
- capacité `history` en mode `registered` : `loadConversations`, `openConversation` et `startConversation` retournent uniquement les conversations créées en mode `registered` pour l’`app_user` connecté sur ce lien (ADR-0178).

## Données d’affichage dynamiques : galerie, album, bibliothèque, catalogue

Les données métier proviennent des fiches ou des résultats de vues métier autorisées. Une galerie est une présentation
choisie par le template, pas une source spéciale du CMS.

- Déclarer la capacité `data` et un contrat de données dans `data.contracts`
  du manifeste (clé, libellé, description, version, schéma, `inputs` et mode `eager` ou `lazy`). L’exploitant associe le
  contrat à un modèle de fiches (mappings et filtres) ou à un attachement de vue métier dans le CMS
  (paramètres d’affichage dynamiques, ADR-0161).
- Pour un contrat `eager`, lire `ctx.resources.data?.[key]` : la valeur est
  directement le contenu du contrat (par exemple `{ "items": [...] }`). Pour un
  contrat `lazy`, appeler `ctx.data.load(key, options?)` avec les entrées
  déclarées (`options.inputs` si nécessaire). Le retour a exactement la forme :

  ```ts
  type DataResult<T> =
    | { status: "ok"; data: T; meta: { cached: boolean; generatedAt: string; revision: number; truncated: boolean } }
    | { status: "error"; code: DataErrorCode; message: string; fieldErrors?: { path: string; message: string }[] };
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
// Types exportés par le SDK publié 0.5.0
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
- Le backend prend en charge les nouveaux imports PNG/JPEG/WebP/GIF/AVIF, PDF/DOCX/TXT UTF-8, MP3/WAV/Ogg, MP4/WebM (10 Mio maximum). Ne pas supposer qu'un fichier référencé est disponible ou que son contenu binaire a été analysé par l'IA. Les URL signées expirent, sont revalidées et peuvent renvoyer 404 ; prévoir un état indisponible, ne pas reconstruire les paramètres, et ne pas contourner le Host. Pour une ressource individuelle, une URL valide ne suffit pas : la session du propriétaire doit encore être valide (voir la section ADR-0196). La réouverture de la conversation peut fournir de nouvelles URL. Les liens externes restent hors du contrôle du backend.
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
- aucun `pageerror` (le 404 `favicon.ico` est sans impact) ;
- si déclaré : vue métier lazy/eager, filtre absent/null/scalaire, cas vide/tronqué/refus,
  sources `business_view` et message sans source, réconciliation des snapshots ;
- si registered : profil, sécurité, déconnexion/reconnexion simulés, état refusé,
  sans donnée privée persistée. Si Host réel autorisé : contrôle des droits et
  ressources, deux comptes successifs, navigation arrière ; signaler BLOCKED
  si accès absent. Utiliser Chromium complet pour une preuve BFCache réelle,
  vérifier `pageshow.persisted` et non un simple `goBack()` ; pas de simulation.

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
  ADR-0105 (curseur d’inspection et zones), ADR-0193 (vues métier), ADR-0194 (paramétrage runtime), ADR-0196 (propriété individuelle), ADR-0197 (compte inscrit).

### Formats personnalisés : le template choisit son rendu

Un champ `file` peut contenir un format opaque (extension explicitement autorisée
par le modèle et par `ONIR_CUSTOM_FILE_EXTENSIONS` lors de l’import interne).
Le MIME de transport est `application/octet-stream`, sans attestation du format
binaire. L’URL signée de chaque fichier opaque contient `extension` (ex. `glb`),
métadonnée déclarative signée, y compris si le champ contient plusieurs fichiers.
Ne pas reconstruire, modifier ou journaliser l’URL signée. Le serveur impose un
téléchargement lors d’une navigation directe, mais **le template reste libre de
récupérer et interpréter les octets** avec son propre parseur ou moteur de rendu.
Pour les ressources signées accessibles sans cookie (non privées), utiliser `fetch(url, { credentials: "omit" })`, vérifier `response.ok`, puis
`response.arrayBuffer()`. Ne pas appliquer ce mode aux ressources `owner` qui exigent une session ; voir ADR-0196 ci-dessous. Une iframe doit autoriser l’origine publique du CMS
dans son manifeste `network` (CSP `connect-src`). La route signée accepte CORS
sans credentials ; les endpoints dashboard restent privés. Prévoir un
téléchargement ou un état indisponible en repli. Ne jamais exécuter un fichier
ou injecter du HTML non fiable. Une extension déclarée ne certifie pas le
contenu ; le parseur doit valider les octets.


## Vues métier (`business_view`) — contrat de données

Une vue métier expose le type public du SDK `TemplateBusinessViewData` ; cela ne signifie pas que les données sont publiques.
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

### Exemple complet du bloc de manifeste (ventes par catégorie)

Ajouter ce bloc au manifeste source d'un projet généré, en conservant ses autres
capacités et contrats. Le générateur produit les autres champs obligatoires (UI,
identifiant, version, réseau, etc.). L'exploitant publie un binding pour `ventes`
vers un **attachement** autorisé de la vue, pour le lien et la surface d'usage ;
le template ne choisit pas `attachmentId`, `linkId`, l'organisation ni des IDs de
vue à l'exécution. Exposer les colonnes `categorie` et `total` et autoriser la
source `runtime` du paramètre facultatif `categorie` sur la vue et son attachement.

<!-- skill-example: business-view-manifest -->
```json
{
  "capabilities": ["data"],
  "data": {
    "contracts": [{
      "provider": "business_view",
      "key": "ventes",
      "label": "Ventes par catégorie",
      "description": "Totaux calculés par le CMS pour le périmètre autorisé",
      "version": 1,
      "loading": "lazy",
      "inputs": [{ "key": "categorie", "type": "string", "required": false }],
      "schema": {
        "type": "object",
        "additionalProperties": true,
        "required": ["columns", "rowCount", "truncated", "emptyResult", "resolvedParameters", "executedAt", "contractVersion"],
        "properties": {
          "columns": {
            "type": "array",
            "items": {
              "type": "object",
              "additionalProperties": true,
              "required": ["key", "type"],
              "properties": { "key": { "type": "string" }, "label": { "type": "string" }, "type": { "type": "string" } }
            }
          },
          "rowCount": { "type": "integer" },
          "truncated": { "type": "boolean" },
          "emptyResult": { "type": "boolean" },
          "resolvedParameters": { "type": "object", "additionalProperties": true },
          "executedAt": { "type": "string" },
          "contractVersion": { "type": "integer" }
        }
      }
    }]
  }
}
```

Le sous-ensemble JSON Schema du CMS exige `items` homogène pour un tableau :
il ne sait pas décrire les cellules hétérogènes de `rows` avec `oneOf`, des tuples
ou `type: "null"`. Comme les exemples officiels A/B, laisser `rows` dans les
propriétés additionnelles et **vérifier le tableau et les cellules par type** au
rendu. Le runtime fournit `rows` ; ne pas le fabriquer lorsque le retour est
invalide. `additionalProperties` n'étend jamais les autorisations du serveur.

Fixture de développement `harness-data.json` (données fictives, réponse par
`default` du harness, pas une requête réelle à la vue) :

<!-- skill-example: business-view-fixture -->
```json
{
  "ventes": {
    "default": {
      "columns": [{ "key": "categorie", "type": "string" }, { "key": "total", "type": "number" }],
      "rows": [["A", 100], ["B", 200], ["C", 0]],
      "rowCount": 3,
      "truncated": false,
      "emptyResult": false,
      "resolvedParameters": {},
      "executedAt": "2026-01-01T00:00:00.000Z",
      "contractVersion": 1
    }
  }
}
```

### Forme réellement retournée par le runtime

Importer `TemplateBusinessViewData` depuis le SDK 0.5.0 : `columns` (clé, label
facultatif, type), `rows` (cellules hétérogènes en lecture seule), `rowCount`,
`truncated`, `emptyResult`, `resolvedParameters`, `executedAt`, `contractVersion`
et éventuellement `visualizationHint`. Ne pas confondre `data.contracts[].version`
(version du contrat du template) et `contractVersion` (version du contrat de
paramètres de la vue). Le SDK ne fournit pas de moteur de graphiques dédié ;
le template choisit son rendu, sans recalculer la logique métier ni déduire un
total d'un extrait tronqué. `resolvedParameters` ne doit pas servir à déduire
l'identité : les paramètres sensibles et réservés ne sont pas exposés.

### Filtre interactif et états de rendu

<!-- skill-example: business-view-filter -->
```ts
import type { OnirtechContext, TemplateBusinessViewData } from "@onirtech/template-sdk";

// Fonction locale à appeler au chargement/à la validation du filtre.
// undefined = absence ; null et chaîne vide ne sont pas des absences (0/false restent des valeurs des autres types d’inputs).
async function chargerVentes(ctx: OnirtechContext, categorie?: string | null) {
  return ctx.data.load<TemplateBusinessViewData>("ventes", {
    inputs: categorie === undefined ? {} : { categorie },
  });
}
```

Exemple : `chargerVentes(ctx, "B")` demande la catégorie B ;
`chargerVentes(ctx)` laisse le serveur résoudre les valeurs ;
`chargerVentes(ctx, null)` envoie un null explicite (accepté seulement si nullable
sur la vue). Dans le contrôle « Toutes », choisir explicitement l'absence si
c'est la sémantique voulue. Ne pas utiliser `value || default` ni filtrer les
lignes localement pour prétendre recalculer les totaux. En Vue, passer
`ctx.value` dans le script. Pour un `eager`, lire `ctx.resources.data?.[key]`
selon son schéma ; ne pas supposer que la valeur existe.

Prévoir chargement, succès, vide (`emptyResult` ou `rowCount === 0`),
tronqué (`truncated`), et `status: "error"`. L'UI rend seulement les lignes et
colonnes reçues, avec un repli sûr pour les cellules inconnues. Ne jamais
interpréter un résultat vide ou une erreur comme une valeur métier zéro.
Traiter `DATA_UNBOUND`, `DATA_DISABLED`, `DATA_INPUT_INVALID`, `DATA_TIMEOUT`,
`DATA_LIMIT`, `DATA_UNAUTHORIZED`, `DATA_CONTRACT_INVALID` et `DATA_PROVIDER_ERROR`
selon le `DataResult` du SDK. N'inventer aucun code SDK : une incompatibilité ou
une revalidation peut être exposée via `DATA_PROVIDER_ERROR` ; indiquer que la
configuration doit être vérifiée. Masquer les données précédentes si le contexte
ou les droits changent ; ignorer les réponses tardives d'un ancien contexte.

### Paramètres et valeurs (ADR-0194)

- `ctx.data.load(key, { inputs })` transporte uniquement les clés déclarées
  (`TemplateDataInputValue = string | number | boolean | null`, nombre fini,
  entier si déclaré `integer`) ; pas de tableau/objet ou filtre SQL libre. Le
  domaine d'une vue peut avoir d'autres types/bindings serveur, ce n'est pas
  une extension du transport scalaire du SDK.
- `system` et `actor` (organisation/dates serveur, utilisateur/lien/conversation
  vérifiés) viennent uniquement du serveur. Ne jamais les déclarer comme inputs
  clients, ni fournir `owner_id`, identifier le propriétaire via email, substituer
  un identifiant à une session, ou inventer une valeur de repli.
- `runtime` = valeur explicite du consommateur (ex. `inputs.categorie`),
  `template` = valeur d'un binding de paramètres du template publié résolue côté
  serveur, `assistant` = proposition IA validée côté serveur. Les trois sont
  distinctes. Le manifeste ne déclare pas `allowedSources` : ce réglage est
  celui de la vue et de son attachement dans le CMS.
- Le serveur rejette d'abord les sources/paramètres non autorisés, puis résout
  les valeurs présentes par priorité `system > actor > runtime > template > assistant`.
  Aucune source non autorisée n'est ignorée silencieusement. Réservés `system` /
  `actor` : aucun consommateur ni défaut ne peut les remplacer.
- `testVariables` sont uniquement des valeurs de préparation/test de la vue,
  jamais des données d'exécution. `runtimeDefaults` n'est pas une source : si
  aucune valeur autorisée n'a été fournie, le défaut valide de l'attachement
  prime celui de la vue ; aucun défaut sur `system`/`actor`. `null` explicite
  accepté court-circuite les défauts. `required`/`nullable`, types, contraintes
  et options sont vérifiés par le serveur ; ne pas suppléer un paramètre absent
  ou invalide côté UI.
- Un changement de vue peut être `compatible`, `needs_validation` ou
  `incompatible`. La validation/revalidation des versions et empreintes revient
  à l'exploitant ; pas de basculement silencieux, ni contournement avec un
  contrat antérieur/une autre vue. Afficher l'indisponibilité, demander de
  vérifier l'attachement/binding et revalider ou republier si nécessaire. Un
  changement du manifeste impose une nouvelle version du template, pas une
  modification d'une version installée.

### Direct vs conversationnel (ADR-0193)

- Direct : `provider: "business_view"` + contrat `data` ; ne déclenche pas l'IA.
- Conversationnel : `message.sources` (capacité `messages`) ; l'assistant choisit
  les attachements autorisés pour la surface `chat` et propose des paramètres
  autorisés. ON/OFF est une configuration serveur, pas une option du template.
  OFF ou aucune sélection valide : aucune carte `business_view` à inventer ;
  les autres sources peuvent rester présentes. Ne pas appeler `ctx.data.load`
  pour recréer une carte ni lancer de second chat pour compléter la réponse.
- La carte réellement publiée a `modelKey: "business_view"`, `id` de
  l'attachement, `label`, `fields` avec `date` (texte), `count` (nombre),
  `rows` (texte : JSON d'un échantillon `{ columns, rows }` ou message vide/limité).
  Ce n'est **pas** `TemplateBusinessViewData` ni une API d'exécution. Rendre par
  le renderer générique ; si un rendu spécial parse ce texte, valider la forme
  et prévoir un repli textuel échappé. Ne jamais déduire le total d'un extrait.

<!-- skill-example: business-view-source -->
```json
{
  "id": "attachement-exemple",
  "modelKey": "business_view",
  "label": "Ventes par catégorie",
  "fields": [
    { "key": "date", "label": "Calcul", "type": "text", "value": "2026-01-01T00:00:00.000Z" },
    { "key": "count", "label": "Lignes retournées", "type": "number", "value": 1 },
    { "key": "rows", "label": "Résultat", "type": "text", "value": "{\"columns\":[\"categorie\",\"total\"],\"rows\":[[\"B\",200]]}" }
  ]
}
```

Tester la carte réelle, son absence, `Extrait`, 0 ligne, la réouverture et le
remplacement du snapshot par `message.id`. Une carte n'est pas une preuve
supplémentaire d'autorisation. Le catalogue d'attachements, Search V2, la
planification et SQL restent des responsabilités serveur.

## Données privées et propriété des fiches (ADR-0196)

- `shared` est la politique par défaut ; `owner` est une politique immuable
  choisie à la création d'un modèle, opt-in expérimental, flag serveur
  `ONIR_FICHE_OWNERSHIP` désactivé par défaut. Ne pas activer ce flag depuis un
  template. Une fiche `shared` n'est pas nécessairement publique : les droits
  du projet, de la surface et des champs s'appliquent toujours.
- Pour `owner` (fiche ou vue individuelle), session `registered` vérifiée pour
  l'organisation et le lien, identité déduite par le serveur, jamais par un
  email/ID fourni par l'UI. Contact, OTP visiteur, anonyme, session expirée ou
  révoquée n'autorisent pas une fiche privée. `account.authenticated` est une
  indication d'affichage, pas une preuve d'autorisation. `owner_id` est une
  projection système en lecture seule côté vues ; ne pas l'écrire en collecte.
- Aucun repli sur un modèle partagé, une vue globale, un ancien snapshot, un
  résultat d'Alice ou une recherche directe si Bob reçoit vide/refus. Ne pas
  essayer de partager/exporter, changer ou migrer le propriétaire depuis le
  template. Les parcours V1 non pris en charge doivent rester refusés.
- Les vues individuelles ne partagent pas le cache runtime entre utilisateurs.
  Côté template, aucun stockage persistant ni cache partagé des profils, fiches,
  messages privés, résultats, URLs signées ou binaires (localStorage,
  sessionStorage, IndexedDB, Cache Storage, service worker). Garder seulement
  l'état en mémoire nécessaire à l'écran courant ; le détruire au démontage,
  changement de compte/conversation ou refus de session/droits. Ignorer toute
  réponse asynchrone d'un contexte devenu obsolète. Ne jamais injecter de données
  privées dans des paramètres de template, journaux ou télémétrie.
- Ressources privées : la signature de `/api/chat/source-resource` ne suffit pas
  pour une fiche `owner` ; l'accès revalide la session et la propriété, ainsi que
  l'autorisation du champ. En iframe d'organisation (origine opaque), ne pas
  utiliser `fetch(..., { credentials: "omit" })` pour un fichier `owner` ni
  ajouter des cookies, tokens, CORS ou une route proxy. Pour un clic d'ouverture
  ou de téléchargement utiliser `ctx.actions.openMedia(url)` avec l'URL HTTP(S)
  absolue déjà fournie/résolue par l'hôte ; le parent ouvre la ressource et le
  serveur contrôle la session. Si l'URL n'est pas exploitable ou si le rendu
  intégré est refusé, afficher un repli/état indisponible ; ne pas reconstruire
  la signature ou l'origine. Une URL expirée (404) ou révoquée ne doit pas être
  conservée/rejouée ; à la reprise, utiliser seulement les références fraîches
  du Host. Le fetch opaque sans credentials concerne les ressources accessibles
  sans session, non les fichiers privés. Ne jamais loguer une URL signée.
- Recette avec Host autorisé : Alice puis Bob, même navigateur et autre onglet,
  autre compte/autre application, anonyme/OTP/contact, ancienne URL/cookie
  après logout/rotation, ressource expirée naturellement. Vérifier que seules
  les données du propriétaire apparaissent. Harness = données fictives, pas
  preuve de RLS, d'autorisation de ressource ou de révocation serveur.

## Compte utilisateur inscrit (ADR-0197)

### Contrôles de compte et renvoi de code

Pour un template de confiance, les handlers suivants sont des fonctions locales
à relier à des boutons distincts (ne pas les exécuter au montage). Le manifeste
ne déclare que les contrôles réellement rendus ; les autres restent à l’hôte.
En iframe, utiliser le bridge/document hôte et les mêmes actions médiées ; le
formulaire de connexion/inscription est natif et hors de l’iframe non fiable.

<!-- skill-example: account-controls -->
```ts
import { hasCapability, type OnirtechContext } from "@onirtech/template-sdk";

function controlesCompte(ctx: OnirtechContext) {
  const account = ctx.state.account;
  const connecte = account?.mode === "registered" && account.authenticated;
  return {
    deconnexion: connecte && hasCapability(ctx, "account")
      ? () => ctx.actions.logoutAppUser() : undefined,
    profil: connecte && account?.profileAvailable === true &&
      hasCapability(ctx, "accountProfile") && ctx.actions.openAccountProfile
      ? () => ctx.actions.openAccountProfile?.() : undefined,
    securite: connecte && account?.securityAvailable === true &&
      hasCapability(ctx, "accountSecurity") && ctx.actions.openAccountSecurity
      ? () => ctx.actions.openAccountSecurity?.() : undefined,
  };
}

async function renvoyerCode(ctx: OnirtechContext) {
  const auth = ctx.state.auth;
  if ((auth?.step === "verify_email" || auth?.step === "two_factor") &&
      auth.challengeId && ctx.actions.resendAuthOtp) {
    await ctx.actions.resendAuthOtp({ challengeId: auth.challengeId });
    // Le Host fournit le nouveau challenge via state.auth ; relire le contexte live.
  }
}
```

Recalculer les contrôles à chaque actualisation du contexte, masquer les
contrôles personnalisés indisponibles, afficher l'erreur si l'hôte la signale.
Ne pas conserver les closures d'un contexte privé démonté. Un clic sur profil
ou sécurité ne signifie pas que l'opération a réussi. Le Host gère les contrôles
de secours, les formulaires sensibles et le résultat de la déconnexion.

### Profil personnel — ADR-0197 M02

Capacité additive `accountProfile`, indépendante de `account` (déconnexion).
Sur une page registered authentifiée, vérifier
`ctx.state.account?.profileAvailable === true`. Le bouton « Mon profil » peut
appeler `ctx.actions.openAccountProfile?.()` (formulaire hôte, recommandé).
Pour un rendu personnalisé, `loadAccountProfile?.()` est optionnelle (retour `undefined` si absente), sinon sa promesse retourne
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
La préférence 2FA (M04) suit les règles ci-dessous ; pas de récupération de mot de passe sans session dans ce contrat.


### ADR-0197 M04 — Double authentification email personnelle

La capacité `accountSecurity` et `actions.openAccountSecurity?.()` restent
inchangées. Le formulaire de préférence, le mot de passe courant et le code
de confirmation sont **dans l’hôte**, y compris pour un template iframe ;
aucune action de **changement de sécurité** du SDK ne reçoit ces secrets. Le parcours historique de connexion/inscription d’un web-component de confiance conserve `loginAppUser`/`registerAppUser` et `verifyAuthOtp` avec leurs signatures existantes ; jamais de secret dans le contexte, un stockage ou une iframe non fiable. Le réglage obligatoire du créateur
prime, la préférence est conservée et tout changement personnel confirmé
provoque une reconnexion. L'activation obligatoire du projet révoque les
sessions déjà ouvertes de l'application ; ne pas conserver du contenu privé
après le refus d'une session. Si le projet cesse d’imposer la 2FA, la préférence personnelle reste inchangée. Une indisponibilité SMTP avec 2FA exigée (projet OU compte) bloque explicitement la connexion : aucune session n’est créée, aucun contournement ni code de secours automatique. Ne pas fabriquer une session ou masquer un refus.

Sur le parcours d'authentification historique (`state.auth.step` =
`verify_email` ou `two_factor`), tester la présence de l'action additive
`actions.resendAuthOtp?.({challengeId})`. Utiliser le **nouveau**
`state.auth.challengeId` fourni par l'hôte ; le précédent est invalidé.
Ne pas transmettre de mot de passe ou de code à cette action de renvoi.
Les anciens codes ne sont pas réutilisables, les limites et l'autorité sont côté serveur ; les aperçus/harness simulent,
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
- Ne pas persister le runtime privé lors de navigation (BFCache), logout,
  révocation ou changement de compte. L'hôte masque/démonte la vue privée et
  revalide au retour ; les signaux inter-onglets ne contiennent aucune donnée
  privée. Ne pas ajouter de stockage ou de mécanisme de restauration concurrent
  ni supposer qu'un `pageshow` prouve une session. Tester retour arrière et
  reconnexion avec deux comptes dans le même navigateur.
- Le runtime standalone vérifie une session réelle au reload. Un export
  précédemment produit doit être reconstruit, après autorisation, pour
  intégrer ce runtime ; les releases historiques restent immuables.

Recette locale : [ADR-0197 M05](../../README-ADR0197-M05-RECETTE.md) ; SDK 0.5.0 publié. BFCache réellement observé en standalone pour Starter 1.14.0, 1.10.2 et iframe (Chromium complet, `pageshow.persisted === true`) ; navigation arrière sûre mais restauration BFCache public `/l/<token>`/natif non démontrée. Ne pas annoncer une qualification BFCache sur ces surfaces. ADR-0193/0194/0196 : 11 contrôles fonctionnels locaux consolidés sur plusieurs exécutions, pas un run unique ; latence IA variable, S3/DNS/préproduction restant à qualifier. Le harness ne clôture aucune de ces réserves.
