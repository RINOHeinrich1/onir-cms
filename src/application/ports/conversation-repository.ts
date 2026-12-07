import type {
  ChatMessage,
  ChatMessageMedia,
  ChatMessageRole,
  Conversation,
  ConversationFilter,
  ConversationInterventionMode,
  StatutConversation,
  VisitorContact,
} from "@/domain/entities/chat";
import type { ConversationHistoryPage } from "@/domain/entities/conversation-history";
import type { ConversationIncidentKind } from "@/domain/entities/conversation-incident";
import type { MessageBlock } from "@/domain/tool-blocks";

export type CreateConversationInput = {
  linkId: string;
  visitorNom: string;
  visitorEmail: string;
  visitorContacts: VisitorContact[];
  /** Prospect rattaché (null si inconnu). */
  prospectId: string | null;
  /** Date du consentement à la confidentialité (null si non requis). */
  consentementAt: string | null;
  /** Politique de confidentialité acceptée. */
  confidentialiteId: string | null;
  channel?: "page" | "widget";
  /** Configuration chatbot utilisée (ADR-0049). */
  configId?: string | null;
  /** Contexte d'accès (ADR-0138). */
  accessMode?: "public" | "internal";
  internalUserId?: string | null;
};

/** Compteurs de conversations actives (non archivées), par statut. */
export type ConversationStatusCounts = {
  enCours: number;
  finalisees: number;
};

/** Ligne enrichie pour la liste des conversations (US-CONVERS-001). */
export type ConversationSummary = {
  id: string;
  visitorNom: string;
  visitorEmail: string;
  linkId: string;
  linkLabel: string;
  linkType: string;
  prospectId: string | null;
  statut: StatutConversation;
  messageCount: number;
  lastMessageAt: string | null;
  archivee: boolean;
  createdAt: string;
  /** Mode IA/humain (ADR-0043). */
  interventionMode: ConversationInterventionMode;
  /** Opérateur en charge (null en mode IA). */
  assignedOperatorId: string | null;
  assignedOperatorName: string | null;
  /** Dernier opérateur intervenu (conservé après retour à l'IA). */
  lastOperatorName: string | null;
  /** Vrai si un visiteur attend une réponse humaine. */
  awaitingOperator: boolean;
  /** Date de la première prise en main humaine (null = personne ne s'en charge). */
  humanTakeoverAt: string | null;
  /** Types d'incidents ouverts sur la conversation. */
  incidentKinds: ConversationIncidentKind[];
};

/** Instantanés de contrôle en mémoire seulement, jamais stockés dans le plan. */
export type SourceEnrichmentGuards = {
  sources: { id: string; modelId: string; data: Record<string, unknown> }[];
  models: { id: string; version: number }[];
};

export interface ConversationRepository {
  findById(
    organizationId: string,
    id: string,
    /** Périmètre de liens (ADR-0043) ; null/absent = tous les liens. */
    allowedLinkIds?: string[] | null,
  ): Promise<Conversation | null>;
  /**
   * Résolution par identifiant seul — **parcours public uniquement**.
   * L'UUID de conversation est la capability ; l'organisation est ensuite
   * dérivée de la ligne et toutes les opérations suivantes sont scopées.
   */
  findByIdPublic(id: string): Promise<Conversation | null>;
  /** Conversation `en_cours` la plus récente pour (lien, prospect) — reprise. */
  findOpenByLinkAndProspect(
    organizationId: string,
    linkId: string,
    prospectId: string,
    channel?: "page" | "widget",
  ): Promise<Conversation | null>;
  /**
   * Historique d'un visiteur OTP vérifié : uniquement les conversations du
   * couple (lien, email vérifié), dans l'organisation du lien.
   */
  listHistoryForVerifiedVisitor(
    organizationId: string,
    linkId: string,
    email: string,
    cursor: string | null,
    limit: number,
  ): Promise<ConversationHistoryPage>;

  /** Ouvre une conversation uniquement si elle appartient au visiteur vérifié. */
  findByIdForVerifiedVisitor(
    organizationId: string,
    linkId: string,
    email: string,
    id: string,
  ): Promise<Conversation | null>;

  /** Conversation interne ouverte pour (lien, utilisateur) — reprise. */
  findOpenByLinkAndInternalUser(
    organizationId: string,
    linkId: string,
    userId: string,
  ): Promise<Conversation | null>;

  /** Ouvre une conversation interne uniquement pour son propriétaire. */
  findByIdForInternalUser(
    organizationId: string,
    userId: string,
    id: string,
  ): Promise<Conversation | null>;

  /** Conversations internes d'un utilisateur, ou toutes pour un admin. */
  listInternalConversations(organizationId: string, userId: string | null): Promise<Conversation[]>;

