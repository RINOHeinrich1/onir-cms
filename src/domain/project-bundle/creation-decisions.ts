import {
  TEMPLATE_IDENTIFICATION_MODES,
  type TemplateIdentificationMode,
} from "@/domain/entities/visual-template";
import type { CatalogCriteria } from "@/domain/project-template-catalog";

export const PROJECT_RESOURCE_INTENT_KINDS = ["model", "business_view"] as const;
export type ProjectResourceIntentKind = (typeof PROJECT_RESOURCE_INTENT_KINDS)[number];

export type ProjectResourceIntent = Readonly<{
  ref: string;
  kind: ProjectResourceIntentKind;
  label: string;
  description?: string;
}>;

export type ProjectDecision =
  | Readonly<{
      kind: "set_identification_mode";
      surface: "page" | "widget";
      identificationMode: TemplateIdentificationMode;
    }>
  | Readonly<{
      kind: "set_model_ownership";
      modelRef: string;
      ownershipPolicy: "shared" | "owner";
    }>
  | Readonly<{
      kind: "set_registration_policy";
      approvalRequired: boolean;
      twoFactorRequired: boolean;
    }>
  | Readonly<{ kind: "set_profile_model"; modelRef: string }>;

export type ProjectDecisionResult =
  | { ok: true; value: ProjectDecision[] }
  | { ok: false; errors: string[] };

export type ProjectDecisionAction = Readonly<{
  code: string;
  parameter?: string;
  value?: string | boolean;
}>;

export type ProjectDecisionState = Readonly<{
  criteria: CatalogCriteria;
  pageIdentification: TemplateIdentificationMode;
  widgetIdentification: TemplateIdentificationMode;
  ownership: ReadonlyMap<string, "shared" | "owner">;
  registration: Extract<ProjectDecision, { kind: "set_registration_policy" }> | null;
  profile: Extract<ProjectDecision, { kind: "set_profile_model" }> | null;
  errors: readonly string[];
  actions: readonly ProjectDecisionAction[];
}>;

