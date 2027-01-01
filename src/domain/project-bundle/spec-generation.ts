import {
  parseRetrieval,
  searchV2FieldsValid,
} from "@/application/use-cases/fiches/retrieval/model-retrieval";
import type { BusinessViewPlan } from "@/domain/business-views/dsl";
import type {
  AttachmentParameterBinding,
  BusinessViewSurface,
} from "@/domain/business-views/runtime-attachment";
import type { VisualizationSpec } from "@/domain/business-views/visualization";
import { AI_PROVIDER_PRESETS, type AiProviderPreset } from "@/domain/entities/ai-provider";
import type { TemplateField } from "@/domain/entities/chat-template";
import type { FieldUsage } from "@/domain/entities/chatbot-information";
import { validateFicheCollecte } from "@/domain/entities/fiche-collecte";
import type { FicheStatusDefinition } from "@/domain/entities/fiche-status";
import type { ProjectBundle, ProjectResolutionDiagnostic } from "@/domain/project-bundle/contracts";
import {
  type TemplateParamSchema,
  type TemplateParamValues,
  validateTemplateParamValues,
} from "@/domain/template-params";
import { alignGeneratedMapping } from "./dynamic-presentation";
import type { ProjectReusedResourceProvenance } from "./reuse-provenance";

export type ProjectSpecDraftModel = Readonly<{
  key: string;
  label: string;
  description: string;
  intent: string;
  fields: TemplateField[];
  statuses: FicheStatusDefinition[];
  renderTemplate: string;
  instructions: string;
  ownershipPolicy: "shared" | "owner";
  role: "profile" | null;
  retrieval?: unknown;
  /** Renseignés côté serveur uniquement pour une ressource native réutilisée. */
  scopeMode?: "global" | "restricted";
  defaultScopeMode?: "global" | "restricted" | "none";
  sourceVersion?: number;
  reused?: boolean;
}>;

export type ProjectSpecDraftAttachment = Readonly<{
  enabled: boolean;
  surfaces: readonly BusinessViewSurface[];
  parameterBindings: readonly AttachmentParameterBinding[];
  runtimeDefaults: Readonly<Record<string, unknown>>;
  exposedColumns: readonly string[];
  cacheTtlSeconds: number;
}>;

export type ProjectSpecDraftView = Readonly<{
  key: string;
  title: string;
  question: string;
  modelKey: string;
  parameterContractVersion: number;
  plan: BusinessViewPlan;
  visualization: VisualizationSpec | null;
  binding:
    | null
    | (Readonly<{ attachment: ProjectSpecDraftAttachment }> &
        (
          | Readonly<{ surface: "chat"; contractKey: null }>
          | Readonly<{ surface: "page" | "widget"; contractKey: string }>
        ));
}>;

export type ProjectSpecDraftFicheBinding = Readonly<{
  contractKey: string;
  surface: "page" | "widget";
  modelKey: string;
  mapping: Readonly<Record<string, unknown>>;
  conditions?: readonly Readonly<Record<string, unknown>>[];
  maxRows?: number;
}>;

export type ProjectSpecDraftReuse = Readonly<{
  resourceRef: string;
  kind: "model" | "business_view" | "knowledge" | "media";
  key: string;
  role?: "profile" | null;
}>;

export type ProjectSpecDraftSource = Readonly<{
  modelKey: string;
  enabled: boolean;
  mode: "all" | "selected";
  recordRefs: readonly string[];
  fieldUsage: Readonly<Record<string, FieldUsage>>;
}>;

export type ProjectSpecGenerationDraft = Readonly<{
  metadata: Readonly<{ name: string; description: string; language: string }>;
  project: Readonly<{
    label: string;
    mission: "collect" | "inform" | "hybrid";
    behaviorMode: "guided" | "expert";
    collectionModelKeys?: readonly string[];
    collectionMode: "ai" | "semi_heuristic";
    systemPrompt: string;
    simple: Readonly<{
      role: string;
      objective: string;
      language: Readonly<{ mode: "auto" } | { mode: "fixed"; value: string }>;
      tone: string;
      guardrails: readonly string[];
      extraInstructions: string;
    }>;
    replyMaxTokens: number;
    fallback: Readonly<{
      enabled: boolean;
      intro: string;
      questions: readonly Readonly<{ id: string; label: string; answer: string }>[];
      showCollectionForm: boolean;
    }>;
    privacy: Readonly<{ titre: string; texte: string; lien: string }> | null;
    templateParams: TemplateParamValues;
    ai?: Readonly<
      | { mode: "inherit" }
      | {
          mode: "preferred";
          preset: AiProviderPreset;
          model: string;
          providerLabel?: string;
          required: boolean;
        }
    >;
    channels?: Readonly<{
      page?: Readonly<{
        enabled: boolean;
        theme?: Readonly<Record<string, unknown>>;
      }>;
      widget?: Readonly<{
        enabled: boolean;
        theme?: Readonly<Record<string, unknown>>;
        widgetConfig?: Readonly<Record<string, unknown>>;
      }>;
    }>;
  }>;
  models: readonly ProjectSpecDraftModel[];
  sources: readonly ProjectSpecDraftSource[];
  views: readonly ProjectSpecDraftView[];
  ficheBindings: readonly ProjectSpecDraftFicheBinding[];
  reuse: readonly ProjectSpecDraftReuse[];
}>;

export type ProjectSpecGenerationAttemptUsage = Readonly<{
  attemptId: string;
  attemptNumber: number;
  usageQuality: "measured" | "estimated" | "unknown";
  totalTokens: number;
  accountingState: "recorded" | "reconciled" | "uncertain";
}>;

export type ProjectSpecGenerationAiProvenance = Readonly<{
  attemptId: string;
  attemptNumber: number;
  providerId: string | null;
  model: string;
  clusterId: string | null;
  usageQuality: "measured" | "estimated" | "unknown";
  totalTokens: number;
  unknownAttempts: number;
  attemptCount: number;
  attempts: readonly ProjectSpecGenerationAttemptUsage[];
}>;

export type ProjectSpecCoverageGap = Readonly<{
  code: string;
  path: string;
  blocking: true;
}>;
export type ProjectSpecCoverage = Readonly<{
  complete: boolean;
  blocking: readonly ProjectSpecCoverageGap[];
  warnings: readonly { code: string; path: string }[];
  capabilities: readonly Readonly<{
    capability: string;
    covered: boolean;
    reason: string | null;
  }>[];
  mandatoryContracts: readonly Readonly<{
    key: string;
    version: number;
    provider: "fiche_model" | "business_view";
    bound: boolean;
    via: string | null;
  }>[];
  decisions: readonly Readonly<{
    decision: string;
    consistent: boolean;
    reason: string | null;
  }>[];
  evidence?: readonly Readonly<{
    capability: string;
    surface: "page" | "widget";
    resourceRefs: readonly string[];
    contracts: readonly string[];
  }>[];
}>;

