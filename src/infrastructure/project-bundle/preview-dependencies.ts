import { searchV2PilotEnabled } from "@/application/use-cases/chat/search-v2-turn";
import type { ProjectPreviewDependencies } from "@/application/use-cases/project-bundle/preview-resolution";
import { withBundleReadSnapshot } from "@/infrastructure/chatbot-bundle/read-snapshot";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { getPool } from "@/infrastructure/db/pool";
import { pgProjectAccessPreviewReader } from "@/infrastructure/db/project-access-preview-reader";
import { pgProjectBindingPreviewReader } from "@/infrastructure/db/project-binding-preview-reader";
import { pgProjectOperationalPreviewReader } from "@/infrastructure/db/project-operational-preview-reader";
import { pgProjectTemplateCatalogReader } from "@/infrastructure/db/project-template-catalog-repository";
import { pgVisualTemplateRepository } from "@/infrastructure/db/visual-template-repository";
import { mediaStorage } from "@/infrastructure/storage";
import { projectPackageEvidenceReader } from "./package-evidence";
import { parseProjectBundle } from "./parse-project-bundle";

/** Single read-only composition for both the C2 preview and C3-A draft.
 * No provisioner, storage, IA client or credential reader exposed. */
export function projectPreviewDependencies(
  observeOperationalEvidence = false,
): ProjectPreviewDependencies {
  return {
    parse: parseProjectBundle,
    observeOperationalEvidence,
    chatViewsEnabled: process.env.ONIR_BUSINESS_VIEW_CHAT === "true",
    customFileExtensions: process.env.ONIR_CUSTOM_FILE_EXTENSIONS ?? "",
    ownershipEnabled: process.env.ONIR_FICHE_OWNERSHIP === "true",
    searchPilotEnabled: (org) =>
      searchV2PilotEnabled(
        org,
        process.env.ONIR_SEARCH_V2_ENABLED,
        process.env.ONIR_SEARCH_V2_ORGANIZATIONS,
      ),
    snapshot: (org, read) =>
      withBundleReadSnapshot(getPool(), org, (db) =>
        read({
          catalogue: pgProjectTemplateCatalogReader(db),
          access: pgProjectAccessPreviewReader(db),
          bindings: pgProjectBindingPreviewReader(db),
          operational: pgProjectOperationalPreviewReader(db),
          ...(observeOperationalEvidence
            ? {
                packageEvidence: projectPackageEvidenceReader(pgVisualTemplateRepository(db), {
                  read: (key) => mediaStorage(org).read(key),
                }),
              }
            : {}),
          models: pgFicheCollecteRepository(db, { bypassCache: true }),
        }),
      ),
  };
}
