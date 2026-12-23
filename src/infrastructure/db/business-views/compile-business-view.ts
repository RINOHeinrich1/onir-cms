import { createHash } from "node:crypto";
import type {
  BusinessViewCatalog,
  BusinessViewError,
  SemanticField,
  SemanticModel,
} from "@/domain/business-views/catalog";
import type {
  BusinessViewPlan,
  CompareOp,
  Expr,
  Metric,
  MetricOp,
} from "@/domain/business-views/dsl";
import {
  type ValidatedBusinessViewPlan,
  validateBusinessViewPlan,
} from "@/domain/business-views/validation";

export const BUSINESS_VIEW_COMPILER_VERSION = "1.0.0";

export type CompiledParameter = Readonly<{
  name: string;
  type: string;
  value: unknown;
}>;

export type CompiledOutputColumn = Readonly<{
  alias: string;
  type: string;
}>;

export type CompiledBusinessView = Readonly<{
  sql: string;
  params: readonly CompiledParameter[];
  outputColumns: readonly CompiledOutputColumn[];
  referencedModels: readonly string[];
  referencedFields: readonly string[];
  modelVersions: Readonly<Record<string, number>>;
  planHash: string;
  sqlHash: string;
  dslVersion: 1;
  compilerVersion: string;
  sourceMode: "sql_view" | "jsonb" | "mixed";
}>;

export type CompileBusinessViewResult =
  | { ok: true; value: CompiledBusinessView; errors: [] }
  | { ok: false; errors: readonly BusinessViewError[] };

type ParamType = "uuid" | "number" | "string" | "boolean" | "date" | "text[]" | "numeric[]";

type CompilerContext = {
  catalog: BusinessViewCatalog;
  plan: ValidatedBusinessViewPlan;
  organizationId: string;
  parameterValues: Readonly<Record<string, unknown>>;
  params: CompiledParameter[];
  paramPlaceholders: Map<string, string>;
  aliases: Map<string, string>;
  models: Map<string, SemanticModel>;
  sourceModelId: string;
  modelParamNames: Map<string, string>;
  outputAliases: Map<string, string>;
  orderTargets: Map<string, string>;
  metricExpressions: Map<string, string>;
  sourceModes: Set<"sql_view" | "jsonb">;
  sourceSqlWhere?: string[];
};

function fail(errors: readonly BusinessViewError[]): CompileBusinessViewResult {
  return { ok: false, errors };
}

function quoteIdent(value: string): string {
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,79}$/.test(value)) {
    throw new Error(`Identifiant invalide : ${value}`);
  }
  return `"${value}"`;
}

function quoteLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function fieldByAlias(model: SemanticModel, alias: string): SemanticField {
  const field = model.fields.find((entry) => entry.alias === alias || entry.path === alias);
  if (field === undefined) throw new Error(`Champ introuvable : ${model.modelId}.${alias}`);
  return field;
}

function addParam(ctx: CompilerContext, name: string, type: ParamType, value: unknown): string {
  const key = `${name}:${type}`;
  const existing = ctx.paramPlaceholders.get(key);
  if (existing !== undefined) return existing;
  const index = ctx.params.length + 1;
  const placeholder = `$${index}`;
  ctx.params.push({ name, type, value });
  ctx.paramPlaceholders.set(key, placeholder);
  return placeholder;
}

function castParam(placeholder: string, type: ParamType): string {
  if (type === "uuid") return `${placeholder}::uuid`;
  if (type === "number") return `${placeholder}::numeric`;
  if (type === "date") return `${placeholder}::date`;
  if (type === "boolean") return `${placeholder}::boolean`;
  if (type === "text[]") return `${placeholder}::text[]`;
  if (type === "numeric[]") return `${placeholder}::numeric[]`;
  return `${placeholder}::text`;
}

