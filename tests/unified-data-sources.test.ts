import { describe, expect, it, vi } from "vitest";
import type { AiClient } from "@/application/ports/ai-client";
import type { FicheCollecteRepository } from "@/application/ports/fiche-collecte-repository";
import type { FicheRepository } from "@/application/ports/fiche-repository";
import { projectFinalSourceSelection } from "@/application/use-cases/chat/conversation-reply-projection";
import { parseFinalSourceReply } from "@/application/use-cases/chat/final-source-selection";
import { enabledInformationSources } from "@/application/use-cases/chat/runtime-plan";
import {
  executeUnifiedDataSources,
  resolveUnifiedDataSources,
} from "@/application/use-cases/chat/unified-data-sources";
import type { ChatLink } from "@/domain/entities/chat";
import type { ChatbotConfig } from "@/domain/entities/chatbot-config";
import {
  defaultChatbotInformationSources,
  validateChatbotMission,
} from "@/domain/entities/chatbot-information";
import type { Fiche } from "@/domain/entities/fiche";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";

const CONTACT: Fiche = {
  id: "contact",
  organizationId: "00000000-0000-4000-8000-000000000001",
  conversationId: null,
  prospectId: null,
  createdBy: null,
  archivee: false,
  scopeMode: "global",
  createdAt: new Date(0).toISOString(),
  data: {
    titre: "Contacts ONIR-CMS",
    contenu: "contact@onir-cms.tech",
    email: "contact@onir-cms.tech",
  },
};

function fixture(mode: "index" | "search" | "hybrid" = "index") {
  const sources = defaultChatbotInformationSources();
  sources.dataSources = {
    models: {
      connaissances: {
        enabled: true,
        mode: "selected",
        ficheIds: [CONTACT.id],
        publicFields: ["titre", "email"],
      },
    },
  };
  const config = { id: "cfg", informationSources: sources } as ChatbotConfig;
  const model: FicheCollecte = {
    id: "model",
    organizationId: "00000000-0000-4000-8000-000000000001",
    key: "connaissances",
    label: "Connaissances",
    description: "",
    intent: "",
    instructions: "",
    renderTemplate: "",
    statuses: [],
    version: 1,
    createdBy: null,
    createdAt: CONTACT.createdAt,
    updatedAt: CONTACT.createdAt,
    fields: [
      { name: "titre", label: "Titre", type: "text", required: true },
      { name: "email", label: "Email", type: "text", required: false },
      { name: "contenu", label: "Contenu", type: "textarea", required: false },
    ],
    retrieval: { mode, indexFields: [{ name: "titre" }], maxCandidates: 40, maxResults: 5 },
  };
  const listForModelRuntime = vi.fn(async () => [CONTACT]);
  const list = vi.fn(async () => [model]);
  const complete = vi.fn<AiClient["complete"]>(async () => '{"ficheIds":["contact","forbidden"]}');
  const recordUsage = vi.fn(async () => undefined);
  return {
    sources,
    model,
    listForModelRuntime,
    list,
    complete,
    input: {
      deps: { fiches: { listForModelRuntime }, ficheCollectes: { list } },
      config,
      organizationId: "00000000-0000-4000-8000-000000000001",
      link: { id: "link" } as ChatLink,
      conversationId: "conv",
      question: "Contact ONIR-CMS ?",
      ai: { complete },
      recordUsage,
    },
  };
}

