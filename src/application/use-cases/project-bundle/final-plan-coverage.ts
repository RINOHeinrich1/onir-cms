import type {
  ProjectDecision,
  ProjectDecisionSubject,
} from "@/domain/project-bundle/decision-draft";
import type { FinalProjectOperation } from "@/domain/project-bundle/final-plan";
import type { inspectProjectOperational } from "./resolve-operational";

export type OperationalInspection = Extract<
  Awaited<ReturnType<typeof inspectProjectOperational>>,
  { ok: true }
>;
const key = (s: FinalProjectOperation["subject"]) => JSON.stringify(s);

// Explicit closed-world list: a new decision kind/action must be reviewed here.
// A B3 aggregate status alone cannot authorize an operation.
const structural = {
  reuse_template: ["template", "existing_target", "reuse"],
  install_template: ["template", "installation_candidate", "install"],
  create_model: ["model", "creation_candidate", "create"],
  reuse_model: ["model", "existing_target", "reuse"],
  create_model_version: ["model_version", "creation_candidate", "create_definition"],
  reuse_model_version: ["model_version", "existing_target", "reuse_definition"],
  create_privacy_policy: ["privacy", "creation_candidate", "create"],
  reuse_privacy_policy: ["privacy", "existing_target", "reuse"],
  assign_profile: ["profile", "profile_assignment_candidate", "assign"],
} as const;
const functional = {
  create_project_inactive: "project",
  create_record: "record",
  preserve_source_disabled: "source_model",
  preserve_empty_selection: "source_model",
  expose_declared_source: "source_model",
  preserve_legacy_sources: "legacy_sources",
  create_view: "view",
  create_attachment: "attachment",
  preserve_attachment_disabled: "attachment",
  publish_binding: "binding",
  mask_default_binding: "binding",
  leave_binding_unbound: "binding",
} as const;
const operational = {
  reuse_template_package: "asset",
  create_webhook_disabled: "webhook",
  inherit_response_route: "response_ai",
  assign_preferred_model: "response_ai",
} as const;

function expectedSubjects(r: OperationalInspection): ProjectDecisionSubject[] {
  const { spec, preview } = r;
  const d = spec.dependencies;
  const out: ProjectDecisionSubject[] = [
    { kind: "project" },
    { kind: "access" },
    { kind: "legacy_sources" },
    { kind: "response_ai" },
    { kind: "capacity" },
  ];
  if (
    preview.operational.storage.state !== "not_required" ||
    d.assets.some((a) => a.kind !== "template_package")
  )
    out.push({ kind: "storage" });
  const add = (
    kind: Exclude<Extract<ProjectDecisionSubject, { ref: string }>["kind"], "binding">,
    refs: readonly { ref: string }[],
  ) => {
    for (const { ref } of refs) {
      out.push({ kind, ref });
    }
  };
  add("template", d.templates);
  add("model", d.models);
  add("model_version", d.modelVersions);
  add("privacy", d.privacyPolicies);
  add("record", [...spec.records, ...d.recordReferences]);
  add("source_resource", d.sourceResources);
  add(
    "source_model",
    Object.keys(spec.project.config.informationSources.dataSources.models).map((ref) => ({ ref })),
  );
  add("view", spec.businessViews);
  add("attachment", spec.attachments);
  add("asset", d.assets);
  add("webhook", spec.webhooks);
  add("secret", d.secrets);
  const registration = spec.project.registration;
  if (registration.kind === "explicit" && registration.profileModelRef !== null)
    out.push({ kind: "profile", ref: registration.profileModelRef });
  // Effective bindings include the server-observed defaults/masks/absence.
  for (const b of preview.viewGraph.bindings)
    out.push({
      kind: "binding",
      ref: b.templateRef,
      surface: b.surface,
      contractKey: b.contractKey,
    });
  return out;
}

function unique<T extends { key: string }>(items: readonly T[]) {
  const m = new Map(items.map((i) => [i.key, i]));
  return m.size === items.length ? m : null;
}

/** Enumerate operations only when every expected decision and evidence row
 * has been consumed exactly once, including private structural identities. */
