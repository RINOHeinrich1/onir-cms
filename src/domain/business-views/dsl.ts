export const BUSINESS_VIEW_DSL_VERSION = 1 as const;

export type BusinessViewFieldType = "string" | "number" | "boolean" | "date" | "select" | "multi";

export type BusinessViewParameterType = "string" | "number" | "boolean" | "date";

export type FieldRef = Readonly<{ kind: "field"; field: string; modelId?: string }>;
export type LiteralExpr = Readonly<{ kind: "literal"; value: string | number | boolean | null }>;
export type ParamExpr = Readonly<{ kind: "param"; name: string }>;
export type CompareOp =
  | "eq"
  | "neq"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "between"
  | "in"
  | "notIn"
  | "isNull"
  | "notNull"
  | "contains"
  | "startsWith"
  | "endsWith"
  | "arrayContains"
  | "arrayOverlaps";

export type CompareExpr = Readonly<{
  kind: "compare";
  op: CompareOp;
  left: Expr;
  right?: Expr;
  values?: readonly (string | number | boolean)[];
  min?: Expr;
  max?: Expr;
}>;
export type LogicalExpr = Readonly<{
  kind: "logical";
  op: "and" | "or";
  args: readonly Expr[];
}>;
export type NotExpr = Readonly<{ kind: "not"; arg: Expr }>;
export type ArithmeticExpr = Readonly<{
  kind: "arithmetic";
  op: "+" | "-" | "*" | "/" | "%";
  left: Expr;
  right: Expr;
}>;
export type CaseExpr = Readonly<{
  kind: "case";
  when: readonly { condition: Expr; then: Expr }[];
  else?: Expr;
}>;
export type FunctionName = "round" | "abs" | "lower" | "upper" | "coalesce" | "nullif";
export type FunctionExpr = Readonly<{
  kind: "call";
  name: FunctionName;
  args: readonly Expr[];
}>;

export type Expr =
  | FieldRef
  | LiteralExpr
  | ParamExpr
  | CompareExpr
  | LogicalExpr
  | NotExpr
  | ArithmeticExpr
  | CaseExpr
  | FunctionExpr;

export type MetricOp = "count" | "countDistinct" | "sum" | "avg" | "min" | "max" | "median";

export type Metric = Readonly<{
  alias: string;
  op: MetricOp;
  arg?: Expr;
}>;

export type SelectItem = Readonly<{ alias: string; expr: Expr }>;
export type OrderItem = Readonly<{ target: string; direction: "asc" | "desc" }>;
export type ParameterDefinition = Readonly<{
  name: string;
  type: BusinessViewParameterType;
  required?: boolean;
}>;
export type JoinClause = Readonly<{
  relationId: string;
  type: "inner" | "left";
  alias?: string;
}>;

export type BusinessViewPlanBody = Readonly<{
  source: Readonly<{ modelId: string }>;
  joins?: readonly JoinClause[];
  select?: readonly SelectItem[];
  where?: readonly Expr[];
  groupBy?: readonly Expr[];
  metrics?: readonly Metric[];
  having?: readonly Expr[];
  orderBy?: readonly OrderItem[];
  limit?: number;
  parameters?: readonly ParameterDefinition[];
}>;

export type BusinessViewPlan = Readonly<{
  dslVersion: typeof BUSINESS_VIEW_DSL_VERSION;
  kind: "plan";
  plan: BusinessViewPlanBody;
  testVariables: Readonly<Record<string, unknown>>;
}>;

export type BusinessViewClarification = Readonly<{
  dslVersion: typeof BUSINESS_VIEW_DSL_VERSION;
  kind: "clarification";
  question: string;
  reasons: readonly string[];
  suggestions?: readonly string[];
}>;

export type BusinessViewImpossible = Readonly<{
  dslVersion: typeof BUSINESS_VIEW_DSL_VERSION;
  kind: "impossible";
  reason: string;
  missingFields?: readonly string[];
  modelsInspected?: readonly string[];
}>;

export type BusinessViewPlanResponse =
  | BusinessViewPlan
  | BusinessViewClarification
  | BusinessViewImpossible;

export const BUSINESS_VIEW_PLAN_JSON_SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://onir-cms.local/business-view/dsl/v1",
  title: "BusinessViewPlan v1",
  type: "object",
  additionalProperties: false,
  required: ["dslVersion", "kind"],
  properties: {
    dslVersion: { const: 1 },
    kind: { enum: ["plan", "clarification", "impossible"] },
    plan: { type: "object" },
    testVariables: { type: "object" },
    question: { type: "string" },
    reasons: { type: "array", items: { type: "string" } },
    suggestions: { type: "array", items: { type: "string" } },
    reason: { type: "string" },
    missingFields: { type: "array", items: { type: "string" } },
    modelsInspected: { type: "array", items: { type: "string" } },
  },
} as const;
