import { describe, expect, it } from "vitest";
import { exportDashboardAiUsage } from "@/application/use-cases/ai/export-dashboard-ai-usage";
import { getDashboardAiUsage } from "@/application/use-cases/ai/get-dashboard-ai-usage";
import {
  type AiOperationUsage,
  describeAiOperation,
  summarizeAiOperations,
} from "@/domain/ai-operations";
import type { OrganizationAiUsageOverview } from "@/domain/entities/organization-ai-quota";

function row(operation: string, totalTokens: number): AiOperationUsage {
  return {
    operation,
    totalTokens,
    usageRecords: 1,
    promptTokens: totalTokens,
    completionTokens: 0,
  };
}

function overview(operations: AiOperationUsage[]): OrganizationAiUsageOverview {
  return {
    organizationId: "org-a",
    operations,
    totalTokens: summarizeAiOperations(operations).totalTokens,
    budget: null,
    allocations: [],
  };
}

describe("reporting des opérations IA — lot 06-bis", () => {
  it("préserve les anciennes opérations sans inventer leur phase", () => {
    expect(describeAiOperation("data_source_selection").phase).toBe("unspecified");
    expect(describeAiOperation("media_selection").phase).toBe("unspecified");
  });
  it("classifie les nouvelles recherches et les compléments", () => {
    expect(describeAiOperation("data_source_immediate_selection").phase).toBe("immediate");
    expect(describeAiOperation("data_source_deferred_selection").phase).toBe("deferred");
    expect(describeAiOperation("source_enrichment_selection").phase).toBe("deferred");
  });
  it("conserve toutes les opérations inconnues, y compris les clés de prototype", () => {
    for (const operation of ["future_operation", "constructor", "__proto__"]) {
      expect(describeAiOperation(operation)).toEqual({
        label: operation,
        category: "autre",
        phase: "unspecified",
      });
    }
  });
  it("réconcilie les phases avec le total sans filtrer les inconnues", () => {
    expect(
      summarizeAiOperations([
        row("data_source_selection", 12),
        row("data_source_immediate_selection", 20),
        row("data_source_deferred_selection", 30),
        row("source_enrichment_selection", 5),
        row("future_operation", 7),
      ]),
    ).toEqual({ totalTokens: 74, byPhase: { immediate: 20, deferred: 35, unspecified: 19 } });
  });
  it("accepte un historique vide", () => {
    expect(summarizeAiOperations([])).toEqual({
      totalTokens: 0,
      byPhase: { immediate: 0, deferred: 0, unspecified: 0 },
    });
  });
  it("exporte toutes les opérations et les compteurs sans valeurs privées", () => {
    const csv = exportDashboardAiUsage(
      overview([
        row("data_source_selection", 12),
        row("data_source_deferred_selection", 30),
        row('future;"key"', 7),
      ]),
    );
    expect(csv).toContain(
      '"data_source_selection";"Recherche unifiée (historique)";"recherche";"unspecified";1;12;0;12',
    );
    expect(csv).toContain(
      '"data_source_deferred_selection";"Recherche unifiée différée";"recherche";"deferred";1;30;0;30',
    );
    expect(csv).toContain('"future;""key"""');
    expect(csv.includes("org-a")).toBe(false);
  });
  it("exporte seulement l'en-tête pour un historique vide", () => {
    const csv = exportDashboardAiUsage(overview([]));
    expect(csv.split("\r\n").length).toBe(2);
    expect(csv).toContain("total_tokens");
  });
  it("neutralise les formules CSV, y compris précédées d'espaces", () => {
    const csv = exportDashboardAiUsage(overview([row(" =SUM(1;2)", 1), row("\t=1", 2)]));
    expect(csv).toContain('"\' =SUM(1;2)"');
    expect(csv).toContain('"\'\t=1"');
  });
  it("limite l'export à l'organisation active via le cas d'utilisation existant", async () => {
    const result = overview([]);
    const actual = await getDashboardAiUsage(
      {
        quotas: {
          async getUsageOverview(org) {
            expect(org).toBe("org-a");
            return result;
          },
        },
      },
      { id: "user", role: "admin", organizationId: "org-a", isSuperAdmin: false },
    );
    expect(actual).toBe(result);
  });
  it("refuse un acteur sans organisation avant toute lecture", () => {
    expect(() =>
      getDashboardAiUsage(
        {
          quotas: {
            async getUsageOverview() {
              throw new Error("lecture inattendue");
            },
          },
        },
        { id: "user", role: null, organizationId: null, isSuperAdmin: false },
      ),
    ).toThrow(/non autorisée/);
  });
  it("refuse une organisation suspendue avant toute lecture", () => {
    expect(() =>
      getDashboardAiUsage(
        {
          quotas: {
            async getUsageOverview() {
              throw new Error("lecture inattendue");
            },
          },
        },
        {
          id: "user",
          role: "admin",
          organizationId: "org-a",
          isSuperAdmin: false,
          organizationSuspended: true,
        },
      ),
    ).toThrow(/non autorisée/);
  });
});
