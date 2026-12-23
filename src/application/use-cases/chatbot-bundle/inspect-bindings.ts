import { type Actor, actorCan, assertCan, organizationOf } from "@/application/actor";
import { ValidationError } from "@/application/errors";
import type { TemplateFicheBindingRepository } from "@/application/ports/template-fiche-data-repository";
import { resolveTemplateFicheBinding } from "@/application/use-cases/visual-templates/resolve-template-fiche-binding";
import type { FicheCollecte, FicheCollecteInput } from "@/domain/entities/fiche-collecte";
import { compileTemplateFicheConditions } from "@/domain/template-fiche-conditions";
import {
  compileFicheMapping,
  type FicheMappingItem,
  type FicheMappingNode,
} from "@/domain/template-fiche-mapping";
import { rejectKnownLocalResource } from "./export-presentation-assets";
import {
  type FunctionalInspection,
  type FunctionalInspectionReaders,
  inspectFunctionalDependencies,
} from "./inspect-functional-dependencies";
import { canonicalBundleJson } from "./inspect-structural-dependencies";
import type { PortableView, ViewReader } from "./portable-view";
import type { BundleIssue } from "./validate-bundle";

// B03.B2: internal read-only inspection. Never persist the temporary model IDs
// or versions used by the compiler. B04 must remap and compile again on real rows.
export type BindingInspectionReaders = FunctionalInspectionReaders & {
  businessViews?: ViewReader;
  bindings: Pick<TemplateFicheBindingRepository, "findPublished">;
};
type Surface = "page" | "widget";
type Key = { surface: Surface; templateRef: string; contractKey: string };
type PortableNode =
  | Exclude<FicheMappingNode, { kind: "object" | "array" }>
  | {
      kind: "object" | "array";
      field: string;
      modelRef: string;
      modelVersionRef: string;
      item: Record<string, PortableNode>;
    };
type PortableBinding = Key &
  (
    | PortableView
    | { mode: "disabled" }
    | { mode: "unbound" }
    | {
        mode: "fiche_model";
        modelRef: string;
        modelVersionRef: string;
        mapping: {
          collection: string;
          constants?: Record<string, string | number | boolean>;
          item: Record<string, PortableNode>;
        };
        conditions?: unknown;
        maxRows?: number;
      }
  );
type BindingBundle = {
  dependencies: {
    models: { ref: string; definition: FicheCollecteInput }[];
    modelVersions: {
      ref: string;
      modelRef: string;
      sourceVersion?: number;
      definition: FicheCollecteInput;
    }[];
  };
  chatbot: { channels: Record<Surface, { templateRef: string | null }> };
  bindings?: PortableBinding[];
};
type Decision = Key & {
  action: "publish" | "none" | "blocked" | "choice_required";
  code: string;
};
export type BindingInspection =
  | { ok: false; issues: BundleIssue[] }
  | {
      ok: true;
      stage: "bindings";
      readyToImport: false;
      functional: Extract<FunctionalInspection, { ok: true }>;
      decisions: Decision[];
      // Portable instructions only; all overrides are scoped to the future new link.
      overrides: (
        | (PortableBinding & { mode: "disabled" | "fiche_model" })
        | (Key & PortableView & { localAttachmentId: string })
      )[];
      exposureReviewRequired: string[];
    };
function definition(input: FicheCollecteInput): FicheCollecteInput {
  const { key, label, description, intent, fields, statuses, renderTemplate, instructions } = input;
  return { key, label, description, intent, fields, statuses, renderTemplate, instructions };
}
function equal(a: unknown, b: unknown): boolean {
  return canonicalBundleJson(a) === canonicalBundleJson(b);
}
function invalid(): never {
  throw new ValidationError("Binding incompatible ou non résolu");
}

