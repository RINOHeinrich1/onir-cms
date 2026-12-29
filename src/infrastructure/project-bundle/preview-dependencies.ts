import type { Pool } from "pg";
import { searchV2PilotEnabled } from "@/application/use-cases/chat/search-v2-turn";
import type {
  ProjectPreviewDependencies,
  ProjectPreviewReaders,
} from "@/application/use-cases/project-bundle/preview-resolution";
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

function projectPreviewReaders(
  db: Pick<Pool, "query" | "connect">,
  organizationId: string,
  observeOperationalEvidence: boolean,
): ProjectPreviewReaders {
  return {
    catalogue: pgProjectTemplateCatalogReader(db),
    access: pgProjectAccessPreviewReader(db),
    bindings: pgProjectBindingPreviewReader(db),
    operational: pgProjectOperationalPreviewReader(db),
    ...(observeOperationalEvidence
      ? {
          packageEvidence: projectPackageEvidenceReader(pgVisualTemplateRepository(db), {
            read: (key) => mediaStorage(organizationId).read(key),
          }),
        }
      : {}),
    models: pgFicheCollecteRepository(db, { bypassCache: true }),
  };
}

function commonDependencies(observeOperationalEvidence: boolean) {
  return {
    parse: parseProjectBundle,
    observeOperationalEvidence,
    chatViewsEnabled: process.env.ONIR_BUSINESS_VIEW_CHAT === "true",
    customFileExtensions: process.env.ONIR_CUSTOM_FILE_EXTENSIONS ?? "",
    ownershipEnabled: process.env.ONIR_FICHE_OWNERSHIP === "true",
    searchPilotEnabled: (org: string) =>
      searchV2PilotEnabled(
        org,
        process.env.ONIR_SEARCH_V2_ENABLED,
        process.env.ONIR_SEARCH_V2_ORGANIZATIONS,
      ),
  };
}

/** Single read-only composition for both the C2 preview and C3-A draft.
 * No provisioner, storage, IA client or credential reader exposed. */
export function projectPreviewDependencies(
  observeOperationalEvidence = false,
  pool: Pick<Pool, "connect"> = getPool(),
): ProjectPreviewDependencies {
  return {
    ...commonDependencies(observeOperationalEvidence),
    snapshot: (org, read) =>
      withBundleReadSnapshot(pool, org, (db) =>
        read(projectPreviewReaders(db, org, observeOperationalEvidence)),
      ),
  };
}

/** Transaction-bound readers for commit revalidation. The supplied db is the
 * caller's PoolClient wrapper; its connect() must throw, so no nested
 * transaction or second connection can be opened by repositories. */
export function projectPreviewDependenciesForTransaction(
  db: Pick<Pool, "query" | "connect">,
  organizationId: string,
  observeOperationalEvidence: boolean,
): ProjectPreviewDependencies {
  const readers = projectPreviewReaders(db, organizationId, observeOperationalEvidence);
  return {
    ...commonDependencies(observeOperationalEvidence),
    snapshot: async (requestedOrganizationId, read) => {
      if (requestedOrganizationId !== organizationId)
        throw new Error("Contexte organisationnel incohérent");
      return read(readers);
    },
  };
}
