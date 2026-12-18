import { describe, expect, it } from "vitest";
import { validateVisualizationSpec } from "@/domain/business-views/visualization";
import { prepareBarSeries, prepareHistogram } from "@/domain/business-views/visualization-data";

const columns = [
  { key: "categorie", type: "string" },
  { key: "mois", type: "date" },
  { key: "entrepot", type: "string" },
  { key: "total", type: "number" },
];
const rows = [
  ["Mode", "2026-01-01", "A", 10],
  ["Mode", "2026-02-01", "B", 20],
  ["Sport", "2026-01-01", "A", 5],
];

describe("visualisation v2", () => {
  it("valide bar multi-séries, horizontal et empilé", () => {
    const result = validateVisualizationSpec(
      {
        kind: "bar",
        x: "categorie",
        y: "total",
        series: "entrepot",
        stack: "stacked",
        orientation: "horizontal",
      },
      columns,
      3,
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.spec.kind).toBe("bar");
      if (result.spec.kind === "bar") {
        expect(result.spec.series).toBe("entrepot");
        expect(result.spec.orientation).toBe("horizontal");
      }
    }
  });
  it("refuse une colonne de série inconnue", () => {
    const result = validateVisualizationSpec(
      { kind: "bar", x: "categorie", y: "total", series: "inconnu" },
      columns,
      3,
    );
    expect(result.ok).toBe(false);
  });
  it("prépare les séries multi-entrepôts", () => {
    const data = prepareBarSeries(
      { x: "categorie", y: "total", series: "entrepot" },
      columns,
      rows,
    );
    expect(data.labels).toEqual(["Mode", "Sport"]);
    expect(data.series.find((s) => s.name === "A")?.values).toEqual([10, 5]);
    expect(data.series.find((s) => s.name === "B")?.values).toEqual([20, 0]);
  });
  it("calcule les bins d'un histogramme", () => {
    const bins = prepareHistogram({ x: "total", binCount: 2 }, columns, rows);
    expect(bins).toHaveLength(2);
    expect(bins.reduce((sum, bin) => sum + bin.count, 0)).toBe(3);
  });
});
