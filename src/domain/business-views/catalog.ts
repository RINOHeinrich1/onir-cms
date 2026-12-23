import type { BusinessViewFieldType } from "./dsl";

export type SemanticField = Readonly<{
  alias: string;
  path: string;
  column?: string;
  label: string;
  type: BusinessViewFieldType;
  nullable: boolean;
  filterable: boolean;
  groupable: boolean;
  aggregatable: boolean;
  operators?: readonly string[];
}>;

export type SemanticRelation = Readonly<{
  id: string;
  fromModelId: string;
  fromField: string;
  toModelId: string;
  toField: string;
}>;

export type SemanticModel = Readonly<{
  modelId: string;
  modelVersion: number;
  ownershipPolicy?: "shared" | "owner";
  label: string;
  view?: Readonly<{ schema: string; table: string }>;
  fields: readonly SemanticField[];
}>;

export type BusinessViewCatalog = Readonly<{
  organizationId: string;
  models: readonly SemanticModel[];
  relations: readonly SemanticRelation[];
  maxLimit: number;
}>;

export type BusinessViewErrorCode =
  | "INVALID_JSON"
  | "INVALID_PLAN"
  | "DSL_VERSION_UNSUPPORTED"
  | "UNKNOWN_MODEL"
  | "UNKNOWN_FIELD"
  | "FIELD_NOT_FILTERABLE"
  | "FIELD_NOT_GROUPABLE"
  | "FIELD_NOT_AGGREGATABLE"
  | "TYPE_MISMATCH"
  | "UNSUPPORTED_OPERATOR"
  | "UNKNOWN_PARAMETER"
  | "MISSING_TEST_VARIABLE"
  | "INVALID_TEST_VARIABLE"
  | "UNKNOWN_RELATION"
  | "JOIN_CYCLE"
  | "INVALID_AGGREGATE"
  | "INVALID_GROUPING"
  | "INVALID_HAVING"
  | "INVALID_ORDER"
  | "PLAN_TOO_COMPLEX"
  | "FORBIDDEN_FIELD"
  | "COMPILATION_FAILED"
  | "EXECUTION_FAILED"
  | "LOCKED_SECTION_MODIFIED"
  | "AI_FAILED"
  | "INVALID_PARAMETER_DEFINITION"
  | "SOURCE_NOT_ALLOWED"
  | "UNKNOWN_PARAMETER_SOURCE"
  | "RUNTIME_DEFAULT_UNKNOWN_PARAMETER"
  | "RUNTIME_DEFAULT_FORBIDDEN_SOURCE"
  | "INVALID_RUNTIME_DEFAULT"
  | "INVALID_LIMIT_PARAMETER"
  | "AMBIGUOUS_OPTIONAL_PREDICATE";

export type BusinessViewError = Readonly<{
  code: BusinessViewErrorCode;
  path: string;
  message: string;
  expected?: string;
  received?: string;
}>;
