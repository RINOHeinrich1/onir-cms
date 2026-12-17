import type { SearchCatalog } from "@/domain/search-v2/search-catalog";
import type { SearchCondition } from "@/domain/search-v2/search-plan";
import {
  type SearchV3Error,
  type SearchV3Keyword,
  validateSearchV3Intent,
} from "@/domain/search-v3/search-intent";

export type SearchV4ClassRef = Readonly<{ id: string; label: string }>;

export type ValidatedSearchV4Intent = Readonly<{
  version: 1;
  classes: readonly string[];
  filters: readonly SearchCondition[];
  keywords: readonly SearchV3Keyword[];
  projection: readonly string[];
}>;

export type SearchV4Error = Readonly<{
  code: string;
  section: "plan" | "classes" | "filters" | "keywords" | "projection";
  index?: number;
  conditionIndex?: number;
  message: string;
  expected?: string;
  received?: string;
}>;

export type SearchV4Validation =
  | { ok: true; intent: ValidatedSearchV4Intent; errors: readonly SearchV4Error[] }
  | { ok: false; errors: readonly SearchV4Error[] };

const validatedCatalogs = new WeakMap<ValidatedSearchV4Intent, SearchCatalog>();

export function isValidatedV4ForCatalog(
  intent: ValidatedSearchV4Intent,
  catalog: SearchCatalog,
): boolean {
  return validatedCatalogs.get(intent) === catalog;
}

/** Plan de repli : mêmes classes, mots-clés et projection, sans filtres IA. */
export function withoutSearchV4Filters(intent: ValidatedSearchV4Intent): ValidatedSearchV4Intent {
  const catalog = validatedCatalogs.get(intent);
  if (catalog === undefined) throw new Error("INVALID_INTENT");
  const fallback = Object.freeze({
    version: 1 as const,
    classes: intent.classes,
    filters: Object.freeze([] as SearchCondition[]),
    keywords: intent.keywords,
    projection: intent.projection,
  });
  validatedCatalogs.set(fallback, catalog);
  return fallback;
}

function fail(
  code: string,
  message: string,
  section: SearchV4Error["section"] = "plan",
  expected?: string,
  received?: string,
): SearchV4Validation {
  return {
    ok: false,
    errors: [
      {
        code,
        section,
        message,
        ...(expected === undefined ? {} : { expected }),
        ...(received === undefined ? {} : { received }),
      },
    ],
  };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function closed(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return (
    Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key))
  );
}

function mapV3Errors(errors: readonly SearchV3Error[]): SearchV4Error[] {
  return errors.map((error) => ({
    code: error.code,
    section:
      error.section === "plan" ? "plan" : error.section === "filters" ? "filters" : "keywords",
    ...(error.index === undefined ? {} : { index: error.index }),
    ...(error.conditionIndex === undefined ? {} : { conditionIndex: error.conditionIndex }),
    message: error.message ?? "Plan invalide",
    ...(error.expected === undefined ? {} : { expected: error.expected }),
    ...(error.received === undefined ? {} : { received: error.received }),
  }));
}