export type ProjectSpecGenerationRevisionRef = Readonly<{
  id: string;
  revisionNumber: number;
  canonicalDigest: string;
  current: boolean;
}>;

export type ProjectSpecGenerationResult = Readonly<{
  version: 1;
  status: "blocked" | "spec_valid";
  specValid: boolean;
  resolved: false;
  readyToProvision: false;
  generationHash: string | null;
  framingRequestHash: string | null;
  revision: ProjectSpecGenerationRevisionRef | null;
  selectedTemplate: Readonly<{
    publisherId: string;
    key: string;
    version: string;
    manifestSha256: string | null;
  }> | null;
  specHash: string | null;
  bundle: ProjectBundle | null;
  resolutionStatus: "blocked" | "choices_required" | null;
  previewHash: string | null;
  diagnostics: readonly ProjectResolutionDiagnostic[];
  coverage: ProjectSpecCoverage;
  ai: ProjectSpecGenerationAiProvenance | null;
  /** Provenance interne serveur des ressources explicitement réutilisées ;
   * jamais incluse dans le bundle portable. */
  reusedResources: readonly ProjectReusedResourceProvenance[];
  replayed: boolean;
}>;

export type ProjectSpecDraftDiagnostic = Readonly<{
  code: string;
  path: string;
  kind: "root" | "dependent";
  ref?: string;
  cause?: string;
  issues?: readonly Readonly<Record<string, unknown>>[];
}>;

export type ProjectSpecGenerationDraftContext = Readonly<{
  surface: "page" | "widget";
  authorizedResourceRefs?: readonly string[];
  resourceModels?: readonly Readonly<{
    ref: string;
    fields: readonly TemplateField[];
    statuses: readonly FicheStatusDefinition[];
  }>[];
  templateContracts: readonly Readonly<{
    key: string;
    version: number;
    provider: "fiche_model" | "business_view";
  }>[];
  nativeContracts?: import("@/domain/entities/visual-template").TemplateManifest["dataContracts"];
  templateParams: readonly TemplateParamSchema[];
}>;

type Obj = Record<string, unknown>;
const isRecord = (value: unknown): value is Obj =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const exactKeys = (value: Obj, allowed: readonly string[], required: readonly string[]) =>
  Object.keys(value).every((key) => allowed.includes(key)) &&
  required.every((key) => Object.hasOwn(value, key));
const text = (value: unknown, max = 4_000): string | null => {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed === "" || trimmed.length > max) return null;
  if (Array.from(trimmed).some((c) => c.charCodeAt(0) < 32 && c !== "\n" && c !== "\t"))
    return null;
  return trimmed;
};
const KEY = /^[a-z][a-z0-9-]{0,79}$/;
const FIELD_USAGE: readonly FieldUsage[] = ["excluded", "context", "context_and_source"];
const SURFACES: readonly BusinessViewSurface[] = ["page", "widget", "chat"];
const BINDING_SOURCES = ["system", "actor", "runtime", "template", "assistant"] as const;

function unknownModelIds(value: unknown, modelIds: readonly string[]): boolean {
  if (Array.isArray(value)) return value.some((item) => unknownModelIds(item, modelIds));
  if (!isRecord(value)) return false;
  if (value.kind === "field" && typeof value.modelId === "string") {
    const prefix = "model:";
    const key = value.modelId.startsWith(prefix) ? value.modelId.slice(prefix.length) : null;
    if (key === null || !modelIds.includes(key)) return true;
  }
  return Object.values(value).some((child) => unknownModelIds(child, modelIds));
}

function parseMappingItem(
  raw: unknown,
  modelKeys: ReadonlyMap<string, ProjectSpecDraftModel>,
  depth: number,
  modelKey: string,
): boolean {
  if (depth > 8 || !isRecord(raw)) return false;
  const model = modelKeys.get(modelKey);
  if (model === undefined) return false;
  const hasField = (name: unknown): boolean =>
    typeof name === "string" && name !== "" && model.fields.some((field) => field.name === name);
  for (const node of Object.values(raw)) {
    if (!isRecord(node) || typeof node.kind !== "string") return false;
    if (node.kind === "field") {
      if (!exactKeys(node, ["kind", "field"], ["kind", "field"]) || !hasField(node.field))
        return false;
    } else if (node.kind === "meta") {
      if (
        !exactKeys(node, ["kind", "key"], ["kind", "key"]) ||
        (node.key !== "id" && node.key !== "index")
      )
        return false;
    } else if (node.kind === "constant") {
      if (
        !exactKeys(node, ["kind", "value"], ["kind", "value"]) ||
        !["string", "boolean", "number"].includes(typeof node.value) ||
        (typeof node.value === "number" && !Number.isFinite(node.value))
      )
        return false;
    } else if (node.kind === "object" || node.kind === "array") {
      if (
        !exactKeys(
          node,
          ["kind", "field", "modelRef", "modelVersionRef", "item"],
          ["kind", "field", "modelRef", "modelVersionRef", "item"],
        ) ||
        !hasField(node.field) ||
        typeof node.modelRef !== "string" ||
        typeof node.modelVersionRef !== "string" ||
        !modelKeys.has(node.modelRef) ||
        node.modelVersionRef !== `${node.modelRef}-v1` ||
        !parseMappingItem(node.item, modelKeys, depth + 1, node.modelRef)
      )
        return false;
    } else return false;
  }
  return true;
}

function parseFicheMapping(
  raw: unknown,
  modelKeys: ReadonlyMap<string, ProjectSpecDraftModel>,
  rootModelKey: string,
): boolean {
  if (
    !isRecord(raw) ||
    !exactKeys(raw, ["collection", "constants", "item"], ["collection", "item"])
  )
    return false;
  if (typeof raw.collection !== "string" || raw.collection.trim() === "") return false;
  if (raw.constants !== undefined && !isRecord(raw.constants)) return false;
  return parseMappingItem(raw.item, modelKeys, 0, rootModelKey);
}

