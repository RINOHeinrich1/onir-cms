import { type AccountProfilePatch, parseAccountProfilePatch } from "@/domain/account-profile";
import type { ConversationSource } from "@/domain/conversation-sources";
import type { DataInputValue, TemplateDataContract } from "@/domain/data-contracts";
import type { ConnaissanceRef } from "@/domain/entities/connaissance";
import type { UserState } from "@/domain/entities/user-state";
import {
  TEMPLATE_HOST_PROTOCOL,
  type TemplateCapability,
  type TemplateIdentificationMode,
} from "@/domain/entities/visual-template";
import type { TemplateEditorManifest } from "@/domain/template-editor";
import type { TemplateParamSchema, TemplateParamValues } from "@/domain/template-params";
import type { TemplateMessageBlock } from "@/domain/tool-blocks";

/**
 * Contrat hôte des templates visuels (version logique, transport-agnostique).
 * Ces types sont NORMATIFS : identiques pour le transport Web Component (contexte
 * injecté) et le transport iframe (`postMessage`). Les templates développés par
 * des tiers s'appuient dessus.
 */

export const TEMPLATE_CONTRACT_VERSION = 1;

/** Spécification runtime d'un template chargé par l'hôte. */
export type TemplateSpec = {
  id: string;
  versionId: string;
  version: string;
  mode: "web-component" | "iframe";
  entryUrl: string;
  /** URL du document iframe contrôlé par l'hôte (mode iframe). */
  frameUrl?: string;
  element: string | null;
  capabilities: TemplateCapability[];
  /** Interfaces d'identification supportées par le template (ADR-0099). */
  identificationModes?: TemplateIdentificationMode[];
  /** Schéma des variables déclarées par la version (ADR-0023). */
  params: TemplateParamSchema[];
  /** Zones et bindings du mode d’inspection (ADR-0105). */
  editor?: TemplateEditorManifest;
  /** Contrats de données déclarés par la version (ADR-0026). */
  dataContracts: TemplateDataContract[];
};

export type TemplateMessageMedia = {
  type: "photo" | "lien";
  libelle: string;
  url: string;
};

/** Pièce jointe exposée au template (ADR-0034). */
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

/** État du visiteur porté par un message utilisateur (capacité `userState`). */
export type TemplateMessageUserState = {
  label: UserState;
  confidence: number;
};

/** Menu de secours heuristique (capacité `fallback`, ADR-0059). */
export type TemplateFallbackState = {
  intro: string;
  questions: { id: string; label: string }[];
  showCollectionForm: boolean;
};

/** Formulaire de collecte disponible dans le chat (ADR-0082). */
export type TemplateCollectionForm = {
  ficheKey: string;
  label: string;
  fields: TemplateFormField[];
};

export type TemplateGeneratedFiche = {
  ficheKey: string;
  label: string;
  markdown: string;
  pdfBase64: string;
};

export type TemplateCollectionFormState = {
  available: boolean;
  forms: TemplateCollectionForm[];
  /** Fiche active connue de l'hôte, pour présélectionner le formulaire. */
  activeFicheKey?: string | null;
};

export type TemplateMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  /** Représentation riche ordonnée (ADR-0067 §5) ; `content` reste le secours. */
  blocks?: TemplateMessageBlock[];
  /** Sources typées restituables (v1/v2, capacité messages). */
  sources?: ConversationSource[];
  /** @deprecated Compatibilité de lecture des anciens messages ; absent pour les nouveaux envois. */
  sourceEnrichment?: "pending" | "completed" | "empty";
  medias: TemplateMessageMedia[];
  /** Pièces jointes du message (capacité `attachments`, ADR-0034). */
  attachments?: TemplateAttachment[];
  at: string;
  /**
   * Auteur humain d'un message opérateur (ADR-0043). Les messages opérateur
   * sont exposés avec `role: "assistant"` pour rester compatibles avec les
   * templates existants ; `authorName` permet aux templates récents de les
   * distinguer et de les signer.
   */
  authorName?: string;
  /**
   * État du visiteur déduit de ce message (ADR-0020, capacité `userState`,
   * message **utilisateur**). Absent si la capacité n'est pas déclarée OU si
   * le flag du lien est inactif.
   */
  userState?: TemplateMessageUserState;
  /**
   * Métadonnées (référence + titre) des connaissances réellement utilisées
   * (ADR-0020, capacité `knowledge`, message **assistant**). Absent si la
   * capacité n'est pas déclarée OU si la source connaissances est décochée.
   */
  knowledge?: ConnaissanceRef[];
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

export type TemplateMediaItem = { id: string; libelle: string; url: string };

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

