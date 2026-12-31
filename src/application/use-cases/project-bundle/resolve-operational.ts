import { type Actor, actorCan, organizationOf } from "@/application/actor";
import { ValidationError } from "@/application/errors";
import {
  portableAssetFormatIssue,
  portableAssetSizeValid,
} from "@/application/use-cases/chatbot-bundle/portable-asset-policy";
import { assertPortableWebhookMappings } from "@/application/use-cases/chatbot-bundle/portable-webhook-policy";
import { inspectPortableWebhookShape } from "@/application/use-cases/chatbot-bundle/portable-webhook-shape";
import { detectFileMime } from "@/domain/file-format-inspection";
import type { ProjectTemplatePreview } from "@/domain/project-bundle/contracts";
import type {
  ProjectDecision,
  ProjectDecisionSubject,
} from "@/domain/project-bundle/decision-draft";
import type {
  ProjectOperationalItem,
  ProjectOperationalResolution,
} from "@/domain/project-bundle/operational-resolution";
import { packageSha256Hex } from "@/infrastructure/chatbot-bundle/verify-template-package";
import { inspectIncomingProjectPackage } from "@/infrastructure/project-bundle/package-evidence";
import { decisionDigest } from "./decision-proposals";
import { FunctionalMappingRequired, functionalModels } from "./functional-models";
import type { ProjectPreviewDependencies } from "./preview-resolution";
import { inspectProjectFunctional } from "./resolve-functional";
import type { StructuralTarget } from "./resolve-structure";

const operationalKinds = new Set([
  "asset",
  "webhook",
  "secret",
  "response_ai",
  "capacity",
  "storage",
  "template",
]);
const keyOf = (s: ProjectDecisionSubject) => JSON.stringify(s);
type State = ProjectOperationalItem["state"];

/** B3. Only archive transport supplies bytes. JSON is metadata only.
 * Recompute C1–B2, add evidence from the same authorized snapshot, then
 * verify the bounded supplied bytes. No receipt, storage write, send or IA. */