describe("runtime unifié — régression contact", () => {
  it.each(["index", "search", "hybrid"] as const)(
    "injecte les coordonnées avec %s",
    async (mode) => {
      const f = fixture(mode);
      const result = await executeUnifiedDataSources(f.input);
      expect(f.listForModelRuntime).toHaveBeenCalledWith(
        "00000000-0000-4000-8000-000000000001",
        "link",
        "connaissances",
        ["contact"],
      );
      expect(result.context).toContain("contact@onir-cms.tech");
      expect(result.sources).toEqual([
        expect.objectContaining({ id: "contact", modelKey: "connaissances" }),
      ]);
      expect(result.sources[0]?.fields.map((field) => field.key)).toEqual(["titre", "email"]);
      expect(result.degraded).toBe(false);
      expect(f.complete).toHaveBeenCalledTimes(mode === "index" ? 1 : 0);
    },
  );

  it("ne publie pas de champs sans sélection explicite", async () => {
    const f = fixture();
    f.sources.dataSources = {
      models: { connaissances: { enabled: true, mode: "selected", ficheIds: [CONTACT.id] } },
    };
    const result = await executeUnifiedDataSources(f.input);
    expect(result.context).toContain("contact@onir-cms.tech");
    expect(result.sources).toEqual([]);
  });

  it("ne relâche pas la sélection explicite vide", async () => {
    const f = fixture();
    f.sources.dataSources = {
      models: { connaissances: { enabled: true, mode: "selected", ficheIds: [] } },
    };
    const result = await executeUnifiedDataSources(f.input);
    expect(result.degraded).toBe(false);
    expect(result.context).toBe("");
    expect(f.listForModelRuntime).not.toHaveBeenCalled();
  });

  it("distingue l'absence de port et une liste légitimement vide", async () => {
    const f = fixture();
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const failed = await resolveUnifiedDataSources({ ...f.input, deps: {} });
      expect(failed.degraded).toBe(true);
      expect(log).toHaveBeenCalledWith(
        "[dataSources]",
        expect.objectContaining({ code: "missing_fiches" }),
      );
      f.listForModelRuntime.mockResolvedValueOnce([]);
      const empty = await executeUnifiedDataSources(f.input);
      expect(empty.degraded).toBe(false);
      expect(empty.context).toBe("");
    } finally {
      log.mockRestore();
    }
  });

  it("journalise SQLSTATE sans exposer les détails et garde les autres modèles", async () => {
    const f = fixture("search");
    f.sources.dataSources = {
      models: {
        connaissances: { enabled: true, mode: "all", ficheIds: [] },
        catalogue: { enabled: true, mode: "all", ficheIds: [] },
      },
    };
    f.list.mockResolvedValueOnce([{ ...f.model, key: "catalogue", label: "Catalogue" }, f.model]);
    f.listForModelRuntime.mockRejectedValueOnce(
      Object.assign(new Error("secret SQL"), { code: "42702" }),
    );
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const result = await executeUnifiedDataSources(f.input);
      expect(result.degraded).toBe(true);
      expect(result.context).toContain("contact@onir-cms.tech");
      expect(log).toHaveBeenCalledWith(
        "[dataSources]",
        expect.objectContaining({ stage: "repository", code: "42702" }),
      );
      expect(JSON.stringify(log.mock.calls)).not.toContain("secret SQL");
    } finally {
      log.mockRestore();
    }
  });

  it("distingue une réponse IA invalide d'une sélection vide", async () => {
    const f = fixture();
    f.complete.mockResolvedValueOnce("not json").mockResolvedValueOnce('{"ficheIds":[]}');
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect((await executeUnifiedDataSources(f.input)).degraded).toBe(true);
      expect((await executeUnifiedDataSources(f.input)).degraded).toBe(false);
    } finally {
      log.mockRestore();
    }
  });

  it("utilise le contrat de transition avec les repositories existants", async () => {
    const f = fixture();
    const unexpectedCall = async (): Promise<never> => {
      throw new Error("Appel inattendu du repository dans ce test runtime");
    };
    const fiches: FicheRepository = {
      findById: unexpectedCall,
      listByConversation: unexpectedCall,
      list: unexpectedCall,
      create: unexpectedCall,
      update: unexpectedCall,
      setArchivee: unexpectedCall,
      setQualificationStatus: unexpectedCall,
      listForModelRuntime: f.listForModelRuntime,
    };
    const ficheCollectes: FicheCollecteRepository = {
      list: f.list,
      findById: unexpectedCall,
      findByKey: unexpectedCall,
      create: unexpectedCall,
      updateVersion: unexpectedCall,
      setRetrieval: unexpectedCall,
      setDefaultScope: unexpectedCall,
      listVersions: unexpectedCall,
      findVersion: unexpectedCall,
      delete: unexpectedCall,
    };
    const deps = { fiches, ficheCollectes };
    expect((await resolveUnifiedDataSources({ ...f.input, deps })).context).toContain(
      "contact@onir-cms.tech",
    );
  });

  it("la configuration explicite prime sur les anciens drapeaux et valide les missions", () => {
    const f = fixture();
    expect(validateChatbotMission("inform", [], f.sources)).toEqual([]);
    expect(validateChatbotMission("collect", [{ key: "prospect" }], f.sources)).not.toEqual([]);
    expect(enabledInformationSources(f.sources)).toEqual(["data"]);
    f.sources.connaissances.enabled = true;
    f.sources.dataSources = { models: {} };
    expect(enabledInformationSources(f.sources)).toEqual([]);
  });
});