function parameterDefinition(ctx: CompilerContext, name: string) {
  return (ctx.plan.plan.parameters ?? []).find((parameter) => parameter.name === name);
}
function parameterParamType(definition: { type: string }): ParamType {
  if (definition.type === "integer" || definition.type === "number") return "number";
  if (definition.type === "boolean") return "boolean";
  if (definition.type === "date") return "date";
  if (definition.type === "multi") return "text[]";
  return "string";
}
function parameterFieldType(definition: { type: string }): string {
  if (definition.type === "integer") return "number";
  if (definition.type === "enum") return "select";
  if (definition.type === "multi") return "multi";
  return definition.type;
}
function compileNullParam(ctx: CompilerContext, name: string): { sql: string; type: string } {
  const definition = parameterDefinition(ctx, name);
  if (definition === undefined || definition.nullable !== true)
    throw new Error(`Valeur absente pour le paramètre ${name}`);
  const ptype = parameterParamType(definition);
  const placeholder = addParam(ctx, name, ptype, null);
  return { sql: castParam(placeholder, ptype), type: parameterFieldType(definition) };
}
function nullableParamSql(ctx: CompilerContext, raw: Expr | undefined): string | null {
  if (raw === undefined || raw.kind !== "param") return null;
  if (ctx.parameterValues[raw.name] !== null) return null;
  if (parameterDefinition(ctx, raw.name)?.nullable !== true) return null;
  return compileNullParam(ctx, raw.name).sql;
}
function scalarType(value: unknown): "string" | "number" | "boolean" | null {
  if (typeof value === "string") return "string";
  if (typeof value === "number" && Number.isFinite(value)) return "number";
  if (typeof value === "boolean") return "boolean";
  return null;
}

function castExpr(sql: string, type: string): string {
  if (type === "number") return `${sql}::numeric`;
  if (type === "date") return `${sql}::date`;
  if (type === "boolean") return `${sql}::boolean`;
  if (type === "multi") return `${sql}`;
  return `${sql}::text`;
}

function jsonbValueExpr(alias: string, path: string): string {
  return `${alias}.data -> ${quoteLiteral(path)}`;
}

function jsonbTextExpr(alias: string, path: string): string {
  return `${alias}.data ->> ${quoteLiteral(path)}`;
}

function fieldSql(
  ctx: CompilerContext,
  modelId: string,
  fieldAlias: string,
): { sql: string; type: string; field: SemanticField; model: SemanticModel } {
  const model = ctx.models.get(modelId);
  if (model === undefined) throw new Error(`Modèle introuvable : ${modelId}`);
  const field = fieldByAlias(model, fieldAlias);
  const alias = ctx.aliases.get(modelId);
  if (alias === undefined) throw new Error(`Alias introuvable : ${modelId}`);
  if (model.view !== undefined) {
    ctx.sourceModes.add("sql_view");
    const column = field.column ?? field.path;
    return {
      sql: `${alias}.${quoteIdent(column)}`,
      type: field.type,
      field,
      model,
    };
  }
  ctx.sourceModes.add("jsonb");
  if (
    model.ownershipPolicy === "owner" &&
    field.alias === "owner_id" &&
    field.column === "app_user_id"
  )
    return { sql: `${alias}.app_user_id::text`, type: "string", field, model };
  const json = jsonbValueExpr(alias, field.path);
  const text = jsonbTextExpr(alias, field.path);
  if (field.type === "number") {
    return {
      sql: `(CASE WHEN jsonb_typeof(${json}) = 'number' THEN (${text})::numeric ELSE NULL END)`,
      type: field.type,
      field,
      model,
    };
  }
  if (field.type === "date") {
    return {
      sql: `(CASE WHEN jsonb_typeof(${json}) = 'string' AND (${text}) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN (${text})::date ELSE NULL END)`,
      type: field.type,
      field,
      model,
    };
  }
  if (field.type === "datetime") {
    return {
      sql: `(CASE WHEN jsonb_typeof(${json}) = 'string' AND (${text}) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.[0-9]{1,3})?(Z|[+-][0-9]{2}:[0-9]{2})$' THEN (${text})::timestamptz ELSE NULL END)`,
      type: field.type,
      field,
      model,
    };
  }
  if (field.type === "boolean") {
    return {
      sql: `(CASE WHEN jsonb_typeof(${json}) = 'boolean' THEN (${text})::boolean ELSE NULL END)`,
      type: field.type,
      field,
      model,
    };
  }
  if (field.type === "multi") {
    return {
      sql: `(CASE WHEN jsonb_typeof(${json}) = 'array' THEN ${json} ELSE '[]'::jsonb END)`,
      type: field.type,
      field,
      model,
    };
  }
  return {
    sql: `(CASE WHEN jsonb_typeof(${json}) = 'string' THEN ${text} ELSE NULL END)`,
    type: field.type,
    field,
    model,
  };
}

