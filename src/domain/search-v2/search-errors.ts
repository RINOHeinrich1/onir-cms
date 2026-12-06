export type SearchErrorCode =
  | "INVALID_JSON"
  | "INVALID_PLAN"
  | "PLAN_TOO_COMPLEX"
  | "UNKNOWN_FIELD"
  | "UNSUPPORTED_OPERATOR"
  | "INVALID_VALUE"
  | "INVALID_PATTERN"
  | "DUPLICATE_STRATEGY_ID"
  | "COMPILATION_ERROR";

/** Positions numériques uniquement : jamais de valeurs non fiables dans les erreurs. */
export type SearchPlanError = Readonly<{
  code: SearchErrorCode;
  section: "plan" | "filters" | "strategies";
  index?: number;
  conditionIndex?: number;
}>;