describe("politiques d'exploitation dans le runtime", () => {
  it.each(["index", "search", "hybrid"] as const)(
    "filtre les champs avant la sélection et le contexte : %s",
    async (mode) => {
      const f = fixture(mode);
      f.sources.dataSources = {
        models: {
          connaissances: {
            enabled: true,
            mode: "all",
            ficheIds: [],
            publicFields: ["email"],
            fieldUsage: { titre: "context_and_source", contenu: "context", email: "excluded" },
          },
        },
      };
      f.model.fields.push({ name: "nouveau", label: "Nouveau", type: "text", required: false });
      f.model.retrieval = {
        mode,
        indexFields: [{ name: "titre" }, { name: "email" }, { name: "nouveau" }],
      };
      f.listForModelRuntime.mockResolvedValueOnce([
        { ...CONTACT, data: { ...CONTACT.data, email: "SECRET-EXCLU", nouveau: "SECRET-NOUVEAU" } },
      ]);
      const result = await executeUnifiedDataSources(f.input);
      expect(result.context).toContain("contact@onir-cms.tech");
      expect(result.context).not.toContain("SECRET-EXCLU");
      expect(result.context).not.toContain("SECRET-NOUVEAU");
      expect(JSON.stringify(f.complete.mock.calls)).not.toContain("SECRET-EXCLU");
      expect(result.sources[0]?.fields.map((field) => field.key)).toEqual(["titre"]);
    },
  );

  it("ne recherche pas un champ exclu, même s'il est indexé", async () => {
    const f = fixture("search");
    f.input.question = "SECRET-EXCLU";
    f.model.retrieval = { mode: "search", indexFields: [{ name: "titre" }, { name: "email" }] };
    f.sources.dataSources = {
      models: {
        connaissances: {
          enabled: true,
          mode: "all",
          ficheIds: [],
          fieldUsage: { titre: "context", email: "excluded" },
        },
      },
    };
    f.listForModelRuntime.mockResolvedValueOnce([
      { ...CONTACT, data: { ...CONTACT.data, email: "SECRET-EXCLU" } },
    ]);
    const result = await executeUnifiedDataSources(f.input);
    expect(result.context).toBe("");
    expect(result.sources).toEqual([]);
  });

  it("n'interroge pas un modèle dont la liste explicite est vide", async () => {
    const f = fixture();
    f.sources.dataSources = {
      models: {
        connaissances: { enabled: true, mode: "all", ficheIds: [], fieldUsage: {} },
      },
    };
    const result = await executeUnifiedDataSources(f.input);
    expect(result.context).toBe("");
    expect(f.listForModelRuntime).not.toHaveBeenCalled();
    expect(f.complete).not.toHaveBeenCalled();
  });

  it("ne réactive pas un index exclu par une stratégie de secours", async () => {
    const f = fixture("hybrid");
    f.sources.dataSources = {
      models: {
        connaissances: {
          enabled: true,
          mode: "all",
          ficheIds: [],
          fieldUsage: { titre: "excluded", email: "context_and_source" },
        },
      },
    };
    const result = await executeUnifiedDataSources(f.input);
    expect(result.context).toBe("");
    expect(f.complete).not.toHaveBeenCalled();
  });
});

