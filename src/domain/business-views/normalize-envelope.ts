const PLAN_BODY_KEYS = [
  "source",
  "joins",
  "select",
  "where",
  "groupBy",
  "metrics",
  "having",
  "orderBy",
  "limit",
  "parameters",
] as const;

export type EnvelopeNormalization = Readonly<{
  json: string;
  changes: readonly string[];
}>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Normalisation heuristique stricte de l’enveloppe uniquement.
 * Ne corrige jamais le sens, les champs, filtres, paramètres ou valeurs.
 */
export function normalizeBusinessViewEnvelope(raw: string): EnvelopeNormalization {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { json: raw, changes: [] };
  }
  if (!isRecord(parsed)) return { json: raw, changes: [] };
  const changes: string[] = [];
  const next: Record<string, unknown> = { ...parsed };

  // 1) Enveloppe partielle : kind=plan + plan présent, dslVersion manquant.
  if (!Object.hasOwn(next, "dslVersion")) {
    if (next.kind === "plan" && isRecord(next.plan)) {
      next.dslVersion = 1;
      changes.push("dslVersion ajouté automatiquement (enveloppe incomplète)");
    } else if (isRecord(next.plan) && !Object.hasOwn(next, "kind")) {
      next.dslVersion = 1;
      next.kind = "plan";
      changes.push("dslVersion et kind ajoutés automatiquement (enveloppe incomplète)");
    }
  }

  // 2) Plan nu strictement reconnaissable : { source: { modelId }, select/... }.
  if (
    changes.length === 0 &&
    !Object.hasOwn(parsed, "dslVersion") &&
    !Object.hasOwn(parsed, "kind") &&
    !Object.hasOwn(parsed, "plan") &&
    !Object.hasOwn(parsed, "testVariables")
  ) {
    const keys = Object.keys(parsed);
    const allowed = new Set<string>(PLAN_BODY_KEYS);
    const strictBody =
      keys.length > 0 &&
      keys.every((key) => allowed.has(key)) &&
      isRecord(parsed.source) &&
      typeof parsed.source.modelId === "string";
    if (strictBody) {
      return {
        json: JSON.stringify({
          dslVersion: 1,
          kind: "plan",
          plan: parsed,
          testVariables: {},
        }),
        changes: ["plan nu enveloppé automatiquement (dslVersion, kind et testVariables ajoutés)"],
      };
    }
  }

  // 3) Une dslVersion présente n’est jamais remplacée (y compris valeur != 1).
  if (changes.length === 0) return { json: raw, changes: [] };
  return { json: JSON.stringify(next), changes };
}
