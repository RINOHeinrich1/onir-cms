export const BUSINESS_VIEW_DSL_VERSION = 1 as const;

export type BusinessViewFieldType =
  | "string"
  | "number"
  | "boolean"
  | "date"
  | "datetime"
  | "select"
  | "multi";

import type {
  BusinessViewParameterDefinition,
  BusinessViewParameterMapping,
  BusinessViewParameterOption,
  BusinessViewParameterType,
  ParameterRuntimeDefaults,
  ParameterSource,
} from "./parameter-contract";

export type {
  BusinessViewParameterDefinition,
  BusinessViewParameterMapping,
  BusinessViewParameterOption,
  BusinessViewParameterType,
  ParameterRuntimeDefaults,
  ParameterSource,
};
export type ParameterDefinition = BusinessViewParameterDefinition;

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
export type ParamOrderItem = Readonly<{ kind: "param"; name: string }>;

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
  orderBy?: readonly (OrderItem | ParamOrderItem)[];
  limit?: number | ParamExpr;
  parameters?: readonly ParameterDefinition[];
}>;

export type BusinessViewPlan = Readonly<{
  dslVersion: typeof BUSINESS_VIEW_DSL_VERSION;
  kind: "plan";
  plan: BusinessViewPlanBody;
  testVariables: Readonly<Record<string, unknown>>;
  runtimeDefaults?: ParameterRuntimeDefaults;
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
  oneOf: [
    {
      type: "object",
      additionalProperties: false,
      required: ["dslVersion", "kind", "plan", "testVariables"],
      properties: {
        dslVersion: {
          const: 1,
        },
        kind: {
          const: "plan",
        },
        testVariables: {
          type: "object",
        },
        runtimeDefaults: {
          type: "object",
        },
        plan: {
          $ref: "#/$defs/planBody",
        },
      },
    },
    {
      type: "object",
      additionalProperties: false,
      required: ["dslVersion", "kind", "question", "reasons"],
      properties: {
        dslVersion: {
          const: 1,
        },
        kind: {
          const: "clarification",
        },
        question: {
          type: "string",
        },
        reasons: {
          type: "array",
          items: {
            type: "string",
          },
        },
        suggestions: {
          type: "array",
          items: {
            type: "string",
          },
        },
      },
    },
    {
      type: "object",
      additionalProperties: false,
      required: ["dslVersion", "kind", "reason"],
      properties: {
        dslVersion: {
          const: 1,
        },
        kind: {
          const: "impossible",
        },
        reason: {
          type: "string",
        },
        missingFields: {
          type: "array",
          items: {
            type: "string",
          },
        },
        modelsInspected: {
          type: "array",
          items: {
            type: "string",
          },
        },
      },
    },
  ],
  $defs: {
    expr: {
      oneOf: [
        {
          type: "object",
          additionalProperties: false,
          required: ["kind", "field"],
          properties: {
            kind: {
              const: "field",
            },
            field: {
              type: "string",
            },
            modelId: {
              type: "string",
            },
          },
        },
        {
          type: "object",
          additionalProperties: false,
          required: ["kind", "value"],
          properties: {
            kind: {
              const: "literal",
            },
            value: {
              type: ["string", "number", "boolean", "null"],
            },
          },
        },
        {
          type: "object",
          additionalProperties: false,
          required: ["kind", "name"],
          properties: {
            kind: {
              const: "param",
            },
            name: {
              type: "string",
            },
          },
        },
        {
          type: "object",
          additionalProperties: false,
          required: ["kind", "op", "left"],
          properties: {
            kind: {
              const: "compare",
            },
            op: {
              enum: [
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
              ],
            },
            left: {
              $ref: "#/$defs/expr",
            },
            right: {
              $ref: "#/$defs/expr",
            },
            values: {
              type: "array",
              items: {
                type: ["string", "number", "boolean"],
              },
            },
            min: {
              $ref: "#/$defs/expr",
            },
            max: {
              $ref: "#/$defs/expr",
            },
          },
        },
        {
          type: "object",
          additionalProperties: false,
          required: ["kind", "op", "args"],
          properties: {
            kind: {
              const: "logical",
            },
            op: {
              enum: ["and", "or"],
            },
            args: {
              type: "array",
              minItems: 1,
              items: {
                $ref: "#/$defs/expr",
              },
            },
          },
        },
        {
          type: "object",
          additionalProperties: false,
          required: ["kind", "arg"],
          properties: {
            kind: {
              const: "not",
            },
            arg: {
              $ref: "#/$defs/expr",
            },
          },
        },
        {
          type: "object",
          additionalProperties: false,
          required: ["kind", "op", "left", "right"],
          properties: {
            kind: {
              const: "arithmetic",
            },
            op: {
              enum: ["+", "-", "*", "/", "%"],
            },
            left: {
              $ref: "#/$defs/expr",
            },
            right: {
              $ref: "#/$defs/expr",
            },
          },
        },
        {
          type: "object",
          additionalProperties: false,
          required: ["kind", "when"],
          properties: {
            kind: {
              const: "case",
            },
            when: {
              type: "array",
              minItems: 1,
              items: {
                type: "object",
                additionalProperties: false,
                required: ["condition", "then"],
                properties: {
                  condition: {
                    $ref: "#/$defs/expr",
                  },
                  // biome-ignore lint/suspicious/noThenProperty: clé DSL obligatoire
                  then: {
                    $ref: "#/$defs/expr",
                  },
                },
              },
            },
            else: {
              $ref: "#/$defs/expr",
            },
          },
        },
        {
          type: "object",
          additionalProperties: false,
          required: ["kind", "name", "args"],
          properties: {
            kind: {
              const: "call",
            },
            name: {
              enum: ["round", "abs", "lower", "upper", "coalesce", "nullif"],
            },
            args: {
              type: "array",
              items: {
                $ref: "#/$defs/expr",
              },
            },
          },
        },
      ],
    },
    selectItem: {
      type: "object",
      additionalProperties: false,
      required: ["alias", "expr"],
      properties: {
        alias: {
          type: "string",
        },
        expr: {
          $ref: "#/$defs/expr",
        },
      },
    },
    orderItem: {
      type: "object",
      additionalProperties: false,
      required: ["target", "direction"],
      properties: {
        target: {
          type: "string",
        },
        direction: {
          enum: ["asc", "desc"],
        },
      },
    },
    parameterItem: {
      type: "object",
      additionalProperties: false,
      required: ["name", "type"],
      properties: {
        name: {
          type: "string",
        },
        type: {
          enum: ["string", "integer", "number", "boolean", "date", "datetime", "enum", "multi"],
        },
        allowedSources: {
          type: "array",
          minItems: 1,
          uniqueItems: true,
          items: { enum: ["system", "actor", "runtime", "template", "assistant"] },
        },
        required: {
          type: "boolean",
        },
        nullable: {
          type: "boolean",
        },
        label: {
          type: "string",
          maxLength: 160,
        },
        description: {
          type: "string",
        },
        options: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["value", "label"],
            properties: {
              value: { type: "string" },
              label: { type: "string" },
              description: { type: "string" },
            },
          },
        },
        min: { type: "number" },
        max: { type: "number" },
        pattern: { type: "string", maxLength: 200 },
        maxItems: { type: "integer", minimum: 1, maximum: 50 },
        sensitive: { type: "boolean" },
        mapping: { type: "object" },
      },
    },
    metricItem: {
      type: "object",
      additionalProperties: false,
      required: ["alias", "op"],
      properties: {
        alias: {
          type: "string",
        },
        op: {
          enum: ["count", "countDistinct", "sum", "avg", "min", "max", "median"],
        },
        arg: {
          $ref: "#/$defs/expr",
        },
      },
    },
    joinItem: {
      type: "object",
      additionalProperties: false,
      required: ["relationId", "type"],
      properties: {
        relationId: {
          type: "string",
        },
        type: {
          enum: ["inner", "left"],
        },
        alias: {
          type: "string",
        },
      },
    },
    planBody: {
      type: "object",
      additionalProperties: false,
      required: ["source"],
      properties: {
        source: {
          type: "object",
          additionalProperties: false,
          required: ["modelId"],
          properties: {
            modelId: {
              type: "string",
            },
          },
        },
        joins: {
          type: "array",
          items: {
            $ref: "#/$defs/joinItem",
          },
        },
        select: {
          type: "array",
          items: {
            $ref: "#/$defs/selectItem",
          },
        },
        where: {
          type: "array",
          items: {
            $ref: "#/$defs/expr",
          },
        },
        groupBy: {
          type: "array",
          items: {
            $ref: "#/$defs/expr",
          },
        },
        metrics: {
          type: "array",
          items: {
            $ref: "#/$defs/metricItem",
          },
        },
        having: {
          type: "array",
          items: {
            $ref: "#/$defs/expr",
          },
        },
        orderBy: {
          type: "array",
          items: {
            $ref: "#/$defs/orderItem",
          },
        },
        limit: {
          oneOf: [
            { type: "integer", minimum: 1, maximum: 1000 },
            {
              type: "object",
              additionalProperties: false,
              required: ["kind", "name"],
              properties: {
                kind: { const: "param" },
                name: { type: "string" },
              },
            },
          ],
        },
        parameters: {
          type: "array",
          items: {
            $ref: "#/$defs/parameterItem",
          },
        },
      },
    },
  },
} as const;