function compileExpr(
  ctx: CompilerContext,
  raw: Expr,
  expectedType?: string,
): { sql: string; type: string; paramName?: string } {
  if (raw.kind === "field") {
    const modelId = raw.modelId ?? ctx.sourceModelId;
    const resolved = fieldSql(ctx, modelId, raw.field);
    return { sql: resolved.sql, type: resolved.type };
  }
  if (raw.kind === "literal") {
    if (raw.value === null) return { sql: "NULL", type: expectedType ?? "string" };
    const type = scalarType(raw.value);
    if (type === null) throw new Error("Littéral invalide");
    const name = `__literal_${ctx.params.length + 1}`;
    const placeholder = addParam(
      ctx,
      name,
      type === "number" ? "number" : type === "boolean" ? "boolean" : "string",
      raw.value,
    );
    const sql = castParam(
      placeholder,
      type === "number" ? "number" : type === "boolean" ? "boolean" : "string",
    );
    return { sql: expectedType === type ? sql : sql, type };
  }
  if (raw.kind === "param") {
    const value = ctx.parameterValues[raw.name];
    if (value === undefined) throw new Error(`Valeur absente pour le paramètre ${raw.name}`);
    if (value === null) return { ...compileNullParam(ctx, raw.name), paramName: raw.name };
    const type = scalarType(value);
    if (type === null) throw new Error(`Valeur invalide pour le paramètre ${raw.name}`);
    const paramType = type === "number" ? "number" : type === "boolean" ? "boolean" : "string";
    const placeholder = addParam(ctx, raw.name, paramType, value);
    return { sql: castParam(placeholder, paramType), type, paramName: raw.name };
  }
  if (raw.kind === "call") {
    const args = raw.args.map((arg) => compileExpr(ctx, arg));
    const joined = args.map((arg) => arg.sql).join(", ");
    if (raw.name === "coalesce")
      return { sql: `COALESCE(${joined})`, type: args[0]?.type ?? "string" };
    if (raw.name === "nullif") return { sql: `NULLIF(${joined})`, type: args[0]?.type ?? "string" };
    if (raw.name === "round") return { sql: `ROUND(${joined})`, type: "number" };
    if (raw.name === "abs") return { sql: `ABS(${joined})`, type: "number" };
    if (raw.name === "lower") return { sql: `LOWER(${joined})`, type: "string" };
    return { sql: `UPPER(${joined})`, type: "string" };
  }
  if (raw.kind === "arithmetic") {
    const left = compileExpr(ctx, raw.left);
    const right = compileExpr(ctx, raw.right);
    return { sql: `(${left.sql} ${raw.op} ${right.sql})`, type: "number" };
  }
  if (raw.kind === "case") {
    const parts = raw.when.map((branch) => {
      const condition = compileCondition(ctx, branch.condition);
      const then = compileExpr(ctx, branch.then);
      return `WHEN ${condition} THEN ${then.sql}`;
    });
    const otherwise = raw.else === undefined ? "NULL" : compileExpr(ctx, raw.else).sql;
    return {
      sql: `(CASE ${parts.join(" ")} ELSE ${otherwise} END)`,
      type: raw.else === undefined ? "string" : compileExpr(ctx, raw.else).type,
    };
  }
  if (raw.kind === "not") {
    return { sql: `(NOT (${compileCondition(ctx, raw.arg)}))`, type: "boolean" };
  }
  if (raw.kind === "logical") {
    const args = raw.args.map((arg) => `(${compileCondition(ctx, arg)})`);
    return { sql: `(${args.join(raw.op === "and" ? " AND " : " OR ")})`, type: "boolean" };
  }
  if (raw.kind === "compare") {
    return { sql: compileCompare(ctx, raw), type: "boolean" };
  }
  throw new Error(`Nœud DSL non compilé : ${String((raw as { kind?: string }).kind)}`);
}