describe("capacités d’indexation et valeurs exploitables", () => {
  it.each(["index", "search", "hybrid"] as const)("ignore un index image : %s", async (mode) => {
    const f = fixture(mode);
    f.model.fields.push({ name: "photo", label: "Photo", type: "image", required: false });
    f.model.retrieval = { mode, indexFields: [{ name: "photo" }] };
    f.sources.dataSources = {
      models: {
        connaissances: {
          enabled: true,
          mode: "all",
          ficheIds: [],
          fieldUsage: { photo: "context_and_source" },
        },
      },
    };
    f.listForModelRuntime.mockResolvedValueOnce([
      { ...CONTACT, data: { photo: "https://example.com/a.png" } },
    ]);
    vi.stubEnv("ONIR_DATA_SOURCE_TRACE", "1");
    const log = vi.spyOn(console, "info").mockImplementation(() => undefined);
    try {
      const result = await executeUnifiedDataSources(f.input);
      expect(result.context).toBe("");
      expect(result.sources).toEqual([]);
      expect(f.complete).not.toHaveBeenCalled();
      expect(log).toHaveBeenCalledWith(
        "[dataSources]",
        expect.objectContaining({ code: "no_indexable_index_fields" }),
      );
    } finally {
      log.mockRestore();
      vi.unstubAllEnvs();
    }
  });
  it("n’envoie pas de catalogue sans valeurs exploitables", async () => {
    const f = fixture();
    f.listForModelRuntime.mockResolvedValueOnce([
      { ...CONTACT, data: { titre: "  ", email: "autre" } },
    ]);
    vi.stubEnv("ONIR_DATA_SOURCE_TRACE", "1");
    const log = vi.spyOn(console, "info").mockImplementation(() => undefined);
    try {
      expect((await executeUnifiedDataSources(f.input)).context).toBe("");
      expect(f.complete).not.toHaveBeenCalled();
      expect(log).toHaveBeenCalledWith(
        "[dataSources]",
        expect.objectContaining({ code: "no_indexable_candidate_values" }),
      );
    } finally {
      log.mockRestore();
      vi.unstubAllEnvs();
    }
  });
  it("conserve les candidats indexables dans une configuration mixte non migrée", async () => {
    const f = fixture();
    f.model.fields.push({ name: "photo", label: "Photo", type: "image", required: false });
    f.model.retrieval = {
      mode: "index",
      indexFields: [{ name: "photo" }, { name: "titre" }, { name: "inconnu" }],
    };
    f.listForModelRuntime.mockResolvedValueOnce([
      { ...CONTACT, id: "vide", data: { titre: " ", photo: "https://example.com/a.png" } },
      { ...CONTACT, data: { ...CONTACT.data, photo: "https://example.com/b.png" } },
    ]);
    f.complete.mockResolvedValueOnce('{"ficheIds":["vide","contact"]}');
    const result = await executeUnifiedDataSources(f.input);
    expect(result.sources.map((source) => source.id)).toEqual(["contact"]);
    expect(JSON.stringify(f.complete.mock.calls)).not.toContain("[vide]");
    expect(JSON.stringify(f.complete.mock.calls)).not.toContain("https://example.com/b.png");
  });
});

describe("résolution générique des index par défaut", () => {
  it.each(["photos", "liens", "catalogue"])(
    "récupère %s à partir de ses champs déclarés, sans titre implicite",
    async (key) => {
      const f = fixture();
      delete f.model.retrieval;
      f.model.key = key;
      f.model.fields = [
        { name: "designation", label: "Désignation", type: "text", required: true },
        { name: "visuel", label: "Visuel", type: "image", required: false },
      ];
      f.sources.dataSources = {
        models: {
          [key]: {
            enabled: true,
            mode: "all",
            ficheIds: [],
            fieldUsage: { designation: "context_and_source", visuel: "context" },
          },
        },
      };
      f.listForModelRuntime.mockResolvedValueOnce([
        {
          ...CONTACT,
          data: { designation: "Ressource-test", visuel: "https://example.com/visuel.png" },
        },
      ]);
      const result = await executeUnifiedDataSources(f.input);
      expect(result.sources[0]?.fields.map((field) => field.key)).toEqual(["designation"]);
      expect(JSON.stringify(f.complete.mock.calls)).toContain("Ressource-test");
      expect(JSON.stringify(f.complete.mock.calls)).not.toContain("visuel.png");
      expect(f.complete).toHaveBeenCalledTimes(1);
    },
  );

  it("diagnostique un modèle sans indexable et sans configuration, sans appel IA", async () => {
    const f = fixture();
    delete f.model.retrieval;
    f.model.fields = [{ name: "visuel", label: "Visuel", type: "image", required: false }];
    f.sources.dataSources = {
      models: {
        connaissances: {
          enabled: true,
          mode: "all",
          ficheIds: [],
          fieldUsage: { visuel: "context_and_source" },
        },
      },
    };
    f.listForModelRuntime.mockResolvedValueOnce([
      { ...CONTACT, data: { visuel: "https://example.com/visuel.png", titre: "Ancien titre" } },
    ]);
    vi.stubEnv("ONIR_DATA_SOURCE_TRACE", "1");
    const log = vi.spyOn(console, "info").mockImplementation(() => undefined);
    try {
      const result = await executeUnifiedDataSources(f.input);
      expect(result.sources).toEqual([]);
      expect(result.context).toBe("");
      expect(f.complete).not.toHaveBeenCalled();
      expect(log).toHaveBeenCalledWith(
        "[dataSources]",
        expect.objectContaining({ code: "no_indexable_index_fields" }),
      );
    } finally {
      log.mockRestore();
      vi.unstubAllEnvs();
    }
  });
});

