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
    const value = data[field.name];
    if (typeof value !== "string" || value.trim() === "") continue;
    const url = imageUrl(value, field.type);
    if (url !== null) return url;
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
  const info = ficheResourceKeyInfo(value);
  if (info === null) return null;
  const route = info.legacy ? "photo" : "resource";
  return `/api/fiches/${route}?key=${encodeURIComponent(value)}`;
}

function imageUrl(value: string, type: TemplateField["type"]): string | null {
  const info = ficheResourceKeyInfo(value);
  if (info !== null)
    return info.mime.startsWith("image/") ? ficheDashboardResourceUrl(value) : null;
  if (/^https?:\/\//i.test(value)) return value;
  if (type === "image")
    return value.startsWith("/") ? value : `/api/fiches/photo?key=${encodeURIComponent(value)}`;
  return `/api/fiches/photo?key=${encodeURIComponent(value)}`;
}
