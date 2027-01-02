import {
  TEMPLATE_CAPABILITIES,
  type TemplateCapability,
  type TemplateIdentificationMode,
} from "@/domain/entities/visual-template";
import type { ProjectBrief, ProjectOrientation } from "@/domain/project-bundle/contracts";
import {
  type CatalogCriteria,
  type ProjectTemplateCatalogEntry,
  parseCatalogCriteria,
} from "@/domain/project-template-catalog";
import type { TemplateParamType } from "@/domain/template-params";
import type { TemplateRecommendation } from "@/domain/template-recommendation";
import {
  adaptCreationCapabilities,
  PREVIOUS_BRIEF_CODES,
  PROJECT_BRIEF_CAPABILITIES,
} from "./creation-capabilities";
import type { ProjectFramingChange } from "./creation-changes";
import {
  materializeIdentificationDecisions,
  type ProjectDecision,
  type ProjectDecisionState,
  type ProjectResourceIntent,
  parseProjectDecisionList,
  parseProjectResourceIntents,
  parseStructuredQuestionOptions,
  resolveProjectDecisionState,
} from "./creation-decisions";
import { isCollection } from "./creation-rendering";

export { PROJECT_BRIEF_CAPABILITIES, type ProjectBriefCapability } from "./creation-capabilities";

export const PROJECT_BRIEF_ORIENTATIONS = ["assistant", "website", "business-monitoring"] as const;
export type ProjectBriefOrientationValue = (typeof PROJECT_BRIEF_ORIENTATIONS)[number];

const acceptedCodes: readonly string[] = [...PROJECT_BRIEF_CAPABILITIES, ...PREVIOUS_BRIEF_CODES];

export type ProjectFramingAffects = "project" | "data" | "security";
export type ProjectFramingFeasibility = "supported" | "partial" | "unsupported";
export type ProjectFramingQuestionOption = Readonly<{
  id: string;
  label: string;
  decisions: readonly ProjectDecision[];
}>;
export type ProjectFramingQuestion = Readonly<{
  id: string;
  question: string;
  affects: ProjectFramingAffects;
  why: string;
  options?: readonly ProjectFramingQuestionOption[];
}>;
export type ProjectFramingUnsupportedPromise = Readonly<{
  requested: string;
  reason: string;
}>;

export type ProjectFramingDraft = Readonly<{
  brief: ProjectBrief;
  framing: Readonly<{
    orientations: readonly ProjectBriefOrientationValue[];
    intentions: readonly string[];
    assumptions: readonly string[];
    openQuestions: readonly ProjectFramingQuestion[];
    unsupportedPromises: readonly ProjectFramingUnsupportedPromise[];
    feasibility: ProjectFramingFeasibility;
    transferModelRef?: string;
    resourceIntents: readonly ProjectResourceIntent[];
    decisions: readonly ProjectDecision[];
    criteria: CatalogCriteria;
  }>;
}>;

export type ProjectFramingInventoryContext = Readonly<{
  resourceRefs: readonly string[];
  templates: readonly Readonly<{
    publisherId: string;
    key: string;
    version: string;
    recommendation: TemplateRecommendation | null;
  }>[];
  contracts: readonly Readonly<{
    key: string;
    version: number;
    provider: "fiche_model" | "business_view";
  }>[];
  params: readonly Readonly<{ key: string; type: TemplateParamType }>[];
}>;

export type ProjectTemplateRecommendationBucket =
  | "installed_compatible"
  | "available_install_required"
  | "requires_permission"
  | "known_without_package"
  | "incompatible_or_unavailable";

export type ProjectTemplateRecommendation = Readonly<{
  rank: number;
  bucket: ProjectTemplateRecommendationBucket;
  identity: Readonly<{ publisherId: string; key: string; version: string }>;
  name: string;
  description: string;
  origin: "platform" | "organization";
  knowledge: ProjectTemplateCatalogEntry["knowledge"];
  availability: ProjectTemplateCatalogEntry["availability"];
  compatibility: ProjectTemplateCatalogEntry["compatibility"];
  healthStatus: ProjectTemplateCatalogEntry["healthStatus"];
  selectable: boolean;
  installationAllowed: boolean;
  installationRequired: boolean;
  recommendation: TemplateRecommendation | null;
  technical: ProjectTemplateCatalogEntry["technical"];
  diagnostics: readonly string[];
  reasons: readonly string[];
}>;

export type ProjectFramingStatus = "ready" | "needs_confirmation" | "refused";