/** Contexte envoyé au template (SANS les actions, qui sont injectées côté client). */
export type TemplateContextPayload = {
  host: { protocol: string; version: number };
  /** Surface de diffusion demandée par le lien (ADR-0040). */
  surface: "page" | "widget";
  /** Activation IA du projet/lien (ADR-0210) : booléen hôte en lecture seule. */
  aiEnabled: boolean;
  link: { type: "standard" | "specifique"; label: string; userStateEnabled: boolean };
  locale: string;
  brand: { name: string; logoUrl: string | null };
  theme: Record<string, string>;
  /** Mode d’inspection actif (ADR-0105), additif et optionnel. */
  editor?: { active: boolean };
  capabilities: TemplateCapability[];
  /** Valeurs résolues (défauts ⊕ lien), objet gelé (ADR-0023). */
  params: TemplateParamValues;
  /** Politique de confidentialité rattachée au lien (null si aucune). */
  consent: { texte: string; lien: string } | null;
  state: {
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
    /** Formulaire permanent du mode semi-heuristique (ADR-0082). */
    collectionForm?: TemplateCollectionFormState;
    /** Fiches générées après « Terminer » (0..N). */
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
  resources: {
    /** @deprecated Galerie historique non alimentée par l’hôte. Utiliser les contrats de données. */
    media: { photos: TemplateMediaItem[]; liens: TemplateMediaItem[] };
    modelForm: TemplateFormField[] | null;
    /** Instantanés des contrats `eager` (ADR-0026) ; absent si aucun. */
    data?: Record<string, unknown>;
  };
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
        inputs?: Record<string, DataInputValue>;
      };
    }
  | { action: "openMedia"; payload: { url: string } }
  | { action: "resize"; payload: { height: number } }
  | { action: "openWidget"; payload: { width?: number; height?: number } }
  | { action: "closeWidget" };

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_CONTENT = 4000;

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze((value as Record<string, unknown>)[key]);
  }
  return value;
}

function cloneParams(params: TemplateParamValues): TemplateParamValues {
  return JSON.parse(JSON.stringify(params)) as TemplateParamValues;
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * Valide une action entrante d'un template (défense en profondeur : l'hôte ne
 * fait JAMAIS confiance au message reçu). Rejette toute action non conforme.
 */
