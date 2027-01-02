/** ADR-0197 M02 — transport minimal, sans identifiants de principal ni credentials. */
export type AccountProfileValue = string | number | boolean | null | string[];

export type AccountProfileField = {
  name: string;
  label: string;
  type: string;
  required: boolean;
  editable: boolean;
  options?: string[];
  requiredIf?: { field: string; equals: string };
  /** Absent != null != chaîne vide. Les ressources privées ne sont jamais retournées. */
  value?: AccountProfileValue;
  present: boolean;
};

export type AccountProfile = {
  nom: string;
  prenom: string;
  email: string;
  revision: string;
  modelVersion: number | null;
  fields: AccountProfileField[];
};

export type AccountProfilePatch = {
  revision: string;
  nom?: string;
  prenom?: string;
  profileData?: Record<string, AccountProfileValue>;
};

export type AccountProfileResult =
  | { status: "ok"; profile: AccountProfile }
  | { status: "error"; code: string; message: string };

/**
 * Types du contrat hôte des templates visuels (miroir distribué).
 *
 * Source de vérité côté hôte :
 * - `src/domain/template-contract.ts` (contexte, messages, actions) ;
 * - `src/domain/entities/visual-template.ts` (capacités, modes, niveaux de confiance) ;
 * - `src/domain/template-params.ts` (variables paramétrables, ADR-0023) ;
 * - `src/components/templates/TemplateHost.tsx` (actions et `on`).
 *
 * Le SDK étant publié indépendamment, la compatibilité structurelle est vérifiée
 * par un test d'assignabilité mutuelle côté dashboard (ADR-0024 §12).
 */

/** Capacités déclarables par un manifeste (ADR-0019, ADR-0020, ADR-0026). */
export type TemplateCapability =
  | "messages"
  | "media"
  | "modelForm"
  | "theme"
  | "userState"
  | "knowledge"
  | "attachments"
  | "privacy"
  | "fallback"
  | "data"
  | "history"
  | "account"
  | "accountProfile"
  | "accountSecurity";

/** Mode du Shadow DOM (option de `defineTemplate`). */
export type ShadowDomMode = "open" | "closed" | "none";

export type TemplateEditorCategory = "content" | "appearance" | "action";

export type TemplateEditorRegion = {
  id: string;
  label: string;
  parent?: string;
  visibilityParam?: string;
};

export type TemplateEditorBinding = {
  param: string;
  regions: string[];
  category: TemplateEditorCategory;
};

export type TemplateEditorManifest = {
  version: 1;
  regions: TemplateEditorRegion[];
  bindings: TemplateEditorBinding[];
};

/** Niveau de confiance d'un éditeur de template. */
export type TemplateTrustLevel = "official" | "verified" | "community";

/** Position d'un widget flottant (ADR-0040). */
export type WidgetPosition = "bottom-right" | "bottom-left" | "top-right" | "top-left";

export type WidgetSize = { width: number; height: number };

/** Affichage déclaré par le template pour la surface widget. */
export type WidgetDisplay = {
  defaultPosition: WidgetPosition;
  allowedPositions: WidgetPosition[];
  closedSize: WidgetSize;
  openSize: WidgetSize;
  maxSize: WidgetSize;
};

/** Surface widget optionnelle déclarée dans `ui.widget`. */
export type TemplateWidgetSurface = {
  entry: string;
  element: string;
  integrity: string;
  display: WidgetDisplay;
};

/** Type d'un paramètre déclaré (ADR-0023). */
export type TemplateParamType =
  | "string"
  | "text"
  | "number"
  | "boolean"
  | "color"
  | "url"
  | "image"
  | "select"
  | "object"
  | "array";

/** Valeur d'un paramètre : scalaire, objet ou tableau récursif (ADR-0095). */
export type TemplateParamValue =
  | string
  | number
  | boolean
  | TemplateParamValue[]
  | { [key: string]: TemplateParamValue };

