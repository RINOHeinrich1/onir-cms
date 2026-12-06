import { describe, expect, it } from "vitest";

function required<T>(value: T | undefined, label: string): T {
  if (value === undefined) throw new Error(`Fixture incomplète : ${label}`);
  return value;
}

import { fixedAiClientFactory } from "@/application/ports/ai-client-factory";
import {
  completeSourceEnrichment,
  type SourceEnrichmentDependencies,
} from "@/application/use-cases/chat/complete-source-enrichment";
import {
  projectFinalSourceSelection,
  projectReplyCandidate,
} from "@/application/use-cases/chat/conversation-reply-projection";
import { conversationSourcePayload } from "@/application/use-cases/chat/conversation-source-dto";
import {
  projectConversationSource,
  publicConversationSource,
} from "@/application/use-cases/chat/conversation-source-projection";
import {
  deferredModelsForIntent,
  eligibleDeferredModels,
} from "@/application/use-cases/chat/deferred-retrieval-plan";
import {
  completeWithFinalSourceSelection,
  parseFinalSourceReply,
} from "@/application/use-cases/chat/final-source-selection";
import {
  analyzeChatbotIntent,
  type IntentAnalysis,
} from "@/application/use-cases/chat/intent-analysis";
import type { LegacyMedia } from "@/application/use-cases/chat/legacy-source-projection";
import type { ChatMessage, Conversation } from "@/domain/entities/chat";
import type { ChatbotConfig } from "@/domain/entities/chatbot-config";
import {
  type ChatbotDataSource,
  defaultChatbotInformationSources,
  parseChatbotInformationSources,
} from "@/domain/entities/chatbot-information";
import type { Fiche } from "@/domain/entities/fiche";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";
import {
  type PendingSourceEnrichment,
  parseSourceEnrichmentBlock,
} from "@/domain/source-enrichment";
import { parseMessageBlocks } from "@/domain/tool-blocks";

const org = "11111111-1111-1111-1111-111111111111";
const link = "22222222-2222-2222-2222-222222222222";
const at = new Date(0).toISOString();
const model: FicheCollecte = {
  id: "model",
  organizationId: org,
  key: "catalogue",
  label: "Catalogue",
  description: "",
  intent: "",
  instructions: "",
  renderTemplate: "",
  statuses: [],
  version: 1,
  createdBy: null,
  createdAt: at,
  updatedAt: at,
  fields: [
    { name: "nom", label: "Nom", type: "text", required: false },
    { name: "secret", label: "Secret", type: "text", required: false },
  ],
};
const fiche: Fiche = {
  id: "fiche",
  organizationId: org,
  conversationId: null,
  prospectId: null,
  createdBy: null,
  archivee: false,
  createdAt: at,
  data: { nom: "Produit A", secret: "CONFIDENTIEL" },
};
const policy: ChatbotDataSource = {
  enabled: true,
  mode: "all",
  ficheIds: [],
  fieldUsage: { nom: "context_and_source" },
  restitutionTiming: "deferred",
};
const source = publicConversationSource(
  projectConversationSource(fiche, model, link, { models: [model], policy }),
  policy,
);
if (source === null) throw new Error("Source de test manquante");
const candidate = projectReplyCandidate("s1", source, { connaissances: [], medias: [] }, true);
const legacyCandidate = projectReplyCandidate(
  "s2",
  source,
  { connaissances: [], medias: [{ id: "legacy", type: "photo" } as LegacyMedia] },
  true,
);
const envelope = (used: string[], shown: string[], deferred: unknown) =>
  JSON.stringify({
    content: "Réponse",
    usedSourceIds: used,
    sourceIds: shown,
    deferredSourceIds: deferred,
  });
const selection = parseFinalSourceReply(envelope([], ["s1"], ["s1"]), [candidate]);
const projection = projectFinalSourceSelection(selection, "cfg");
const pendingBlock = projection.blocks.find(
  (block): block is PendingSourceEnrichment =>
    block.type === "source_enrichment" && block.status === "pending",
);
if (pendingBlock === undefined) throw new Error("Plan manquant");
const pending: PendingSourceEnrichment = pendingBlock;

