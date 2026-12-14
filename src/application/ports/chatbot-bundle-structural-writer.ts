import type { ConfidentialiteInput } from "@/domain/entities/confidentialite";
import type { FicheCollecte, FicheCollecteInput } from "@/domain/entities/fiche-collecte";
import type { FicheRetrievalConfig } from "@/domain/fiche-retrieval";
import type { PlannedTemplate } from "./chatbot-bundle-template-plan";

export type BundleModelCreation = {
  input: FicheCollecteInput;
  retrieval: FicheRetrievalConfig | undefined;
  version: number;
  futureLinkId: string;
  defaultScopeMode: "restricted" | "none";
};

/** Internal transaction-bound port. No pool, commit, cache or external I/O.
 * The adapter binds tenant and actor once and permits historical writes only
 * against a model created by this very writer. */
export type PreparedTemplateFile = {
  path: string;
  key: string;
  mime: string;
  sizeBytes: number;
  sha256: string;
};
export interface BundleStructuralWriter {
  createPlannedTemplate?(
    plan: PlannedTemplate,
    files: readonly PreparedTemplateFile[],
  ): Promise<{ templateId: string; versionId: string; version: string }>;
  createModel(entry: BundleModelCreation): Promise<FicheCollecte>;
  createHistoricalVersion(
    modelId: string,
    version: number,
    input: FicheCollecteInput,
  ): Promise<void>;
  createPrivacy(input: ConfidentialiteInput): Promise<string>;
  lockModel(id: string): Promise<void>;
  extendModelAcl?(modelId: string, linkId: string): Promise<void>;
  lockVersion(modelId: string, version: number): Promise<void>;
  lockPrivacy(id: string): Promise<void>;
  lockTemplate(templateId: string, versionId: string): Promise<void>;
}
