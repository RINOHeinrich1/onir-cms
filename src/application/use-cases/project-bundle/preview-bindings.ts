import { type Actor, actorCan } from "@/application/actor";
import type {
  BindingDefaultFact,
  ProjectBindingPreviewReader,
} from "@/application/ports/project-binding-preview-reader";
import { rejectKnownLocalResource } from "@/application/use-cases/chatbot-bundle/export-presentation-assets";
import type { TemplateDataContract } from "@/domain/data-contracts";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";
import type { TemplateManifest } from "@/domain/entities/visual-template";
import type {
  ProjectBindingPreview,
  ProjectModelPreview,
  ProjectSpec,
  ProjectTemplatePreview,
  ProjectViewGraphPreview,
} from "@/domain/project-bundle/contracts";
import { compileTemplateFicheConditions } from "@/domain/template-fiche-conditions";
import { compileFicheMapping } from "@/domain/template-fiche-mapping";
import { type AddDiagnostic, ownerSurfaceAllowed } from "./preview-model-policy";
import { inspectViewConsumer } from "./preview-view-consumers";
import { type CurrentModelResolver, portableCurrentModel } from "./preview-views";

type Target = { manifest: TemplateManifest; versionId: string };
type Binding = ProjectSpec["bindings"][number];
const obj = (x: unknown): Record<string, unknown> => {
  if (!x || typeof x !== "object" || Array.isArray(x)) throw Error("mapping shape");
  return x as Record<string, unknown>;
};
class MappingPending extends Error {}
class ModelUnavailable extends Error {}
class OwnerSurfaceForbidden extends Error {}
class MappingInvalid extends Error {}
export type PortableFicheCompileReason =
  | "model_unavailable"
  | "owner_surface_forbidden"
  | "mapping_invalid"
  | "mapping_required"
  | "review";
/** Pure native mapping compilation with synthetic local model identities. No
 * record reader; a historical definition or collision never becomes current. */
function compilePortableFiche(input: {
  spec: ProjectSpec;
  models: readonly ProjectModelPreview[];
  organizationId: string;
  binding: Binding;
  contract: TemplateDataContract;
  resolveCurrentModel?: CurrentModelResolver;
}): { state: "review" | "mapping_required" | "blocked"; reason: PortableFicheCompileReason } {
  const { spec, models, organizationId, binding, contract } = input;
  const used = new Map<string, FicheCollecte>();
  function model(ref: unknown, version: unknown, root: boolean) {
    if (typeof ref !== "string" || typeof version !== "string") throw Error("model ref");
    const result = input.resolveCurrentModel
      ? input.resolveCurrentModel(ref, version)
      : portableCurrentModel(spec, models, ref, version, organizationId);
    if (result.state === "mapping_required") throw new MappingPending();
    if (result.state !== "checked") throw new ModelUnavailable();
    if (
      result.model.ownershipPolicy === "owner" &&
      (!root || !ownerSurfaceAllowed(spec, binding.surface))
    )
      throw new OwnerSurfaceForbidden();
    used.set(ref, result.model);
    return result.model;
  }
  function item(raw: unknown): Record<string, unknown> {
    return Object.fromEntries(
      Object.entries(obj(raw)).map(([key, v]) => {
        const node = obj(v);
        if (node.kind !== "object" && node.kind !== "array") return [key, node];
        const child = model(node.modelRef, node.modelVersionRef, false);
        const { modelRef: _ref, modelVersionRef: _version, ...rest } = node;
        return [
          key,
          { ...rest, modelId: child.id, modelVersion: child.version, item: item(node.item) },
        ];
      }),
    );
  }
  try {
    try {
      rejectKnownLocalResource(binding.mapping);
      rejectKnownLocalResource(binding.conditions);
    } catch {
      throw new MappingInvalid();
    }
    const root = model(binding.modelRef, binding.modelVersionRef, true);
    const mapping = obj(binding.mapping);
    const resolved = { ...mapping, item: item(mapping.item) };
    compileFicheMapping({
      contract,
      root,
      modelVersion: root.version,
      models: [...used.values()],
      mapping: resolved,
      maxRows: typeof binding.maxRows === "number" ? binding.maxRows : 100,
    });
    compileTemplateFicheConditions(root, binding.conditions);
    return { state: "review", reason: "review" };
  } catch (error) {
    if (error instanceof MappingPending)
      return { state: "mapping_required", reason: "mapping_required" };
    if (error instanceof OwnerSurfaceForbidden)
      return { state: "blocked", reason: "owner_surface_forbidden" };
    if (error instanceof ModelUnavailable) return { state: "blocked", reason: "model_unavailable" };
    if (error instanceof Error || typeof error === "string")
      return { state: "blocked", reason: "mapping_invalid" };
    throw error;
  }
}