function fixture(marker: PendingSourceEnrichment = pending) {
  const informationSources = defaultChatbotInformationSources();
  informationSources.dataSources = {
    models: {
      catalogue: {
        ...policy,
        ...(marker.search === undefined ? {} : { retrievalTiming: "deferred" }),
      },
    },
  };
  const config = { id: "cfg", informationSources } as ChatbotConfig;
  const conversation = {
    id: "conversation",
    linkId: link,
    organizationId: org,
    interventionMode: "ai",
  } as Conversation;
  let message = {
    id: "message",
    conversationId: conversation.id,
    role: "assistant",
    content: "Réponse",
    blocks: [{ type: "text", text: "Réponse" }, marker],
    medias: [],
    attachments: [],
    createdAt: at,
  } as unknown as ChatMessage;
  let rows = [fiche];
  let configId = "cfg";
  let fail = false;
  let reads = 0;
  let commits = 0;
  let claims = 0;
  let aiCalls = 0;
  const operations: string[] = [];
  const deps: SourceEnrichmentDependencies = {
    organizations: {
      findById: async () =>
        ({ id: org, suspendedAt: null }) as Awaited<
          ReturnType<SourceEnrichmentDependencies["organizations"]["findById"]>
        >,
    },
    links: {
      recordAiUsage: async (_organizationId, _linkId, usage) => {
        operations.push(usage.operation);
        return null;
      },
      findById: async () =>
        ({ id: link, actif: true, expiresAt: null, currentConfigId: configId }) as Awaited<
          ReturnType<SourceEnrichmentDependencies["links"]["findById"]>
        >,
    },
    configs: { currentForLink: async () => ({ ...config, id: configId }) },
    ficheCollectes: { list: async () => [model] },
    fiches: {
      listForModelRuntime: async () => {
        reads++;
        if (fail) throw new Error("repository down");
        return rows;
      },
    },
    ai: fixedAiClientFactory({
      complete: async ({ system, onUsage }) => {
        aiCalls++;
        await onUsage?.({ promptTokens: 10, completionTokens: 5, totalTokens: 15 });
        return system.startsWith("Tu sélectionnes des fiches")
          ? '{"ficheIds":["fiche"]}'
          : envelope([], ["s1"], []);
      },
    }),
    conversations: {
      findMessage: async () => message,
      claimSourceEnrichment: async (_org, _conversation, _message, expected, claimed) => {
        if (!message.blocks.some((block) => block === expected)) return false;
        claims++;
        message = {
          ...message,
          blocks: message.blocks.map((block) => (block === expected ? claimed : block)),
        };
        return true;
      },
      completeSourceEnrichment: async (_org, _conversation, _message, marker, blocks, guards) => {
        if (!message.blocks.some((block) => block === marker)) return null;
        if (blocks.length > 1) expect(guards.sources.map((entry) => entry.id)).toEqual([fiche.id]);
        commits++;
        message = {
          ...message,
          blocks: [...message.blocks.filter((block) => block !== marker), ...blocks],
        };
        return message;
      },
    },
  };
  return {
    deps,
    conversation,
    config,
    run: () => completeSourceEnrichment(deps, conversation, message.id),
    setRows: (value: Fiche[]) => {
      rows = value;
    },
    changeConfig: () => {
      configId = "cfg2";
    },
    fail: () => {
      fail = true;
    },
    counts: () => ({ reads, commits }),
    searchCounts: () => ({ claims, aiCalls }),
    operations: () => [...operations],
    message: () => message,
  };
}

