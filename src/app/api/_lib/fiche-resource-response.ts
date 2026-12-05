import type { StoredFile } from "@/application/ports/media-storage";
import { ficheResourceExtension } from "@/domain/fiche-resource";
import {
  isCustomFileExtension,
  isFileMime,
  nativeMediaKind,
  OPAQUE_FILE_MIME,
} from "@/domain/file-formats";
import { resourceContentSecurityPolicy } from "./resource-content-security";

/** Pas de HTML/SVG exécutables ; les documents sont proposés au téléchargement. */
export function ficheResourceResponse(
  file: StoredFile,
  range: string | null,
  signedPublic = false,
): Response {
  // Même si un appelant futur omet le contrôle du registre, ne jamais servir un MIME actif.
  const mime = isFileMime(file.contentType) ? file.contentType : OPAQUE_FILE_MIME;
  const inline = nativeMediaKind(mime) !== null;
  const extension =
    mime === OPAQUE_FILE_MIME &&
    file.customExtension !== undefined &&
    isCustomFileExtension(file.customExtension)
      ? file.customExtension
      : ficheResourceExtension(mime);
  const headers = new Headers({
    "Content-Type": mime,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": resourceContentSecurityPolicy(mime, inline),
    "Content-Disposition": inline
      ? "inline"
      : `attachment; filename="document.${extension ?? "bin"}"`,
    "Accept-Ranges": "bytes",
  });
  if (signedPublic) {
    // GET par capacité signée (pas de cookie), y compris depuis une iframe à origine opaque.
    headers.set("Access-Control-Allow-Origin", "*");
    headers.set(
      "Access-Control-Expose-Headers",
      "Content-Disposition, Content-Range, Accept-Ranges",
    );
    headers.set("Cross-Origin-Resource-Policy", "cross-origin");
  }
  const size = file.data.byteLength;
  if (range !== null) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    const invalid = () => {
      headers.set("Content-Range", `bytes */${size}`);
      return new Response(null, { status: 416, headers });
    };
    if (!match || (match[1] === "" && match[2] === "")) return invalid();
    if ([match[1], match[2]].some((part) => part !== "" && !Number.isSafeInteger(Number(part))))
      return invalid();
    const start = match[1] === "" ? Math.max(0, size - Number(match[2])) : Number(match[1]);
    const end =
      match[1] === "" || match[2] === "" ? size - 1 : Math.min(size - 1, Number(match[2]));
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start < 0 ||
      start >= size ||
      end < start
    )
      return invalid();
    headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
    headers.set("Content-Length", String(end - start + 1));
    return new Response(new Uint8Array(file.data.subarray(start, end + 1)), {
      status: 206,
      headers,
    });
  }
  headers.set("Content-Length", String(size));
  return new Response(new Uint8Array(file.data), { headers });
}
