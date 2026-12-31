import { ValidationError } from "@/application/errors";
import type { MediaStorage } from "@/application/ports/media-storage";
import type { ProjectPackageEvidenceReader } from "@/application/ports/project-package-evidence-reader";
import type { VisualTemplateRepository } from "@/application/ports/visual-template-repository";
import { permitsProjectTemplateUse } from "@/domain/project-template-catalog";
import { readBundleTemplateZip } from "@/infrastructure/archive/chatbot-bundle-zip";
import { templatePackageReader } from "@/infrastructure/chatbot-bundle/read-template-package";
import {
  packageInventoryDigest,
  packageManifestDigest,
  verifyIncomingTemplatePackage,
} from "@/infrastructure/chatbot-bundle/verify-template-package";

/** Raw manifest serialization and ZIP compression may differ. The exact
 * normalized manifest digest and all other entry paths/sizes/hashes must match. */
export function contentDigest(files: ReadonlyMap<string, Buffer>) {
  return packageInventoryDigest(
    new Map([...files].filter(([p]) => p !== "onirtech.template.json")),
  );
}

export function inspectIncomingProjectPackage(
  bytes: Buffer,
  identity: Parameters<typeof verifyIncomingTemplatePackage>[1],
) {
  const inspected = verifyIncomingTemplatePackage(bytes, identity);
  return {
    manifestSha256: packageManifestDigest(inspected.sourceManifest),
    contentDigest: contentDigest(inspected.files),
  };
}

export function projectPackageEvidenceReader(
  repo: Pick<
    VisualTemplateRepository,
    "findAssignedById" | "findByIdForOrganization" | "findVersionForOrganization" | "listAssets"
  >,
  storage: Pick<MediaStorage, "read">,
): ProjectPackageEvidenceReader {
  return async (org, row) => {
    if (
      (row.ownerOrganizationId !== null && row.ownerOrganizationId !== org) ||
      row.templateDisabled ||
      row.versionDisabled ||
      !permitsProjectTemplateUse(row.healthStatus)
    )
      return null;
    // Available catalogue versions can be inspected without assignment; the
    // caller has already checked install permission and exact catalogue scope.
    // Reuse the native package byte checker, not public asset/frame routes.
    let digest: string | undefined;
    const native = templatePackageReader(
      {
        findAssignedById: async (o, id) => {
          if (o !== org || id !== row.templateId) return null;
          return row.assigned ? repo.findAssignedById(o, id) : repo.findByIdForOrganization(o, id);
        },
        findVersionForOrganization: async (o, id, v) => {
          if (o !== org || id !== row.templateId || v !== row.version) return null;
          const version = await repo.findVersionForOrganization(o, id, v);
          return version?.id === row.versionId &&
            permitsProjectTemplateUse(version.healthStatus) &&
            packageManifestDigest(version.manifest) === row.manifestSha256 &&
            version.integrity === row.integrity
            ? version
            : null;
        },
        listAssets: (versionId) =>
          versionId === row.versionId ? repo.listAssets(versionId) : Promise.resolve([]),
      },
      storage,
      (_hash, bytes) => {
        digest = contentDigest(readBundleTemplateZip(bytes));
      },
    );
    try {
      const evidence = await native.readVerified(org, row.templateId, row.version);
      return digest && evidence.manifestSha256 === row.manifestSha256
        ? { manifestSha256: evidence.manifestSha256, contentDigest: digest }
        : null;
    } catch (error) {
      // Only a native invalid/missing package is a candidate failure. A DB
      // or storage service error must not be silently interpreted as absence.
      if (error instanceof ValidationError) return null;
      throw error;
    }
  };
}
