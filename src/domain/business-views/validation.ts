import type {
  BusinessViewCatalog,
  BusinessViewError,
  BusinessViewErrorCode,
  SemanticField,
  SemanticModel,
} from "./catalog";
import {
  BUSINESS_VIEW_DSL_VERSION,
  type BusinessViewFieldType,
  type BusinessViewParameterType,
  type BusinessViewPlan,
  type BusinessViewPlanResponse,
  type CompareOp,
  type Expr,
  type FunctionName,
  type MetricOp,
} from "./dsl";

export type ValidatedBusinessViewPlan = BusinessViewPlan & { __validated: true };

export type BusinessViewValidation =
  | { ok: true; value: ValidatedBusinessViewPlan; errors: [] }
  | { ok: false; errors: readonly BusinessViewError[] };

const IDENT = /^[a-zA-Z_][a-zA-Z0-9_]{0,79}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;
const FUNCTIONS: Record<FunctionName, { min: number; max: number }> = {
  round: { min: 1, max: 2 },
  abs: { min: 1, max: 1 },
  lower: { min: 1, max: 1 },
  upper: { min: 1, max: 1 },
  coalesce: { min: 1, max: 8 },
  nullif: { min: 2, max: 2 },
};
const COMPARE_OPS: readonly CompareOp[] = [
  "eq",
  "neq",
  "gt",
  "gte",
  "lt",
  "lte",
  "between",
  "in",
  "notIn",
  "isNull",
  "notNull",
  "contains",
  "startsWith",
  "endsWith",
  "arrayContains",
  "arrayOverlaps",
];
const METRIC_OPS: readonly MetricOp[] = [
  "count",
  "countDistinct",
  "sum",
  "avg",
  "min",
  "max",
  "median",
];
const PARAM_TYPES: readonly BusinessViewParameterType[] = ["string", "number", "boolean", "date"];