export type ProjectFramingAttemptUsage = Readonly<{
  attemptId: string;
  attemptNumber: number;
  usageQuality: "measured" | "estimated" | "unknown";
  totalTokens: number;
  accountingState: "recorded" | "reconciled" | "uncertain";
}>;

export type ProjectFramingAiProvenance = Readonly<{
  attemptId: string;
  attemptNumber: number;
  providerId: string | null;
  model: string;
  clusterId: string | null;
  usageQuality: "measured" | "estimated" | "unknown";
  /** Somme des tokens connus de toutes les tentatives de ce cadrage. */
  totalTokens: number;
  /** Nombre de tentatives dont la consommation est inconnue/incertaine. */
  unknownAttempts: number;
  attemptCount: number;
  attempts: readonly ProjectFramingAttemptUsage[];
}>;

export type ProjectFramingRevisionRef = Readonly<{
  id: string;
  revisionNumber: number;
  status: "proposed" | "confirmed" | "superseded";
  canonicalDigest: string;
}>;

export type ProjectFramingResult = Readonly<{
  version: 1;
  status: ProjectFramingStatus;
  brief: ProjectBrief;
  framing: ProjectFramingDraft["framing"];
  recommendations: readonly ProjectTemplateRecommendation[];
  inventorySummary: Readonly<{
    templates: number;
    models: number;
    businessViews: number;
    truncated: boolean;
  }>;
  ai: ProjectFramingAiProvenance;
  revision: ProjectFramingRevisionRef;
  /** Évolutions explicites par rapport à la révision parente (présentées pour reconfirmation). */
  changes: readonly ProjectFramingChange[];
  /** Fonctionnalités différées explicitement acceptées lors de la confirmation. */
  acceptedDeferred: readonly ProjectFramingUnsupportedPromise[];
  replayed: boolean;
}>;

type RecordObject = Record<string, unknown>;
const isRecord = (value: unknown): value is RecordObject =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const hasExactKeys = (
  value: RecordObject,
  allowed: readonly string[],
  required: readonly string[],
) =>
  Object.keys(value).every((key) => allowed.includes(key)) &&
  required.every((key) => Object.hasOwn(value, key));
const boundedText = (value: unknown, max: number): string | null => {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > max) return null;
  if (Array.from(trimmed).some((char) => char.charCodeAt(0) < 32 && char !== "\n" && char !== "\t"))
    return null;
  return trimmed;
};
const stringList = (
  value: unknown,
  options: { min?: number; max: number; itemMax: number; distinct?: boolean },
): string[] | null => {
  if (!Array.isArray(value)) return null;
  const min = options.min ?? 0;
  if (value.length < min || value.length > options.max) return null;
  const result: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const text = boundedText(item, options.itemMax);
    if (text === null) return null;
    if (options.distinct !== false) {
      const key = text.toLocaleLowerCase("fr");
      if (seen.has(key)) return null;
      seen.add(key);
    }
    result.push(text);
  }
  return result;
};
const isOrientation = (value: unknown): value is ProjectBriefOrientationValue =>
  (PROJECT_BRIEF_ORIENTATIONS as readonly unknown[]).includes(value);
const isBriefOrientation = (value: unknown): value is ProjectOrientation =>
  value === null || isOrientation(value);
const isCapability = (value: unknown): value is string =>
  typeof value === "string" && acceptedCodes.includes(value);
const AFFECTS: readonly ProjectFramingAffects[] = ["project", "data", "security"];
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z-.]+)?$/;
const QUESTION_ID = /^[a-z][a-z0-9_-]{0,23}$/;
const IDENTITY_TEXT = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,80}$/;

/**
 * Contrat strict de sortie IA de cadrage. Toute clé inconnue, référence
 * inventée, capacité hors socle, contrat/paramètre absent de l'inventaire
 * autorisé ou incohérence de faisabilité est rejetée. Fonction pure : aucun
 * accès DB/réseau et aucun contenu utilisateur dans les erreurs.
 */
