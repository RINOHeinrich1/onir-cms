import type { SourceSchema } from "./conversation-source-fields";
import { MAX_SOURCE_DEPTH, MAX_SOURCE_ROWS } from "./conversation-sources";
import type { TemplateField } from "./entities/chat-template";

/** Chemin de schéma + positions des lignes dans les données originales, pas dans le DTO filtré. */
export type ResourcePathPart = { name: string; row?: number };
export function parseResourceLocator(locator: string): ResourcePathPart[] | null {
  if (locator.length === 0 || locator.length > 160) return null;
  const segments = locator.split(".");
  if (segments.length > MAX_SOURCE_DEPTH + 1) return null;
  const result: ResourcePathPart[] = [];
  for (const segment of segments) {
    const match = /^([a-zA-Z0-9_-]+)(?:\[(0|[1-9][0-9]*)\])?$/.exec(segment);
    if (match?.[1] === undefined) return null;
    const row = match[2] === undefined ? undefined : Number(match[2]);
    if (row !== undefined && (!Number.isSafeInteger(row) || row >= MAX_SOURCE_ROWS)) return null;
    result.push({ name: match[1], ...(row === undefined ? {} : { row }) });
  }
  if (result.at(-1)?.row !== undefined) return null;
  return result.map((part) => part.name).join(".").length <= 120 ? result : null;
}

export function resourcePolicyPath(locator: string): string | null {
  return (
    parseResourceLocator(locator)
      ?.map((part) => part.name)
      .join(".") ?? null
  );
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Rejoue le chemin signé sur le schéma courant et la valeur courante. Aucun accès à une fiche enfant. */
export function resolveResourceLocation(
  root: SourceSchema,
  data: Record<string, unknown>,
  models: readonly SourceSchema[],
  locator: string,
): { field: TemplateField; raw: unknown } | null {
  const parts = parseResourceLocator(locator);
  if (parts === null) return null;
  const schemas = new Map(models.map((model) => [model.key, model]));
  const ancestors = new Set([root.key]);
  let schema = root;
  let current = data;
  for (const [index, part] of parts.entries()) {
    const field = schema.fields.find((entry) => entry.name === part.name);
    if (field === undefined || !Object.hasOwn(current, part.name)) return null;
    const raw = current[part.name];
    if (index === parts.length - 1) {
      return field.type === "file" || field.type === "image" ? { field, raw } : null;
    }
    const child = field.ficheKey === undefined ? undefined : schemas.get(field.ficheKey);
    if (child === undefined || ancestors.has(child.key)) return null;
    let next: unknown;
    if (field.type === "fiche" && part.row === undefined) next = raw;
    else if (field.type === "tableau_de_fiches" && part.row !== undefined && Array.isArray(raw))
      next = raw[part.row];
    else return null;
    if (!record(next)) return null;
    ancestors.add(child.key);
    schema = child;
    current = next;
  }
  return null;
}
