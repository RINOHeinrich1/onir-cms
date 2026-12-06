import { describe, expect, it } from "vitest";
import type { AiCompletionInput } from "@/application/ports/ai-client";
import { fixedAiClientFactory } from "@/application/ports/ai-client-factory";
import type { SearchTurnIdentity, SearchV2Reader } from "@/application/ports/search-v2-reader";
import {
  createSearchV2Turn,
  searchV2PilotEnabled,
} from "@/application/use-cases/chat/search-v2-turn";
import {
  type SendMessageDependencies,
  sendMessage,
} from "@/application/use-cases/chat/send-message";
import { executeUnifiedDataSources } from "@/application/use-cases/chat/unified-data-sources";
import {
  parseRetrieval,
  resolveModelRetrieval,
} from "@/application/use-cases/fiches/retrieval/model-retrieval";
import { retrieveFicheIds } from "@/application/use-cases/fiches/retrieval/retrieve-fiches";
import type { ChatLink, ChatMessage, Conversation } from "@/domain/entities/chat";
import type { ChatbotConfig } from "@/domain/entities/chatbot-config";
import {
  type ChatbotDataSource,
  defaultChatbotInformationSources,
} from "@/domain/entities/chatbot-information";
import type { Fiche } from "@/domain/entities/fiche";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";
import { buildSearchCatalog, observeSearchCatalog } from "@/domain/search-v2/search-catalog";

const policy: ChatbotDataSource = {
  enabled: true,
  mode: "all",
  ficheIds: [],
  fieldUsage: { nom: "context_and_source", prix: "context", secret: "excluded" },
};
const model: FicheCollecte = {
  id: "model",
  organizationId: "org",
  key: "products",
  label: "Products",
  description: "",
  intent: "",
  instructions: "",
  renderTemplate: "",
  statuses: [],
  version: 1,
  createdBy: null,
  createdAt: "2026-01-01",
  updatedAt: "2026-01-01",
  fields: [
    { name: "nom", label: "Nom", type: "text", required: true },
    { name: "prix", label: "Prix", type: "number", required: false },
    { name: "secret", label: "Secret", type: "text", required: false },
  ],
  retrieval: {
    mode: "search_v2",
    indexFields: [{ name: "nom" }],
    maxCandidates: 40,
    maxResults: 5,
  },
};
const record: Fiche = {
  id: "record",
  organizationId: "org",
  ficheCollecteId: model.id,
  conversationId: null,
  prospectId: null,
  createdBy: null,
  createdAt: "2026-01-01",
  archivee: false,
  data: { nom: "Basket", prix: 120000, secret: "DO_NOT_DISCLOSE" },
};
function fixture() {
  const sources = defaultChatbotInformationSources();
  sources.dataSources = { models: { products: structuredClone(policy) } };
  const config = { id: "config", informationSources: sources } as ChatbotConfig;
  const models = [structuredClone(model)];
  const calls = { list: 0, search: 0, hydrate: 0, create: 0 };
  const seen: SearchTurnIdentity[] = [];
  const prompts: AiCompletionInput[] = [];
  const usage: string[] = [];
  const catalog = buildSearchCatalog(model.fields, [{ name: "nom" }], policy);
  const ctx = {
    catalog,
    maxCandidates: 40,
    maxResults: 5,
    observation: {
      modelLabel: model.label,
      description: "",
      intent: "",
      fields: observeSearchCatalog(catalog),
      samples: [],
      maxCandidates: 40,
    },
  };
  const reader: SearchV2Reader = {
    async observe(identity) {
      seen.push(identity);
      return { ok: true, value: ctx };
    },
    async recheck() {
      return { ok: true, value: undefined };
    },
    async search() {
      calls.search++;
      return { ok: true, value: { candidates: [{ recordId: record.id, score: 3 }] } };
    },
    async hydrate() {
      calls.hydrate++;
      return { ok: true, value: [record] };
    },
  };
  const ai = {
    async complete(input: AiCompletionInput) {
      prompts.push(input);
      await input.onUsage?.({ promptTokens: 1, completionTokens: 1, totalTokens: 2 });
      return JSON.stringify({
        version: 1,
        filters: [],
        strategies: [
          {
            id: "q1",
            priority: 3,
            all: [{ field: "f1", op: "match", mode: "whole_word", terms: ["basket"] }],
          },
        ],
      });
    },
  };
  const conversation = {
    id: "conv",
    organizationId: "org",
    linkId: "link",
    channel: "widget",
    accessMode: "public",
    interventionMode: "ai",
  } as Conversation;
  const turnInput = {
    conversation,
    configId: config.id,
    question: "Basket à moins de 150000 Ar",
    ai,
    createReader: () => {
      calls.create++;
      return reader;
    },
    recordUsage: (op: string) => {
      usage.push(op);
    },
  };
  const turn = createSearchV2Turn(turnInput);
  const input = {
    deps: {
      ficheCollectes: { list: async () => models },
      fiches: {
        listForModelRuntime: async () => {
          calls.list++;
          return [record];
        },
      },
    },
    config,
    organizationId: "org",
    link: { id: "link" } as ChatLink,
    question: "Basket",
    ai,
    recordUsage: turnInput.recordUsage,
    conversationId: "conv",
  };
  return { input, calls, models, turn, turnInput, reader, seen, prompts, usage, sources };
}

