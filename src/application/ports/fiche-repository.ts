import type { TemplateDefinition } from "@/domain/entities/chat-template";
import type { Fiche, FicheArchiveFilter } from "@/domain/entities/fiche";

export type CreateFicheInput = {
  /** Création temporaire : archivée, sans portée dès l’insertion. */
  draftTemporary?: boolean;
  /** Import explicite d’une fiche archivée non temporaire. */
  archivee?: boolean;
  conversationId: string | null;
  appUserId: string | null;
  createdBy: string | null;
  /** Modèle de fiche source (ADR-0140). */
  ficheCollecteId?: string | null;
  /** Snapshot de définition de la fiche. */
  definition?: TemplateDefinition | null;
  /** Chatbots associés (0..N). */
  chatLinkIds?: string[];
  /** Valeurs génériques (clés = field.name du modèle). */
  data: Record<string, unknown>;
  /** Portée de la fiche : héritée, globale, restreinte ou sans accès. */
  scopeMode?: "inherit" | "global" | "restricted" | "none";
  /** Catégories associées. */
  /** Configuration chatbot source (ADR-0049). */
  configId?: string | null;
  /** Statut de qualification initial (métadonnée, ADR-0067). */
  qualificationStatusKey?: string | null;
  ficheKey?: string | null;
  ficheInstanceKey?: string | null;
  conversationFicheInstanceId?: string | null;
};

export type BulkUpdateFichesInput = {
  scopeMode?: "global" | "restricted" | "none";
  chatLinkIds?: string[];
};

export type UpdateFicheInput = {
  /** Réparation serveur d'un snapshot absent, atomique avec la mise à jour des données. */
  recoverDefinition?: {
    definition: TemplateDefinition;
    expectedModelId: string;
    expectedData: Record<string, unknown>;
  };
  archivee?: boolean;
  data?: Record<string, unknown>;
  chatLinkIds?: string[];
  scopeMode?: "inherit" | "global" | "restricted" | "none";
};

export interface FicheRepository {
  findById(organizationId: string, id: string): Promise<Fiche | null>;
  /** Fiches rattachées à une conversation (plusieurs possibles). */
  listByConversation(organizationId: string, conversationId: string): Promise<Fiche[]>;
  /** Liste filtrée par archivage et, optionnellement, par libellé de lien. */
  list(
    organizationId: string,
    filter: FicheArchiveFilter,
    linkLabel?: string | string[] | null,
    statusKeys?: string[] | null,
  ): Promise<Fiche[]>;
  create(organizationId: string, input: CreateFicheInput): Promise<Fiche>;
  /** Met à jour les valeurs, la portée et les catégories d'une fiche. */
  update(organizationId: string, id: string, input: UpdateFicheInput): Promise<Fiche | null>;
  /** Supprime uniquement une fiche temporaire non finalisée appartenant au créateur. */
  deleteTemporaryDraft?(organizationId: string, id: string, createdBy: string): Promise<boolean>;
  /** Archive / désarchive une fiche ; null si introuvable. */
  setArchivee(organizationId: string, id: string, archivee: boolean): Promise<Fiche | null>;
  /** Met à jour le statut de qualification ; null si introuvable. */
  setQualificationStatus(
    organizationId: string,
    id: string,
    key: string | null,
    updatedBy: string | null,
  ): Promise<Fiche | null>;
  /** Fiches accessibles pour une source de données runtime. */
  listForModelRuntime?(
    organizationId: string,
    chatLinkId: string,
    modelKey: string,
    ficheIds: string[] | null,
  ): Promise<Fiche[]>;
  bulkUpdate?(organizationId: string, ids: string[], input: BulkUpdateFichesInput): Promise<number>;
  /** Indique qu'une instance a déjà produit sa fiche (unicité). */
  findByInstance?(
    organizationId: string,
    conversationFicheInstanceId: string,
  ): Promise<Fiche | null>;
}
