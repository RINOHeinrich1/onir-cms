import { type Actor, assertCan, organizationOf } from "@/application/actor";
import { ValidationError } from "@/application/errors";
import {
  type BindingInspection,
  type BindingInspectionReaders,
  inspectBindings,
} from "./inspect-bindings";
import type { BundleIssue } from "./validate-bundle";

// B03.C1 — metadata only. No record payload lookup, scope mutation or provisioning.
export type RecordImportReader = {
  findReusable(
    organizationId: string,
    modelId: string,
    recordId: string,
  ): Promise<{
    id: string;
    organizationId: string;
    modelId: string;
  } | null>;
};
export type RecordInspectionReaders = BindingInspectionReaders & {
  recordTargets: RecordImportReader;
};
type Scope = { mode: "global" | "restricted" | "none" | "inherit"; links?: "self"[] };
type Confined = { mode: "restricted"; links: ["self"] } | { mode: "none" };
type Ref = { ref: string; modelRef: string };
type Source = {
  enabled: boolean;
  mode: "all" | "selected";
  recordRefs?: string[];
};
type Bundle = {
  dependencies: {
    models: { ref: string; scope: Scope; defaultScope: Scope }[];
    recordReferences: Ref[];
  };
  records?: (Ref & { modelVersionRef?: string; scope: Scope; archivee?: boolean })[];
  chatbot: {
    config: { informationSources: { dataSources: { models: Record<string, Source> } } };
  };
};
type Decision = {
  kind: "model_scope" | "record" | "record_reference" | "exposure";
  ref: string;
  action: "create" | "reuse" | "omit" | "validated" | "blocked" | "choice_required";
  code: string;
};
export type RecordInspection =
  | { ok: false; issues: BundleIssue[] }
  | {
      ok: true;
      stage: "records";
      readyToImport: false;
      bindings: Extract<BindingInspection, { ok: true }>;
      decisions: Decision[];
      modelScopes: {
        ref: string;
        scope: Extract<Confined, { mode: "restricted" }>;
        defaultScope: Confined;
      }[];
      // Portable creation instructions only. B04 must materialize IDs and revalidate.
      records: { ref: string; modelRef: string; scope: Confined; archivee: boolean }[];
      recordTargets: { ref: string; modelRef: string; id: string }[];
      selections: { modelRef: string; mode: "all" | "selected"; recordRefs: string[] }[];
    };
const REF = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function invalid(): never {
  throw new ValidationError("Options de données du bundle invalides");
}
function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function refs(value: unknown, limit: number): Set<string> {
  if (
    !Array.isArray(value) ||
    value.length > limit ||
    value.some((v) => typeof v !== "string" || !REF.test(v)) ||
    new Set(value).size !== value.length
  )
    return invalid();
  return new Set<string>(value);
}
function options(value: unknown) {
  if (
    !object(value) ||
    Object.keys(value).some(
      (k) =>
        ![
          "includeRecords",
          "includeArchivedRecords",
          "omitRecordRefs",
          "recordMappings",
          "approveExposureRefs",
        ].includes(k),
    )
  )
    return invalid();
  const includeRecords = Object.hasOwn(value, "includeRecords") ? value.includeRecords : false;
  const includeArchivedRecords = Object.hasOwn(value, "includeArchivedRecords")
    ? value.includeArchivedRecords
    : false;
  if (
    typeof includeRecords !== "boolean" ||
    typeof includeArchivedRecords !== "boolean" ||
    (includeArchivedRecords && !includeRecords)
  )
    return invalid();
  const omit = refs(Object.hasOwn(value, "omitRecordRefs") ? value.omitRecordRefs : [], 2000);
  const approve = refs(
    Object.hasOwn(value, "approveExposureRefs") ? value.approveExposureRefs : [],
    20,
  );
  const raw = Object.hasOwn(value, "recordMappings") ? value.recordMappings : [];
  if (!Array.isArray(raw) || raw.length > 500) return invalid();
  const mappings = new Map<string, string>();
  const ids = new Set<string>();
  for (const item of raw) {
    if (
      !object(item) ||
      Object.keys(item).length !== 2 ||
      typeof item.ref !== "string" ||
      !REF.test(item.ref) ||
      typeof item.recordId !== "string" ||
      !UUID.test(item.recordId)
    )
      return invalid();
    const id = item.recordId.toLowerCase();
    if (mappings.has(item.ref) || omit.has(item.ref) || ids.has(id)) return invalid();
    mappings.set(item.ref, id);
    ids.add(id);
  }
  return { includeRecords, includeArchivedRecords, omit, approve, mappings };
}
function visible(scope: Scope): boolean {
  return (
    scope.mode === "global" ||
    (scope.mode === "restricted" && scope.links?.includes("self") === true)
  );
}
function confined(scope: Scope, modelScope?: Scope): Confined {
  const effective = scope.mode === "inherit" ? modelScope : scope;
  return effective && visible(effective)
    ? { mode: "restricted", links: ["self"] }
    : { mode: "none" };
}

