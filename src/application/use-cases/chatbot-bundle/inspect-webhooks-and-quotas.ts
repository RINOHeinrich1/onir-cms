import { type Actor, actorCan, organizationOf } from "@/application/actor";
import { StorageQuotaExceededError, ValidationError } from "@/application/errors";
import type { StorageQuotaRepository } from "@/application/ports/storage-quota-repository";
import { parseLinkQuotas } from "@/application/use-cases/links/link-fields";
import { assertMappingsForDefinition } from "@/application/use-cases/webhooks/parse-webhook-config";
import type { TemplateDefinition } from "@/domain/entities/chat-template";
import { missingRequiredMappings } from "@/domain/webhook-trigger-contract";
import {
  type AssetInputMode,
  type AssetInspection,
  type AssetInspectionReaders,
  inspectAssets,
} from "./inspect-assets";
import { inspectPortableWebhookShape, type PortableWebhook } from "./portable-webhook-shape";
import type { BundleIssue } from "./validate-bundle";

type Obj = Record<string, unknown>;
type Bundle = {
  chatbot: { quotas: Obj; config: { fiches: Omit<TemplateDefinition, "systemPrompt">[] } };
  dependencies: { secrets: { ref: string }[]; assets: { ref: string; sizeBytes: number }[] };
  webhooks?: PortableWebhook[];
};
export type AutomationInspectionReaders = AssetInspectionReaders & {
  // A read-only tenant-scoped count. Do not use getLimits/readState: they may reset usage.
  chatbotCapacity: {
    read(
      organizationId: string,
    ): Promise<{ maxChatbots: number | null; chatbotsCount: number } | null>;
  };
  storageQuota: StorageQuotaRepository;
};
type Decision = {
  ref: string;
  action: "validated" | "omit" | "blocked" | "choice_required";
  code: string;
  path: string;
};
export type AutomationInspection =
  | { ok: false; issues: BundleIssue[] }
  | {
      ok: true;
      stage: "webhooks_quotas";
      readyToImport: false;
      assets: Extract<AssetInspection, { ok: true }>;
      decisions: Decision[];
      secretSlots: { ref: string; uses: { webhookRef: string; path: string }[] }[];
      // Logical bytes once per declared, required ref, not a reservation or exact physical usage.
      plannedAssetBytes: number;
    };
const REF = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/;
function options(value: unknown) {
  const invalid = () => {
    throw new ValidationError("Options d'inspection webhook invalides");
  };
  if (value === null || typeof value !== "object" || Array.isArray(value)) return invalid();
  const raw = value as Obj;
  if (Object.keys(raw).some((key) => !["omitWebhookRefs", "reviewWebhookRefs"].includes(key)))
    return invalid();
  function refs(key: string): string[] {
    const items = Object.hasOwn(raw, key) ? raw[key] : [];
    if (
      !Array.isArray(items) ||
      items.length > 20 ||
      items.some((item) => typeof item !== "string" || !REF.test(item)) ||
      new Set(items).size !== items.length
    )
      return invalid();
    return items;
  }
  const omit = refs("omitWebhookRefs");
  const review = refs("reviewWebhookRefs");
  if (omit.some((ref) => review.includes(ref))) return invalid();
  return { omit, review };
}

// No detection can prove that arbitrary text contains no secret. Review all
// nonempty literal HTTP values; clearly credential-like values require slots.
const sensitiveName =
  /authorization|cookie|token|secret|password|passwd|api[-_]?key|credential|signature/i;
