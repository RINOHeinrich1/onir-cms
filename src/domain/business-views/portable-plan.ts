/** Only DSL model references are portable. Never rewrite a business literal,
 * parameter, alias, test variable or any arbitrary string matching a UUID. */
type JsonObject = Record<string, unknown>;
// Le DSL JSON utilise le champ « then » ; clé construite pour ne pas créer un objet thenable.
const CASE_THEN_KEY = ["th", "en"].join("");
export type PortableModelIdentity = {
  id: string;
  key: string;
  ownership_policy: "shared" | "owner";
};

function record(value: unknown): JsonObject | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonObject)
    : null;
}

export function portableBusinessViewPlan(
  raw: unknown,
  scopeModels: readonly PortableModelIdentity[],
): { plan: unknown; models: { key: string; ownershipPolicy: "shared" | "owner" }[] } | null {
  const identities = new Map(scopeModels.map((model) => [model.id, model]));
  let valid = scopeModels.length > 0;
  function modelRef(value: unknown): unknown {
    const model = typeof value === "string" ? identities.get(value) : undefined;
    if (!model) {
      valid = false;
      return value;
    }
    return `model:${model.key}`;
  }
  function expr(value: unknown): unknown {
    const node = record(value);
    if (!node) return value;
    const safe: JsonObject = node;
    const out = { ...node };
    function child(key: string) {
      if (Object.hasOwn(safe, key)) out[key] = expr(safe[key]);
    }
    function children(key: string) {
      const items = safe[key];
      if (Array.isArray(items)) out[key] = items.map(expr);
    }
    switch (node.kind) {
      case "field":
        if (Object.hasOwn(node, "modelId")) out.modelId = modelRef(node.modelId);
        break;
      case "compare":
        for (const key of ["left", "right", "min", "max"]) child(key);
        break;
      case "arithmetic":
        child("left");
        child("right");
        break;
      case "logical":
      case "call":
        children("args");
        break;
      case "not":
        child("arg");
        break;
      case "case":
        if (Array.isArray(node.when)) {
          out.when = node.when.map((value) => {
            const branch = record(value);
            if (!branch) return value;
            const normalized: JsonObject = { ...branch, condition: expr(branch.condition) };
            Reflect.set(normalized, CASE_THEN_KEY, expr(branch.then));
            return normalized;
          });
        }
        child("else");
        break;
      // literal/param and all non-reference values are kept byte-for-byte as JSON values.
    }
    return out;
  }

  const root = record(raw);
  if (!root) return null;
  const envelope = root.kind === "plan" && root.dslVersion === 1;
  const body = envelope ? record(root.plan) : root;
  if (!body) return null;
  const source = record(body.source);
  if (!source) return null;
  const plan: JsonObject = { ...body, source: { ...source, modelId: modelRef(source.modelId) } };
  // Current runtime catalog has no relations. Never claim that two joins on
  // local relation IDs are portable until their semantics can be resolved.
  if (Array.isArray(body.joins) && body.joins.length > 0) return null;
  for (const key of ["where", "groupBy", "having"]) {
    const items = body[key];
    if (Array.isArray(items)) plan[key] = items.map(expr);
  }
  for (const [key, expression] of [
    ["select", "expr"],
    ["metrics", "arg"],
  ] as const) {
    const items = body[key];
    if (Array.isArray(items)) {
      plan[key] = items.map((value) => {
        const item = record(value);
        return item && Object.hasOwn(item, expression)
          ? { ...item, [expression]: expr(item[expression]) }
          : value;
      });
    }
  }
  if (!valid) return null;
  // Include all models in the effective scope: the runtime owner gate also
  // considers models in the catalog which are not used in the SELECT.
  const models = scopeModels
    .map((model) => ({ key: model.key, ownershipPolicy: model.ownership_policy }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return { plan: envelope ? { ...root, plan } : plan, models };
}
