import { describe, expect, it } from "vitest";
import type { AiClient } from "@/application/ports/ai-client";
import type { BusinessViewExecutor } from "@/application/ports/business-view-executor";
import { generateBusinessView } from "@/application/use-cases/business-views/generate-business-view";
import type { BusinessViewCatalog } from "@/domain/business-views/catalog";
import type { BusinessViewPlan } from "@/domain/business-views/dsl";

const catalog: BusinessViewCatalog = {
  organizationId: "org-1",
  maxLimit: 1000,
  relations: [],
  models: [
    {
      modelId: "mdl",
      modelVersion: 1,
      label: "Produits",
      fields: [
        {
          alias: "nom",
          path: "nom",
          label: "Nom",
          type: "string",
          nullable: true,
          filterable: true,
          groupable: true,
          aggregatable: false,
        },
        {
          alias: "prix",
          path: "prix",
          label: "Prix",
          type: "number",
          nullable: true,
          filterable: true,
          groupable: false,
          aggregatable: true,
        },
      ],
    },
  ],
};

const plan: BusinessViewPlan = {
  dslVersion: 1,
  kind: "plan",
  testVariables: {},
  plan: {
    source: { modelId: "mdl" },
    select: [{ alias: "nom", expr: { kind: "field", field: "nom" } }],
    limit: 10,
  },
};

function aiQueue(responses: string[]): AiClient {
  return {
    complete: async () => {
      const next = responses.shift();
      if (next === undefined) throw new Error("AI queue empty");
      return next;
    },
  };
}

const okExecutor: BusinessViewExecutor = {
  execute: async () => ({
    executionId: "exec-1",
    status: "ok",
    executedAt: new Date().toISOString(),
    planHash: "p",
    sqlHash: "s",
    compilerVersion: "1.0.0",
    dslVersion: 1,
    parameters: {},
    columns: [{ key: "nom", type: "string" }],
    rows: [["iPhone"]],
    rowCount: 1,
    truncated: false,
    emptyResult: false,
    warnings: [],
  }),
};

const explanation = JSON.stringify({
  planSummary: "Lister les produits.",
  modelsUsed: [{ modelId: "mdl", label: "Produits", version: 1 }],
  columnsUsed: [{ field: "nom", label: "Nom", role: "colonne" }],
  selectionCriteria: [],
  testPerformed: { data: {}, executed: true, rowCount: 1, emptyResult: false },
  answersQuestion: true,
  confirmation: "Oui, le plan retourne les noms des produits.",
  whyItAnswers: "La requête sélectionne le champ nom du modèle Produits.",
  assumptions: [],
  limitations: [],
});

describe("Business Views — orchestration IA", () => {
  it("exécute automatiquement le test factice puis confirme et explique", async () => {
    let executed = false;
    const result = await generateBusinessView(
      {
        ai: aiQueue([JSON.stringify(plan), explanation]),
        executor: {
          execute: async (input) => {
            executed = true;
            expect(input.sql).toContain("FROM (SELECT * FROM fiches");
            return okExecutor.execute(input);
          },
        },
      },
      { organizationId: "org-1", question: "Lister les produits", catalog },
    );
    expect(executed).toBe(true);
    expect(result.ok).toBe(true);
    if (!result.ok || result.kind !== "plan") return;
    expect(result.explanation.answersQuestion).toBe(true);
    expect(result.execution.rows).toEqual([["iPhone"]]);
    expect(result.attempts).toBe(1);
  });

  it("retourne une clarification sans compiler ni exécuter", async () => {
    let called = false;
    const result = await generateBusinessView(
      {
        ai: aiQueue([
          JSON.stringify({
            dslVersion: 1,
            kind: "clarification",
            question: "Quelle période ?",
            reasons: ["période absente"],
          }),
        ]),
        executor: {
          execute: async () => {
            called = true;
            return okExecutor.execute({} as never);
          },
        },
      },
      { organizationId: "org-1", question: "Combien ?", catalog },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.kind).toBe("clarification");
    expect(called).toBe(false);
  });

  it("trace une erreur IA vide sans lever d'exception et garde le journal", async () => {
    let calls = 0;
    const result = await generateBusinessView(
      {
        ai: {
          complete: async () => {
            calls++;
            throw new Error("Réponse IA vide");
          },
        },
        executor: okExecutor,
      },
      { organizationId: "org-1", question: "Lister les produits", catalog, maxRepairs: 0 },
    );
    expect(calls).toBeGreaterThan(0);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors[0]?.code).toBe("AI_FAILED");
    expect(result.trace.length).toBeGreaterThan(0);
    expect(result.attemptLogs).toHaveLength(1);
  });

  it("retente si l'explication refuse le résultat puis accepte", async () => {
    const rejected = JSON.stringify({
      ...JSON.parse(explanation),
      answersQuestion: false,
      confirmation: "Le champ nom ne répond pas.",
    });
    const result = await generateBusinessView(
      {
        ai: aiQueue([JSON.stringify(plan), rejected, JSON.stringify(plan), explanation]),
        executor: okExecutor,
      },
      { organizationId: "org-1", question: "Lister les produits", catalog },
    );
    expect(result.ok).toBe(true);
    if (!result.ok || result.kind !== "plan") return;
    expect(result.attempts).toBe(2);
  });
});
