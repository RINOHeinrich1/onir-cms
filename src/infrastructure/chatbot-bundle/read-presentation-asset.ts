import { createHash } from "node:crypto";
import type { Pool } from "pg";
import type { MediaStorage } from "@/application/ports/media-storage";
import type { PresentationAssetReader } from "@/application/use-cases/chatbot-bundle/export-presentation-assets";
import {
  TEMPLATE_PARAM_IMAGE_MAX_BYTES,
  TEMPLATE_PARAM_IMAGE_MIME_TYPES,
} from "@/application/use-cases/template-params/manage-template-param-assets";
import { detectAttachmentMime } from "@/domain/attachment-inspection";

/** B02.D supplies the query executor of its authorized DB snapshot. Only a
 * tenant-scoped metadata lookup can reach storage, never a URL or caller key. */
export function presentationAssetReader(
  db: Pick<Pool, "query">,
  storage: Pick<MediaStorage, "read">,
  capture?: (sha256: string, data: Buffer) => void,
): PresentationAssetReader {
  return {
    async readVerified(organizationId, id) {
      const { rows } = await db.query<{
        id: string;
        organization_id: string;
        storage_key: string;
        mime: string;
        size_bytes: number;
      }>(
        `SELECT id, organization_id, storage_key, mime, size_bytes FROM template_param_assets WHERE organization_id = $1 AND id = $2`,
        [organizationId, id],
      );
      const row = rows[0];
      if (
        row === undefined ||
        row.organization_id !== organizationId ||
        row.id !== id ||
        !Number.isSafeInteger(row.size_bytes) ||
        row.size_bytes < 1 ||
        row.size_bytes > TEMPLATE_PARAM_IMAGE_MAX_BYTES ||
        !row.storage_key.startsWith(`orgs/${organizationId}/`) ||
        row.storage_key.split("/").length !== 3 ||
        row.storage_key.includes("\\") ||
        row.storage_key.split("/").some((part) => part === ".." || part === ".")
      )
        return null;
      const file = await storage.read(row.storage_key);
      if (file === null || file.data.byteLength !== row.size_bytes) return null;
      const mime = detectAttachmentMime(file.data);
      if (
        mime === null ||
        mime !== row.mime ||
        mime !== file.contentType ||
        !TEMPLATE_PARAM_IMAGE_MIME_TYPES.includes(mime)
      )
        return null;
      const sha256 = createHash("sha256").update(file.data).digest("hex");
      capture?.(sha256, file.data);
      return {
        id,
        organizationId,
        mime,
        sizeBytes: file.data.byteLength,
        sha256,
      };
    },
  };
}
