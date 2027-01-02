# Norme des Templates visuels — v1 (`onirtech.template-host.v1`)

> Référence développeur **officielle**. Gouvernée par l'ADR-0019.
> Inspiration : ONIRIA V3 (`oniria.package-host.v1`), **réduite au frontend**.
> Une version publiée est **immuable**.

Un **template visuel** personnalise l'interface **publique** du chat et du
formulaire de prospection (`/l/<token>`). C'est un **package UI-only** : il **décrit
et rend** l'interface ; il ne parle **jamais** à la base ni à l'API directement — il
**émet des actions** que l'hôte exécute.

---

## 1. Vocabulaire

- **Hôte** : la page `/l/<token>` du dashboard (possède la session, appelle l'API).
- **Template** : le code tiers (bundle) qui rend l'UI.
- **Contexte** : l'objet **gelé** injecté par l'hôte dans le template (état +
  ressources + actions).
- **Capacité** : une ressource de l'hôte que le template déclare vouloir utiliser.
- **Transport** : comment le contexte/les actions circulent (`web-component` ou
  `iframe`). Le **contrat logique est identique**.

---

## 2. Structure du bundle

```text
mon-template/
├── onirtech.template.json   # manifeste (obligatoire, racine)
├── index.js                 # entry (bundle ESM enregistrant le Custom Element)
├── preview.png              # aperçu 16:9 du catalogue (optionnel)
├── styles.css               # (optionnel)
└── assets/…                 # images, polices (optionnel)
```

L'archive distribuée est `release/<id>-<version>.onirtech-template` (ZIP),
accompagnée de `release/<id>-<version>.release.json` (SHA-256 du bundle, liste des
assets + hash, `hostProtocol`).

Si `preview.png` (ou `assets/preview.png`) est présent, il est utilisé comme
aperçu du template dans le catalogue et sur sa fiche.

---

## 3. Manifeste `onirtech.template.json`

```json
{
  "schemaVersion": 1,
  "kind": "template",
  "id": "aurora",
  "name": "Aurora",
  "description": "Chat et formulaire clairs, orientés conversion.",
  "version": "1.0.0",
  "publisher": { "id": "onirtech", "name": "ONIRTECH", "trustLevel": "official" },
  "compatibility": { "hostProtocol": "onirtech.template-host.v1" },
  "ui": {
    "mode": "web-component",
    "entry": "./index.js",
    "element": "onirtech-template-aurora",
    "integrity": "sha256-AAAA…",
    "shadowDom": "open"
  },
  "capabilities": ["messages", "media", "modelForm", "theme"],
  "network": [],
  "params": [
    {
      "key": "titre_de_livre",
      "label": "Titre du livre",
      "description": "Titre affiché sur la couverture de l'album",
      "type": "string",
      "default": "album",
      "maxLength": 60
    }
  ]
}
```

### Règles
- `schemaVersion` = `1` ; `kind` = `"template"`.
- `id` : **kebab-case** `^[a-z][a-z0-9-]*$`, **unique**, sert de namespace. Le
  renommer = créer un autre template.
- `version` : **SemVer** ; une version publiée est **immuable** (toute modif incrémente).
- `publisher.trustLevel` : `official` | `verified` | `community` (détermine le
  **transport** autorisé, section 6).
- `compatibility.hostProtocol` : `"onirtech.template-host.v1"` (contrat supporté).
- `ui.mode` : `"web-component"` (confiance) ou `"iframe"` (community).
- `ui.entry` : chemin **relatif sûr** (pas d'absolu, pas de `..`).
- `ui.element` : kebab-case ; un Custom Element **doit** être enregistré par le bundle
  (vérifié au `validate`).
- `ui.integrity` : **SRI** `sha256-<base64>` du bundle final (calculé au build, **jamais**
  copié d'un exemple).
- `ui.shadowDom` : `open` | `closed` | `none` (mode WC).
- `capabilities` : sous-ensemble de `messages`, `media`, `modelForm`, `theme`,
  `userState`, `knowledge`, `attachments`, `fallback` (une capacité non déclarée n'est **pas**
  fournie). `userState`, `knowledge`, `attachments` et `fallback` sont des **extensions
  additives** (ADR-0020, ADR-0034).
- `network` : liste de domaines externes autorisés — **vide par défaut**.
- `params` : variables **paramétrables par lien** (ADR-0023 et ADR-0095, §12) —
  optionnel, `[]` par défaut.

> Champs **non repris** pour l'instant (présents dans ONIRIA V3 mais inutiles ici) :
> `views`, `navigation`, `intentions`, `resources`, `migrations`,
> `serviceDependencies`, `sdkVersion`, `basePath`.

---

## 4. Types du contrat

```ts
export type TemplateTrustLevel = "official" | "verified" | "community";
export type TemplateCapability =
  | "messages"
  | "media"
  | "modelForm"
  | "theme"
  | "userState"     // extension additive (ADR-0020)
  | "knowledge"     // extension additive (ADR-0020)
  | "attachments"   // extension additive (ADR-0034)
  | "fallback";     // extension additive (ADR-0059)

export type TemplateParamValue =
  | string
  | number
  | boolean
  | TemplateParamValue[]
  | { [key: string]: TemplateParamValue };

export type TemplateMessageMedia = {
  type: "photo" | "lien";
  libelle: string;
  url: string;          // photo : URL interne ; lien : URL externe
};

/** État du visiteur déduit (message **utilisateur**, capacité `userState`). */
export type TemplateMessageUserState = {
  label: "neutral" | "content" | "triste";
  confidence: number;   // 0..1
};

/** Référence de connaissance utilisée (message **assistant**, capacité `knowledge`). */
export type ConnaissanceRef = { ref: string; titre: string };

export type TemplateAttachment = {
  id: string;
  fieldName: string;
  fieldLabel: string;
  originalName: string;
  mime: string;
  sizeBytes: number;
  url: string;          // URL signée courte durée
  createdAt: string;
};

export type TemplateMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  medias: TemplateMessageMedia[];
  at: string;           // ISO 8601
  attachments?: TemplateAttachment[];     // optionnel (ADR-0034)
  userState?: TemplateMessageUserState;   // optionnel (ADR-0020)
  knowledge?: ConnaissanceRef[];          // optionnel (ADR-0020)
  authorName?: string;                    // optionnel (ADR-0043, opérateur)
};

export type TemplateMediaItem = { id: string; libelle: string; url: string };
export type TemplateFormField = {
  name: string;
  label: string;
  type: "text" | "textarea" | "select" | "multi" | "url" | "email" | "file";
  required: boolean;
  options?: string[];
  /** Champ `file` uniquement (ADR-0034). */
  accept?: string[];
  maxFiles?: number;
  maxBytes?: number;
};

export type OnirtechTemplateContext = Readonly<{
  host: { protocol: "onirtech.template-host.v1"; version: 1 };
  link: {
    type: "standard" | "specifique";
    label: string;
    /** Flag lien : état du visiteur activé (double garde, ADR-0020). */
    userStateEnabled: boolean;
  };
  locale: string;                                   // ex. "fr"
  brand: { name: string; logoUrl: string | null };
  theme: Readonly<Record<string, string>>;          // tokens opérateur (couleurs…)
  /** Variables déclarées par le template, résolues (défauts ⊕ lien), GELÉES. */
  params: Readonly<Record<string, TemplateParamValue>>;
  capabilities: readonly TemplateCapability[];
  /** Politique de confidentialité rattachée au lien (null si aucune). */
  consent: Readonly<{ texte: string; lien: string }> | null;
  state: Readonly<{
    phase: "identity" | "chat";          // formulaire d'identification ou discussion
    status: "en_cours" | "finalisee";
    messages: readonly TemplateMessage[];
    typing: boolean;
    /** Pièces téléversées, pas encore envoyées (capacité `attachments`). */
    pendingAttachments?: readonly TemplateAttachment[];
    /** Menu de secours actif (capacité `fallback`). */
    fallback?: Readonly<{
      intro: string;
      questions: readonly { id: string; label: string }[];
      showCollectionForm: boolean;
    }>;
  }>;
  resources: Readonly<{
    media: Readonly<{ photos: readonly TemplateMediaItem[]; liens: readonly TemplateMediaItem[] }>;
    modelForm: readonly TemplateFormField[] | null;  // champs du modèle de raisonnement
  }>;
  actions: Readonly<{
    /** Formulaire d'identification (lien standard). */
    submitIdentity(data: {
      nom: string; email: string;
      contacts?: { type: string; valeur: string }[];
      consentement?: boolean;
    }): void;
    /** Message du visiteur (peut être vide si des pièces sont en attente). */
    sendMessage(content: string): void;
    /** Téléverse une pièce pour un champ fichier (capacité `attachments`). */
    attachFile(fieldName: string, file: File): Promise<void>;
    /** Retire une pièce en attente. */
    removeAttachment(attachmentId: string): Promise<void>;
    /** Bouton « Terminer » : génère la fiche. */
    finish(): void;
    /** Sélectionne une question du menu de secours (capacité `fallback`). */
    selectFallback(questionId: string): void;
    /** Ferme le menu de secours et laisse le template afficher son formulaire. */
    openCollectionForm(): void;
    /** Enregistre les valeurs du formulaire de collecte conversationnelle (capacité `modelForm`). */
    submitCollection(values: Record<string, string>): Promise<void>;
    /** Enregistre directement une fiche sans conversation (ADR-0212, capacité `modelForm`). */
    submitFiche(payload: {
      values: Record<string, string>;
      ficheKey?: string;
      ficheInstanceId?: string;
    }): Promise<{ ok: boolean; ficheId?: string; ficheKey?: string; status?: string; errors?: Record<string, string> | string[] }>;
    /** Rafraîchit une ressource (résout la promesse avec la donnée à jour). */
    request(capability: TemplateCapability): Promise<unknown>;
    /** Ouvre un lien média (validé/allowlisté par l'hôte). */
    openMedia(url: string): void;
    /** Ajuste la hauteur du template (iframe). */
    resize(height: number): void;
  }>;
  /** Abonnement aux mises à jour (retourne une fonction de désabonnement). */
  on(event: "state" | "resources" | "error", cb: (payload: unknown) => void): () => void;
}>;
```

**Gelé** : le template ne mute pas le contexte ; il réagit aux mises à jour `on(...)`
et **appelle des actions**. Aucun secret, aucune connexion base/API n'est exposé.

---

## 5. Transport A — Web Component (`official` / `verified`)

L'hôte :
1. **vérifie l'intégrité** du bundle (SRI), puis l'importe dynamiquement ;
2. crée l'élément `ui.element` ;
3. affecte `element.onirtechContext = ctx` (et à chaque mise à jour).

```ts
class OnirtechTemplateAurora extends HTMLElement {
  #ctx?: OnirtechTemplateContext;
  #root = this.attachShadow({ mode: "open" });

  set onirtechContext(ctx: OnirtechTemplateContext) {
    this.#ctx = ctx;
    this.render();
  }
  connectedCallback() { this.render(); }
  private render() { /* rendu libre (framework au choix) */ }
}
customElements.define("onirtech-template-aurora", OnirtechTemplateAurora);
```

Le template appelle `this.#ctx.actions.sendMessage(...)`, etc., et s'abonne via
`this.#ctx.on("state", …)`.

---

## 6. Transport B — iframe sandboxée (`community`)

L'hôte monte `<iframe sandbox="allow-scripts allow-forms">` (**sans**
`allow-same-origin` → **origine opaque**) pointant le bundle, et échange par
`postMessage` — **même contrat logique** :

- **hôte → iframe**
  - `{ __onirtech: 1, type: "init", context: OnirtechTemplateContext }`
  - `{ __onirtech: 1, type: "state", state }` (à chaque évolution)
  - `{ __onirtech: 1, type: "resources", resources }`
  - `{ __onirtech: 1, type: "error", code, message }`
- **iframe → hôte**
  - `{ __onirtech: 1, type: "ready" }`
  - `{ __onirtech: 1, type: "action", action: "sendMessage", payload: { content, attachmentIds? } }`
  - `{ __onirtech: 1, type: "action", action: "attachFile", payload: { fieldName, name, mime, data } }`
  - `{ __onirtech: 1, type: "action", action: "removeAttachment", payload: { attachmentId } }`
  - `{ __onirtech: 1, type: "action", action: "submitIdentity", payload }`
  - `{ __onirtech: 1, type: "action", action: "finish" }`
  - `{ __onirtech: 1, type: "action", action: "selectFallback", payload: { questionId } }`
  - `{ __onirtech: 1, type: "action", action: "openCollectionForm" }`
  - `{ __onirtech: 1, type: "action", action: "submitCollection", payload: { values } }`
  - `{ __onirtech: 1, type: "action", action: "submitFiche", payload: { values, ficheKey?, ficheInstanceId? } }` (collecte directe sans conversation, ADR-0212)
  - `{ __onirtech: 1, type: "action", action: "acceptPrivacy", payload: { accepted: boolean } }` (template `privacy` : acceptation explicite ; l’hôte transmet ensuite `consentement: true` à la session anonyme, ADR-0213)
  - Pièces jointes directes : l’upload staging est rattaché au lien (aucune conversation), la référence figure dans `state.pendingAttachments`, puis le heartbeat de soumission joint automatiquement `{ fieldName, attachmentId }` ; le cœur valide les contraintes du champ `file`, associe la pièce à la fiche et déclenche les mêmes événements/webhooks.
  - `{ __onirtech: 1, type: "action", action: "request", payload: { capability } }`
  - `{ __onirtech: 1, type: "action", action: "openMedia", payload: { url } }`
  - `{ __onirtech: 1, type: "resize", payload: { height } }`

L'hôte **valide l'origine, le schéma et la capacité** avant toute exécution.

Un adaptateur fourni par le starter-kit expose la **même** surface `ctx.actions` /
`ctx.on` en mode iframe, de sorte que le code du template est **identique** dans les
deux transports.

---

## 7. Sécurité (défense en profondeur)

- **Intégrité SRI** vérifiée avant exécution ; assets **immuables**, servis en
  **lecture seule**.
- **iframe** : origine **opaque** (pas de cookie, pas de DOM hôte), CSP dédiée.
- **Validation stricte** des messages entrants (origine, schéma, capacité déclarée).
- **Capabilities** en **allowlist** : une capacité non déclarée n'est pas fournie.
- **Réseau externe interdit** par défaut ; autorisé seulement si déclaré dans
  `network` (et accepté par l'admin).
- **Le template n'accède jamais** à la base, aux secrets, ni à l'API : uniquement des
  **actions** médiées par l'hôte.
- **Connaissances** : seules les **métadonnées** (référence + titre) des
  connaissances réellement utilisées sont exposées, et uniquement si le template
  déclare la capacité `knowledge` **et** que la source est active (ADR-0020).
  Jamais le contenu des connaissances ni le prompt serveur.
- Import : anti-**zip-bomb**, limites de taille, contrôle des types MIME, manifeste
  validé, **validation admin** avant activation.

---

## 8. Cycle de développement

```bash
# Scaffolder un template + harness de dev
npx @onirtech/create-onirtech-template mon-template

# Dev : harness local (émule le côté HÔTE du contrat, données mock, live-reload,
#       transport au choix web-component | iframe)
npm run dev

# Validation locale (manifeste, entry → Custom Element, intégrité, capacités, réseau)
npm run validate

# Empaquetage → release/<id>-<version>.onirtech-template + release.json (SHA-256)
npm run pack
```

Le **template `default`** (l'UI actuelle du dashboard) sert d'**exemple de référence**
open source.

---

## 9. Versionnement & compatibilité

- Le contrat est **versionné** : `onirtech.template-host.v1`. Le manifeste déclare
  `compatibility.hostProtocol`.
- Au chargement, l'hôte refuse (ou dégrade vers le template `default`) un template
  dont le `hostProtocol` n'est pas supporté.
- Les évolutions du contrat **ajoutent** des capacités/champs optionnels (jamais de
  rupture silencieuse) ; une rupture ⇒ `onirtech.template-host.v2`.
- **Un lien épingle une version** du template (snapshot) : les mises à jour ne
  changent pas rétroactivement les liens existants.

---

## 10. Développement local & isolation (aucune connexion à la prod)

- **Hôte simulé (harness)** : le starter-kit fournit un petit serveur **local et
  autonome** qui implémente le **côté hôte** du contrat avec des **données mock**
  (conversation, médias, champs de formulaire, thème). **Aucune** connexion à un
  dashboard, une base, une API ou un secret : le développement est **100 % hors-ligne**.
- Le harness affiche un bandeau **« MOCK »** et **refuse** tout jeton d'un
  environnement non local (garde-fou anti-confusion).
- **INTERDIT** de pointer un environnement de développement (dashboard, base, API,
  token) vers la **production**. La prod n'est accessible que via le **panneau
  admin** et les droits RBAC — jamais depuis un poste de développement de template.
- **Intégration réelle = décision admin** : le développeur **livre une archive**
  (`.onirtech-template`) ; l'admin l'**importe**, la **valide**, la **prévisualise**
  et l'**applique** à un lien dans le panneau. Le développeur n'a donc **pas besoin**
  d'un lien de chat ni d'un accès à la prod.
- Les **types du contrat** exposés par l'hôte sont publics et stables
  (`OnirtechTemplateContext`, actions) : le harness et l'hôte réel les implémentent
  à l'identique, de sorte que le template est **identique** en local et en prod.

---

## 11. Note d'extension additive — capacités cœur (ADR-0020)

Des **capacités cœur** additives sont exposées aux templates, de façon
**additive** (aucune rupture de `onirtech.template-host.v1`, aucun template
existant impacté) :

| Capacité | Donnée fournie | Portée | Activation |
| --- | --- | --- | --- |
| `userState` | `TemplateMessage.userState` = `{ label, confidence }` | message **utilisateur** | capacité déclarée **ET** flag lien `userStateEnabled` |
| `knowledge` | `TemplateMessage.knowledge` = `{ ref, titre }[]` | message **assistant** | capacité déclarée **ET** source `connaissances` du lien active |
| `fallback` | `state.fallback` = `{ intro, questions, showCollectionForm }` | état de secours | capacité déclarée |

### Double garde (invariant)
L'hôte ne fournit la donnée **que si** la capacité est déclarée au manifeste **ET**
que l'option du lien est active. Sinon les champs sont **absents** (dégradation
gracieuse : personnage neutre, tableau vide).

### Détection de l'état du visiteur
- L'état est produit par le **cœur** (route générique `POST /api/chat/state`,
  `{ conversationId?, content }` → `{ state, confidence }`).
- **L'hôte seul** appelle cette route : le template **n'appelle jamais l'API**
  (invariant §7). Le template lit simplement `message.userState`.
- États : `neutral` | `content` | `triste` ; **fail-open** → `neutral` (confiance 0)
  en cas d'échec IA ou de réponse non conforme. Jamais bloquant.

### Connaissances exposées
- Le cœur remonte **uniquement** la **référence** et le **titre** des connaissances
  réellement sélectionnées par le mini-RAG — **jamais** le contenu ni le prompt.
- Sans capacité ou sans source active, `message.knowledge` est absent.

### Compatibilité
- `link.userStateEnabled` (booléen, §4) reflète le flag du lien et reste `false`
  par défaut.
- Un template qui ne déclare pas ces capacités se comporte **exactement** comme
  avant (champs optionnels non fournis).

### Intervention humaine (ADR-0043)
Un message envoyé par un opérateur du backoffice est exposé avec
`role: "assistant"` et `authorName: "Conseiller"` (champ optionnel). Les templates
existants continuent de l'afficher comme un message assistant ; les templates
récents peuvent le distinguer et le signer (« Conseiller »). Ce champ est
**additif** et ne change pas la version du protocole.

## 12. Variables paramétrables (ADR-0023)

Un template peut déclarer des **variables** que l'exploitant d'un lien renseigne
dans le paramétrage du lien. Elles arrivent **résolues** dans `ctx.params` :

```js
const titre = ctx.params.titre_de_livre; // TemplateParamValue (gelé)
```

### Déclaration (`manifest.params`)
```json
{
  "key": "titre_de_livre",
  "label": "Titre du livre",
  "description": "Titre affiché sur la couverture de l'album",
  "type": "string",
  "default": "album",
  "maxLength": 60
}
```

| Champ | Règle |
| --- | --- |
| `key` | unique, `^[a-z][a-z0-9_]{1,40}$` |
| `label` | 1..80 caractères (libellé du champ opérateur) |
| `description` | 0..200 caractères (aide sous le champ) |
| `type` | `string` \| `text` \| `number` \| `boolean` \| `color` \| `url` \| `image` \| `select` \| `object` \| `array` |
| `default` | **obligatoire** ; pour `image` : `""` ou URL `http(s)` |
| `maxLength` | `string`/`text`, 1..2000 (défaut 200) |
| `min` / `max` | `number` |
| `options` | `select` : `{ value, label }[]`, `default` ∈ valeurs |

`object` et `array` (ADR-0095) servent à la configuration statique structurée :
un `object` a des clés fixes déclarées dans `properties` ; un `array` est une
liste répétable dont les éléments suivent `items`. Les champs `string`/`text`
restent du texte : ne jamais y sérialiser du JSON. Les données runtime passent
par les contrats de données (ADR-0026), pas par `params`.

La regex des `key` s'applique **récursivement** à `properties` et
`items.properties` : une clé `camelCase` ou `kebab-case` recopiée d'un JSON est
refusée. La convertir en `snake_case` (`startPage` → `start_page`) ; les
identifiants et URLs restent des valeurs.

```json
{
  "key": "apparence",
  "label": "Apparence",
  "description": "Couleurs et arrondis",
  "type": "object",
  "default": { "accent": "#023777", "rayon": 12 },
  "properties": [
    { "key": "accent", "label": "Accent", "description": "Couleur principale",
      "type": "color", "default": "#023777" },
    { "key": "rayon", "label": "Rayon", "description": "Arrondi des cartes",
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
  "items": { "type": "string", "default": "", "maxLength": 80 }
}
```

Pour un paramètre `image`, le `default` doit être une chaîne vide (`""`) ou une
URL `http(s)` absolue. Un `default` absent, `null` ou un chemin relatif est
refusé à l'import avec `défaut attendu : vide ou URL http(s)`.

```json
{
  "key": "logo",
  "label": "Logo",
  "type": "image",
  "default": ""
}
```

Limites : **64 paramètres**, bloc ≤ **64 Ko** ; pour les paramètres structurés :
profondeur `8`, `300` nœuds, `50` propriétés par objet, `100` éléments par tableau.

### Invariants
- **Aucun secret** : les valeurs sont **publiques** (vues par le visiteur).
- Le template **lit** `ctx.params` (objet gelé) et **n'écrit jamais** dedans.
- Valeur absente ou invalide ⇒ le **défaut** est appliqué (le public ne casse jamais).
- Un paramètre retiré/renommé par une nouvelle version : la valeur est conservée
  côté plateforme, ignorée au runtime, et signalée « n'est plus utilisée par cette
  version » dans l'écran d'édition.
- Le cœur ne connaît **aucune clé métier** : n'ajoutez pas de logique spécifique
  au template dans le dashboard.

### Performance
La résolution est faite **une fois** côté serveur au chargement du lien ; il n'y a
**aucune** requête supplémentaire côté navigateur. Lisez `ctx.params` comme des
constantes (mise en cache dans votre instance à la réception du contexte).

## 13. Ressources de données (ADR-0026)

Un template peut déclarer des **ressources structurées** (bibliothèque, galerie,
plan…) au moyen de la capacité `data`. Le template expose des **contrats** ;
l'exploitant lie chaque contrat à une **source** (SQL sur les vues org-scopées en
v1) ; le cœur exécute la source, valide le résultat contre le contrat, le met en
cache et le sert au template. Le cœur ne connaît aucun nom métier.

Guide d'exploitation et de mise en place : [`donnees-v1.md`](./donnees-v1.md).

### Déclaration (`manifest.data.contracts`)

```json
{
  "capabilities": ["messages", "data"],
  "data": {
    "contracts": [
      {
        "key": "library",
        "label": "Bibliothèque",
        "description": "Livres et pages affichés",
        "version": 1,
        "loading": "lazy",
        "inputs": [{ "key": "book_id", "type": "string", "required": false }],
        "schema": {
          "type": "object",
          "required": ["books"],
          "properties": {
            "books": {
              "type": "array",
              "maxItems": 50,
              "items": {
                "type": "object",
                "required": ["id", "title", "pages"],
                "properties": {
                  "id": { "type": "string", "maxLength": 64 },
                  "title": { "type": "string", "maxLength": 120 },
                  "pages": {
                    "type": "array",
                    "items": {
                      "type": "object",
                      "required": ["index", "text"],
                      "properties": {
                        "index": { "type": "integer", "minimum": 0 },
                        "text": { "type": "string", "maxLength": 2000 },
                        "image": { "type": "string", "format": "uri" }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    ]
  }
}
```

- La capacité `data` **exige** le bloc `data.contracts` (et réciproquement).
- Le schéma est un **sous-ensemble strict de JSON Schema 2020-12** : `type`
  (`object`/`array`/`string`/`number`/`integer`/`boolean`), `properties`,
  `required`, `items`, `enum`, `const`, `format` (`uri`, `date`, `date-time`,
  `email`), `minLength`/`maxLength`, `minimum`/`maximum`, `minItems`/`maxItems`,
  `additionalProperties`. **Tout autre mot-clé est refusé** (`$ref`, `pattern`,
  `oneOf`, `anyOf`, `not`, `if/then/else`, `patternProperties`…).
- Les objets sont **fermés** (`additionalProperties: false` par défaut).
- La capacité `data` exige le mode **web-component** (les templates `iframe`
  n'ont pas accès aux ressources de données).
- `loading` : `lazy` (défaut) ou `eager` (≤ 64 Ko, injecté dans
  `ctx.resources.data`).
- `inputs` : valeurs scalaires fournies par le template au chargement (≤ 10),
  jamais par le visiteur.
- Limites : **20 contrats**, bloc ≤ **64 Ko**, profondeur ≤ 12, ≤ 500 nœuds.

### Runtime (rappel)

```js
const res = await ctx.data.load("library", { inputs: { book_id: "b1" } });
if (res.status === "ok") render(res.data.books);
else fallback(res.code); // DATA_UNBOUND, DATA_TIMEOUT, DATA_CONTRACT_INVALID…
```

- `ctx.data` est injecté par l'hôte (pas dans le payload sérialisé).
- Une ressource non liée est une **erreur typée** (`DATA_UNBOUND`), jamais une
  requête implicite.
- Le template ne voit **jamais** SQL, base ou credentials, et ne peut pas écrire.

## 14. Zones d’inspection (ADR-0105)

Un template peut déclarer un bloc `editor` **optionnel** pour le mode
d’inspection du studio. La V1 est une inspection : elle filtre l’inspecteur,
elle ne modifie jamais le template.

### Déclaration

```json
{
  "editor": {
    "version": 1,
    "regions": [
      { "id": "header", "label": "En-tête" },
      { "id": "welcome", "label": "Bienvenue", "parent": "header" },
      { "id": "hero", "label": "Hero", "visibilityParam": "sections.show_hero" }
    ],
    "bindings": [
      { "param": "chat_title", "regions": ["header"], "category": "content" },
      { "param": "primary_color", "regions": ["header", "welcome"], "category": "appearance" }
    ]
  }
}
```

Règles :

| Champ | Règle |
| --- | --- |
| `version` | `1` |
| `regions[].id` | unique, `^[a-z][a-z0-9_-]{0,40}$` |
| `regions[].label` | libellé opérateur, 1..80 caractères |
| `regions[].parent` | doit référencer une région existante, sans cycle |
| `regions[].visibilityParam` | chemin d’un paramètre `boolean` existant |
| `bindings[].param` | chemin d’un paramètre existant dans `manifest.params` |
| `bindings[].regions` | 1..N régions existantes |
| `bindings[].category` | `content`, `appearance` ou `action` |

Un paramètre lié à une seule zone est **local** ; lié à plusieurs zones, il est
**partagé**. Le statut partagé est calculé, il n’existe pas de champ `scope`.

### Marqueurs DOM

```html
<header data-onir-region="header">
  <h1 data-onir-param="chat_title">Assistant</h1>
</header>
```

- `data-onir-region` : zone sélectionnable, obligatoire en V1.
- `data-onir-param` : chemin de paramètre, réservé à l’édition directe V2.
- Le host résout la région la plus proche dans `composedPath()`.
- Aucun sélecteur CSS arbitraire n’est accepté dans le manifeste.

### Transports et sécurité

- **Web Component** : shadow DOM `open` requis pour l’inspection. `closed`
  désactive le curseur.
- **iframe** : le pont d’inspection est exécuté dans la frame contrôlée par
  l’hôte ; `allow-same-origin` n’est pas nécessaire.
- Le host bloque les actions du template pendant l’inspection.
- Aucune modification du DOM du template n’est persistée : le studio filtre
  les paramètres et conserve les valeurs dans `visual_template_params`.

### Versionnement

Une modification de `editor` ou des marqueurs DOM impose une nouvelle version
du template. Les versions existantes sans `editor` restent valides.

---

## 15. Skills IA du template (ADR-0110)

Un template peut embarquer des **skills IA** qui apprennent à l’assistant comment
l’utiliser : compositions, vocabulaire métier, sémantique de style, contraintes.
Les skills ne sont pas un prompt global ONIR-CMS et ne peuvent pas être fournis
par une URL externe.

### 15.1 Déclaration

Les skills sont des fichiers `skills/*.json` de l’archive, déclarés dans le
manifeste :

```json
{
  "aiSkills": [
    {
      "id": "puzzle-style-button",
      "format": "onirtech.ai-skill.v1",
      "path": "skills/puzzle-style-button.skill.json",
      "integrity": "sha256-..."
    }
  ]
}
```

- `aiSkills` est optionnel.
- Une version de template porte son propre jeu de skills.
- Une version publiée est immuable : modifier un skill exige une nouvelle version.
- L’import échoue si un skill déclaré est absent, trop volumineux, invalide ou si
  son SRI ne correspond pas.

### 15.2 Format minimal

```json
{
  "schemaVersion": 1,
  "format": "onirtech.ai-skill.v1",
  "id": "puzzle-style-button",
  "title": "Style du bouton",
  "description": "Modifier le fond d’un bouton.",
  "version": "1.0.0",
  "priority": 10,
  "always": false,
  "intents": [
    {
      "id": "change-button-background",
      "description": "Changer le fond d’un bouton",
      "keywords": ["bouton", "fond", "couleur"],
      "examples": ["change le fond du bouton discuter"]
    }
  ],
  "instructions": [
    "Créer une copie locale du style si le style est partagé.",
    "Ne jamais inventer d’identifiant."
  ],
  "context": {
    "include": ["references", "structure"],
    "maxCandidates": 8
  },
  "operations": {
    "allowed": ["insert", "set", "insertChild"],
    "constraints": ["pas d’ID inventé", "pas de modification directe d’un style partagé"]
  },
  "examples": [
    {
      "request": "change le fond du bouton discuter",
      "notes": "Créer un style local puis le rattacher au bouton."
    }
  ]
}
```

### 15.3 Limites

- 16 skills maximum par version ;
- 64 Ko maximum par skill ;
- 256 Ko maximum pour l’ensemble ;
- 8 intentions et 8 exemples maximum par intention ;
- instructions textuelles uniquement ;
- aucun code exécutable, aucune URL externe, aucun accès fichier.

### 15.4 Frontière de responsabilité

Le **template** porte :

- intentions ;
- exemples ;
- instructions de composition ;
- vocabulaire métier ;
- sémantique de style ;
- contraintes.

**ONIR-CMS** conserve :

- validation du manifeste et des skills ;
- intégrité des références ;
- vocabulaire d’opérations ;
- validation et application atomique ;
- sélection des skills ;
- audit et permissions.

Un skill ne peut jamais fournir d’identifiant, contourner le schéma, appeler un
service externe ou exécuter du code.


## 16. Vues métier (`business_view`)

- Un contrat de données peut déclarer `provider: "business_view"` (défaut
  historique `fiche_model`). Déclarer `capabilities: ["data"]` et le contrat
  correspondant dans `data.contracts[]`.
- Le chargement utilise l’API officielle unique `ctx.data.load(key, options?)`
  (ou `ctx.resources.data?.[key]` pour `eager`). Les entrées acceptent
  `string | number | boolean | null` ; `null` explicite est distinct de
  l’absence, de `0`, `false` et `""`.
- Le résultat `TemplateBusinessViewData` expose `columns`, `rows`, `rowCount`,
  `truncated`, `emptyResult`, `resolvedParameters`, `executedAt`,
  `contractVersion` et éventuellement `visualizationHint`.
- Le template ne recalcule aucun filtre, agrégat ou règle métier ; il affiche
  les colonnes/lignes et gère chargement, vide, tronqué, erreur, accès refusé et
  contrat incompatible.
- Les sources `system` et `actor` (identité vérifiée, organisation, lien, dates)
  sont fournies exclusivement par le serveur ; le template ne peut ni les
  inventer ni les passer en entrée.
- Une vue individuelle exige une session `registered` vérifiée côté serveur. Les
  résultats conversationnels restent consommés via `message.sources`, séparément
  du contrat direct.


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
- Le runtime standalone vérifie une session réelle au reload. Un export
  précédemment produit doit être reconstruit, après autorisation, pour
  intégrer ce runtime ; les releases historiques restent immuables.

Recette locale : [ADR-0197 M05](../../README-ADR0197-M05-RECETTE.md) ;
aucune publication ni montée de version npm/Starter dans ce lot.


### `privacy` et `ctx.state.privacyAccepted` (ADR-0213)

Un template déclarant la capacité `privacy` rend son propre document de confidentialité
(`legal_pages`) et recueille le consentement via `ctx.actions.acceptPrivacy(boolean)`.
L’hôte ne montre pas l’écran générique `ContactGate` devant ce template et n’envoie
`consentement: true` à la session anonyme qu’après acceptation explicite. Sans
`privacy`, le portail générique reste le fallback.

### `ctx.aiEnabled` (ADR-0210)
