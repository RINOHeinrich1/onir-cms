/**
 * Entités métier du chat (B015) — isolées du framework et de la persistance.
 * RM-LIEN-SPEC : lien `specifique` rattaché à un utilisateur (contexte IA).
 * RM-LIEN-STD : lien `standard`, visiteur identifié avant discussion.
 */

import type { AttachmentView } from "@/domain/entities/attachment";
import { normalizeTemplateParamValues, type TemplateParamValues } from "@/domain/template-params";
import type { MessageBlock } from "@/domain/tool-blocks";
import { type ChatLinkWidgetConfig, parseChatLinkWidgetConfig } from "@/domain/widget";

export const CHAT_LINK_TYPES = ["specifique", "standard"] as const;

export type ChatLinkType = (typeof CHAT_LINK_TYPES)[number];

/** Orientation produit persistée d'un projet manuel (ADR-0211). */
export const LINK_PROJECT_ORIENTATIONS = ["website", "assistant", "business-monitoring"] as const;
export type LinkProjectOrientation = (typeof LINK_PROJECT_ORIENTATIONS)[number];
export function parseLinkProjectOrientation(
  value: unknown,
): LinkProjectOrientation | null | undefined {
  if (value === null) return null;
  if (value === undefined) return undefined;
  return typeof value === "string" &&
    (LINK_PROJECT_ORIENTATIONS as readonly string[]).includes(value)
    ? (value as LinkProjectOrientation)
    : undefined;
}

export function isChatLinkType(value: string): value is ChatLinkType {
  return (CHAT_LINK_TYPES as readonly string[]).includes(value);
}

/** Surface de diffusion du lien (ADR-0040). */
export const CHAT_LINK_SURFACES = ["page", "widget"] as const;
export type ChatLinkSurface = (typeof CHAT_LINK_SURFACES)[number];

export function isChatLinkSurface(value: string): value is ChatLinkSurface {
  return (CHAT_LINK_SURFACES as readonly string[]).includes(value);
}

/** Configuration d'un canal de diffusion (ADR-0041). */
export type ChatLinkChannel = {
  channel: ChatLinkSurface;
  enabled: boolean;
  identificationMode: ActiveLinkIdentificationMode;
  confidentialiteId: string | null;
  visualTemplateId: string | null;
  visualTemplateVersion: string | null;
  visualTemplateConfig: Record<string, string>;
  visualTemplateParams: TemplateParamValues;
  widgetConfig: ChatLinkWidgetConfig;
};

export type ChatLinkChannels = Record<ChatLinkSurface, ChatLinkChannel>;

/** Valeurs par défaut d'un canal, utilisé par l'UI et les lignes legacy. */
export function emptyChatLinkChannel(
  channel: ChatLinkSurface,
  type: ChatLinkType,
): ChatLinkChannel {
  return {
    channel,
    enabled: false,
    identificationMode: channel === "widget" && type === "standard" ? "anonymous" : "contact",
    confidentialiteId: null,
    visualTemplateId: null,
    visualTemplateVersion: null,
    visualTemplateConfig: {},
    visualTemplateParams: {},
    widgetConfig: {},
  };
}

/**
 * Canaux d'un lien, avec repli sur les colonnes historiques (`surface`) tant
 * que la migration de compatibilité n'est pas terminée.
 */
export function channelsForLink(link: ChatLink): ChatLinkChannels {
  if (link.channels !== undefined) return link.channels;
  const base = {
    identificationMode: link.identificationMode,
    confidentialiteId: link.confidentialiteId,
    visualTemplateId: link.visualTemplateId,
    visualTemplateVersion: link.visualTemplateVersion,
    visualTemplateConfig: link.visualTemplateConfig,
    visualTemplateParams: link.visualTemplateParams,
  };
  return {
    page: {
      channel: "page",
      enabled: link.surface === "page",
      ...base,
      widgetConfig: {},
    },
    widget: {
      channel: "widget",
      enabled: link.surface === "widget",
      ...base,
      identificationMode: link.type === "standard" ? "anonymous" : link.identificationMode,
      confidentialiteId: null,
      widgetConfig: link.widgetConfig,
    },
  };
}