function parseViewPlan(
  raw: unknown,
  modelKey: string,
  modelKeys: ReadonlyMap<string, ProjectSpecDraftModel>,
  add: (code: string) => void,
): BusinessViewPlan | null {
  if (
    !isRecord(raw) ||
    !exactKeys(
      raw,
      ["dslVersion", "kind", "plan", "testVariables", "runtimeDefaults"],
      ["dslVersion", "kind", "plan", "testVariables"],
    )
  ) {
    add("view.plan");
    return null;
  }
  if (raw.dslVersion !== 1 || raw.kind !== "plan" || !isRecord(raw.plan)) {
    add("view.plan");
    return null;
  }
  if (raw.testVariables !== undefined && !isRecord(raw.testVariables)) {
    add("view.plan");
    return null;
  }
  if (raw.runtimeDefaults !== undefined && !isRecord(raw.runtimeDefaults)) {
    add("view.plan");
    return null;
  }
  const plan = raw.plan;
  const source = plan.source;
  const expectedModel = `model:${modelKey}`;
  if (!isRecord(source) || source.modelId !== expectedModel) {
    add("view.source");
    return null;
  }
  if (
    plan.joins !== undefined &&
    (!Array.isArray(plan.joins) ||
      plan.joins.some(
        (join) =>
          !isRecord(join) ||
          typeof join.relationId !== "string" ||
          (join.type !== "inner" && join.type !== "left"),
      ))
  ) {
    add("view.joins");
    return null;
  }
  if (unknownModelIds(plan, [...modelKeys.keys()])) {
    add("view.model_ref");
    return null;
  }
  return raw as unknown as BusinessViewPlan;
}

/**
 * Contrat strict de sortie IA de génération D3 (brouillon sémantique interne).
 * Le contrat portable final reste exclusivement onir.project-bundle v1,
 * validé par parseProjectBundle + résolveurs natifs. Toute clé inconnue,
 * référence modèle/contrat inventée, capacité ou paramètre non supporté est
 * refusée avant assemblage.
 */
