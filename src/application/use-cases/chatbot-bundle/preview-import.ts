import { type Actor, assertCan, organizationOf } from "@/application/actor";
import { ValidationError } from "@/application/errors";
import { canonicalBundleJson } from "./inspect-structural-dependencies";
import {
  type AutomationInspectionReaders,
  inspectWebhooksAndQuotas,
} from "./inspect-webhooks-and-quotas";
import { BUNDLE_LIMITS } from "./validate-bundle";

type Obj = Record<string, unknown>;
function object(value: unknown): value is Obj {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
export type PreviewInput = {
  bundle: string;
  bindingOptions: Obj;
  dataOptions: Obj;
  webhookOptions: Obj;
};

export function assertPreviewAccess(actor: Actor): string {
  const org = organizationOf(actor);
  for (const permission of [
    "links:import",
    "links:create",
    "project:read",
    "project:write",
  ] as const)
    assertCan(actor, permission);
  return org;
}

/** A JSON envelope, not a portable-format extension. No secret values, bytes,
 * tenant, client plan or client authorization accepted. Stage options are
 * validated by the existing inspectors, never interpreted as authority. */
export function parsePreviewInput(input: unknown): PreviewInput {
  if (
    !object(input) ||
    Object.keys(input).some(
      (key) => !["bundle", "bindingOptions", "dataOptions", "webhookOptions"].includes(key),
    )
  )
    throw new ValidationError("Enveloppe preview invalide");
  const envelope = input;
  const bundle = envelope.bundle;
  if (typeof bundle !== "string" || new TextEncoder().encode(bundle).length > BUNDLE_LIMITS.bytes)
    throw new ValidationError("Document preview invalide ou trop volumineux");
  function options(key: string): Obj {
    const value = Object.hasOwn(envelope, key) ? envelope[key] : {};
    if (!object(value)) throw new ValidationError("Options preview invalides");
    // Bound depth before serialization to prevent adversarial nesting in options.
    const pending = [{ value, depth: 0 }];
    let nodes = 0;
    while (pending.length > 0) {
      const item = pending.pop();
      if (!item) break;
      if (++nodes > 10000 || item.depth > 8)
        throw new ValidationError("Options preview trop complexes");
      for (const [name, child] of Object.entries(item.value)) {
        if (["__proto__", "constructor", "prototype"].includes(name))
          throw new ValidationError("Clé preview invalide");
        if (child !== null && typeof child === "object")
          pending.push({ value: child as Obj, depth: item.depth + 1 });
      }
    }
    if (new TextEncoder().encode(JSON.stringify(value)).length > 128 * 1024)
      throw new ValidationError("Options preview trop volumineuses");
    return value;
  }
  return {
    bundle,
    bindingOptions: options("bindingOptions"),
    dataOptions: options("dataOptions"),
    webhookOptions: options("webhookOptions"),
  };
}

type Action =
  | "create"
  | "reuse"
  | "validated"
  | "publish"
  | "none"
  | "omit"
  | "blocked"
  | "choice_required";
export type PreviewDecision = {
  stage: "structural" | "functional" | "bindings" | "records" | "assets" | "webhooks_quotas";
  ref: string;
  action: Action;
  code: string;
  kind?: string;
  surface?: "page" | "widget";
  contractKey?: string;
};
export type ImportPreview =
  | { ok: false; readyToImport: false; status: "invalid"; issues: { code: string }[] }
  | {
      ok: true;
      status: "blocked" | "choices_required" | "secrets_required" | "ready";
      readyToImport: boolean;
      planHash: string;
      decisions: PreviewDecision[];
      secretSlots: { ref: string; uses: { webhookRef: string; path: string }[] }[];
      aiCandidates: { providerId: string; label: string; model: string }[];
      selections: { modelRef: string; mode: "all" | "selected"; recordRefs: string[] }[];
      counts: { recordsToCreate: number; recordsToReuse: number; plannedAssetBytes: number };
    };

/** B03.D: compose the native dry-runs exactly once per snapshot. This public
 * projection is an allowlist; internal targets, definitions, overrides,
 * record values and URLs must never be serialized to HTTP. */
export async function previewChatbotImport(
  readers: AutomationInspectionReaders,
  actor: Actor,
  input: PreviewInput,
): Promise<ImportPreview> {
  const org = assertPreviewAccess(actor);
  const parsed = readers.parse(input.bundle);
  if (!parsed.ok)
    return {
      ok: false,
      readyToImport: false,
      status: "invalid",
      issues: parsed.issues.map(({ code }) => ({ code })),
    };
  const inspected = await inspectWebhooksAndQuotas(
    {
      ...readers,
      parse: (text) => {
        if (text !== input.bundle) throw new ValidationError("Document incohérent");
        return parsed;
      },
    },
    actor,
    input.bundle,
    input.bindingOptions,
    input.dataOptions,
    new Map(),
    input.webhookOptions,
  );
  if (!inspected.ok)
    return {
      ok: false,
      readyToImport: false,
      status: "invalid",
      issues: inspected.issues.map(({ code }) => ({ code })),
    };
  const assets = inspected.assets;
  const records = assets.records;
  const bindings = records.bindings;
  const functional = bindings.functional;
  const structural = functional.structural;
  const decisions: PreviewDecision[] = [];
  for (const d of structural.decisions)
    decisions.push({
      stage: "structural",
      kind: d.kind,
      ref: d.ref,
      action: d.action,
      code: d.code,
    });
  for (const d of functional.decisions)
    decisions.push({
      stage: "functional",
      kind: d.kind,
      ref: d.ref,
      action: d.action,
      code: d.code,
    });
  for (const d of bindings.decisions)
    decisions.push({
      stage: "bindings",
      ref: d.templateRef,
      surface: d.surface,
      contractKey: d.contractKey,
      action: d.action,
      code: d.code,
    });
  for (const d of records.decisions)
    decisions.push({ stage: "records", kind: d.kind, ref: d.ref, action: d.action, code: d.code });
  for (const d of assets.decisions)
    decisions.push({ stage: "assets", ref: d.ref, action: d.action, code: d.code });
  for (const d of inspected.decisions)
    decisions.push({ stage: "webhooks_quotas", ref: d.ref, action: d.action, code: d.code });
  // V1 does not yet offer an authorized local prospect chooser. Never turn a
  // specific link into a standard link or implicitly link to a prospect.
  const bundle = parsed.bundle as { chatbot: { type: string } };
  if (bundle.chatbot.type === "specifique")
    decisions.push({
      stage: "functional",
      kind: "prospect",
      ref: "chatbot",
      action: "blocked",
      code: "specific_prospect_binding_not_supported",
    });
  const blocked = decisions.some((d) => d.action === "blocked");
  const otherChoices = decisions.some(
    (d) => d.action === "choice_required" && d.code !== "webhook_secret_values_required",
  );
  const secrets =
    inspected.secretSlots.length > 0 || decisions.some((d) => d.action === "choice_required");
  const status = blocked
    ? "blocked"
    : otherChoices
      ? "choices_required"
      : secrets
        ? "secrets_required"
        : "ready";
  // Diagnostic comparison, not a signature, reservation or permission to commit.
  // Bind to the exact canonical document, submitted choices, actor and observed
  // native plan (including internal target revisions). B04 must rebuild it.
  const planHash = readers.sha256(
    canonicalBundleJson({
      version: 1,
      actor: { id: actor.id, org, role: actor.role, isSuperAdmin: actor.isSuperAdmin },
      bundle: parsed.bundle,
      bindingOptions: input.bindingOptions,
      dataOptions: input.dataOptions,
      webhookOptions: input.webhookOptions,
      inspected,
      decisions,
    }),
  );
  return {
    ok: true,
    status,
    readyToImport: status === "ready",
    planHash,
    decisions,
    secretSlots: inspected.secretSlots.map(({ ref, uses }) => ({
      ref,
      uses: uses.map(({ webhookRef, path }) => ({ webhookRef, path })),
    })),
    // The native stage only provides candidates after ai:read, ai:assign, ai:list
    // and tenant/model checks. No provider URLs, keys or hints are projected.
    aiCandidates: functional.aiCandidates.map(({ providerId, label, model }) => ({
      providerId,
      label,
      model,
    })),
    selections: records.selections.map(({ modelRef, mode, recordRefs }) => ({
      modelRef,
      mode,
      recordRefs: [...recordRefs],
    })),
    counts: {
      recordsToCreate: records.records.length,
      recordsToReuse: records.recordTargets.length,
      plannedAssetBytes: inspected.plannedAssetBytes,
    },
  };
}