function compileCompare(ctx: CompilerContext, raw: Extract<Expr, { kind: "compare" }>): string {
  const left = compileExpr(ctx, raw.left);
  const op = raw.op;
  if (op === "isNull") return `(${left.sql} IS NULL)`;
  if (op === "notNull") return `(${left.sql} IS NOT NULL)`;
  if (op === "between") {
    const min = compileExpr(ctx, raw.min as Expr, left.type);
    const max = compileExpr(ctx, raw.max as Expr, left.type);
    const minNull = nullableParamSql(ctx, raw.min);
    const maxNull = nullableParamSql(ctx, raw.max);
    const minCond = `${left.sql} >= ${castExpr(min.sql, left.type)}`;
    const maxCond = `${left.sql} <= ${castExpr(max.sql, left.type)}`;
    return `(${minNull === null ? minCond : `(${minNull} IS NULL OR ${minCond})`} AND ${maxNull === null ? maxCond : `(${maxNull} IS NULL OR ${maxCond})`})`;
  }
  if (op === "in" || op === "notIn") {
    if (raw.right !== undefined && raw.right.kind === "param") {
      const paramName = raw.right.name;
      const value = ctx.parameterValues[paramName];
      if (value === null && parameterDefinition(ctx, paramName)?.nullable === true) {
        const nullValue = compileNullParam(ctx, paramName);
        const condition = `${left.sql} ${op === "in" ? "= ANY" : "<> ALL"} (${nullValue.sql})`;
        return `(${nullValue.sql} IS NULL OR ${condition})`;
      }
      if (!Array.isArray(value) || value.length === 0) {
        throw new Error(`Valeur multi absente ou vide pour le paramètre ${paramName}`);
      }
      const type = left.type === "number" ? "number" : "string";
      const placeholders = value.map((item, index) => {
        const placeholder = addParam(ctx, `__in_param_${paramName}_${index + 1}`, type, item);
        return castParam(placeholder, type);
      });
      return `(${left.sql} ${op === "in" ? "IN" : "NOT IN"} (${placeholders.join(", ")}))`;
    }
    const values = raw.values ?? [];
    const type = left.type === "number" ? "number" : "string";
    const placeholders = values.map((value) => {
      const placeholder = addParam(ctx, `__in_${ctx.params.length + 1}`, type, value);
      return castParam(placeholder, type);
    });
    return `(${left.sql} ${op === "in" ? "IN" : "NOT IN"} (${placeholders.join(", ")}))`;
  }
  if (op === "arrayContains") {
    const right = compileExpr(ctx, raw.right as Expr, "string");
    const condition = `EXISTS (SELECT 1 FROM jsonb_array_elements_text(${left.sql}) AS _v WHERE _v = ${castExpr(right.sql, "string")})`;
    const rightNull = nullableParamSql(ctx, raw.right);
    return rightNull === null ? `(${condition})` : `(${rightNull} IS NULL OR (${condition}))`;
  }
  if (op === "arrayOverlaps") {
    const values = raw.values ?? [];
    const placeholders = values.map((value) => {
      const placeholder = addParam(ctx, `__overlap_${ctx.params.length + 1}`, "string", value);
      return castParam(placeholder, "string");
    });
    return `(EXISTS (SELECT 1 FROM jsonb_array_elements_text(${left.sql}) AS _v WHERE _v IN (${placeholders.join(", ")})))`;
  }
  if (raw.right === undefined) throw new Error(`Opérateur ${op} sans opérande droite`);
  const right = compileExpr(ctx, raw.right, left.type);
  const stringRight = castExpr(right.sql, "string");
  let condition: string;
  if (op === "eq") condition = `(${left.sql} = ${castExpr(right.sql, left.type)})`;
  else if (op === "neq") condition = `(${left.sql} <> ${castExpr(right.sql, left.type)})`;
  else if (op === "gt") condition = `(${left.sql} > ${castExpr(right.sql, left.type)})`;
  else if (op === "gte") condition = `(${left.sql} >= ${castExpr(right.sql, left.type)})`;
  else if (op === "lt") condition = `(${left.sql} < ${castExpr(right.sql, left.type)})`;
  else if (op === "lte") condition = `(${left.sql} <= ${castExpr(right.sql, left.type)})`;
  else if (op === "contains") condition = `(${left.sql} LIKE ('%' || ${stringRight} || '%'))`;
  else if (op === "startsWith") condition = `(${left.sql} LIKE (${stringRight} || '%'))`;
  else condition = `(${left.sql} LIKE ('%' || ${stringRight}))`;
  const rightNull = nullableParamSql(ctx, raw.right);
  return rightNull === null ? condition : `(${rightNull} IS NULL OR ${condition})`;
}

