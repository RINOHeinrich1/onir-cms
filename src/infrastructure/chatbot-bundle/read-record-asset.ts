import { createHash } from "node:crypto";
import type { RecordAssetReader } from "@/application/use-cases/chatbot-bundle/export-record-assets";
import { readFicheResource } from "@/application/use-cases/fiches/resources/read-fiche-resource";
import { ficheResourceKeyInfo } from "@/domain/fiche-resource";

/** Reuse the native registry + storage checks, with an additional read budget.
 * The registry must be bound to the authorized read snapshot by B02.D. */
export function recordAssetReader(
  deps: Parameters<typeof readFicheResource>[0],
  capture?: (sha256: string, data: Buffer) => void,
): RecordAssetReader {
  return {
    async readVerified(org, key, maxBytes) {
      const info = ficheResourceKeyInfo(key);
      if (
        info === null ||
        info.legacy ||
        info.organizationId !== org ||
        !Number.isSafeInteger(maxBytes) ||
        maxBytes <= 0
      )
        return null;
      const file = await readFicheResource(
        {
          storage: deps.storage,
          registry: {
            async find(organizationId, resourceKey) {
              const row = await deps.registry.find(organizationId, resourceKey);
              return row !== null &&
                Number.isSafeInteger(row.sizeBytes) &&
                row.sizeBytes > 0 &&
                row.sizeBytes <= maxBytes
                ? row
                : null;
            },
          },
        },
        org,
        key,
      );
      if (file === null || file.data.byteLength < 1 || file.data.byteLength > maxBytes) return null;
      const sha256 = createHash("sha256").update(file.data).digest("hex");
      capture?.(sha256, file.data);
      return {
        organizationId: org,
        key,
        mime: file.contentType,
        sizeBytes: file.data.byteLength,
        sha256,
        ...(info.customExtension === undefined ? {} : { customExtension: info.customExtension }),
      };
    },
  };
}
