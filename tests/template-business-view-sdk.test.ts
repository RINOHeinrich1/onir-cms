import { describe, expect, it } from "vitest";
import type { TemplateBusinessViewData } from "@/domain/business-views/template-business-view-data";
import {
  buildTemplateBusinessViewSeries,
  formatTemplateBusinessViewValue,
  templateBusinessViewEmptyMessage,
} from "@/domain/business-views/template-business-view-sdk";

const data: TemplateBusinessViewData = {
  columns: [
    { key: "nom", label: "Nom", type: "string" },
    { key: "prix", label: "Prix", type: "number" },
  ],
  rows: [
    ["Granola", 18000],
    ["Barre", 4500],
  ],
  rowCount: 2,
  truncated: false,
  emptyResult: false,
  resolvedParameters: {},
  executedAt: "2026-01-01T00:00:00.000Z",
  contractVersion: 1,
};
describe("template business view SDK", () => {
  it("formate les valeurs", () => {
    expect(formatTemplateBusinessViewValue(true)).toBe("Oui");
    expect(formatTemplateBusinessViewValue(18000)).toContain("18");
    expect(formatTemplateBusinessViewValue(null)).toBe("—");
  });
  it("construit une série label/valeur", () => {
    expect(buildTemplateBusinessViewSeries(data, "nom", "prix")).toEqual([
      { label: "Granola", value: 18000, raw: 18000 },
      { label: "Barre", value: 4500, raw: 4500 },
    ]);
    expect(buildTemplateBusinessViewSeries(data, "x", "y")).toEqual([]);
  });
  it("message vide", () => {
    expect(templateBusinessViewEmptyMessage(data)).toBe("");
    expect(templateBusinessViewEmptyMessage({ ...data, emptyResult: true })).toContain(
      "Aucune donnée",
    );
  });
});
