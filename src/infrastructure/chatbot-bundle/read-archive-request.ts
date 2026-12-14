import { AppError, ForbiddenError, ValidationError } from "@/application/errors";
import { CHATBOT_ZIP_LIMITS } from "@/infrastructure/archive/chatbot-bundle-zip";

// Strict binary envelope: 4-byte BE metadata length, UTF-8 JSON, ZIP bytes.
// No base64, multipart parser or client-provided digest. Invoke only after
// authorization and acquisition of the shared bundle permit.
export const ARCHIVE_METADATA_LIMIT = 12 * 1024 * 1024;
const MAX_BODY = 4 + ARCHIVE_METADATA_LIMIT + CHATBOT_ZIP_LIMITS.compressed;

/** Explicitly disabled outside environments that opt in. Production deployments
 * must not set this flag until the durable recovery worker is qualified. */
export function assertArchiveImportEnabled(): void {
  if (process.env.BUNDLE_ARCHIVE_IMPORT_ENABLED !== "1")
    throw new AppError("Import archive non activé sur cette instance", 404);
}

export function assertArchiveRequestHeaders(request: Request): void {
  const site = request.headers.get("sec-fetch-site");
  if (
    site === "cross-site" ||
    site === "same-site" ||
    request.headers.get("x-onir-bundle-archive") !== "1"
  )
    throw new ForbiddenError();
  if (request.headers.get("content-type")?.trim().toLowerCase() !== "application/octet-stream")
    throw new ValidationError("Transport archive invalide");
  const encoding = request.headers.get("content-encoding");
  if (encoding !== null && encoding.toLowerCase() !== "identity")
    throw new ValidationError("Encodage archive non accepté");
  const length = request.headers.get("content-length");
  if (length !== null) {
    if (!/^\d+$/.test(length) || !Number.isSafeInteger(Number(length)))
      throw new ValidationError("Taille de requête invalide");
    if (Number(length) > MAX_BODY) throw new AppError("Archive trop volumineuse", 413);
  }
}

export async function readArchiveRequest(request: Request, metadataLimit = ARCHIVE_METADATA_LIMIT) {
  assertArchiveRequestHeaders(request);
  if (
    !Number.isSafeInteger(metadataLimit) ||
    metadataLimit < 1 ||
    metadataLimit > ARCHIVE_METADATA_LIMIT
  )
    throw new Error("Invalid server metadata limit");
  const reader = request.body?.getReader();
  if (!reader) throw new ValidationError("Archive requise");
  const header = Buffer.alloc(4);
  let headerRead = 0;
  let metadata: Buffer | undefined;
  let metadataRead = 0;
  let zipBytes = 0;
  let total = 0;
  const chunks: Buffer[] = [];
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    void reader.cancel().catch(() => undefined);
  }, 60_000);
  try {
    for (;;) {
      const part = await reader.read();
      if (timedOut) throw new AppError("Lecture archive expirée", 408);
      if (part.done) break;
      const bytes = part.value;
      total += bytes.byteLength;
      if (total > 4 + metadataLimit + CHATBOT_ZIP_LIMITS.compressed)
        throw new AppError("Archive trop volumineuse", 413);
      let offset = 0;
      if (headerRead < 4) {
        const count = Math.min(4 - headerRead, bytes.length);
        header.set(bytes.subarray(0, count), headerRead);
        headerRead += count;
        offset += count;
        if (headerRead < 4) continue;
        const size = header.readUInt32BE(0);
        if (size < 1 || size > metadataLimit) throw new ValidationError("Métadonnées hors limites");
        metadata = Buffer.alloc(size);
      }
      if (!metadata) throw new ValidationError();
      if (metadataRead < metadata.length) {
        const count = Math.min(metadata.length - metadataRead, bytes.length - offset);
        metadata.set(bytes.subarray(offset, offset + count), metadataRead);
        metadataRead += count;
        offset += count;
      }
      if (offset < bytes.length) {
        zipBytes += bytes.length - offset;
        if (zipBytes > CHATBOT_ZIP_LIMITS.compressed)
          throw new AppError("Archive trop volumineuse", 413);
        // Copy only the ZIP portion. Do not retain upstream slabs or unlimited tiny chunks.
        // The number of chunks is bounded as well as the total byte count.
        if (chunks.length >= 16384) throw new ValidationError("Transport trop fragmenté");
        chunks.push(Buffer.from(bytes.subarray(offset)));
      }
    }
    if (!metadata || metadataRead !== metadata.length || zipBytes < 22)
      throw new ValidationError("Archive incomplète");
    const declared = request.headers.get("content-length");
    if (declared !== null && Number(declared) !== total)
      throw new ValidationError("Taille incohérente");
    const parsed: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(metadata));
    if (
      parsed === null ||
      typeof parsed !== "object" ||
      Array.isArray(parsed) ||
      Object.hasOwn(parsed, "bundle")
    )
      throw new ValidationError("Métadonnées archive invalides");
    return {
      metadata: parsed as Record<string, unknown>,
      archive: Buffer.concat(chunks, zipBytes),
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new ValidationError("Transport archive invalide");
  } finally {
    clearTimeout(timer);
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
