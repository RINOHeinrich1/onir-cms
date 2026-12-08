import { describe, expect, it } from "vitest";
import {
  projectFinalSourceSelection,
  projectReplyCandidate,
} from "@/application/use-cases/chat/conversation-reply-projection";
import { conversationSourcePayload } from "@/application/use-cases/chat/conversation-source-dto";
import {
  projectConversationSource,
  publicConversationSource,
} from "@/application/use-cases/chat/conversation-source-projection";
import { completeWithFinalSourceSelection } from "@/application/use-cases/chat/final-source-selection";
import {
  type MissionReplyDependencies,
  runMissionReply,
} from "@/application/use-cases/chat/mission-reply";
import type { ChatLink, Conversation } from "@/domain/entities/chat";
import type { ChatbotConfig } from "@/domain/entities/chatbot-config";
import {
  type ChatbotDataSource,
  defaultChatbotInformationSources,
  parseChatbotInformationSources,
} from "@/domain/entities/chatbot-information";
import type { Fiche } from "@/domain/entities/fiche";
import type { FicheCollecte } from "@/domain/entities/fiche-collecte";
import { parseSourceEnrichmentBlock } from "@/domain/source-enrichment";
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
};
const source = publicConversationSource(
  projectConversationSource(fiche, model, link, { models: [model], policy }),
  policy,
);
if (source === null) throw new Error("Source de test manquante");

const candidate = projectReplyCandidate("s1", source, { connaissances: [], medias: [] });
const legacyPending = {
  type: "source_enrichment",
  contractVersion: 1,
  status: "pending",
  configId: "cfg",
  refs: [{ id: "fiche", modelKey: "catalogue", digest: "a".repeat(64) }],
  search: { modelKeys: ["catalogue"], query: "Produit A", expiresAt: Date.now() + 60000 },
} as const;

describe("08.D2 — sources synchrones, historique en lecture seule", () => {
  it("ignore les timings des anciens snapshots sans modifier les politiques ni les sélections", () => {
    const selected = { ...policy, mode: "selected", ficheIds: [] };
    const parsed = parseChatbotInformationSources({
      dataSources: {
        models: {
          catalogue: { ...selected, retrievalTiming: "deferred", restitutionTiming: "deferred" },
        },
      },
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error("Config invalide");
    expect(parsed.value.dataSources?.models.catalogue).toEqual(selected);
  });
  it("ignore une demande de différé du fournisseur IA et publie les sources sélectionnées une fois", async () => {
    const prompts: string[] = [];
    const reply = await completeWithFinalSourceSelection({
      ai: {
        complete: async ({ system }) => {
          prompts.push(system);
          return JSON.stringify({
            content: "Réponse",
            usedSourceIds: [],
            sourceIds: ["s1"],
            deferredSourceIds: ["s1"],
          });
        },
      },
      system: "Système",
      messages: [],
      maxTokens: 400,
      candidates: [candidate],
      trace: { organizationId: org, linkId: link, configId: "cfg" },
    });
    const payload = conversationSourcePayload(projectFinalSourceSelection(reply).blocks);
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).not.toContain("deferredSourceIds");
    expect(payload.sources).toEqual([source]);
    expect(payload.sourceEnrichment).toBeUndefined();
    expect(JSON.stringify(payload)).not.toContain("CONFIDENTIEL");
  });
  it("neutralise un ancien pending sans supprimer les sources déjà persistées", () => {
    const marker = parseSourceEnrichmentBlock(legacyPending);
    if (marker === null) throw new Error("Plan historique invalide");
    const blocks = parseMessageBlocks([
      { type: "text", text: "Texte" },
      ...projectFinalSourceSelection({ used: [], presented: [candidate] }).blocks,
      marker,
    ]);
    const dto = conversationSourcePayload(blocks);
    expect(dto.sourceEnrichment).toBe("empty");
    expect(dto.sources).toEqual([source]);
    expect(dto.blocks).toEqual([{ type: "text", text: "Texte" }]);
    expect(JSON.stringify(dto)).not.toContain("modelKeys");
  });
  it("conserve les états terminaux historiques", () => {
    const blocks = projectFinalSourceSelection({ used: [], presented: [candidate] }).blocks;
    for (const status of ["completed", "empty"] as const) {
      const dto = conversationSourcePayload([
        ...blocks,
        { type: "source_enrichment", contractVersion: 1, status },
      ]);
      expect(dto.sourceEnrichment).toBe(status);
      expect(dto.sources).toEqual([source]);
    }
  });
  it("inform lit tous les modèles activés avant la réponse, sans routeur de différé", async () => {
    const info = defaultChatbotInformationSources();
    info.dataSources = { models: { catalogue: policy, principal: policy } };
    const reads: string[] = [];
    const prompts: string[] = [];
    const config = {
      id: "cfg",
      organizationId: org,
      chatLinkId: link,
      mission: "inform",
      behaviorMode: "guided",
      collectionMode: "ai",
      systemPrompt: "",
      fiches: [],
      informationSources: info,
      simple: {
        role: "Assistant",
        objective: "Informer",
        language: { mode: "auto" },
        tone: "",
        guardrails: [],
        extraInstructions: "",
      },
    } as unknown as ChatbotConfig;
    const reply = await runMissionReply({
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
            return key === "catalogue" ? [fiche] : [{ ...fiche, id: "principal-id" }];
          },
        },
      } as unknown as MissionReplyDependencies,
      organizationId: org,
      link: { id: link, type: "standard" } as ChatLink,
      config,
      conversation: { id: "conversation", organizationId: org, linkId: link } as Conversation,
      content: "Produit A",
      history: [],
      recordUsage: () => undefined,
      activeInstance: null,
      ai: {
        complete: async ({ system, messages }) => {
          prompts.push(system);
          if (system.startsWith("Tu sélectionnes des fiches"))
            return JSON.stringify({
              ficheIds: messages[0]?.content.includes("principal-id")
                ? ["principal-id"]
                : ["fiche"],
            });
          expect(reads.sort()).toEqual(["catalogue", "principal"]);
          return JSON.stringify({
            content: "Réponse",
            usedSourceIds: ["s1"],
            sourceIds: ["s1"],
            deferredSourceIds: ["s1"],
          });
        },
      },
    });
    if (reply === null) throw new Error("Réponse manquante");
    expect(reply.blocks.some((block) => block.type === "source_enrichment")).toBe(false);
    expect(conversationSourcePayload(reply.blocks).sources?.length).toBe(1);
    expect(prompts.some((prompt) => prompt.includes("routeur d'intention"))).toBe(false);
  });
});
