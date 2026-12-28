import { ValidationError } from "@/application/errors";
import type { ProjectAccessPreviewReader } from "@/application/ports/project-access-preview-reader";
import { rejectKnownLocalResource } from "@/application/use-cases/chatbot-bundle/export-presentation-assets";
import { canonicalBundleJson } from "@/application/use-cases/chatbot-bundle/inspect-structural-dependencies";
import {
  assertChannelCombination,
  assertChannelPrivacy,
  resolveChannelIdentification,
} from "@/application/use-cases/links/link-channels";
import {
  parseExpiresAt,
  parseLabel,
  parseLinkQuotas,
} from "@/application/use-cases/links/link-fields";
import { parseRegistrationSettings } from "@/domain/entities/app-user-auth";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";
import {
  parseSearchToolConfig,
  searchToolConfigViolation,
} from "@/domain/fiche-search-tool-config";
import type {
  ProjectAccessPreview,
  ProjectModelPreview,
  ProjectResolutionDiagnostic,
  ProjectSpec,
} from "@/domain/project-bundle/contracts";

type AddDiagnostic = (
  code: string,
  path: string,
  kind?: ProjectResolutionDiagnostic["kind"],
) => void;

/** Native field/access invariants. Does not materialize local IDs, normalize the
 * portable contract, allocate permissions, or read any account/record data. */
