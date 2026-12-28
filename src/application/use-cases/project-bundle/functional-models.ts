import { canonicalBundleJson } from "@/application/use-cases/chatbot-bundle/inspect-structural-dependencies";
import { resolveModelDefinition } from "@/application/use-cases/fiche/manage-fiches";
import {
  isFicheReferenceFieldType,
  type TemplateDefinition,
} from "@/domain/entities/chat-template";
import { type FicheCollecte, validateFicheCollecte } from "@/domain/entities/fiche-collecte";
import type { ProjectRecordSnapshot, ProjectSpec } from "@/domain/project-bundle/contracts";
import { scopeVisible } from "./preview-model-policy";
import { modelDefinitionShape } from "./preview-models";
import type { ProjectStructuralFacts } from "./preview-resolution";
import type { CurrentModelResolver } from "./preview-views";
import type { StructuralTarget } from "./resolve-structure";

export type StructuralLookup = (
  kind: StructuralTarget["kind"],
  ref: string,
) => StructuralTarget | undefined;
export class FunctionalMappingRequired extends Error {}
const same = (a: unknown, b: unknown) => canonicalBundleJson(a) === canonicalBundleJson(b);

/** In-memory adapter over B1's selected, tenant-scoped facts. Version 1 for
 * new models is solely a compiler placeholder, not a local version allocation. */
export function functionalModels(
  spec: ProjectSpec,
  facts: ProjectStructuralFacts,
  organizationId: string,
  lookup: StructuralLookup,
) {
  function current(ref: string): FicheCollecte | undefined {
    const target = lookup("model", ref);
    const dep = spec.dependencies.models.find((m) => m.ref === ref);
    if (!dep || target?.kind !== "model" || dep.ownershipPolicy === "legacy_unknown") return;
    if (target.operation === "reuse") {
      const row = facts.models.get(ref);
      if (
        row?.id === target.id &&
        row.version === target.version &&
        row.organizationId === organizationId
      )
        return row;
      return;
    }
    const normalized = validateFicheCollecte({
      ...dep.definition,
      ownershipPolicy: dep.ownershipPolicy,
    });
    if (!normalized.ok) return;
    return {
      ...normalized.value,
      id: `model:${dep.definition.key}`,
      organizationId,
      version: 1,
      ownershipPolicy: dep.ownershipPolicy,
      scopeMode: dep.scope.mode,
      createdAt: "",
      updatedAt: "",
      createdBy: null,
    };
  }
  function modelAt(ref: string, versionRef?: string): FicheCollecte | undefined {
    const model = current(ref);
    if (!model || versionRef === undefined) return model;
    const t = lookup("model_version", versionRef);
    if (t?.kind !== "model_version" || t.modelRef !== ref) return;
    if (t.operation === "reuse_definition") {
      const v = facts.versions.get(versionRef);
      if (!v || v.id !== t.rowId || v.ficheCollecteId !== model.id || v.version !== t.version)
        return;
      return {
        ...model,
        ...v,
        id: model.id,
        version: t.version,
        ownershipPolicy: model.ownershipPolicy ?? "shared",
      };
    }
    const dep = spec.dependencies.modelVersions.find((v) => v.ref === versionRef);
    if (!dep || !model.id.startsWith("model:")) return;
    const normalized = validateFicheCollecte({
      ...dep.definition,
      ownershipPolicy: model.ownershipPolicy ?? "shared",
    });
    if (!normalized.ok) return;
    return { ...model, ...normalized.value };
  }
  const resolveCurrentModel: CurrentModelResolver = (ref, versionRef) => {
    const model = current(ref);
    const version = modelAt(ref, versionRef);
    const dep = spec.dependencies.models.find((m) => m.ref === ref);
    if (!model || !version || !dep) return { state: "mapping_required" };
    // A definition-only historical version, even identical in shape, cannot
    // authorize a runtime consumer pinned to the current native model.
    if (
      model.version !== version.version ||
      !same(modelDefinitionShape(model), modelDefinitionShape(version))
    )
      return { state: "mapping_required" };
    if (!scopeVisible(dep.scope)) return { state: "blocked" };
    return { state: "checked", model };
  };
  const requireModel = (ref: string, versionRef?: string) => {
    const model = modelAt(ref, versionRef);
    if (!model) throw new FunctionalMappingRequired();
    return model;
  };
  function snapshot(value: ProjectRecordSnapshot): TemplateDefinition {
    const { sourceModelRef, sourceModelVersionRef, subFiches, ...rest } = value;
    const origin =
      sourceModelRef === undefined
        ? undefined
        : requireModel(sourceModelRef, sourceModelVersionRef);
    if (origin && origin.key !== value.key) throw new FunctionalMappingRequired();
    // Portable snapshot contents are intentionally retained. Originless
    // snapshots remain originless, never inferred from their name.
    return {
      ...rest,
      ...(origin
        ? {
            sourceFicheId: origin.id,
            ...(sourceModelVersionRef === undefined ? {} : { sourceVersion: origin.version }),
          }
        : {}),
      ...(subFiches === undefined ? {} : { subFiches: subFiches.map(snapshot) }),
    } as TemplateDefinition;
  }
  async function recordDefinition(record: ProjectSpec["records"][number]) {
    const model = requireModel(record.modelRef, record.modelVersionRef);
    if (record.definitionSnapshot) {
      const definition = snapshot(record.definitionSnapshot);
      if (
        definition.key !== model.key ||
        (definition.sourceFicheId !== undefined && definition.sourceFicheId !== model.id)
      )
        throw new FunctionalMappingRequired();
      if (record.modelVersionRef !== undefined) {
        if (definition.sourceVersion !== undefined && definition.sourceVersion !== model.version)
          throw new FunctionalMappingRequired();
        return { ...definition, sourceFicheId: model.id, sourceVersion: model.version };
      }
      return definition;
    }
    const currentModel = current(record.modelRef);
    // Historical nested definitions must use exported frozen snapshots.
    if (
      record.modelVersionRef !== undefined &&
      model.fields.some((f) => isFicheReferenceFieldType(f.type))
    )
      throw new FunctionalMappingRequired();
    if (!currentModel) throw new FunctionalMappingRequired();
    return resolveModelDefinition(
      {
        findByKey: async (_org, key) => {
          const ref = spec.dependencies.models.find((m) => m.definition.key === key)?.ref;
          return ref === undefined ? null : requireModel(ref);
        },
      },
      organizationId,
      model,
    );
  }
  return { current, modelAt, resolveCurrentModel, snapshot, recordDefinition };
}
