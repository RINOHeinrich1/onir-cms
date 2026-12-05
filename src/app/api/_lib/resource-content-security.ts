import { nativeMediaKind } from "@/domain/file-formats";

/** Politique du document binaire, jamais celle de l'iframe du template. */
export function resourceContentSecurityPolicy(mime: string, inline: boolean): string {
  const kind = inline ? nativeMediaKind(mime) : null;
  const source = kind === "image" ? "; img-src 'self'" : kind !== null ? "; media-src 'self'" : "";
  return `default-src 'none'${source}; sandbox`;
}
