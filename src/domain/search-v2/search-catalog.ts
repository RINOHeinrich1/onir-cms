import type { TemplateField } from "@/domain/entities/chat-template";
import { type ChatbotDataSource, resolveFieldUsage } from "@/domain/entities/chatbot-information";
import type { FicheIndexField } from "@/domain/fiche-retrieval";
import {
  isSearchFieldType,
  SEARCH_V2_LIMITS,
  type SearchFieldType,
  type SearchOperator,
  searchOperators,
} from "./search-operators";

export type SearchField = Readonly<{
  alias: string;
  /** Clé réelle : strictement serveur, jamais dans le catalogue IA. */
  name: string;
  label: string;
  type: SearchFieldType;
  unit?: string;
  options?: readonly string[];
  operators: readonly SearchOperator[];
}>;
export type SearchCatalog = readonly SearchField[];
export type SearchObservedField = Omit<SearchField, "name">;

const builtCatalogs = new WeakSet<SearchCatalog>();

/** Provenance locale, pas une preuve d'autorisation de la portée DB. */
export function isBuiltSearchCatalog(catalog: SearchCatalog): boolean {
  return builtCatalogs.has(catalog);
}

/** Contexte serveur uniquement. Les IDs ne font jamais partie du plan IA.
 * La construction et vérification de la portée effective relèvent du lot B2.
 */
export type SearchScope = Readonly<{
  organizationId: string;
  linkId: string;
  channelId: string;
  modelId: string;
  modelVersion: number;
  selection: Readonly<{ mode: "all" } | { mode: "selected"; ids: readonly string[] }>;
}>;

/** L'appelant fournit les indexFields effectivement résolus et autorisés.
 * Aucun fallback ici : un index explicitement vide reste vide.
 */
export function buildSearchCatalog(
  fields: readonly TemplateField[],
  indexFields: readonly FicheIndexField[],
  source: ChatbotDataSource,
): SearchCatalog {
  if (!source.enabled || (source.mode !== "all" && source.mode !== "selected")) return [];
  if (source.mode === "selected" && source.ficheIds.length === 0) return [];
  const indexed = new Set(indexFields.map((field) => field.name));
  const counts = new Map<string, number>();
  for (const field of fields) counts.set(field.name, (counts.get(field.name) ?? 0) + 1);
  const catalog: SearchField[] = [];
  for (const field of fields) {
    if (catalog.length >= SEARCH_V2_LIMITS.fields) break;
    if (
      !indexed.has(field.name) ||
      counts.get(field.name) !== 1 ||
      !isSearchFieldType(field.type) ||
      !/^[a-zA-Z][a-zA-Z0-9_]*$/.test(field.name) ||
      ["__proto__", "constructor", "prototype"].includes(field.name) ||
      resolveFieldUsage(source, field.name) === "excluded"
    )
      continue;
    catalog.push(
      Object.freeze({
        alias: `f${catalog.length + 1}`,
        name: field.name,
        label: field.label,
        type: field.type,
        ...(field.type === "number" && field.unit !== undefined ? { unit: field.unit } : {}),
        ...((field.type === "select" || field.type === "multi") && field.options !== undefined
          ? { options: Object.freeze([...(field.options ?? [])]) }
          : {}),
        operators: Object.freeze(searchOperators(field.type)),
      }),
    );
  }
  const immutable = Object.freeze(catalog);
  builtCatalogs.add(immutable);
  return immutable;
}

/** Projection explicite, sans clé technique, exemple ni valeur de fiche. */
export function observeSearchCatalog(catalog: SearchCatalog): readonly SearchObservedField[] {
  return catalog.map(({ alias, label, type, unit, options, operators }) => ({
    alias,
    label,
    type,
    ...(unit !== undefined ? { unit } : {}),
    ...(options !== undefined ? { options } : {}),
    operators,
  }));
}