export async function previewBindings(input: {
  spec: ProjectSpec;
  actor: Actor;
  organizationId: string;
  models: readonly ProjectModelPreview[];
  graph: Pick<ProjectViewGraphPreview, "views" | "attachments">;
  templates: readonly ProjectTemplatePreview[];
  targets: ReadonlyMap<string, Target>;
  reader?: ProjectBindingPreviewReader;
  capturedDefaults?: readonly BindingDefaultFact[] | null;
  resolveCurrentModel?: CurrentModelResolver;
  diagnostic: AddDiagnostic;
}) {
  const { spec, actor, organizationId, models, graph, templates, targets, reader, diagnostic } =
    input;
  const bindings: ProjectBindingPreview[] = [];
  const observed: unknown[] = [];
  const canWrite = actorCan(actor, "visualtemplates:create");
  const canRead = actorCan(actor, "visualtemplates:read");
  // Only actual resolved package IDs. Never use portable attachment or model
  // refs to query DB. Read defaults once in the same RLS snapshot.
  const versionIds = [...new Set([...targets.values()].map((x) => x.versionId))];
  const defaults =
    input.capturedDefaults !== undefined
      ? input.capturedDefaults
      : canRead && reader
        ? await reader.listDefaults(organizationId, versionIds)
        : null;
  const seen = new Set<number>();
  const compiledFiche = new Map<number, ReturnType<typeof compilePortableFiche>>();
  for (const surface of ["page", "widget"] as const) {
    const templateRef = spec.project.channels[surface].templateRef;
    if (templateRef === null) continue;
    const target = targets.get(templateRef);
    const templateState = templates.find((t) => t.ref === templateRef);
    const provided = spec.bindings
      .map((b, i) => ({ b, i }))
      .filter(({ b }) => b.surface === surface && b.templateRef === templateRef);
    const channelPath = `/spec/project/channels/${surface}/templateRef`;
    const decide = (contractKey: string, mode: string, state: ProjectBindingPreview["state"]) => {
      bindings.push({ surface, templateRef, contractKey, mode, state });
    };
    if (!target || !canRead) {
      for (const { b, i } of provided) {
        seen.add(i);
        const bad = !canRead || templateState?.compatibility === "incompatible";
        diagnostic(
          "binding_template_unresolved",
          `/spec/bindings/${i}`,
          bad ? "blocking" : "resolution_required",
        );
        decide(b.contractKey, b.mode, bad ? "blocked" : "mapping_required");
      }
      continue;
    }
    for (const contract of target.manifest.dataContracts) {
      const pair = provided.find(({ b }) => b.contractKey === contract.key);
      if (pair) seen.add(pair.i);
      const binding = pair?.b;
      const path = pair ? `/spec/bindings/${pair.i}` : channelPath;
      const mode = binding?.mode ?? "unbound";
      const provider = contract.provider ?? "fiche_model";
      const matching = defaults?.filter(
        (d) =>
          d.templateVersionId === target.versionId &&
          d.contractKey === contract.key &&
          d.provider === provider &&
          d.surface === (provider === "business_view" ? surface : null),
      );
      observed.push({
        surface,
        templateRef,
        contractKey: contract.key,
        defaults: matching ?? null,
      });
      const block = (code: string) => {
        diagnostic(code, path, "blocking");
        decide(contract.key, mode, "blocked");
      };
      const review = (code: string, state: ProjectBindingPreview["state"] = "review") => {
        diagnostic(code, path);
        decide(contract.key, mode, state);
      };
      if ((mode === "business_view" || mode === "fiche_model") && mode !== provider) {
        block("binding_provider_mismatch");
        continue;
      }
      if (mode === "unbound" || mode === "disabled") {
        if (provider === "business_view") {
          // Native publisher has no disabled/mask override for this provider.
          // An omitted binding may be left unbound only after global-default
          // review, never inherit an attachment from another project.
          if (mode === "disabled" || matching?.length)
            block("binding_view_default_mask_unsupported");
          else
            review(
              "binding_view_unbound_review_required",
              matching ? "unbound_review" : "mapping_required",
            );
        } else if (mode === "disabled" || matching?.length) {
          if (!canWrite) block("binding_write_forbidden");
          else review("binding_mask_target_default_required", "mask_default_review");
        } else
          review(
            matching ? "binding_unbound_review_required" : "binding_default_inventory_required",
            matching ? "unbound_review" : "mapping_required",
          );
        continue;
      }
      if (!canWrite) {
        block("binding_write_forbidden");
        continue;
      }
      if (mode === "fiche_model" && binding) {
        const compiled =
          compiledFiche.get(pair?.i ?? -1) ??
          compilePortableFiche({
            spec,
            models,
            organizationId,
            binding,
            contract,
            ...(input.resolveCurrentModel
              ? { resolveCurrentModel: input.resolveCurrentModel }
              : {}),
          });
        if (pair) compiledFiche.set(pair.i, compiled);
        if (compiled.state === "blocked") {
          block("binding_fiche_compile_failed");
          if (compiled.reason === "owner_surface_forbidden")
            diagnostic("binding_fiche_owner_surface_forbidden", path, "blocking");
          else if (compiled.reason === "model_unavailable")
            diagnostic("binding_fiche_model_unavailable", path, "blocking");
          else diagnostic("binding_fiche_mapping_invalid", path, "blocking");
        } else
          review(
            compiled.state === "review"
              ? "binding_fiche_native_recompile_required"
              : "binding_fiche_model_mapping_required",
            compiled.state,
          );
        continue;
      }
      if (mode === "business_view" && binding) {
        const attachment = spec.attachments.find((a) => a.ref === binding.attachmentRef);
        const preview = graph.attachments.find((a) => a.ref === binding.attachmentRef);
        if (
          !attachment ||
          !preview ||
          preview.state === "blocked" ||
          preview.state === "disabled"
        ) {
          block("binding_view_attachment_unavailable");
          continue;
        }
        if (attachment.kind === "external" || preview.state === "mapping_required") {
          review("binding_view_target_required", "mapping_required");
          continue;
        }
        const view = spec.businessViews.find((v) => v.ref === attachment.viewRef);
        if (!view || !attachment.surfaces.includes(surface)) {
          block("binding_view_attachment_unavailable");
          continue;
        }
        const state = inspectViewConsumer({
          spec,
          view,
          attachment,
          surface,
          template: { contract, manifest: target.manifest },
        });
        if (state === "blocked") block("binding_view_parameter_conflict");
        else {
          // Business-view runtime returns the standard columns/rows envelope.
          // Schema and row/cardinality compatibility require real execution,
          // not a fake response or a promise of publication.
          diagnostic("binding_view_data_contract_result_review_required", path);
          review(
            state === "checked"
              ? "binding_view_native_publication_required"
              : "binding_view_parameter_mapping_required",
            state === "checked" ? "review" : "mapping_required",
          );
        }
        continue;
      }
      block("binding_mode_unresolved");
    }
  }
  for (const [i, b] of spec.bindings.entries())
    if (!seen.has(i)) {
      diagnostic("binding_contract_unresolved", `/spec/bindings/${i}`, "blocking");
      bindings.push({
        surface: b.surface,
        templateRef: b.templateRef,
        contractKey: b.contractKey,
        mode: b.mode,
        state: "blocked",
      });
    }
  return { bindings, observations: observed, defaults };
}