/** Partial internal inspection. Options are separate from B03.B options. All readers
 * must use a fresh, common tenant snapshot. A result never authorizes a commit. */
export async function inspectRecords(
  readers: RecordInspectionReaders,
  actor: Actor,
  text: string,
  bindingOptions: unknown = {},
  dataOptions: unknown = {},
): Promise<RecordInspection> {
  const org = organizationOf(actor);
  for (const permission of [
    "links:import",
    "links:create",
    "project:read",
    "project:write",
  ] as const)
    assertCan(actor, permission);
  const opts = options(dataOptions);
  if (opts.includeRecords || opts.mappings.size || opts.approve.size)
    assertCan(actor, "links:import_data");
  const parsed = readers.parse(text);
  if (!parsed.ok) return parsed;
  const bundle = parsed.bundle as Bundle;
  const delivered = bundle.records ?? [];
  const external = bundle.dependencies.recordReferences;
  if (delivered.length > 500 || external.length > 2000) return invalid();
  const sources = bundle.chatbot.config.informationSources.dataSources.models;
  const selected = new Set(Object.values(sources).flatMap((source) => source.recordRefs ?? []));
  const allRefs = new Set([...delivered, ...external].map((r) => r.ref));
  const externalRefs = new Set(external.map((r) => r.ref));
  if (
    [...opts.omit].some((ref) => !allRefs.has(ref)) ||
    [...opts.mappings.keys()].some((ref) => !externalRefs.has(ref) || !selected.has(ref))
  )
    return invalid();
  const bindings = await inspectBindings(
    {
      ...readers,
      parse: (source) => {
        if (source !== text) return invalid();
        return parsed;
      },
    },
    actor,
    text,
    bindingOptions,
  );
  if (!bindings.ok) return bindings;
  const structural = bindings.functional.structural;
  const result: Extract<RecordInspection, { ok: true }> = {
    ok: true,
    stage: "records",
    readyToImport: false,
    bindings,
    decisions: [],
    modelScopes: [],
    records: [],
    recordTargets: [],
    selections: [],
  };
  const decide = (kind: Decision["kind"], ref: string, action: Decision["action"], code: string) =>
    result.decisions.push({ kind, ref, action, code });
  const models = new Map(bundle.dependencies.models.map((m) => [m.ref, m]));
  const modelAction = (ref: string) =>
    structural.decisions.find((d) => d.kind === "model" && d.ref === ref)?.action;
  const eligible = new Set<string>();
  for (const m of models.values()) {
    if (!visible(m.scope)) {
      decide("model_scope", m.ref, "blocked", "model_source_scope_not_portable");
    } else if (modelAction(m.ref) === "create") {
      result.modelScopes.push({
        ref: m.ref,
        scope: { mode: "restricted", links: ["self"] },
        defaultScope: confined(m.defaultScope),
      });
      eligible.add(m.ref);
      decide("model_scope", m.ref, "create", "model_scope_confined");
    } else if (modelAction(m.ref) === "reuse") {
      eligible.add(m.ref);
      decide("model_scope", m.ref, "reuse", "model_scope_unchanged");
    } else
      decide(
        "model_scope",
        m.ref,
        modelAction(m.ref) === "choice_required" ? "choice_required" : "blocked",
        "model_scope_unresolved",
      );
  }
  // Conservatively require review of every reused model, including future collection
  // defaults and nested binding dependencies. No count or payload is read.
  const exposure = new Set([
    ...structural.exposureReviewRequired,
    ...bindings.exposureReviewRequired,
  ]);
  if ([...opts.approve].some((ref) => !exposure.has(ref))) return invalid();
  for (const ref of [...exposure].sort()) {
    decide(
      "exposure",
      ref,
      opts.approve.has(ref) ? "validated" : "choice_required",
      opts.approve.has(ref) ? "target_exposure_acknowledged" : "target_exposure_review_required",
    );
  }
  for (const r of delivered) {
    if (opts.omit.has(r.ref) || (!opts.includeRecords && !selected.has(r.ref))) {
      decide("record", r.ref, "omit", "record_omitted");
      continue;
    }
    if (!opts.includeRecords) {
      decide("record", r.ref, "choice_required", "record_import_or_omission_required");
      continue;
    }
    const model = models.get(r.modelRef);
    if (
      !model ||
      !eligible.has(r.modelRef) ||
      (r.modelVersionRef &&
        !structural.decisions.some(
          (d) =>
            d.kind === "version" &&
            d.ref === r.modelVersionRef &&
            (d.action === "create" || d.action === "reuse"),
        ))
    ) {
      const scopeDecision = result.decisions.find(
        (d) => d.kind === "model_scope" && d.ref === r.modelRef,
      );
      const versionDecision = structural.decisions.find(
        (d) => d.kind === "version" && d.ref === r.modelVersionRef,
      );
      const pending =
        scopeDecision?.action !== "blocked" &&
        versionDecision?.action !== "blocked" &&
        (scopeDecision?.action === "choice_required" ||
          versionDecision?.action === "choice_required");
      decide("record", r.ref, pending ? "choice_required" : "blocked", "record_model_unresolved");
      continue;
    }
    const scope = confined(r.scope, model.scope);
    if (selected.has(r.ref) && (scope.mode === "none" || r.archivee === true)) {
      decide("record", r.ref, "blocked", "record_selection_inaccessible");
      continue;
    }
    if (r.archivee === true && !opts.includeArchivedRecords) {
      decide("record", r.ref, "choice_required", "record_archive_confirmation_required");
      continue;
    }
    result.records.push({ ref: r.ref, modelRef: r.modelRef, scope, archivee: r.archivee === true });
    decide("record", r.ref, "create", "record_create_confined");
  }
  for (const r of external) {
    if (opts.omit.has(r.ref) || !selected.has(r.ref)) {
      decide("record_reference", r.ref, "omit", "record_reference_omitted");
      continue;
    }
    const id = opts.mappings.get(r.ref);
    if (!id) {
      decide("record_reference", r.ref, "choice_required", "record_mapping_required");
      continue;
    }
    const target = structural.targets.models.find((m) => m.ref === r.modelRef);
    if (
      !eligible.has(r.modelRef) ||
      !target ||
      modelAction(r.modelRef) !== "reuse" ||
      !opts.approve.has(r.modelRef)
    ) {
      const scopeDecision = result.decisions.find(
        (d) => d.kind === "model_scope" && d.ref === r.modelRef,
      );
      const pending =
        scopeDecision?.action === "choice_required" ||
        (eligible.has(r.modelRef) &&
          target !== undefined &&
          modelAction(r.modelRef) === "reuse" &&
          !opts.approve.has(r.modelRef));
      decide(
        "record_reference",
        r.ref,
        pending ? "choice_required" : "blocked",
        "record_target_model_unresolved",
      );
      continue;
    }
    const found = await readers.recordTargets.findReusable(org, target.id, id);
    if (!found || found.id !== id || found.organizationId !== org || found.modelId !== target.id) {
      decide("record_reference", r.ref, "blocked", "record_target_unavailable");
      continue;
    }
    result.recordTargets.push({ ref: r.ref, modelRef: r.modelRef, id });
    decide("record_reference", r.ref, "reuse", "record_target_eligible");
  }
  // Keep unresolved selections intact. Only explicit omission may remove a
  // selected ref; never turn a selected source into mode all.
  for (const [modelRef, source] of Object.entries(sources)) {
    result.selections.push({
      modelRef,
      mode: source.mode,
      recordRefs: (source.recordRefs ?? []).filter((ref) => !opts.omit.has(ref)),
    });
  }
  return result;
}