export function validateSearchV4Intent(
  json: string,
  catalog: SearchCatalog,
  classes: readonly SearchV4ClassRef[],
): SearchV4Validation {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return fail("INVALID_JSON", "La réponse doit être un JSON strictement valide.");
  }
  if (!isObject(raw) || !closed(raw, ["version", "classes", "filters", "keywords", "projection"])) {
    return fail(
      "INVALID_PLAN",
      "La réponse doit contenir exactement version, classes, filters, keywords, projection.",
      "plan",
      "version, classes, filters, keywords, projection",
      isObject(raw) ? Object.keys(raw).join(", ") || "aucune clé" : typeof raw,
    );
  }
  if (raw.version !== 1)
    return fail("INVALID_PLAN", "version doit être 1.", "plan", "1", String(raw.version));
  if (!Array.isArray(raw.classes) || !raw.classes.every((entry) => typeof entry === "string")) {
    return fail(
      "INVALID_CLASSES",
      "classes doit être un tableau d'IDs de classes.",
      "classes",
      "tableau d'IDs de classes",
      typeof raw.classes,
    );
  }
  const classIds = new Set(classes.map((entry) => entry.id));
  for (const [index, classId] of raw.classes.entries()) {
    if (!classIds.has(classId)) {
      return fail(
        "UNKNOWN_CLASS",
        `La classe '${classId}' n'existe pas dans le catalogue fourni.`,
        "classes",
        "un ID du catalogue complet des classes",
        classId,
      );
    }
  }
  if (new Set(raw.classes).size !== raw.classes.length) {
    return fail(
      "INVALID_CLASSES",
      "classes ne doit pas contenir de doublon.",
      "classes",
      "IDs uniques",
    );
  }
  if (
    !Array.isArray(raw.projection) ||
    raw.projection.length === 0 ||
    !raw.projection.every((entry) => typeof entry === "string")
  ) {
    return fail(
      "INVALID_PROJECTION",
      "projection doit être un tableau non vide d'alias de champs.",
      "projection",
      "tableau non vide d'alias du catalogue",
      typeof raw.projection,
    );
  }
  const aliases = new Map(catalog.map((field) => [field.alias, field.name]));
  const projection: string[] = [];
  for (const [index, alias] of raw.projection.entries()) {
    const name = aliases.get(alias);
    if (name === undefined) {
      return fail(
        "UNKNOWN_PROJECTION_FIELD",
        `Le champ de projection '${alias}' n'existe pas dans le catalogue.`,
        "projection",
        `alias parmi : ${catalog.map((field) => field.alias).join(", ")}`,
        alias,
      );
    }
    if (!projection.includes(name)) projection.push(name);
  }
  if (!Array.isArray(raw.filters) || !Array.isArray(raw.keywords)) {
    return fail(
      "INVALID_PLAN",
      "filters et keywords doivent être des tableaux (éventuellement vides).",
      "plan",
      "tableaux",
    );
  }
  if (raw.classes.length === 0 && raw.filters.length === 0 && raw.keywords.length === 0) {
    return fail(
      "INVALID_PLAN",
      "Au moins un filtre, un mot-clé ou une classe est requis.",
      "plan",
      "classes/filters/keywords non vide",
    );
  }
  if (raw.filters.length > 0 || raw.keywords.length > 0) {
    const v3 = validateSearchV3Intent(
      JSON.stringify({ version: 1, filters: raw.filters, keywords: raw.keywords }),
      catalog,
    );
    if (!v3.ok) return { ok: false, errors: mapV3Errors(v3.errors) };
    for (const [index, filter] of v3.intent.filters.entries()) {
      const field = catalog.find((entry) => entry.alias === filter.field);
      if (field !== undefined && field.type !== "number" && field.type !== "date") {
        return {
          ok: false,
          errors: [
            {
              code: "UNSUPPORTED_FILTER_FIELD",
              section: "filters",
              conditionIndex: index,
              message:
                "Search V4 n'autorise les filtres que sur les champs number et date. Toute correspondance textuelle doit passer par keywords.",
              expected: "champ de type number ou date",
              received: `${field.alias} (${field.label}, type ${field.type})`,
            },
          ],
        };
      }
    }
    const intent = Object.freeze({
      version: 1 as const,
      classes: Object.freeze([...raw.classes] as string[]),
      filters: Object.freeze(v3.intent.filters),
      keywords: Object.freeze(v3.intent.keywords),
      projection: Object.freeze(projection),
    });
    validatedCatalogs.set(intent, catalog);
    return { ok: true, intent, errors: [] };
  }
  const intent = Object.freeze({
    version: 1 as const,
    classes: Object.freeze([...raw.classes] as string[]),
    filters: Object.freeze([] as SearchCondition[]),
    keywords: Object.freeze([] as SearchV3Keyword[]),
    projection: Object.freeze(projection),
  });
  validatedCatalogs.set(intent, catalog);
  return { ok: true, intent, errors: [] };
}
