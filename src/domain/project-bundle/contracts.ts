import type { BusinessViewPlan } from "@/domain/business-views/dsl";
import type {
  AttachmentParameterBinding,
  BusinessViewSurface,
} from "@/domain/business-views/runtime-attachment";
import type { VisualizationSpec } from "@/domain/business-views/visualization";
import type { PortableAssetDeclaration } from "@/domain/chatbot-bundle/portable-asset";
import type { AiProviderPreset } from "@/domain/entities/ai-provider";

export type ProjectOrientation = "assistant" | "website" | "business-monitoring" | null;
export type ProjectReference = string;
export type ProjectDiagnostic = Readonly<{ code: string; path: string }>;
export type ProjectResolutionDiagnostic = ProjectDiagnostic &
  Readonly<{ kind: "blocking" | "resolution_required" }>;

type JsonObject = Readonly<Record<string, unknown>>;
type Ref = JsonObject & { ref: ProjectReference };

export type ProjectBrief = Readonly<{
  briefVersion: 1;
  name: string;
  objective: string;
  audience: string;
  orientation: ProjectOrientation;
  requestedCapabilities: readonly string[];
  existingResourceRefs: readonly ProjectReference[];
  preferredTemplate?: Readonly<{ publisherId: string; key: string; version?: string }>;
}>;

export type RegistrationPolicy =
  | { kind: "legacy_unknown" }
  | {
      kind: "explicit";
      approvalRequired: boolean;
      twoFactorRequired: boolean;
      profileModelRef: ProjectReference | null;
    };

export type ProjectBusinessView = Readonly<{
  ref: ProjectReference;
  title: string;
  question: string;
  scope: readonly { modelRef: ProjectReference; modelVersionRef: ProjectReference }[];
  parameterContractVersion: number;
  plan: BusinessViewPlan;
  visualization: VisualizationSpec | null;
}>;
export type ExternalViewAttachment = Readonly<{
  ref: ProjectReference;
  kind: "external";
  contractVersion: number;
  contractHash: string;
  semanticHash: string;
  policyHash: string;
}>;
export type DeclaredViewAttachment = Readonly<{
  ref: ProjectReference;
  kind: "declared";
  viewRef: ProjectReference;
  enabled: boolean;
  surfaces: readonly BusinessViewSurface[];
  parameterBindings: readonly AttachmentParameterBinding[];
  runtimeDefaults: JsonObject;
  exposedColumns: readonly string[];
  cacheTtlSeconds: number;
}>;
export type ProjectAttachment = ExternalViewAttachment | DeclaredViewAttachment;

type Channel = JsonObject & {
  identificationMode: string;
  enabled: boolean;
  templateRef: string | null;
  params: JsonObject;
  privacyRef: string | null;
  widgetConfig: JsonObject;
  theme: JsonObject;
};
export type ProjectTemplateDependency = Ref & {
  publisherId: string;
  key: string;
  version: string;
  manifestSha256?: string;
  packageAssetRef?: string;
};
export type ProjectModelDefinition = JsonObject & {
  key: string;
  label: string;
  fields: readonly import("@/domain/entities/chat-template").TemplateField[];
  statuses: readonly import("@/domain/entities/fiche-status").FicheStatusDefinition[];
};
export type ProjectScope = {
  mode: "global" | "restricted" | "none" | "inherit";
  links?: readonly "self"[];
};
type Model = Ref & {
  definition: ProjectModelDefinition;
  ownershipPolicy: "shared" | "owner" | "legacy_unknown";
  scope: { mode: "global" | "restricted"; links?: readonly "self"[] };
  defaultScope: { mode: "global" | "restricted" | "none"; links?: readonly "self"[] };
};
type Version = Ref & {
  modelRef: ProjectReference;
  sourceVersion?: number;
  definition: ProjectModelDefinition;
  retrievalState: "declared" | "legacy_unknown";
};
type Binding = JsonObject & {
  mode: string;
  surface: "page" | "widget";
  templateRef: ProjectReference;
  contractKey: string;
  attachmentRef?: ProjectReference;
};
type Selection = { mode: "all" | "selected"; refs: readonly ProjectReference[] };
type ModelSelection = {
  enabled: boolean;
  mode: "all" | "selected";
  recordRefs: readonly ProjectReference[];
};
type UnifiedSource = {
  enabled: boolean;
  mode: "all" | "selected";
  recordRefs?: readonly ProjectReference[];
  fieldUsage: Readonly<Record<string, import("@/domain/entities/chatbot-information").FieldUsage>>;
};
export type ProjectRecordSnapshot = JsonObject & {
  key: string;
  fields: readonly import("@/domain/entities/chat-template").TemplateField[];
  sourceModelRef?: ProjectReference;
  sourceModelVersionRef?: ProjectReference;
  subFiches?: readonly ProjectRecordSnapshot[];
};
type LegacySources =
  | { kind: "legacy_unknown" }
  | {
      kind: "explicit";
      flags: { connaissances: boolean; phototheque: boolean; lien: boolean };
      fiches: JsonObject & { modelRefs: readonly ProjectReference[] };
      connaissances: { enabled: boolean; selection: Selection; maxEntries: number };
      medias: JsonObject & { selection: Selection };
      modelSources: null | Record<"connaissances" | "photos" | "liens", ModelSelection>;
    };

