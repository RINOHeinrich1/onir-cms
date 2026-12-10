import { describe, expect, it } from "vitest";
import { renamePortableModels } from "@/application/use-cases/chatbot-bundle/rename-models";
import { parseBundle } from "@/infrastructure/chatbot-bundle/parse-bundle";
import example from "../docs/examples/chatbot-bundle-hotel-v1.json";

// A genuine B01-valid manifest, not a mutation of an already parsed result.
function fixture() {
  const original = structuredClone(example);
  const parent = original.dependencies.models.find((model) => model.ref === "reservation-demo");
  const child = original.dependencies.models.find((model) => model.ref === "chambre-demo");
  const version = original.dependencies.modelVersions[0];
  const collection = original.chatbot.config.fiches[0];
  const record = original.records[0];
  if (!parent || !child || !version || !collection || !record) throw new Error("Fixture invalide");
  const linked = [
    { name: "linked", label: "Lié", type: "fiche", required: false, ficheKey: child.ref },
    {
      name: "linked_many",
      label: "Liés",
      type: "tableau_de_fiches",
      required: false,
      ficheKey: child.ref,
    },
  ];
  const fields = [...parent.definition.fields, ...linked];
  const { retrieval: _retrieval, ...childCollection } = child.definition;
  function recordSnapshot(def: (typeof original.dependencies.modelVersions)[number]["definition"]) {
    return {
      key: def.key,
      label: def.label,
      description: def.description,
      fields: def.fields,
      statuses: def.statuses,
      renderTemplate: def.renderTemplate,
      systemPrompt: "",
    };
  }
  const current = { ...parent.definition, fields };
  const historical = { ...version.definition, fields: [...version.definition.fields, ...linked] };
  return {
    ...original,
    dependencies: {
      ...original.dependencies,
      models: original.dependencies.models.map((model) =>
        model.ref === parent.ref ? { ...model, definition: current } : model,
      ),
      modelVersions: original.dependencies.modelVersions.map((entry) =>
        entry.ref === version.ref ? { ...entry, definition: historical } : entry,
      ),
    },
    chatbot: {
      ...original.chatbot,
      config: {
        ...original.chatbot.config,
        fiches: [
          {
            ...collection,
            fields: [...collection.fields, ...linked],
            subFiches: [{ ...childCollection, sourceModelRef: child.ref }],
          },
        ],
      },
    },
    records: [
      ...original.records,
      {
        ref: "reservation-nested",
        modelRef: parent.ref,
        modelVersionRef: version.ref,
        scope: { mode: "none" },
        data: {
          nom: "Test",
          email: "test@example.invalid",
          arrivee: "2026-12-20",
          depart: "2026-12-21",
          chambre: "Test",
          linked: record.data,
          linked_many: [record.data],
        },
        definitionSnapshot: {
          ...recordSnapshot(historical),
          sourceModelRef: parent.ref,
          sourceModelVersionRef: version.ref,
          subFiches: [{ ...recordSnapshot(child.definition), sourceModelRef: child.ref }],
        },
      },
    ],
  };
}

function requireParsed(document: unknown) {
  const parsed = parseBundle(JSON.stringify(document));
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.issues));
  return parsed;
}

describe("B03 nested rename regression (real B01 validation)", () => {
  for (const renameParent of [false, true]) {
    it(`renames a nested model with parent renamed=${renameParent}`, () => {
      const original = fixture();
      const parsed = requireParsed(original);
      const before = JSON.stringify(parsed.bundle);
      const renamed = renamePortableModels(
        parsed,
        [
          { ref: "chambre-demo", key: "chambre-importee" },
          ...(renameParent ? [{ ref: "reservation-demo", key: "reservation-importee" }] : []),
        ],
        [],
      );
      requireParsed(renamed.document);
      const result = renamed.document as ReturnType<typeof fixture>;
      const collection = result.chatbot.config.fiches[0];
      const record = result.records.find((r) => r.ref === "reservation-nested");
      expect(collection?.key).toBe("reservation-demo");
      expect(collection?.sourceModelVersionRef).toBe("reservation-demo-v1");
      const history = result.dependencies.modelVersions.find(
        (v) => v.ref === "reservation-demo-v1",
      );
      expect(
        history?.definition.fields.filter(
          (f) => f.type === "fiche" || f.type === "tableau_de_fiches",
        ),
      ).toEqual(
        collection?.fields.filter((f) => f.type === "fiche" || f.type === "tableau_de_fiches"),
      );
      expect(collection?.subFiches[0]?.key).toBe("chambre-importee");
      expect(collection?.subFiches[0]?.sourceModelRef).toBe("chambre-demo");
      expect(
        collection?.fields.filter((f) => f.type === "fiche" || f.type === "tableau_de_fiches"),
      ).toEqual([
        {
          name: "linked",
          label: "Lié",
          type: "fiche",
          required: false,
          ficheKey: "chambre-importee",
        },
        {
          name: "linked_many",
          label: "Liés",
          type: "tableau_de_fiches",
          required: false,
          ficheKey: "chambre-importee",
        },
      ]);
      expect(record).toMatchObject({
        definitionSnapshot: {
          key: renameParent ? "reservation-importee" : "reservation-demo",
          subFiches: [{ key: "chambre-importee", sourceModelRef: "chambre-demo" }],
        },
      });
      expect(record?.data).toEqual(
        original.records.find((r) => r.ref === "reservation-nested")?.data,
      );
      expect(result.webhooks).toEqual(original.webhooks);
      expect(JSON.stringify(parsed.bundle)).toBe(before);
    });
  }
  it("refuses to rename a child with a contradictory explicit source reference", () => {
    const original = fixture();
    const child = original.chatbot.config.fiches[0]?.subFiches[0];
    if (!child) throw new Error("Fixture invalide");
    child.sourceModelRef = "reservation-demo";
    const parsed = requireParsed(original);
    expect(() =>
      renamePortableModels(parsed, [{ ref: "chambre-demo", key: "chambre-importee" }], []),
    ).toThrow("Sous-snapshot ambigu");
  });

  it("refuses a collision with an existing local child key", () => {
    const original = fixture();
    const collection = original.chatbot.config.fiches[0];
    const child = collection?.subFiches[0];
    if (!collection || !child) throw new Error("Fixture invalide");
    collection.subFiches.push({ ...child, key: "chambre-importee" });
    const parsed = requireParsed(original);
    expect(() =>
      renamePortableModels(parsed, [{ ref: "chambre-demo", key: "chambre-importee" }], []),
    ).toThrow("Collision de sous-snapshots");
  });
});