/** Sac de valeurs résolues (défauts ⊕ lien). */
export type TemplateParamValues = Record<string, TemplateParamValue>;

/** Option d'un paramètre `select`. */
export type TemplateParamOption = { value: string; label: string };

/** Nœud d'un paramètre structuré (objet ou élément de tableau). */
export type TemplateParamNode = {
  type: TemplateParamType;
  /** Toujours présent : aucun paramètre sans défaut. */
  default: TemplateParamValue;
  /** `string` / `text` uniquement. */
  maxLength?: number;
  /** `number` uniquement. */
  min?: number;
  max?: number;
  /** `select` uniquement. */
  options?: TemplateParamOption[];
  /** `object` uniquement. */
  properties?: TemplateParamSchema[];
  /** `array` uniquement. */
  items?: TemplateParamNode;
  minItems?: number;
  maxItems?: number;
};

/** Schéma d'un paramètre déclaré par un manifeste (ADR-0023 / ADR-0095). */
export type TemplateParamSchema = TemplateParamNode & {
  key: string;
  label: string;
  description: string;
};

/** Types du sous-ensemble JSON Schema accepté par les contrats (ADR-0026). */
export type JsonSchemaType = "object" | "array" | "string" | "number" | "integer" | "boolean";
export type JsonSchemaFormat = "uri" | "date" | "date-time" | "email";
export type JsonSchemaValue = string | number | boolean;

/** Nœud de schéma déclaré par un contrat de données. */
export type JsonSchemaNode = {
  type: JsonSchemaType;
  properties?: Record<string, JsonSchemaNode>;
  required?: string[];
  items?: JsonSchemaNode;
  enum?: JsonSchemaValue[];
  const?: JsonSchemaValue;
  format?: JsonSchemaFormat;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
  additionalProperties?: boolean;
};

/** Type scalaire d'une entrée de contrat. */
export type DataInputType = "string" | "number" | "integer" | "boolean";

export type TemplateDataInputValue = string | number | boolean | null;

export type DataInputDeclaration = {
  key: string;
  type: DataInputType;
  required: boolean;
};

/** Contrat de données exposé par un template (bloc `data.contracts[]`). */
export type TemplateBusinessViewBinding = Readonly<{
  provider: "business_view";
  contractKey: string;
  surface: "page" | "widget";
  attachmentId: string;
  linkId: string;
  version: string;
}>;

/** Contrat de données public d'une vue métier exposée à un template.
 * Le cœur fournit uniquement les données ; le rendu UI reste au template. */
export type TemplateBusinessViewColumn = Readonly<{
  key: string;
  label?: string;
  type: "string" | "number" | "boolean" | "date" | "datetime" | "multi" | "select";
}>;

export type TemplateBusinessViewData = Readonly<{
  columns: readonly TemplateBusinessViewColumn[];
  rows: readonly (readonly unknown[])[];
  rowCount: number;
  truncated: boolean;
  emptyResult: boolean;
  resolvedParameters: Readonly<Record<string, unknown>>;
  executedAt: string;
  contractVersion: number;
  visualizationHint?: Readonly<Record<string, unknown>>;
}>;

export type TemplateDataContract = {
  provider?: "fiche_model" | "business_view";
  key: string;
  label: string;
  description: string;
  version: number;
  loading: "lazy" | "eager";
  inputs: DataInputDeclaration[];
  schema: JsonSchemaNode;
};

/** Codes d'erreur du chargement d'une ressource (ADR-0026 §6). */
export type DataErrorCode =
  | "DATA_UNBOUND"
  | "DATA_DISABLED"
  | "DATA_INPUT_INVALID"
  | "DATA_TIMEOUT"
  | "DATA_LIMIT"
  | "DATA_PROVIDER_ERROR"
  | "DATA_CONTRACT_INVALID"
  | "DATA_UNAUTHORIZED";

