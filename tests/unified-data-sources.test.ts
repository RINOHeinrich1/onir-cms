import { describe, expect, it, vi } from "vitest";
import type { AiClient } from "@/application/ports/ai-client";
import type { FicheCollecteRepository } from "@/application/ports/fiche-collecte-repository";
import type { FicheRepository } from "@/application/ports/fiche-repository";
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
  organizationId: "org",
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
    organizationId: "org",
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
      organizationId: "org",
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
      expect(f.listForModelRuntime).toHaveBeenCalledWith("org", "link", "connaissances", [
        "contact",
      ]);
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
