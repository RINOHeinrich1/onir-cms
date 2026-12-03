import type { TemplateField } from "@/domain/entities/chat-template";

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
    return imageUrl(value, field.type);
  }
  for (const key of IMAGE_KEYS) {
    const value = data[key];
    if (typeof value === "string" && value.trim() !== "") return imageUrl(value, "file");
  }
  return null;
}

function imageUrl(value: string, type: TemplateField["type"]): string {
  if (/^https?:\/\//i.test(value)) return value;
  if (type === "image")
    return value.startsWith("/") ? value : `/api/fiches/photo?key=${encodeURIComponent(value)}`;
  return `/api/fiches/photo?key=${encodeURIComponent(value)}`;
}