function compileCondition(ctx: CompilerContext, raw: Expr): string {
  return compileExpr(ctx, raw).sql;
}

function compileMetric(ctx: CompilerContext, metric: Metric): { sql: string; type: string } {
  const op: MetricOp = metric.op;
  if (op === "count" && metric.arg === undefined) return { sql: "COUNT(*)", type: "number" };
  const arg = metric.arg as Expr;
  const compiled = compileExpr(ctx, arg);
  if (op === "count") return { sql: `COUNT(${compiled.sql})`, type: "number" };
  if (op === "countDistinct") return { sql: `COUNT(DISTINCT ${compiled.sql})`, type: "number" };
  if (op === "sum") return { sql: `SUM(${compiled.sql}::numeric)`, type: "number" };
  if (op === "avg") return { sql: `AVG(${compiled.sql}::numeric)`, type: "number" };
  if (op === "min") return { sql: `MIN(${compiled.sql})`, type: compiled.type };
  if (op === "max") return { sql: `MAX(${compiled.sql})`, type: compiled.type };
  return {
    sql: `percentile_cont(0.5) WITHIN GROUP (ORDER BY ${compiled.sql}::numeric)`,
    type: "number",
  };
}

function sourceSql(
  ctx: CompilerContext,
  model: SemanticModel,
  alias: string,
): { from: string; joinOrg: string } {
  const orgParam = castParam(addParam(ctx, "__org", "uuid", ctx.organizationId), "uuid");
  if (model.view !== undefined) {
    ctx.sourceModes.add("sql_view");
    const from = `${quoteIdent(model.view.schema)}.${quoteIdent(model.view.table)} AS ${alias}`;
    return { from, joinOrg: `${alias}.organization_id = ${orgParam}` };
  }
  ctx.sourceModes.add("jsonb");
  const modelParamKey = `__model_${model.modelId}`;
  const modelPlaceholder = castParam(addParam(ctx, modelParamKey, "uuid", model.modelId), "uuid");
  ctx.modelParamNames.set(model.modelId, modelParamKey);
  const from = `(SELECT * FROM fiches AS _fiches WHERE _fiches.organization_id = ${orgParam} AND _fiches.fiche_collecte_id = ${modelPlaceholder}) AS ${alias}`;
  return { from, joinOrg: `${alias}.organization_id = ${orgParam}` };
}