describe("Search V2 D1 — runtime pilote", () => {
  it("exige activation ET tenant explicitement autorisé", () => {
    expect(searchV2PilotEnabled("org", undefined, "org")).toBe(false);
    expect(searchV2PilotEnabled("org", "1", undefined)).toBe(false);
    expect(searchV2PilotEnabled("org", "1", "org-other")).toBe(false);
    expect(searchV2PilotEnabled("org", "1", "org-other, org")).toBe(true);
  });
  it("utilise le lecteur et la projection existante sans charger globalement", async () => {
    const f = fixture();
    const result = await executeUnifiedDataSources({ ...f.input, searchV2Turn: f.turn });
    expect(f.calls).toEqual({ list: 0, search: 1, hydrate: 1, create: 1 });
    expect(result.context.includes("Basket")).toBe(true);
    expect(result.context.includes("120000")).toBe(true);
    expect(result.context.includes("DO_NOT_DISCLOSE")).toBe(false);
    expect(result.sources[0]?.fields.map((field) => field.key)).toEqual(["nom"]);
    expect(f.seen[0]?.channelId).toBe("widget");
    expect(f.seen[0]?.expectedModelVersion).toBe(1);
    expect(f.seen[0]?.expectedSource).toEqual(policy);
    expect(JSON.parse(f.prompts[0]?.messages[0]?.content ?? "{}").question).toBe(
      f.turnInput.question,
    );
    expect(f.usage).toEqual(["search_v2_plan"]);
    expect(result.degraded).toBe(false);
  });
  it("port absent : dégradé sans lecture massive ni IA", async () => {
    const f = fixture();
    const result = await executeUnifiedDataSources(f.input);
    expect(result.degraded).toBe(true);
    expect(result.retrieved).toEqual([]);
    expect(f.calls.list).toBe(0);
    expect(f.prompts.length).toBe(0);
  });
  it("refuse le parcours différé, même avec une capacité", async () => {
    const f = fixture();
    const result = await executeUnifiedDataSources({
      ...f.input,
      phase: "deferred",
      searchV2Turn: f.turn,
    });
    expect(result.degraded).toBe(true);
    expect(f.calls.list + f.calls.create).toBe(0);
  });
  it("refuse une configuration V2 de récupération différée", async () => {
    const f = fixture();
    if (!f.sources.dataSources) throw new Error("fixture");
    f.sources.dataSources.models.products = { ...policy, retrievalTiming: "deferred" };
    const result = await executeUnifiedDataSources({ ...f.input, searchV2Turn: f.turn });
    expect(result.degraded).toBe(true);
    expect(f.calls.list + f.calls.create).toBe(0);
  });
  it("aucun chargement global ni fallback après révocation", async () => {
    const f = fixture();
    f.reader.observe = async () => ({ ok: false, code: "UNAUTHORIZED" });
    const result = await executeUnifiedDataSources({ ...f.input, searchV2Turn: f.turn });
    expect(result.degraded).toBe(true);
    expect(result.context).toBe("");
    expect(f.calls.list + f.calls.search).toBe(0);
    expect(f.prompts.length).toBe(0);
  });
  it("un seul appel Search V2 par tour même en parallèle", async () => {
    const f = fixture();
    const result = await Promise.all([f.turn.run(model, policy), f.turn.run(model, policy)]);
    expect(result.map((entry: { status: string }) => entry.status)).toEqual(["ok", "failed"]);
    expect(f.calls.create).toBe(1);
    expect(f.prompts.length).toBe(1);
  });
  it("deux modèles V2 : aucun deuxième appel ni fallback", async () => {
    const f = fixture();
    f.models.push({ ...model, id: "second", key: "second" });
    if (!f.sources.dataSources) throw new Error("fixture");
    f.sources.dataSources.models.second = policy;
    const result = await executeUnifiedDataSources({ ...f.input, searchV2Turn: f.turn });
    expect(result.degraded).toBe(true);
    expect(result.sources.length).toBe(1);
    expect(f.calls.create).toBe(1);
    expect(f.calls.list).toBe(0);
  });
  it("refuse une conversation interne et un modèle d'un autre tenant", async () => {
    const f = fixture();
    const internal = createSearchV2Turn({
      ...f.turnInput,
      conversation: { ...f.turnInput.conversation, accessMode: "internal" },
    });
    expect((await internal.run(model, policy)).status).toBe("failed");
    expect((await f.turn.run({ ...model, organizationId: "other" }, policy)).status).toBe("failed");
    expect(f.calls.create).toBe(0);
  });
  it("index V2 vide ne redevient pas index historique", async () => {
    const f = fixture();
    f.models[0] = { ...model, retrieval: { mode: "search_v2", indexFields: [] } };
    expect(parseRetrieval(f.models[0].retrieval)).toBe(null);
    expect(resolveModelRetrieval(f.models[0]).mode).toBe("search_v2");
    const result = await executeUnifiedDataSources({ ...f.input, searchV2Turn: f.turn });
    expect(result.degraded).toBe(true);
    expect(f.calls.list + f.calls.create).toBe(0);
  });
  it("un mode V2 reçu par l'ancien orchestrateur ne devient pas hybride", async () => {
    let calls = 0;
    const result = await retrieveFicheIds({
      mode: "search_v2",
      search: async () => {
        calls++;
        return ["record"];
      },
    });
    expect(result.ids).toEqual([]);
    expect(result.fallbackUsed).toBe(false);
    expect(calls).toBe(0);
  });
  it("les modes historiques restent utilisables", async () => {
    const f = fixture();
    f.models[0] = { ...model, retrieval: { mode: "search", indexFields: [{ name: "nom" }] } };
    const result = await executeUnifiedDataSources({ ...f.input, searchV2Turn: f.turn });
    expect(result.degraded).toBe(false);
    expect(f.calls.list).toBe(1);
    expect(f.calls.create).toBe(0);
    expect(result.sources.length).toBe(1);
  });
});

