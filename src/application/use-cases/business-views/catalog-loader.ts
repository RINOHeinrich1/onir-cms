import type { Pool } from "pg";
import type {
  BusinessViewCatalog as Catalog,
  SemanticField,
} from "@/domain/business-views/catalog";
import type { BusinessViewFieldType } from "@/domain/business-views/dsl";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { loadDataChatbotGroups } from "@/infrastructure/db/link-data-scope";

export type BusinessViewScopeInput = {
  type: "projects" | "models";
  ids: readonly string[];
};

function mapFieldType(type: string): BusinessViewFieldType | null {
  if (type === "number") return "number";
  if (type === "date") return "date";
  if (type === "select") return "select";
  if (type === "multi") return "multi";
  if (type === "boolean") return "boolean";
  if (["text", "textarea", "url", "email"].includes(type)) return "string";
  return null;
}

export async function resolveBusinessViewScope(
  pool: Pool,
  organizationId: string,
  scope: BusinessViewScopeInput,
): Promise<{ modelIds: string[]; projectIds: string[] }> {
  if (scope.ids.length === 0) throw new Error("Sélectionnez au moins un projet ou modèle.");
  const unique = [...new Set(scope.ids)];
  if (scope.type === "models") return { modelIds: unique, projectIds: [] };
  const groups = await loadDataChatbotGroups(pool, organizationId);
  const byId = new Map(groups.map((group) => [group.id, group]));
  const modelIds = new Set<string>();
  for (const id of unique) {
    const group = byId.get(id);
    if (group === undefined) throw new Error("Projet IA introuvable.");
    for (const modelId of group.modelIds) modelIds.add(modelId);
  }
  return { modelIds: [...modelIds], projectIds: unique };
}

export async function loadBusinessViewCatalog(
  pool: Pool,
  organizationId: string,
  scope: BusinessViewScopeInput,
): Promise<{ catalog: Catalog; modelIds: string[]; projectIds: string[] }> {
  const resolved = await resolveBusinessViewScope(pool, organizationId, scope);
  if (resolved.modelIds.length === 0) throw new Error("Aucun modèle de fiches dans ce périmètre.");
  const allModels = await pgFicheCollecteRepository(pool).list(organizationId);
  const selected = allModels.filter((model) => resolved.modelIds.includes(model.id));
  if (selected.length === 0)
    throw new Error("Modèles de fiches introuvables dans cette organisation.");
  const models = selected.map((model) => {
    const fields: SemanticField[] = [];
    for (const field of model.fields) {
      const type = mapFieldType(field.type);
      if (type === null || !/^[A-Za-z_][A-Za-z0-9_]{0,79}$/.test(field.name)) continue;
      fields.push({
        alias: field.name,
        path: field.name,
        label: field.label,
        type,
        nullable: !field.required,
        filterable: true,
        groupable: type !== "multi",
        aggregatable: type === "number",
        operators:
          type === "number" || type === "date"
            ? ["eq", "neq", "gt", "gte", "lt", "lte", "between", "in", "notIn", "isNull", "notNull"]
            : type === "multi"
              ? ["arrayContains", "arrayOverlaps", "isNull", "notNull"]
              : [
                  "eq",
                  "neq",
                  "in",
                  "notIn",
                  "contains",
                  "startsWith",
                  "endsWith",
                  "isNull",
                  "notNull",
                ],
      });
    }
    return {
      modelId: model.id,
      modelVersion: model.version,
      label: model.label,
      fields,
    };
  });
  return {
    catalog: { organizationId, maxLimit: 1000, models, relations: [] },
    modelIds: resolved.modelIds,
    projectIds: resolved.projectIds,
  };
}
