import { type Actor, assertCan, organizationOf } from "@/application/actor";
import { ValidationError } from "@/application/errors";
import { registeredBundleV1Issues } from "@/domain/chatbot-bundle/registered-v1";
import { canonicalBundleJson, type TemplateDependency } from "./inspect-structural-dependencies";
import {
  type AutomationInspection,
  type AutomationInspectionReaders,
  inspectWebhooksAndQuotas,
} from "./inspect-webhooks-and-quotas";
import { publicDiagnosticPath } from "./preview-diagnostic-path";
import { renamePortableModels } from "./rename-models";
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
  | "choice_required"
  | "warning";
export type PreviewDecision = {
  stage: "structural" | "functional" | "bindings" | "records" | "assets" | "webhooks_quotas";
  ref: string;
  action: Action;
  code: string;
  path: string;
  paths?: string[];
  kind?: string;
  surface?: "page" | "widget";
  contractKey?: string;
};
export type ImportPreview =
  | { ok: false; readyToImport: false; status: "invalid"; issues: { code: string; path: string }[] }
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

/** Internal-only transport context. Construct from readBundleArchive, never
 * from a JSON envelope. No upload or persistence is authorized by this context. */
export type ArchiveInspectionContext = {
  digest: string;
  supplied: ReadonlyMap<string, Uint8Array>;
};

/** Internal composition shared by preview and the future transaction.
 * The public projection is an allowlist. Never serialize this composition to HTTP. */
type PortableModel = {
  ref: string;
  definition: Record<string, unknown> & { key: string; retrieval?: unknown };
};

function modelDefinition(value: Record<string, unknown>): Record<string, unknown> {
  return {
    key: value.key,
    label: value.label,
    description: value.description,
    intent: value.intent,
    fields: value.fields,
    statuses: value.statuses,
    renderTemplate: value.renderTemplate,
    instructions: value.instructions,
  };
}

function kebabModelKey(value: string): string {
  const base = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72);
  return base === "" ? "model" : base;
}

/** Les conflits de clés sont un détail d'implémentation, pas une décision
 * métier : une nouvelle clé libre est choisie sans interrompre l'utilisateur. */
async function automaticModelRenames(
  readers: AutomationInspectionReaders,
  organizationId: string,
  parsed: Extract<ReturnType<AutomationInspectionReaders["parse"]>, { ok: true }>,
  explicit: unknown,
  reuse: unknown,
  replace: unknown,
): Promise<unknown[]> {
  const bundle = parsed.bundle as { dependencies?: { models?: PortableModel[] } };
  const models = bundle.dependencies?.models ?? [];
  if (models.length === 0) return Array.isArray(explicit) ? explicit : [];
  const explicitRefs = new Set(
    Array.isArray(explicit)
      ? explicit.flatMap((entry) =>
          object(entry) && typeof entry.ref === "string" ? [entry.ref] : [],
        )
      : [],
  );
  const reuseRefs = new Set(
    Array.isArray(reuse) ? reuse.filter((entry): entry is string => typeof entry === "string") : [],
  );
  const replaceRefs = new Set(
    Array.isArray(replace)
      ? replace.filter((entry): entry is string => typeof entry === "string")
      : [],
  );
  const taken = new Set(models.map((model) => model.definition.key));
  const result: unknown[] = Array.isArray(explicit) ? [...explicit] : [];
  for (const model of models) {
    if (explicitRefs.has(model.ref) || reuseRefs.has(model.ref) || replaceRefs.has(model.ref))
      continue;
    const key = model.definition.key;
    const existing = await readers.models.findByKey(organizationId, key);
    if (existing === null) continue;
    const incompatible =
      canonicalBundleJson(modelDefinition(existing as unknown as Record<string, unknown>)) !==
        canonicalBundleJson(modelDefinition(model.definition)) ||
      canonicalBundleJson(existing.retrieval) !== canonicalBundleJson(model.definition.retrieval);
    if (!incompatible) continue;
    const base = kebabModelKey(key);
    let candidate = base;
    for (let suffix = 2; suffix < 10000; suffix += 1) {
      if (
        !taken.has(candidate) &&
        (await readers.models.findByKey(organizationId, candidate)) === null
      )
        break;
      candidate = `${base}-${suffix}`;
    }
    taken.add(candidate);
    result.push({ ref: model.ref, key: candidate });
  }
  return result;
}

export async function composeChatbotImport(
  readers: AutomationInspectionReaders,
  actor: Actor,
  input: PreviewInput,
  now = Date.now(),
  archive?: ArchiveInspectionContext,
): Promise<
  | { preview: Extract<ImportPreview, { ok: false }> }
  | {
      preview: Extract<ImportPreview, { ok: true }>;
      document: unknown;
      inspected: Extract<AutomationInspection, { ok: true }>;
    }
