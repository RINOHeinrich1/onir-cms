import { describe, expect, it } from "vitest";
import { parseProjectSpecGenerationDraft } from "@/domain/project-bundle/spec-generation";

const base = {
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
      statuses: [
        { key: "draft", label: "Brouillon", color: "#a0aec0" },
        { key: "published", label: "Publié", color: "#2f855a" },
      ],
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
const context = {
  surface: "page" as const,
  templateContracts: [{ key: "gallery", version: 1, provider: "fiche_model" as const }],
  templateParams: [],
  authorizedResourceRefs: [],
  resourceModels: [],
};

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

describe("F2 · séparer cause racine et conséquences", () => {
  it("isole la cause status_default_missing et suspend source + galerie sans les accuser", () => {
    const draft = clone(base);
    const parsed = parseProjectSpecGenerationDraft(draft, context);
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "model_definition_invalid",
          path: "/models/0/statuses",
          ref: "formations",
          kind: "root",
          cause: "status_default_missing",
        }),
        expect.objectContaining({
          code: "source_model_dependent",
          path: "/sources/0",
          ref: "formations",
          kind: "dependent",
          cause: "status_default_missing",
        }),
        expect.objectContaining({
          code: "ficheBinding_model_dependent",
          path: "/ficheBindings/0",
          ref: "formations",
          kind: "dependent",
          cause: "status_default_missing",
        }),
      ]),
    );
    // Après correction du seul statut par défaut, le brouillon passe sans
    // modifier les sources ni le mapping de la galerie.
    const corrected = clone(draft);
    (corrected.models[0]!.statuses[0] as Record<string, unknown>).isDefault = true;
    expect(parseProjectSpecGenerationDraft(corrected, context).ok).toBe(true);
    expect(corrected.sources).toEqual(draft.sources);
    expect(corrected.ficheBindings).toEqual(draft.ficheBindings);
  });

  it("garde bloquante une référence réellement absente (faute de frappe)", () => {
    const draft = clone(base);
    draft.models[0]!.statuses[0] = {
      ...draft.models[0]!.statuses[0],
      isDefault: true,
    } as (typeof draft.models)[number]["statuses"][number];
    draft.sources[0]!.modelKey = "formation";
    draft.ficheBindings[0]!.modelKey = "formation";
    const parsed = parseProjectSpecGenerationDraft(draft, context);
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "source_model_undeclared",
          path: "/sources/0",
          ref: "formation",
          kind: "root",
          cause: "model_undeclared",
        }),
        expect.objectContaining({
          code: "ficheBinding_model_undeclared",
          path: "/ficheBindings/0",
          ref: "formation",
          kind: "root",
        }),
      ]),
    );
  });

  it("signale deux modèles homonymes comme clé ambiguë", () => {
    const draft = clone(base);
    draft.models[0]!.statuses[0] = {
      ...draft.models[0]!.statuses[0],
      isDefault: true,
    } as (typeof draft.models)[number]["statuses"][number];
    const second = clone(draft.models[0]!);
    draft.models.push(second);
    const parsed = parseProjectSpecGenerationDraft(draft, context);
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    const duplicates = parsed.diagnostics.filter((d) => d.code === "model_key_duplicate");
    expect(duplicates).toHaveLength(2);
    expect(duplicates.map((d) => d.path)).toEqual(["/models/0/key", "/models/1/key"]);
    expect(parsed.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "source_model_dependent",
          kind: "dependent",
          ref: "formations",
          cause: "model_key_duplicate",
        }),
      ]),
    );
  });

  it("n'efface pas une seconde erreur indépendante (mapping invalide et binding dupliqué)", () => {
    const draft = clone(base);
    draft.models[0]!.statuses[0] = {
      ...draft.models[0]!.statuses[0],
      isDefault: true,
    } as (typeof draft.models)[number]["statuses"][number];
    draft.ficheBindings[0]!.mapping = {
      collection: "items",
      item: { title: { kind: "unsupported" } },
    } as unknown as (typeof draft.ficheBindings)[number]["mapping"];
    draft.ficheBindings.push(clone(base.ficheBindings[0]!));
    const parsed = parseProjectSpecGenerationDraft(draft, context);
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "ficheBinding_mapping_invalid",
          path: "/ficheBindings/0/mapping",
          kind: "root",
        }),
        expect.objectContaining({
          code: "ficheBinding_duplicate",
          path: "/ficheBindings/1",
          kind: "root",
        }),
      ]),
    );
  });
});