const REF = /^[a-z][a-z0-9-]{0,79}$/;
const ID = /^[a-z][a-z0-9_-]{0,23}$/;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const exact = (value: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(value).every((key) => keys.includes(key)) &&
  keys.every((key) => Object.hasOwn(value, key));
const isIdentificationMode = (value: unknown): value is TemplateIdentificationMode =>
  (TEMPLATE_IDENTIFICATION_MODES as readonly unknown[]).includes(value);

export function resourceIntentKey(intent: ProjectResourceIntent): string {
  return `${intent.kind}:${intent.ref}`;
}
export function decisionTargetKey(decision: ProjectDecision): string {
  switch (decision.kind) {
    case "set_identification_mode":
      return `identification:${decision.surface}`;
    case "set_model_ownership":
      return `ownership:${decision.modelRef}`;
    case "set_registration_policy":
      return "registration";
    case "set_profile_model":
      return "profile";
  }
}

export function parseProjectDecision(raw: unknown): ProjectDecision | null {
  if (!isRecord(raw) || typeof raw.kind !== "string") return null;
  if (raw.kind === "set_identification_mode") {
    if (
      !exact(raw, ["kind", "surface", "identificationMode"]) ||
      (raw.surface !== "page" && raw.surface !== "widget") ||
      !isIdentificationMode(raw.identificationMode)
    )
      return null;
    return {
      kind: "set_identification_mode",
      surface: raw.surface,
      identificationMode: raw.identificationMode,
    };
  }
  if (raw.kind === "set_model_ownership") {
    if (
      !exact(raw, ["kind", "modelRef", "ownershipPolicy"]) ||
      typeof raw.modelRef !== "string" ||
      !REF.test(raw.modelRef) ||
      (raw.ownershipPolicy !== "shared" && raw.ownershipPolicy !== "owner")
    )
      return null;
    return {
      kind: "set_model_ownership",
      modelRef: raw.modelRef,
      ownershipPolicy: raw.ownershipPolicy,
    };
  }
  if (raw.kind === "set_registration_policy") {
    if (
      !exact(raw, ["kind", "approvalRequired", "twoFactorRequired"]) ||
      typeof raw.approvalRequired !== "boolean" ||
      typeof raw.twoFactorRequired !== "boolean"
    )
      return null;
    return {
      kind: "set_registration_policy",
      approvalRequired: raw.approvalRequired,
      twoFactorRequired: raw.twoFactorRequired,
    };
  }
  if (raw.kind === "set_profile_model") {
    if (
      !exact(raw, ["kind", "modelRef"]) ||
      typeof raw.modelRef !== "string" ||
      !REF.test(raw.modelRef)
    )
      return null;
    return { kind: "set_profile_model", modelRef: raw.modelRef };
  }
  return null;
}

export function parseProjectDecisionList(raw: unknown): ProjectDecisionResult {
  if (!Array.isArray(raw) || raw.length > 32) return { ok: false, errors: ["decisions.list"] };
  const decisions: ProjectDecision[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    const decision = parseProjectDecision(entry);
    if (decision === null) return { ok: false, errors: ["decision.invalid"] };
    const key = decisionTargetKey(decision);
    if (seen.has(key)) return { ok: false, errors: ["decision.conflict"] };
    seen.add(key);
    decisions.push(decision);
  }
  return { ok: true, value: decisions };
}

export function validateDecisionsAgainstIntents(
  decisions: readonly ProjectDecision[],
  resourceIntents: readonly ProjectResourceIntent[],
): string[] {
  const errors: string[] = [];
  const modelRefs = new Set(
    resourceIntents.filter((intent) => intent.kind === "model").map((intent) => intent.ref),
  );
  const keys = new Set<string>();
  for (const decision of decisions) {
    const key = decisionTargetKey(decision);
    if (keys.has(key)) errors.push("decision.conflict");
    keys.add(key);
    if (decision.kind === "set_model_ownership" && !modelRefs.has(decision.modelRef))
      errors.push("decision.model_ref.unknown");
    if (decision.kind === "set_profile_model" && !modelRefs.has(decision.modelRef))
      errors.push("decision.profile_ref.unknown");
  }
  const ownership = new Map<string, "shared" | "owner">();
  for (const decision of decisions)
    if (decision.kind === "set_model_ownership")
      ownership.set(decision.modelRef, decision.ownershipPolicy);
  for (const decision of decisions) {
    if (decision.kind === "set_profile_model" && ownership.get(decision.modelRef) === "owner")
      errors.push("decision.profile_owner");
  }
  return [...new Set(errors)];
}

/** Fusionne des décisions par cible : une nouvelle décision confirmée remplace
 * la décision précédente de même cible (jamais de doublon dans le résultat). */
export function mergeProjectDecisions(
  base: readonly ProjectDecision[],
  additions: readonly ProjectDecision[],
): ProjectDecisionResult {
  const parsedAdditions = parseProjectDecisionList(additions);
  if (!parsedAdditions.ok) return parsedAdditions;
  const byTarget = new Map<string, ProjectDecision>();
  for (const decision of base) byTarget.set(decisionTargetKey(decision), decision);
  for (const decision of parsedAdditions.value) byTarget.set(decisionTargetKey(decision), decision);
  return { ok: true, value: [...byTarget.values()] };
}

/** Ajoute la décision d'identification déduite des critères d'un nouveau
 * cadrage. Une décision existante ne peut jamais être écrasée silencieusement
 * par une valeur de critère contradictoire. */
export function materializeIdentificationDecisions(
  baseCriteria: CatalogCriteria,
  decisions: readonly ProjectDecision[],
): ProjectDecisionResult {
  const sameSurface = decisions.find(
    (entry): entry is Extract<ProjectDecision, { kind: "set_identification_mode" }> =>
      entry.kind === "set_identification_mode" && entry.surface === baseCriteria.surface,
  );
  if (sameSurface !== undefined) {
    if (sameSurface.identificationMode !== baseCriteria.identificationMode)
      return { ok: false, errors: ["framing.criteria.identificationMode"] };
    return { ok: true, value: [...decisions] };
  }
  return {
    ok: true,
    value: [
      ...decisions,
      {
        kind: "set_identification_mode",
        surface: baseCriteria.surface,
        identificationMode: baseCriteria.identificationMode,
      },
    ],
  };
}

const hasOwner = (ownership: ReadonlyMap<string, "shared" | "owner">): boolean =>
  [...ownership.values()].includes("owner");

/** État canonique des décisions : `criteria`, identification, propriété,
 * inscription et profil sont toujours dérivés des décisions structurées.
 * Les erreurs de dépendance sont centralisées ici (source unique). */
export function resolveProjectDecisionState(
  baseCriteria: CatalogCriteria,
  decisions: readonly ProjectDecision[],
  resourceIntents: readonly ProjectResourceIntent[],
  options: { legacyCriteriaFallback?: boolean } = {},
): ProjectDecisionState {
  const ownership = new Map<string, "shared" | "owner">();
  for (const decision of decisions)
    if (decision.kind === "set_model_ownership")
      ownership.set(decision.modelRef, decision.ownershipPolicy);
  const registration =
    decisions.find(
      (entry): entry is Extract<ProjectDecision, { kind: "set_registration_policy" }> =>
        entry.kind === "set_registration_policy",
    ) ?? null;
  const profile =
    decisions.find(
      (entry): entry is Extract<ProjectDecision, { kind: "set_profile_model" }> =>
        entry.kind === "set_profile_model",
    ) ?? null;
  const identificationFor = (surface: "page" | "widget"): TemplateIdentificationMode => {
    const decision = decisions.find(
      (entry): entry is Extract<ProjectDecision, { kind: "set_identification_mode" }> =>
        entry.kind === "set_identification_mode" && entry.surface === surface,
    );
    if (decision !== undefined) return decision.identificationMode;
    if (options.legacyCriteriaFallback === true && baseCriteria.surface === surface)
      return baseCriteria.identificationMode;
    return "anonymous";
  };
  const pageIdentification = identificationFor("page");
  const widgetIdentification = identificationFor("widget");
  const criteria: CatalogCriteria = { ...baseCriteria, identificationMode: pageIdentification };
  const errors: string[] = validateDecisionsAgainstIntents(decisions, resourceIntents);
  const modelIntents = resourceIntents.filter((intent) => intent.kind === "model");
  const missingOwnership = modelIntents
    .filter((intent) => !ownership.has(intent.ref))
    .map((intent) => intent.ref);
  for (const _ref of missingOwnership) errors.push("decision.ownership_missing");
  if (profile !== null) {
    const policy = ownership.get(profile.modelRef);
    if (policy !== undefined && policy !== "shared") errors.push("decision.profile_owner");
    if (policy !== "shared") errors.push("decision.profile_not_shared");
  }
  const ownerPresent = hasOwner(ownership);
  if (ownerPresent && pageIdentification !== "registered")
    errors.push("decision.owner_requires_registered_page");
  const registeredRequired = ownerPresent || pageIdentification === "registered";
  if (registeredRequired && registration === null) errors.push("decision.registration_missing");
  if (registeredRequired && profile === null) errors.push("decision.profile_missing");
  const uniqueErrors = [...new Set(errors)];
  const actions: ProjectDecisionAction[] = [];
  const action = (entry: ProjectDecisionAction): void => {
    if (!actions.some((item) => JSON.stringify(item) === JSON.stringify(entry)))
      actions.push(entry);
  };
  if (missingOwnership.length > 0)
    for (const ref of missingOwnership)
      action({ code: "decision.set_model_ownership", parameter: ref, value: "shared" });
  for (const error of uniqueErrors) {
    switch (error) {
      case "decision.owner_requires_registered_page":
        action({
          code: "decision.set_identification_mode",
          parameter: "page",
          value: "registered",
        });
        action({ code: "decision.set_model_ownership", value: "shared" });
        break;
      case "decision.registration_missing":
        action({ code: "decision.set_registration_policy" });
        break;
      case "decision.profile_missing":
        action({ code: "decision.set_profile_model" });
        break;
      case "decision.profile_owner":
      case "decision.profile_not_shared":
        if (profile !== null)
          action({
            code: "decision.set_model_ownership",
            parameter: profile.modelRef,
            value: "shared",
          });
        break;
      case "decision.conflict":
        action({ code: "decision.resolve_conflict" });
        break;
      case "decision.model_ref.unknown":
      case "decision.profile_ref.unknown":
        action({ code: "decision.declare_resource" });
        break;
    }
  }
  return {
    criteria,
    pageIdentification,
    widgetIdentification,
    ownership,
    registration,
    profile,
    errors: uniqueErrors,
    actions,
  };
}

/** Adaptateur de lecture (compatibilité legacy) : délègue au résolveur canonique. */
export function effectiveCriteria(
  baseCriteria: CatalogCriteria,
  decisions: readonly ProjectDecision[],
): CatalogCriteria {
  return resolveProjectDecisionState(baseCriteria, decisions, [], {
    legacyCriteriaFallback: true,
  }).criteria;
}

/** Adaptateur de lecture (compatibilité legacy) : délègue au résolveur canonique. */
export function channelIdentificationMode(
  baseCriteria: CatalogCriteria,
  decisions: readonly ProjectDecision[],
  surface: "page" | "widget",
): TemplateIdentificationMode {
  const state = resolveProjectDecisionState(baseCriteria, decisions, [], {
    legacyCriteriaFallback: true,
  });
  return surface === "page" ? state.pageIdentification : state.widgetIdentification;
}

/** Wrapper unique : aucune règle dupliquée hors `resolveProjectDecisionState`. */
export function confirmationDecisionErrors(
  decisions: readonly ProjectDecision[],
  resourceIntents: readonly ProjectResourceIntent[],
  baseCriteria: CatalogCriteria,
): string[] {
  return [
    ...resolveProjectDecisionState(baseCriteria, decisions, resourceIntents, {
      legacyCriteriaFallback: true,
    }).errors,
  ];
}

export function parseProjectResourceIntent(raw: unknown): ProjectResourceIntent | null {
  if (
    !isRecord(raw) ||
    Object.keys(raw).some((key) => !["ref", "kind", "label", "description"].includes(key)) ||
    typeof raw.ref !== "string" ||
    !REF.test(raw.ref) ||
    !(PROJECT_RESOURCE_INTENT_KINDS as readonly unknown[]).includes(raw.kind) ||
    typeof raw.label !== "string" ||
    raw.label.trim() === "" ||
    raw.label.length > 160 ||
    (raw.description !== undefined &&
      (typeof raw.description !== "string" || raw.description.length > 400))
  )
    return null;
  return {
    ref: raw.ref,
    kind: raw.kind as ProjectResourceIntentKind,
    label: raw.label.trim(),
    ...(raw.description === undefined ? {} : { description: raw.description }),
  };
}

export function parseProjectResourceIntents(raw: unknown):
  | {
      ok: true;
      value: ProjectResourceIntent[];
    }
  | { ok: false; errors: string[] } {
  if (!Array.isArray(raw) || raw.length > 20)
    return { ok: false, errors: ["resourceIntents.list"] };
  const intents: ProjectResourceIntent[] = [];
  const refs = new Set<string>();
  for (const item of raw) {
    const intent = parseProjectResourceIntent(item);
    if (intent === null || refs.has(intent.ref))
      return { ok: false, errors: ["resourceIntents.item"] };
    refs.add(intent.ref);
    intents.push(intent);
  }
  return { ok: true, value: intents };
}

export function parseStructuredQuestionOptions(
  raw: unknown,
  resourceIntents: readonly ProjectResourceIntent[],
  framingDecisions: readonly ProjectDecision[],
  baseCriteria?: CatalogCriteria,
):
  | {
      ok: true;
      value: { id: string; label: string; decisions: ProjectDecision[] }[];
    }
  | { ok: false; errors: string[] } {
  if (!Array.isArray(raw) || raw.length > 8) return { ok: false, errors: ["question.options"] };
  const options: { id: string; label: string; decisions: ProjectDecision[] }[] = [];
  const ids = new Set<string>();
  for (const item of raw) {
    if (
      !isRecord(item) ||
      !Object.keys(item).every((key) => ["id", "label", "decisions"].includes(key)) ||
      !Object.hasOwn(item, "id") ||
      !Object.hasOwn(item, "label") ||
      !Object.hasOwn(item, "decisions") ||
      typeof item.id !== "string" ||
      !ID.test(item.id) ||
      ids.has(item.id) ||
      typeof item.label !== "string" ||
      item.label.trim() === "" ||
      item.label.length > 160
    )
      return { ok: false, errors: ["question.option.invalid"] };
    const parsed = parseProjectDecisionList(item.decisions);
    if (!parsed.ok) return { ok: false, errors: ["question.option.decisions"] };
    const errors = validateDecisionsAgainstIntents(parsed.value, resourceIntents);
    if (errors.length > 0) return { ok: false, errors: ["question.option.decisions"] };
    const merged = mergeProjectDecisions(framingDecisions, parsed.value);
    if (!merged.ok) return { ok: false, errors: ["question.option.contradiction"] };
    const dependencyErrors =
      baseCriteria === undefined
        ? validateDecisionsAgainstIntents(merged.value, resourceIntents)
        : resolveProjectDecisionState(baseCriteria, merged.value, resourceIntents, {
            legacyCriteriaFallback: false,
          }).errors;
    if (dependencyErrors.length > 0)
      return { ok: false, errors: ["question.option.contradiction"] };
    ids.add(item.id);
    options.push({
      id: item.id,
      label: item.label.trim(),
      decisions: parsed.value,
    });
  }
  return { ok: true, value: options };
}
