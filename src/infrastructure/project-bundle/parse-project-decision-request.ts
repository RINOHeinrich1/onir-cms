import { BUNDLE_LIMITS } from "@/application/use-cases/chatbot-bundle/validate-bundle";
import type { ProjectDiagnostic } from "@/domain/project-bundle/contracts";
import {
  PROJECT_DECISION_ACTIONS,
  type ProjectDecisionAction,
  type ProjectDecisionChoice,
} from "@/domain/project-bundle/decision-draft";

const MAX_CHOICES = 10000;
const digest = /^sha256:[a-f0-9]{64}$/;
const actions = new Set<string>(PROJECT_DECISION_ACTIONS);
const unsafe = new Set(["__proto__", "constructor", "prototype"]);
type ObjectValue = Record<string, unknown>;
const object = (v: unknown): v is ObjectValue =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const keys = (v: ObjectValue, allowed: readonly string[]) =>
  Object.keys(v).every((key) => allowed.includes(key));
export type ProjectDecisionRequest = {
  bundleText: string;
  basisHash?: string;
  choices: readonly ProjectDecisionChoice[];
};
export type ProjectFinalRequest = ProjectDecisionRequest & { confirmPlanHash?: string };
type Result =
  | { ok: true; input: ProjectDecisionRequest }
  | { ok: false; issues: readonly ProjectDiagnostic[] };
const fail = (code: string, path = ""): Extract<Result, { ok: false }> => ({
  ok: false,
  issues: [{ code, path }],
});

/** Strict, bounded envelope. The bundle is then parsed by the existing B1
 * parser, including full schema and graph validation. No target IDs, secret
 * values, preview, arbitrary operation or authority properties are accepted. */
export function parseProjectDecisionRequest(text: string): Result {
  return parseEnvelope(text, false);
}

export function parseProjectFinalRequest(
  text: string,
): { ok: true; input: ProjectFinalRequest } | { ok: false; issues: readonly ProjectDiagnostic[] } {
  return parseEnvelope(text, true);
}

function parseEnvelope(
  text: string,
  final: boolean,
): { ok: true; input: ProjectFinalRequest } | { ok: false; issues: readonly ProjectDiagnostic[] } {
  if (
    text.length > BUNDLE_LIMITS.bytes ||
    new TextEncoder().encode(text).length > BUNDLE_LIMITS.bytes
  )
    return fail("decision_request_too_large");
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return fail("invalid_json");
  }
  if (
    !object(raw) ||
    !keys(
      raw,
      final
        ? ["bundle", "basisHash", "choices", "confirmPlanHash"]
        : ["bundle", "basisHash", "choices"],
    ) ||
    !object(raw.bundle) ||
    !Array.isArray(raw.choices) ||
    raw.choices.length > MAX_CHOICES
  )
    return fail("decision_request_invalid");
  if (
    Object.hasOwn(raw, "basisHash") &&
    (typeof raw.basisHash !== "string" || !digest.test(raw.basisHash))
  )
    return fail("decision_basis_invalid", "/basisHash");
  if (raw.choices.length > 0 && !Object.hasOwn(raw, "basisHash"))
    return fail("decision_basis_required", "/basisHash");
  if (
    Object.hasOwn(raw, "confirmPlanHash") &&
    (typeof raw.confirmPlanHash !== "string" ||
      !digest.test(raw.confirmPlanHash) ||
      typeof raw.basisHash !== "string")
  )
    return fail("project_confirmation_invalid", "/confirmPlanHash");
  const choices: ProjectDecisionChoice[] = [];
  const seen = new Set<string>();
  for (const [i, item] of raw.choices.entries()) {
    if (
      !object(item) ||
      !keys(item, ["key", "action"]) ||
      typeof item.key !== "string" ||
      !digest.test(item.key) ||
      typeof item.action !== "string" ||
      !actions.has(item.action)
    )
      return fail("decision_choice_invalid", `/choices/${i}`);
    if (seen.has(item.key)) return fail("decision_choice_duplicate", `/choices/${i}`);
    seen.add(item.key);
    choices.push({ key: item.key, action: item.action as ProjectDecisionAction });
  }
  // The actual portable parser enforces the same complexity limits. Check
  // before serializing nested untrusted input to avoid recursion/overflow.
  const stack = [{ value: raw.bundle as unknown, depth: 0 }];
  let nodes = 0;
  while (stack.length) {
    const current = stack.pop();
    if (!current) break;
    if (++nodes > BUNDLE_LIMITS.nodes || current.depth > BUNDLE_LIMITS.depth)
      return fail("bundle_complexity", "/bundle");
    if (typeof current.value === "number" && !Number.isFinite(current.value))
      return fail("invalid_number", "/bundle");
    if (object(current.value) || Array.isArray(current.value))
      for (const [key, value] of Object.entries(current.value)) {
        if (unsafe.has(key)) return fail("unsafe_key", "/bundle");
        stack.push({ value, depth: current.depth + 1 });
      }
  }
  return {
    ok: true,
    input: {
      bundleText: JSON.stringify(raw.bundle),
      ...(typeof raw.basisHash === "string" ? { basisHash: raw.basisHash } : {}),
      choices,
      ...(final && typeof raw.confirmPlanHash === "string"
        ? { confirmPlanHash: raw.confirmPlanHash }
        : {}),
    },
  };
}