export type DataResult<T = unknown> =
  | {
      status: "ok";
      data: T;
      meta: { cached: boolean; generatedAt: string; revision: number; truncated: boolean };
    }
  | {
      status: "error";
      code: DataErrorCode;
      message: string;
      fieldErrors?: { path: string; message: string }[];
    };

/** Union fermée des états du visiteur (capacité `userState`, ADR-0020). */
export type TemplateUserState = "neutral" | "content" | "triste";

/** État du visiteur porté par un message utilisateur. */
export type TemplateMessageUserState = {
  label: TemplateUserState;
  confidence: number;
};

/** Média rattaché à un message. */
export type TemplateMessageMedia = {
  type: "photo" | "lien";
  libelle: string;
  url: string;
};

/** Pièce jointe de prospection (capacité `attachments`, ADR-0034). */
export type TemplateAttachment = {
  id: string;
  fieldName: string;
  fieldLabel: string;
  originalName: string;
  mime: string;
  sizeBytes: number;
  url: string;
  createdAt: string;
};

/** Référence légère d'une connaissance (capacité `knowledge`, ADR-0020). */
export type TemplateKnowledgeRef = {
  ref: string;
  titre: string;
};

/** Menu de secours heuristique (capacité `fallback`, ADR-0059). */
export type TemplateFallbackState = {
  intro: string;
  questions: { id: string; label: string }[];
  showCollectionForm: boolean;
};

/** Type d'un champ de résultat d'outil (ADR-0067 §5). */
export type ToolFieldType =
  | "text"
  | "textarea"
  | "number"
  | "integer"
  | "date"
  | "datetime"
  | "url"
  | "email"
  | "image"
  | "select"
  | "multi";

/** Valeur typée d'un champ de résultat d'outil. */
export type ToolFieldValue = string | number | string[] | null;

/** Champ typé transmis au template (jamais de métadonnée ni de fichier). */
export type ToolField = {
  key: string;
  label: string;
  type: ToolFieldType;
  value: ToolFieldValue;
  /** Unité d'affichage d'un nombre (ex. "€", "Ar"). */
  unit?: string;
};

export type ToolSearchResultItem = {
  fields: ToolField[];
};

export type TextMessageBlock = {
  type: "text";
  text: string;
};

export type ImageMessageBlock = {
  type: "image";
  url: string;
  alt?: string;
};

export type ToolSearchResultBlock = {
  type: "tool_search_result";
  contractVersion: 1;
  tool: string;
  layout?: "card" | "list";
  items: ToolSearchResultItem[];
  meta?: {
    total?: number;
    hasMore?: boolean;
  };
};

/** Bloc riche ordonné d'un message (ADR-0067 §5). */
export type MessageBlock = TextMessageBlock | ImageMessageBlock | ToolSearchResultBlock;

/** Sous-fiche composée, sans identité d'instance indépendante. */
export type SourceObject = { modelKey: string; label: string; fields: SourceField[] };
export type SourceFieldValue =
  | string
  | number
  | boolean
  | string[]
  | SourceObject
  | SourceObject[]
  | null;
export type SourceField = {
  key: string;
  label: string;
  type: string;
  value: SourceFieldValue;
  unit?: string;
  /** MIME indicatif fourni par le backend lorsqu'il est connu. */
  // Une URL opaque signée porte son extension déclarée (paramètre `extension`).
  mime?: string;
};
export type ConversationSource = {
  id: string;
  modelKey: string;
  label: string;
  fields: SourceField[];
};

/** Message de la discussion. */
export type TemplateMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  /** Représentation riche ordonnée (ADR-0067 §5) ; `content` reste le secours. */
  blocks?: MessageBlock[];
  /** Sources conversationnelles v1/v2, indépendantes du rendu. */
  sources?: ConversationSource[];
  /** @deprecated Compatibilité de lecture des anciens messages ; absent pour les nouveaux envois. */
  sourceEnrichment?: "pending" | "completed" | "empty";
  medias: TemplateMessageMedia[];
  /** Présent si la capacité `attachments` (ADR-0034). */
  attachments?: TemplateAttachment[];
  at: string;
  /** Auteur humain d'un message opérateur (ADR-0043, additif). */
  authorName?: string;
  /** Présent si la capacité `userState` ET le flag du lien sont actifs. */
  userState?: TemplateMessageUserState;
  /** Présent si la capacité `knowledge` ET la source sont actives. */
  knowledge?: TemplateKnowledgeRef[];
};

