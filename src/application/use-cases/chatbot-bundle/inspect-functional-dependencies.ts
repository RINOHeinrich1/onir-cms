import { type Actor, actorCan, assertCan, organizationOf } from "@/application/actor";
import { ValidationError } from "@/application/errors";
import type { AiProviderModelRepository } from "@/application/ports/ai-model-repository";
import type { AiProviderRepository } from "@/application/ports/ai-provider-repository";
import type { PlannedTemplate } from "@/application/ports/chatbot-bundle-template-plan";
import type { ConfidentialiteRepository } from "@/application/ports/confidentialite-repository";
import type { VisualTemplateVersion } from "@/application/ports/visual-template-repository";
import { parseAiAssignmentInput } from "@/application/use-cases/links/link-ai-assignment";
import { resolveLinkChannels } from "@/application/use-cases/links/link-channels";
import type { AiProviderPreset } from "@/domain/entities/ai-provider";
import type { ChatLinkType } from "@/domain/entities/chat";
import {
  type ConfidentialiteInput,
  validateConfidentialite,
} from "@/domain/entities/confidentialite";
import type { TemplateIdentificationMode } from "@/domain/entities/visual-template";
import type { TemplateParamNode } from "@/domain/template-params";
import { rejectKnownLocalResource } from "./export-presentation-assets";
import {
  canonicalBundleJson,
  inspectStructuralDependencies,
  type StructuralInspection,
  type StructuralInspectionReaders,
} from "./inspect-structural-dependencies";
import type { BundleIssue } from "./validate-bundle";

// B03.B1: server-side inspection only. Same trusted tenant snapshot as B03.A.
// No writes, storage reads, network calls, credentials or client-facing plan.
export type FunctionalInspectionReaders = StructuralInspectionReaders & {
  privacy: Pick<ConfidentialiteRepository, "findByTitre">;
  aiProviders: Pick<AiProviderRepository, "list" | "findById">;
  aiModels: Pick<AiProviderModelRepository, "findByModelId">;
};
type Obj = Record<string, unknown>;
type Privacy = ConfidentialiteInput & { ref: string };
type Preference =
  | { mode: "inherit" }
  | {
      mode: "preferred";
      preset: AiProviderPreset;
      providerLabel?: string;
      model: string;
      required: boolean;
    };
type Channel = {
  enabled: boolean;
  identificationMode: TemplateIdentificationMode;
  templateRef: string | null;
  privacyRef: string | null;
  theme: Record<string, string>;
  params: Obj;
  widgetConfig: Obj;
};
type FunctionalBundle = {
  dependencies: { privacyPolicies: Privacy[] };
  chatbot: { type: ChatLinkType; ai?: Preference; channels: Record<"page" | "widget", Channel> };
};
type Choice = { mode: "inherit" } | { mode: "assign"; providerId: string; model: string };
type Decision = {
  kind: "privacy" | "ai" | "channel";
  ref: string;
  action: "create" | "reuse" | "validated" | "choice_required" | "blocked";
  code: string;
};
export type FunctionalInspection =
  | { ok: false; issues: BundleIssue[] }
  | {
      ok: true;
      stage: "functional_dependencies";
      readyToImport: false;
      structural: Extract<StructuralInspection, { ok: true }>;
      decisions: Decision[];
      privacyTargets: {
        ref: string;
        input: ConfidentialiteInput;
        id: string | null;
        updatedAt?: string;
      }[];
      aiTarget: { aiProviderId: string | null; aiModel: string | null } | null;
      aiCandidates: { providerId: string; label: string; model: string }[];
    };