export function parseTemplateAction(
  input: unknown,
): { ok: true; value: TemplateAction } | { ok: false; error: string } {
  const src = record(input);
  const action = typeof src.action === "string" ? src.action : "";
  const payload = record(src.payload);

  switch (action) {
    case "ready":
    case "finish":
      return { ok: true, value: { action } };
    case "openCollectionForm": {
      const ficheKey = typeof payload.ficheKey === "string" ? payload.ficheKey.trim() : "";
      return {
        ok: true,
        value: { action, ...(ficheKey === "" ? {} : { payload: { ficheKey } }) },
      };
    }
    case "submitCollection":
    case "submitFiche": {
      const values = payload.values;
      if (values === null || typeof values !== "object" || Array.isArray(values)) {
        return { ok: false, error: "values requis" };
      }
      const cleaned: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(values)) {
        if (typeof key !== "string" || key.trim() === "") continue;
        if (typeof value !== "string") continue;
        if (value.length > 4000) return { ok: false, error: "valeur trop longue" };
        cleaned[key] = value;
      }
      if (Object.keys(cleaned).length === 0) return { ok: false, error: "values vide" };
      const ficheKey = typeof payload.ficheKey === "string" ? payload.ficheKey.trim() : "";
      const ficheInstanceId =
        typeof payload.ficheInstanceId === "string" ? payload.ficheInstanceId.trim() : "";
      const requestId =
        action === "submitFiche" && typeof payload.requestId === "string"
          ? payload.requestId.trim()
          : "";
      return {
        ok: true,
        value: {
          action,
          payload: {
            values: cleaned,
            ...(ficheKey === "" ? {} : { ficheKey }),
            ...(ficheInstanceId === "" ? {} : { ficheInstanceId }),
            ...(requestId === "" ? {} : { requestId }),
          },
        } as TemplateAction,
      };
    }
    case "selectFallback": {
      const questionId = typeof payload.questionId === "string" ? payload.questionId.trim() : "";
      if (questionId === "") return { ok: false, error: "questionId requis" };
      return { ok: true, value: { action, payload: { questionId } } };
    }
    case "sendMessage": {
      const content = typeof payload.content === "string" ? payload.content.trim() : "";
      const attachmentIds = Array.isArray(payload.attachmentIds)
        ? payload.attachmentIds.filter(
            (entry): entry is string => typeof entry === "string" && entry.trim() !== "",
          )
        : undefined;
      if (content === "" && (attachmentIds === undefined || attachmentIds.length === 0)) {
        return { ok: false, error: "content vide" };
      }
      if (content.length > MAX_CONTENT) return { ok: false, error: "content trop long" };
      return {
        ok: true,
        value: {
          action,
          payload: {
            content,
            ...(attachmentIds === undefined ? {} : { attachmentIds }),
          },
        },
      };
    }
    case "attachFile": {
      const fieldName = typeof payload.fieldName === "string" ? payload.fieldName.trim() : "";
      const name = typeof payload.name === "string" ? payload.name.trim() : "";
      const mime = typeof payload.mime === "string" ? payload.mime.trim() : "";
      const data = payload.data;
      if (fieldName === "") return { ok: false, error: "fieldName requis" };
      if (name === "") return { ok: false, error: "nom de fichier requis" };
      if (mime === "") return { ok: false, error: "type MIME requis" };
      if (!(data instanceof ArrayBuffer) || data.byteLength === 0) {
        return { ok: false, error: "fichier invalide" };
      }
      if (data.byteLength > 10 * 1024 * 1024) {
        return { ok: false, error: "fichier trop volumineux" };
      }
      return { ok: true, value: { action, payload: { fieldName, name, mime, data } } };
    }
    case "removeAttachment": {
      const attachmentId =
        typeof payload.attachmentId === "string" ? payload.attachmentId.trim() : "";
      if (attachmentId === "") return { ok: false, error: "attachmentId requis" };
      return { ok: true, value: { action, payload: { attachmentId } } };
    }
    case "requestOtp": {
      const email = typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
      if (!EMAIL_PATTERN.test(email)) return { ok: false, error: "email invalide" };
      return {
        ok: true,
        value: { action, payload: { email, consentement: payload.consentement === true } },
      };
    }
    case "verifyOtp": {
      const challengeId = typeof payload.challengeId === "string" ? payload.challengeId.trim() : "";
      const code = typeof payload.code === "string" ? payload.code.trim() : "";
      if (challengeId === "") return { ok: false, error: "challengeId requis" };
      if (!/^\d{6}$/.test(code)) return { ok: false, error: "code invalide" };
      return { ok: true, value: { action, payload: { challengeId, code } } };
    }
    case "registerAppUser":
    case "loginAppUser": {
      const email = typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
      const password = typeof payload.password === "string" ? payload.password : "";
      if (!EMAIL_PATTERN.test(email)) return { ok: false, error: "email invalide" };
      if (password.length < 8) return { ok: false, error: "mot de passe trop court" };
      if (action === "loginAppUser") {
        return { ok: true, value: { action, payload: { email, password } } };
      }
      const nom = typeof payload.nom === "string" ? payload.nom.trim() : undefined;
      const prenom = typeof payload.prenom === "string" ? payload.prenom.trim() : undefined;
      return {
        ok: true,
        value: {
          action,
          payload: {
            email,
            password,
            consentement: payload.consentement === true,
            ...(nom === undefined || nom === "" ? {} : { nom }),
            ...(prenom === undefined || prenom === "" ? {} : { prenom }),
          },
        },
      };
    }
    case "resendAuthOtp": {
      const challengeId = typeof payload.challengeId === "string" ? payload.challengeId.trim() : "";
      if (!challengeId || challengeId.length > 128 || Object.keys(payload).length !== 1)
        return { ok: false, error: "challengeId invalide" };
      return { ok: true, value: { action, payload: { challengeId } } };
    }
    case "verifyAuthOtp": {
      const challengeId = typeof payload.challengeId === "string" ? payload.challengeId.trim() : "";
      const code = typeof payload.code === "string" ? payload.code.trim() : "";
      if (challengeId === "") return { ok: false, error: "challengeId requis" };
      if (!/^\d{6}$/.test(code)) return { ok: false, error: "code invalide" };
      return { ok: true, value: { action, payload: { challengeId, code } } };
    }
    case "logoutAppUser":
    case "openAccountProfile":
      return { ok: true, value: { action } };
    case "openAccountSecurity":
      if (Object.keys(payload).length > 0) return { ok: false, error: "Action sans paramètres" };
      return { ok: true, value: { action } };
    case "loadAccountProfile":
    case "updateAccountProfile": {
      const requestId = typeof payload.requestId === "string" ? payload.requestId.trim() : "";
      if (!requestId || requestId.length > 120) return { ok: false, error: "requestId invalide" };
      if (action === "loadAccountProfile")
        return { ok: true, value: { action, payload: { requestId } } };
      const patch = parseAccountProfilePatch(payload.patch);
      if (!patch) return { ok: false, error: "Profil invalide" };
      return { ok: true, value: { action, payload: { requestId, patch } } };
    }
    case "submitIdentity": {
      const nom = typeof payload.nom === "string" ? payload.nom.trim() : "";
      const email = typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
      if (nom === "") return { ok: false, error: "nom requis" };
      if (!EMAIL_PATTERN.test(email)) return { ok: false, error: "email invalide" };
      const contacts = Array.isArray(payload.contacts)
        ? (payload.contacts as TemplateIdentity["contacts"])
        : undefined;
      return {
        ok: true,
        value: {
          action,
          payload: {
            nom,
            email,
            ...(contacts === undefined ? {} : { contacts }),
            ...(typeof payload.consentement === "boolean"
              ? { consentement: payload.consentement }
              : {}),
          },
        },
      };
    }
    case "acceptPrivacy": {
      if (typeof payload.accepted !== "boolean") {
        return { ok: false, error: "accepted booléen requis" };
      }
      return { ok: true, value: { action, payload: { accepted: payload.accepted } } };
    }
    case "request": {
      const capability = typeof payload.capability === "string" ? payload.capability : "";
      return {
        ok: true,
        value: { action, payload: { capability: capability as TemplateCapability } },
      };
    }
    case "loadData": {
      const requestId = typeof payload.requestId === "string" ? payload.requestId.trim() : "";
      const contract = typeof payload.contract === "string" ? payload.contract.trim() : "";
      if (requestId === "" || requestId.length > 120) {
        return { ok: false, error: "requestId invalide" };
      }
      if (!/^[a-z][a-z0-9_]{1,40}$/.test(contract)) {
        return { ok: false, error: "contract invalide" };
      }
      const rawInputs = payload.inputs;
      let inputs: Record<string, DataInputValue> | undefined;
      if (rawInputs !== undefined) {
        if (rawInputs === null || typeof rawInputs !== "object" || Array.isArray(rawInputs)) {
          return { ok: false, error: "inputs invalides" };
        }
        inputs = {};
        for (const [key, value] of Object.entries(rawInputs as Record<string, unknown>)) {
          if (typeof key !== "string" || key === "" || key.length > 64) {
            return { ok: false, error: "inputs invalides" };
          }
          if (
            value !== null &&
            typeof value !== "string" &&
            typeof value !== "number" &&
            typeof value !== "boolean"
          ) {
            return { ok: false, error: "inputs invalides" };
          }
          if (typeof value === "number" && !Number.isFinite(value)) {
            return { ok: false, error: "inputs invalides" };
          }
          inputs[key] = value;
        }
      }
      return {
        ok: true,
        value: {
          action,
          payload: { requestId, contract, ...(inputs === undefined ? {} : { inputs }) },
        },
      };
    }
    case "openMedia": {
      const url = typeof payload.url === "string" ? payload.url.trim() : "";
      try {
        const parsed = new URL(url);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
          return { ok: false, error: "URL non http(s)" };
        }
      } catch {
        return { ok: false, error: "URL invalide" };
      }
      return { ok: true, value: { action, payload: { url } } };
    }
    case "resize": {
      const height = typeof payload.height === "number" ? payload.height : Number.NaN;
      if (!Number.isFinite(height) || height < 0 || height > 20000) {
        return { ok: false, error: "hauteur invalide" };
      }
      return { ok: true, value: { action, payload: { height } } };
    }
    case "openWidget": {
      const width = typeof payload.width === "number" ? payload.width : undefined;
      const height = typeof payload.height === "number" ? payload.height : undefined;
      if (width !== undefined && (!Number.isInteger(width) || width < 240 || width > 1200)) {
        return { ok: false, error: "largeur de widget invalide" };
      }
      if (height !== undefined && (!Number.isInteger(height) || height < 240 || height > 2000)) {
        return { ok: false, error: "hauteur de widget invalide" };
      }
      return {
        ok: true,
        value: {
          action,
          payload: {
            ...(width === undefined ? {} : { width }),
            ...(height === undefined ? {} : { height }),
          },
        },
      };
    }
    case "closeWidget":
      return { ok: true, value: { action } };
    default:
      return { ok: false, error: `action inconnue : ${action}` };
  }
}