/** Résumé d'une conversation pour la capacité `history` (ADR-0139). */
export type TemplateConversationSummary = {
  id: string;
  title: string;
  assistantName: string;
  lastMessageAt: string | null;
  status: "en_cours" | "finalisee";
  unreadCount?: number;
};

export type TemplateConversationPage = {
  conversations: TemplateConversationSummary[];
  nextCursor: string | null;
};

export type TemplateConversationQuery = {
  cursor?: string;
  limit?: number;
  assistantId?: string;
  status?: "en_cours" | "finalisee";
};

/** Média d'une galerie (ressource `media`). */
export type TemplateMediaItem = { id: string; libelle: string; url: string };

/** Champ du formulaire d'identité (ressource `modelForm`). */
export type TemplateFormField = {
  name: string;
  label: string;
  type:
    | "text"
    | "textarea"
    | "select"
    | "multi"
    | "url"
    | "email"
    | "number"
    | "integer"
    | "date"
    | "datetime"
    | "image"
    | "file"
    | "fiche"
    | "tableau_de_fiches";
  required: boolean;
  options?: string[];
  /** Unité d'affichage d'un champ `number`. */
  unit?: string;
  /** Fiche modèle d'un champ `fiche` ou `tableau_de_fiches` (ADR-0083). */
  ficheKey?: string;
  /** Schéma enfant d'un champ `fiche` ou `tableau_de_fiches`. */
  fields?: TemplateFormField[];
  /** Champ `file` uniquement (ADR-0034). */
  accept?: string[];
  maxFiles?: number;
  maxBytes?: number;
};

/** État de la discussion. */
export type TemplateGeneratedFiche = {
  ficheKey: string;
  label: string;
  markdown: string;
  pdfBase64: string;
};

export type TemplateProfileField = {
  name: string;
  label: string;
  type: string;
  required: boolean;
  options?: string[];
  example?: string;
};

export type TemplateAuthState = {
  step: "login" | "register" | "verify_email" | "two_factor" | "pending_approval" | "suspended";
  email?: string | null;
  message?: string | null;
  error?: string | null;
  twoFactorRequired?: boolean;
  registrationRequiresApproval?: boolean;
  challengeId?: string | null;
  profileFields?: TemplateProfileField[];
};

export type TemplateState = {
  phase: "identity" | "otp" | "auth" | "chat";
  status: "en_cours" | "finalisee";
  /** Conversation active connue de l'hôte (additif, ADR-0139). */
  activeConversationId?: string | null;
  messages: TemplateMessage[];
  typing: boolean;
  /** Pièces téléversées mais pas encore envoyées (capacité `attachments`). */
  pendingAttachments?: TemplateAttachment[];
  /** Consentement explicite recueilli par un template `privacy` (ADR-0213). */
  privacyAccepted?: boolean;
  /** Menu de secours actif (capacité `fallback`, ADR-0059). */
  fallback?: TemplateFallbackState;
  /** Fiches téléchargeables après « Terminer ». */
  generatedFiches?: TemplateGeneratedFiche[];
  /** État public du mode `registered` (ADR-0177). */
  auth?: TemplateAuthState;
  /** État de présentation du compte enregistré, absent hors mode registered. */
  account?: {
    mode: "registered";
    authenticated: boolean;
    profileAvailable?: boolean;
    securityAvailable?: boolean;
  };
};

