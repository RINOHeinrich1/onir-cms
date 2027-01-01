import { describe, expect, it } from "vitest";
import {
  boundedRepairExcerpt,
  buildFailureAnalysis,
  defaultDiagnostic,
  failureAnalysisFromCode,
  type RepairAttemptLog,
  repairPromptContext,
  restoreAttemptFromFailure,
} from "@/domain/project-ai-repair";

describe("socle d'autocorrection des phases IA", () => {
  it("produit un diagnostic déterministe exploitable et borné", () => {
    const diagnostic = defaultDiagnostic("generation_draft", [
      { code: "models.definition", path: "models.definition" },
    ]);
    expect(diagnostic.category).toBe("generation_draft");
    expect(diagnostic.retryable).toBe(true);
    expect(diagnostic.mustDo.length).toBeGreaterThan(0);
    expect(diagnostic.mustNotDo.length).toBeGreaterThan(0);
    expect(diagnostic.errors[0]).toEqual({
      code: "models.definition",
      path: "models.definition",
    });
    expect(boundedRepairExcerpt("x".repeat(20_000), 120)).toHaveLength(121);
  });

  it("injecte brouillon précédent, erreurs, diagnostic et guidage de réessai", () => {
    const diagnostic = defaultDiagnostic("generation_resources", [
      { code: "resource.unknown", path: "models.0" },
    ]);
    const context = repairPromptContext({
      previousDraft: '{"models":[]}',
      errors: diagnostic.errors,
      diagnostic,
      retryGuidance: { mustDoOnRetry: ["utiliser les références autorisées"] },
    });
    expect(context).toMatchObject({
      previousDraft: '{"models":[]}',
      diagnostic: {
        category: "generation_resources",
        mustDo: diagnostic.mustDo,
        lockedPaths: [],
      },
      retryGuidance: { mustDoOnRetry: ["utiliser les références autorisées"] },
    });
  });

  it("agrège l'analyse d'échec finale des tentatives", () => {
    const attempts: RepairAttemptLog[] = [
      {
        attempt: 1,
        stage: "generation_json",
        errors: [{ code: "invalid_json", path: "$" }],
        diagnostic: defaultDiagnostic("generation_json", [{ code: "invalid_json", path: "$" }]),
        durationMs: 12,
        tokens: 10,
        outputHash: null,
        outputExcerpt: "not json",
      },
      {
        attempt: 2,
        stage: "generation_draft",
        errors: [{ code: "models.definition", path: "models.definition" }],
        diagnostic: defaultDiagnostic("generation_draft", [
          { code: "models.definition", path: "models.definition" },
        ]),
        durationMs: 15,
        tokens: 12,
        outputHash: null,
        outputExcerpt: "{}",
      },
    ];
    const analysis = buildFailureAnalysis(attempts, true);
    expect(analysis.summary).toContain("2 tentative(s)");
    expect(analysis.rootCauses).toHaveLength(2);
    expect(analysis.attemptedFixes).toEqual([
      "Tentative 1 (generation_json)",
      "Tentative 2 (generation_draft)",
    ]);
    expect(analysis.retryable).toBe(true);
    expect(analysis.mustDoOnRetry.length).toBeGreaterThan(0);
  });
  it("reconstruit une guidance exploitable pour un ancien échec sans analyse", () => {
    const analysis = failureAnalysisFromCode("generation_draft:models.definition", []);
    expect(analysis.retryable).toBe(true);
    expect(analysis.rootCauses[0]?.cause).toContain("brouillon ProjectSpec");
    expect(analysis.mustDoOnRetry.length).toBeGreaterThan(0);
    const attempt = restoreAttemptFromFailure("generation_draft:models.definition", [], null);
    expect(attempt.stage).toBe("generation_draft");
    expect(attempt.errors).toEqual([{ code: "models.definition", path: "models.definition" }]);
    expect(attempt.diagnostic.mustDo.length).toBeGreaterThan(0);
  });
  it("préserve une analyse d'erreur interne générique traçable", () => {
    const analysis = failureAnalysisFromCode("generation_internal_error", []);
    expect(analysis.rootCauses[0]?.category).toBe("internal_error");
    expect(analysis.remainingBlockers.some((entry) => entry.startsWith("internal_error"))).toBe(
      true,
    );
    expect(analysis.mustDoOnRetry.join(" ")).toContain("Réessayer");
  });

  it("propage les causes structurées et garde la lecture des anciens diagnostics", () => {
    const errors = [
      {
        code: "source_model_dependent",
        path: "/sources/0",
        ref: "formations",
        kind: "root" as const,
        cause: "status_default_missing",
      },
      {
        code: "ficheBinding_model_dependent",
        path: "/ficheBindings/0",
        ref: "formations",
        kind: "dependent" as const,
        cause: "status_default_missing",
      },
    ];
    const diagnostic = defaultDiagnostic("generation_draft", errors);
    expect(diagnostic.activeCauses).toEqual([
      expect.objectContaining({
        path: "/sources/0",
        ref: "formations",
        cause: "status_default_missing",
      }),
    ]);
    expect(diagnostic.mustDo.join(" ")).toContain("/sources/0");
    const context = repairPromptContext({
      previousDraft: "{}",
      errors: diagnostic.errors,
      diagnostic,
    });
    expect(context.errors).toHaveLength(2);
    expect(context.diagnostic.activeCauses?.[0]?.cause).toBe("status_default_missing");
    // Ancien format : erreur simple sans champ étendu.
    const legacy = restoreAttemptFromFailure("generation_draft:models.definition", [], null);
    expect(legacy.errors).toEqual([{ code: "models.definition", path: "models.definition" }]);
    expect(legacy.diagnostic.mustDo.length).toBeGreaterThan(0);
  });
});