export async function inspectBindings(
  readers: BindingInspectionReaders,
  actor: Actor,
  text: string,
  input: unknown = {},
): Promise<BindingInspection> {
  const organizationId = organizationOf(actor);
  for (const p of ["links:import", "links:create", "project:read", "project:write"] as const)
    assertCan(actor, p);
  const parsed = readers.parse(text);
  if (!parsed.ok) return parsed;
  const bundle = parsed.bundle as BindingBundle;
  if (!input || typeof input !== "object" || Array.isArray(input)) return invalid();
  const { businessViewTargets = {}, ...functionalInput } = input as Record<string, unknown>;
  if (
    !businessViewTargets ||
    typeof businessViewTargets !== "object" ||
    Array.isArray(businessViewTargets)
  )
    return invalid();
  const targets = businessViewTargets as Record<string, unknown>;
  for (const [ref, id] of Object.entries(targets)) {
    if (
      typeof id !== "string" ||
      !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id) ||
      !bundle.bindings?.some((item) => item.mode === "business_view" && item.attachmentRef === ref)
    )
      return invalid();
  }
  const functional = await inspectFunctionalDependencies(
    {
      ...readers,
      parse: (source) => {
        if (source !== text) throw new ValidationError("Document d'inspection incohérent");
        return parsed;
      },
    },
    actor,
    text,
    functionalInput,
  );
  if (!functional.ok) return functional;
  const structural = functional.structural;
  const result: Extract<BindingInspection, { ok: true }> = {
    ok: true,
    stage: "bindings",
    readyToImport: false,
    functional,
    decisions: [],
    overrides: [],
    exposureReviewRequired: [],
  };
  const bindings = bundle.bindings ?? [];
  if (bindings.length > 40) throw new ValidationError("Trop de bindings");
  const exposure = new Set<string>();
  const models = new Map<string, FicheCollecte>();
  const processed = new Set<PortableBinding>();
  class PendingModel extends ValidationError {}
  const decide = (key: Key, action: Decision["action"], code: string) => {
    result.decisions.push({ ...key, action, code });
  };
  // Only current model definitions can be used by the native runtime compiler.
  // A historical snapshot is not a substitute for the current model.
  async function model(ref: string, versionRef: string): Promise<FicheCollecte> {
    const m = bundle.dependencies.models.find((item) => item.ref === ref);
    const v = bundle.dependencies.modelVersions.find(
      (item) => item.ref === versionRef && item.modelRef === ref,
    );
    const action = structural.decisions.find((d) => d.kind === "model" && d.ref === ref)?.action;
    const versionAction = structural.decisions.find(
      (d) => d.kind === "version" && d.ref === versionRef,
    )?.action;
    if (!m || !v || !equal(definition(m.definition), definition(v.definition))) return invalid();
    if (
      action !== "blocked" &&
      versionAction !== "blocked" &&
      (action === "choice_required" || versionAction === "choice_required")
    )
      throw new PendingModel("Modèle en attente de résolution");
    if (action === "reuse" && versionAction === "reuse") {
      const target = structural.targets.models.find((t) => t.ref === ref);
      const version = structural.targets.versions.find((t) => t.ref === versionRef);
      if (
        !target ||
        !version ||
        version.modelId !== target.id ||
        version.version !== target.version
      )
        return invalid();
      const found =
        models.get(ref) ?? (await readers.models.findByKey(organizationId, m.definition.key));
      if (
        !found ||
        found.organizationId !== organizationId ||
        found.id !== target.id ||
        found.key !== m.definition.key ||
        found.version !== target.version ||
        found.updatedAt !== target.updatedAt ||
        (found.scopeMode === "restricted" && target.extendAcl !== true) ||
        !equal(definition(found), definition(m.definition))
      )
        return invalid();
      models.set(ref, found);
      return found;
    }
    if (action !== "create" || versionAction !== "create") return invalid();
    // Ambiguous current identities cannot be materialized safely. If several
    // snapshots have identical content, require an unambiguous newest source.
    const candidates = bundle.dependencies.modelVersions.filter(
      (row) => row.modelRef === ref && equal(definition(row.definition), definition(m.definition)),
    );
    if (
      candidates.length > 1 &&
      (v.sourceVersion === undefined ||
        candidates.some(
          (row) =>
            row.ref !== v.ref &&
            (row.sourceVersion === undefined || row.sourceVersion >= (v.sourceVersion ?? 0)),
        ))
    )
      return invalid();
    const existing = models.get(ref);
    if (existing) return existing;
    const planned: FicheCollecte = {
      ...definition(m.definition),
      id: `bundle-preview:${ref}`,
      organizationId,
      version: 1,
      scopeMode: "restricted",
      createdBy: null,
      createdAt: "",
      updatedAt: "",
    };
    models.set(ref, planned);
    return planned;
  }
  async function nativeItem(
    item: Record<string, PortableNode>,
    used: Set<string>,
  ): Promise<FicheMappingItem> {
    const out: FicheMappingItem = Object.create(null);
    for (const [key, node] of Object.entries(item)) {
      if ("modelRef" in node) {
        const child = await model(node.modelRef, node.modelVersionRef);
        used.add(node.modelRef);
        out[key] = {
          kind: node.kind,
          field: node.field,
          modelId: child.id,
          modelVersion: child.version,
          item: await nativeItem(node.item, used),
        };
      } else out[key] = node;
    }
    return out;
  }
  for (const surface of ["page", "widget"] as const) {
    const ref = bundle.chatbot.channels[surface].templateRef;
    if (ref === null) continue;
    const target = structural.targets.templates.find((t) => t.ref === ref);
    const planned = structural.plannedTemplates?.find((t) => t.ref === ref);
    // Do not proceed on an unresolved channel; B03.C may resolve pending assets.
    const channel = functional.decisions.find((d) => d.kind === "channel" && d.ref === surface);
    if ((!target && !planned) || !channel || channel.action === "blocked") {
      decide(
        { surface, templateRef: ref, contractKey: "" },
        "blocked",
        "binding_channel_unresolved",
      );
      continue;
    }
    if (channel.action === "choice_required" && channel.code !== "channel_assets_unresolved") {
      for (const binding of bindings.filter(
        (b) => b.surface === surface && b.templateRef === ref,
      )) {
        processed.add(binding);
        decide(
          { surface, templateRef: ref, contractKey: binding.contractKey },
          "choice_required",
          "binding_channel_unresolved",
        );
      }
      continue;
    }
    assertCan(actor, "visualtemplates:read");
    const version = target
      ? await readers.templates.findVersionForOrganization(
          organizationId,
          target.templateId,
          target.version,
        )
      : null;
    if (
      !planned &&
      (!target ||
        !version ||
        version.id !== target.versionId ||
        version.templateId !== target.templateId ||
        version.version !== target.version ||
        version.disabledAt !== null ||
        version.healthStatus === "error" ||
        readers.sha256(canonicalBundleJson(version.manifest)) !== target.manifestSha256)
    ) {
      decide({ surface, templateRef: ref, contractKey: "" }, "blocked", "binding_template_changed");
      continue;
    }
    const contracts = (planned?.manifest ?? version?.manifest)?.dataContracts ?? [];
    if (contracts.length > 20 || new Set(contracts.map((c) => c.key)).size !== contracts.length)
      throw new ValidationError("Contrats de template invalides");
    for (const contract of contracts) {
      const key = { surface, templateRef: ref, contractKey: contract.key };
      const binding = bindings.find(
        (b) => b.surface === surface && b.templateRef === ref && b.contractKey === contract.key,
      );
      if (binding) processed.add(binding);
      if (contract.provider === "business_view" || binding?.mode === "business_view") {
        if (
          binding?.mode !== "business_view" ||
          contract.provider !== "business_view" ||
          !actorCan(actor, "visualtemplates:create") ||
          !readers.businessViews
        ) {
          decide(key, "blocked", "binding_view_unresolved");
          continue;
        }
        const target = targets[binding.attachmentRef];
        if (typeof target !== "string") {
          decide(key, "choice_required", "binding_view_target_required");
          continue;
        }
        if (
          !(await readers.businessViews.matches(
            { organizationId, surface, contractKey: contract.key },
            target,
            binding,
          ))
        ) {
          decide(key, "blocked", "binding_view_policy_mismatch");
          continue;
        }
        result.overrides.push({ ...binding, localAttachmentId: target });
        decide(key, "publish", "binding_view_approved");
        continue;
      }
      if (!binding || binding.mode === "unbound") {
        // Missing optional bindings mean no requested data access. Check the
        // target default using the native resolver, never read any actual rows.
        if (planned) {
          decide(key, "none", binding ? "binding_unbound" : "binding_omitted_unbound");
          continue;
        }
        if (!version) return invalid();
        const global = await resolveTemplateFicheBinding(
          { fiches: readers.bindings },
          {
            organizationId,
            templateVersionId: version.id,
            contractKey: contract.key,
            linkId: null,
            surface: null,
          },
        );
        if (global.provider === "unbound") {
          decide(key, "none", binding ? "binding_unbound" : "binding_omitted_unbound");
          continue;
        }
        if (!actorCan(actor, "visualtemplates:create")) {
          decide(key, "blocked", "binding_write_forbidden");
          continue;
        }
        result.overrides.push({ ...key, mode: "disabled" });
        decide(key, "publish", "binding_mask_target_default");
        continue;
      }
      if (!actorCan(actor, "visualtemplates:create")) {
        decide(key, "blocked", "binding_write_forbidden");
        continue;
      }
      if (binding.mode === "disabled") {
        result.overrides.push({ ...key, mode: "disabled" });
        decide(key, "publish", "binding_disabled");
        continue;
      }
      if (binding.mode !== "fiche_model") return invalid();
      assertCan(actor, "fiches_collecte:read");
      const used = new Set([binding.modelRef]);
      let root: FicheCollecte;
      let item: FicheMappingItem;
      try {
        rejectKnownLocalResource(binding.mapping);
        rejectKnownLocalResource(binding.conditions);
        root = await model(binding.modelRef, binding.modelVersionRef);
        item = await nativeItem(binding.mapping.item, used);
      } catch (error) {
        if (!(error instanceof ValidationError)) throw error;
        decide(
          key,
          error instanceof PendingModel ? "choice_required" : "blocked",
          "binding_model_unresolved",
        );
        continue;
      }
      try {
        const mapping = { ...binding.mapping, item };
        const maxRows = binding.maxRows ?? 100;
        compileFicheMapping({
          contract,
          root,
          modelVersion: root.version,
          models: [...models.values()],
          mapping,
          maxRows,
        });
        const conditions = compileTemplateFicheConditions(root, binding.conditions);
        result.overrides.push({ ...binding, maxRows, conditions });
        for (const m of used) if (structural.exposureReviewRequired.includes(m)) exposure.add(m);
        decide(key, "publish", "binding_compiled");
      } catch (error) {
        // Native condition validation throws plain Error; never leak its text.
        if (!(error instanceof Error)) throw error;
        decide(key, "blocked", "binding_compile_failed");
      }
    }
  }
  for (const b of bindings)
    if (!processed.has(b)) {
      decide(
        { surface: b.surface, templateRef: b.templateRef, contractKey: b.contractKey },
        "blocked",
        "binding_contract_unresolved",
      );
    }
  result.exposureReviewRequired = [...exposure].sort();
  return result;
}