/** Identité soumise par le visiteur. */
export type TemplateIdentity = {
  nom: string;
  email: string;
  contacts?: { type: string; valeur: string }[];
  consentement?: boolean;
};

/** Action émise par le template vers l'hôte. */
export type TemplateAction =
  | { action: "ready" }
  | { action: "sendMessage"; payload: { content: string; attachmentIds?: string[] } }
  | {
      action: "attachFile";
      payload: { fieldName: string; name: string; mime: string; data: ArrayBuffer };
    }
  | { action: "removeAttachment"; payload: { attachmentId: string } }
  | { action: "acceptPrivacy"; payload: { accepted: boolean } }
  | { action: "submitIdentity"; payload: TemplateIdentity }
  | { action: "requestOtp"; payload: { email: string; consentement?: boolean } }
  | { action: "verifyOtp"; payload: { challengeId: string; code: string } }
  | {
      action: "registerAppUser";
      payload: {
        email: string;
        password: string;
        consentement?: boolean;
        nom?: string;
        prenom?: string;
        profileData?: Record<string, unknown>;
      };
    }
  | { action: "loginAppUser"; payload: { email: string; password: string } }
  | { action: "verifyAuthOtp"; payload: { challengeId: string; code: string } }
  | { action: "resendAuthOtp"; payload: { challengeId: string } }
  | { action: "logoutAppUser" }
  | { action: "openAccountProfile" }
  | { action: "openAccountSecurity" }
  | { action: "loadAccountProfile"; payload: { requestId: string } }
  | { action: "updateAccountProfile"; payload: { requestId: string; patch: AccountProfilePatch } }
  | { action: "finish" }
  | { action: "selectFallback"; payload: { questionId: string } }
  | { action: "openCollectionForm"; payload?: { ficheKey?: string } }
  | {
      action: "submitCollection";
      payload: { ficheKey?: string; ficheInstanceId?: string; values: Record<string, unknown> };
    }
  | {
      action: "submitFiche";
      payload: {
        ficheKey?: string;
        ficheInstanceId?: string;
        values: Record<string, unknown>;
        requestId?: string;
      };
    }
  | { action: "request"; payload: { capability: TemplateCapability } }
  | {
      action: "loadData";
      payload: {
        requestId: string;
        contract: string;
        inputs?: Record<string, TemplateDataInputValue>;
      };
    }
  | { action: "openMedia"; payload: { url: string } }
  | { action: "resize"; payload: { height: number } }
  | { action: "openWidget"; payload: { width?: number; height?: number } }
  | { action: "closeWidget" };

/**
 * Partie sérialisable du contexte remise au template (sans actions).
 * Miroir de `TemplateContextPayload` côté hôte.
 */
export type TemplateContext = {
  host: { protocol: string; version: number };
  /** Surface de diffusion du lien (ADR-0040). */
  surface: "page" | "widget";
  /** Activation IA du projet/lien (ADR-0210), réglage hôte en lecture seule. */
  aiEnabled: boolean;
  link: { type: "standard" | "specifique"; label: string; userStateEnabled: boolean };
  locale: string;
  brand: { name: string; logoUrl: string | null };
  theme: Record<string, string>;
  capabilities: TemplateCapability[];
  /** Valeurs résolues (défauts ⊕ lien), objet gelé (ADR-0023). */
  params: TemplateParamValues;
  /** Politique de confidentialité rattachée au lien (null si aucune). */
  consent: { texte: string; lien: string } | null;
  state: TemplateState;
  resources: {
    /** @deprecated Galerie historique non alimentée par l’hôte. Utiliser les contrats de données. */
    media: { photos: TemplateMediaItem[]; liens: TemplateMediaItem[] };
    modelForm: TemplateFormField[] | null;
    /** Instantanés des contrats `eager` (ADR-0026). */
    data?: Record<string, unknown>;
  };
};

/** Alias explicite côté hôte (`TemplateContextPayload`). */
export type TemplateContextPayload = TemplateContext;

