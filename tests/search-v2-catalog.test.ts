import { describe, expect, it } from "vitest";
import type { TemplateField } from "@/domain/entities/chat-template";
import type { ChatbotDataSource } from "@/domain/entities/chatbot-information";
import { buildSearchCatalog, observeSearchCatalog } from "@/domain/search-v2/search-catalog";

const fields: TemplateField[] = [
  { name: "nom", label: "Produit", type: "text", required: true, example: "private example" },
  { name: "secret", label: "Secret", type: "textarea", required: false },
  { name: "prix", label: "Prix", type: "number", unit: "Ar", required: false },
  { name: "email", label: "Email", type: "email", required: false },
  { name: "other", label: "Non indexé", type: "text", required: false },
];
const indexes = ["nom", "secret", "prix", "email", "missing"].map((name) => ({ name }));
const source: ChatbotDataSource = {
  enabled: true,
  mode: "all",
  ficheIds: [],
  fieldUsage: { nom: "context", prix: "context_and_source", email: "context", secret: "excluded" },
};

describe("catalogue Search V2", () => {
  it("intersecte schéma, index, type et politique explicite", () => {
    const catalog = buildSearchCatalog(fields, indexes, source);
    expect(catalog.map(({ alias, name, type }) => [alias, name, type])).toEqual([
      ["f1", "nom", "text"],
      ["f2", "prix", "number"],
    ]);
    expect(catalog[1]?.unit).toBe("Ar");
  });
  it("ne transmet ni clé métier ni exemple de valeur", () => {
    const observed = observeSearchCatalog(buildSearchCatalog(fields, indexes, source));
    expect(observed.map((field) => Object.hasOwn(field, "name"))).toEqual([false, false]);
    expect(JSON.stringify(observed).includes("private example")).toBe(false);
    expect(JSON.stringify(observed).includes("secret")).toBe(false);
  });
  it("respecte une politique explicite vide malgré publicFields", () => {
    expect(
      buildSearchCatalog(fields, indexes, { ...source, fieldUsage: {}, publicFields: ["secret"] }),
    ).toEqual([]);
  });
  it("respecte un index explicitement vide", () => {
    expect(buildSearchCatalog(fields, [], source)).toEqual([]);
  });
  it("n'élargit pas une source désactivée ou une sélection vide", () => {
    expect(buildSearchCatalog(fields, indexes, { ...source, enabled: false })).toEqual([]);
    expect(
      buildSearchCatalog(fields, indexes, { ...source, mode: "selected", ficheIds: [] }),
    ).toEqual([]);
    expect(
      buildSearchCatalog(fields, indexes, { ...source, mode: "selected", ficheIds: ["id"] }).length,
    ).toBe(2);
  });
  it("réutilise la politique historique sans nouvelle sémantique", () => {
    const legacy: ChatbotDataSource = {
      enabled: true,
      mode: "all",
      ficheIds: [],
      publicFields: ["nom"],
    };
    expect(buildSearchCatalog(fields, indexes, legacy).map((field) => field.name)).toEqual([
      "nom",
      "secret",
      "prix",
    ]);
  });
  it("exclut les clés ambiguës ou dangereuses et les chemins imbriqués", () => {
    const malformed = [
      ...fields,
      fields[0] as TemplateField,
      ...["constructor", "__proto__", "a.b"].map(
        (name): TemplateField => ({ name, label: name, type: "text", required: false }),
      ),
    ];
    const all = malformed.map(({ name }) => ({ name }));
    expect(
      buildSearchCatalog(malformed, all, {
        enabled: true,
        mode: "all",
        ficheIds: [],
        fieldUsage: Object.fromEntries(malformed.map(({ name }) => [name, "context"])),
      }).map((field) => field.name),
    ).toEqual(["secret", "prix", "other"]);
  });
  it("borne le catalogue à 24 champs, dans l'ordre du modèle", () => {
    const many = Array.from(
      { length: 30 },
      (_, i): TemplateField => ({
        name: `field_${i}`,
        label: `Field ${i}`,
        type: "text",
        required: false,
      }),
    );
    const catalog = buildSearchCatalog(many, many, {
      enabled: true,
      mode: "all",
      ficheIds: [],
      fieldUsage: Object.fromEntries(many.map(({ name }) => [name, "context"])),
    });
    expect(catalog.length).toBe(24);
    expect(catalog[23]?.alias).toBe("f24");
    expect(catalog[23]?.name).toBe("field_23");
  });
});
