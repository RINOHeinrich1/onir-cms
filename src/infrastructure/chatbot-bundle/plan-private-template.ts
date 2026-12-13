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
  reserved: ReadonlySet<string> = new Set(),
): Promise<PlannedTemplate | null> {
  if (!dependency.packageAssetRef || !dependency.manifestSha256) return null;
  if ((await templates.countOwnedByOrganization(org)) + reserved.size >= MAX_OWNER_TEMPLATES)
    return null;
  const sourceOccupied =
    (await templates.findPlatformByKey(dependency.key)) !== null ||
    (await templates.findByKeyForOrganization(org, dependency.key)) !== null;
  let localKey = dependency.key;
  if (sourceOccupied) {
    const suffix = dependency.manifestSha256.slice(0, 8);
    localKey = `${dependency.key}-${suffix}`.slice(0, 80);
    for (let n = 2; n < 100; n++) {
      if (
        (await templates.findPlatformByKey(localKey)) === null &&
        (await templates.findByKeyForOrganization(org, localKey)) === null
      )
        break;
      localKey = `${dependency.key}-${suffix}-${n}`.slice(0, 80);
    }
  }
  if (isReservedTemplateKey(localKey) || reserved.has(localKey)) return null;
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
      sourceKey: dependency.key,
      sourceManifestSha256: packageManifestDigest(verified.sourceManifest),
      manifest: { ...verified.iframeManifest, id: localKey },
      inventoryDigest: verified.inventoryDigest,
      files,
    };
  } catch (error) {
    if (error instanceof ValidationError) return null;
    throw error;
  }
}
