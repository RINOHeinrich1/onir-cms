import { describe, expect, it, vi } from "vitest";
import type { LinkTemplateDependencies } from "@/application/use-cases/visual-templates/link-template";
import {
  buildLinkContext,
  loadTemplateSpec,
  toContractMessages,
} from "@/application/use-cases/visual-templates/link-template";
import type { ChatLink, ChatMessage } from "@/domain/entities/chat";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";
import type { TemplateSpec } from "@/domain/template-contract";
import type { TemplateFicheBinding } from "@/domain/template-fiche-data";
import type { MessageBlock } from "@/domain/tool-blocks";

const LINK = {
  visualTemplateId: "template-1",
  visualTemplateVersion: "1.0.0",
} as ChatLink;

function deps(params: unknown): LinkTemplateDependencies {
  return {
    visualTemplates: {
      findById: async () => ({ id: "template-1" }),
      findByIdForOrganization: async () => ({ id: "template-1" }),
      findVersion: async () => ({
        version: "1.0.0",
        mode: "web-component",
        entry: "index.js",
        manifest: {
          ui: { element: "onirtech-template-legacy" },
          capabilities: ["messages"],
          params,
        },
      }),
    },
    templates: {},
  } as unknown as LinkTemplateDependencies;
}

describe("loadTemplateSpec (manifestes legacy)", () => {
  it("normalise un manifeste sans params en tableau vide", async () => {
    const spec = await loadTemplateSpec(deps(undefined), LINK);
    expect(spec?.params).toEqual([]);
  });
});

describe("toContractMessages — messages opérateur", () => {
  it("expose un opérateur comme assistant signé Conseiller", () => {
    const message: ChatMessage = {
      id: "m1",
      conversationId: "c1",
      role: "operator",
      content: "Je prends le relais.",
      medias: [],
      mediasComputed: false,
      blocks: [],
      attachments: [],
      authorUserId: "u1",
      authorName: "Jean",
      createdAt: new Date(0).toISOString(),
    };
    const [contract] = toContractMessages([message], "org-1");
    expect(contract?.role).toBe("assistant");
    expect(contract?.authorName).toBe("Conseiller");
    expect(contract?.content).toBe("Je prends le relais.");
  });
});

describe("toContractMessages — blocs (ADR-0067 §5)", () => {
  it("transmet les blocs ordonnés sans toucher à content", () => {
    const blocks: MessageBlock[] = [
      { type: "text", text: "Voici une maison." },
      {
        type: "tool_search_result",
        contractVersion: 1,
        tool: "search_fiches",
        items: [
          {
            fields: [{ key: "titre", label: "Titre", type: "text", value: "Maison A" }],
          },
        ],
      },
    ];
    const message: ChatMessage = {
      id: "m2",
      conversationId: "c1",
      role: "assistant",
      content: "Voici une maison.",
      medias: [],
      mediasComputed: false,
      blocks,
      attachments: [],
      authorUserId: null,
      authorName: null,
      createdAt: new Date(0).toISOString(),
    };
    const [contract] = toContractMessages([message], "org-1");
    expect(contract?.blocks).toEqual(blocks);
    expect(contract?.content).toBe("Voici une maison.");
  });

  it("omet blocks quand le message n'en a pas", () => {
    const message: ChatMessage = {
      id: "m3",
      conversationId: "c1",
      role: "assistant",
      content: "Simple",
      medias: [],
      mediasComputed: false,
      blocks: [],
      attachments: [],
      authorUserId: null,
      authorName: null,
      createdAt: new Date(0).toISOString(),
    };
    const [contract] = toContractMessages([message]);
    expect(contract?.blocks).toBeUndefined();
  });
});

