import { describe, expect, it } from "vitest";
import { buildSearchCatalog, type SearchScope } from "@/domain/search-v2/search-catalog";
import { validateSearchV3Intent } from "@/domain/search-v3/search-intent";
import { compileSearchV3Intent } from "@/infrastructure/db/search-v2/compile-search-plan";

const catalog = buildSearchCatalog(
  [
    { name: "nom", label: "Nom du produit", type: "text", required: true },
    { name: "description", label: "Description", type: "textarea", required: true },
    { name: "prix", label: "Prix", type: "number", required: true, unit: "Ar" },
    {
      name: "categorie",
      label: "Catégorie",
      type: "select",
      required: true,
      options: ["Sport", "Mode"],
    },
    { name: "tags", label: "Tags", type: "multi", required: false, options: ["cuir", "sport"] },
  ],
  [
    { name: "nom" },
    { name: "description" },
    { name: "prix" },
    { name: "categorie" },
    { name: "tags" },
  ],
  {
    enabled: true,
    mode: "all",
    ficheIds: [],
    fieldUsage: {
      nom: "context",
      description: "context",
      prix: "context",
      categorie: "context",
      tags: "context",
    },
  },
);
const scope: SearchScope = {
  organizationId: "00000000-0000-4000-8000-000000000001",
  linkId: "00000000-0000-4000-8000-000000000002",
  channelId: "page",
  modelId: "00000000-0000-4000-8000-000000000003",
  modelVersion: 1,
  selection: { mode: "all" },
};
function intent(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    version: 1,
    filters: [{ field: "f3", op: "lt", value: 200000 }],
    keywords: [
      { text: "porte document", fields: ["f1", "f2"], synonyms: ["porte-document", "classeur"] },
      { text: "cuir", fields: ["f5"], synonyms: ["cuire"] },
    ],
    ...overrides,
  });
}

describe("Search V3 — extraction d'intention et moteur déterministe", () => {
  it("valide mots-clés multi-mots, synonymes et portée", () => {
    const result = validateSearchV3Intent(intent(), catalog);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.intent.keywords[0]?.text).toBe("porte document");
    expect(result.intent.keywords[0]?.synonyms).toEqual(["porte-document", "classeur"]);
  });

  it("refuse une valeur select hors options et une portée invalide", () => {
    const badOption = validateSearchV3Intent(
      intent({ keywords: [{ text: "Inconnu", fields: ["f4"], synonyms: [] }] }),
      catalog,
    );
    expect(badOption.ok).toBe(false);
    expect(badOption.errors[0]?.code).toBe("INVALID_SELECT_OPTION");
    const badField = validateSearchV3Intent(
      intent({ keywords: [{ text: "sac", fields: ["f9"], synonyms: [] }] }),
      catalog,
    );
    expect(badField.ok).toBe(false);
  });

  it("compile les mots-clés en OR avec toutes les méthodes et filtres AND", () => {
    const checked = validateSearchV3Intent(intent(), catalog);
    if (!checked.ok) throw new Error("intent invalide");
    const compiled = compileSearchV3Intent({
      intent: checked.intent,
      catalog,
      scope,
      maxCandidates: 40,
    });
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    const query = compiled.queries[0];
    expect(query?.text).toContain("~*");
    expect(query?.text).toContain("regexp_split_to_table");
    expect(query?.text).toContain("levenshtein_less_equal");
    expect(query?.text).toContain("jsonb_array_elements_text");
    expect(query?.text).toContain("WHERE score > 0");
    expect(query?.text).not.toContain("porte document");
    expect(query?.values.some((value) => String(value).includes("porte[\\s-]+document"))).toBe(
      true,
    );
    expect(query?.values).toContain(200000);
  });
});