describe("publication différée des sources — 05.A", () => {
  it("persiste une politique additive et refuse une valeur inconnue", () => {
    const parsed = parseChatbotInformationSources({
      dataSources: { models: { catalogue: policy } },
    });
    expect(parsed.ok).toBe(true);
    if (parsed.ok)
      expect(parsed.value.dataSources?.models.catalogue?.restitutionTiming).toBe("deferred");
    expect(
      parseChatbotInformationSources({
        dataSources: { models: { catalogue: { ...policy, restitutionTiming: "other" } } },
      }).ok,
    ).toBe(false);
  });
  it("ne diffère que les sources présentées, autorisées et non utilisées", () => {
    expect(selection.deferred?.map((entry) => entry.ref)).toEqual(["s1"]);
    expect(
      parseFinalSourceReply(envelope(["s1"], ["s1"], ["s1"]), [candidate]).deferred,
    ).toBeUndefined();
    expect(parseFinalSourceReply(envelope([], [], ["s1"]), [candidate]).deferred).toBeUndefined();
    expect(
      parseFinalSourceReply(envelope([], ["s2"], ["s2"]), [legacyCandidate]).deferred,
    ).toBeUndefined();
    expect(
      parseFinalSourceReply(envelope([], ["s1"], ["s1", {}]), [candidate]).deferred,
    ).toBeUndefined();
    expect(
      parseFinalSourceReply(envelope([], ["s1", "bad"], ["s1"]), [candidate]).deferred,
    ).toBeUndefined();
  });
  it("un client historique reçoit toujours la source immédiatement", () => {
    expect(
      conversationSourcePayload(projectFinalSourceSelection(selection).blocks).sources,
    ).toEqual([source]);
    expect(
      conversationSourcePayload(projectFinalSourceSelection(selection).blocks).sourceEnrichment,
    ).toBeUndefined();
  });
  it("un seul appel IA, sans nouvelle génération lors de la publication", async () => {
    let calls = 0;
    const reply = await completeWithFinalSourceSelection({
      ai: {
        complete: async () => {
          calls++;
          return envelope([], ["s1"], ["s1"]);
        },
      },
      system: "Test",
      messages: [{ role: "user", content: "Question" }],
      maxTokens: 400,
      candidates: [candidate],
      allowDeferred: true,
      trace: { organizationId: org, linkId: link, configId: "cfg" },
    });
    expect(calls).toBe(1);
    expect(reply.deferred?.length).toBe(1);
    expect(
      conversationSourcePayload(projectFinalSourceSelection(reply, "cfg").blocks).sourceEnrichment,
    ).toBe("pending");
  });
  it("masque le plan interne et ne persiste aucune valeur métier en attente", () => {
    expect(parseMessageBlocks(JSON.parse(JSON.stringify(projection.blocks)))).toEqual(
      projection.blocks,
    );
    expect(JSON.stringify(pending)).not.toContain("Produit A");
    expect(JSON.stringify(pending)).not.toContain("CONFIDENTIEL");
    expect(conversationSourcePayload(projection.blocks)).toEqual({
      blocks: [],
      sourceEnrichment: "pending",
    });
    expect(
      parseSourceEnrichmentBlock({ ...pending, refs: [{ ...pending.refs[0], digest: "bad" }] }),
    ).toBeNull();
  });
  it("publie uniquement le plan revalidé et relit le résultat terminal", async () => {
    const f = fixture();
    const first = await f.run();
    expect(conversationSourcePayload(first.blocks).sources).toEqual([source]);
    expect(conversationSourcePayload(first.blocks).sourceEnrichment).toBe("completed");
    expect(first.content).toBe("Réponse");
    expect(await f.run()).toEqual(first);
    expect(f.counts()).toEqual({ reads: 1, commits: 1 });
  });
  it("deux requêtes concurrentes ne publient pas deux fois", async () => {
    const f = fixture();
    const results = await Promise.all([f.run(), f.run()]);
    expect(
      results.map((message) => conversationSourcePayload(message.blocks).sources?.length),
    ).toEqual([1, 1]);
    expect(f.counts().commits).toBe(1);
  });
  it("annule le plan si la configuration change", async () => {
    const f = fixture();
    f.changeConfig();
    const result = conversationSourcePayload((await f.run()).blocks);
    expect(result.sourceEnrichment).toBe("empty");
    expect(result.sources).toBeUndefined();
    expect(f.counts().reads).toBe(0);
  });
  it("n'expose pas une fiche révoquée ou modifiée", async () => {
    for (const rows of [
      [],
      [{ ...fiche, data: { nom: "NOUVELLE VALEUR" } }],
      [{ ...fiche, organizationId: "other" }],
    ]) {
      const f = fixture();
      f.setRows(rows);
      const result = conversationSourcePayload((await f.run()).blocks);
      expect(result.sourceEnrichment).toBe("empty");
      expect(result.sources).toBeUndefined();
    }
  });
  it("refuse une conversation qui ne possède pas le message", async () => {
    const f = fixture();
    let denied = false;
    try {
      await completeSourceEnrichment(f.deps, { ...f.conversation, id: "foreign" }, "message");
    } catch {
      denied = true;
    }
    expect(denied).toBe(true);
    expect(f.counts().commits).toBe(0);
  });
  it("un échec transitoire ne consomme pas le plan ni le texte", async () => {
    const f = fixture();
    f.fail();
    let failed = false;
    try {
      await f.run();
    } catch {
      failed = true;
    }
    expect(failed).toBe(true);
    expect(conversationSourcePayload(f.message().blocks).sourceEnrichment).toBe("pending");
    expect(f.message().content).toBe("Réponse");
    expect(f.counts().commits).toBe(0);
  });
});

