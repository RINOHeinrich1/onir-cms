import type { ChatbotConfigInput } from "@/domain/entities/chatbot-config";
import type { CreateChatLinkInput } from "./chat-link-repository";

export type ProvisioningFicheInput = {
  modelKey: string;
  data: Record<string, unknown>;
  /** Champ textuel de rapprochement, si explicitement demandé par l'appelant. */
  deduplicateBy?: string;
  /** Métadonnée historique de provenance, uniquement pour le payload knowledge. */
  legacyOrigin?: "ai";
};
export type ProvisionChatbotInput = {
  organizationId: string;
  link: CreateChatLinkInput;
  config: ChatbotConfigInput;
  records: ProvisioningFicheInput[];
  /** Compatibilité du payload historique knowledge à la frontière API. */
  legacySelectionModelKey?: string;
  createdBy: string | null;
};
export type ProvisionChatbotResult = {
  linkId: string;
  records: { created: number; skipped: string[] };
};
/** Création atomique du lien, des canaux, de la configuration et des fiches. */
export interface ChatbotProvisioningRepository {
  create(input: ProvisionChatbotInput): Promise<ProvisionChatbotResult>;
}
