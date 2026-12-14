import { ValidationError } from "@/application/errors";
import { isExternalSourceUrl } from "@/domain/conversation-sources";
import { dataFileConstraints, fileUploadConstraintError } from "@/domain/data-file-constraints";
import type { TemplateDefinition, TemplateField } from "@/domain/entities/chat-template";
import { ficheResourceExtension, ficheResourceForField } from "@/domain/fiche-resource";
import { rejectKnownLocalResource } from "./export-presentation-assets";

export type VerifiedRecordAsset = {
  organizationId: string;
  key: string;
  mime: string;
  sizeBytes: number;
  sha256: string;
  customExtension?: string;
};
export type RecordAssetReader = {
  readVerified(org: string, key: string, maxBytes: number): Promise<VerifiedRecordAsset | null>;
};
export type PortableRecordAsset = Omit<VerifiedRecordAsset, "organizationId" | "key"> & {
  ref: string;
  kind: "fiche_resource";
  fileName: string;
};
const MAX_TOTAL_BYTES = 64 * 1024 * 1024;
function unavailable(): never {
  throw new ValidationError("Ressource de fiche absente, non autorisée ou non portable");
}

/** One registry per export. Only invoke on typed file/image fields of an eligible
 * record. Never fetch external URLs or follow references from arbitrary text. */
export function recordAssetProjection(org: string, reader?: RecordAssetReader) {
  const registry = new Map<string, PortableRecordAsset>();
  let total = 0;
  async function value(raw: unknown, field: TemplateField, definition: TemplateDefinition) {
    if (typeof raw !== "string") return unavailable();
    if (raw.trim() === "") return { portable: raw, validation: raw };
    const resource = ficheResourceForField(raw, org, field.type);
    if (resource === null) {
      rejectKnownLocalResource(raw);
      if (!isExternalSourceUrl(raw)) return unavailable();
      if (
        /orgs\/[0-9a-f-]+\/|onir-resource(?:-v2)?:|[?&](?:x-amz-credential|x-amz-security-token|x-goog-credential)=/i.test(
          raw,
        )
      )
        return unavailable();
      return { portable: raw, validation: raw };
    }
    // Historical image keys share the old attachment namespace: do not attest
    // their provenance from the key alone. Explicit migration is required.
    if (resource.legacy || reader === undefined) return unavailable();
    const constraints = dataFileConstraints(field, definition.key === "photos");
    if (fileUploadConstraintError(constraints, resource.mime, 1, resource.customExtension) !== null)
      return unavailable();
    let asset = registry.get(resource.key);
    if (asset === undefined) {
      if (registry.size >= 100 || total >= MAX_TOTAL_BYTES) return unavailable();
      const row = await reader.readVerified(
        org,
        resource.key,
        Math.min(constraints.maxBytes, MAX_TOTAL_BYTES - total),
      );
      if (
        row === null ||
        row.organizationId !== org ||
        row.key !== resource.key ||
        row.mime !== resource.mime ||
        row.customExtension !== resource.customExtension ||
        !/^[a-f0-9]{64}$/.test(row.sha256) ||
        fileUploadConstraintError(constraints, row.mime, row.sizeBytes, row.customExtension) !==
          null ||
        total + row.sizeBytes > MAX_TOTAL_BYTES
      )
        return unavailable();
      const extension = ficheResourceExtension(row.mime, row.customExtension);
      if (extension === undefined) return unavailable();
      const ref = `asset-record-${registry.size + 1}`;
      asset = {
        ref,
        kind: "fiche_resource",
        fileName: `${ref}.${row.customExtension ?? extension}`,
        mime: row.mime,
        sizeBytes: row.sizeBytes,
        sha256: row.sha256,
        ...(row.customExtension === undefined ? {} : { customExtension: row.customExtension }),
      };
      registry.set(resource.key, asset);
      total += row.sizeBytes;
    }
    // Recheck constraints on every use, including deduplicated assets.
    if (
      fileUploadConstraintError(constraints, asset.mime, asset.sizeBytes, asset.customExtension) !==
      null
    )
      return unavailable();
    return {
      portable: { $asset: asset.ref },
      validation: `https://example.invalid/asset/${asset.ref}`,
    };
  }
  return { value, assets: () => [...registry.values()] };
}