function err(
  errors: BusinessViewError[],
  code: BusinessViewErrorCode,
  path: string,
  message: string,
  expected?: string,
  received?: string,
): false {
  errors.push({
    code,
    path,
    message,
    ...(expected === undefined ? {} : { expected }),
    ...(received === undefined ? {} : { received }),
  });
  return false;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function closed(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const own = Object.keys(value);
  return own.length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function keysAllowed(
  value: Record<string, unknown>,
  required: readonly string[],
  allowed: readonly string[],
): boolean {
  return (
    required.every((key) => Object.hasOwn(value, key)) &&
    Object.keys(value).every((key) => allowed.includes(key))
  );
}

function scalarType(value: unknown): BusinessViewFieldType | null {
  if (value === null) return null;
  if (typeof value === "string") return "string";
  if (typeof value === "number") return Number.isFinite(value) ? "number" : null;
  if (typeof value === "boolean") return "boolean";
  return null;
}

function validDate(value: string): boolean {
  if (!DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function allowedFilterOps(type: BusinessViewFieldType): readonly CompareOp[] {
  if (type === "number" || type === "date" || type === "datetime")
    return ["eq", "neq", "gt", "gte", "lt", "lte", "between", "in", "notIn", "isNull", "notNull"];
  if (type === "string")
    return ["eq", "neq", "in", "notIn", "contains", "startsWith", "endsWith", "isNull", "notNull"];
  if (type === "boolean") return ["eq", "neq", "isNull", "notNull"];
  if (type === "select") return ["eq", "neq", "in", "notIn", "isNull", "notNull"];
  return ["arrayContains", "arrayOverlaps", "isNull", "notNull"];
}

type Scope = {
  models: Map<string, SemanticModel>;
  aliases: Map<string, SemanticModel>;
  sourceModelId: string;
  parameters: Map<string, BusinessViewParameterType>;
  rejectedParameters: Set<string>;
  errors: BusinessViewError[];
};

type ExprResult = {
  type: BusinessViewFieldType | "boolean";
  field?: SemanticField;
  modelId?: string;
  paramName?: string;
};

function fieldByAlias(model: SemanticModel, alias: string): SemanticField | undefined {
  return model.fields.find((field) => field.alias === alias || field.path === alias);
}

function validateExpr(
  raw: unknown,
  path: string,
  scope: Scope,
  options: { allowAggregate?: boolean } = {},
): ExprResult | null {
  if (!isObject(raw) || typeof raw.kind !== "string") {
    err(
      scope.errors,
      "INVALID_PLAN",
      path,
      "Expression invalide : un nœud avec 'kind' est attendu.",
      "objet AST",
      typeof raw,
    );
    return null;
  }
  const kind = raw.kind;
  if (kind === "field") {
    if (
      !keysAllowed(raw, ["kind", "field"], ["kind", "field", "modelId"]) ||
      typeof raw.field !== "string"
    ) {
      err(
        scope.errors,
        "INVALID_PLAN",
        path,
        "Référence de champ invalide.",
        '{"kind":"field","field":"alias"}',
        JSON.stringify(raw),
      );
      return null;
    }
    const modelId = typeof raw.modelId === "string" ? raw.modelId : scope.sourceModelId;
    const model = scope.models.get(modelId);
    if (model === undefined) {
      err(
        scope.errors,
        "UNKNOWN_MODEL",
        `${path}.modelId`,
        `Modèle '${modelId}' absent du périmètre.`,
        "modèle du périmètre",
        modelId,
      );
      return null;
    }
    const field = fieldByAlias(model, raw.field);
    if (field === undefined) {
      err(
        scope.errors,
        "UNKNOWN_FIELD",
        `${path}.field`,
        `Champ '${raw.field}' inconnu dans le modèle '${model.label}'.`,
        "alias du catalogue",
        raw.field,
      );
      return null;
    }
    return { type: field.type === "multi" ? "string" : field.type, field, modelId };
  }
  if (kind === "literal") {
    if (!closed(raw, ["kind", "value"])) {
      err(
        scope.errors,
        "INVALID_PLAN",
        path,
        "Littéral invalide.",
        '{"kind":"literal","value":...}',
        JSON.stringify(raw),
      );
      return null;
    }
    const type = scalarType(raw.value);
    if (type === null && raw.value !== null) {
      err(
        scope.errors,
        "INVALID_PLAN",
        `${path}.value`,
        "Valeur littérale non scalaire.",
        "string | number | boolean | null",
        typeof raw.value,
      );
      return null;
    }
    return { type: (type ?? "string") as BusinessViewFieldType };
  }
  if (kind === "param") {
    if (!closed(raw, ["kind", "name"]) || typeof raw.name !== "string") {
      err(
        scope.errors,
        "INVALID_PLAN",
        path,
        "Paramètre invalide.",
        '{"kind":"param","name":"..."}',
        JSON.stringify(raw),
      );
      return null;
    }
    const type = scope.parameters.get(raw.name);
    if (type === undefined && scope.rejectedParameters.has(raw.name)) {
      return { type: "string" };
    }
    if (type === undefined) {
      err(
        scope.errors,
        "UNKNOWN_PARAMETER",
        `${path}.name`,
        `Paramètre '${raw.name}' non déclaré.`,
        "paramètre déclaré dans plan.parameters",
        raw.name,
      );
      return null;
    }
    return { type: type === "boolean" ? "boolean" : type, paramName: raw.name };
  }
  if (kind === "call") {
    if (!keysAllowed(raw, ["kind", "name", "args"], ["kind", "name", "args"])) {
      err(
        scope.errors,
        "INVALID_PLAN",
        path,
        "Appel de fonction invalide.",
        '{"kind":"call","name":"...","args":[]}',
        JSON.stringify(raw),
      );
      return null;
    }
    const name = raw.name;
    if (typeof name !== "string" || !(name in FUNCTIONS)) {
      err(
        scope.errors,
        "UNSUPPORTED_OPERATOR",
        `${path}.name`,
        `Fonction '${String(name)}' non supportée.`,
        Object.keys(FUNCTIONS).join(", "),
        String(name),
      );
      return null;
    }
    const fn = FUNCTIONS[name as FunctionName];
    if (!Array.isArray(raw.args) || raw.args.length < fn.min || raw.args.length > fn.max) {
      err(
        scope.errors,
        "INVALID_PLAN",
        `${path}.args`,
        `Nombre d'arguments invalide pour '${name}'.`,
        `${fn.min}..${fn.max}`,
        Array.isArray(raw.args) ? String(raw.args.length) : typeof raw.args,
      );
      return null;
    }
    const args = raw.args.map((arg, index) =>
      validateExpr(arg, `${path}.args[${index}]`, scope, options),
    );
    if (args.some((arg) => arg === null)) return null;
    const typed = args as ExprResult[];
    if ((name === "round" || name === "abs") && typed[0]?.type !== "number") {
      err(
        scope.errors,
        "TYPE_MISMATCH",
        `${path}.args[0]`,
        `La fonction '${name}' attend un nombre.`,
        "number",
        typed[0]?.type ?? "inconnu",
      );
      return null;
    }
    if ((name === "lower" || name === "upper") && typed[0]?.type !== "string") {
      err(
        scope.errors,
        "TYPE_MISMATCH",
        `${path}.args[0]`,
        `La fonction '${name}' attend un texte.`,
        "string",
        typed[0]?.type ?? "inconnu",
      );
      return null;
    }
    if (name === "nullif" && typed[0]?.type !== typed[1]?.type) {
      err(
        scope.errors,
        "TYPE_MISMATCH",
        path,
        "nullif attend deux expressions du même type.",
        "types identiques",
        `${typed[0]?.type} / ${typed[1]?.type}`,
      );
      return null;
    }
    return { type: typed[0]?.type ?? "string" };
  }
  if (kind === "arithmetic") {
    if (
      !keysAllowed(raw, ["kind", "op", "left", "right"], ["kind", "op", "left", "right"]) ||
      !["+", "-", "*", "/", "%"].includes(String(raw.op))
    ) {
      err(
        scope.errors,
        "INVALID_PLAN",
        path,
        "Expression arithmétique invalide.",
        "opération + - * / %",
        JSON.stringify(raw),
      );
      return null;
    }
    const left = validateExpr(raw.left, `${path}.left`, scope, options);
    const right = validateExpr(raw.right, `${path}.right`, scope, options);
    if (left === null || right === null) return null;
    if (left.type !== "number" || right.type !== "number") {
      err(
        scope.errors,
        "TYPE_MISMATCH",
        path,
        "Les opérations arithmétiques exigent des nombres.",
        "number et number",
        `${left.type} et ${right.type}`,
      );
      return null;
    }
    return { type: "number" };
  }
  if (kind === "case") {
    if (
      !keysAllowed(raw, ["kind", "when"], ["kind", "when", "else"]) ||
      !Array.isArray(raw.when) ||
      raw.when.length === 0
    ) {
      err(
        scope.errors,
        "INVALID_PLAN",
        path,
        "Expression CASE invalide.",
        '{"kind":"case","when":[...]}',
        JSON.stringify(raw),
      );
      return null;
    }
    let resultType: ExprResult["type"] | null = null;
    for (const [index, branch] of raw.when.entries()) {
      if (!isObject(branch) || !closed(branch, ["condition", "then"])) {
        err(
          scope.errors,
          "INVALID_PLAN",
          `${path}.when[${index}]`,
          "Branche CASE invalide.",
          '{"condition":...,"then":...}',
        );
        return null;
      }
      const condition = validateExpr(
        branch.condition,
        `${path}.when[${index}].condition`,
        scope,
        options,
      );
      const then = validateExpr(branch.then, `${path}.when[${index}].then`, scope, options);
      if (condition === null || then === null) return null;
      if (condition.type !== "boolean") {
        err(
          scope.errors,
          "TYPE_MISMATCH",
          `${path}.when[${index}].condition`,
          "La condition CASE doit être booléenne.",
          "boolean",
          condition.type,
        );
        return null;
      }
      if (resultType !== null && resultType !== then.type) {
        err(
          scope.errors,
          "TYPE_MISMATCH",
          `${path}.when[${index}].then`,
          "Toutes les branches CASE doivent avoir le même type.",
          resultType,
          then.type,
        );
        return null;
      }
      resultType = then.type;
    }
    if (raw.else !== undefined) {
      const elseResult = validateExpr(raw.else, `${path}.else`, scope, options);
      if (elseResult === null) return null;
      if (resultType !== null && elseResult.type !== resultType) {
        err(
          scope.errors,
          "TYPE_MISMATCH",
          `${path}.else`,
          "La branche ELSE doit avoir le même type que les branches THEN.",
          resultType,
          elseResult.type,
        );
        return null;
      }
      resultType = elseResult.type;
    }
    return { type: resultType ?? "string" };
  }
  if (kind === "not") {
    if (!closed(raw, ["kind", "arg"])) {
      err(scope.errors, "INVALID_PLAN", path, "Négation invalide.", '{"kind":"not","arg":...}');
      return null;
    }
    const arg = validateExpr(raw.arg, `${path}.arg`, scope, options);
    if (arg === null) return null;
    if (arg.type !== "boolean") {
      err(
        scope.errors,
        "TYPE_MISMATCH",
        `${path}.arg`,
        "Le NOT attend une condition booléenne.",
        "boolean",
        arg.type,
      );
      return null;
    }
    return { type: "boolean" };
  }
  if (kind === "logical") {
    if (
      !keysAllowed(raw, ["kind", "op", "args"], ["kind", "op", "args"]) ||
      (raw.op !== "and" && raw.op !== "or") ||
      !Array.isArray(raw.args) ||
      raw.args.length === 0
    ) {
      err(
        scope.errors,
        "INVALID_PLAN",
        path,
        "Opération logique invalide.",
        '{"kind":"logical","op":"and|or","args":[...]}',
        JSON.stringify(raw),
      );
      return null;
    }
    for (const [index, arg] of raw.args.entries()) {
      const result = validateExpr(arg, `${path}.args[${index}]`, scope, options);
      if (result === null) return null;
      if (result.type !== "boolean") {
        err(
          scope.errors,
          "TYPE_MISMATCH",
          `${path}.args[${index}]`,
          "Les arguments logiques doivent être booléens.",
          "boolean",
          result.type,
        );
        return null;
      }
    }
    return { type: "boolean" };
  }
  if (kind === "compare") {
    if (
      !keysAllowed(
        raw,
        ["kind", "op", "left"],
        ["kind", "op", "left", "right", "values", "min", "max"],
      ) ||
      typeof raw.op !== "string" ||
      !COMPARE_OPS.includes(raw.op as CompareOp)
    ) {
      err(
        scope.errors,
        "UNSUPPORTED_OPERATOR",
        path,
        `Opérateur '${String(raw.op)}' non supporté.`,
        COMPARE_OPS.join(", "),
        String(raw.op),
      );
      return null;
    }
    const op = raw.op as CompareOp;
    const left = validateExpr(raw.left, `${path}.left`, scope, options);
    if (left === null) return null;
    const leftField = left.field;
    if (leftField !== undefined) {
      if (!leftField.filterable && !["isNull", "notNull"].includes(op)) {
        err(
          scope.errors,
          "FIELD_NOT_FILTERABLE",
          `${path}.left`,
          `Le champ '${leftField.label}' n'est pas filtrable.`,
          "champ filterable",
          leftField.label,
        );
        return null;
      }
      const allowed = allowedFilterOps(leftField.type);
      if (!allowed.includes(op)) {
        err(
          scope.errors,
          "UNSUPPORTED_OPERATOR",
          `${path}.op`,
          `Opérateur '${op}' non supporté pour le champ '${leftField.label}' (${leftField.type}).`,
          allowed.join(", "),
          op,
        );
        return null;
      }
    }
    if (op === "isNull" || op === "notNull") {
      if (!keysAllowed(raw, ["kind", "op", "left"], ["kind", "op", "left"])) {
        err(
          scope.errors,
          "INVALID_PLAN",
          path,
          `L'opérateur '${op}' n'accepte que kind, op et left.`,
          "keys exactes",
          Object.keys(raw).join(", "),
        );
      }
      return { type: "boolean" };
    }
    const rightType = (): BusinessViewFieldType | "boolean" | null => {
      if (raw.right === undefined) return null;
      const right = validateExpr(raw.right, `${path}.right`, scope, options);
      if (right === null) return null;
      const rightLiteralDate =
        (left.type === "date" || left.type === "datetime") &&
        right.type === "string" &&
        isObject(raw.right) &&
        raw.right.kind === "literal" &&
        typeof raw.right.value === "string" &&
        (left.type === "datetime"
          ? DATETIME.test(raw.right.value) && !Number.isNaN(Date.parse(raw.right.value))
          : validDate(raw.right.value));
      if (
        left.type !== right.type &&
        !rightLiteralDate &&
        !(op === "eq" || op === "neq") &&
        raw.right !== null &&
        !(isObject(raw.right) && raw.right.kind === "literal" && raw.right.value === null)
      ) {
        err(
          scope.errors,
          "TYPE_MISMATCH",
          `${path}.right`,
          `Comparaison incompatible entre ${left.type} et ${right.type}.`,
          left.type,
          right.type,
        );
        return null;
      }
      if (
        (op === "gt" || op === "gte" || op === "lt" || op === "lte") &&
        left.type !== "number" &&
        left.type !== "date"
      ) {
        err(
          scope.errors,
          "UNSUPPORTED_OPERATOR",
          `${path}.op`,
          `Opérateur '${op}' réservé aux nombres et dates.`,
          "number/date",
          left.type,
        );
        return null;
      }
      if (
        (op === "contains" || op === "startsWith" || op === "endsWith") &&
        (left.type !== "string" || right.type !== "string")
      ) {
        err(
          scope.errors,
          "TYPE_MISMATCH",
          path,
          "Les opérateurs texte attendent deux textes.",
          "string et string",
          `${left.type} et ${right.type}`,
        );
        return null;
      }
      return right.type;
    };
    if (op === "between") {
      if (!Object.hasOwn(raw, "min") || !Object.hasOwn(raw, "max")) {
        err(scope.errors, "INVALID_PLAN", path, "between exige min et max.");
        return null;
      }
      const min = validateExpr(raw.min, `${path}.min`, scope, options);
      const max = validateExpr(raw.max, `${path}.max`, scope, options);
      if (min === null || max === null) return null;
      if (min.type !== left.type || max.type !== left.type) {
        err(
          scope.errors,
          "TYPE_MISMATCH",
          path,
          "between exige min et max du même type que la colonne.",
          left.type,
          `${min.type}/${max.type}`,
        );
        return null;
      }
      return { type: "boolean" };
    }
    if (op === "in" || op === "notIn") {
      if (!Array.isArray(raw.values) || raw.values.length === 0) {
        err(
          scope.errors,
          "INVALID_PLAN",
          `${path}.values`,
          "in/notIn exige un tableau non vide de valeurs.",
          "tableau non vide",
          String(raw.values),
        );
        return null;
      }
      if (raw.values.length > 100) {
        err(
          scope.errors,
          "PLAN_TOO_COMPLEX",
          `${path}.values`,
          "Trop de valeurs pour in/notIn (max 100).",
          "<= 100",
          String(raw.values.length),
        );
        return null;
      }
      for (const [index, value] of raw.values.entries()) {
        if (value === null || typeof value === "object") {
          err(
            scope.errors,
            "INVALID_PLAN",
            `${path}.values[${index}]`,
            "Valeur in invalide.",
            "scalaire",
            typeof value,
          );
          return null;
        }
      }
      return { type: "boolean" };
    }
    if (op === "arrayContains") {
      if (!Object.hasOwn(raw, "right") || raw.right === undefined) {
        err(
          scope.errors,
          "INVALID_PLAN",
          `${path}.right`,
          "arrayContains exige une valeur à rechercher.",
        );
        return null;
      }
      const right = validateExpr(raw.right, `${path}.right`, scope, options);
      if (right === null) return null;
      if (right.type !== "string") {
        err(
          scope.errors,
          "TYPE_MISMATCH",
          `${path}.right`,
          "arrayContains attend une chaîne.",
          "string",
          right.type,
        );
        return null;
      }
      return { type: "boolean" };
    }
    if (op === "arrayOverlaps") {
      if (
        !Array.isArray(raw.values) ||
        raw.values.length === 0 ||
        raw.values.some((v) => typeof v !== "string")
      ) {
        err(
          scope.errors,
          "INVALID_PLAN",
          `${path}.values`,
          "arrayOverlaps exige un tableau non vide de chaînes.",
          "string[]",
          typeof raw.values,
        );
        return null;
      }
      return { type: "boolean" };
    }
    if (raw.right === undefined) {
      err(
        scope.errors,
        "INVALID_PLAN",
        `${path}.right`,
        `L'opérateur '${op}' exige une valeur à droite.`,
        "expression",
        "undefined",
      );
      return null;
    }
    const right = rightType();
    if (right === null) return null;
    return { type: "boolean" };
  }
  err(
    scope.errors,
    "INVALID_PLAN",
    path,
    `Type de nœud '${kind}' inconnu.`,
    "field | literal | param | compare | logical | not | arithmetic | case | call",
    String(kind),
  );
  return null;
}

function isCondition(raw: unknown, path: string, scope: Scope): boolean {
  const result = validateExpr(raw, path, scope);
  if (result === null) return false;
  if (result.type !== "boolean") {
    return err(
      scope.errors,
      "TYPE_MISMATCH",
      path,
      "Une condition doit être booléenne.",
      "boolean",
      result.type,
    );
  }
  return true;
}

function parseParameters(raw: unknown, scope: Scope): Map<string, BusinessViewParameterType> {
  const params = new Map<string, BusinessViewParameterType>();
  if (raw === undefined) return params;
  if (!Array.isArray(raw)) {
    err(
      scope.errors,
      "INVALID_PLAN",
      "plan.parameters",
      "parameters doit être un tableau.",
      "tableau",
      typeof raw,
    );
    return params;
  }
  if (raw.length > 20)
    err(scope.errors, "PLAN_TOO_COMPLEX", "plan.parameters", "Trop de paramètres (max 20).");
  for (const [index, entry] of raw.entries()) {
    if (
      !isObject(entry) ||
      !keysAllowed(entry, ["name", "type"], ["name", "type", "required", "label", "description"]) ||
      typeof entry.name !== "string" ||
      !IDENT.test(entry.name) ||
      typeof entry.type !== "string" ||
      !PARAM_TYPES.includes(entry.type as BusinessViewParameterType)
    ) {
      if (isObject(entry) && typeof entry.name === "string")
        scope.rejectedParameters.add(entry.name);
      err(
        scope.errors,
        "INVALID_PLAN",
        `plan.parameters[${index}]`,
        "Définition de paramètre invalide.",
        '{"name":"...","type":"string|number|boolean|date","required?":true,"label?":"...","description?":"..."}',
        JSON.stringify(entry),
      );
      continue;
    }
    if (params.has(entry.name)) {
      err(
        scope.errors,
        "INVALID_PLAN",
        `plan.parameters[${index}].name`,
        "Nom de paramètre dupliqué.",
        "nom unique",
        entry.name,
      );
      continue;
    }
    if (
      entry.label !== undefined &&
      (typeof entry.label !== "string" || entry.label.length > 160)
    ) {
      err(
        scope.errors,
        "INVALID_PLAN",
        `plan.parameters[${index}].label`,
        "label doit être une chaîne de 160 caractères maximum.",
      );
      continue;
    }
    if (entry.description !== undefined && typeof entry.description !== "string") {
      err(
        scope.errors,
        "INVALID_PLAN",
        `plan.parameters[${index}].description`,
        "description doit être une chaîne.",
      );
      continue;
    }
    params.set(entry.name, entry.type as BusinessViewParameterType);
  }
  return params;
}

function validateTestVariable(type: BusinessViewParameterType, value: unknown): boolean {
  if (type === "number") return typeof value === "number" && Number.isFinite(value);
  if (type === "boolean") return typeof value === "boolean";
  if (type === "string") return typeof value === "string";
  return typeof value === "string" && validDate(value);
}

export function validateBusinessViewPlan(
  json: string,
  catalog: BusinessViewCatalog,
): BusinessViewValidation {
  const errors: BusinessViewError[] = [];
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return { ok: false, errors: [{ code: "INVALID_JSON", path: "$", message: "JSON invalide." }] };
  }
  if (!isObject(raw)) {
    return {
      ok: false,
      errors: [{ code: "INVALID_PLAN", path: "$", message: "La réponse doit être un objet JSON." }],
    };
  }
  if (raw.dslVersion !== BUSINESS_VIEW_DSL_VERSION) {
    return {
      ok: false,
      errors: [
        {
          code: "DSL_VERSION_UNSUPPORTED",
          path: "dslVersion",
          message: "Version DSL non supportée.",
          expected: String(BUSINESS_VIEW_DSL_VERSION),
          received: String(raw.dslVersion),
        },
      ],
    };
  }
  if (raw.kind !== "plan") {
    return {
      ok: false,
      errors: [
        {
          code: "INVALID_PLAN",
          path: "kind",
          message: "Un plan est attendu ici (kind='plan').",
          expected: "plan",
          received: String(raw.kind),
        },
      ],
    };
  }
  if (
    !keysAllowed(
      raw,
      ["dslVersion", "kind", "plan", "testVariables"],
      ["dslVersion", "kind", "plan", "testVariables"],
    ) ||
    !isObject(raw.plan) ||
    !isObject(raw.testVariables)
  ) {
    return {
      ok: false,
      errors: [
        {
          code: "INVALID_PLAN",
          path: "$",
          message: "Plan invalide : clés attendues dslVersion, kind, plan, testVariables.",
          expected: "objet plan + objet testVariables",
        },
      ],
    };
  }
  const plan = raw.plan;
  if (
    !keysAllowed(
      plan,
      ["source"],
      [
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
      ],
    ) ||
    !isObject(plan.source) ||
    !closed(plan.source, ["modelId"]) ||
    typeof plan.source.modelId !== "string"
  ) {
    return {
      ok: false,
      errors: [
        {
          code: "INVALID_PLAN",
          path: "plan",
          message: "Le plan doit contenir source:{modelId} et des clés autorisées uniquement.",
          expected: "plan.source.modelId",
        },
      ],
    };
  }
  const models = new Map(catalog.models.map((model) => [model.modelId, model]));
  const sourceModel = models.get(plan.source.modelId);
  if (sourceModel === undefined) {
    return {
      ok: false,
      errors: [
        {
          code: "UNKNOWN_MODEL",
          path: "plan.source.modelId",
          message: "Modèle source absent du périmètre.",
          expected: "modèle du catalogue",
          received: plan.source.modelId,
        },
      ],
    };
  }
  const scope: Scope = {
    models: new Map([[sourceModel.modelId, sourceModel]]),
    aliases: new Map(),
    sourceModelId: sourceModel.modelId,
    parameters: new Map(),
    rejectedParameters: new Set(),
    errors,
  };
  scope.aliases.set(sourceModel.modelId, sourceModel);
  const parameters = parseParameters(plan.parameters, scope);
  scope.parameters = parameters;

  const joins = Array.isArray(plan.joins) ? plan.joins : [];
  if (plan.joins !== undefined && !Array.isArray(plan.joins))
    err(errors, "INVALID_PLAN", "plan.joins", "joins doit être un tableau.");
  if (joins.length > 4) err(errors, "PLAN_TOO_COMPLEX", "plan.joins", "Trop de jointures (max 4).");
  const joinsSeen = new Set<string>([sourceModel.modelId]);
  for (const [index, entry] of joins.entries()) {
    if (
      !isObject(entry) ||
      !keysAllowed(entry, ["relationId", "type"], ["relationId", "type", "alias"]) ||
      typeof entry.relationId !== "string" ||
      (entry.type !== "inner" && entry.type !== "left")
    ) {
      err(
        errors,
        "INVALID_PLAN",
        `plan.joins[${index}]`,
        "Jointure invalide.",
        '{"relationId":"...","type":"inner|left"}',
      );
      continue;
    }
    const relation = catalog.relations.find((candidate) => candidate.id === entry.relationId);
    if (relation === undefined) {
      err(
        errors,
        "UNKNOWN_RELATION",
        `plan.joins[${index}].relationId`,
        `Relation '${entry.relationId}' inconnue.`,
        "relation du catalogue",
        entry.relationId,
      );
      continue;
    }
    if (!joinsSeen.has(relation.fromModelId)) {
      err(
        errors,
        "UNKNOWN_RELATION",
        `plan.joins[${index}].relationId`,
        "La jointure n'est pas rattachée au modèle source ou aux jointures précédentes.",
        "fromModelId déjà présent",
        relation.fromModelId,
      );
      continue;
    }
    if (joinsSeen.has(relation.toModelId)) {
      err(
        errors,
        "JOIN_CYCLE",
        `plan.joins[${index}].relationId`,
        "Modèle déjà joint (cycle ou doublon interdit).",
        "nouveau modèle",
        relation.toModelId,
      );
      continue;
    }
    const target = models.get(relation.toModelId);
    if (target === undefined) {
      err(
        errors,
        "UNKNOWN_MODEL",
        `plan.joins[${index}].relationId`,
        "Modèle cible hors périmètre.",
        "modèle autorisé",
        relation.toModelId,
      );
      continue;
    }
    const fromModel = models.get(relation.fromModelId);
    if (
      fromModel === undefined ||
      fieldByAlias(fromModel, relation.fromField) === undefined ||
      fieldByAlias(target, relation.toField) === undefined
    ) {
      err(
        errors,
        "UNKNOWN_FIELD",
        `plan.joins[${index}].relationId`,
        "Champs de jointure introuvables.",
        "champs du catalogue",
      );
      continue;
    }
    joinsSeen.add(target.modelId);
    scope.models.set(target.modelId, target);
    scope.aliases.set(target.modelId, target);
  }

  if (plan.where !== undefined) {
    if (!Array.isArray(plan.where))
      err(errors, "INVALID_PLAN", "plan.where", "where doit être un tableau.");
    else {
      if (plan.where.length > 50)
        err(errors, "PLAN_TOO_COMPLEX", "plan.where", "Trop de filtres (max 50).");
      plan.where.forEach((condition, index) => {
        isCondition(condition, `plan.where[${index}]`, scope);
      });
    }
  }

  const metricsRaw = plan.metrics;
  const groupRaw = plan.groupBy;
  const selectRaw = plan.select;
  if (metricsRaw !== undefined && !Array.isArray(metricsRaw))
    err(errors, "INVALID_PLAN", "plan.metrics", "metrics doit être un tableau.");
  if (groupRaw !== undefined && !Array.isArray(groupRaw))
    err(errors, "INVALID_PLAN", "plan.groupBy", "groupBy doit être un tableau.");
  if (selectRaw !== undefined && !Array.isArray(selectRaw))
    err(errors, "INVALID_PLAN", "plan.select", "select doit être un tableau.");
  const metrics = Array.isArray(metricsRaw) ? metricsRaw : [];
  const groupBy = Array.isArray(groupRaw) ? groupRaw : [];
  const select = Array.isArray(selectRaw) ? selectRaw : [];
  const aggregate = metrics.length > 0 || groupBy.length > 0;
  if (aggregate && select.length > 0) {
    err(
      errors,
      "INVALID_PLAN",
      "plan.select",
      "select ne peut pas être combiné avec metrics/groupBy.",
    );
  }
  if (!aggregate && select.length === 0) {
    err(
      errors,
      "INVALID_PLAN",
      "plan.select",
      "Un plan sans agrégation doit définir select.",
      "au moins une colonne",
      "aucune",
    );
  }
  if (select.length > 50)
    err(errors, "PLAN_TOO_COMPLEX", "plan.select", "Trop de colonnes sélectionnées (max 50).");
  if (groupBy.length > 20)
    err(errors, "PLAN_TOO_COMPLEX", "plan.groupBy", "Trop de colonnes de groupement (max 20).");
  if (metrics.length > 20)
    err(errors, "PLAN_TOO_COMPLEX", "plan.metrics", "Trop de métriques (max 20).");

  const outputs = new Set<string>();
  const fieldOutputAliases = new Map<string, string>();
  const ambiguousFieldAliases = new Set<string>();
  const mapFieldOutput = (fieldAlias: string, outputAlias: string): void => {
    const existing = fieldOutputAliases.get(fieldAlias);
    if (existing !== undefined && existing !== outputAlias) ambiguousFieldAliases.add(fieldAlias);
    else fieldOutputAliases.set(fieldAlias, outputAlias);
  };
  if (!aggregate) {
    for (const [index, item] of select.entries()) {
      if (
        !isObject(item) ||
        !keysAllowed(item, ["alias", "expr"], ["alias", "expr"]) ||
        typeof item.alias !== "string" ||
        !IDENT.test(item.alias)
      ) {
        err(
          errors,
          "INVALID_PLAN",
          `plan.select[${index}]`,
          "Colonne de sélection invalide : chaque élément doit contenir exactement alias et expr.",
          '{"alias":"...","expr":...}',
          isObject(item) ? Object.keys(item).join(", ") : typeof item,
        );
        continue;
      }
      if (outputs.has(item.alias)) {
        err(
          errors,
          "INVALID_PLAN",
          `plan.select[${index}].alias`,
          "Alias de sortie dupliqué.",
          "alias unique",
          item.alias,
        );
        continue;
      }
      const result = validateExpr(item.expr, `plan.select[${index}].expr`, scope);
      if (result !== null) {
        outputs.add(item.alias);
        if (result.field !== undefined) mapFieldOutput(result.field.alias, item.alias);
      }
    }
  } else {
    for (const [index, entry] of groupBy.entries()) {
      const result = validateExpr(entry, `plan.groupBy[${index}]`, scope);
      if (result === null) continue;
      if (!isObject(entry) || entry.kind !== "field") {
        err(
          errors,
          "INVALID_GROUPING",
          `plan.groupBy[${index}]`,
          "groupBy v1 exige des références de champ.",
          "field",
          String((entry as { kind?: string }).kind),
        );
        continue;
      }
      if (result.field === undefined) {
        err(errors, "INVALID_GROUPING", `plan.groupBy[${index}]`, "Champ de groupement invalide.");
        continue;
      }
      if (!result.field.groupable) {
        err(
          errors,
          "FIELD_NOT_GROUPABLE",
          `plan.groupBy[${index}]`,
          `Le champ '${result.field.label}' n'est pas groupable.`,
          "champ groupable",
          result.field.label,
        );
        continue;
      }
      if (outputs.has(result.field.alias)) {
        err(
          errors,
          "INVALID_GROUPING",
          `plan.groupBy[${index}]`,
          "Colonne de groupement dupliquée.",
          "alias unique",
          result.field.alias,
        );
        continue;
      }
      outputs.add(result.field.alias);
      mapFieldOutput(result.field.alias, result.field.alias);
    }
    const metricAliases = new Set<string>();
    for (const [index, entry] of metrics.entries()) {
      if (
        !isObject(entry) ||
        !keysAllowed(entry, ["alias", "op"], ["alias", "op", "arg"]) ||
        typeof entry.alias !== "string" ||
        !IDENT.test(entry.alias) ||
        typeof entry.op !== "string" ||
        !METRIC_OPS.includes(entry.op as MetricOp)
      ) {
        err(
          errors,
          "INVALID_PLAN",
          `plan.metrics[${index}]`,
          "Métrique invalide.",
          '{"alias":"...","op":"sum","arg":...}',
        );
        continue;
      }
      if (outputs.has(entry.alias)) {
        err(
          errors,
          "INVALID_PLAN",
          `plan.metrics[${index}].alias`,
          "Alias de métrique dupliqué.",
          "alias unique",
          entry.alias,
        );
        continue;
      }
      metricAliases.add(entry.alias);
      const op = entry.op as MetricOp;
      if (op === "count" && entry.arg === undefined) {
        outputs.add(entry.alias);
        continue;
      }
      if (entry.arg === undefined) {
        err(
          errors,
          "INVALID_AGGREGATE",
          `plan.metrics[${index}].arg`,
          `La métrique '${op}' exige une expression.`,
          "expression",
        );
        continue;
      }
      const arg = validateExpr(entry.arg, `plan.metrics[${index}].arg`, scope);
      if (arg === null) continue;
      if (arg.field !== undefined && !arg.field.aggregatable) {
        err(
          errors,
          "FIELD_NOT_AGGREGATABLE",
          `plan.metrics[${index}].arg`,
          `Le champ '${arg.field.label}' n'est pas agrégeable.`,
          "champ agrégeable",
          arg.field.label,
        );
        continue;
      }
      if ((op === "sum" || op === "avg" || op === "median") && arg.type !== "number") {
        err(
          errors,
          "TYPE_MISMATCH",
          `plan.metrics[${index}].arg`,
          `La métrique '${op}' exige un champ numérique.`,
          "number",
          arg.type,
        );
        continue;
      }
      outputs.add(entry.alias);
    }
    const metricOutputs = new Set([...metricAliases]);
    if (plan.having !== undefined) {
      if (!Array.isArray(plan.having))
        err(errors, "INVALID_PLAN", "plan.having", "having doit être un tableau.");
      else if (plan.having.length > 20)
        err(errors, "PLAN_TOO_COMPLEX", "plan.having", "Trop de conditions having (max 20).");
      else {
        const havingScope: Scope = {
          ...scope,
          errors,
        };
        for (const [index, condition] of plan.having.entries()) {
          validateHaving(condition, `plan.having[${index}]`, havingScope, metricOutputs);
        }
      }
    }
  }

  if (plan.orderBy !== undefined) {
    if (!Array.isArray(plan.orderBy))
      err(errors, "INVALID_PLAN", "plan.orderBy", "orderBy doit être un tableau.");
    else if (plan.orderBy.length > 10)
      err(errors, "PLAN_TOO_COMPLEX", "plan.orderBy", "Trop de tris (max 10).");
    else {
      for (const [index, item] of plan.orderBy.entries()) {
        if (
          !isObject(item) ||
          !keysAllowed(item, ["target", "direction"], ["target", "direction"]) ||
          typeof item.target !== "string" ||
          (item.direction !== "asc" && item.direction !== "desc")
        ) {
          err(
            errors,
            "INVALID_ORDER",
            `plan.orderBy[${index}]`,
            "Tri invalide : chaque élément doit contenir exactement target et direction.",
            '{"target":"alias","direction":"asc|desc"}',
          );
          continue;
        }
        if (!outputs.has(item.target) && !fieldOutputAliases.has(item.target)) {
          err(
            errors,
            "INVALID_ORDER",
            `plan.orderBy[${index}].target`,
            `La cible '${item.target}' n'est ni un alias de sortie ni un champ sélectionné/groupé.`,
            `alias de sortie (${[...outputs].join(", ")}) ou champ sélectionné`,
            item.target,
          );
        } else if (ambiguousFieldAliases.has(item.target)) {
          err(
            errors,
            "INVALID_ORDER",
            `plan.orderBy[${index}].target`,
            `Le champ '${item.target}' est sélectionné sous plusieurs alias ; utilisez l'alias de sortie explicite.`,
            "alias de sortie",
            item.target,
          );
        }
      }
    }
  }
  if (plan.limit !== undefined) {
    if (
      !Number.isInteger(plan.limit) ||
      (plan.limit as number) < 1 ||
      (plan.limit as number) > catalog.maxLimit
    ) {
      err(
        errors,
        "INVALID_PLAN",
        "plan.limit",
        `limit doit être un entier entre 1 et ${catalog.maxLimit}.`,
        `1..${catalog.maxLimit}`,
        String(plan.limit),
      );
    }
  }

  for (const [index, [name, value]] of Object.entries(raw.testVariables).entries()) {
    const type = parameters.get(name);
    if (type === undefined && scope.rejectedParameters.has(name)) continue;
    if (type === undefined) {
      err(
        errors,
        "INVALID_TEST_VARIABLE",
        `testVariables.${name}`,
        `Variable de test inconnue : '${name}'.`,
        "paramètre déclaré",
        name,
      );
      continue;
    }
    if (!validateTestVariable(type, value)) {
      err(
        errors,
        "INVALID_TEST_VARIABLE",
        `testVariables.${name}`,
        `Valeur de test invalide pour '${name}'.`,
        type,
        typeof value,
      );
    }
    void index;
  }
  for (const [name, type] of parameters) {
    if (!Object.hasOwn(raw.testVariables, name)) {
      err(
        errors,
        "MISSING_TEST_VARIABLE",
        `testVariables.${name}`,
        `Valeur de test manquante pour '${name}'.`,
        type,
        "absente",
      );
    }
  }
  // Ensure the raw tree has no unknown keys in expressions by reusing strict expr validation above.
  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: { ...(raw as BusinessViewPlan), __validated: true } as ValidatedBusinessViewPlan,
    errors: [],
  };
}

function validateHaving(
  raw: unknown,
  path: string,
  scope: Scope,
  metricAliases: ReadonlySet<string>,
): void {
  if (!isObject(raw)) {
    err(scope.errors, "INVALID_HAVING", path, "Condition having invalide.");
    return;
  }
  if (raw.kind === "logical" || raw.kind === "not") {
    if (raw.kind === "logical") {
      if (!Array.isArray(raw.args) || raw.args.length === 0) {
        err(scope.errors, "INVALID_HAVING", path, "Condition having logique invalide.");
        return;
      }
      raw.args.forEach((arg, index) => {
        validateHaving(arg, `${path}.args[${index}]`, scope, metricAliases);
      });
    } else {
      validateHaving(raw.arg, `${path}.arg`, scope, metricAliases);
    }
    return;
  }
  if (raw.kind !== "compare" || typeof raw.op !== "string") {
    err(
      scope.errors,
      "INVALID_HAVING",
      path,
      "having accepte uniquement des comparaisons sur des métriques.",
    );
    return;
  }
  if (
    !isObject(raw.left) ||
    raw.left.kind !== "field" ||
    typeof raw.left.field !== "string" ||
    !metricAliases.has(raw.left.field)
  ) {
    err(
      scope.errors,
      "INVALID_HAVING",
      `${path}.left`,
      "Le côté gauche de having doit être un alias de métrique.",
      [...metricAliases].join(", "),
      JSON.stringify(raw.left),
    );
    return;
  }
  const allowed = ["eq", "neq", "gt", "gte", "lt", "lte", "between", "in", "notIn"];
  if (!allowed.includes(raw.op)) {
    err(
      scope.errors,
      "UNSUPPORTED_OPERATOR",
      `${path}.op`,
      `Opérateur '${raw.op}' non supporté dans having.`,
      allowed.join(", "),
      raw.op,
    );
    return;
  }
  if (raw.op === "between") {
    if (raw.min === undefined || raw.max === undefined) {
      err(scope.errors, "INVALID_HAVING", path, "having between exige min et max.");
      return;
    }
    validateExpr(raw.min, `${path}.min`, scope);
    validateExpr(raw.max, `${path}.max`, scope);
    return;
  }
  if (raw.op === "in" || raw.op === "notIn") {
    if (!Array.isArray(raw.values) || raw.values.length === 0) {
      err(scope.errors, "INVALID_HAVING", `${path}.values`, "having in exige values.");
    }
    return;
  }
  if (raw.right === undefined) {
    err(scope.errors, "INVALID_HAVING", `${path}.right`, "having exige une valeur à droite.");
    return;
  }
  const right = validateExpr(raw.right, `${path}.right`, scope);
  if (
    right !== null &&
    right.type !== "number" &&
    right.type !== "boolean" &&
    right.type !== "string"
  ) {
    err(scope.errors, "TYPE_MISMATCH", `${path}.right`, "Valeur having invalide.");
  }
}

export function validateBusinessViewResponse(
  json: string,
  catalog: BusinessViewCatalog,
):
  | { ok: true; kind: "clarification" | "impossible"; response: BusinessViewClarificationResponse }
  | BusinessViewValidation {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return { ok: false, errors: [{ code: "INVALID_JSON", path: "$", message: "JSON invalide." }] };
  }
  if (
    isObject(raw) &&
    raw.dslVersion === BUSINESS_VIEW_DSL_VERSION &&
    raw.kind === "clarification" &&
    typeof raw.question === "string" &&
    Array.isArray(raw.reasons)
  ) {
    return {
      ok: true,
      kind: "clarification",
      response: raw as unknown as BusinessViewClarificationResponse,
    };
  }
  if (
    isObject(raw) &&
    raw.dslVersion === BUSINESS_VIEW_DSL_VERSION &&
    raw.kind === "impossible" &&
    typeof raw.reason === "string"
  ) {
    return {
      ok: true,
      kind: "impossible",
      response: raw as unknown as BusinessViewClarificationResponse,
    };
  }
  return validateBusinessViewPlan(json, catalog);
}

export type BusinessViewClarificationResponse = BusinessViewPlanResponse extends infer T
  ? T extends { kind: "clarification" | "impossible" }
    ? T
    : never
  : never;