export function parseProjectSpecGenerationDraft(
  raw: unknown,
  context: ProjectSpecGenerationDraftContext,
):
  | { ok: true; value: ProjectSpecGenerationDraft }
  | { ok: false; errors: string[]; diagnostics: ProjectSpecDraftDiagnostic[] } {
  const errors: string[] = [];
  const diagnostics: ProjectSpecDraftDiagnostic[] = [];
  const add = (code: string): void => {
    if (errors.length < 32 && !errors.includes(code)) errors.push(code);
  };
  const addDiagnostic = (diagnostic: ProjectSpecDraftDiagnostic): void => {
    if (diagnostics.length >= 64) return;
    if (
      diagnostics.some(
        (existing) =>
          existing.code === diagnostic.code &&
          existing.path === diagnostic.path &&
          existing.ref === diagnostic.ref &&
          existing.cause === diagnostic.cause,
      )
    )
      return;
    diagnostics.push(diagnostic);
  };
  if (
    !isRecord(raw) ||
    !exactKeys(
      raw,
      ["metadata", "project", "models", "sources", "views", "ficheBindings", "reuse"],
      ["metadata", "project", "models", "sources", "views"],
    )
  ) {
    return {
      ok: false,
      errors: ["draft.object"],
      diagnostics: [{ code: "draft.object", path: "$", kind: "root" }],
    };
  }

  // metadata
  let metadata: ProjectSpecGenerationDraft["metadata"] | null = null;
  if (
    isRecord(raw.metadata) &&
    exactKeys(
      raw.metadata,
      ["name", "description", "language"],
      ["name", "description", "language"],
    )
  ) {
    const name = text(raw.metadata.name, 160);
    const description = text(raw.metadata.description, 1_000);
    const language = text(raw.metadata.language, 20);
    if (name && description && language) metadata = { name, description, language };
    else add("metadata.invalid");
  } else add("metadata.object");

  // project
  let project: ProjectSpecGenerationDraft["project"] | null = null;
  if (
    !isRecord(raw.project) ||
    !exactKeys(
      raw.project,
      [
        "label",
        "mission",
        "behaviorMode",
        "collectionModelKeys",
        "collectionMode",
        "systemPrompt",
        "simple",
        "replyMaxTokens",
        "fallback",
        "privacy",
        "templateParams",
        "channels",
        "ai",
      ],
      [
        "label",
        "mission",
        "behaviorMode",
        "collectionMode",
        "systemPrompt",
        "simple",
        "replyMaxTokens",
        "fallback",
      ],
    )
  ) {
    add("project.object");
  } else {
    const p = raw.project;
    const label = text(p.label, 160);
    if (label === null) add("project.label");
    if (p.mission !== "collect" && p.mission !== "inform" && p.mission !== "hybrid")
      add("project.mission");
    if (p.behaviorMode !== "guided" && p.behaviorMode !== "expert") add("project.behaviorMode");
    if (p.collectionMode !== "ai" && p.collectionMode !== "semi_heuristic")
      add("project.collectionMode");
    const systemPrompt = text(p.systemPrompt, 4_000);
    if (systemPrompt === null) add("project.systemPrompt");
    if (
      !Number.isInteger(p.replyMaxTokens) ||
      (p.replyMaxTokens as number) < 100 ||
      (p.replyMaxTokens as number) > 2_000
    )
      add("project.replyMaxTokens");

    let simple: ProjectSpecGenerationDraft["project"]["simple"] | null = null;
    if (
      isRecord(p.simple) &&
      exactKeys(
        p.simple,
        ["role", "objective", "language", "tone", "guardrails", "extraInstructions"],
        ["role", "objective", "language", "tone", "guardrails", "extraInstructions"],
      )
    ) {
      const role = typeof p.simple.role === "string" ? p.simple.role.slice(0, 200) : null;
      const objective = text(p.simple.objective, 2_000);
      const tone = typeof p.simple.tone === "string" ? p.simple.tone.slice(0, 200) : null;
      const languageRaw = p.simple.language;
      const language =
        isRecord(languageRaw) && languageRaw.mode === "auto"
          ? ({ mode: "auto" } as const)
          : isRecord(languageRaw) &&
              languageRaw.mode === "fixed" &&
              typeof languageRaw.value === "string" &&
              languageRaw.value.trim() !== "" &&
              languageRaw.value.length <= 80
            ? ({ mode: "fixed", value: languageRaw.value.trim() } as const)
            : null;
      const guardrails = Array.isArray(p.simple.guardrails)
        ? p.simple.guardrails.map((value) => text(value, 500))
        : null;
      const extra =
        typeof p.simple.extraInstructions === "string" && p.simple.extraInstructions.length <= 4_000
          ? p.simple.extraInstructions
          : null;
      if (
        role === null ||
        objective === null ||
        tone === null ||
        language === null ||
        guardrails === null ||
        guardrails.some((value) => value === null) ||
        extra === null
      )
        add("project.simple");
      else
        simple = {
          role,
          objective,
          tone,
          language,
          guardrails: guardrails as string[],
          extraInstructions: extra,
        };
    } else add("project.simple");

    let fallback: ProjectSpecGenerationDraft["project"]["fallback"] | null = null;
    if (
      isRecord(p.fallback) &&
      exactKeys(
        p.fallback,
        ["enabled", "intro", "questions", "showCollectionForm"],
        ["enabled", "intro", "questions", "showCollectionForm"],
      ) &&
      typeof p.fallback.enabled === "boolean" &&
      typeof p.fallback.showCollectionForm === "boolean" &&
      typeof p.fallback.intro === "string" &&
      p.fallback.intro.length <= 500 &&
      Array.isArray(p.fallback.questions) &&
      p.fallback.questions.length <= 20
    ) {
      const questions: { id: string; label: string; answer: string }[] = [];
      let valid = true;
      for (const item of p.fallback.questions) {
        if (
          !isRecord(item) ||
          !exactKeys(item, ["id", "label", "answer"], ["id", "label", "answer"]) ||
          typeof item.id !== "string" ||
          !/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(item.id) ||
          text(item.label, 120) === null ||
          text(item.answer, 4_000) === null
        ) {
          valid = false;
          break;
        }
        questions.push({
          id: item.id,
          label: item.label as string,
          answer: item.answer as string,
        });
      }
      if (valid)
        fallback = {
          enabled: p.fallback.enabled,
          intro: p.fallback.intro,
          questions,
          showCollectionForm: p.fallback.showCollectionForm,
        };
      else add("project.fallback");
    } else add("project.fallback");

    let privacy: ProjectSpecGenerationDraft["project"]["privacy"] = null;
    if (p.privacy !== null && p.privacy !== undefined) {
      if (
        isRecord(p.privacy) &&
        exactKeys(p.privacy, ["titre", "texte", "lien"], ["titre", "texte", "lien"])
      ) {
        const titre = text(p.privacy.titre, 200);
        const texte = text(p.privacy.texte, 4_000);
        const lien =
          typeof p.privacy.lien === "string" && p.privacy.lien.length <= 2_000
            ? p.privacy.lien
            : null;
        if (titre && texte && lien !== null) privacy = { titre, texte, lien };
        else add("project.privacy");
      } else add("project.privacy");
    }

    let templateParams: TemplateParamValues = {};
    if (p.templateParams !== undefined) {
      if (!isRecord(p.templateParams)) add("project.templateParams");
      else {
        const allowed = new Set(context.templateParams.map((param) => param.key));
        if (Object.keys(p.templateParams).some((key) => !allowed.has(key)))
          add("project.templateParams.unknown");
        const validation = validateTemplateParamValues(
          [...context.templateParams],
          p.templateParams as TemplateParamValues,
        );
        if (validation.length > 0) add("project.templateParams.invalid");
        templateParams = p.templateParams as TemplateParamValues;
      }
    }
    if (
      label !== null &&
      systemPrompt !== null &&
      simple !== null &&
      fallback !== null &&
      Number.isInteger(p.replyMaxTokens) &&
      (p.mission === "collect" || p.mission === "inform" || p.mission === "hybrid") &&
      (p.behaviorMode === "guided" || p.behaviorMode === "expert") &&
      (p.collectionMode === "ai" || p.collectionMode === "semi_heuristic")
    ) {
      let ai: ProjectSpecGenerationDraft["project"]["ai"];
      if (p.ai !== undefined) {
        if (!isRecord(p.ai)) add("project.ai");
        else if (p.ai.mode === "inherit") {
          if (!exactKeys(p.ai, ["mode"], ["mode"])) add("project.ai");
          else ai = { mode: "inherit" };
        } else if (p.ai.mode === "preferred") {
          if (
            !exactKeys(
              p.ai,
              ["mode", "preset", "model", "providerLabel", "required"],
              ["mode", "preset", "model"],
            ) ||
            !(AI_PROVIDER_PRESETS as readonly unknown[]).includes(p.ai.preset) ||
            typeof p.ai.model !== "string" ||
            p.ai.model.trim() === "" ||
            p.ai.model.length > 120 ||
            (p.ai.providerLabel !== undefined &&
              (typeof p.ai.providerLabel !== "string" ||
                p.ai.providerLabel.trim() === "" ||
                p.ai.providerLabel.length > 200)) ||
            (p.ai.required !== undefined && typeof p.ai.required !== "boolean")
          ) {
            add("project.ai");
          } else {
            ai = {
              mode: "preferred",
              preset: p.ai.preset as AiProviderPreset,
              model: p.ai.model.trim(),
              required: p.ai.required === true,
              ...(p.ai.providerLabel === undefined
                ? {}
                : { providerLabel: (p.ai.providerLabel as string).trim() }),
            };
          }
        } else add("project.ai");
      }
      let channels: ProjectSpecGenerationDraft["project"]["channels"];
      if (p.channels !== undefined) {
        if (
          !isRecord(p.channels) ||
          !exactKeys(p.channels, ["page", "widget"], []) ||
          (p.channels.page !== undefined &&
            (!isRecord(p.channels.page) ||
              !exactKeys(p.channels.page, ["enabled", "theme"], ["enabled"]) ||
              typeof p.channels.page.enabled !== "boolean" ||
              (p.channels.page.theme !== undefined && !isRecord(p.channels.page.theme)))) ||
          (p.channels.widget !== undefined &&
            (!isRecord(p.channels.widget) ||
              !exactKeys(p.channels.widget, ["enabled", "theme", "widgetConfig"], ["enabled"]) ||
              typeof p.channels.widget.enabled !== "boolean" ||
              (p.channels.widget.theme !== undefined && !isRecord(p.channels.widget.theme)) ||
              (p.channels.widget.widgetConfig !== undefined &&
                !isRecord(p.channels.widget.widgetConfig))))
        ) {
          add("project.channels");
        } else {
          channels = {
            ...(p.channels.page === undefined
              ? {}
              : {
                  page: {
                    enabled: p.channels.page.enabled as boolean,
                    ...(p.channels.page.theme === undefined
                      ? {}
                      : { theme: p.channels.page.theme as Record<string, unknown> }),
                  },
                }),
            ...(p.channels.widget === undefined
              ? {}
              : {
                  widget: {
                    enabled: p.channels.widget.enabled as boolean,
                    ...(p.channels.widget.theme === undefined
                      ? {}
                      : { theme: p.channels.widget.theme as Record<string, unknown> }),
                    ...(p.channels.widget.widgetConfig === undefined
                      ? {}
                      : {
                          widgetConfig: p.channels.widget.widgetConfig as Record<string, unknown>,
                        }),
                  },
                }),
          };
          if (channels.page?.enabled === false && channels.widget?.enabled === false)
            add("project.channels");
        }
      }
      project =
        channels !== undefined && !errors.includes("project.channels")
          ? {
              ...(ai === undefined ? {} : { ai }),
              label,
              mission: p.mission,
              behaviorMode: p.behaviorMode,
              collectionMode: p.collectionMode,
              systemPrompt,
              simple,
              replyMaxTokens: p.replyMaxTokens as number,
              fallback,
              privacy,
              templateParams,
              channels,
            }
          : {
              ...(ai === undefined ? {} : { ai }),
              label,
              mission: p.mission,
              behaviorMode: p.behaviorMode,
              collectionMode: p.collectionMode,
              systemPrompt,
              simple,
              replyMaxTokens: p.replyMaxTokens as number,
              fallback,
              privacy,
              templateParams,
            };
    }
  }

  // models
  const models: ProjectSpecDraftModel[] = [];
  const modelKeys = new Map<string, ProjectSpecDraftModel>();
  const declaredModels = new Map<
    string,
    { index: number; state: "valid" | "invalid" | "ambiguous"; cause?: string }
  >();
  const rawModels = Array.isArray(raw.models) ? raw.models : null;
  const modelKeyCounts = new Map<string, number>();
  if (rawModels !== null) {
    for (const item of rawModels) {
      if (isRecord(item) && typeof item.key === "string") {
        modelKeyCounts.set(item.key, (modelKeyCounts.get(item.key) ?? 0) + 1);
      }
    }
  }
  if (rawModels === null || rawModels.length > 12) add("models.list");
  else {
    for (const [index, item] of rawModels.entries()) {
      if (
        !isRecord(item) ||
        !exactKeys(
          item,
          [
            "key",
            "label",
            "description",
            "intent",
            "fields",
            "statuses",
            "renderTemplate",
            "instructions",
            "ownershipPolicy",
            "role",
            "retrieval",
          ],
          [
            "key",
            "label",
            "description",
            "intent",
            "fields",
            "renderTemplate",
            "instructions",
            "ownershipPolicy",
          ],
        ) ||
        typeof item.key !== "string" ||
        !KEY.test(item.key) ||
        modelKeys.has(item.key) ||
        (item.ownershipPolicy !== "shared" && item.ownershipPolicy !== "owner") ||
        (item.role !== undefined && item.role !== null && item.role !== "profile")
      ) {
        add("models.item");
        const ref = isRecord(item) && typeof item.key === "string" ? item.key : undefined;
        addDiagnostic({
          code: "model_item_invalid",
          path: `/models/${index}`,
          kind: "root",
          ...(ref === undefined ? {} : { ref }),
        });
        if (ref !== undefined && !declaredModels.has(ref))
          declaredModels.set(ref, { index, state: "invalid", cause: "model_item_invalid" });
        continue;
      }
      const key = item.key;
      if ((modelKeyCounts.get(key) ?? 0) > 1) {
        add("models.item");
        addDiagnostic({
          code: "model_key_duplicate",
          path: `/models/${index}/key`,
          kind: "root",
          ref: key,
          cause: "model_key_duplicate",
        });
        declaredModels.set(key, { index, state: "ambiguous", cause: "model_key_duplicate" });
        continue;
      }
      const validated = validateFicheCollecte({
        key,
        label: item.label,
        description: item.description,
        intent: item.intent,
        fields: item.fields,
        statuses: item.statuses ?? [],
        renderTemplate: item.renderTemplate,
        instructions: item.instructions,
        ownershipPolicy: item.ownershipPolicy,
      });
      if (!validated.ok) {
        add("models.definition");
        for (const detail of validated.errors.slice(0, 6)) {
          const code = `models.definition:${detail.slice(0, 120)}`;
          if (errors.length < 32 && !errors.includes(code)) errors.push(code);
        }
        const firstIssue = validated.statusIssues?.[0];
        const cause = firstIssue?.code ?? "model_definition_invalid";
        addDiagnostic({
          code: "model_definition_invalid",
          path: firstIssue === undefined ? `/models/${index}` : `/models/${index}/statuses`,
          kind: "root",
          ref: key,
          cause,
          ...(validated.statusIssues === undefined
            ? {}
            : {
                issues: validated.statusIssues.map((issue) => ({ ...issue })),
              }),
        });
        declaredModels.set(key, { index, state: "invalid", cause });
        continue;
      }
      if (item.retrieval !== undefined) {
        if (!isRecord(item.retrieval) || !Array.isArray(item.retrieval.indexFields)) {
          add("models.retrieval");
          addDiagnostic({
            code: "model_retrieval_invalid",
            path: `/models/${index}/retrieval`,
            kind: "root",
            ref: key,
            cause: "model_retrieval_invalid",
          });
          declaredModels.set(key, { index, state: "invalid", cause: "model_retrieval_invalid" });
          continue;
        }
        const rawRetrieval = item.retrieval as { mode: unknown; indexFields: { name: unknown }[] };
        const retrieval = parseRetrieval(rawRetrieval);
        const names = rawRetrieval.indexFields.map((entry) => entry.name);
        if (
          (!retrieval &&
            !(rawRetrieval.mode !== "search_v2" && rawRetrieval.indexFields.length === 0)) ||
          (retrieval && !searchV2FieldsValid(retrieval, validated.value.fields)) ||
          new Set(names).size !== names.length ||
          names.some((name) => !validated.value.fields.some((field) => field.name === name))
        ) {
          add("models.retrieval");
          addDiagnostic({
            code: "model_retrieval_invalid",
            path: `/models/${index}/retrieval`,
            kind: "root",
            ref: key,
            cause: "model_retrieval_invalid",
          });
          declaredModels.set(key, { index, state: "invalid", cause: "model_retrieval_invalid" });
          continue;
        }
      }
      const model: ProjectSpecDraftModel = {
        key,
        label: validated.value.label,
        description: validated.value.description,
        intent: validated.value.intent,
        fields: validated.value.fields,
        statuses: validated.value.statuses ?? [],
        renderTemplate: validated.value.renderTemplate,
        instructions: validated.value.instructions,
        ownershipPolicy: item.ownershipPolicy,
        role: item.role === "profile" ? "profile" : null,
        ...(item.retrieval === undefined ? {} : { retrieval: item.retrieval }),
      };
      models.push(model);
      modelKeys.set(model.key, model);
      declaredModels.set(key, { index, state: "valid" });
    }
  }
  if (models.filter((model) => model.role === "profile").length > 1) add("models.profile");
  for (const model of models)
    if (model.role === "profile" && model.ownershipPolicy !== "shared") add("models.profile");

  const reuse: ProjectSpecDraftReuse[] = [];
  const reuseKeys = new Set<string>();
  if (raw.reuse !== undefined) {
    if (!Array.isArray(raw.reuse) || raw.reuse.length > 20) add("reuse.list");
    else {
      const authorized = new Set(context.authorizedResourceRefs ?? []);
      const resourceModels = new Map(
        (context.resourceModels ?? []).map((resource) => [resource.ref, resource]),
      );
      const seenResourceRefs = new Set<string>();
      for (const [index, item] of raw.reuse.entries()) {
        if (
          !isRecord(item) ||
          !exactKeys(
            item,
            ["resourceRef", "kind", "key", "role"],
            ["resourceRef", "kind", "key"],
          ) ||
          typeof item.resourceRef !== "string" ||
          !["model", "business_view", "knowledge", "media"].includes(item.kind as string) ||
          typeof item.key !== "string" ||
          !KEY.test(item.key) ||
          reuseKeys.has(item.key) ||
          modelKeys.has(item.key) ||
          declaredModels.has(item.key) ||
          seenResourceRefs.has(item.resourceRef) ||
          !authorized.has(item.resourceRef) ||
          (item.role !== undefined && item.role !== null && item.role !== "profile")
        ) {
          add("reuse.item");
          addDiagnostic({
            code: "reuse_item_invalid",
            path: `/reuse/${index}`,
            kind: "root",
            ...(isRecord(item) && typeof item.key === "string" ? { ref: item.key } : {}),
          });
          continue;
        }
        const kind = item.kind as ProjectSpecDraftReuse["kind"];
        if (kind !== "business_view") {
          const resource = resourceModels.get(item.resourceRef);
          if (!resource) {
            add("reuse.resource");
            addDiagnostic({
              code: "reuse_resource_missing",
              path: `/reuse/${index}/resourceRef`,
              kind: "root",
              ref: item.key,
              cause: "resource_unavailable",
            });
            continue;
          }
          modelKeys.set(item.key, {
            key: item.key,
            label: item.key,
            description: "",
            intent: "",
            fields: [...resource.fields],
            statuses: [...resource.statuses],
            renderTemplate: "",
            instructions: "",
            ownershipPolicy: "shared",
            role: item.role ?? null,
          });
          declaredModels.set(item.key, { index, state: "valid" });
        }
        seenResourceRefs.add(item.resourceRef);
        reuseKeys.add(item.key);
        reuse.push({
          resourceRef: item.resourceRef,
          kind,
          key: item.key,
          ...(item.role === undefined ? {} : { role: item.role as "profile" | null }),
        });
      }
    }
  }

  // sources
  const sources: ProjectSpecDraftSource[] = [];
  if (!Array.isArray(raw.sources) || raw.sources.length > 40) add("sources.list");
  else {
    const seen = new Set<string>();
    for (const [sourceIndex, item] of raw.sources.entries()) {
      if (
        !isRecord(item) ||
        !exactKeys(
          item,
          ["modelKey", "enabled", "mode", "fieldUsage", "recordRefs"],
          ["modelKey", "enabled", "mode", "fieldUsage"],
        ) ||
        typeof item.modelKey !== "string" ||
        seen.has(item.modelKey) ||
        typeof item.enabled !== "boolean" ||
        (item.mode !== "all" && item.mode !== "selected") ||
        !isRecord(item.fieldUsage)
      ) {
        add("sources.item");
        continue;
      }
      const model = modelKeys.get(item.modelKey);
      if (!model) {
        add("sources.model");
        const declared = declaredModels.get(item.modelKey);
        if (declared !== undefined && declared.state !== "valid") {
          addDiagnostic({
            code: "source_model_dependent",
            path: `/sources/${sourceIndex}`,
            kind: "dependent",
            ref: item.modelKey,
            cause: declared.cause ?? "model_definition_invalid",
          });
        } else {
          addDiagnostic({
            code: "source_model_undeclared",
            path: `/sources/${sourceIndex}`,
            kind: "root",
            ref: item.modelKey,
            cause: "model_undeclared",
          });
        }
        continue;
      }
      const fieldNames = new Set(model.fields.map((field) => field.name));
      const fieldUsage: Record<string, FieldUsage> = {};
      let valid = true;
      for (const [field, usage] of Object.entries(item.fieldUsage)) {
        if (!fieldNames.has(field) || !FIELD_USAGE.includes(usage as FieldUsage)) {
          valid = false;
          break;
        }
        fieldUsage[field] = usage as FieldUsage;
      }
      const recordRefs = item.recordRefs ?? [];
      if (!Array.isArray(recordRefs) || recordRefs.length !== 0) valid = false;
      if (!valid) {
        add("sources.item");
        continue;
      }
      seen.add(item.modelKey);
      sources.push({
        modelKey: item.modelKey,
        enabled: item.enabled,
        mode: item.mode,
        recordRefs: [],
        fieldUsage,
      });
    }
  }

  if (project && isRecord(raw.project) && raw.project.collectionModelKeys !== undefined) {
    const targets = raw.project.collectionModelKeys;
    if (
      !Array.isArray(targets) ||
      !targets.length ||
      project.mission === "inform" ||
      new Set(targets).size !== targets.length ||
      !targets.every(
        (key) =>
          typeof key === "string" &&
          modelKeys.get(key)?.role === null &&
          (modelKeys.get(key)?.fields.length ?? 0) > 0,
      )
    )
      add("project.collectionModelKeys");
    else project = { ...project, collectionModelKeys: [...targets] };
  }

  // views + bindings
  const views: ProjectSpecDraftView[] = [];
  if (!Array.isArray(raw.views) || raw.views.length > 20) add("views.list");
  else {
    const seen = new Set<string>();
    const seenViewBindings = new Set<string>();
    for (const [viewIndex, item] of raw.views.entries()) {
      if (
        !isRecord(item) ||
        !exactKeys(
          item,
          [
            "key",
            "title",
            "question",
            "modelKey",
            "plan",
            "visualization",
            "parameterContractVersion",
            "binding",
          ],
          ["key", "title", "question", "modelKey", "plan"],
        ) ||
        typeof item.key !== "string" ||
        !KEY.test(item.key) ||
        seen.has(item.key) ||
        typeof item.modelKey !== "string" ||
        !modelKeys.has(item.modelKey)
      ) {
        add("views.item");
        const ref = isRecord(item) && typeof item.key === "string" ? item.key : undefined;
        if (isRecord(item) && typeof item.modelKey === "string" && !modelKeys.has(item.modelKey)) {
          const declared = declaredModels.get(item.modelKey);
          addDiagnostic(
            declared !== undefined && declared.state !== "valid"
              ? {
                  code: "view_model_dependent",
                  path: `/views/${viewIndex}`,
                  kind: "dependent",
                  ref: item.modelKey,
                  cause: declared.cause ?? "model_definition_invalid",
                }
              : {
                  code: "view_model_undeclared",
                  path: `/views/${viewIndex}`,
                  kind: "root",
                  ref: item.modelKey,
                  cause: "model_undeclared",
                },
          );
        } else {
          addDiagnostic({
            code: "view_item_invalid",
            path: `/views/${viewIndex}`,
            kind: "root",
            ...(ref === undefined ? {} : { ref }),
          });
        }
        continue;
      }
      const title = text(item.title, 4_000);
      const question = text(item.question, 4_000);
      if (title === null || question === null) {
        add("views.item");
        continue;
      }
      const plan = parseViewPlan(item.plan, item.modelKey, modelKeys, add);
      if (plan === null) continue;
      const parameterContractVersion =
        item.parameterContractVersion === undefined ? 1 : item.parameterContractVersion;
      if (!Number.isInteger(parameterContractVersion) || (parameterContractVersion as number) < 1) {
        add("views.parameterContractVersion");
        continue;
      }
      let binding: ProjectSpecDraftView["binding"] = null;
      if (item.binding !== null && item.binding !== undefined) {
        const rawBinding = item.binding;
        const chatOnly =
          isRecord(rawBinding) && rawBinding.surface === "chat" && rawBinding.contractKey === null;
        if (
          !isRecord(rawBinding) ||
          !exactKeys(
            rawBinding,
            ["contractKey", "surface", "attachment"],
            ["contractKey", "surface", "attachment"],
          ) ||
          (!chatOnly &&
            (typeof rawBinding.contractKey !== "string" ||
              (rawBinding.surface !== "page" && rawBinding.surface !== "widget") ||
              !context.templateContracts.some(
                (contract) =>
                  contract.key === rawBinding.contractKey && contract.provider === "business_view",
              ))) ||
          !isRecord(rawBinding.attachment)
        ) {
          add("views.binding");
          if (isRecord(rawBinding) && typeof rawBinding.contractKey === "string") {
            const contractKnown = context.templateContracts.some(
              (contract) => contract.key === rawBinding.contractKey,
            );
            const contractProviderOk = context.templateContracts.some(
              (contract) =>
                contract.key === rawBinding.contractKey && contract.provider === "business_view",
            );
            addDiagnostic({
              code:
                contractProviderOk || !contractKnown
                  ? "view_binding_contract_unavailable"
                  : "view_binding_provider_mismatch",
              path: `/views/${viewIndex}/binding/contractKey`,
              kind: "root",
              ref: rawBinding.contractKey,
              cause: contractKnown ? "provider_mismatch" : "contract_unavailable",
            });
          } else if (isRecord(rawBinding) && rawBinding.surface !== context.surface) {
            addDiagnostic({
              code: "view_binding_surface_invalid",
              path: `/views/${viewIndex}/binding/surface`,
              kind: "root",
              cause: "surface_mismatch",
            });
          } else {
            addDiagnostic({
              code: "view_binding_invalid",
              path: `/views/${viewIndex}/binding`,
              kind: "root",
            });
          }
          continue;
        }
        if (!chatOnly && rawBinding.surface !== context.surface) {
          add("views.binding");
          addDiagnostic({
            code: "view_binding_surface_invalid",
            path: `/views/${viewIndex}/binding/surface`,
            kind: "root",
            cause: "surface_mismatch",
          });
          continue;
        }
        const viewBindingKey = `${rawBinding.contractKey}:${rawBinding.surface}`;
        if (!chatOnly && seenViewBindings.has(viewBindingKey)) {
          add("views.binding");
          addDiagnostic({
            code: "view_binding_duplicate",
            path: `/views/${viewIndex}/binding`,
            kind: "root",
            ref: rawBinding.contractKey as string,
            cause: "binding_duplicate",
          });
          continue;
        }
        seenViewBindings.add(viewBindingKey);
        const a = rawBinding.attachment;
        if (
          !exactKeys(
            a,
            [
              "enabled",
              "surfaces",
              "parameterBindings",
              "runtimeDefaults",
              "exposedColumns",
              "cacheTtlSeconds",
            ],
            [
              "enabled",
              "surfaces",
              "parameterBindings",
              "runtimeDefaults",
              "exposedColumns",
              "cacheTtlSeconds",
            ],
          ) ||
          typeof a.enabled !== "boolean" ||
          !Array.isArray(a.surfaces) ||
          a.surfaces.length === 0 ||
          (chatOnly && (a.surfaces.length !== 1 || a.surfaces[0] !== "chat" || !a.enabled)) ||
          a.surfaces.some((surface) => !SURFACES.includes(surface as BusinessViewSurface)) ||
          !Array.isArray(a.parameterBindings) ||
          a.parameterBindings.some(
            (b) =>
              !isRecord(b) ||
              !exactKeys(b, ["parameter", "source"], ["parameter", "source"]) ||
              typeof b.parameter !== "string" ||
              !BINDING_SOURCES.includes(b.source as (typeof BINDING_SOURCES)[number]),
          ) ||
          !isRecord(a.runtimeDefaults) ||
          !Array.isArray(a.exposedColumns) ||
          a.exposedColumns.length === 0 ||
          a.exposedColumns.some((column) => text(column, 256) === null) ||
          !Number.isInteger(a.cacheTtlSeconds) ||
          (a.cacheTtlSeconds as number) < 0
        ) {
          add("views.binding.attachment");
          continue;
        }
        binding = {
          ...(chatOnly
            ? { contractKey: null, surface: "chat" as const }
            : {
                contractKey: rawBinding.contractKey as string,
                surface: rawBinding.surface as "page" | "widget",
              }),
          attachment: {
            enabled: a.enabled,
            surfaces: a.surfaces as BusinessViewSurface[],
            parameterBindings: a.parameterBindings as AttachmentParameterBinding[],
            runtimeDefaults: a.runtimeDefaults as Record<string, unknown>,
            exposedColumns: a.exposedColumns as string[],
            cacheTtlSeconds: a.cacheTtlSeconds as number,
          },
        };
      }
      seen.add(item.key);
      views.push({
        key: item.key,
        title,
        question,
        modelKey: item.modelKey,
        parameterContractVersion: parameterContractVersion as number,
        plan,
        visualization: (item.visualization ?? null) as VisualizationSpec | null,
        binding,
      });
    }
  }

  const ficheBindings: ProjectSpecDraftFicheBinding[] = [];
  if (raw.ficheBindings !== undefined) {
    if (!Array.isArray(raw.ficheBindings) || raw.ficheBindings.length > 20)
      add("ficheBindings.list");
    else {
      const seenBindingKeys = new Set<string>();
      for (const [bindingIndex, item] of raw.ficheBindings.entries()) {
        const path = `/ficheBindings/${bindingIndex}`;
        if (
          !isRecord(item) ||
          !exactKeys(
            item,
            ["contractKey", "surface", "modelKey", "mapping", "conditions", "maxRows"],
            ["contractKey", "surface", "modelKey", "mapping"],
          )
        ) {
          add("ficheBindings.item");
          addDiagnostic({ code: "ficheBinding_object_invalid", path, kind: "root" });
          continue;
        }
        if (
          typeof item.contractKey !== "string" ||
          !context.templateContracts.some(
            (contract) => contract.key === item.contractKey && contract.provider === "fiche_model",
          )
        ) {
          add("ficheBindings.item");
          const known =
            typeof item.contractKey === "string" &&
            context.templateContracts.some((contract) => contract.key === item.contractKey);
          addDiagnostic({
            code: known ? "ficheBinding_provider_mismatch" : "ficheBinding_contract_unavailable",
            path: `${path}/contractKey`,
            kind: "root",
            ...(typeof item.contractKey === "string" ? { ref: item.contractKey } : {}),
            cause: known ? "provider_mismatch" : "contract_unavailable",
          });
          continue;
        }
        if (item.surface !== "page" && item.surface !== "widget") {
          add("ficheBindings.item");
          addDiagnostic({
            code: "ficheBinding_surface_invalid",
            path: `${path}/surface`,
            kind: "root",
            cause: "surface_invalid",
          });
          continue;
        }
        if (item.surface !== context.surface) {
          add("ficheBindings.item");
          addDiagnostic({
            code: "ficheBinding_surface_invalid",
            path: `${path}/surface`,
            kind: "root",
            cause: "surface_mismatch",
          });
          continue;
        }
        const bindingKey = `${item.contractKey}:${item.surface}`;
        if (seenBindingKeys.has(bindingKey)) {
          add("ficheBindings.item");
          addDiagnostic({
            code: "ficheBinding_duplicate",
            path,
            kind: "root",
            ref: item.contractKey,
            cause: "binding_duplicate",
          });
          continue;
        }
        seenBindingKeys.add(bindingKey);
        if (typeof item.modelKey !== "string") {
          add("ficheBindings.item");
          addDiagnostic({
            code: "ficheBinding_model_invalid",
            path: `${path}/modelKey`,
            kind: "root",
          });
          continue;
        }
        if (!modelKeys.has(item.modelKey)) {
          add("ficheBindings.item");
          const declared = declaredModels.get(item.modelKey);
          addDiagnostic(
            declared !== undefined && declared.state !== "valid"
              ? {
                  code: "ficheBinding_model_dependent",
                  path,
                  kind: "dependent",
                  ref: item.modelKey,
                  cause: declared.cause ?? "model_definition_invalid",
                }
              : {
                  code: "ficheBinding_model_undeclared",
                  path,
                  kind: "root",
                  ref: item.modelKey,
                  cause: "model_undeclared",
                },
          );
          continue;
        }
        const mapping = alignGeneratedMapping(
          item.mapping,
          item.contractKey,
          context.nativeContracts ?? [],
        );
        if (!parseFicheMapping(mapping, modelKeys, item.modelKey)) {
          add("ficheBindings.item");
          addDiagnostic({
            code: "ficheBinding_mapping_invalid",
            path: `${path}/mapping`,
            kind: "root",
            ref: item.modelKey,
            cause: "mapping_invalid",
          });
          continue;
        }
        if (
          item.conditions !== undefined &&
          (!Array.isArray(item.conditions) ||
            item.conditions.length > 20 ||
            item.conditions.some((condition) => !isRecord(condition)))
        ) {
          add("ficheBindings.item");
          addDiagnostic({
            code: "ficheBinding_conditions_invalid",
            path: `${path}/conditions`,
            kind: "root",
            ref: item.modelKey,
            cause: "conditions_invalid",
          });
          continue;
        }
        if (
          item.maxRows !== undefined &&
          (!Number.isInteger(item.maxRows) ||
            (item.maxRows as number) < 1 ||
            (item.maxRows as number) > 1_000)
        ) {
          add("ficheBindings.item");
          addDiagnostic({
            code: "ficheBinding_maxRows_invalid",
            path: `${path}/maxRows`,
            kind: "root",
            ref: item.modelKey,
            cause: "maxRows_invalid",
          });
          continue;
        }
        ficheBindings.push({
          contractKey: item.contractKey,
          surface: item.surface,
          modelKey: item.modelKey,
          mapping: mapping as Record<string, unknown>,
          ...(item.conditions === undefined
            ? {}
            : { conditions: item.conditions as Record<string, unknown>[] }),
          ...(item.maxRows === undefined ? {} : { maxRows: item.maxRows as number }),
        });
      }
    }
  }
  if (errors.length > 0 || metadata === null || project === null) {
    if (errors.length === 0) addDiagnostic({ code: "draft.invalid", path: "$", kind: "root" });
    return {
      ok: false,
      errors: errors.length > 0 ? errors : ["draft.invalid"],
      diagnostics,
    };
  }
  return {
    ok: true,
    value: { metadata, project, models, sources, views, ficheBindings, reuse },
  };
}
