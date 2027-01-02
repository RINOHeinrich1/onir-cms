import { describe, expect, it } from "vitest";
import type { TemplateIdentificationMode } from "@/domain/entities/visual-template";
import { parseProjectFramingOutput } from "@/domain/project-bundle/brief-framing";
import {
  effectiveCriteria,
  materializeIdentificationDecisions,
  mergeProjectDecisions,
  type ProjectDecision,
  type ProjectResourceIntent,
  parseStructuredQuestionOptions,
  resolveProjectDecisionState,
} from "@/domain/project-bundle/creation-decisions";
import type { CatalogCriteria } from "@/domain/project-template-catalog";

const criteria = (overrides: Partial<CatalogCriteria> = {}): CatalogCriteria => ({
  surface: "page",
  identificationMode: "anonymous",
  requiredCapabilities: [],
  requiredContracts: [],
  ...overrides,
});

const modelIntent = (ref: string): ProjectResourceIntent => ({
  ref,
  kind: "model",
  label: ref,
});

const owner = (modelRef: string): ProjectDecision => ({
  kind: "set_model_ownership",
  modelRef,
  ownershipPolicy: "owner",
});
const shared = (modelRef: string): ProjectDecision => ({
  kind: "set_model_ownership",
  modelRef,
  ownershipPolicy: "shared",
});
const page = (identificationMode: TemplateIdentificationMode): ProjectDecision => ({
  kind: "set_identification_mode",
  surface: "page",
  identificationMode,
});
const registration = (): ProjectDecision => ({
  kind: "set_registration_policy",
  approvalRequired: true,
  twoFactorRequired: true,
});
const profile = (modelRef: string): ProjectDecision => ({ kind: "set_profile_model", modelRef });

describe("T1 — décisions structurées, source de vérité unique", () => {
  it("lecture legacy : décisions vides + critères anonymes restent valides", () => {
    const state = resolveProjectDecisionState(criteria(), [], [], {
      legacyCriteriaFallback: true,
    });
    expect(state.errors).toEqual([]);
    expect(state.pageIdentification).toBe("anonymous");
    expect(state.criteria.identificationMode).toBe("anonymous");
  });

  it("refuse une identification contradictoire sans écrasement silencieux", () => {
    const registered = page("registered" as never);
    const materialized = materializeIdentificationDecisions(criteria(), [registered]);
    expect(materialized).toEqual({
      ok: false,
      errors: ["framing.criteria.identificationMode"],
    });
    const state = resolveProjectDecisionState(criteria(), [registered], [], {
      legacyCriteriaFallback: false,
    });
    expect(state.pageIdentification).toBe("registered");
    expect(state.criteria.identificationMode).toBe("registered");
    const parsed = parseProjectFramingOutput(
      {
        brief: {
          briefVersion: 1,
          name: "Test",
          objective: "Tester la cohérence",
          audience: "Équipe",
          orientation: "website",
          requestedCapabilities: ["website"],
          existingResourceRefs: [],
        },
        framing: {
          orientations: ["website"],
          intentions: ["Vérifier"],
          assumptions: [],
          openQuestions: [],
          unsupportedPromises: [],
          feasibility: "supported",
          resourceIntents: [],
          decisions: [registered],
          criteria: criteria(),
        },
      },
      { resourceRefs: [], templates: [], contracts: [], params: [] },
    );
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.errors).toContain("framing.criteria.identificationMode");
  });

  it("détecte owner + page anonyme et protège registered/registration/profil", () => {
    const anonymousOwner = resolveProjectDecisionState(
      criteria(),
      [page("anonymous" as never), owner("demandes")],
      [modelIntent("demandes")],
    );
    expect(anonymousOwner.errors).toContain("decision.owner_requires_registered_page");

    const missingProtection = resolveProjectDecisionState(
      criteria(),
      [page("registered" as never), owner("demandes")],
      [modelIntent("demandes")],
    );
    expect(missingProtection.errors).toEqual(
      expect.arrayContaining(["decision.registration_missing", "decision.profile_missing"]),
    );

    const profileOwner = resolveProjectDecisionState(
      criteria(),
      [
        page("registered" as never),
        owner("demandes"),
        owner("profil"),
        registration(),
        profile("profil"),
      ],
      [modelIntent("demandes"), modelIntent("profil")],
    );
    expect(profileOwner.errors).toEqual(
      expect.arrayContaining(["decision.profile_owner", "decision.profile_not_shared"]),
    );

    const valid = resolveProjectDecisionState(
      criteria(),
      [
        page("registered" as never),
        owner("demandes"),
        shared("profil"),
        registration(),
        profile("profil"),
      ],
      [modelIntent("demandes"), modelIntent("profil")],
    );
    expect(valid.errors).toEqual([]);
  });

  it("remplace une identification par fusion tout en recalculant immédiatement owner", () => {
    const base: ProjectDecision[] = [
      page("registered" as never),
      owner("demandes"),
      shared("profil"),
      registration(),
      profile("profil"),
    ];
    const merged = mergeProjectDecisions(base, [page("anonymous" as never)]);
    expect(merged.ok).toBe(true);
    if (!merged.ok) return;
    const state = resolveProjectDecisionState(
      criteria({ identificationMode: "registered" }),
      merged.value,
      [modelIntent("demandes"), modelIntent("profil")],
      { legacyCriteriaFallback: false },
    );
    expect(state.pageIdentification).toBe("anonymous");
    expect(state.errors).toContain("decision.owner_requires_registered_page");
  });

  it("refuse une option structurée qui casse une dépendance", () => {
    const base: ProjectDecision[] = [
      page("registered" as never),
      owner("demandes"),
      shared("profil"),
      registration(),
      profile("profil"),
    ];
    const result = parseStructuredQuestionOptions(
      [
        {
          id: "anon",
          label: "Rendre public",
          decisions: [page("anonymous" as never)],
        },
      ],
      [modelIntent("demandes"), modelIntent("profil")],
      base,
      criteria({ identificationMode: "registered" }),
    );
    expect(result).toEqual({ ok: false, errors: ["question.option.contradiction"] });
  });

  it("ne mute jamais les tableaux d'entrée et délègue les adaptateurs au résolveur", () => {
    const decisions: ProjectDecision[] = [owner("demandes")];
    const snapshot = structuredClone(decisions);
    const additions: ProjectDecision[] = [page("registered" as never)];
    const merged = mergeProjectDecisions(decisions, additions);
    expect(decisions).toEqual(snapshot);
    expect(additions).toEqual([page("registered" as never)]);
    expect(merged.ok).toBe(true);
    const before = structuredClone(criteria());
    effectiveCriteria(criteria(), decisions);
    resolveProjectDecisionState(criteria(), decisions, [modelIntent("demandes")]);
    expect(criteria()).toEqual(before);
  });
});