export type ProjectAiPreference =
  | { mode: "inherit" }
  | {
      mode: "preferred";
      preset: AiProviderPreset;
      model: string;
      providerLabel?: string;
      required: boolean;
    };
export type ProjectWebhook = Ref &
  JsonObject & {
    ficheKey: string | null;
    enabledRequested: boolean;
    auth: Record<string, unknown>;
    headers: Record<string, unknown>[];
    queryParams: Record<string, unknown>[];
  };

/** Read-only portable graph. Inherited JSON subtrees are governed by the
 * composed schema and existing semantic validators, not free-form extensions. */
export type ProjectSpec = Readonly<{
  specVersion: 1;
  metadata: JsonObject & { name: string };
  project: JsonObject & {
    label: string;
    type: "standard" | "specifique";
    orientation: ProjectOrientation;
    activationRequested: boolean;
    expiresAt: string | null;
    quotas: JsonObject;
    ai: ProjectAiPreference;
    userStateEnabled: boolean;
    channels: Record<"page" | "widget", Channel>;
    registration: RegistrationPolicy;
    legacySources: LegacySources;
    config: JsonObject & {
      fiches: readonly ProjectRecordSnapshot[];
      informationSources: { dataSources: { models: Readonly<Record<string, UnifiedSource>> } };
    };
  };
  dependencies: Readonly<{
    templates: readonly ProjectTemplateDependency[];
    models: readonly Model[];
    modelVersions: readonly Version[];
    privacyPolicies: readonly (Ref & {
      titre: string;
      texte: string;
      lien: string;
      actif: boolean;
    })[];
    assets: readonly PortableAssetDeclaration[];
    recordReferences: readonly (Ref & { modelRef: ProjectReference })[];
    secrets: readonly Ref[];
    sourceResources: readonly (Ref & { kind: "connaissance" | "media" })[];
  }>;
  records: readonly (Ref & {
    modelRef: ProjectReference;
    modelVersionRef?: ProjectReference;
    scope: ProjectScope;
    archivee?: boolean;
    definitionSnapshot?: ProjectRecordSnapshot;
  })[];
  bindings: readonly Binding[];
  webhooks: readonly ProjectWebhook[];
  exportReport?: JsonObject;
  businessViews: readonly ProjectBusinessView[];
  attachments: readonly ProjectAttachment[];
}>;

export type ProjectBundle = Readonly<{
  format: "onir.project-bundle";
  formatVersion: 1;
  spec: ProjectSpec;
}>;

/** Server-only contracts for later lots. Not accepted by the portable parser.
 * Readiness may only be produced by an authorized resolver (not by an LLM). */