  /** Liste enrichie filtrée par statut (filtre serveur). */
  listWithDetails(
    organizationId: string,
    filter: ConversationFilter,
    linkLabel?: string | string[] | null,
    /** Périmètre de liens (ADR-0043) ; null/absent = tous les liens. */
    allowedLinkIds?: string[] | null,
  ): Promise<ConversationSummary[]>;
  /** Compte les conversations non archivées par statut, scopé organisation. */
  countByStatut(organizationId: string): Promise<ConversationStatusCounts>;
  create(organizationId: string, input: CreateConversationInput): Promise<Conversation>;
  /** Trace une vérification d'email OTP sur la conversation (ADR-0099). */
  markEmailVerified?(organizationId: string, id: string, verifiedAt: string): Promise<void>;
  /** Passe la conversation au statut `finalisee`. */
  markFinalisee(organizationId: string, id: string): Promise<void>;
  /** Archive / désarchive une conversation ; false si introuvable. */
  setArchivee(organizationId: string, id: string, archivee: boolean): Promise<boolean>;
  appendMessage(
    organizationId: string,
    conversationId: string,
    role: ChatMessageRole,
    content: string,
    /** Pièces à rattacher atomiquement au message (ADR-0034). */
    attachmentIds?: string[],
    /** Auteur humain (messages opérateur uniquement). */
    authorUserId?: string | null,
    /** Blocs riches persistés (ADR-0067 §5) ; défaut : tableau vide. */
    blocks?: MessageBlock[],
    /** Réponse liée au message utilisateur (idempotence Gate 0). */
    replyToMessageId?: string,
  ): Promise<ChatMessage>;
  /** Crée ou retourne le message utilisateur pour un clientMessageId. */
  appendUserMessageIdempotent?(
    organizationId: string,
    conversationId: string,
    clientMessageId: string,
    content: string,
    attachmentIds?: string[],
  ): Promise<{ message: ChatMessage; created: boolean }>;
  /** Réponse assistant déjà commitée pour ce message utilisateur. */
  findReplyForUserMessage?(
    organizationId: string,
    conversationId: string,
    userMessageId: string,
  ): Promise<ChatMessage | null>;
  /** Message opérateur + prise en main atomiques (ADR-0043). */
  appendOperatorMessage(
    organizationId: string,
    conversationId: string,
    content: string,
    authorUserId: string,
  ): Promise<{ message: ChatMessage; conversation: Conversation } | null>;
  /** Prend la main sans envoyer de message ; null si introuvable/finalisée. */
  takeOverConversation(
    organizationId: string,
    conversationId: string,
    userId: string,
  ): Promise<Conversation | null>;
  /** Rend la main à l'IA ; null si introuvable. */
  releaseConversation(organizationId: string, conversationId: string): Promise<Conversation | null>;
  /** Messages strictement postérieurs à `after` (SSE/polling). */
  listMessagesAfter(
    organizationId: string,
    conversationId: string,
    after: string | null,
  ): Promise<ChatMessage[]>;
  findMessage(organizationId: string, id: string): Promise<ChatMessage | null>;
  listMessages(organizationId: string, conversationId: string): Promise<ChatMessage[]>;
  /** Lecture bornée pour le contexte conversationnel (résultats ordre chronologique). */
  listRecentMessages?(
    organizationId: string,
    conversationId: string,
    limit: number,
  ): Promise<ChatMessage[]>;
  /** Renseigne les médias d'un message (NULL = non calculé côté base). */
  setMessageMedias(
    organizationId: string,
    messageId: string,
    medias: ChatMessageMedia[],
  ): Promise<ChatMessage | null>;
  /** Compare-and-swap du bloc en attente ; ne remplace jamais les autres blocs. */
  /** Claim durable, non renouvelable : aucun concurrent ne relance la recherche IA. */
  claimSourceEnrichment?(
    organizationId: string,
    conversationId: string,
    messageId: string,
    pending: import("@/domain/source-enrichment").PendingSourceEnrichment,
    claimed: import("@/domain/source-enrichment").PendingSourceEnrichment,
  ): Promise<boolean>;
  completeSourceEnrichment?(
    organizationId: string,
    conversationId: string,
    messageId: string,
    pending: import("@/domain/source-enrichment").PendingSourceEnrichment,
    blocks: MessageBlock[],
    guards: SourceEnrichmentGuards,
  ): Promise<ChatMessage | null>;
  listByLink(organizationId: string, linkId: string): Promise<Conversation[]>;
  /** Fixe la configuration courante de la conversation (ADR-0049). */
  setConfig?(
    organizationId: string,
    id: string,
    configId: string,
    activeFicheInstanceId?: string | null,
  ): Promise<void>;
  /** Enregistre le résultat de la clôture (ADR-0049). */
  setOutcome?(
    organizationId: string,
    id: string,
    outcome: "fiches_creees" | "sans_fiche" | "abandonnee" | "erreur",
  ): Promise<void>;
}