export function finalPlanCoverage(
  r: OperationalInspection,
): readonly FinalProjectOperation[] | null {
  const { draft, spec, preview } = r;
  const expected = new Set(expectedSubjects(r).map(key));
  if (
    expected.size !== draft.decisions.length ||
    !draft.decisions.every((d) => expected.delete(key(d.subject))) ||
    expected.size !== 0
  )
    return null;
  const actualBindings = new Set(draft.decisions.map((d) => key(d.subject)));
  if (
    spec.bindings.some(
      (b) =>
        !actualBindings.has(
          key({
            kind: "binding",
            ref: b.templateRef,
            surface: b.surface,
            contractKey: b.contractKey,
          }),
        ),
    )
  )
    return null;
  const structure = unique(r.structure.items),
    targets = unique(r.structuralTargets);
  const functions = unique(r.functional.items),
    operations = unique(r.operational.items);
  if (!structure || !targets || !functions || !operations) return null;
  const take = <
    T extends {
      key: string;
      subject: FinalProjectOperation["subject"];
      action: ProjectDecision["action"];
    },
  >(
    map: Map<string, T>,
    d: ProjectDecision,
  ) => {
    const row = map.get(d.key);
    map.delete(d.key);
    return row && key(row.subject) === key(d.subject) && row.action === d.action ? row : undefined;
  };
  const out: FinalProjectOperation[] = [];
  for (const d of draft.decisions) {
    const kind = d.subject.kind;
    const action = d.action;
    if (action !== null) {
      if (d.state !== "selected" && d.state !== "automatic") return null;
      if (Object.hasOwn(structural, action)) {
        const [expectedKind, state, operation] = structural[action as keyof typeof structural];
        const row = take(structure, d),
          target = targets.get(d.key);
        targets.delete(d.key);
        if (
          kind !== expectedKind ||
          row?.state !== state ||
          !target ||
          key(target.subject) !== key(d.subject) ||
          target.target.kind !== kind ||
          target.target.operation !== operation
        )
          return null;
        if (kind === "template" && take(operations, d)?.state !== "candidate_checked") return null;
      } else if (Object.hasOwn(functional, action)) {
        if (
          kind !== functional[action as keyof typeof functional] ||
          take(functions, d)?.state !== "candidate_checked"
        )
          return null;
      } else if (Object.hasOwn(operational, action)) {
        if (
          kind !== operational[action as keyof typeof operational] ||
          take(operations, d)?.state !== "candidate_checked"
        )
          return null;
      } else if (action === "preserve_access_policy") {
        if (
          kind !== "access" ||
          preview.access.nativeFields !== "checked" ||
          preview.access.channelPolicy !== "checked" ||
          spec.project.registration.kind !== "explicit"
        )
          return null;
      } else return null;
      out.push({ subject: d.subject, action });
      continue;
    }
    // Only the four evidence-driven non-choice subjects may advance beyond
    // resolution_required. Never silently resolve mappings, ACLs or policies.
    if (d.state !== "resolution_required") return null;
    const row = take(operations, d);
    if (!row) return null;
    if (
      kind === "asset" &&
      "ref" in d.subject &&
      row.state === "candidate_checked" &&
      row.code === "asset_bytes_and_consumer_verified"
    ) {
      const ref = d.subject.ref;
      const asset = spec.dependencies.assets.find((a) => a.ref === ref);
      if (
        !asset ||
        asset.kind === "template_package" ||
        !r.verifiedAssets.some(
          (a) =>
            a.ref === asset.ref && a.sha256 === asset.sha256 && a.sizeBytes === asset.sizeBytes,
        )
      )
        return null;
      out.push({ subject: d.subject, action: "import_verified_asset" });
    } else if (
      kind === "secret" &&
      row.state === "value_required_at_commit" &&
      row.code === "secret_slot_checked_value_not_supplied"
    )
      out.push({ subject: d.subject, action: "defer_secret_value" });
    else if (
      kind === "capacity" &&
      row.state === "candidate_checked" &&
      row.code === "project_capacity_observed_recheck_required"
    )
      out.push({ subject: d.subject, action: "recheck_project_capacity" });
    else if (
      kind === "storage" &&
      row.state === "candidate_checked" &&
      row.code === "storage_rls_lower_bound_checked_recheck_required"
    )
      out.push({ subject: d.subject, action: "recheck_storage_capacity" });
    else return null;
  }
  if (structure.size || targets.size || operations.size || functions.size !== 1) return null;
  const config = [...functions.values()][0];
  if (
    config?.subject.kind !== "configuration" ||
    config.action !== null ||
    config.state !== "candidate_checked" ||
    config.code !== "configuration_native_shape_checked"
  )
    return null;
  out.push({ subject: { kind: "configuration" }, action: "materialize_configuration" });
  return out;
}