export type BuildTemplateContextInput = {
  surface: "page" | "widget";
  /** Activation IA du lien (ADR-0210) ; défaut true pour compatibilité legacy. */
  aiEnabled?: boolean;
  /** Consentement déjà accepté (ADR-0213) ; défaut false. */
  privacyAccepted?: boolean;
  link: { type: "standard" | "specifique"; label: string };
  locale: string;
  brand: { name: string; logoUrl: string | null };
  theme: Record<string, string>;
  /** Mode d’inspection actif (ADR-0105), additif et optionnel. */
  editor?: { active: boolean };
  capabilities: TemplateCapability[];
  /** Valeurs brutes du lien ; résolues contre le schéma par le constructeur. */
  params?: TemplateParamValues;
  consent: { texte: string; lien: string } | null;
  phase: "identity" | "otp" | "auth" | "chat";
  status: "en_cours" | "finalisee";
  messages: TemplateMessage[];
  typing: boolean;
  media: { photos: TemplateMediaItem[]; liens: TemplateMediaItem[] };
  modelForm: TemplateFormField[] | null;
  /** Pièces en attente (capacité `attachments`, ADR-0034). */
  pendingAttachments?: TemplateAttachment[];
  /** État du formulaire permanent (mode semi-heuristique, ADR-0082). */
  collectionForm?: TemplateCollectionFormState;
  /** Flag lien : l'état du visiteur est activé (double garde, ADR-0020). */
  userStateEnabled?: boolean;
  /** Flag lien : la source connaissances est active (double garde, ADR-0020). */
  knowledgeEnabled?: boolean;
};

