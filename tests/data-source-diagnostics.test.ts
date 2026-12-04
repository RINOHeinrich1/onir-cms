import { describe, expect, it } from "vitest";
import {
  dataSourceSelectionOperation,
  sourceElapsedMs,
} from "@/application/use-cases/chat/data-source-diagnostics";

describe("observabilité des sources — lot 06", () => {
  it("distingue les nouvelles recherches immédiates de l’historique ambigu", () => {
    expect(dataSourceSelectionOperation("immediate")).toBe("data_source_immediate_selection");
  });
  it("isole la consommation de recherche différée", () => {
    expect(dataSourceSelectionOperation("deferred")).toBe("data_source_deferred_selection");
  });
  it("retourne une durée monotone positive et entière", () => {
    const elapsed = sourceElapsedMs(performance.now() - 10);
    expect(elapsed >= 10).toBe(true);
    expect(Number.isInteger(elapsed)).toBe(true);
  });
});