/** Sous-ensemble structurel d'un canal suffisant pour décider de la publicité. */
export type PublicChannelState = {
  enabled: boolean;
  identificationMode: string;
};

/**
 * Un lien est public dès qu'au moins un canal activé est ouvert à un visiteur
 * non interne. Un lien sans canal activé est considéré public par défaut : une
 * configuration backoffice ne doit jamais pouvoir y être préparée (ADR-0067 §2.5).
 *
 * La signature est volontairement structurelle : les formulaires d'édition
 * (brouillons de canaux) et les canaux persistés peuvent la réutiliser.
 */
export function isPublicChatLink(channels: {
  page: PublicChannelState;
  widget: PublicChannelState;
}): boolean {
  const enabled = [channels.page, channels.widget].filter((channel) => channel.enabled);
  if (enabled.length === 0) return true;
  // Le type actif n'expose pas encore `internal`, mais la colonne le réserve :
  // la comparaison est volontairement élargie pour rester correcte si le mode
  // backoffice est ouvert plus tard (ADR-0033 / ADR-0067 §2.5).
  return enabled.some((channel) => (channel.identificationMode as string) !== "internal");
}

/** Champs historiques (surface, template, identification) dérivés des canaux. */
export function legacyChannelFields(
  channels: ChatLinkChannels,
): Pick<
  ChatLink,
  | "surface"
  | "identificationMode"
  | "confidentialiteId"
  | "visualTemplateId"
  | "visualTemplateVersion"
  | "visualTemplateConfig"
  | "visualTemplateParams"
  | "widgetConfig"
> {
  const active = channels.page.enabled
    ? channels.page
    : channels.widget.enabled
      ? channels.widget
      : channels.page;
  return {
    surface: active.channel,
    identificationMode: active.identificationMode,
    confidentialiteId: active.confidentialiteId,
    visualTemplateId: active.visualTemplateId,
    visualTemplateVersion: active.visualTemplateVersion,
    visualTemplateConfig: active.visualTemplateConfig,
    visualTemplateParams: active.visualTemplateParams,
    widgetConfig: channels.widget.widgetConfig,
  };
}

/** Modes d'identification stockés (ADR-0033). OTP/interne réservés. */
export const CHAT_LINK_IDENTIFICATION_MODES = [
  "contact",
  "anonymous",
  "otp",
  "internal",
  "registered",
] as const;

/** Modes réellement ouverts à la configuration. */
export const ACTIVE_LINK_IDENTIFICATION_MODES = [
  "contact",
  "anonymous",
  "otp",
  "internal",
  "registered",
] as const;

export type ChatLinkIdentificationMode = (typeof CHAT_LINK_IDENTIFICATION_MODES)[number];
export type ActiveLinkIdentificationMode = (typeof ACTIVE_LINK_IDENTIFICATION_MODES)[number];

export function isActiveLinkIdentificationMode(
  value: string,
): value is ActiveLinkIdentificationMode {
  return (ACTIVE_LINK_IDENTIFICATION_MODES as readonly string[]).includes(value);
}

/**
 * Sources de données recherchées lors de la génération de réponse (cases à
 * cocher du lien). Seules les sources cochées sont interrogées (US-MEDIA-001).
 */
export type ChatLinkSources = {
  connaissances: boolean;
  phototheque: boolean;
  lien: boolean;
};

/** Par défaut, un lien cherche dans toutes les sources (opt-out). */
export const DEFAULT_LINK_SOURCES: ChatLinkSources = {
  connaissances: true,
  phototheque: true,
  lien: true,
};

/** Normalise des sources brutes (booléens attendus) en s'appuyant sur les défauts. */
export function parseLinkSources(value: unknown): ChatLinkSources {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return { ...DEFAULT_LINK_SOURCES };
  }
  const record = value as Record<string, unknown>;
  const bool = (key: keyof ChatLinkSources): boolean =>
    typeof record[key] === "boolean" ? (record[key] as boolean) : DEFAULT_LINK_SOURCES[key];
  return {
    connaissances: bool("connaissances"),
    phototheque: bool("phototheque"),
    lien: bool("lien"),
  };
}

