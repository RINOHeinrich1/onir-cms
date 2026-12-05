/** Formats binaires restituables par le backend, indépendamment du moteur IA. */
import { detectFileMime } from "@/domain/file-format-inspection";
import {
  FILE_FORMATS,
  FILE_MAX_BYTES,
  FILE_MIMES,
  type FileMime,
  fileMimeForExtension,
  isCustomFileExtension,
  isFileMime,
  OPAQUE_FILE_MIME,
} from "@/domain/file-formats";
export const FICHE_RESOURCE_MAX_BYTES = FILE_MAX_BYTES;
export type FicheResourceMime = FileMime | typeof OPAQUE_FILE_MIME;
export const FICHE_RESOURCE_MIMES = FILE_MIMES;
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const RESOURCE_KEY = new RegExp(
  `^orgs/(${UUID})/fiche-resources/${UUID}\\.([a-z0-9]+|opaque-[a-z0-9]{1,16})$`,
);
const LEGACY_KEY = new RegExp(`^orgs/(${UUID})/${UUID}\\.([a-z0-9]+)$`);

export function ficheResourceExtension(mime: string, customExtension?: string): string | undefined {
  if (customExtension !== undefined)
    return mime === OPAQUE_FILE_MIME && isCustomFileExtension(customExtension)
      ? `opaque-${customExtension}`
      : undefined;
  return isFileMime(mime) ? FILE_FORMATS[mime].extension : undefined;
}

/** Les pièces de conversation et les ressources de fiches ne partagent pas un espace de clés. */
export function ficheResourceKeyInfo(key: string): {
  organizationId: string;
  mime: FicheResourceMime;
  legacy: boolean;
  customExtension?: string;
} | null {
  const current = RESOURCE_KEY.exec(key);
  const match = current ?? LEGACY_KEY.exec(key);
  if (match?.[1] === undefined || match[2] === undefined) return null;
  if (current !== null && match[2].startsWith("opaque-")) {
    const customExtension = match[2].slice(7);
    return isCustomFileExtension(customExtension)
      ? { organizationId: match[1], mime: OPAQUE_FILE_MIME, legacy: false, customExtension }
      : null;
  }
  const mime = fileMimeForExtension(match[2]);
  if (mime === undefined || (current === null && !mime.startsWith("image/"))) return null;
  return { organizationId: match[1], mime, legacy: current === null };
}

export function isNewFicheResourceKey(key: string): boolean {
  return ficheResourceKeyInfo(key)?.legacy === false;
}

export function ficheResourceForField(
  raw: unknown,
  organizationId: string,
  type: string,
): { key: string; mime: FicheResourceMime; legacy: boolean; customExtension?: string } | null {
  if (typeof raw !== "string" || (type !== "image" && type !== "file")) return null;
  let key = raw;
  if (raw.startsWith("/api/fiches/photo?") || raw.startsWith("/api/fiches/resource?")) {
    key = new URL(raw, "https://onir.invalid").searchParams.get("key") ?? "";
  }
  const info = ficheResourceKeyInfo(key);
  if (
    info === null ||
    info.organizationId !== organizationId ||
    (type === "image" && !info.mime.startsWith("image/"))
  )
    return null;
  return {
    key,
    mime: info.mime,
    legacy: info.legacy,
    ...(info.customExtension === undefined ? {} : { customExtension: info.customExtension }),
  };
}

/** Indice de format, pas une analyse antivirus ni une validation complète du conteneur. */
export function hasFicheResourceSignature(data: Uint8Array, mime: string): boolean {
  return data.byteLength > 0 && detectFileMime(data) === mime;
}
