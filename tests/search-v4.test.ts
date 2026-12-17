import { describe, expect, it } from "vitest";
import type { TemplateField } from "@/domain/entities/chat-template";
import { buildSearchCatalog, type SearchScope } from "@/domain/search-v2/search-catalog";
import { validateSearchV4Intent } from "@/domain/search-v4/search-intent";
import { compileSearchV4Intent } from "@/infrastructure/db/search-v2/compile-search-plan";

const fields: TemplateField[] = [
  { name: "nom", label: "Nom", type: "text", required: true },
  { name: "prix", label: "Prix", type: "number", required: false },
];
const catalog = buildSearchCatalog(fields, [{ name: "nom" }, { name: "prix" }], {
  enabled: true,
  mode: "all",
  ficheIds: [],
});
const classes = [{ id: "11111111-1111-4111-8111-111111111111", label: "smartphone" }];
const scope: SearchScope = {
  organizationId: "00000000-0000-0000-0000-000000000001",
  linkId: "00000000-0000-0000-0000-000000000002",
  channelId: "page",
  modelId: "00000000-0000-0000-0000-000000000003",
  modelVersion: 1,
  selection: { mode: "all" },
};

const validPlan = JSON.stringify({
  version: 1,
  classes: [classes[0]?.id],
  filters: [{ field: "f2", op: "lt", value: 100000 }],
  keywords: [{ text: "OPPO", fields: ["f1"], synonyms: [] }],
  projection: ["f1", "f2"],
});

describe("Search V4 — intention", () => {
  it("valide classes, filtres V3, mots-clés optionnels et projection", () => {
    const checked = validateSearchV4Intent(validPlan, catalog, classes);
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;
    expect(checked.intent.classes).toEqual([classes[0]?.id]);
    expect(checked.intent.keywords).toHaveLength(1);
    expect(checked.intent.projection).toEqual(["nom", "prix"]);
    const compiled = compileSearchV4Intent({
      intent: checked.intent,
      catalog,
      scope,
      maxCandidates: 40,
    });
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    expect(compiled.queries[0]?.text).toContain("fiches.classe_id = ANY");
    expect(
      compiled.queries[0]?.values.some(
        (value) => Array.isArray(value) && value.includes(classes[0]?.id),
      ),
    ).toBe(true);
    expect(compiled.queries[0]?.values).toContain(100000);
  });

  it("transmet les erreurs détaillées de classe, projection et filtre", () => {
    const unknownClass = validateSearchV4Intent(
      JSON.stringify({
        version: 1,
        classes: ["inconnue"],
        filters: [],
        keywords: [{ text: "OPPO", fields: ["f1"], synonyms: [] }],
        projection: ["f1"],
      }),
      catalog,
      classes,
    );
    expect(unknownClass.ok).toBe(false);
    if (!unknownClass.ok) {
      expect(unknownClass.errors[0]?.code).toBe("UNKNOWN_CLASS");
      expect(unknownClass.errors[0]?.message).toContain("inconnue");
    }

    const unknownProjection = validateSearchV4Intent(
      JSON.stringify({
        version: 1,
        classes: [classes[0]?.id],
        filters: [],
        keywords: [{ text: "OPPO", fields: ["f1"], synonyms: [] }],
        projection: ["f9"],
      }),
      catalog,
      classes,
    );
    expect(unknownProjection.ok).toBe(false);
    if (!unknownProjection.ok) {
      expect(unknownProjection.errors[0]?.code).toBe("UNKNOWN_PROJECTION_FIELD");
    }

    const badFilter = validateSearchV4Intent(
      JSON.stringify({
        version: 1,
        classes: [classes[0]?.id],
        filters: [{ field: "f2", operator: "lt", value: 100000 }],
        keywords: [],
        projection: ["f1"],
      }),
      catalog,
      classes,
    );
    expect(badFilter.ok).toBe(false);
    if (!badFilter.ok) {
      expect(badFilter.errors[0]?.message).toContain("operator");
      expect(badFilter.errors[0]?.message).toContain("op");
    }
  });

  it("autorise un plan classes + filtres seuls sans mot-clé", () => {
    const checked = validateSearchV4Intent(
      JSON.stringify({
        version: 1,
        classes: [classes[0]?.id],
        filters: [{ field: "f2", op: "gt", value: 0 }],
        keywords: [],
        projection: ["f1"],
      }),
      catalog,
      classes,
    );
    expect(checked.ok).toBe(true);
  });
});