function compileFrom(ctx: CompilerContext): string {
  const sourceModel = ctx.models.get(ctx.sourceModelId);
  if (sourceModel === undefined) throw new Error("Modèle source absent");
  const source = sourceSql(ctx, sourceModel, "s0");
  ctx.aliases.set(sourceModel.modelId, "s0");
  const parts = [source.from];
  const where: string[] = [source.joinOrg];
  const joins = ctx.plan.plan.joins ?? [];
  let index = 1;
  for (const join of joins) {
    const relation = ctx.catalog.relations.find((entry) => entry.id === join.relationId);
    if (relation === undefined) throw new Error("Relation absente");
    const target = ctx.models.get(relation.toModelId);
    if (target === undefined) throw new Error("Modèle joint absent");
    const alias = `s${index}`;
    index++;
    ctx.aliases.set(target.modelId, alias);
    const targetSource = sourceSql(ctx, target, alias);
    const left = fieldSql(ctx, relation.fromModelId, relation.fromField);
    const right = fieldSql(ctx, relation.toModelId, relation.toField);
    parts.push(
      `${join.type === "left" ? "LEFT JOIN" : "INNER JOIN"} ${targetSource.from} ON ${left.sql} = ${right.sql} AND ${targetSource.joinOrg}`,
    );
  }
  ctx.sourceSqlWhere = where;
  return parts.join(" ");
}

