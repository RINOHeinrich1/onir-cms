import type { FicheCollecte, FicheCollecteInput } from "@/domain/entities/fiche-collecte";
import type { FicheRetrievalConfig } from "@/domain/fiche-retrieval";

export const FICHE_MODEL_BUNDLE_FORMAT = "onir.fiche-model-bundle";
export const FICHE_MODEL_BUNDLE_VERSION = 1;

export type ExportedFicheModel = FicheCollecteInput & {
  retrieval?: FicheRetrievalConfig;
  defaultScopeMode?: "global" | "none";
};

export type FicheModelBundle = {
  format: typeof FICHE_MODEL_BUNDLE_FORMAT;
  formatVersion: typeof FICHE_MODEL_BUNDLE_VERSION;
  exportedAt: string;
  rootKey: string;
  models: ExportedFicheModel[];
  warnings?: string[];
};

export function exportedModel(fiche: FicheCollecte): ExportedFicheModel {
  return {
    key: fiche.key,
    label: fiche.label,
    description: fiche.description,
    intent: fiche.intent,
    fields: fiche.fields,
    statuses: fiche.statuses,
    renderTemplate: fiche.renderTemplate,
    instructions: fiche.instructions,
    ...(fiche.retrieval === undefined ? {} : { retrieval: fiche.retrieval }),
    defaultScopeMode:
      fiche.defaultScopeMode === "none" ||
      fiche.defaultScopeMode === "restricted" ||
      fiche.scopeMode === "restricted"
        ? "none"
        : "global",
  };
}