/** Server-derived facts, never portable properties asserted by an IA or a bundle. */
export type ProjectTemplateResolution = Readonly<{
  ref: ProjectReference;
  knowledge: "verified_manifest" | "descriptive_only" | "unresolved";
  availability: "installed" | "available" | "known_without_package" | "unavailable" | "unresolved";
  compatibility: "compatible" | "incompatible" | "unknown";
  effectiveVersion: string | null;
  manifestSha256: string | null;
  installationAllowed: boolean;
}>;

type ResolutionBase = Readonly<{
  resolutionVersion: 1;
  specHash: string;
  revision: number;
  organizationId: string;
  actorId: string;
  diagnostics: readonly ProjectResolutionDiagnostic[];
  templates: readonly ProjectTemplateResolution[];
}>;
export type ProjectResolutionPlan = ResolutionBase &
  (
    | { status: "blocked" | "choices_required" }
    | {
        status: "ready";
        planHash: string;
        expiresAt: string;
        dependencies: readonly {
          ref: ProjectReference;
          kind: string;
          operation: "reuse" | "create" | "install";
          targetId: string | null;
          fingerprint: string;
        }[];
      }
  );
export type ProjectProvisioningResult = Readonly<{
  resultVersion: 1;
  specHash: string;
  planHash: string;
  revision: number;
  status: "created_inactive" | "replayed" | "rejected";
  resources: readonly { kind: string; ref: ProjectReference; targetId: string }[];
  diagnostics: readonly ProjectDiagnostic[];
}>;

/** C1 is a fresh, read-only observation; not a persistent plan/receipt and not
 * consumable by any commit/provisioning route. No local target IDs in output. */
export type ProjectTemplatePreview = ProjectTemplateResolution &
  Readonly<{
    origin: "platform" | "organization" | null;
    catalogRevision: number | null;
    channels: readonly {
      surface: "page" | "widget";
      state: "checked" | "pending" | "incompatible";
    }[];
  }>;
export type ProjectRetrievalPreview = Readonly<{
  mode: import("@/domain/fiche-retrieval").FicheRetrievalMode | null;
  state: "declared" | "default_review" | "normalization_review" | "blocked";
}>;
export type ProjectModelPreview = Readonly<{
  ref: ProjectReference;
  availability: "absent" | "present" | "unresolved";
  decision: "create_candidate" | "reuse_review" | "collision" | "blocked";
  policy: {
    ownership: "shared" | "owner" | "legacy_unknown";
    scope: ProjectScope;
    defaultScope: ProjectScope;
    access: "new_scope_review" | "reuse_global_review" | "reuse_acl_review" | "unresolved";
    retrieval: ProjectRetrievalPreview;
  };
  versions: readonly {
    ref: ProjectReference;
    state: "structural_match" | "missing" | "ambiguous" | "pending";
  }[];
}>;
/** C2-A observes native access-policy checks, not a persisted access configuration.
 * Never contains existing link/profile IDs or the text of a local privacy policy. */
export type ProjectPrivacyPreview = Readonly<{
  ref: ProjectReference;
  state: "create_candidate" | "reuse_review" | "collision" | "blocked" | "link_review";
}>;
export type ProjectAccessPreview = Readonly<{
  nativeFields: "checked" | "review" | "blocked";
  channelPolicy: "checked" | "blocked";
  registration: RegistrationPolicy;
  profile: {
    ref: ProjectReference | null;
    state: "none" | "create_candidate" | "reuse_review" | "collision" | "occupied" | "blocked";
  };
  privacy: readonly ProjectPrivacyPreview[];
}>;