function object(value: unknown): value is Obj {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function invalidOptions(): never {
  throw new ValidationError("Options d'inspection fonctionnelle invalides");
}
const REF = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function refs(value: unknown): string[] {
  if (
    !Array.isArray(value) ||
    value.length > 20 ||
    value.some((v) => typeof v !== "string" || !REF.test(v)) ||
    new Set(value).size !== value.length
  )
    return invalidOptions();
  return value;
}
function options(value: unknown) {
  if (
    !object(value) ||
    Object.keys(value).some(
      (key) =>
        ![
          "reuseModelRefs",
          "replaceModelRefs",
          "reusePrivacyRefs",
          "privacyLinks",
          "aiChoice",
        ].includes(key),
    )
  )
    return invalidOptions();
  const reuseModelRefs = refs(Object.hasOwn(value, "reuseModelRefs") ? value.reuseModelRefs : []);
  const replaceModelRefs = refs(
    Object.hasOwn(value, "replaceModelRefs") ? value.replaceModelRefs : [],
  );
  const reusePrivacyRefs = refs(
    Object.hasOwn(value, "reusePrivacyRefs") ? value.reusePrivacyRefs : [],
  );
  const links = Object.hasOwn(value, "privacyLinks") ? value.privacyLinks : {};
  if (
    !object(links) ||
    Object.keys(links).length > 20 ||
    Object.entries(links).some(
      ([key, v]) => !REF.test(key) || typeof v !== "string" || v.length > 2000,
    )
  )
    return invalidOptions();
  const privacyLinks = links as Record<string, string>;
  let aiChoice: Choice | undefined;
  if (Object.hasOwn(value, "aiChoice")) {
    const raw = value.aiChoice;
    if (!object(raw)) return invalidOptions();
    if (raw.mode === "inherit" && Object.keys(raw).length === 1) aiChoice = { mode: "inherit" };
    else if (
      raw.mode === "assign" &&
      Object.keys(raw).length === 3 &&
      typeof raw.providerId === "string" &&
      UUID.test(raw.providerId) &&
      typeof raw.model === "string" &&
      raw.model.trim() === raw.model &&
      raw.model.length > 0 &&
      raw.model.length <= 200
    ) {
      aiChoice = { mode: "assign", providerId: raw.providerId, model: raw.model };
    } else return invalidOptions();
  }
  return { reuseModelRefs, replaceModelRefs, reusePrivacyRefs, privacyLinks, aiChoice };
}
function same(a: unknown, b: unknown) {
  return canonicalBundleJson(a) === canonicalBundleJson(b);
}
function privacyValue(value: ConfidentialiteInput): ConfidentialiteInput {
  return { titre: value.titre, texte: value.texte, lien: value.lien, actif: value.actif };
}
function validPrivacyLink(value: string): boolean {
  if (value === "") return true;
  if (
    [...value].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127) ||
    value.includes("\\")
  )
    return false;
  try {
    rejectKnownLocalResource(value);
    if (value.startsWith("/") && !value.startsWith("//")) return true;
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password;
  } catch (error) {
    if (error instanceof ValidationError || error instanceof TypeError) return false;
    throw error;
  }
}

/** Replace markers ONLY for a throwaway native shape validation. Never return
 * the synthetic URLs or treat them as resolved assets. B03.C must supply bytes
 * and B04 must validate the real local values again before persistence. */
function validationParams(channel: Channel, version: VisualTemplateVersion) {
  let pending = false;
  function visit(value: unknown, schema: TemplateParamNode | undefined): unknown {
    if (object(value) && Object.hasOwn(value, "$asset")) {
      if (schema?.type !== "image" && schema?.type !== "url")
        throw new ValidationError("Position d'asset invalide");
      pending = true;
      return "https://example.invalid/pending-asset";
    }
    if (Array.isArray(value))
      return value.map((item) => visit(item, schema?.type === "array" ? schema.items : undefined));
    if (object(value))
      return Object.fromEntries(
        Object.entries(value).map(([key, child]) => [
          key,
          visit(
            child,
            schema?.type === "object" ? schema.properties?.find((p) => p.key === key) : undefined,
          ),
        ]),
      );
    rejectKnownLocalResource(value);
    return value;
  }
  const params = Object.fromEntries(
    Object.entries(channel.params).map(([key, value]) => [
      key,
      visit(
        value,
        version.manifest.params.find((p) => p.key === key),
      ),
    ]),
  );
  return { params, pending };
}

/** Adapter solely for native channel validation. No repository may receive these IDs. */
function plannedChannelTemplate(planned: PlannedTemplate, organizationId: string) {
  const manifest = planned.manifest;
  const id = `bundle-preview:${planned.ref}`;
  const template: NonNullable<
    Awaited<ReturnType<StructuralInspectionReaders["templates"]["findAssignedById"]>>
  > = {
    id,
    key: manifest.id,
    name: manifest.name,
    description: manifest.description,
    author: manifest.publisher.id,
    ownerOrganizationId: organizationId,
    uploadedBy: null,
    disabledAt: null,
    disabledBy: null,
    disabledReason: null,
    createdBy: null,
    createdAt: "",
    updatedAt: "",
  };
  const version: VisualTemplateVersion = {
    id: `${id}:version`,
    templateId: id,
    version: manifest.version,
    hostProtocol: manifest.compatibility.hostProtocol,
    trustLevel: manifest.publisher.trustLevel,
    mode: manifest.ui.mode,
    manifest,
    entry: manifest.ui.entry,
    integrity: manifest.ui.integrity,
    healthStatus: "ok",
    lastCheckedAt: null,
    lastErrorCode: null,
    lastErrorMessage: null,
    lastErrorDetail: null,
    disabledAt: null,
    disabledBy: null,
    disabledReason: null,
    createdAt: "",
  };
  return { template, version };
}