/** Mode de réinitialisation du budget de tokens d'un chatbot (ADR-0048). */
export const TOKEN_RESET_MODES = ["manual", "duration"] as const;
export type TokenResetMode = (typeof TOKEN_RESET_MODES)[number];

export function isTokenResetMode(value: unknown): value is TokenResetMode {
  return typeof value === "string" && (TOKEN_RESET_MODES as readonly string[]).includes(value);
}

export function parseTokenResetMode(value: unknown): TokenResetMode {
  return isTokenResetMode(value) ? value : "manual";
}

/** Quotas et consommation courante d'un chatbot. */
export type ChatLinkQuota = {
  maxFiches: number | null;
  fichesGenerated: number;
  maxTokens: number | null;
  tokensUsed: number;
  tokenResetMode: TokenResetMode;
  tokenResetDays: number | null;
  tokenPeriodStartedAt: string;
};

export const DEFAULT_CHAT_LINK_QUOTA: ChatLinkQuota = {
  maxFiches: null,
  fichesGenerated: 0,
  maxTokens: null,
  tokensUsed: 0,
  tokenResetMode: "manual",
  tokenResetDays: null,
  tokenPeriodStartedAt: new Date(0).toISOString(),
};

export type ChatLinkBlockReason = "fiches" | "tokens";

/** Quotas d'un lien, avec des valeurs neutres pour les fixtures/legacy. */
export function chatLinkQuota(link: Pick<ChatLink, "quotas">): ChatLinkQuota {
  return link.quotas ?? DEFAULT_CHAT_LINK_QUOTA;
}

/** Tokens effectivement consommés : une période échue est considérée à zéro. */
export function effectiveTokensUsed(quota: ChatLinkQuota, now: Date = new Date()): number {
  if (quota.tokenResetMode !== "duration" || quota.tokenResetDays === null) {
    return quota.tokensUsed;
  }
  const started = new Date(quota.tokenPeriodStartedAt).getTime();
  if (Number.isNaN(started)) return quota.tokensUsed;
  const expires = started + quota.tokenResetDays * 24 * 60 * 60 * 1000;
  return expires <= now.getTime() ? 0 : quota.tokensUsed;
}

/**
 * Raison du blocage public du chatbot (ADR-0048).
 * Les fiches sont prioritaires : une limite à vie atteinte ne se rouvre pas
 * au reset des tokens.
 */
export function chatLinkBlockReason(
  link: Pick<ChatLink, "quotas">,
  now: Date = new Date(),
): ChatLinkBlockReason | null {
  const quota = chatLinkQuota(link);
  if (quota.maxFiches !== null && quota.fichesGenerated >= quota.maxFiches) {
    return "fiches";
  }
  if (quota.maxTokens !== null && effectiveTokensUsed(quota, now) >= quota.maxTokens) {
    return "tokens";
  }
  return null;
}

export type ChatLink = {
  id: string;
  organizationId: string;
  label: string;
  type: ChatLinkType;
  /** Surface de diffusion : page publique ou widget intégrable (ADR-0040). */
  surface: ChatLinkSurface;
  /** Mode d'identification du visiteur (ADR-0033). */
  identificationMode: ActiveLinkIdentificationMode;
  appUserId: string | null;
  createdBy: string | null;
  actif: boolean;
  expiresAt: string | null;
  /** Configuration chatbot autonome courante (ADR-0049). */
  currentConfigId?: string | null;
  /** Sources recherchées à la génération (connaissances / photothèque / liens). */
  sources: ChatLinkSources;
  /** Politique de confidentialité rattachée (une seule, optionnelle). */
  confidentialiteId: string | null;
  /** Détecter l'état du visiteur (capacité cœur, ADR-0020). Défaut : false. */
  userStateEnabled: boolean;
  /** Template visuel rattaché (version figée) + tokens de thème (ADR-0019). */
  visualTemplateId: string | null;
  visualTemplateVersion: string | null;
  visualTemplateConfig: Record<string, string>;
  /** Variables déclarées par le template, valorisées par l'exploitant (ADR-0023). */
  visualTemplateParams: TemplateParamValues;
  /** Configuration d'intégration widget (position), sans logique template. */
  widgetConfig: ChatLinkWidgetConfig;
  /** Canaux de diffusion (ADR-0041) ; optionnel pour les lignes/fixtures legacy. */
  channels?: ChatLinkChannels;
  /** Orientation produit persistée (ADR-0211) ; null = legacy/non classé. */
  projectOrientation?: LinkProjectOrientation | null;
  /** Binding de collecte directe de fiches (ADR-0212). */
  collectionBinding?: import("@/domain/fiche-collection-binding").LinkFicheCollectionBinding | null;
  /** Activation des fonctionnalités IA du lien (ADR-0210) ; absent legacy = true. */
  aiEnabled?: boolean;
  /** Fournisseur IA explicite du lien (ADR-0029) ; null = hériter. */
  aiProviderId: string | null;
  /** Modèle IA explicite du lien ; null = hériter. */
  aiModel: string | null;
  /** Nombre d'ouvertures publiques comptées (hors robots connus). */
  visitCount: number;
  /** Dernière ouverture publique comptée ; null si aucune visite. */
  lastVisitAt: string | null;
  /** Quotas et consommation IA ; optionnel pour les fixtures/legacy. */
  quotas?: ChatLinkQuota;
  /** Réglages du mode d’identification `registered` (ADR-0177). */
  registrationRequiresApproval?: boolean;
  registrationTwoFactorRequired?: boolean;
  /** Modèle de fiche utilisé comme schéma de profil (ADR-0180). */
  profileModelId?: string | null;
  createdAt: string;
};