/** Chargement des ressources de données déclarées (ADR-0026). */
export type TemplateDataApi = {
  load<T = unknown>(
    key: string,
    options?: { inputs?: Record<string, TemplateDataInputValue> },
  ): Promise<DataResult<T>>;
};

/** Actions exécutées par l'hôte pour le compte du template. */
export type TemplateOtpChallenge = {
  challengeId: string;
  expiresAt: string;
  transport: "organization" | "platform";
};

export type FicheSubmitResult = {
  ok: boolean;
  ficheId?: string;
  ficheKey?: string;
  status?: string;
  errors?: Record<string, string> | string[];
};

export type TemplateActions = {
  submitIdentity(data: TemplateIdentity): void;
  registerAppUser(data: {
    email: string;
    password: string;
    consentement?: boolean;
    nom?: string;
    prenom?: string;
    profileData?: Record<string, unknown>;
  }): Promise<{ step: string; challengeId?: string; expiresAt?: string; message?: string }>;
  loginAppUser(data: {
    email: string;
    password: string;
  }): Promise<{ step: string; challengeId?: string; expiresAt?: string }>;
  verifyAuthOtp(data: { challengeId: string; code: string }): Promise<void>;
  /** Optional on older hosts; replacement challenge is delivered via state.auth. */
  resendAuthOtp?(data: { challengeId: string }): Promise<void>;
  /** Real logout is confirmed by the host; private runtime is removed immediately.
   * An iframe is destroyed by the host, so do not depend on promise resolution there. */
  logoutAppUser(): Promise<void>;
  /** Présents sur un hôte ADR-0197 M02. Vérifier state.account.profileAvailable. */
  openAccountProfile?(): void;
  /** Ouverture de la sécurité dans l’hôte ; aucun secret dans le contrat. Vérifier state.account.securityAvailable. */
  openAccountSecurity?(): void;
  loadAccountProfile?(): Promise<AccountProfileResult>;
  updateAccountProfile?(patch: AccountProfilePatch): Promise<AccountProfileResult>;
  requestOtp(data: { email: string; consentement?: boolean }): Promise<TemplateOtpChallenge>;
  verifyOtp(data: { challengeId: string; code: string }): Promise<void>;
  sendMessage(content: string, attachmentIds?: string[]): void;
  attachFile(fieldName: string, file: File): Promise<void>;
  removeAttachment(attachmentId: string): Promise<void>;
  /** Acceptation explicite de la politique par un template `privacy` (ADR-0213). */
  acceptPrivacy(accepted: boolean): Promise<void>;
  finish(): void;
  selectFallback(questionId: string): void;
  openCollectionForm(payload?: { ficheKey?: string }): void;
  submitCollection(payload: {
    values: Record<string, unknown>;
    ficheKey?: string;
    ficheInstanceId?: string;
  }): Promise<void>;
  /** Collecte directe d'une fiche sans conversation (ADR-0212). */
  submitFiche(payload: {
    values: Record<string, unknown>;
    ficheKey?: string;
    ficheInstanceId?: string;
  }): Promise<FicheSubmitResult>;
  request(capability: TemplateCapability): Promise<unknown>;
  loadConversations(options?: TemplateConversationQuery): Promise<TemplateConversationPage>;
  openConversation(conversationId: string): Promise<void>;
  startConversation(): Promise<void>;
  openMedia(url: string): void;
  resize(height: number): void;
  openWidget(options?: { width?: number; height?: number }): void;
  closeWidget(): void;
};

/**
 * Contexte **live** remis à la fonction de rendu : payload + actions + abonnement.
 * Miroir de `LiveContext` côté `TemplateHost`.
 */
export type OnirtechContext = TemplateContext & {
  actions: TemplateActions;
  /** Requis pour les templates déclarant la capacité `data` (web-component). */
  data: TemplateDataApi;
  on(event: "state" | "resources" | "error", cb: (payload: unknown) => void): () => void;
};
