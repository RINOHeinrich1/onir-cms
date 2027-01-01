import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { SPEC_SYSTEM_PROMPT } from "@/application/use-cases/project-bundle/generate-project-spec";
import { parseFicheStatuses } from "@/domain/entities/fiche-status";
import { parseProjectSpecGenerationDraft } from "@/domain/project-bundle/spec-generation";
import {
  buildProjectSpecInstructions,
  PROJECT_SPEC_CONTRACT_EXAMPLE,
} from "@/domain/project-bundle/spec-instructions";

const context = {
  surface: "page" as const,
  templateContracts: [{ key: "gallery", version: 1, provider: "fiche_model" as const }],
  templateParams: [],
  authorizedResourceRefs: [],
  resourceModels: [],
};
const observed = [
  { key: "draft", label: "Brouillon", color: "#a0aec0" },
  { key: "published", label: "Publié", color: "#2f855a" },
];
function withFirst(change: Record<string, unknown>) {
  return [{ ...observed[0], ...change }, { ...observed[1] }];
}
function example(statuses: unknown) {
  return {
    metadata: { name: "Formation", description: "Formation professionnelle", language: "fr" },
    project: {
      label: "Centre de formation",
      mission: "hybrid",
      behaviorMode: "guided",
      collectionMode: "ai",
      systemPrompt: "Réponds de manière synthétique et conforme.",
      simple: {
        role: "Assistant",
        objective: "Répondre aux demandes",
        language: { mode: "auto" },
        tone: "neutre",
        guardrails: [],
        extraInstructions: "",
      },
      replyMaxTokens: 400,
      fallback: { enabled: true, intro: "Bonjour", questions: [], showCollectionForm: true },
      privacy: null,
      templateParams: {},
    },
    models: [
      {
        key: "formations",
        label: "Formation",
        description: "Catalogue des formations",
        intent: "Présenter les formations",
        fields: [{ name: "titre", label: "Titre", type: "text", required: true }],
        statuses,
        renderTemplate: "{{titre}}",
        instructions: "Rédiger des descriptions factuelles.",
        ownershipPolicy: "shared",
        role: null,
      },
    ],
    sources: [
      {
        modelKey: "formations",
        enabled: true,
        mode: "all",
        fieldUsage: { titre: "context" },
        recordRefs: [],
      },
    ],
    views: [],
    ficheBindings: [
      {
        contractKey: "gallery",
        surface: "page",
        modelKey: "formations",
        mapping: { collection: "items", item: { title: { kind: "field", field: "titre" } } },
        conditions: [],
        maxRows: 100,
      },
    ],
  };
}

describe("F1 · contrat de génération cohérent", () => {
  it.each([
    ["sans défaut", observed, false],
    ["default", withFirst({ default: true }), false],
    ["isDefault", withFirst({ isDefault: true }), true],
    ["aucun statut", [], true],
    ["double défaut", observed.map((x) => ({ ...x, isDefault: true })), false],
    ["tiret", withFirst({ key: "en-attente", isDefault: true }), false],
    ["soulignement", withFirst({ key: "en_attente", isDefault: true }), true],
  ])("conserve le verdict natif pour %s", (name, statuses, valid) => {
    expect(parseFicheStatuses(statuses).ok, name).toBe(valid);
    expect(parseProjectSpecGenerationDraft(example(statuses), context).ok, name).toBe(valid);
  });

  it("l'exemple envoyé au modèle passe le véritable validateur", () => {
    const prompt = SPEC_SYSTEM_PROMPT;
    expect(prompt).toContain(buildProjectSpecInstructions());
    expect(prompt).not.toContain('"statuses":[{"key":"kebab-case"');
    const parsed = parseProjectSpecGenerationDraft(PROJECT_SPEC_CONTRACT_EXAMPLE, {
      ...context,
      templateContracts: [],
    });
    expect(parsed.ok).toBe(true);
    const statuses = PROJECT_SPEC_CONTRACT_EXAMPLE.models[0].statuses;
    expect(
      statuses.filter((status) => "isDefault" in status && status.isDefault === true),
    ).toHaveLength(1);
    expect(statuses.every((status) => !status.key.includes("-"))).toBe(true);
  });

  it("expose le contrat structuré extrait du prompt et refuse deux défauts", () => {
    const lines = SPEC_SYSTEM_PROMPT.split("\n");
    const jsonLine = lines.find((line) => line.startsWith('{"metadata"'));
    expect(jsonLine).toBeDefined();
    const extracted = JSON.parse(jsonLine ?? "{}");
    expect(
      parseProjectSpecGenerationDraft(extracted, { ...context, templateContracts: [] }).ok,
    ).toBe(true);
    expect(
      parseProjectSpecGenerationDraft(
        example(observed.map((x) => ({ ...x, isDefault: true }))),
        context,
      ).ok,
    ).toBe(false);
  });

  it("documente les variantes valides ([] sans cycle, select/multi, renderTemplate, références)", () => {
    const instructions = buildProjectSpecInstructions();
    expect(instructions).toContain("Sans cycle de statut, statuses vaut []");
    expect(instructions).toContain("select ou multi : options est un tableau de CHAÎNES");
    expect(instructions).toContain("renderTemplate est OBLIGATOIRE");
    expect(instructions).toContain("modelVersionRef=<clé>-v1");
    expect(instructions).toContain("ficheBindings");
    expect(instructions).toContain("views[].binding");
  });

  it("les variantes erronées fournissent la propriété exacte à corriger", () => {
    for (const [statuses, cause] of [
      [observed, "status_default_missing"],
      [withFirst({ default: true }), "status_default_missing"],
      [observed.map((x) => ({ ...x, isDefault: true })), "status_default_multiple"],
      [withFirst({ key: "en-attente", isDefault: true }), "status_key_invalid"],
    ] as const) {
      const parsed = parseProjectSpecGenerationDraft(example(statuses), context);
      expect(parsed.ok).toBe(false);
      if (parsed.ok) continue;
      expect(parsed.diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            kind: "root",
            ref: "formations",
            path: "/models/0/statuses",
            cause,
          }),
        ]),
      );
    }
  });
});
