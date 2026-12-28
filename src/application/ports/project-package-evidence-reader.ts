import type { ImportedCatalogVersion } from "@/domain/project-template-catalog";

/** Native package bytes checked through tenant-authorized catalog identity.
 * No storage key, file path, byte buffer or local identity in public output. */
export type ProjectPackageEvidence = {
  manifestSha256: string;
  contentDigest: string;
};
export type ProjectPackageEvidenceReader = (
  organizationId: string,
  row: ImportedCatalogVersion,
) => Promise<ProjectPackageEvidence | null>;