/** C2-B: declared source intent, never a query result or authorization to bind data. */
export type ProjectSourcesPreview = Readonly<{
  runtime: "unified";
  legacy: "preserved_review" | "legacy_unknown";
  models: readonly {
    ref: ProjectReference;
    enabled: boolean;
    mode: "all" | "selected";
    recordRefs: readonly ProjectReference[];
    state: "disabled" | "empty" | "review" | "blocked";
    contextPaths: readonly string[];
    publicPaths: readonly string[];
    searchableFields: readonly string[];
    retrieval: ProjectRetrievalPreview;
  }[];
  records: readonly {
    ref: ProjectReference;
    modelRef: ProjectReference;
    state: "create_review" | "archive_review" | "mapping_required" | "blocked";
  }[];
  resources: readonly {
    ref: ProjectReference;
    kind: "connaissance" | "media";
    state: "mapping_required";
  }[];
}>;
/** C2-C shape-only compilation. No executable SQL, values, local target IDs
 * or authorized attachment/binding fingerprints are returned. */
export type ProjectViewPreview = Readonly<{
  ref: ProjectReference;
  state: "compiled_review" | "mapping_required" | "blocked";
  ownerScoped: boolean;
  columns: readonly { key: string; type: string }[];
  visualization: "none" | "shape_checked" | "pending" | "blocked";
}>;
export type ProjectAttachmentPreview = Readonly<{
  ref: ProjectReference;
  kind: "declared" | "external";
  state: "review" | "disabled" | "mapping_required" | "blocked";
}>;
export type ProjectBindingPreview = Readonly<{
  surface: "page" | "widget";
  templateRef: ProjectReference;
  contractKey: string;
  mode: string;
  state: "review" | "unbound_review" | "mask_default_review" | "mapping_required" | "blocked";
}>;
export type ProjectViewGraphPreview = Readonly<{
  views: readonly ProjectViewPreview[];
  attachments: readonly ProjectAttachmentPreview[];
  bindings: readonly ProjectBindingPreview[];
}>;
/** C2-D: only declarations and authorized metadata, never bytes, credentials,
 * local target IDs, provider/cluster internals, or executable instructions. */
export type ProjectAssetPreview = Readonly<{
  ref: ProjectReference;
  kind: PortableAssetDeclaration["kind"];
  state:
    | "bytes_required"
    | "package_reuse_review"
    | "package_upload_review"
    | "unused_review"
    | "blocked";
  uses: readonly string[];
}>;
export type ProjectWebhookPreview = Readonly<{
  ref: ProjectReference;
  enabledRequested: boolean;
  activation: "disabled_only";
  state: "review" | "secrets_required" | "mapping_required" | "blocked";
}>;
export type ProjectSecretPreview = Readonly<{
  ref: ProjectReference;
  state: "value_required" | "unused_review" | "blocked";
  uses: readonly { webhookRef: ProjectReference; path: string }[];
}>;
export type ProjectAiRoutePreview = Readonly<{
  source: "usage_model" | "usage_cluster" | "organization_model" | "unconfigured" | "unobserved";
  state: "review" | "unavailable" | "mapping_required";
}>;
export type ProjectAiPreview = Readonly<{
  preference: "inherit" | "required" | "optional";
  state:
    | "inherit_review"
    | "exact_review"
    | "choice_required"
    | "alternative_review"
    | "blocked"
    | "mapping_required";
  response: ProjectAiRoutePreview;
  assistant: ProjectAiRoutePreview;
}>;
export type ProjectOperationalPreview = Readonly<{
  assets: readonly ProjectAssetPreview[];
  webhooks: readonly ProjectWebhookPreview[];
  secrets: readonly ProjectSecretPreview[];
  ai: ProjectAiPreview;
  capacity: "review" | "blocked" | "unobserved";
  storage: {
    state: "minimum_review" | "blocked" | "unobserved" | "not_required";
    declaredNonPackageBytes: number;
    packagesRequireReview: boolean;
  };
}>;
export type ProjectResolutionPreview = Readonly<
  ResolutionBase & {
    stage: "dependency_preview";
    status: "blocked" | "choices_required";
    readyToProvision: false;
    previewHash: string;
    templates: readonly ProjectTemplatePreview[];
    models: readonly ProjectModelPreview[];
    access: ProjectAccessPreview;
    sources: ProjectSourcesPreview;
    viewGraph: ProjectViewGraphPreview;
    operational: ProjectOperationalPreview;
  }
>;
