/** Registre des formats binaires admis pour les fiches et la collecte.
 * Les canaux gardent leurs autorisations, quotas et espaces de stockage propres.
 */
export const FILE_MAX_BYTES = 10 * 1024 * 1024;
export const FILE_FORMATS = {
  "image/jpeg": { extension: "jpg", group: "image", label: "JPEG" },
  "image/png": { extension: "png", group: "image", label: "PNG" },
  "image/webp": { extension: "webp", group: "image", label: "WebP" },
  "application/pdf": { extension: "pdf", group: "document", label: "PDF" },
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": {
    extension: "docx",
    group: "document",
    label: "Word (DOCX)",
  },
  "text/plain": { extension: "txt", group: "document", label: "Texte UTF-8" },
  "image/gif": { extension: "gif", group: "image", label: "GIF" },
  "image/avif": { extension: "avif", group: "image", label: "AVIF" },
  "audio/mpeg": { extension: "mp3", group: "audio", label: "MP3" },
  "audio/wav": { extension: "wav", group: "audio", label: "WAV" },
  "audio/ogg": { extension: "ogg", group: "audio", label: "Ogg" },
  "video/mp4": { extension: "mp4", group: "video", label: "MP4" },
  "video/webm": { extension: "webm", group: "video", label: "WebM" },
} as const;
export type FileMime = keyof typeof FILE_FORMATS;
export type FileFormatGroup = (typeof FILE_FORMATS)[FileMime]["group"];
export const FILE_MIMES = Object.keys(FILE_FORMATS) as FileMime[];
export function isFileMime(value: string): value is FileMime {
  return Object.hasOwn(FILE_FORMATS, value);
}
export function fileMimesForGroup(group: FileFormatGroup): FileMime[] {
  return FILE_MIMES.filter((mime) => FILE_FORMATS[mime].group === group);
}
export function fileMimeForExtension(extension: string): FileMime | undefined {
  if (extension === "jpeg") return "image/jpeg";
  return FILE_MIMES.find((mime) => FILE_FORMATS[mime].extension === extension);
}

/** Capacité native de transport multimédia, pas une contrainte de rendu des templates. */
export function nativeMediaKind(mime: string): "image" | "audio" | "video" | null {
  if (!isFileMime(mime)) return null;
  const group = FILE_FORMATS[mime].group;
  return group === "document" ? null : group;
}

/** Métadonnée non attestée : le format interne reste opaque au CMS. */
export const OPAQUE_FILE_MIME = "application/octet-stream" as const;
export function isCustomFileExtension(value: string): boolean {
  return /^[a-z0-9]{1,16}$/.test(value) && fileMimeForExtension(value) === undefined;
}
export function customFileExtensionFromName(name: string): string | undefined {
  const extension = name
    .split(/[\\/]/)
    .at(-1)
    ?.match(/\.([a-zA-Z0-9]{1,16})$/)?.[1]
    ?.toLowerCase();
  return extension !== undefined && isCustomFileExtension(extension) ? extension : undefined;
}
export function customFileExtensionAllowed(extension: string, allowlist: string): boolean {
  return (
    isCustomFileExtension(extension) &&
    allowlist.split(",").some((entry) => entry.trim().toLowerCase() === extension)
  );
}
