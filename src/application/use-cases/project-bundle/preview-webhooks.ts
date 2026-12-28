import { isIP } from "node:net";
import { type Actor, actorCan } from "@/application/actor";
import { rejectKnownLocalResource } from "@/application/use-cases/chatbot-bundle/export-presentation-assets";
import {
  assertPortableWebhookMappings,
  hasLiteralHttpValues,
  portableWebhookNetworkAllowed,
  sensitiveLiteral,
} from "@/application/use-cases/chatbot-bundle/portable-webhook-policy";
import { inspectPortableWebhookShape } from "@/application/use-cases/chatbot-bundle/portable-webhook-shape";
import type { TemplateDefinition } from "@/domain/entities/chat-template";
import type {
  ProjectModelPreview,
  ProjectSecretPreview,
  ProjectSpec,
  ProjectWebhookPreview,
} from "@/domain/project-bundle/contracts";
import { hostnameBlocked, isPrivateWebhookAddress } from "@/lib/webhook-ssrf";
import { type AddDiagnostic, scopeVisible } from "./preview-model-policy";

/** Static literal checks only. The actual native sender must recheck DNS,
 * resolved addresses/TLS and slot values. Never call resolveWebhookTarget. */
function staticAddressAllowed(raw: string): boolean {
  const url = new URL(raw);
  const host = url.hostname.replace(/^\[|\]$/g, "");
  return !hostnameBlocked(host) && (isIP(host) === 0 || !isPrivateWebhookAddress(host));
}

export function previewWebhooks(input: {
  spec: ProjectSpec;
  actor: Actor;
  models: readonly ProjectModelPreview[];
  diagnostic: AddDiagnostic;
}) {
  const { spec, actor, models, diagnostic } = input;
  const webhooks: ProjectWebhookPreview[] = [];
  const slotUses = new Map<string, { webhookRef: string; path: string; blocked: boolean }[]>();
  for (const [i, h] of spec.webhooks.entries()) {
    const path = `/spec/webhooks/${i}`;
    let state: Exclude<ProjectWebhookPreview["state"], "blocked"> = "review";
    const blocked = { value: false };
    const needs: { ref: string; path: string }[] = [];
    function block(code: string) {
      blocked.value = true;
      diagnostic(code, path, "blocking");
    }
    try {
      // Parser has already validated the structural graph. Never build actual
      // endpoint input: placeholders and native parser are shape checks only.
      const native = inspectPortableWebhookShape(h, path, (ref, at) =>
        needs.push({ ref, path: at }),
      );
      if (!actorCan(actor, "webhooks:create")) block("webhook_permission_denied");
      if (needs.some((n) => !spec.dependencies.secrets.some((slot) => slot.ref === n.ref)))
        block("webhook_secret_reference_missing");
      const snapshots = spec.project.config.fiches.filter(
        (f) => h.ficheKey === null || f.key === h.ficheKey,
      );
      if (!snapshots.length) block("webhook_fiche_missing");
      // Same all-target native validation as V1 (B1 structurally checks the first).
      assertPortableWebhookMappings(
        native,
        snapshots as unknown as Omit<TemplateDefinition, "systemPrompt">[],
      );
      if (sensitiveLiteral(h)) block("webhook_sensitive_literal_requires_slot");
      // Local/presigned resource URLs must never be embedded as portable values.
      rejectKnownLocalResource([h.url, h.bodyTemplate, h.auth, h.headers, h.queryParams]);
      if (
        !portableWebhookNetworkAllowed(native) ||
        !staticAddressAllowed(native.url) ||
        (native.auth.type === "oauth2_client_credentials" &&
          !staticAddressAllowed(native.auth.tokenUrl))
      )
        block("webhook_network_policy_requires_resolution");
      let mapping = false;
      for (const snapshot of snapshots) {
        const model = spec.dependencies.models.find((m) =>
          snapshot.sourceModelRef !== undefined
            ? m.ref === snapshot.sourceModelRef
            : m.definition.key === snapshot.key,
        );
        if (!model) {
          mapping = true;
          continue;
        }
        const target = models.find((m) => m.ref === model.ref);
        if (!scopeVisible(model.scope) || target?.decision === "blocked")
          block("webhook_model_scope_forbidden");
        if (!target || target.decision === "collision") mapping = true;
        if (model.ownershipPolicy === "owner")
          diagnostic("webhook_owner_data_exposure_review_required", path);
      }
      if (!blocked.value) {
        if (mapping) {
          state = "mapping_required";
          diagnostic("webhook_model_mapping_required", path);
        } else if (needs.length) {
          state = "secrets_required";
          diagnostic("webhook_secret_values_required", path);
        }
        if (hasLiteralHttpValues(h) || h.ficheKey === null)
          diagnostic("webhook_literal_and_scope_review_required", path);
        diagnostic("webhook_native_disabled_creation_review_required", path);
        diagnostic("webhook_network_runtime_validation_required", path);
      }
    } catch {
      block("webhook_mapping_or_config_invalid");
    }
    for (const need of needs) {
      const uses = slotUses.get(need.ref) ?? [];
      uses.push({ webhookRef: h.ref, path: need.path, blocked: blocked.value });
      slotUses.set(need.ref, uses);
    }
    if (h.enabledRequested) diagnostic("webhook_activation_separate_confirmation_required", path);
    webhooks.push({
      ref: h.ref,
      enabledRequested: h.enabledRequested,
      activation: "disabled_only",
      state: blocked.value ? "blocked" : state,
    });
  }
  // Slots are portable placeholders, never local secret identifiers. Do not
  // enumerate or fetch existing secrets. Labels and values not echoed.
  const secrets: ProjectSecretPreview[] = spec.dependencies.secrets.map((slot, i) => {
    const uses = slotUses.get(slot.ref) ?? [];
    const state =
      uses.length === 0
        ? "unused_review"
        : uses.some((u) => u.blocked)
          ? "blocked"
          : "value_required";
    diagnostic(
      state === "unused_review"
        ? "secret_unused_removal_review_required"
        : state === "blocked"
          ? "secret_use_blocked"
          : "secret_value_required",
      `/spec/dependencies/secrets/${i}`,
      state === "blocked" ? "blocking" : "resolution_required",
    );
    return {
      ref: slot.ref,
      state,
      uses: uses.map(({ webhookRef, path }) => ({ webhookRef, path })),
    };
  });
  return { webhooks, secrets };
}
