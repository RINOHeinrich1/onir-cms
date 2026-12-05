import type { TemplateField } from "@/domain/entities/chat-template";
import { ficheResourceKeyInfo } from "@/domain/fiche-resource";

const IMAGE_KEYS = ["fichier", "photo", "image"] as const;

/** Retourne la première image exploitable d'une fiche, ou null. */
export function ficheImageSource(
  fields: readonly TemplateField[],
  data: Record<string, unknown>,
): string | null {
  for (const field of fields) {
    if (field.type !== "file" && field.type !== "image") continue;
    const raw = data[field.name];
    for (const value of Array.isArray(raw) ? raw : [raw]) {
      if (typeof value !== "string" || value.trim() === "") continue;
      const url = imageUrl(value, field.type);
      if (url !== null) return url;
    }
  }
  for (const key of IMAGE_KEYS) {
    const value = data[key];
    if (typeof value === "string" && value.trim() !== "") {
      const url = imageUrl(value, "file");
      if (url !== null) return url;
    }
  }
  return null;
}

/** Pour le dashboard uniquement : le chatbot reçoit des URL signées du Host. */
export function ficheDashboardResourceUrl(value: string): string | null {
  let key = value;
  if (value.startsWith("/api/fiches/photo?") || value.startsWith("/api/fiches/resource?")) {
    key = new URL(value, "https://onir.invalid").searchParams.get("key") ?? "";
  }
  const info = ficheResourceKeyInfo(key);
  if (info !== null) {
    const route = info.legacy ? "photo" : "resource";
    return `/api/fiches/${route}?key=${encodeURIComponent(key)}`;
  }
  // Les photos historiques antérieures aux clés tenant-scoped sont encore servies par /photo.
  if (/^[0-9a-f-]{36}\.(?:png|jpe?g|gif|webp|avif)$/i.test(key)) {
    return `/api/fiches/photo?key=${encodeURIComponent(key)}`;
  }
  return null;
}

/** URL HTTP(S) ou chemin local, jamais un schéma actif ni une URL protocol-relative. */
export function ficheDashboardLinkUrl(value: string): string | null {
  if (
    value.includes("\\") ||
    [...value].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)
  ) {
    return null;
  }
  if (value.startsWith("/") && !value.startsWith("//")) return value;
  if (!/^https?:\/\//i.test(value)) return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

/** Route correcte pour un champ de ressource, y compris dans les sous-fiches. */
export function ficheDashboardFieldResourceUrl(
  value: string,
  type: "image" | "file",
): string | null {
  const resource = ficheDashboardResourceUrl(value);
  if (resource !== null) {
    const key = new URL(resource, "https://onir.invalid").searchParams.get("key") ?? "";
    const info = ficheResourceKeyInfo(key);
    return type === "image" && info !== null && !info.mime.startsWith("image/") ? null : resource;
  }
  if (value.startsWith("/api/fiches/photo?") || value.startsWith("/api/fiches/resource?")) {
    return null;
  }
  return ficheDashboardLinkUrl(value);
}

/** Seules les ressources internes reconnues sont éligibles à un aperçu natif automatique. */
export function ficheDashboardResourceMime(value: string): string | null {
  const url = ficheDashboardResourceUrl(value);
  if (url === null) return null;
  const key = new URL(url, "https://onir.invalid").searchParams.get("key") ?? "";
  return ficheResourceKeyInfo(key)?.mime ?? null;
}

function imageUrl(value: string, type: TemplateField["type"]): string | null {
  const info = ficheResourceKeyInfo(value);
  if (info !== null)
    return info.mime.startsWith("image/") ? ficheDashboardResourceUrl(value) : null;
  const resource = ficheDashboardResourceUrl(value);
  if (resource !== null) {
    const key = new URL(resource, "https://onir.invalid").searchParams.get("key") ?? "";
    const resourceInfo = ficheResourceKeyInfo(key);
    return resourceInfo !== null && !resourceInfo.mime.startsWith("image/") ? null : resource;
  }
  if (value.startsWith("/api/fiches/photo?") || value.startsWith("/api/fiches/resource?"))
    return null;
  const link = ficheDashboardLinkUrl(value);
  if (link !== null) {
    if (type === "file" && /\.(?:pdf|docx|txt|mp3|wav|ogg|mp4|webm)(?:[?#]|$)/i.test(link))
      return null;
    return link;
  }
  // Compatibilité des anciennes clés photo, sans transformer un schéma actif en URL.
  if (value.startsWith("orgs/") && /\.(?:png|jpe?g|gif|webp|avif)$/i.test(value)) {
    return `/api/fiches/photo?key=${encodeURIComponent(value)}`;
  }
  return null;
}