function searchPlan(expiresAt = Date.now() + 60_000): PendingSourceEnrichment {
  return {
    ...pending,
    refs: [],
    search: { modelKeys: ["catalogue"], query: "Produit A", expiresAt },
  };
}

describe("recherche différée 05.B", () => {
  const base = required(fixture(searchPlan()).config.informationSources, "informationSources");
  const dataSources = required(base.dataSources, "dataSources");
  const sources = {
    ...base,
    dataSources: {
      models: {
        ...dataSources.models,
        principal: { ...policy, restitutionTiming: "immediate" as const },
      },
    },
  };
  const analysis: IntentAnalysis = {
    intent: "inform",
    confidence: 0.99,
    needsSources: true,
    sources: [{ source: "data", query: "Produit A" }],
    fallback: false,
    explicitResourceRequest: false,
    deferredModelKeys: ["catalogue"],
  };
  it("exige une option distincte de la publication différée et un modèle principal", () => {
    expect(eligibleDeferredModels(sources)).toEqual(["catalogue"]);
    expect(deferredModelsForIntent(sources, analysis)).toEqual(["catalogue"]);
    expect(deferredModelsForIntent(base, analysis)).toEqual([]);
    expect(
      deferredModelsForIntent(sources, { ...analysis, deferredModelKeys: ["principal"] }),
    ).toEqual([]);
  });
  it("ne reporte pas une demande explicite, ambiguë, un fallback ou une liste inconnue", () => {
    const { explicitResourceRequest: _explicit, ...missingDeclaration } = analysis;
    expect(deferredModelsForIntent(sources, missingDeclaration)).toEqual([]);
    for (const changes of [
      { explicitResourceRequest: true },
      { confidence: 0.89 },
      { fallback: true },
      { deferredModelKeys: ["unknown"] },
      { deferredModelKeys: ["catalogue", "catalogue"] },
      { needsSources: false },
    ]) {
      expect(deferredModelsForIntent(sources, { ...analysis, ...changes })).toEqual([]);
    }
  });
  it("réutilise l'analyseur existant sans modifier la réponse des clients anciens", async () => {
    const input = {
      message: "Produit A",
      history: [],
      mission: "inform" as const,
      sources,
      allowedSources: ["data" as const],
      collectionActive: false,
      ai: { complete: async () => JSON.stringify(analysis) },
    };
    expect(
      deferredModelsForIntent(
        sources,
        await analyzeChatbotIntent({ ...input, deferredEligibleModels: ["catalogue"] }),
      ),
    ).toEqual(["catalogue"]);
    expect(deferredModelsForIntent(sources, await analyzeChatbotIntent(input))).toEqual([]);
  });
  it("valide un plan sans références, masque sa requête et refuse les plans invalides", () => {
    const plan = searchPlan();
    expect(parseSourceEnrichmentBlock(plan)).toEqual(plan);
    expect(conversationSourcePayload([plan])).toEqual({ blocks: [], sourceEnrichment: "pending" });
    expect(
      parseSourceEnrichmentBlock({ ...plan, search: { ...plan.search, modelKeys: [] } }),
    ).toBeNull();
    expect(
      parseSourceEnrichmentBlock({ ...plan, search: { ...plan.search, claim: "bad" } }),
    ).toBeNull();
    expect(parseSourceEnrichmentBlock({ ...plan, search: undefined })).toBeNull();
  });
  it("réserve le travail avant l'IA, sélectionne et publie une seule fois", async () => {
    const f = fixture(searchPlan());
    await Promise.all([f.run(), f.run()]);
    expect(f.searchCounts()).toEqual({ claims: 1, aiCalls: 2 });
    const latest = await f.run();
    expect(conversationSourcePayload(latest.blocks).sources).toEqual([source]);
    expect(conversationSourcePayload(latest.blocks).sourceEnrichment).toBe("completed");
    expect(latest.content).toBe("Réponse");
    expect(f.searchCounts()).toEqual({ claims: 1, aiCalls: 2 });
    expect(f.operations()).toEqual([
      "data_source_deferred_selection",
      "source_enrichment_selection",
    ]);
    expect(f.counts().commits).toBe(1);
  });
  it("expire une tâche non commencée ou réservée sans relancer l'IA", async () => {
    const expired = searchPlan(Date.now() - 1);
    for (const plan of [
      expired,
      {
        ...expired,
        search: {
          ...required(expired.search, "expired.search"),
          claim: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
        },
      },
    ]) {
      const f = fixture(plan);
      expect(conversationSourcePayload((await f.run()).blocks).sourceEnrichment).toBe("empty");
      expect(f.searchCounts()).toEqual({ claims: 0, aiCalls: 0 });
    }
  });
  it("ne lance aucune IA si la configuration a changé", async () => {
    const f = fixture(searchPlan());
    f.changeConfig();
    expect(conversationSourcePayload((await f.run()).blocks).sourceEnrichment).toBe("empty");
    expect(f.searchCounts()).toEqual({ claims: 0, aiCalls: 0 });
  });
  it("un claim en cours reste pending sans nouvel appel", async () => {
    const plan = searchPlan();
    const f = fixture({
      ...plan,
      search: {
        ...required(plan.search, "plan.search"),
        claim: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
      },
    });
    expect(conversationSourcePayload((await f.run()).blocks).sourceEnrichment).toBe("pending");
    expect(f.searchCounts()).toEqual({ claims: 0, aiCalls: 0 });
  });
});

