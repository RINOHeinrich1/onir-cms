import { describe, expect, it } from "vitest";
import { defaultSearchToolConfig, parseSearchToolConfig } from "@/domain/fiche-search-tool-config";

describe("configuration versionnée de l'outil", () => {
  it("applique les défauts sûrs et accepte relevance structurellement", () => {
    expect(defaultSearchToolConfig()).toEqual({
      enabled: false,
      ficheTypes: [],
      statusMode: "hidden_fixed",
      fixedStatusKeys: [],
      sortMode: "fair_rotation",
    });
    expect(parseSearchToolConfig(undefined)).toEqual({
      ok: true,
      value: defaultSearchToolConfig(),
    });
    expect(defaultSearchToolConfig().enabled).toBe(false);
    expect(parseSearchToolConfig({ ...defaultSearchToolConfig(), enabled: true })).toMatchObject({
      ok: true,
      value: { enabled: true },
    });
    const parsed = parseSearchToolConfig({
      ficheTypes: ["maison", "maison"],
      statusMode: "internal_filter",
      fixedStatusKeys: ["publie"],
      sortMode: "relevance",
    });
    expect(parsed).toEqual({
      ok: true,
      value: {
        enabled: false,
        ficheTypes: ["maison"],
        statusMode: "internal_filter",
        fixedStatusKeys: ["publie"],
        sortMode: "relevance",
      },
    });
  });

  it("refuse les valeurs invalides", () => {
    expect(parseSearchToolConfig({ statusMode: "public" })).toMatchObject({ ok: false });
    expect(parseSearchToolConfig({ sortMode: "random" })).toMatchObject({ ok: false });
    expect(parseSearchToolConfig({ ficheTypes: ["Maison"] })).toMatchObject({ ok: false });
    expect(parseSearchToolConfig({ fixedStatusKeys: ["Publié"] })).toMatchObject({ ok: false });
  });
});