export function compileBusinessViewPlan(
  input: Readonly<{
    plan: BusinessViewPlan;
    catalog: BusinessViewCatalog;
    organizationId: string;
    parameterValues?: Readonly<Record<string, unknown>>;
  }>,
): CompileBusinessViewResult {
  const rawPlan: Record<string, unknown> = {
    ...(input.plan as unknown as Record<string, unknown>),
  };
  delete rawPlan.__validated;
  const validation = validateBusinessViewPlan(JSON.stringify(rawPlan), input.catalog);
  if (!validation.ok) return fail(validation.errors);
  const plan = validation.value;
  const parameterValues = input.parameterValues ?? plan.testVariables;
  const models = new Map(input.catalog.models.map((model) => [model.modelId, model]));
  for (const join of plan.plan.joins ?? []) {
    const relation = input.catalog.relations.find((entry) => entry.id === join.relationId);
    const model = relation === undefined ? undefined : models.get(relation.toModelId);
    if (model !== undefined) models.set(model.modelId, model);
  }
  const ctx: CompilerContext = {
    catalog: input.catalog,
    plan,
    organizationId: input.organizationId,
    parameterValues,
    params: [],
    paramPlaceholders: new Map(),
    aliases: new Map(),
    models,
    sourceModelId: plan.plan.source.modelId,
    modelParamNames: new Map(),
    outputAliases: new Map(),
    orderTargets: new Map(),
    metricExpressions: new Map(),
    sourceModes: new Set(),
  };
  try {
    const from = compileFrom(ctx);
    const whereConditions = (plan.plan.where ?? []).map((condition) =>
      compileCondition(ctx, condition),
    );
    const whereSql = [...(ctx.sourceSqlWhere ?? []), ...whereConditions];
    const aggregate = (plan.plan.metrics?.length ?? 0) > 0 || (plan.plan.groupBy?.length ?? 0) > 0;
    const selectParts: string[] = [];
    const outputColumns: CompiledOutputColumn[] = [];
    if (!aggregate) {
      for (const item of plan.plan.select ?? []) {
        const expr = compileExpr(ctx, item.expr);
        selectParts.push(`${expr.sql} AS ${quoteIdent(item.alias)}`);
        outputColumns.push({ alias: item.alias, type: expr.type });
        ctx.outputAliases.set(item.alias, quoteIdent(item.alias));
        if (item.expr.kind === "field") ctx.orderTargets.set(item.expr.field, item.alias);
      }
    } else {
      for (const item of plan.plan.groupBy ?? []) {
        const expr = compileExpr(ctx, item);
        if (item.kind !== "field") throw new Error("groupBy non champ");
        const modelId = item.modelId ?? ctx.sourceModelId;
        const resolved = fieldSql(ctx, modelId, item.field);
        const alias = resolved.field.alias;
        selectParts.push(`${expr.sql} AS ${quoteIdent(alias)}`);
        outputColumns.push({ alias, type: expr.type });
        ctx.outputAliases.set(alias, quoteIdent(alias));
        ctx.orderTargets.set(resolved.field.alias, alias);
      }
      for (const metric of plan.plan.metrics ?? []) {
        const expr = compileMetric(ctx, metric);
        selectParts.push(`${expr.sql} AS ${quoteIdent(metric.alias)}`);
        outputColumns.push({ alias: metric.alias, type: expr.type });
        ctx.outputAliases.set(metric.alias, quoteIdent(metric.alias));
        ctx.metricExpressions.set(metric.alias, expr.sql);
      }
    }
    const clauses: string[] = [`SELECT ${selectParts.join(", ")}`, `FROM ${from}`];
    if (whereSql.length > 0) clauses.push(`WHERE ${whereSql.join(" AND ")}`);
    if (aggregate && (plan.plan.groupBy?.length ?? 0) > 0) {
      const groupSql = (plan.plan.groupBy ?? []).map((item) => {
        if (item.kind !== "field") throw new Error("groupBy non champ");
        return fieldSql(ctx, item.modelId ?? ctx.sourceModelId, item.field).sql;
      });
      clauses.push(`GROUP BY ${groupSql.join(", ")}`);
    }
    if (aggregate && (plan.plan.having?.length ?? 0) > 0) {
      const having = (plan.plan.having ?? []).map((condition) => compileHaving(ctx, condition));
      clauses.push(`HAVING ${having.join(" AND ")}`);
    }
    if ((plan.plan.orderBy ?? []).length > 0) {
      clauses.push(
        `ORDER BY ${(plan.plan.orderBy ?? [])
          .map((item) => {
            if ("kind" in item && item.kind === "param") {
              const value = ctx.parameterValues[item.name];
              const definition = (plan.plan.parameters ?? []).find(
                (param) => param.name === item.name,
              );
              const mapped = definition?.mapping?.[String(value)];
              if (mapped === undefined)
                throw new Error(`Mapping de tri absent pour le paramètre ${item.name}`);
              const target = ctx.outputAliases.has(mapped.target)
                ? mapped.target
                : ctx.orderTargets.get(mapped.target);
              if (target === undefined) throw new Error(`Cible de tri invalide : ${mapped.target}`);
              return `${quoteIdent(target)} ${mapped.direction === "desc" ? "DESC" : "ASC"}`;
            }
            const staticItem = item as { target: string; direction: "asc" | "desc" };
            const target = ctx.outputAliases.has(staticItem.target)
              ? staticItem.target
              : (ctx.orderTargets.get(staticItem.target) ?? staticItem.target);
            return `${quoteIdent(target)} ${staticItem.direction === "desc" ? "DESC" : "ASC"}`;
          })
          .join(", ")}`,
      );
    }
    const rawLimit = plan.plan.limit;
    if (rawLimit !== undefined && typeof rawLimit !== "number") {
      const value = ctx.parameterValues[rawLimit.name];
      const definition = parameterDefinition(ctx, rawLimit.name);
      if (value === null && definition?.nullable === true) {
        clauses.push(`LIMIT ${Math.min(100, input.catalog.maxLimit)}`);
      } else {
        if (
          typeof value !== "number" ||
          !Number.isInteger(value) ||
          value < 1 ||
          value > input.catalog.maxLimit
        ) {
          throw new Error(`LIMIT paramétrable invalide pour ${rawLimit.name}`);
        }
        const placeholder = addParam(ctx, rawLimit.name, "number", value);
        clauses.push(`LIMIT ${placeholder}`);
      }
    } else {
      const limit = rawLimit ?? Math.min(100, input.catalog.maxLimit);
      clauses.push(`LIMIT ${limit}`);
    }
    const sql = clauses.join(" ");
    if (!sql.trimStart().startsWith("SELECT ")) throw new Error("SQL non SELECT");
    const referencedFields = new Set<string>();
    const referencedModels = new Set<string>([plan.plan.source.modelId]);
    const walk = (value: Expr): void => {
      if (value.kind === "field") {
        referencedFields.add(value.field);
        if (value.modelId !== undefined) referencedModels.add(value.modelId);
      } else if (value.kind === "compare") {
        walk(value.left);
        if (value.right !== undefined) walk(value.right);
        if (value.min !== undefined) walk(value.min);
        if (value.max !== undefined) walk(value.max);
      } else if (value.kind === "arithmetic") {
        walk(value.left);
        walk(value.right);
      } else if (value.kind === "logical") value.args.forEach(walk);
      else if (value.kind === "not") walk(value.arg);
      else if (value.kind === "call") value.args.forEach(walk);
      else if (value.kind === "case") {
        value.when.forEach((branch) => {
          walk(branch.condition);
          walk(branch.then);
        });
        if (value.else !== undefined) walk(value.else);
      }
    };
    for (const item of plan.plan.where ?? []) walk(item);
    for (const item of plan.plan.select ?? []) walk(item.expr);
    for (const item of plan.plan.groupBy ?? []) walk(item);
    for (const metric of plan.plan.metrics ?? []) if (metric.arg !== undefined) walk(metric.arg);
    for (const item of plan.plan.having ?? []) walk(item);
    const modelVersions: Record<string, number> = {};
    for (const modelId of referencedModels) {
      const model = models.get(modelId);
      if (model !== undefined) modelVersions[modelId] = model.modelVersion;
    }
    return {
      ok: true,
      errors: [],
      value: {
        sql,
        params: ctx.params,
        outputColumns,
        referencedModels: [...referencedModels],
        referencedFields: [...referencedFields],
        modelVersions,
        planHash: hash(JSON.stringify(plan)),
        sqlHash: hash(sql),
        dslVersion: 1,
        compilerVersion: BUSINESS_VIEW_COMPILER_VERSION,
        sourceMode:
          ctx.sourceModes.size > 1
            ? "mixed"
            : ctx.sourceModes.has("sql_view")
              ? "sql_view"
              : "jsonb",
      },
    };
  } catch (error) {
    return fail([
      {
        code: "COMPILATION_FAILED",
        path: "$",
        message: error instanceof Error ? error.message : "Compilation impossible",
      },
    ]);
  }
}

