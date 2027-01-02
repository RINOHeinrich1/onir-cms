import type { ProjectFramingResult } from "./brief-framing";
import type { ProjectSpec } from "./contracts";
import { type ProjectDecision, resolveProjectDecisionState } from "./creation-decisions";

export type DecisionSpecMismatchCode =
  | "decision_spec_identification_mismatch"
  | "decision_spec_registration_mismatch"
  | "decision_spec_profile_mismatch"
  | "decision_spec_ownership_mismatch"
  | "decision_spec_profile_not_shared";

export type DecisionSpecMismatch = Readonly<{
  code: DecisionSpecMismatchCode;
  path: string;
}>;

/** Vérifie la parité entre les décisions structurées et la configuration
 * réellement assemblée dans le ProjectSpec. Aucune décision absente en legacy
 * ne produit de faux écart : seules les décisions explicites sont comparées. */
export function decisionSpecMismatches(
  spec: ProjectSpec,
  framing: ProjectFramingResult,
  aliasToKey?: ReadonlyMap<string, string>,
): DecisionSpecMismatch[] {
  const decisions = framing.framing.decisions;
  const state = resolveProjectDecisionState(
    framing.framing.criteria,
    decisions,
    framing.framing.resourceIntents,
    { legacyCriteriaFallback: true },
  );
  const mismatches: DecisionSpecMismatch[] = [];
  const push = (code: DecisionSpecMismatchCode, path: string): void => {
    if (!mismatches.some((entry) => entry.code === code && entry.path === path))
      mismatches.push({ code, path });
  };
  const modelFor = (ref: string) => {
    const mapped = aliasToKey?.get(ref) ?? ref;
    return spec.dependencies.models.find(
      (model) =>
        model.ref === mapped ||
        model.definition.key === mapped ||
        model.ref === ref ||
        model.definition.key === ref,
    );
  };
  const identificationDecision = (
    surface: "page" | "widget",
  ): Extract<ProjectDecision, { kind: "set_identification_mode" }> | undefined =>
    decisions.find(
      (entry): entry is Extract<ProjectDecision, { kind: "set_identification_mode" }> =>
        entry.kind === "set_identification_mode" && entry.surface === surface,
    );
  for (const surface of ["page", "widget"] as const) {
    const decision = identificationDecision(surface);
    if (decision === undefined) continue;
    if (spec.project.channels[surface].identificationMode !== decision.identificationMode)
      push(
        "decision_spec_identification_mismatch",
        `/project/channels/${surface}/identificationMode`,
      );
  }
  const registrationDecision = state.registration;
  const profileDecision = state.profile;
  const ownerModel = [...state.ownership.values()].includes("owner");
  const registeredRequired = ownerModel || state.pageIdentification === "registered";
  if (registrationDecision !== null) {
    const registration = spec.project.registration;
    if (
      registration.kind !== "explicit" ||
      registration.approvalRequired !== registrationDecision.approvalRequired ||
      registration.twoFactorRequired !== registrationDecision.twoFactorRequired
    )
      push("decision_spec_registration_mismatch", "/project/registration");
  } else if (registeredRequired) {
    push("decision_spec_registration_mismatch", "/project/registration");
  }
  const registrationPolicy =
    spec.project.registration.kind === "explicit" ? spec.project.registration : null;
  if (profileDecision !== null) {
    const target = modelFor(profileDecision.modelRef);
    const expectedRef =
      target?.definition.key ??
      aliasToKey?.get(profileDecision.modelRef) ??
      profileDecision.modelRef;
    if ((registrationPolicy?.profileModelRef ?? null) !== expectedRef)
      push("decision_spec_profile_mismatch", "/project/registration/profileModelRef");
  }
  const profileRef = registrationPolicy?.profileModelRef ?? null;
  if (profileRef !== null) {
    const profileModel = spec.dependencies.models.find(
      (model) => model.definition.key === profileRef || model.ref === profileRef,
    );
    if (profileModel === undefined || profileModel.ownershipPolicy !== "shared")
      push("decision_spec_profile_not_shared", "/project/registration/profileModelRef");
  }
  const refs = new Set<string>([
    ...state.ownership.keys(),
    ...framing.framing.resourceIntents
      .filter((intent) => intent.kind === "model")
      .map((intent) => intent.ref),
  ]);
  for (const ref of [...refs].sort()) {
    const policy = state.ownership.get(ref);
    if (policy === undefined) continue;
    const model = modelFor(ref);
    if (model === undefined || model.ownershipPolicy !== policy)
      push("decision_spec_ownership_mismatch", `/dependencies/models/${ref}/ownershipPolicy`);
  }
  return mismatches.sort(
    (left, right) => left.code.localeCompare(right.code) || left.path.localeCompare(right.path),
  );
}
