import type { TemplateField } from "@/domain/entities/chat-template";

const TITLE_KEYS = ["titre", "libelle", "nom", "description"] as const;
const TITLE_TYPES = new Set([
  "text",
  "textarea",
  "email",
  "url",
  "select",
  "number",
  "date",
  "phone",
]);

/** Titre affichable d'une fiche : jamais vide, tronqué proprement. */
export function ficheTitle(
  fields: readonly TemplateField[],
  data: Record<string, unknown>,
  maxLength = 80,
  fallback = "Fiche sans titre",
): string {
  for (const key of TITLE_KEYS) {
    const value = data[key];
    if (typeof value === "string" && value.trim() !== "") return truncate(value.trim(), maxLength);
  }
  for (const field of fields) {
    if (!TITLE_TYPES.has(field.type)) continue;
    const value = data[field.name];
    if (typeof value !== "string" && typeof value !== "number") continue;
    const text = String(value).trim();
    if (text !== "") return truncate(text, maxLength);
  }
  return truncate(fallback, maxLength);
}

function truncate(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  return `${value.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`;
}