export async function inspectProjectOperational(
  deps: ProjectPreviewDependencies,
  actor: Actor,
  text: string,
  supplied: ReadonlyMap<string, Buffer> = new Map(),
) {
  const result = await inspectProjectFunctional(
    { ...deps, observeOperationalEvidence: true },
    actor,
    text,
  );
  if (!result.ok) return result;
  deps.observe?.("physical");
  const { spec, preview, draft, structure, functional, structuralFacts, structuralTargets } =
    result;
  if ([...supplied.keys()].some((ref) => !spec.dependencies.assets.some((a) => a.ref === ref)))
    return {
      ok: false as const,
      status: 400 as const,
      issues: [{ code: "asset_undeclared_bytes", path: "/spec/dependencies/assets" }],
    };
  const facts = structuralFacts.operational;
  const items = new Map<string, ProjectOperationalItem>();
  const decisions = new Map<string, ProjectDecision>();
  const lookup = (kind: StructuralTarget["kind"], ref: string) =>
    structuralTargets.find((t) => t.subject.kind === kind && t.subject.ref === ref)?.target;
  const models = functionalModels(spec, structuralFacts, organizationOf(actor), lookup);
  const isChecked = (subject: ProjectDecisionSubject) =>
    items.get(keyOf(subject))?.state === "candidate_checked";
  const functionalChecked = (subject: ProjectDecisionSubject) =>
    functional.items.some(
      (item) =>
        JSON.stringify(item.subject) === keyOf(subject) && item.state === "candidate_checked",
    );
  const set = (subject: ProjectDecisionSubject, state: State, code: string) => {
    const item = items.get(keyOf(subject));
    if (
      item &&
      item.state !== "blocked" &&
      (item.state !== "choice_required" || state === "blocked")
    )
      items.set(keyOf(subject), { ...item, state, code });
  };
  const selected = (subject: ProjectDecisionSubject) =>
    decisions.get(keyOf(subject))?.state === "selected";
  for (const d of draft.decisions) {
    if (!operationalKinds.has(d.subject.kind)) continue;
    const state =
      draft.status === "blocked" || d.state === "blocked"
        ? "blocked"
        : d.state === "choice_required"
          ? "choice_required"
          : "resolution_required";
    decisions.set(keyOf(d.subject), d);
    items.set(keyOf(d.subject), {
      key: d.key,
      subject: d.subject,
      action: d.action,
      state,
      code:
        state === "blocked"
          ? "operational_draft_blocked"
          : state === "choice_required"
            ? "operational_choice_required"
            : "operational_evidence_required",
    });
  }

  // Exact catalogue metadata is not proof of actual stored package content.
  for (const dep of spec.dependencies.templates) {
    const subject = { kind: "template", ref: dep.ref } as const;
    if (!selected(subject)) continue;
    const target = lookup("template", dep.ref);
    const evidence = facts?.packages.get(dep.ref);
    if (target?.kind !== "template")
      set(subject, "resolution_required", "template_exact_target_required");
    else if (!evidence || evidence.manifestSha256 !== target.manifestSha256)
      set(subject, "resolution_required", "template_local_package_verification_required");
    else set(subject, "candidate_checked", "template_local_package_verified");
  }

  const verifiedAssets: { ref: string; sha256: string; sizeBytes: number }[] = [];
  let logicalBytes = 0;
  for (const asset of spec.dependencies.assets) {
    const subject = { kind: "asset", ref: asset.ref } as const;
    const observed = preview.operational.assets.find((a) => a.ref === asset.ref);
    const bytes = supplied.get(asset.ref);
    const uses = facts?.assetUses.filter((u) => u.ref === asset.ref) ?? [];
    if (!observed || observed.state === "blocked" || !uses.length) {
      continue;
    }
    if (bytes && (bytes.length !== asset.sizeBytes || packageSha256Hex(bytes) !== asset.sha256)) {
      set(subject, "blocked", "asset_bytes_integrity_failed");
      continue;
    }
    if (asset.kind === "template_package") {
      const targets = spec.dependencies.templates.filter((t) => t.packageAssetRef === asset.ref);
      // Verify incoming package even when no native target exists. This does
      // not grant platform trust, install or select a new catalogue identity.
      try {
        if (targets.length === 0 || asset.mime !== "application/zip") throw new ValidationError();
        for (const dep of targets) {
          const local = facts?.packages.get(dep.ref);
          const digest = dep.manifestSha256 ?? local?.manifestSha256;
          const suppliedEvidence = bytes
            ? inspectIncomingProjectPackage(bytes, {
                ...dep,
                ...(digest === undefined ? {} : { manifestSha256: digest }),
              })
            : undefined;
          if (
            suppliedEvidence &&
            local &&
            (suppliedEvidence.manifestSha256 !== local.manifestSha256 ||
              suppliedEvidence.contentDigest !== local.contentDigest)
          )
            throw new ValidationError();
        }
      } catch (error) {
        if (!(error instanceof ValidationError)) throw error;
        set(subject, "blocked", "template_supplied_package_invalid_or_different");
        continue;
      }
      if (selected(subject) && targets.every((t) => isChecked({ kind: "template", ref: t.ref }))) {
        set(
          subject,
          "candidate_checked",
          bytes ? "template_supplied_package_equivalent" : "template_local_reuse_verified",
        );
        if (bytes)
          verifiedAssets.push({ ref: asset.ref, sha256: asset.sha256, sizeBytes: bytes.length });
      } else
        set(
          subject,
          "resolution_required",
          bytes
            ? "template_package_catalog_resolution_required"
            : "template_package_target_or_bytes_required",
        );
      continue;
    }
    if (!bytes) {
      set(subject, "resolution_required", "asset_bytes_required");
      continue;
    }
    if (
      !portableAssetSizeValid(asset) ||
      portableAssetFormatIssue(asset, deps.customFileExtensions ?? "") ||
      (asset.customExtension === undefined && detectFileMime(bytes) !== asset.mime)
    ) {
      set(subject, "blocked", "asset_native_format_invalid");
      continue;
    }
    const targetChecked = uses.every(({ path }) => {
      if (asset.kind === "template_param") {
        const surface = /^\/chatbot\/channels\/(page|widget)\/params\//.exec(path)?.[1];
        if (surface !== "page" && surface !== "widget") return false;
        const ref = spec.project.channels[surface].templateRef;
        return (
          ref !== null &&
          isChecked({ kind: "template", ref }) &&
          (preview.templates as readonly ProjectTemplatePreview[])
            .find((t) => t.ref === ref)
            ?.channels.some((c) => c.surface === surface && c.state !== "incompatible")
        );
      }
      const index = /^\/records\/(\d+)\//.exec(path)?.[1];
      const record = index === undefined ? undefined : spec.records[Number(index)];
      return !!record && functionalChecked({ kind: "record", ref: record.ref });
    });
    if (!targetChecked) {
      set(subject, "resolution_required", "asset_selected_consumer_required");
      continue;
    }
    logicalBytes += bytes.length;
    verifiedAssets.push({ ref: asset.ref, sha256: asset.sha256, sizeBytes: bytes.length });
    set(subject, "candidate_checked", "asset_bytes_and_consumer_verified");
  }
  // Compute completeness across all assets, not merely the last successful one.
  const allNonPackageVerified = spec.dependencies.assets
    .filter((a) => a.kind !== "template_package")
    .every((a) => isChecked({ kind: "asset", ref: a.ref }));

  // Revalidate native mappings with B1-selected model identities and B2
  // validated snapshot definitions. Never infer a model from an opaque ref.
  const configChecked = functional.items.some(
    (i) => i.subject.kind === "configuration" && i.state === "candidate_checked",
  );
  for (const hook of spec.webhooks) {
    const subject = { kind: "webhook", ref: hook.ref } as const;
    if (!selected(subject)) continue;
    const observed = preview.operational.webhooks.find((h) => h.ref === hook.ref);
    if (!configChecked || !observed || !["review", "secrets_required"].includes(observed.state)) {
      set(subject, "resolution_required", "webhook_selected_model_configuration_required");
      continue;
    }
    try {
      const snapshots = spec.project.config.fiches.filter(
        (f) => hook.ficheKey === null || f.key === hook.ficheKey,
      );
      if (
        !snapshots.length ||
        snapshots.some((f) => !f.sourceModelRef || !models.current(f.sourceModelRef))
      )
        throw new FunctionalMappingRequired();
      const native = inspectPortableWebhookShape(hook, "/webhooks", () => {});
      assertPortableWebhookMappings(native, snapshots.map(models.snapshot));
      set(subject, "candidate_checked", "webhook_mapping_checked_disabled_only");
    } catch (error) {
      if (error instanceof FunctionalMappingRequired)
        set(subject, "resolution_required", "webhook_selected_model_required");
      else if (error instanceof ValidationError)
        set(subject, "blocked", "webhook_native_mapping_invalid");
      else throw error;
    }
  }
  for (const slot of preview.operational.secrets) {
    const subject = { kind: "secret", ref: slot.ref } as const;
    if (
      slot.state === "value_required" &&
      slot.uses.length &&
      slot.uses.every((u) => isChecked({ kind: "webhook", ref: u.webhookRef }))
    )
      set(subject, "value_required_at_commit", "secret_slot_checked_value_not_supplied");
    else set(subject, "resolution_required", "secret_use_or_removal_required");
  }

  const aiSubject = { kind: "response_ai" } as const;
  const ai = facts?.ai;
  if (selected(aiSubject) && ai) {
    const action = decisions.get(keyOf(aiSubject))?.action;
    if (action === "inherit_response_route" && ai.response.state === "review")
      set(aiSubject, "candidate_checked", "ai_inherited_route_metadata_checked");
    else if (
      action === "assign_preferred_model" &&
      actorCan(actor, "ai:assign") &&
      ai.exact === "one" &&
      ai.directTarget
    ) {
      const override =
        ai.response.source === "usage_cluster" ||
        (ai.response.source === "usage_model" &&
          (ai.responseTarget?.providerId !== ai.directTarget.providerId ||
            ai.responseTarget?.model !== ai.directTarget.model));
      set(
        aiSubject,
        override ? "resolution_required" : "candidate_checked",
        override
          ? "ai_effective_response_override_requires_resolution"
          : "ai_direct_model_grant_checked",
      );
    }
  }
  if (facts?.capacity && preview.operational.capacity === "review")
    set({ kind: "capacity" }, "candidate_checked", "project_capacity_observed_recheck_required");
  const storage = facts?.storage;
  if (
    items.has(keyOf({ kind: "storage" })) &&
    allNonPackageVerified &&
    storage &&
    !preview.operational.storage.packagesRequireReview
  ) {
    const valid = /^\d+$/.test(storage.used) && (storage.max === null || /^\d+$/.test(storage.max));
    if (!valid)
      set({ kind: "storage" }, "resolution_required", "storage_native_observation_invalid");
    else if (
      storage.max !== null &&
      BigInt(storage.used) + BigInt(logicalBytes) > BigInt(storage.max)
    )
      set({ kind: "storage" }, "blocked", "storage_minimum_exceeded");
    else
      set(
        { kind: "storage" },
        "candidate_checked",
        "storage_rls_lower_bound_checked_recheck_required",
      );
  }
  const ordered = [...items.values()];
  const status =
    draft.status === "blocked" ||
    functional.status === "blocked" ||
    ordered.some((i) => i.state === "blocked")
      ? "blocked"
      : functional.status === "choices_required" ||
          ordered.some((i) => i.state === "choice_required")
        ? "choices_required"
        : functional.status === "resolution_required" ||
            ordered.some((i) => i.state === "resolution_required")
          ? "resolution_required"
          : "candidates_checked";
  const operational: ProjectOperationalResolution = {
    operationalVersion: 1,
    stage: "operational_resolution",
    status,
    readyToProvision: false,
    basisHash: draft.basisHash,
    draftHash: draft.draftHash,
    structuralHash: structure.structuralHash,
    functionalHash: functional.functionalHash,
    operationalHash: decisionDigest({
      domain: "onir.project.operational.candidates.v1",
      functionalHash: functional.functionalHash,
      status,
      items: ordered,
      facts: facts
        ? {
            capacity: facts.capacity,
            storage: facts.storage ?? null,
            ai: facts.ai ?? null,
            packages: [...facts.packages],
          }
        : null,
      verifiedAssets,
    }),
    items: ordered,
  };
  return { ...result, operational, verifiedAssets };
}

/** Explicit public projection; never spread the private result into HTTP. */
export async function resolveProjectOperational(
  deps: ProjectPreviewDependencies,
  actor: Actor,
  text: string,
  supplied?: ReadonlyMap<string, Buffer>,
) {
  const result = await inspectProjectOperational(deps, actor, text, supplied);
  return result.ok
    ? {
        ok: true as const,
        preview: result.preview,
        draft: result.draft,
        structure: result.structure,
        functional: result.functional,
        operational: result.operational,
      }
    : result;
}