function compileHaving(ctx: CompilerContext, raw: Expr): string {
  if (raw.kind === "logical") {
    const args = raw.args.map((arg) => `(${compileHaving(ctx, arg)})`);
    return args.join(raw.op === "and" ? " AND " : " OR ");
  }
  if (raw.kind === "not") return `NOT (${compileHaving(ctx, raw.arg)})`;
  if (raw.kind !== "compare") throw new Error("having non comparaison");
  const left = raw.left;
  if (left.kind !== "field") throw new Error("having gauche non métrique");
  const metricSql = ctx.metricExpressions.get(left.field);
  if (metricSql === undefined) throw new Error("Métrique having absente");
  if (raw.op === "between") {
    const min = compileExpr(ctx, raw.min as Expr, "number");
    const max = compileExpr(ctx, raw.max as Expr, "number");
    return `(${metricSql} BETWEEN ${castExpr(min.sql, "number")} AND ${castExpr(max.sql, "number")})`;
  }
  if (raw.op === "in" || raw.op === "notIn") {
    const placeholders = (raw.values ?? []).map((value) => {
      const p = addParam(ctx, `__having_in_${ctx.params.length + 1}`, "number", value);
      return castParam(p, "number");
    });
    return `(${metricSql} ${raw.op === "in" ? "IN" : "NOT IN"} (${placeholders.join(", ")}))`;
  }
  const right = compileExpr(ctx, raw.right as Expr, "number");
  const map: Partial<Record<CompareOp, string>> = {
    eq: "=",
    neq: "<>",
    gt: ">",
    gte: ">=",
    lt: "<",
    lte: "<=",
  };
  const op = map[raw.op];
  if (op === undefined) throw new Error("Opérateur having non supporté");
  return `(${metricSql} ${op} ${castExpr(right.sql, "number")})`;
}

function hash(value: string): string {
  return `sha256:${createHash("sha256").update(value).digest("hex")}`;
}