export function parseProjectFramingOutput(
  raw: unknown,
  inventory: ProjectFramingInventoryContext,
): { ok: true; value: ProjectFramingDraft } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const add = (code: string): void => {
    if (errors.length < 24 && !errors.includes(code)) errors.push(code);
  };
  if (!isRecord(raw)) return { ok: false, errors: ["framing.object"] };
  if (!hasExactKeys(raw, ["brief", "framing"], ["brief", "framing"])) {
    add("framing.properties");
    return { ok: false, errors };
  }
  const briefRaw = raw.brief;
  const framingRaw = raw.framing;
  if (!isRecord(briefRaw)) add("brief.object");
  if (!isRecord(framingRaw)) add("framing.object");
  if (!isRecord(briefRaw) || !isRecord(framingRaw)) return { ok: false, errors };

  if (
    !hasExactKeys(
      briefRaw,
      [
        "briefVersion",
        "name",
        "objective",
        "audience",
        "orientation",
        "requestedCapabilities",
        "existingResourceRefs",
        "preferredTemplate",
      ],
      [
        "briefVersion",
        "name",
        "objective",
        "audience",
        "orientation",
        "requestedCapabilities",
        "existingResourceRefs",
      ],
    )
  )
    add("brief.properties");
  if (briefRaw.briefVersion !== 1) add("brief.version");
  const name = boundedText(briefRaw.name, 120);
  const objective = boundedText(briefRaw.objective, 2_000);
  const audience = boundedText(briefRaw.audience, 300);
  if (name === null) add("brief.name");
  if (objective === null) add("brief.objective");
  if (audience === null) add("brief.audience");
  if (!isBriefOrientation(briefRaw.orientation)) add("brief.orientation");

  if (
    !Array.isArray(briefRaw.requestedCapabilities) ||
    briefRaw.requestedCapabilities.length > acceptedCodes.length ||
    !briefRaw.requestedCapabilities.every(isCapability) ||
    new Set(briefRaw.requestedCapabilities).size !== briefRaw.requestedCapabilities.length
  )
    add("brief.requestedCapabilities");

  const authorizedRefs = new Set(inventory.resourceRefs);
  const existingResourceRefs: string[] = [];
  if (
    !Array.isArray(briefRaw.existingResourceRefs) ||
    briefRaw.existingResourceRefs.length > 50 ||
    !briefRaw.existingResourceRefs.every(
      (value) => typeof value === "string" && authorizedRefs.has(value),
    ) ||
    new Set(briefRaw.existingResourceRefs).size !== briefRaw.existingResourceRefs.length
  )
    add("brief.existingResourceRefs");
  else existingResourceRefs.push(...(briefRaw.existingResourceRefs as string[]));

  let preferredTemplate: ProjectBrief["preferredTemplate"];
  if (briefRaw.preferredTemplate !== undefined && briefRaw.preferredTemplate !== null) {
    const preferred = briefRaw.preferredTemplate;
    if (
      !isRecord(preferred) ||
      !hasExactKeys(preferred, ["publisherId", "key", "version"], ["publisherId", "key"])
    ) {
      add("brief.preferredTemplate");
    } else {
      const publisherId = preferred.publisherId;
      const key = preferred.key;
      const version = preferred.version;
      if (
        typeof publisherId !== "string" ||
        !IDENTITY_TEXT.test(publisherId) ||
        typeof key !== "string" ||
        !/^[a-z][a-z0-9-]*$/.test(key) ||
        (version !== undefined &&
          (typeof version !== "string" || !SEMVER.test(version) || version.length > 80))
      ) {
        add("brief.preferredTemplate");
      } else {
        const exists = inventory.templates.some(
          (entry) =>
            entry.publisherId === publisherId &&
            entry.key === key &&
            (version === undefined || entry.version === version),
        );
        if (!exists) add("brief.preferredTemplate.unknown");
        else
          preferredTemplate = {
            publisherId,
            key,
            ...(version === undefined ? {} : { version }),
          };
      }
    }
  }

  if (
    !hasExactKeys(
      framingRaw,
      [
        "orientations",
        "intentions",
        "assumptions",
        "openQuestions",
        "unsupportedPromises",
        "feasibility",
        "transferModelRef",
        "resourceIntents",
        "decisions",
        "criteria",
      ],
      [
        "orientations",
        "intentions",
        "assumptions",
        "openQuestions",
        "unsupportedPromises",
        "feasibility",
        "resourceIntents",
        "decisions",
        "criteria",
      ],
    )
  )
    add("framing.properties");

  const transfer = framingRaw.transferModelRef;
  const feasibility = framingRaw.feasibility;
  if (feasibility !== "supported" && feasibility !== "partial" && feasibility !== "unsupported")
    add("framing.feasibility");

  const baseCriteria = parseCatalogCriteria(framingRaw.criteria);
  if (baseCriteria === null) {
    add("framing.criteria");
    const criteria = framingRaw.criteria;
    if (isRecord(criteria)) {
      const capabilities = criteria.requiredCapabilities;
      if (
        !Array.isArray(capabilities) ||
        capabilities.some(
          (value) => !(TEMPLATE_CAPABILITIES as readonly unknown[]).includes(value),
        ) ||
        new Set(capabilities).size !== capabilities.length
      )
        add("framing.criteria.requiredCapabilities");
      if (!Array.isArray(criteria.requiredContracts)) add("framing.criteria.requiredContracts");
    }
  } else {
    const contractSet = new Set(
      inventory.contracts.map((c) => `${c.provider}:${c.key}:${c.version}`),
    );
    if (
      baseCriteria.requiredContracts.some(
        (contract) => !contractSet.has(`${contract.provider}:${contract.key}:${contract.version}`),
      )
    )
      add("framing.criteria.contracts");
    const paramSet = new Set(inventory.params.map((param) => `${param.key}:${param.type}`));
    if (
      (baseCriteria.requiredParams ?? []).some(
        (param) => !paramSet.has(`${param.key}:${param.type}`),
      )
    )
      add("framing.criteria.params");
  }

  const resourceIntentsParsed = parseProjectResourceIntents(framingRaw.resourceIntents);
  if (!resourceIntentsParsed.ok) add("framing.resourceIntents");
  const resourceIntents = resourceIntentsParsed.ok ? resourceIntentsParsed.value : [];
  const decisionsParsed = parseProjectDecisionList(framingRaw.decisions);
  if (!decisionsParsed.ok) add("framing.decisions");
  let baseDecisions = decisionsParsed.ok ? decisionsParsed.value : [];
  let decisionState: ProjectDecisionState | null = null;
  if (decisionsParsed.ok && baseCriteria !== null) {
    const materialized = materializeIdentificationDecisions(baseCriteria, baseDecisions);
    if (!materialized.ok) for (const error of materialized.errors) add(error);
    else baseDecisions = materialized.value;
  }
  if (
    transfer != null &&
    (typeof transfer !== "string" ||
      !resourceIntents.some((i) => i.ref === transfer && i.kind === "model") ||
      !baseDecisions.some(
        (x) =>
          x.kind === "set_model_ownership" &&
          x.modelRef === transfer &&
          x.ownershipPolicy === "shared",
      ) ||
      baseDecisions.some((x) => x.kind === "set_profile_model" && x.modelRef === transfer) ||
      !Array.isArray(briefRaw.requestedCapabilities) ||
      !briefRaw.requestedCapabilities.some(isCollection))
  )
    add("framing.transferModelRef");
  if (decisionsParsed.ok && resourceIntentsParsed.ok && baseCriteria !== null) {
    decisionState = resolveProjectDecisionState(baseCriteria, baseDecisions, resourceIntents, {
      legacyCriteriaFallback: false,
    });
    for (const error of decisionState.errors)
      add(error.startsWith("framing.") ? error : `framing.decisions.${error}`);
  }

  let orientations: ProjectBriefOrientationValue[] = [];
  if (
    !Array.isArray(framingRaw.orientations) ||
    !framingRaw.orientations.every(isOrientation) ||
    new Set(framingRaw.orientations).size !== framingRaw.orientations.length
  )
    add("framing.orientations");
  else {
    orientations = [...(framingRaw.orientations as ProjectBriefOrientationValue[])];
    if (feasibility === "unsupported") {
      if (orientations.length > 0) add("framing.orientations");
    } else if (orientations.length === 0) add("framing.orientations");
  }

  const intentions = stringList(framingRaw.intentions, { min: 1, max: 8, itemMax: 400 });
  const assumptions = stringList(framingRaw.assumptions, { max: 8, itemMax: 400 });
  if (intentions === null) add("framing.intentions");
  if (assumptions === null) add("framing.assumptions");

  const openQuestions: ProjectFramingQuestion[] = [];
  if (!Array.isArray(framingRaw.openQuestions) || framingRaw.openQuestions.length > 5)
    add("framing.openQuestions");
  else {
    const ids = new Set<string>();
    for (const item of framingRaw.openQuestions) {
      if (
        !isRecord(item) ||
        !hasExactKeys(
          item,
          ["id", "question", "affects", "why", "options"],
          ["id", "question", "affects", "why"],
        )
      ) {
        add("framing.openQuestions.item");
        continue;
      }
      const id = typeof item.id === "string" && QUESTION_ID.test(item.id) ? item.id : null;
      const question = boundedText(item.question, 300);
      const why = boundedText(item.why, 300);
      const affects = AFFECTS.includes(item.affects as ProjectFramingAffects)
        ? (item.affects as ProjectFramingAffects)
        : null;
      const parsedOptions =
        item.options === undefined
          ? undefined
          : parseStructuredQuestionOptions(
              item.options,
              resourceIntents,
              baseDecisions,
              baseCriteria ?? undefined,
            );
      if (
        id === null ||
        ids.has(id) ||
        question === null ||
        why === null ||
        affects === null ||
        (item.options !== undefined && (parsedOptions === undefined || !parsedOptions.ok))
      ) {
        add("framing.openQuestions.item");
        continue;
      }
      ids.add(id);
      openQuestions.push({
        id,
        question,
        affects,
        why,
        ...(parsedOptions === undefined || !parsedOptions.ok
          ? {}
          : { options: parsedOptions.value }),
      });
    }
  }

  const unsupportedPromises: ProjectFramingUnsupportedPromise[] = [];
  if (!Array.isArray(framingRaw.unsupportedPromises) || framingRaw.unsupportedPromises.length > 8) {
    add("framing.unsupportedPromises");
  } else {
    const seen = new Set<string>();
    for (const item of framingRaw.unsupportedPromises) {
      if (
        !isRecord(item) ||
        !hasExactKeys(item, ["requested", "reason"], ["requested", "reason"])
      ) {
        add("framing.unsupportedPromises.item");
        continue;
      }
      const requested = boundedText(item.requested, 400);
      const reason = boundedText(item.reason, 400);
      if (requested === null || reason === null) {
        add("framing.unsupportedPromises.item");
        continue;
      }
      const key = requested.toLocaleLowerCase("fr");
      if (seen.has(key)) {
        add("framing.unsupportedPromises.item");
        continue;
      }
      seen.add(key);
      unsupportedPromises.push({ requested, reason });
    }
  }
  if (feasibility === "supported" && unsupportedPromises.length > 0)
    add("framing.feasibility.unsupported");
  if (feasibility !== "supported" && unsupportedPromises.length === 0 && feasibility !== undefined)
    add("framing.feasibility.unsupported");

  if (
    isBriefOrientation(briefRaw.orientation) &&
    briefRaw.orientation !== null &&
    orientations.length > 0 &&
    !orientations.includes(briefRaw.orientation)
  )
    add("brief.orientation");
  if (
    feasibility !== "unsupported" &&
    orientations.length === 1 &&
    briefRaw.orientation !== orientations[0]
  )
    add("brief.orientation");

  if (errors.length > 0 || name === null || objective === null || audience === null) {
    return { ok: false, errors: errors.length > 0 ? errors : ["framing.invalid"] };
  }
  if (
    !isBriefOrientation(briefRaw.orientation) ||
    !Array.isArray(briefRaw.requestedCapabilities) ||
    intentions === null ||
    assumptions === null ||
    baseCriteria === null ||
    (feasibility !== "supported" && feasibility !== "partial" && feasibility !== "unsupported")
  )
    return { ok: false, errors: ["framing.invalid"] };

  const brief: ProjectBrief = {
    briefVersion: 1,
    name,
    objective,
    audience,
    orientation: briefRaw.orientation,
    requestedCapabilities: [...(briefRaw.requestedCapabilities as string[])],
    existingResourceRefs,
    ...(preferredTemplate === undefined ? {} : { preferredTemplate }),
  };
  const criteria = decisionState?.criteria ?? baseCriteria;
  const value = adaptCreationCapabilities({
    brief,
    framing: {
      orientations,
      intentions,
      assumptions,
      openQuestions,
      unsupportedPromises,
      feasibility,
      resourceIntents,
      ...(typeof transfer === "string" ? { transferModelRef: transfer } : {}),
      decisions: baseDecisions,
      criteria,
    },
  });
  return value ? { ok: true, value } : { ok: false, errors: ["brief.requestedCapabilities"] };
}

/** Validation des références existantes et préférences contre l'inventaire autorisé. */
export function framingInventoryContextFromEntries(
  entries: readonly ProjectTemplateCatalogEntry[],
  resourceRefs: readonly string[],
): ProjectFramingInventoryContext {
  const contracts = new Map<
    string,
    { key: string; version: number; provider: "fiche_model" | "business_view" }
  >();
  const params = new Map<string, { key: string; type: TemplateParamType }>();
  for (const entry of entries) {
    if (entry.technical === null) continue;
    for (const contract of entry.technical.contracts)
      contracts.set(`${contract.provider}:${contract.key}:${contract.version}`, contract);
    for (const param of entry.technical.params) params.set(`${param.key}:${param.type}`, param);
  }
  return {
    resourceRefs,
    templates: entries.map((entry) => ({
      publisherId: entry.publisherId,
      key: entry.key,
      version: entry.version,
      recommendation: entry.recommendation,
    })),
    contracts: [...contracts.values()],
    params: [...params.values()],
  };
}

export type { TemplateCapability, TemplateIdentificationMode };
