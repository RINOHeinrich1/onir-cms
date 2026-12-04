/** Formats binaires restituables par le backend, indépendamment du moteur IA. */
export const FICHE_RESOURCE_MAX_BYTES = 10 * 1024 * 1024;
const FORMATS = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
  "application/pdf": "pdf",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/ogg": "ogg",
  "video/mp4": "mp4",
  "video/webm": "webm",
} as const;
export type FicheResourceMime = keyof typeof FORMATS;
export const FICHE_RESOURCE_MIMES = Object.keys(FORMATS) as FicheResourceMime[];
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const RESOURCE_KEY = new RegExp(`^orgs/(${UUID})/fiche-resources/${UUID}\\.([a-z0-9]+)$`);
const LEGACY_KEY = new RegExp(`^orgs/(${UUID})/${UUID}\\.([a-z0-9]+)$`);

export function ficheResourceExtension(mime: string): string | undefined {
  return Object.hasOwn(FORMATS, mime) ? FORMATS[mime as FicheResourceMime] : undefined;
}

function mimeForExtension(ext: string): FicheResourceMime | undefined {
  if (ext === "jpeg") return "image/jpeg";
  return FICHE_RESOURCE_MIMES.find((mime) => FORMATS[mime] === ext);
}

/** Les pièces de conversation et les ressources de fiches ne partagent pas un espace de clés. */
export function ficheResourceKeyInfo(key: string): {
  organizationId: string;
  mime: FicheResourceMime;
  legacy: boolean;
} | null {
  const current = RESOURCE_KEY.exec(key);
  const match = current ?? LEGACY_KEY.exec(key);
  if (match?.[1] === undefined || match[2] === undefined) return null;
  const mime = mimeForExtension(match[2]);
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
): { key: string; mime: FicheResourceMime; legacy: boolean } | null {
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
  return { key, mime: info.mime, legacy: info.legacy };
}

/** Indice de format, pas une analyse antivirus ni une validation complète du conteneur. */
export function hasFicheResourceSignature(data: Uint8Array, mime: string): boolean {
  const ascii = (offset: number, value: string) =>
    [...value].every((char, index) => data[offset + index] === char.charCodeAt(0));
  switch (mime) {
    case "image/png":
      return data[0] === 137 && ascii(1, "PNG\r\n\x1a\n");
    case "image/jpeg":
      return data[0] === 255 && data[1] === 216 && data[2] === 255;
    case "image/gif":
      return ascii(0, "GIF87a") || ascii(0, "GIF89a");
    case "image/webp":
      return ascii(0, "RIFF") && ascii(8, "WEBP");
    case "image/avif":
      return ascii(4, "ftyp") && (ascii(8, "avif") || ascii(8, "avis"));
    case "application/pdf":
      return ascii(0, "%PDF-");
    case "audio/mpeg":
      return ascii(0, "ID3") || (data[0] === 255 && ((data[1] ?? 0) & 0xe0) === 0xe0);
    case "audio/wav":
      return ascii(0, "RIFF") && ascii(8, "WAVE");
    case "audio/ogg":
      return ascii(0, "OggS");
    case "video/mp4":
      return ascii(4, "ftyp") && !ascii(8, "avif") && !ascii(8, "avis");
    case "video/webm":
      return data[0] === 0x1a && data[1] === 0x45 && data[2] === 0xdf && data[3] === 0xa3;
    default:
      return false;
  }
}