function sensitiveLiteral(h: PortableWebhook): boolean {
  const obviousCredential =
    /(?:\bBearer\s+[A-Za-z0-9._~+/-]{8,}|["'](?:password|client[_-]?secret|api[_-]?key|access[_-]?token)["']\s*:\s*["'][^"']+["'])/i;
  const values = [
    h.bodyTemplate,
    ...h.headers.map((entry) => entry.value),
    ...h.queryParams.map((entry) => entry.value),
  ];
  if (values.some((value) => typeof value === "string" && obviousCredential.test(value)))
    return true;
  return (
    [...h.headers, ...h.queryParams].some(
      (entry) =>
        entry.secret !== true &&
        typeof entry.name === "string" &&
        sensitiveName.test(entry.name) &&
        typeof entry.value === "string" &&
        entry.value !== "",
    ) ||
    [h.url, h.auth.tokenUrl].some((value) => {
      if (typeof value !== "string") return false;
      const url = new URL(value); // Native shape parser has already validated it.
      return [...url.searchParams.keys()].some((key) => sensitiveName.test(key));
    })
  );
}
function hasLiteralHttpValues(h: PortableWebhook): boolean {
  return [
    h.url,
    h.bodyTemplate,
    h.auth.tokenUrl,
    h.auth.username,
    h.auth.clientId,
    h.auth.scope,
    ...h.headers.map((entry) => entry.value),
    ...h.queryParams.map((entry) => entry.value),
  ].some((value) => typeof value === "string" && value !== "");
}

/** B03.C3: internal dry-run only. No values for secrets are accepted here.
 * B03.D must sanitize the composed preview; B04 must resolve real values,
 * recheck permissions, security and physical storage, and create disabled endpoints. */
export async function inspectWebhooksAndQuotas(
  readers: AutomationInspectionReaders,
  actor: Actor,
  text: string,
  bindingOptions: unknown = {},
  dataOptions: unknown = {},
  supplied: ReadonlyMap<string, Uint8Array> = new Map(),
  webhookOptions: unknown = {},
  inputMode: AssetInputMode = "explicit",
): Promise<AutomationInspection> {
  const choices = options(webhookOptions);
  const assets = await inspectAssets(
    readers,
    actor,
    text,
    bindingOptions,
    dataOptions,
    supplied,
    inputMode,
  );
  if (!assets.ok) return assets;
  const parsed = readers.parse(text);
  if (!parsed.ok) return parsed;
  const bundle = parsed.bundle as Bundle;
  const hooks = bundle.webhooks ?? [];
  const known = new Set(hooks.map((hook) => hook.ref));
  if ([...choices.omit, ...choices.review].some((ref) => !known.has(ref)))
    throw new ValidationError("Choix webhook hors du bundle");
  const result: Extract<AutomationInspection, { ok: true }> = {
    ok: true,
    stage: "webhooks_quotas",
    readyToImport: false,
    assets,
    decisions: [],
    secretSlots: [],
    plannedAssetBytes: 0,
  };
  const slots = new Map<string, { webhookRef: string; path: string }[]>();
  const declared = new Set(bundle.dependencies.secrets.map((slot) => slot.ref));
  for (const [index, h] of hooks.entries()) {
    const path = `/webhooks/${index}`;
    const decide = (action: Decision["action"], code: string, at = path) =>
      result.decisions.push({ ref: h.ref, action, code, path: at });
    if (choices.omit.includes(h.ref)) {
      decide("omit", "webhook_explicitly_omitted");
      continue;
    }
    if (!actorCan(actor, "webhooks:create")) {
      decide("blocked", "webhook_permission_denied");
      continue;
    }
    const needs: { ref: string; path: string }[] = [];
    try {
      const native = inspectPortableWebhookShape(h, path, (ref, at) =>
        needs.push({ ref, path: at }),
      );
      if (needs.some((need) => !declared.has(need.ref))) {
        decide("blocked", "webhook_secret_reference_missing");
        continue;
      }
      // The primary fiche is already checked by B01. Global endpoints can
      // receive events for other top-level collection definitions as well.
      const definitions =
        h.ficheKey === null
          ? bundle.chatbot.config.fiches
          : bundle.chatbot.config.fiches.filter((definition) => definition.key === h.ficheKey);
      if (definitions.length === 0) {
        decide("blocked", "webhook_fiche_missing");
        continue;
      }
      for (const snapshot of definitions) {
        const definition = { ...snapshot, systemPrompt: "" };
        assertMappingsForDefinition(native.fieldMappings, definition);
        for (const trigger of native.triggers) {
          const fields = [
            ...(trigger.fieldKey === null ? [] : [trigger.fieldKey]),
            ...(trigger.fieldKeys ?? []),
          ];
          if (fields.some((name) => !definition.fields.some((field) => field.name === name)))
            throw new ValidationError("Champ de déclencheur absent");
        }
        if (missingRequiredMappings(native.triggers, native.fieldMappings, definition).length > 0)
          throw new ValidationError("Mapping requis non garanti");
      }
      if (sensitiveLiteral(h)) {
        decide("blocked", "webhook_sensitive_literal_requires_slot");
        continue;
      }
      // V1 import does not grant network exceptions. Explicitly correct or omit
      // these endpoints; native activation/send must still recheck SSRF/TLS.
      if (
        native.allowPrivateNetwork ||
        native.allowInsecureHttp ||
        !native.tlsVerify ||
        native.followRedirects ||
        new URL(native.url).protocol !== "https:" ||
        (native.auth.type === "oauth2_client_credentials" &&
          new URL(native.auth.tokenUrl).protocol !== "https:")
      ) {
        decide("blocked", "webhook_network_policy_requires_resolution");
        continue;
      }
      if (
        (hasLiteralHttpValues(h) || (h.ficheKey === null && definitions.length > 1)) &&
        !choices.review.includes(h.ref)
      )
        decide("choice_required", "webhook_review_required");
      for (const need of needs) {
        const uses = slots.get(need.ref) ?? [];
        uses.push({ webhookRef: h.ref, path: need.path });
        slots.set(need.ref, uses);
      }
      if (needs.length > 0) decide("choice_required", "webhook_secret_values_required");
      else if (!result.decisions.some((d) => d.ref === h.ref))
        decide("validated", "webhook_shape_validated_disabled_only");
    } catch (error) {
      if (!(error instanceof ValidationError || error instanceof TypeError)) throw error;
      decide("blocked", "webhook_mapping_or_config_invalid");
    }
  }
  result.secretSlots = [...slots].map(([ref, uses]) => ({ ref, uses }));
  const quotaDecision = (action: Decision["action"], code: string, path: string) =>
    result.decisions.push({ ref: "chatbot", action, code, path });
  try {
    const quota = parseLinkQuotas(bundle.chatbot.quotas);
    if (quota.tokenResetDays !== bundle.chatbot.quotas.tokenResetDays)
      throw new ValidationError("Quota non canonique");
    quotaDecision("validated", "link_quota_validated", "/chatbot/quotas");
  } catch (error) {
    if (!(error instanceof ValidationError)) throw error;
    quotaDecision("blocked", "link_quota_invalid", "/chatbot/quotas");
  }
  const org = organizationOf(actor);
  const capacity = await readers.chatbotCapacity.read(org);
  if (capacity === null) quotaDecision("blocked", "organization_capacity_unavailable", "/chatbot");
  else if (capacity.maxChatbots !== null && capacity.chatbotsCount >= capacity.maxChatbots)
    quotaDecision("blocked", "organization_chatbot_limit_reached", "/chatbot");
  else quotaDecision("validated", "organization_chatbot_capacity_checked", "/chatbot");
  // Include declared required bytes even if they have not been supplied yet.
  const required = new Set(
    assets.decisions.filter((d) => d.action !== "omit" && d.paths.length > 0).map((d) => d.ref),
  );
  result.plannedAssetBytes =
    bundle.dependencies.assets
      .filter(
        (asset) =>
          required.has(asset.ref) &&
          !(assets.records.bindings.functional.structural.plannedTemplates ?? []).some(
            (t) => t.packageAssetRef === asset.ref,
          ),
      )
      .reduce((sum, asset) => sum + asset.sizeBytes, 0) +
    (assets.records.bindings.functional.structural.plannedTemplates ?? [])
      .flatMap((t) => t.files)
      .reduce((sum, file) => sum + file.sizeBytes, 0);
  if (result.plannedAssetBytes > 0) {
    try {
      await readers.storageQuota.assertCanStore(org, result.plannedAssetBytes);
      quotaDecision("validated", "storage_quota_minimum_checked", "/dependencies/assets");
    } catch (error) {
      if (!(error instanceof StorageQuotaExceededError)) throw error;
      quotaDecision("blocked", "organization_storage_quota_exceeded", "/dependencies/assets");
    }
  }
  return result;
}