function message(
  role: "user" | "assistant",
  content: string,
  blocks: ChatMessage["blocks"] = [],
): ChatMessage {
  return {
    id: role,
    conversationId: "conv",
    role,
    content,
    blocks,
    medias: [],
    mediasComputed: true,
    authorUserId: null,
    authorName: null,
    attachments: [],
    createdAt: "2026-01-01",
  };
}
async function sendFixture(mission: "inform" | "hybrid" | undefined, enabled: boolean) {
  const f = fixture();
  const config: ChatbotConfig = {
    ...f.input.config,
    organizationId: "org",
    chatLinkId: "link",
    version: 1,
    behaviorMode: "guided",
    collectionMode: "ai",
    systemPrompt: "",
    fiches: [],
    dataSelection: { mode: "all", connaissanceIds: [], mediaIds: [] },
    simple: {
      role: "assistant",
      objective: "informer",
      language: { mode: "auto" },
      tone: "",
      guardrails: [],
      extraInstructions: "",
    },
    createdBy: null,
    createdAt: "2026-01-01",
    ...(mission === undefined ? {} : { mission }),
  };
  const operations: string[] = [];
  const ai = {
    async complete(input: AiCompletionInput) {
      if (input.system.startsWith("Tu construis exclusivement")) return f.input.ai.complete(input);
      if (input.system.includes("routeur d'intention"))
        return JSON.stringify({
          intent: "inform",
          confidence: 1,
          needsSources: true,
          sources: [{ source: "data", query: "basket" }],
        });
      if (enabled) {
        expect(input.system.includes("Basket")).toBe(true);
        expect(input.system.includes("DO_NOT_DISCLOSE")).toBe(false);
        return JSON.stringify({
          content: "Basket disponible",
          usedSourceIds: ["s1"],
          sourceIds: ["s1"],
        });
      }
      expect(input.system.includes("temporairement indisponibles")).toBe(true);
      return "Source indisponible";
    },
  };
  const deps = {
    organizations: { findById: async () => ({ suspendedAt: null }) },
    links: {
      findById: async () => ({
        id: "link",
        organizationId: "org",
        actif: true,
        currentConfigId: config.id,
        type: "standard",
        sources: { connaissances: false, phototheque: false, lien: false },
        aiProviderId: null,
        aiModel: null,
        quotas: { maxFiches: null, maxTokens: null, fichesGenerated: 0, tokensUsed: 0 },
      }),
      recordAiUsage: async (_org: string, _link: string, usage: { operation: string }) => {
        operations.push(usage.operation);
      },
    },
    conversations: {
      findByIdPublic: async () => ({
        ...f.turnInput.conversation,
        statut: "en_cours",
        prospectId: null,
      }),
      listMessages: async () => [message("user", f.turnInput.question)],
      appendMessage: async (
        _org: string,
        _conv: string,
        role: "user" | "assistant",
        content: string,
        _attachments?: string[],
        _author?: string | null,
        blocks: ChatMessage["blocks"] = [],
      ) => message(role, content, blocks),
    },
    prospects: {},
    connaissances: {},
    medias: {},
    attachments: {
      listByConversation: async () => [],
      listByIds: async () => [],
      countForField: async () => 0,
    },
    ...f.input.deps,
    configs: { findById: async () => config },
    ai: fixedAiClientFactory(ai),
    ...(enabled ? { createSearchV2Reader: f.turnInput.createReader } : {}),
  } as unknown as SendMessageDependencies;
  const result = await sendMessage(deps, { conversationId: "conv", content: f.turnInput.question });
  expect(f.calls.list).toBe(0);
  expect(f.calls.create).toBe(enabled ? 1 : 0);
  expect(operations.filter((op) => op === "search_v2_plan").length).toBe(enabled ? 1 : 0);
  expect(result.message?.blocks.some((block) => block.type === "conversation_sources")).toBe(
    enabled,
  );
  return result;
}

describe("Search V2 D1 — sendMessage jusqu'à la réponse", () => {
  it("mission inform", async () => {
    await sendFixture("inform", true);
  });
  it("mission hybrid", async () => {
    await sendFixture("hybrid", true);
  });
  it("configuration unifiée sans mission", async () => {
    await sendFixture(undefined, true);
  });
  it("feature flag absent : réponse dégradée, aucune lecture globale", async () => {
    await sendFixture("inform", false);
  });
});
