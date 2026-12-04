import { describe, expect, it } from "vitest";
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
  completeWithFinalSourceSelection,
  parseFinalSourceReply,
} from "@/application/use-cases/chat/final-source-selection";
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
const pending = projection.blocks.find(
  (block): block is PendingSourceEnrichment =>
    block.type === "source_enrichment" && block.status === "pending",
);
if (pending === undefined) throw new Error("Plan manquant");

function fixture() {
  const informationSources = defaultChatbotInformationSources();
  informationSources.dataSources = { models: { catalogue: { ...policy } } };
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
    blocks: [{ type: "text", text: "Réponse" }, pending],
    medias: [],
    attachments: [],
    createdAt: at,
  } as unknown as ChatMessage;
  let rows = [fiche];
  let configId = "cfg";
  let fail = false;
  let reads = 0;
  let commits = 0;
  const deps: SourceEnrichmentDependencies = {
    organizations: {
      findById: async () =>
        ({ id: org, suspendedAt: null }) as Awaited<
          ReturnType<SourceEnrichmentDependencies["organizations"]["findById"]>
        >,
    },
    links: {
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
    conversations: {
      findMessage: async () => message,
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
