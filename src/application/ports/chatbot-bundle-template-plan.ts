import type { TemplateManifest } from "@/domain/entities/visual-template";

/** No database IDs: the real mapping is created only by the commit writer. */
export type PlannedTemplate = {
  ref: string;
  packageAssetRef: string;
  /** Original verified identity and digest; never overwritten by an alias. */
  sourceKey: string;
  sourceManifestSha256: string;
  /** Local identity used for the private template row and its manifest. */
  manifest: TemplateManifest;
  inventoryDigest: string;
  files: { path: string; mime: string; sizeBytes: number; sha256: string }[];
};
