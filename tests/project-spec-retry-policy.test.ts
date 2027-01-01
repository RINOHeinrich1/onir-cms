import { describe, expect, it } from "vitest";
import {
  projectAiAttemptCaps,
  resolveProjectAiExecutionLimits,
} from "@/domain/project-ai-execution";
import {
  decideProjectSpecRetry,
  resolveCompositionAttemptBudget,
} from "@/domain/project-bundle/spec-retry-policy";

const base = {
  jsonValid: true,
  remainingAttempts: 2,
};

describe("F7 · politique d'arrêt et de réparation", () => {
  it("accepte un JSON valide avec fin normale, même au plafond", () => {
    expect(
      decideProjectSpecRetry({ ...base, providerFinishReason: "stop", atTokenCap: true }).verdict,
    ).toBe("accept");
  });

  it("arrête sur motif de longueur explicite sans répétition intégrale", () => {
    const decision = decideProjectSpecRetry({
      ...base,
      jsonValid: false,
      providerFinishReason: "length",
    });
    expect(decision).toMatchObject({
      verdict: "stop_truncated",
      automaticRetry: false,
      reason: "provider_finish_length",
      nextAction: "regenerate_compact",
    });
    expect(
      decideProjectSpecRetry({
        ...base,
        jsonValid: false,
        providerFinishReason: "length",
        candidateExists: true,
      }).nextAction,
    ).toBe("none");
  });

  it("signale une troncature possible au plafond sans motif", () => {
    const decision = decideProjectSpecRetry({
      ...base,
      jsonValid: false,
      atTokenCap: true,
      providerFinishReason: null,
    });
    expect(decision).toMatchObject({
      verdict: "uncertain",
      automaticRetry: false,
      reason: "possible_truncation_no_finish_reason",
    });
  });

  it("arrête après une correction sans progrès (même cause)", () => {
    const decision = decideProjectSpecRetry({
      ...base,
      rootCauseFingerprint: "same",
      previousRootCauseFingerprint: "same",
      progress: false,
      target: "/models/0/statuses",
      candidateExists: true,
    });
    expect(decision).toMatchObject({
      verdict: "stop_no_progress",
      automaticRetry: false,
      reason: "identical_root_cause_after_correction",
    });
  });

  it("n'appelle jamais l'IA pour permission, révision périmée, sélection ou quota", () => {
    for (const extra of [
      { permissionDenied: true },
      { revisionStale: true },
      { selectionMissing: true },
      { needsConfirmation: true },
    ]) {
      const decision = decideProjectSpecRetry({ ...base, ...extra, rootCauseFingerprint: "x" });
      expect(decision.automaticRetry).toBe(false);
      expect(["needs_user", "stop_budget"]).toContain(decision.verdict);
    }
    const quota = decideProjectSpecRetry({ ...base, quotaExceeded: true });
    expect(quota).toMatchObject({ verdict: "stop_budget", automaticRetry: false });
  });

  it("distingue un débit inconnu de zéro et n'envoie aucun renvoi", () => {
    const decision = decideProjectSpecRetry({ ...base, debitUncertain: true });
    expect(decision).toMatchObject({
      verdict: "uncertain",
      automaticRetry: false,
      nextAction: "review_usage",
    });
    expect(decision.reason).not.toBe("zero_cost");
  });

  it("progresse vers une réparation ciblée quand la cause est localisable", () => {
    expect(
      decideProjectSpecRetry({
        ...base,
        rootCauseFingerprint: "status",
        previousRootCauseFingerprint: "other",
        progress: true,
        target: "/models/0/statuses",
      }),
    ).toMatchObject({
      verdict: "repair_component",
      automaticRetry: true,
      nextAction: "repair_component",
    });
  });

  it.each(["brief", "answer", "spec"])(
    "ADR-0203 — seuls les cycles serveur de création ignorent les compteurs cumulés (%s)",
    (suffix) => {
      const phase = "project_creation." + suffix;
      const limits = resolveProjectAiExecutionLimits();
      const standard = { maxAttemptsPerSession: 12, maxAttemptsPerPhase: 4 };
      expect(projectAiAttemptCaps(limits, phase, "creation_run")).toEqual({
        maxAttemptsPerSession: null,
        maxAttemptsPerPhase: null,
      });
      expect(projectAiAttemptCaps(limits, phase)).toEqual(standard);
      expect(projectAiAttemptCaps(limits, "project_creation.plan", "creation_run")).toEqual(
        standard,
      );
    },
  );

  it.each([3, 5, 8])("ADR-0204 — conserve %i essais dans un cycle manuel", (requested) => {
    const budget = resolveCompositionAttemptBudget({ requested });
    expect(budget.maxAttempts).toBe(requested);
    expect(budget.maxOutputTokens).toBe(12_000);
    expect(budget.outputTokensExplicitlyCapped).toBe(false);
  });

  it("préserve une borne serveur explicite du cycle et les plafonds de sortie", () => {
    const capped = resolveCompositionAttemptBudget({
      requested: 5,
      limits: { phases: { "project_creation.spec": { maxAttempts: 2, maxOutputTokens: 6000 } } },
    });
    expect(capped.maxAttempts).toBe(2);
    expect(capped.maxOutputTokens).toBe(6000);
    expect(capped.outputTokensExplicitlyCapped).toBe(true);
    expect(
      resolveCompositionAttemptBudget({
        requested: 3,
        limits: { defaultPhase: { maxOutputTokens: 4000 } },
      }).maxOutputTokens,
    ).toBe(4000);
  });
});