describe("orchestration 05.B avant réponse", () => {
  it("ne lit pas le modèle différé avant la réponse, mais le garde synchrone si explicite ou sans opt-in", async () => {
    const { runMissionReply } = await import("@/application/use-cases/chat/mission-reply");
    for (const scenario of ["deferred", "explicit", "old-client", "empty-primary"] as const) {
      const f = fixture(searchPlan());
      const info = f.config.informationSources;
      if (info?.dataSources === undefined) throw new Error("Config manquante");
      info.dataSources.models.principal = { ...policy, restitutionTiming: "immediate" };
      const reads: string[] = [];
      const config: ChatbotConfig = {
        ...f.config,
        mission: "inform",
        behaviorMode: "guided",
        collectionMode: "ai",
        systemPrompt: "",
        fiches: [],
        simple: {
          role: "Assistant",
          objective: "Informer",
          language: { mode: "auto" },
          tone: "",
          guardrails: [],
          extraInstructions: "",
        },
      };
      const ai = {
        complete: async ({
          system,
          messages,
        }: {
          system: string;
          messages: readonly { content: string }[];
        }) => {
          if (system.includes("routeur d'intention"))
            return JSON.stringify({
              intent: "inform",
              confidence: 0.99,
              needsSources: true,
              sources: [{ source: "data", query: "Produit A" }],
              explicitResourceRequest: scenario === "explicit",
              deferredModelKeys: ["catalogue"],
            });
          if (system.startsWith("Tu sélectionnes des fiches"))
            return JSON.stringify({
              ficheIds: messages[0]?.content.includes("principal-id")
                ? ["principal-id"]
                : ["fiche"],
            });
          return JSON.stringify({
            content: "Réponse principale",
            usedSourceIds: ["s1"],
            sourceIds: ["s1"],
          });
        },
      };
      const result = await runMissionReply({
        deps: {
          ficheCollectes: {
            list: async () => [
              model,
              { ...model, id: "principal-model", key: "principal", label: "Principal" },
            ],
          },
          fiches: {
            listForModelRuntime: async (_org: string, _link: string, key: string) => {
              reads.push(key);
              return key === "catalogue"
                ? [fiche]
                : scenario === "empty-primary"
                  ? []
                  : [{ ...fiche, id: "principal-id" }];
            },
          },
        } as unknown as import("@/application/use-cases/chat/mission-reply").MissionReplyDependencies,
        organizationId: org,
        link: { id: link, type: "standard" } as import("@/domain/entities/chat").ChatLink,
        config,
        conversation: f.conversation,
        content: "Produit A",
        history: [],
        ai,
        recordUsage: () => undefined,
        activeInstance: null,
        deferSources: scenario !== "old-client",
      });
      if (result === null) throw new Error("Réponse manquante");
      const plan = result.blocks.find(
        (block) => block.type === "source_enrichment" && block.status === "pending",
      );
      if (scenario === "deferred") {
        expect(reads).toEqual(["principal"]);
        expect(
          plan?.type === "source_enrichment" && plan.status === "pending"
            ? plan.search?.modelKeys
            : null,
        ).toEqual(["catalogue"]);
      } else {
        expect(reads.includes("catalogue")).toBe(true);
        expect(plan).toBeUndefined();
      }
    }
  });
});
