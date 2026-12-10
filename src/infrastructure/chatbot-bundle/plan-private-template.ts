import { ValidationError } from "@/application/errors";
import type { PlannedTemplate } from "@/application/ports/chatbot-bundle-template-plan";
import type { VisualTemplateRepository } from "@/application/ports/visual-template-repository";
import type { TemplateDependency } from "@/application/use-cases/chatbot-bundle/inspect-structural-dependencies";
import { mimeByExtension } from "@/domain/entities/visual-template";
import { isReservedTemplateKey, MAX_OWNER_TEMPLATES } from "@/domain/template-keys";
import {
  packageManifestDigest,
  packageSha256Hex,
  verifyIncomingTemplatePackage,
} from "./verify-template-package";

/** One collision-free private package, in a read-only tenant snapshot. */
export async function planPrivateArchiveTemplate(
  templates: Pick<
    VisualTemplateRepository,
    "findPlatformByKey" | "findByKeyForOrganization" | "countOwnedByOrganization"
  >,
  org: string,
  dependency: TemplateDependency,
  bytes: Uint8Array,
): Promise<PlannedTemplate | null> {
  if (
    !dependency.packageAssetRef ||
    !dependency.manifestSha256 ||
    isReservedTemplateKey(dependency.key)
  )
    return null;
  if (
    (await templates.findPlatformByKey(dependency.key)) !== null ||
    (await templates.findByKeyForOrganization(org, dependency.key)) !== null ||
    (await templates.countOwnedByOrganization(org)) >= MAX_OWNER_TEMPLATES
  )
    return null;
  try {
    const verified = verifyIncomingTemplatePackage(Buffer.from(bytes), dependency);
    const files = [...verified.files]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([path, data]) => ({
        path,
        mime: mimeByExtension(path),
        sizeBytes: data.length,
        sha256: packageSha256Hex(data),
      }));
    if (
      files.length > 500 ||
      files.some((file) => file.sizeBytes < 1 || file.sizeBytes > 10 * 1024 * 1024)
    )
      return null;
    return {
      ref: dependency.ref,
      packageAssetRef: dependency.packageAssetRef,
      manifest: verified.iframeManifest,
      sourceManifestSha256: packageManifestDigest(verified.sourceManifest),
      inventoryDigest: verified.inventoryDigest,
      files,
    };
  } catch (error) {
    if (error instanceof ValidationError) return null;
    throw error;
  }
}
