import type { TemplateManifest } from "@/domain/entities/visual-template";

/** No database IDs: the real mapping is created only by the commit writer. */
export type PlannedTemplate = {
  ref: string;
  packageAssetRef: string;
  manifest: TemplateManifest;
  sourceManifestSha256: string;
  inventoryDigest: string;
  files: { path: string; mime: string; sizeBytes: number; sha256: string }[];
};