/** Vrai si le lien porte une affectation IA explicite (les deux champs requis). */
export function hasExplicitAiAssignment(link: Pick<ChatLink, "aiProviderId" | "aiModel">): boolean {
  return link.aiProviderId !== null && link.aiModel !== null;
}

/** Réglage hôte autoritaire : un lien legacy sans champ reste compatible (IA activée). */
export function resolveLinkAiEnabled(link: Pick<ChatLink, "aiEnabled">): boolean {
  return link.aiEnabled !== false;
}

/** Libellés distincts des liens d'une organisation, triés (filtres UI). */
export function distinctChatLinkLabels(links: readonly ChatLink[]): string[] {
  return [...new Set(links.map((link) => link.label))].sort((a, b) => a.localeCompare(b, "fr"));
}

/** Normalise la config widget d'un lien (position autorisée ou vide). */
export function parseWidgetConfig(value: unknown): ChatLinkWidgetConfig {
  return parseChatLinkWidgetConfig(value);
}

/** Normalise une config de thème (tokens string) provenant de la base. */
export function parseVisualTemplateConfig(value: unknown): Record<string, string> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Record<string, string> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (typeof val === "string") out[key] = val;
  }
  return out;
}

/** Normalise le sac de variables d'un lien (scalaires, borné, clés conservées). */
export function parseVisualTemplateParams(value: unknown): TemplateParamValues {
  return normalizeTemplateParamValues(value);
}

/**
 * Normalise le flag « détecter l'état du visiteur » (ADR-0020).
 * Booléen attendu ; toute autre valeur retombe sur `false` (dégradation sûre).
 */
export function parseUserStateEnabled(value: unknown): boolean {
  return value === true;
}

/** Statut de suivi d'une conversation (US-CONVERS-001). */
export const STATUTS_CONVERSATION = ["en_cours", "finalisee"] as const;

export type StatutConversation = (typeof STATUTS_CONVERSATION)[number];

export function isStatutConversation(value: string): value is StatutConversation {
  return (STATUTS_CONVERSATION as readonly string[]).includes(value);
}

/** Filtre serveur de la liste des conversations. */
export type ConversationFilter = "en_cours" | "finalisees" | "toutes" | "archivees";

export function parseConversationFilter(value: unknown): ConversationFilter {
  if (value === "finalisees" || value === "toutes" || value === "archivees") {
    return value;
  }
  return "en_cours";
}