export async function inspectFunctionalDependencies(
  readers: FunctionalInspectionReaders,
  actor: Actor,
  text: string,
  input: unknown = {},
): Promise<FunctionalInspection> {
  const organizationId = organizationOf(actor);
  for (const permission of [
    "links:import",
    "links:create",
    "project:read",
    "project:write",
  ] as const)
    assertCan(actor, permission);
  const opts = options(input);
  const parsed = readers.parse(text);
  if (!parsed.ok) return parsed;
  const bundle = parsed.bundle as FunctionalBundle;
  const { privacyPolicies } = bundle.dependencies;
  if (privacyPolicies.length > 20)
    throw new ValidationError("Trop de politiques de confidentialité");
  const privacyRefs = new Set(privacyPolicies.map((p) => p.ref));
  if (
    [...opts.reusePrivacyRefs, ...Object.keys(opts.privacyLinks)].some(
      (ref) => !privacyRefs.has(ref),
    )
  )
    return invalidOptions();
  const preference = bundle.chatbot.ai ?? { mode: "inherit" };
  if (preference.mode === "inherit" && opts.aiChoice !== undefined) return invalidOptions();
  if (privacyPolicies.length > 0) assertCan(actor, "confidentialites:read");
  if (preference.mode === "preferred") {
    if (
      preference.model.trim() !== preference.model ||
      preference.model.length > 200 ||
      (preference.providerLabel?.length ?? 0) > 200
    )
      throw new ValidationError("Préférence IA invalide");
    assertCan(actor, "ai:read");
    assertCan(actor, "ai:assign");
    if (opts.aiChoice === undefined) assertCan(actor, "ai:list");
  }
  // Reuse the already validated document, only for this exact immutable text.
  const structural = await inspectStructuralDependencies(
    {
      ...readers,
      parse: (source) => {
        if (source !== text) throw new ValidationError("Document d'inspection incohérent");
        return parsed;
      },
    },
    actor,
    text,
    { reuseModelRefs: opts.reuseModelRefs, replaceModelRefs: opts.replaceModelRefs },
  );
  if (!structural.ok) return structural;
  const result: Extract<FunctionalInspection, { ok: true }> = {
    ok: true,
    stage: "functional_dependencies",
    readyToImport: false,
    structural,
    decisions: [],
    privacyTargets: [],
    aiTarget: null,
    aiCandidates: [],
  };
  const decide = (
    kind: Decision["kind"],
    ref: string,
    action: Decision["action"],
    code: string,
  ) => {
    result.decisions.push({ kind, ref, action, code });
  };
  const titles = new Set<string>();
  for (const p of privacyPolicies) {
    const override = Object.hasOwn(opts.privacyLinks, p.ref);
    const validated = validateConfidentialite({
      ...privacyValue(p),
      lien: override ? opts.privacyLinks[p.ref] : p.lien,
    });
    if (!validated.ok || !validPrivacyLink(validated.value.lien)) {
      decide("privacy", p.ref, "blocked", "privacy_invalid");
      continue;
    }
    const v = validated.value;
    const key = v.titre.toLowerCase();
    if (titles.has(key)) {
      decide("privacy", p.ref, "blocked", "privacy_duplicate_title");
      continue;
    }
    titles.add(key);
    if (!v.actif && Object.values(bundle.chatbot.channels).some((c) => c.privacyRef === p.ref)) {
      decide("privacy", p.ref, "blocked", "privacy_inactive");
      continue;
    }
    if (v.lien.startsWith("/") && !override) {
      decide("privacy", p.ref, "choice_required", "privacy_local_link_confirmation_required");
      continue;
    }
    const current = await readers.privacy.findByTitre(organizationId, v.titre);
    if (current === null) {
      if (opts.reusePrivacyRefs.includes(p.ref))
        decide("privacy", p.ref, "blocked", "privacy_reuse_target_missing");
      else if (!actorCan(actor, "confidentialites:create"))
        decide("privacy", p.ref, "blocked", "privacy_create_forbidden");
      else {
        decide("privacy", p.ref, "create", "privacy_create");
        result.privacyTargets.push({ ref: p.ref, input: v, id: null });
      }
    } else if (current.organizationId !== organizationId)
      decide("privacy", p.ref, "blocked", "privacy_unavailable");
    else if (!same(privacyValue(current), v))
      decide("privacy", p.ref, "blocked", "privacy_conflict");
    else if (!opts.reusePrivacyRefs.includes(p.ref))
      decide("privacy", p.ref, "choice_required", "privacy_reuse_confirmation_required");
    else {
      decide("privacy", p.ref, "reuse", "privacy_compatible");
      result.privacyTargets.push({
        ref: p.ref,
        input: v,
        id: current.id,
        updatedAt: current.updatedAt,
      });
    }
  }
  if (preference.mode === "inherit") {
    result.aiTarget = { aiProviderId: null, aiModel: null };
    decide("ai", "ai", "validated", "ai_inherit");
  } else {
    const choice = opts.aiChoice;
    if (choice?.mode === "inherit") {
      if (preference.required) decide("ai", "ai", "blocked", "ai_required_no_substitution");
      else {
        result.aiTarget = { aiProviderId: null, aiModel: null };
        decide("ai", "ai", "validated", "ai_inherit_confirmed");
      }
    } else if (choice?.mode === "assign") {
      const assignment = parseAiAssignmentInput({
        aiProviderId: choice.providerId,
        aiModel: choice.model,
      });
      const provider = await readers.aiProviders.findById(organizationId, choice.providerId);
      if (
        provider === null ||
        provider.organizationId !== organizationId ||
        provider.id !== choice.providerId ||
        provider.archivedAt !== null
      )
        decide("ai", "ai", "blocked", "ai_provider_unavailable");
      else {
        const exact =
          provider.preset === preference.preset &&
          choice.model === preference.model &&
          (preference.providerLabel === undefined || provider.label === preference.providerLabel);
        if (preference.required && !exact)
          decide("ai", "ai", "blocked", "ai_required_no_substitution");
        else {
          const model = await readers.aiModels.findByModelId(
            organizationId,
            provider.id,
            choice.model,
          );
          if (
            model === null ||
            model.organizationId !== organizationId ||
            model.providerId !== provider.id ||
            model.modelId !== choice.model ||
            !model.enabled
          )
            decide("ai", "ai", "blocked", "ai_model_unavailable");
          else {
            result.aiTarget = assignment;
            decide(
              "ai",
              "ai",
              "reuse",
              exact ? "ai_preference_confirmed" : "ai_alternative_confirmed",
            );
          }
        }
      }
    } else {
      const providers = await readers.aiProviders.list(organizationId);
      if (providers.length > 100)
        throw new ValidationError("Catalogue IA trop volumineux pour cette inspection");
      for (const provider of providers) {
        if (
          provider.organizationId !== organizationId ||
          provider.archivedAt !== null ||
          provider.preset !== preference.preset ||
          (preference.providerLabel !== undefined && provider.label !== preference.providerLabel)
        )
          continue;
        const model = await readers.aiModels.findByModelId(
          organizationId,
          provider.id,
          preference.model,
        );
        if (
          model !== null &&
          model.organizationId === organizationId &&
          model.providerId === provider.id &&
          model.modelId === preference.model &&
          model.enabled
        )
          result.aiCandidates.push({
            providerId: provider.id,
            label: provider.label,
            model: model.modelId,
          });
      }
      decide(
        "ai",
        "ai",
        result.aiCandidates.length === 0 && preference.required ? "blocked" : "choice_required",
        result.aiCandidates.length === 0 ? "ai_preference_unavailable" : "ai_confirmation_required",
      );
    }
  }
  // Specific links still need explicit prospect binding in B03.C; never consider
  // this partial result sufficient for creating such a link.
  const channels = bundle.chatbot.channels;
  const pinned = new Map<
    string,
    {
      version: VisualTemplateVersion;
      template: NonNullable<
        Awaited<ReturnType<StructuralInspectionReaders["templates"]["findAssignedById"]>>
      >;
    }
  >();
  const source: Record<string, Obj> = {};
  const pending = new Set<string>();
  for (const surface of ["page", "widget"] as const) {
    const channel = channels[surface];
    if (surface === "widget" && channel.privacyRef !== null) {
      decide("channel", surface, "blocked", "widget_privacy_forbidden");
      continue;
    }
    const privacy = result.privacyTargets.find((p) => p.ref === channel.privacyRef);
    if (channel.privacyRef !== null && privacy === undefined) {
      const dependency = result.decisions.find(
        (d) => d.kind === "privacy" && d.ref === channel.privacyRef,
      );
      decide(
        "channel",
        surface,
        dependency?.action === "choice_required" ? "choice_required" : "blocked",
        "channel_privacy_unresolved",
      );
      continue;
    }
    try {
      rejectKnownLocalResource(channel.theme);
      let target: (typeof structural.targets.templates)[number] | undefined;
      let params: Obj = channel.params;
      let templateId: string | null = null;
      let templateVersion: string | null = null;
      if (channel.templateRef !== null) {
        target = structural.targets.templates.find((t) => t.ref === channel.templateRef);
        const planned = structural.plannedTemplates?.find((t) => t.ref === channel.templateRef);
        if (planned) {
          const { template, version } = plannedChannelTemplate(planned, organizationId);
          pinned.set(JSON.stringify([template.id, version.version]), { template, version });
          templateId = template.id;
          templateVersion = version.version;
          const validated = validationParams(channel, version);
          params = validated.params;
          if (validated.pending) pending.add(surface);
        } else {
          if (target === undefined) throw new ValidationError("Template non résolu");
          const template = await readers.templates.findAssignedById(
            organizationId,
            target.templateId,
          );
          const version = await readers.templates.findVersionForOrganization(
            organizationId,
            target.templateId,
            target.version,
          );
          if (
            template === null ||
            template.id !== target.templateId ||
            template.disabledAt !== null ||
            (template.ownerOrganizationId !== null &&
              template.ownerOrganizationId !== organizationId) ||
            version === null ||
            version.id !== target.versionId ||
            version.templateId !== template.id ||
            version.version !== target.version ||
            version.disabledAt !== null ||
            version.healthStatus === "error" ||
            readers.sha256(canonicalBundleJson(version.manifest)) !== target.manifestSha256
          )
            throw new ValidationError("Template modifié");
          pinned.set(JSON.stringify([template.id, version.version]), { template, version });
          const validated = validationParams(channel, version);
          params = validated.params;
          if (validated.pending) pending.add(surface);
          templateId = target.templateId;
          templateVersion = target.version;
        }
      } else if (Object.keys(params).length > 0)
        throw new ValidationError("Paramètres sans template");
      source[surface] = {
        enabled: channel.enabled,
        identificationMode: channel.identificationMode,
        confidentialiteId: privacy?.id ?? null, // explicit null, never target default
        visualTemplateId: templateId,
        visualTemplateVersion: templateVersion,
        visualTemplateConfig: channel.theme,
        visualTemplateParams: params,
        widgetConfig: channel.widgetConfig,
      };
    } catch (error) {
      if (!(error instanceof ValidationError)) throw error;
      decide("channel", surface, "blocked", "channel_dependency_invalid");
    }
  }
  if (source.page !== undefined && source.widget !== undefined) {
    try {
      const resolved = await resolveLinkChannels({
        type: bundle.chatbot.type,
        organizationId,
        source: { channels: source },
        defaultConfidentialiteId: null,
        visualTemplates: {
          async findVersion(id, version) {
            return pinned.get(JSON.stringify([id, version]))?.version ?? null;
          },
          async findAssignedById(org, id) {
            return org === organizationId
              ? ([...pinned.values()].find((p) => p.template.id === id)?.template ?? null)
              : null;
          },
        },
      });
      for (const surface of ["page", "widget"] as const) {
        if (resolved[surface].identificationMode !== channels[surface].identificationMode)
          decide("channel", surface, "blocked", "channel_identification_changed");
        else if (pending.has(surface))
          decide("channel", surface, "choice_required", "channel_assets_unresolved");
        else decide("channel", surface, "validated", "channel_native_validated");
      }
    } catch (error) {
      if (!(error instanceof ValidationError)) throw error;
      decide("channel", "channels", "blocked", "channel_native_invalid");
    }
  } else {
    for (const surface of ["page", "widget"] as const)
      if (source[surface] !== undefined)
        decide(
          "channel",
          surface,
          result.decisions.some((d) => d.kind === "channel" && d.action === "blocked")
            ? "blocked"
            : "choice_required",
          "channel_pair_unresolved",
        );
  }
  return result;
}
