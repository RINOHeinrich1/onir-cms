import type { TemplateField } from "@/domain/entities/chat-template";

export type ClassificationClassStatus = "active" | "merged" | "deprecated";

export type ClassificationClass = Readonly<{
  id: string;
  organizationId: string;
  canonicalKey: string;
  label: string;
  aliases: readonly string[];
  description: string;
  status: ClassificationClassStatus;
  mergedIntoId: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}>;

export type ClassificationMethod = "ai" | "user" | "rule";

export function normalizeClassificationLabel(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
}

export function validateClassificationLabel(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const label = value.trim().replace(/\s+/g, " ");
  if (label === "" || label.length > 120) return null;
  if (/[\p{Cc}\p{Cs}]/u.test(label)) return null;
  return label;
}

export function normalizeClassificationAliases(value: readonly string[]): string[] {
  return [
    ...new Set(
      value.map((alias) => normalizeClassificationLabel(alias)).filter((alias) => alias !== ""),
    ),
  ];
}

/** Champs utilisables pour déduire la classe d'une fiche. */
export function classificationObservation(
  fields: readonly TemplateField[],
  data: Record<string, unknown>,
  allowed: (field: TemplateField) => boolean,
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const field of fields) {
    if (!allowed(field)) continue;
    const value = data[field.name];
    if (value === undefined || value === null) continue;
    if (typeof value === "string") {
      if (value.trim() !== "") result[field.label] = value.trim().slice(0, 4000);
    } else if (typeof value === "number" || typeof value === "boolean") {
      result[field.label] = value;
    } else if (Array.isArray(value) && value.every((entry) => typeof entry === "string")) {
      const values = value.map((entry) => entry.trim()).filter(Boolean);
      if (values.length > 0) result[field.label] = values;
    }
  }
  return result;
}