export async function previewAccess(input: {
  spec: ProjectSpec;
  organizationId: string;
  models: readonly ProjectModelPreview[];
  localTargets: ReadonlyMap<string, FicheCollecte>;
  reader: ProjectAccessPreviewReader;
  diagnostic: AddDiagnostic;
}) {
  const { spec, organizationId, diagnostic } = input;
  const p = spec.project;
  let nativeFields: ProjectAccessPreview["nativeFields"] = "checked";
  let channelPolicy: ProjectAccessPreview["channelPolicy"] = "checked";
  const observations: unknown[] = [];
  function field(code: string, path: string, check: () => boolean) {
    try {
      if (!check()) {
        if (nativeFields !== "blocked") nativeFields = "review";
        diagnostic("project_field_normalization_review_required", path);
      }
    } catch (error) {
      if (!(error instanceof ValidationError)) throw error;
      nativeFields = "blocked";
      diagnostic(code, path, "blocking");
    }
  }
  field("project_label_invalid", "/spec/project/label", () => parseLabel(p.label) === p.label);
  field("project_expiration_invalid", "/spec/project/expiresAt", () => {
    // Native expiration rejects present/past. ISO offset normalization preserves the instant.
    parseExpiresAt(p.expiresAt);
    return true;
  });
  field(
    "project_quotas_invalid",
    "/spec/project/quotas",
    () => canonicalBundleJson(parseLinkQuotas(p.quotas)) === canonicalBundleJson(p.quotas),
  );
  function channelCheck(code: string, path: string, check: () => void) {
    try {
      check();
    } catch (error) {
      if (!(error instanceof ValidationError)) throw error;
      channelPolicy = "blocked";
      diagnostic(code, path, "blocking");
    }
  }
  for (const surface of ["page", "widget"] as const) {
    const c = p.channels[surface];
    const path = `/spec/project/channels/${surface}`;
    channelCheck("channel_identification_incompatible", `${path}/identificationMode`, () => {
      // The manual form may normalize a specific widget; never silently change portable intent.
      if (
        resolveChannelIdentification(p.type, surface, c.identificationMode, true) !==
        c.identificationMode
      )
        throw new ValidationError("Portable identification would be changed");
    });
    channelCheck("channel_privacy_incompatible", `${path}/privacyRef`, () =>
      assertChannelPrivacy(surface, c.privacyRef),
    );
    channelCheck("channel_theme_nonportable", `${path}/theme`, () =>
      rejectKnownLocalResource(c.theme),
    );
    if (surface === "widget" && c.enabled && c.templateRef === null) {
      channelPolicy = "blocked";
      diagnostic("widget_template_required", `${path}/templateRef`, "blocking");
    }
  }
  channelCheck("channel_combination_incompatible", "/spec/project/channels", () => {
    assertChannelCombination(p.type, p.channels.page.identificationMode, p.channels.widget.enabled);
  });
  // Apply the native public/backoffice boundary to the declared historical
  // source policy as well; actual source resolution remains C2-B.
  if (p.legacySources.kind === "explicit") {
    const legacy = p.legacySources.fiches;
    if (legacy.enabled === true) {
      const byRef = new Map(spec.dependencies.models.map((m) => [m.ref, m.definition.key]));
      const parsed = parseSearchToolConfig({
        ...legacy,
        ficheTypes: legacy.modelRefs.map((ref) => byRef.get(ref)),
      });
      if (!parsed.ok || searchToolConfigViolation(p.channels, parsed.value) !== null) {
        channelPolicy = "blocked";
        diagnostic(
          "channel_search_policy_incompatible",
          "/spec/project/legacySources/fiches",
          "blocking",
        );
      }
    }
  }
  if (p.activationRequested) {
    diagnostic("activation_confirmation_required", "/spec/project/activationRequested");
    if (!p.channels.page.enabled && !p.channels.widget.enabled)
      diagnostic("activation_channel_required", "/spec/project/channels");
  }

  const registration = p.registration;
  let profile: ProjectAccessPreview["profile"] = { ref: null, state: "none" };
  const profilePath = "/spec/project/registration/profileModelRef";
  if (registration.kind === "legacy_unknown") {
    // Preserve B1's blocking unknown, never default approval or 2FA to false.
    profile = { ref: null, state: "blocked" };
  } else {
    // Use the native parser on the explicit translated booleans. No default
    // resolution in case of an unknown legacy policy.
    const native = parseRegistrationSettings({
      registrationRequiresApproval: registration.approvalRequired,
      registrationTwoFactorRequired: registration.twoFactorRequired,
    });
    if (
      native.registrationRequiresApproval !== registration.approvalRequired ||
      native.registrationTwoFactorRequired !== registration.twoFactorRequired
    ) {
      diagnostic("registration_policy_invalid", "/spec/project/registration", "blocking");
    }
    const ref = registration.profileModelRef;
    if (ref !== null) {
      const declared = spec.dependencies.models.find((m) => m.ref === ref);
      const model = input.models.find((m) => m.ref === ref);
      const local = input.localTargets.get(ref);
      if (declared?.ownershipPolicy !== "shared" || !model || model.decision === "blocked") {
        profile = { ref, state: "blocked" };
        diagnostic("profile_model_invalid", profilePath, "blocking");
      } else if (model.decision === "create_candidate") {
        profile = { ref, state: "create_candidate" };
        diagnostic("profile_model_creation_required", profilePath);
      } else if (
        !local ||
        local.organizationId !== organizationId ||
        local.key !== declared.definition.key
      ) {
        profile = { ref, state: "blocked" };
        diagnostic("profile_model_unresolved", profilePath, "blocking");
      } else if (local.ownershipPolicy === "owner") {
        // A collision is not an implicit conversion to shared. A new model
        // with a different key may be proposed in a later explicit choice.
        profile = { ref, state: "collision" };
        diagnostic("profile_model_ownership_conflict", profilePath);
      } else {
        const occupied = await input.reader.isProfileModelAssigned(organizationId, local.id);
        observations.push({ profileRef: ref, modelId: local.id, occupied });
        if (occupied) {
          profile = { ref, state: "occupied" };
          diagnostic("profile_model_already_assigned", profilePath);
        } else if (model.decision === "collision") {
          profile = { ref, state: "collision" };
          diagnostic("profile_model_collision", profilePath);
        } else {
          profile = { ref, state: "reuse_review" };
          diagnostic("profile_model_reuse_confirmation_required", profilePath);
        }
      }
    } else if (p.channels.page.identificationMode === "registered") {
      // Defense in depth: B1 already rejects this case, even if page disabled.
      profile = { ref: null, state: "blocked" };
      diagnostic("registered_profile_required", profilePath, "blocking");
    }
    if (
      ref !== null ||
      p.channels.page.identificationMode === "registered" ||
      registration.approvalRequired ||
      registration.twoFactorRequired
    )
      diagnostic("registration_native_persistence_required", "/spec/project/registration");
  }
  return { access: { nativeFields, channelPolicy, registration, profile }, observations };
}
