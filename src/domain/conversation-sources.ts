/** Contrat de données conversationnelles : indépendant des modèles métier et du rendu. */
import { isCustomFileExtension } from "@/domain/file-formats";
export const CONVERSATION_SOURCE_VERSION = 1 as const;
export const NESTED_CONVERSATION_SOURCE_VERSION = 2 as const;
export const MAX_SOURCE_DEPTH = 3;
export const MAX_SOURCE_ROWS = 20;
export const MAX_SOURCE_NODES = 200;
export const MAX_SOURCE_CHARS = 64_000;
export const MAX_CONVERSATION_SOURCES = 50;
export const MAX_SOURCE_FIELDS = 40;
export const MAX_SOURCE_TEXT = 8000;

/** Sous-fiche composée : aucune identité d'instance autonome. */
export type SourceObject = { modelKey: string; label: string; fields: SourceField[] };
export type SourceFieldValue =
  | string
  | number
  | boolean
  | string[]
  | SourceObject
  | SourceObject[]
  | null;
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
  contractVersion: typeof CONVERSATION_SOURCE_VERSION | typeof NESTED_CONVERSATION_SOURCE_VERSION;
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
): { linkId: string; digest: string; locator?: string; extension?: string } | null {
  const nested =
    /^onir-resource-v2:([0-9a-f-]{36}):([0-9a-f]{64}):([a-zA-Z0-9_.[\]-]{1,160})(?::([a-z0-9]{1,16}))?$/.exec(
      value,
    );
  if (nested?.[1] && nested[2] && nested[3]) {
    const extension = nested[4];
    if (extension !== undefined && !isCustomFileExtension(extension)) return null;
    return {
      linkId: nested[1],
      digest: nested[2],
      locator: nested[3],
      ...(extension === undefined ? {} : { extension }),
    };
  }
  const match = /^onir-resource:([0-9a-f-]{36}):([0-9a-f]{64})$/.exec(value);
  return match?.[1] && match[2] ? { linkId: match[1], digest: match[2] } : null;
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function scalarValue(value: unknown): SourceFieldValue | undefined {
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

export function isSourceObject(value: unknown): value is SourceObject {
  return (
    record(value) &&
    typeof value.modelKey === "string" &&
    typeof value.label === "string" &&
    Array.isArray(value.fields)
  );
}

export function isNestedSourceType(type: string): boolean {
  return type === "fiche" || type === "tableau_de_fiches";
}

/** Transforme uniquement les objets composés, jamais un tableau de chaînes. */
export function mapSourceObjects(
  value: SourceFieldValue,
  map: (object: SourceObject) => SourceObject | null,
): SourceFieldValue | undefined {
  if (isSourceObject(value)) return map(value) ?? undefined;
  if (!Array.isArray(value)) return undefined;
  const rows = value.filter(isSourceObject).flatMap((row) => map(row) ?? []);
  return rows.length === 0 ? undefined : rows;
}

/** Budget par source, commun à la projection et au parseur (profondeur racine = 0). */
export type SourceBudget = { nodes: number; chars: number };
export function newSourceBudget(): SourceBudget {
  return { nodes: MAX_SOURCE_NODES, chars: MAX_SOURCE_CHARS };
}
export function consumeSourceBudget(budget: SourceBudget, value: unknown): boolean {
  const size = JSON.stringify(value)?.length ?? 0;
  if (budget.nodes <= 0 || size > budget.chars) return false;
  budget.nodes -= 1;
  budget.chars -= size;
  return true;
}

function parseFields(
  raw: unknown[],
  depth: number,
  budget: SourceBudget,
  nested: boolean,
): SourceField[] {
  const fields: SourceField[] = [];
  const keys = new Set<string>();
  for (const field of raw.slice(0, MAX_SOURCE_FIELDS)) {
    if (budget.nodes <= 0 || budget.chars <= 0) break;
    if (
      !record(field) ||
      typeof field.key !== "string" ||
      typeof field.label !== "string" ||
      typeof field.type !== "string" ||
      keys.has(field.key)
    )
      continue;
    const metadata = {
      key: field.key,
      label: field.label,
      type: field.type,
      ...(typeof field.unit === "string" ? { unit: field.unit } : {}),
      ...(typeof field.mime === "string" ? { mime: field.mime } : {}),
    };
    let val: SourceFieldValue | undefined;
    if (isNestedSourceType(field.type)) {
      if (!nested || depth >= MAX_SOURCE_DEPTH || !consumeSourceBudget(budget, metadata)) continue;
      const parseObject = (item: unknown): SourceObject | null => {
        if (
          !isSourceObject(item) ||
          !consumeSourceBudget(budget, { modelKey: item.modelKey, label: item.label })
        )
          return null;
        const children = parseFields(item.fields, depth + 1, budget, nested);
        return children.length === 0
          ? null
          : { modelKey: item.modelKey, label: item.label, fields: children };
      };
      if (field.type === "fiche") val = parseObject(field.value) ?? undefined;
      else if (Array.isArray(field.value)) {
        const rows = field.value.slice(0, MAX_SOURCE_ROWS).flatMap((row) => parseObject(row) ?? []);
        if (rows.length > 0) val = rows;
      }
    } else {
      val = scalarValue(field.value);
      if (val !== undefined && !consumeSourceBudget(budget, { ...metadata, value: val })) continue;
    }
    if (val === undefined) continue;
    keys.add(field.key);
    fields.push({ ...metadata, value: val });
  }
  return fields;
}

export function parseConversationSources(value: unknown, version: 1 | 2 = 2): ConversationSource[] {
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
    // Les blocs v1 restent lisibles avec les limites historiques.
    const hasNested =
      version === 2 &&
      item.fields
        .slice(0, MAX_SOURCE_FIELDS)
        .some(
          (field) =>
            record(field) && typeof field.type === "string" && isNestedSourceType(field.type),
        );
    const budget = hasNested ? newSourceBudget() : { nodes: Infinity, chars: Infinity };
    const metadata = { id: item.id, modelKey: item.modelKey, label: item.label };
    if (!consumeSourceBudget(budget, metadata)) continue;
    const fields = parseFields(item.fields, 0, budget, version === 2);
    if (fields.length > 0) result.push({ ...metadata, fields });
  }
  return result;
}

export function conversationSourcesBlock(sources: ConversationSource[]): ConversationSourcesBlock {
  return {
    type: "conversation_sources",
    contractVersion: sources.some((source) =>
      source.fields.some((field) => isNestedSourceType(field.type)),
    )
      ? NESTED_CONVERSATION_SOURCE_VERSION
      : CONVERSATION_SOURCE_VERSION,
    sources,
  };
}