it("ne charge plus la galerie historique, même avec la capability media", async () => {
  const link = {
    ...LINK,
    organizationId: "org-1",
    id: "link-1",
    currentConfigId: "cfg",
    surface: "page",
    type: "standard",
    label: "Test",
    sources: { connaissances: false },
    visualTemplateConfig: {},
    visualTemplateParams: {},
  } as ChatLink;
  const spec: TemplateSpec = {
    id: "template-1",
    versionId: "v1",
    version: "1.0.0",
    mode: "web-component",
    entryUrl: "/entry.js",
    element: "onir-template",
    capabilities: ["media", "messages"],
    params: [],
    dataContracts: [],
  };
  const dependencies = deps(undefined);
  const findById = vi.fn(async () => {
    throw new Error("lecture inutile");
  });
  dependencies.configs = {
    findById,
    currentForLink: async () => null,
    listVersions: async () => [],
    createVersion: async () => {
      throw new Error("non utilisé");
    },
  };
  const messages = [
    {
      id: "m1",
      role: "assistant" as const,
      content: "Bonjour",
      medias: [],
      at: "2026-01-01",
      sources: [{ id: "f1", modelKey: "livres", label: "Livre", fields: [] }],
      sourceEnrichment: "completed" as const,
    },
  ];
  const context = await buildLinkContext(dependencies, link, spec, {
    phase: "chat",
    messages,
    consent: null,
  });
  expect(context.resources.media).toEqual({ photos: [], liens: [] });
  expect(context.state.messages).toEqual(messages);
  expect(findById).not.toHaveBeenCalled();
});

// Le contrat dynamique reste alimenté par le véritable moteur de projection,
// sans aucun repository média et sans IA.
it("charge un contrat eager depuis les fiches même si la galerie historique est vide", async () => {
  const link = {
    ...LINK,
    organizationId: "org-1",
    id: "link-1",
    surface: "page",
    type: "standard",
    label: "Test",
    sources: { connaissances: false },
    visualTemplateConfig: {},
    visualTemplateParams: {},
  } as ChatLink;
  const spec: TemplateSpec = {
    id: "template-1",
    versionId: "v1",
    version: "1.0.0",
    mode: "web-component",
    entryUrl: "/entry.js",
    element: "onir-template",
    capabilities: ["media", "data"],
    params: [],
    dataContracts: [
      {
        key: "library",
        label: "Bibliothèque",
        description: "Livres",
        version: 1,
        loading: "eager",
        inputs: [],
        schema: {
          type: "object",
          required: ["books"],
          properties: {
            books: {
              type: "array",
              maxItems: 10,
              items: {
                type: "object",
                required: ["title"],
                properties: { title: { type: "string", maxLength: 120 } },
              },
            },
          },
        },
      },
    ],
  };
  const model: FicheCollecte = {
    id: "22222222-2222-4222-8222-222222222222",
    organizationId: link.organizationId,
    key: "livres",
    label: "Livres",
    description: "",
    intent: "",
    instructions: "",
    renderTemplate: "",
    statuses: [],
    fields: [{ name: "titre", label: "Titre", type: "text", required: true }],
    version: 1,
    createdBy: null,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  };
  const binding: TemplateFicheBinding = {
    id: "binding-1",
    organizationId: link.organizationId,
    templateVersionId: spec.versionId,
    contractKey: "library",
    linkId: link.id,
    surface: "page",
    mode: "fiche_model",
    modelId: model.id,
    modelVersion: 1,
    mapping: { collection: "books", item: { title: { kind: "field", field: "titre" } } },
    maxRows: 10,
    revision: 1,
  };
  const dependencies = deps(undefined);
  dependencies.data = {
    fiches: {
      bindings: {
        findPublished: async () => binding,
        listPublished: async () => [],
        upsert: async () => {
          throw new Error("non utilisé");
        },
      },
      models: { findById: async () => model },
      reader: {
        list: async () => [
          {
            id: "book-1",
            organizationId: link.organizationId,
            modelId: model.id,
            createdAt: model.createdAt,
            definition: {
              key: model.key,
              label: model.label,
              fields: model.fields,
              description: "",
              systemPrompt: "",
              renderTemplate: "",
              sourceFicheId: model.id,
              sourceVersion: 1,
            },
            data: { titre: "Livre A" },
          },
        ],
      },
    },
  };
  const context = await buildLinkContext(dependencies, link, spec, {
    phase: "chat",
    messages: [],
    consent: null,
  });
  expect(context.resources.media).toEqual({ photos: [], liens: [] });
  expect(JSON.parse(JSON.stringify(context.resources.data))).toEqual({
    library: { books: [{ title: "Livre A" }] },
  });
});
