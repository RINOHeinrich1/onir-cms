/** Contraintes déclaratives communes aux deux canaux ; aucune dépendance aux pièces jointes. */
import {
  FILE_MAX_BYTES,
  type FileMime,
  isCustomFileExtension,
  isFileMime,
} from "@/domain/file-formats";

export const DEFAULT_FILE_ACCEPT: FileMime[] = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
];

export const FILE_MAX_FILES = 5;

export type FileFieldConstraints = {
  accept: FileMime[];
  /** Extensions opaques explicitement autorisées en alimentation interne uniquement. */
  customExtensions?: string[];
  /** Nombre maximal de fichiers pour ce champ (1..5). */
  maxFiles: number;
  /** Taille maximale par fichier, en octets (1..10 Mio). */
  maxBytes: number;
};

export const DEFAULT_FILE_CONSTRAINTS: FileFieldConstraints = {
  accept: DEFAULT_FILE_ACCEPT,
  maxFiles: 1,
  maxBytes: FILE_MAX_BYTES,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export type FileConstraintsValidation =
  | { ok: true; value: FileFieldConstraints }
  | { ok: false; error: string };

/** Valide/normalise les contraintes d'un champ `file` (données JSON du modèle). */
export function normalizeFileConstraints(input: unknown): FileConstraintsValidation {
  const source = isRecord(input) ? input : {};
  const acceptRaw = Array.isArray(source.accept) ? source.accept : [];
  const accept: FileMime[] = [];
  const seen = new Set<string>();
  for (const entry of acceptRaw) {
    if (typeof entry !== "string" || !isFileMime(entry)) {
      return { ok: false, error: "Type MIME de fichier non pris en charge" };
    }
    if (seen.has(entry)) continue;
    seen.add(entry);
    accept.push(entry);
  }
  const customRaw = source.customExtensions === undefined ? [] : source.customExtensions;
  if (!Array.isArray(customRaw) || customRaw.length > 30)
    return { ok: false, error: "Extensions personnalisées invalides (30 maximum)" };
  const customExtensions: string[] = [];
  for (const entry of customRaw) {
    if (typeof entry !== "string") return { ok: false, error: "Extension personnalisée invalide" };
    const extension = entry.trim().toLowerCase().replace(/^\./, "");
    if (!isCustomFileExtension(extension))
      return { ok: false, error: `Extension personnalisée invalide ou déjà native : ${extension}` };
    if (!customExtensions.includes(extension)) customExtensions.push(extension);
  }
  if (accept.length === 0 && customExtensions.length === 0) {
    return { ok: false, error: "Au moins un format de fichier est requis" };
  }

  const maxFiles =
    typeof source.maxFiles === "number" && Number.isInteger(source.maxFiles) ? source.maxFiles : 1;
  if (maxFiles < 1 || maxFiles > FILE_MAX_FILES) {
    return { ok: false, error: `Nombre de fichiers entre 1 et ${FILE_MAX_FILES}` };
  }

  const maxBytes =
    typeof source.maxBytes === "number" && Number.isInteger(source.maxBytes)
      ? source.maxBytes
      : FILE_MAX_BYTES;
  if (maxBytes < 1 || maxBytes > FILE_MAX_BYTES) {
    return {
      ok: false,
      error: `Taille maximale par fichier entre 1 octet et ${FILE_MAX_BYTES}`,
    };
  }

  return {
    ok: true,
    value: {
      accept,
      maxFiles,
      maxBytes,
      ...(customExtensions.length === 0 ? {} : { customExtensions }),
    },
  };
}

export function fileFieldAccepts(
  constraints: Pick<FileFieldConstraints, "accept">,
  mime: string,
): boolean {
  return constraints.accept.includes(mime as FileMime);
}

/** Nombre maximal de fichiers total pour un champ (borné). */
export function clampMaxFiles(value: number): number {
  return Math.max(1, Math.min(value, FILE_MAX_FILES));
}

export function dataFileValues(value: unknown): string[] {
  return (Array.isArray(value) ? value : [value])
    .filter((entry): entry is string => typeof entry === "string" && entry.trim() !== "")
    .map((entry) => entry.trim());
}