> {
  const org = assertPreviewAccess(actor);
  if (archive !== undefined && !/^[a-f0-9]{64}$/.test(archive.digest))
    throw new ValidationError("Empreinte archive invalide");
  const original = readers.parse(input.bundle);
  let parsed = original;
  if (!parsed.ok)
    return {
      preview: {
        ok: false,
        readyToImport: false,
        status: "invalid",
        issues: parsed.issues.map(({ code, path }) => ({ code, path: publicDiagnosticPath(path) })),
      },
    };
  // The trusted parser has validated the V1 shape. An old document cannot
  // prove its original registered policies, even if a channel is disabled.
  const registeredIssues = registeredBundleV1Issues(
    (parsed.bundle as { chatbot: { channels: Parameters<typeof registeredBundleV1Issues>[0] } })
      .chatbot.channels,
  );
  if (registeredIssues.length > 0)
    return {
      preview: {
        ok: false,
        readyToImport: false,
        status: "invalid",
        issues: registeredIssues,
      },
    };
  const { renameModels, ...bindingOptions } = input.bindingOptions;
  const effectiveRenames = await automaticModelRenames(
    readers,
    org,
    parsed,
    renameModels,
    bindingOptions.reuseModelRefs,
    bindingOptions.replaceModelRefs,
  );
  const renamed = renamePortableModels(
    parsed,
    effectiveRenames.length === 0 ? undefined : effectiveRenames,
    bindingOptions.reuseModelRefs,
  );
  if (renamed.renames.length > 0) {
    parsed = readers.parse(canonicalBundleJson(renamed.document));
    if (!parsed.ok)
      return {
        preview: {
          ok: false,
          readyToImport: false,
          status: "invalid",
          issues: parsed.issues.map(({ code, path }) => ({
            code,
            path: publicDiagnosticPath(path),
          })),
        },
      };
  }
  const resolved = parsed;
  const {
    planArchiveTemplate: _directPlan,
    planArchiveTemplateFromBytes,
    ...baseReaders
  } = readers;
  const inspected = await inspectWebhooksAndQuotas(
    {
      ...baseReaders,
      ...(archive === undefined || planArchiveTemplateFromBytes === undefined
        ? {}
        : {
            planArchiveTemplate: (
              organizationId: string,
              dependency: TemplateDependency,
              reserved: ReadonlySet<string>,
            ) => {
              const bytes =
                dependency.packageAssetRef === undefined
                  ? undefined
                  : archive.supplied.get(dependency.packageAssetRef);
              return bytes === undefined
                ? Promise.resolve(null)
                : planArchiveTemplateFromBytes(organizationId, dependency, bytes, reserved);
            },
          }),
      parse: (text) => {
        if (text !== input.bundle) throw new ValidationError("Document incohérent");
        return resolved;
      },
    },
    actor,
    input.bundle,
    bindingOptions,
    input.dataOptions,
    archive?.supplied ?? new Map(),
    input.webhookOptions,
    archive === undefined ? "explicit" : "verified_archive",
  );
  if (!inspected.ok)
    return {
      preview: {
        ok: false,
        readyToImport: false,
        status: "invalid",
        issues: inspected.issues.map(({ code, path }) => ({
          code,
          path: publicDiagnosticPath(path),
        })),
      },
    };
  const assets = inspected.assets;
  if (
    archive !== undefined &&
    assets.verifiedAssets.some((asset) => asset.kind === "template_param")
  ) {
    for (const decision of assets.records.bindings.functional.decisions) {
      if (decision.code === "channel_assets_unresolved") {
        decision.action = "validated";
        decision.code = "channel_native_validated";
      }
    }
  }
  const records = assets.records;
  const bindings = records.bindings;
  const functional = bindings.functional;
  const structural = functional.structural;
  const document = resolved.bundle as {
    chatbot: { type: string; expiresAt: string | null };
    dependencies: Record<string, { ref: string; kind?: string }[]>;
    records?: { ref: string }[];
    bindings?: { surface: string; templateRef: string; contractKey: string }[];
  };
  const indexed = (base: string, entries: { ref: string }[] | undefined, ref: string) => {
    const index = entries?.findIndex((item) => item.ref === ref) ?? -1;
    return index < 0 ? base : `${base}/${index}`;
  };
  const dependency = (kind: string, ref: string) =>
    indexed(`/dependencies/${kind}`, document.dependencies[kind], ref);
  const decisions: PreviewDecision[] = [];
  for (const d of structural.decisions)
    decisions.push({
      stage: "structural",
      path: dependency(
        d.kind === "model" ? "models" : d.kind === "version" ? "modelVersions" : "templates",
        d.ref,
      ),
      kind: d.kind,
      ref: d.ref,
      action: d.action,
      code: d.code,
    });
  for (const d of functional.decisions)
    decisions.push({
      stage: "functional",
      path:
        d.kind === "privacy"
          ? dependency("privacyPolicies", d.ref)
          : d.kind === "ai"
            ? "/chatbot/ai"
            : d.ref === "page" || d.ref === "widget"
              ? `/chatbot/channels/${d.ref}`
              : "/chatbot/channels",
      kind: d.kind,
      ref: d.ref,
      action: d.action,
      code: d.code,
    });
  for (const d of bindings.decisions) {
    const index =
      document.bindings?.findIndex(
        (b) =>
          b.surface === d.surface &&
          b.templateRef === d.templateRef &&
          b.contractKey === d.contractKey,
      ) ?? -1;
    decisions.push({
      stage: "bindings",
      path: index >= 0 ? `/bindings/${index}` : `/chatbot/channels/${d.surface}`,
      ref: d.templateRef,
      surface: d.surface,
      contractKey: d.contractKey,
      action: d.action,
      code: d.code,
    });
  }
  for (const d of records.decisions)
    decisions.push({
      stage: "records",
      kind: d.kind,
      ref: d.ref,
      action: d.action,
      code: d.code,
      path:
        d.kind === "record"
          ? indexed("/records", document.records, d.ref)
          : dependency(d.kind === "record_reference" ? "recordReferences" : "models", d.ref),
    });
  for (const d of assets.decisions)
    decisions.push({
      stage: "assets",
      ref: d.ref,
      action: d.action,
      code: d.code,
      path: dependency("assets", d.ref),
      paths: [...new Set(d.paths.map(publicDiagnosticPath))],
    });
  for (const d of inspected.decisions)
    decisions.push({
      stage: "webhooks_quotas",
      ref: d.ref,
      action: d.action,
      code: d.code,
      path: publicDiagnosticPath(d.path),
    });
  // V1 does not yet offer an authorized local appUser chooser. Never turn a
  // specific link into a standard link or implicitly link to a appUser.
  for (const rename of renamed.renames) {
    const created = structural.decisions.some(
      (d) => d.kind === "model" && d.ref === rename.ref && d.action === "create",
    );
    decisions.push({
      stage: "structural",
      kind: "model",
      ref: rename.ref,
      path: `${dependency("models", rename.ref)}/definition/key`,
      action: created ? "validated" : "blocked",
      code: created ? "model_rename_planned" : "model_rename_target_unavailable",
    });
  }
  if (document.chatbot.expiresAt !== null && Date.parse(document.chatbot.expiresAt) <= now)
    decisions.push({
      stage: "functional",
      ref: "chatbot",
      kind: "expiration",
      path: "/chatbot/expiresAt",
      action: "warning",
      code: "chatbot_expired",
    });
  if (document.chatbot.type === "specifique")
    decisions.push({
      stage: "functional",
      kind: "appUser",
      path: "/chatbot/type",
      ref: "chatbot",
      action: "blocked",
      code: "specific_app_user_binding_not_supported",
    });
  // Only explicitly supported materializations may pass: fiche resources and
  // one verified private template package. Presentation assets still block.
  const materializedAssetRefs = new Set(
    assets.decisions
      .filter((decision) => decision.action !== "omit")
      .map((decision) => decision.ref),
  );
  const archiveRequiresUnsupportedMaterialization =
    archive !== undefined &&
    (document.dependencies.assets ?? []).some(
      (asset) =>
        asset.kind !== "fiche_resource" &&
        asset.kind !== "template_param" &&
        materializedAssetRefs.has(asset.ref) &&
        !(
          asset.kind === "template_package" &&
          structural.plannedTemplates?.some((t) => t.packageAssetRef === asset.ref)
        ),
    );
  if (archiveRequiresUnsupportedMaterialization)
    decisions.push({
      stage: "assets",
      ref: "chatbot",
      action: "blocked",
      code: "archive_materialization_unavailable",
      path: "/dependencies/assets",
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
      ...(archive === undefined ? {} : { archiveDigest: archive.digest }),
      actor: { id: actor.id, org, role: actor.role, isSuperAdmin: actor.isSuperAdmin },
      bundle: original.ok ? original.bundle : resolved.bundle,
      resolvedBundle: resolved.bundle,
      bindingOptions: input.bindingOptions,
      dataOptions: input.dataOptions,
      webhookOptions: input.webhookOptions,
      inspected,
      decisions,
    }),
  );
  return {
    document: resolved.bundle,
    inspected,
    preview: {
      ok: true,
      status,
      readyToImport: status === "ready",
      planHash,
      decisions,
      secretSlots: inspected.secretSlots.map(({ ref, uses }) => ({
        ref,
        uses: uses.map(({ webhookRef, path }) => ({
          webhookRef,
          path: publicDiagnosticPath(path),
        })),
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
    },
  };
}

/** HTTP and preview delivery must only use this public projection. */
export async function previewChatbotImport(
  readers: AutomationInspectionReaders,
  actor: Actor,
  input: PreviewInput,
  now = Date.now(),
  archive?: ArchiveInspectionContext,
): Promise<ImportPreview> {
  return (await composeChatbotImport(readers, actor, input, now, archive)).preview;
}
