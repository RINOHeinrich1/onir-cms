/** Optional, descriptive metadata. Not a runtime capability or authorization. */
export const TEMPLATE_RECOMMENDATION_ORIENTATIONS = [
  "assistant",
  "website",
  "business-monitoring",
] as const;
export type TemplateRecommendationOrientation =
  (typeof TEMPLATE_RECOMMENDATION_ORIENTATIONS)[number];
export type TemplateRecommendation = {
  scope: "generalist" | "specialized";
  orientations?: TemplateRecommendationOrientation[];
  useCases?: string[];
  industries?: string[];
  audiences?: string[];
  keywords?: string[];
};

export type RecommendationValidation =
  | { ok: true; value: TemplateRecommendation | undefined }
  | { ok: false; errors: { field: string; message: string }[] };

const TEXT_KEYS = ["useCases", "industries", "audiences", "keywords"] as const;
const FIELDS = new Set(["scope", "orientations", ...TEXT_KEYS]);
const MAX_ITEMS = 12;
const MAX_TEXT = 120;

export function isCatalogText(value: unknown, max = MAX_TEXT): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= max &&
    value.trim() === value &&
    !Array.from(value).some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)
  );
}

/** Absence is deliberately preserved, not interpreted as generalist or incompatible.
 * Never reinterpret descriptive labels as permissions or capabilities. */
export function validateTemplateRecommendation(input: unknown): RecommendationValidation {
  if (input === undefined) return { ok: true, value: undefined };
  if (input === null || typeof input !== "object" || Array.isArray(input))
    return { ok: false, errors: [{ field: "recommendation", message: "objet attendu" }] };
  const raw = input as Record<string, unknown>;
  const errors: { field: string; message: string }[] = [];
  const add = (field: string, message: string) =>
    errors.push({ field: `recommendation.${field}`, message });
  if (Object.keys(raw).some((key) => !FIELDS.has(key))) add("fields", "propriété inconnue");
  if (raw.scope !== "generalist" && raw.scope !== "specialized")
    add("scope", "generalist ou specialized attendu");
  const result: TemplateRecommendation = {
    scope: raw.scope === "specialized" ? "specialized" : "generalist",
  };
  if (raw.orientations !== undefined) {
    if (
      !Array.isArray(raw.orientations) ||
      raw.orientations.length > TEMPLATE_RECOMMENDATION_ORIENTATIONS.length ||
      !raw.orientations.every((v) =>
        (TEMPLATE_RECOMMENDATION_ORIENTATIONS as readonly unknown[]).includes(v),
      ) ||
      new Set(raw.orientations).size !== raw.orientations.length
    )
      add("orientations", "orientations valides et distinctes attendues");
    else result.orientations = [...raw.orientations] as TemplateRecommendationOrientation[];
  }
  for (const key of TEXT_KEYS) {
    const values = raw[key];
    if (values === undefined) continue;
    if (
      !Array.isArray(values) ||
      values.length > MAX_ITEMS ||
      !values.every((v) => isCatalogText(v)) ||
      new Set(values.map((v) => v.toLowerCase())).size !== values.length
    )
      add(key, `liste de ${MAX_ITEMS} libellés distincts, 1 à ${MAX_TEXT} caractères, attendue`);
    else result[key] = [...values];
  }
  // Specialization is a positive hint, not a sector exclusion.
  if (result.scope === "specialized" && !(result.useCases?.length || result.industries?.length))
    add("scope", "préciser au moins un usage ou secteur pour specialized");
  return errors.length ? { ok: false, errors } : { ok: true, value: result };
}