describe("candidats de restitution 02.B", () => {
  it("associe les projections historiques et génériques à la même référence locale", async () => {
    const f = fixture();
    f.model.key = "photos";
    f.model.label = "Photos";
    f.model.fields = [
      { name: "libelle", label: "Libellé", type: "text", required: true },
      { name: "fichier", label: "Fichier", type: "file", required: false },
      { name: "description", label: "Description", type: "textarea", required: false },
    ];
    f.model.retrieval = { mode: "index", indexFields: [{ name: "libelle" }] };
    f.sources.dataSources = {
      models: {
        photos: {
          enabled: true,
          mode: "all",
          ficheIds: [],
          fieldUsage: {
            libelle: "context_and_source",
            fichier: "context_and_source",
            description: "excluded",
          },
        },
      },
    };
    const key =
      "orgs/00000000-0000-4000-8000-000000000001/44444444-4444-4444-4444-444444444444.png";
    f.listForModelRuntime.mockResolvedValueOnce([
      {
        ...CONTACT,
        id: "photo1",
        legacyId: "ancien1",
        data: { libelle: "Création du compte", fichier: key, description: "SECRET" },
      },
      {
        ...CONTACT,
        id: "photo2",
        legacyId: "ancien2",
        data: { libelle: "Autre image", fichier: key, description: "SECRET" },
      },
    ]);
    f.complete.mockResolvedValueOnce('{"ficheIds":["photo1","photo2"]}');
    const result = await resolveUnifiedDataSources({
      ...f.input,
      link: { id: "22222222-2222-2222-2222-222222222222" } as ChatLink,
      deps: {
        fiches: f.input.deps.fiches as unknown as FicheRepository,
        ficheCollectes: f.input.deps.ficheCollectes as unknown as FicheCollecteRepository,
      },
    });
    expect(result.context).toContain("Référence locale : s1");
    expect(result.context).toContain("Ressources candidates disponibles");
    expect(result.context).not.toContain("SECRET");
    expect(result.context).not.toContain(key);
    expect(
      result.candidates.map((candidate) => [
        candidate.ref,
        candidate.source?.id,
        candidate.medias[0]?.id,
      ]),
    ).toEqual([
      ["s1", "photo1", "ancien1"],
      ["s2", "photo2", "ancien2"],
    ]);
    const selected = parseFinalSourceReply(
      '{"content":"Voici une illustration.","usedSourceIds":[],"sourceIds":["s1"]}',
      result.candidates,
    );
    const projection = projectFinalSourceSelection(selected);
    expect(projection.medias.map((media) => media.id)).toEqual(["ancien1"]);
    expect(projection.blocks).toContainEqual(
      expect.objectContaining({
        type: "conversation_sources",
        sources: [expect.objectContaining({ id: "photo1" })],
      }),
    );
    expect(f.listForModelRuntime).toHaveBeenCalledTimes(1);
  });
});

it("projette une sous-fiche composée autorisée sans récupérer une instance enfant", async () => {
  const f = fixture("search");
  const parent: FicheCollecte = {
    ...f.model,
    key: "produits",
    fields: [
      { name: "titre", label: "Titre", type: "text", required: true },
      { name: "detail", label: "Détail", type: "fiche", ficheKey: "details", required: false },
    ],
  };
  const child: FicheCollecte = {
    ...f.model,
    key: "details",
    fields: [
      { name: "couleur", label: "Couleur", type: "text", required: false },
      { name: "secret", label: "Secret", type: "text", required: false },
    ],
  };
  f.sources.dataSources = {
    models: {
      produits: {
        enabled: true,
        mode: "all",
        ficheIds: [],
        fieldUsage: {
          titre: "context_and_source",
          detail: "context_and_source",
          "detail.couleur": "context_and_source",
        },
      },
    },
  };
  f.list.mockResolvedValueOnce([parent, child]);
  f.listForModelRuntime.mockResolvedValueOnce([
    {
      ...CONTACT,
      data: { titre: "Contacts ONIR-CMS", detail: { couleur: "rouge", secret: "SECRET-ENFANT" } },
    },
  ]);
  const result = await executeUnifiedDataSources(f.input);
  expect(result.context).toContain("rouge");
  expect(result.context).not.toContain("SECRET-ENFANT");
  expect(JSON.stringify(result.sources)).toContain("rouge");
  expect(JSON.stringify(result.sources)).not.toContain("SECRET-ENFANT");
  expect(f.listForModelRuntime).toHaveBeenCalledTimes(1);
  expect(f.listForModelRuntime).toHaveBeenCalledWith(
    "00000000-0000-4000-8000-000000000001",
    "link",
    "produits",
    null,
  );
  expect(f.complete).not.toHaveBeenCalled();
});