/**
 * Retire les champs optionnels `userState` / `knowledge` d'un message quand la
 * **double garde** n'est pas satisfaite (capacité déclarée ET flag lien actif).
 * Les champs non autorisés sont **absents** (pas `undefined`) : dégradation
 * gracieuse côté template.
 */
function sanitizeMessage(
  message: TemplateMessage,
  allowUserState: boolean,
  allowKnowledge: boolean,
  allowAttachments: boolean,
): TemplateMessage {
  return {
    id: message.id,
    role: message.role,
    content: message.content,
    ...(message.blocks !== undefined ? { blocks: message.blocks } : {}),
    ...(message.sources !== undefined ? { sources: message.sources } : {}),
    ...(message.sourceEnrichment !== undefined
      ? { sourceEnrichment: message.sourceEnrichment }
      : {}),
    medias: message.medias,
    at: message.at,
    ...(allowUserState && message.userState !== undefined ? { userState: message.userState } : {}),
    ...(allowKnowledge && message.knowledge !== undefined ? { knowledge: message.knowledge } : {}),
    ...(allowAttachments && message.attachments !== undefined
      ? { attachments: message.attachments }
      : {}),
    ...(message.authorName !== undefined ? { authorName: message.authorName } : {}),
  };
}

/**
 * Construit le contexte (partie sérialisable) remis au template, en **filtrant
 * selon les capacités déclarées** : une ressource non déclarée n'est pas fournie.
 * Les capacités `userState` / `knowledge` (ADR-0020) sont soumises à une **double
 * garde** : capacité déclarée **ET** flag/option du lien actif.
 */
export function buildTemplateContext(input: BuildTemplateContextInput): TemplateContextPayload {
  const capabilities = new Set(input.capabilities);
  const allowUserState = capabilities.has("userState") && input.userStateEnabled === true;
  const allowKnowledge = capabilities.has("knowledge") && input.knowledgeEnabled === true;
  const allowAttachments = capabilities.has("attachments");
  return {
    host: { protocol: TEMPLATE_HOST_PROTOCOL, version: TEMPLATE_CONTRACT_VERSION },
    surface: input.surface,
    aiEnabled: input.aiEnabled !== false,
    link: { ...input.link, userStateEnabled: input.userStateEnabled === true },
    locale: input.locale,
    brand: input.brand,
    theme: capabilities.has("theme") ? input.theme : {},
    params: deepFreeze(cloneParams(input.params ?? {})),
    capabilities: input.capabilities,
    consent: input.consent,
    state: {
      phase: input.phase,
      status: input.status,
      messages:
        capabilities.has("messages") && input.aiEnabled !== false
          ? input.messages.map((message) =>
              sanitizeMessage(message, allowUserState, allowKnowledge, allowAttachments),
            )
          : [],
      typing: input.aiEnabled !== false && input.typing,
      privacyAccepted: input.privacyAccepted === true,
      ...(allowAttachments && input.pendingAttachments !== undefined
        ? { pendingAttachments: input.pendingAttachments }
        : {}),
      ...(capabilities.has("modelForm") && input.collectionForm !== undefined
        ? { collectionForm: input.collectionForm }
        : {}),
    },
    resources: {
      media: capabilities.has("media") ? input.media : { photos: [], liens: [] },
      modelForm: capabilities.has("modelForm") ? input.modelForm : null,
    },
  };
}
