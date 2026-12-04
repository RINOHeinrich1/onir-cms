/** Contrat de données conversationnelles v1 : indépendant des modèles métier et du rendu. */
export const CONVERSATION_SOURCE_VERSION = 1 as const;
export const MAX_CONVERSATION_SOURCES = 50;
export const MAX_SOURCE_FIELDS = 40;
export const MAX_SOURCE_TEXT = 8000;

export type SourceFieldValue = string | number | boolean | string[] | null;
export type SourceField = {
  key: string;
  label: string;
  type: string;
  value: SourceFieldValue;
  unit?: string;
  /** MIME indicatif fourni par le backend lorsqu'il est connu. */
  mime?: string;
};
export type ConversationSource = {
  id: string;
  modelKey: string;
  label: string;
  fields: SourceField[];
};
export type ConversationSourcesBlock = {
  type: "conversation_sources";
  contractVersion: typeof CONVERSATION_SOURCE_VERSION;
  sources: ConversationSource[];
};

export function isExternalSourceUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password
    );
  } catch {
    return false;
  }
}

/** Référence interne persistée, sans clé de stockage ni URL temporaire. */
export function parseStoredSourceResource(
  value: string,
): { linkId: string; digest: string } | null {
  const match = /^onir-resource:([0-9a-f-]{36}):([0-9a-f]{64})$/.exec(value);
  return match?.[1] && match[2] ? { linkId: match[1], digest: match[2] } : null;
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function fieldValue(value: unknown): SourceFieldValue | undefined {
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.length <= MAX_SOURCE_TEXT) return value;
  if (
    Array.isArray(value) &&
    value.length <= 50 &&
    value.every(
      (item): item is string => typeof item === "string" && item.length <= MAX_SOURCE_TEXT,
    )
  )
    return value;
  return undefined;
}

export function parseConversationSources(value: unknown): ConversationSource[] {
  if (!Array.isArray(value)) return [];
  const result: ConversationSource[] = [];
  for (const item of value.slice(0, MAX_CONVERSATION_SOURCES)) {
    if (
      !record(item) ||
      typeof item.id !== "string" ||
      typeof item.modelKey !== "string" ||
      typeof item.label !== "string" ||
      !Array.isArray(item.fields)
    )
      continue;
    const fields: SourceField[] = [];
    for (const field of item.fields.slice(0, MAX_SOURCE_FIELDS)) {
      if (
        !record(field) ||
        typeof field.key !== "string" ||
        typeof field.label !== "string" ||
        typeof field.type !== "string"
      )
        continue;
      const val = fieldValue(field.value);
      if (val === undefined) continue;
      fields.push({
        key: field.key,
        label: field.label,
        type: field.type,
        value: val,
        ...(typeof field.unit === "string" ? { unit: field.unit } : {}),
        ...(typeof field.mime === "string" ? { mime: field.mime } : {}),
      });
    }
    if (fields.length > 0)
      result.push({ id: item.id, modelKey: item.modelKey, label: item.label, fields });
  }
  return result;
}
