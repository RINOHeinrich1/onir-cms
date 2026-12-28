import type { Pool } from "pg";
import { AppError } from "@/application/errors";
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
  if (type === "integer") return "number";
  if (type === "date") return "date";
  if (type === "datetime") return "datetime";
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
  if (scope.ids.length === 0) {
    throw new AppError(
      "Sélectionnez au moins un projet IA ou un modèle de fiches.",
      400,
      "EMPTY_SCOPE",
    );
  }
  const unique = [...new Set(scope.ids)];
  if (scope.type === "models") return { modelIds: unique, projectIds: [] };
  const groups = await loadDataChatbotGroups(pool, organizationId);
  const byId = new Map(groups.map((group) => [group.id, group]));
  const modelIds = new Set<string>();
  for (const id of unique) {
    const group = byId.get(id);
    if (group === undefined) {
      throw new AppError(
        "Projet IA introuvable dans cette organisation.",
        404,
        "PROJECT_NOT_FOUND",
      );
    }
    if (group.modelIds.size === 0) {
      throw new AppError(
        `Le projet IA « ${group.label} » ne contient aucun modèle de fiches associé. Associez-lui un modèle de fiches dans ses données associées, puis réessayez.`,
        422,
        "EMPTY_PROJECT_SCOPE",
      );
    }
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
  if (resolved.modelIds.length === 0) {
    throw new AppError(
      "Le périmètre sélectionné ne contient aucun modèle de fiches.",
      422,
      "EMPTY_MODEL_SCOPE",
    );
  }
  const allModels = await pgFicheCollecteRepository(pool).list(organizationId);
  const selected = allModels.filter((model) => resolved.modelIds.includes(model.id));
  if (selected.length === 0)
    throw new Error("Modèles de fiches introuvables dans cette organisation.");
  return {
    catalog: buildBusinessViewCatalog(organizationId, selected),
    modelIds: resolved.modelIds,
    projectIds: resolved.projectIds,
  };
}

/** Same semantic projection for native loading and portable preflight.
 * Caller resolves the allowed models; no I/O and no data values. */
export function buildBusinessViewCatalog(
  organizationId: string,
  selected: readonly Pick<
    import("@/domain/entities/fiche-collecte").FicheCollecte,
    "id" | "version" | "label" | "fields" | "ownershipPolicy"
  >[],
): Catalog {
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
    if (model.ownershipPolicy === "owner") {
      fields.push({
        alias: "owner_id",
        path: "owner_id",
        column: "app_user_id",
        label: "Propriétaire (utilisateur inscrit)",
        type: "string",
        nullable: true,
        filterable: true,
        groupable: false,
        aggregatable: false,
        operators: ["eq", "neq", "isNull", "notNull"],
      });
    }
    return {
      modelId: model.id,
      ...(model.ownershipPolicy === "owner" ? { ownershipPolicy: "owner" as const } : {}),
      modelVersion: model.version,
      label: model.label,
      fields,
    };
  });
  return { organizationId, maxLimit: 1000, models, relations: [] };
}