export type Conversation = {
  id: string;
  organizationId: string;
  linkId: string;
  visitorNom: string;
  visitorEmail: string;
  visitorContacts: VisitorContact[];
  /** Utilisateur rattaché (renseigné dès l'identification). */
  appUserId: string | null;
  /** Statut de suivi (`en_cours` / `finalisee`). */
  statut: StatutConversation;
  /** Horodatage du dernier message (null si aucun message). */
  lastMessageAt: string | null;
  /** Consentement à la confidentialité (date) ; null si non requis/sans objet. */
  consentementAt: string | null;
  /** Politique acceptée (au moment du consentement). */
  confidentialiteId: string | null;
  /** Canal d'origine de la conversation (ADR-0041). */
  channel?: ChatLinkSurface;
  /** Mode courant : IA ou intervention humaine (ADR-0043). */
  interventionMode: ConversationInterventionMode;
  /** Opérateur actuellement en charge (null en mode IA). */
  assignedUserId: string | null;
  /** Nom lisible de l'opérateur en charge (dérivé, null si aucun). */
  assignedOperatorName: string | null;
  /** Dernier opérateur intervenu, conservé après retour à l'IA. */
  lastOperatorUserId: string | null;
  /** Nom lisible du dernier opérateur (dérivé). */
  lastOperatorName: string | null;
  /** Dernière prise en main humaine. */
  humanTakeoverAt: string | null;
  /** Dernier message visiteur. */
  lastVisitorMessageAt: string | null;
  /** Dernier message opérateur. */
  lastOperatorMessageAt: string | null;
  /** Conversation archivée (masquée par défaut dans la liste). */
  archivee?: boolean;
  /** Configuration chatbot utilisée (ADR-0049) ; null = fonctionnement legacy. */
  configId?: string | null;
  /** Instance de fiche active de la conversation (ADR-0049). */
  activeFicheInstanceId?: string | null;
  /** Résultat de la clôture (ADR-0049). */
  outcome?: string | null;
  /** Contexte d'accès (ADR-0138) ; absent = public pour compatibilité. */
  accessMode?: "public" | "internal";
  /** Mode d'identification ayant créé la conversation (ADR-0178). */
  identificationMode?: ChatLinkIdentificationMode | null;
  /** Utilisateur propriétaire d'une conversation interne. */
  internalUserId?: string | null;
  createdAt: string;
};

export const CONVERSATION_INTERVENTION_MODES = ["ai", "human"] as const;

export type ConversationInterventionMode = (typeof CONVERSATION_INTERVENTION_MODES)[number];

export function isConversationInterventionMode(
  value: string,
): value is ConversationInterventionMode {
  return (CONVERSATION_INTERVENTION_MODES as readonly string[]).includes(value);
}

/** Moyen de contact complémentaire (lien standard : collecté par ContactGate). */
export const CONTACT_TYPES = ["téléphone", "whatsapp", "site web", "autre"] as const;

export type ContactType = (typeof CONTACT_TYPES)[number];

export type VisitorContact = {
  type: string;
  valeur: string;
};

export function isContactType(value: string): value is ContactType {
  return (CONTACT_TYPES as readonly string[]).includes(value);
}

export const CHAT_MESSAGE_ROLES = ["user", "assistant", "operator"] as const;

export type ChatMessageRole = (typeof CHAT_MESSAGE_ROLES)[number];

export function isChatMessageRole(value: string): value is ChatMessageRole {
  return (CHAT_MESSAGE_ROLES as readonly string[]).includes(value);
}

/** Média proposé par l'assistant, prêt à rendre (instantané). */
export type ChatMessageMedia = {
  id: string;
  type: "photo" | "lien";
  libelle: string;
  /** Photo : URL interne du fichier ; lien : URL externe. */
  url: string;
  /** Photo : type MIME ; lien : null. */
  mime: string | null;
};

export type ChatMessage = {
  id: string;
  conversationId: string;
  role: ChatMessageRole;
  content: string;
  /** Médias proposés (photos/liens). Vide tant que non calculé. */
  medias: ChatMessageMedia[];
  /** Vrai si la recherche de médias a déjà été effectuée (idempotence). */
  mediasComputed: boolean;
  /** Pièces jointes du message (champs fichier, ADR-0034). */
  attachments: AttachmentView[];
  /** Représentation riche ordonnée (ADR-0067 §5) ; `content` reste le secours. */
  blocks: MessageBlock[];
  /** Auteur humain d'un message opérateur (ADR-0043). */
  authorUserId: string | null;
  /** Nom lisible de l'auteur opérateur (dérivé). */
  authorName: string | null;
  createdAt: string;
};
