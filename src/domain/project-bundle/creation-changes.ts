import { canonicalBundleJson } from "@/application/use-cases/chatbot-bundle/inspect-structural-dependencies";
import type { ProjectFramingDraft } from "./brief-framing";
import { decisionTargetKey, resourceIntentKey } from "./creation-decisions";

export type ProjectFramingChange = Readonly<{
  kind:
    | "brief"
    | "orientations"
    | "intentions"
    | "assumptions"
    | "feasibility"
    | "resource_intent"
    | "decision"
    | "criteria"
    | "question"
    | "unsupported_promise";
  path: string;
  action: "added" | "updated" | "removed";
  before?: unknown;
  after?: unknown;
  previouslyConfirmed?: true;
}>;

const same = (left: unknown, right: unknown): boolean =>
  canonicalBundleJson(left) === canonicalBundleJson(right);

/** Diff déterministe entre deux propositions de cadrage. Il rend explicites
 * toute évolution d'un besoin, d'une ressource, d'un critère ou d'une décision
 * afin qu'une nouvelle révision proposée soit présentée puis reconfirmée. */
export function projectFramingChanges(
  before: ProjectFramingDraft,
  after: ProjectFramingDraft,
  previouslyConfirmed: boolean,
): ProjectFramingChange[] {
  const changes: ProjectFramingChange[] = [];
  const push = (
    kind: ProjectFramingChange["kind"],
    path: string,
    action: ProjectFramingChange["action"],
    previous?: unknown,
    next?: unknown,
  ): void => {
    changes.push({
      kind,
      path,
      action,
      ...(action === "added" ? {} : { before: previous }),
      ...(action === "removed" ? {} : { after: next }),
      ...(previouslyConfirmed ? { previouslyConfirmed: true as const } : {}),
    });
  };
  const field = (
    kind: ProjectFramingChange["kind"],
    path: string,
    previous: unknown,
    next: unknown,
  ): void => {
    if (!same(previous, next)) push(kind, path, "updated", previous, next);
  };

  for (const key of ["name", "objective", "audience", "orientation"] as const)
    field("brief", `brief.${key}`, before.brief[key], after.brief[key]);
  field(
    "brief",
    "brief.requestedCapabilities",
    before.brief.requestedCapabilities,
    after.brief.requestedCapabilities,
  );
  field(
    "brief",
    "brief.existingResourceRefs",
    before.brief.existingResourceRefs,
    after.brief.existingResourceRefs,
  );
  field(
    "brief",
    "brief.preferredTemplate",
    before.brief.preferredTemplate,
    after.brief.preferredTemplate,
  );

  field(
    "orientations",
    "framing.orientations",
    before.framing.orientations,
    after.framing.orientations,
  );
  field("intentions", "framing.intentions", before.framing.intentions, after.framing.intentions);
  field(
    "assumptions",
    "framing.assumptions",
    before.framing.assumptions,
    after.framing.assumptions,
  );
  field(
    "feasibility",
    "framing.feasibility",
    before.framing.feasibility,
    after.framing.feasibility,
  );
  field(
    "unsupported_promise",
    "framing.unsupportedPromises",
    before.framing.unsupportedPromises,
    after.framing.unsupportedPromises,
  );

  const previousIntents = new Map(
    before.framing.resourceIntents.map((intent) => [resourceIntentKey(intent), intent]),
  );
  const nextIntents = new Map(
    after.framing.resourceIntents.map((intent) => [resourceIntentKey(intent), intent]),
  );
  for (const [key, previous] of previousIntents) {
    const next = nextIntents.get(key);
    if (next === undefined)
      push("resource_intent", `framing.resourceIntents.${key}`, "removed", previous);
    else if (!same(previous, next))
      push("resource_intent", `framing.resourceIntents.${key}`, "updated", previous, next);
  }
  for (const [key, next] of nextIntents)
    if (!previousIntents.has(key))
      push("resource_intent", `framing.resourceIntents.${key}`, "added", undefined, next);

  const previousDecisions = new Map(
    before.framing.decisions.map((decision) => [decisionTargetKey(decision), decision]),
  );
  const nextDecisions = new Map(
    after.framing.decisions.map((decision) => [decisionTargetKey(decision), decision]),
  );
  for (const [key, previous] of previousDecisions) {
    const next = nextDecisions.get(key);
    if (next === undefined) push("decision", `framing.decisions.${key}`, "removed", previous);
    else if (!same(previous, next))
      push("decision", `framing.decisions.${key}`, "updated", previous, next);
  }
  for (const [key, next] of nextDecisions)
    if (!previousDecisions.has(key))
      push("decision", `framing.decisions.${key}`, "added", undefined, next);

  for (const key of [
    "surface",
    "identificationMode",
    "requiredCapabilities",
    "requiredContracts",
    "requiredParams",
  ] as const)
    field(
      "criteria",
      `framing.criteria.${key}`,
      before.framing.criteria[key],
      after.framing.criteria[key],
    );

  const previousQuestions = new Map(
    before.framing.openQuestions.map((question) => [question.id, question]),
  );
  const nextQuestions = new Map(
    after.framing.openQuestions.map((question) => [question.id, question]),
  );
  for (const [id, previous] of previousQuestions) {
    const next = nextQuestions.get(id);
    if (next === undefined) push("question", `framing.openQuestions.${id}`, "removed", previous);
    else if (!same(previous, next))
      push("question", `framing.openQuestions.${id}`, "updated", previous, next);
  }
  for (const [id, next] of nextQuestions)
    if (!previousQuestions.has(id))
      push("question", `framing.openQuestions.${id}`, "added", undefined, next);

  return changes;
}
