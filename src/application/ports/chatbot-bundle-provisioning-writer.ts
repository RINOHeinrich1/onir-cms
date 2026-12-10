import type { ChatbotConfigInput } from "@/domain/entities/chatbot-config";
import type { CreateChatLinkInput } from "./chat-link-repository";
import type { CreateFicheInput } from "./fiche-repository";

/** Internal transaction-bound port. The adapter binds tenant, actor and link ID.
 * No commit, external I/O, auto-publication, or implicit selection augmentation. */
export interface BundleProvisioningWriter {
  createLink(input: Omit<CreateChatLinkInput, "tokenHash" | "tokenEnc">): Promise<void>;
  createRecord(input: CreateFicheInput): Promise<string>;
  createFicheResource(input: {
    storageKey: string;
    mime: string;
    sizeBytes: number;
    sha256: string;
  }): Promise<void>;
  createTemplateParamAsset(input: {
    storageKey: string;
    mime: string;
    sizeBytes: number;
  }): Promise<string>;
  createConfig(input: ChatbotConfigInput): Promise<void>;
  publishBinding(templateId: string, input: unknown): Promise<void>;
}
