import { describe, expect, it, vi } from "vitest";
import type { AiClientFactory } from "@/application/ports/ai-client-factory";
import type { AttachmentRepository } from "@/application/ports/attachment-repository";
import type { ChatLinkRepository } from "@/application/ports/chat-link-repository";
import type { ChatbotConfigRepository } from "@/application/ports/chatbot-config-repository";
import type { ConnaissanceRepository } from "@/application/ports/connaissance-repository";
import type { ConversationRepository } from "@/application/ports/conversation-repository";
import type { FicheCollecteRepository } from "@/application/ports/fiche-collecte-repository";
import type { FicheRepository } from "@/application/ports/fiche-repository";
import type { MediaRepository } from "@/application/ports/media-repository";
import type { OrganizationAiQuotaRepository } from "@/application/ports/organization-ai-quota-repository";
import type { OrganizationRepository } from "@/application/ports/organization-repository";
import type { ProspectRepository } from "@/application/ports/prospect-repository";
import { sendMessage } from "@/application/use-cases/chat/send-message";
import type { ChatMessage } from "@/domain/entities/chat";
import type { ChatbotConfig } from "@/domain/entities/chatbot-config";
import { defaultChatbotInformationSources } from "@/domain/entities/chatbot-information";

const SIMPLE = {
  role: "assistant",
  objective: "informer",
  language: { mode: "auto" as const },
  tone: "",
  guardrails: [],
  extraInstructions: "",
};

function config(): ChatbotConfig {
  const sources = defaultChatbotInformationSources();
  sources.connaissances.enabled = true;
  return {
    id: "cfg-1",
    organizationId: "org-1",
    chatLinkId: "link-1",
    version: 2,
    mission: "inform",
    informationSources: sources,
    behaviorMode: "guided",
    collectionMode: "ai",
    systemPrompt: "",
    simple: SIMPLE,
    fiches: [],
    dataSelection: { mode: "all", connaissanceIds: [], mediaIds: [] },
    searchTool: {
      enabled: false,
      ficheTypes: [],
      statusMode: "hidden_fixed",
      fixedStatusKeys: [],
      sortMode: "fair_rotation",
    },
    createdBy: null,
    createdAt: new Date(0).toISOString(),
  };
}

function message(role: "user" | "assistant", content: string): ChatMessage {
  return {
    id: role,
    conversationId: "conv-1",
    role,
    content,
    medias: [],
    mediasComputed: true,
    blocks: [],
    authorUserId: null,
    authorName: null,
    attachments: [],
    createdAt: new Date(0).toISOString(),
  };
}

describe("sendMessage — mission inform", () => {
  it.each([
    "legacy",
    "legacy-no-mission",
    "unified-empty-selection",
    "unified",
    "unified-no-mission",
    "unified-no-presentation",
    "unified-no-mission-no-presentation",
    "unified-hybrid",
    "unified-failed",
    "unified-disabled",
  ] as const)("utilise la bonne source (%s)", async (variant) => {
    const unified = !variant.startsWith("legacy");
    const chatbot = config();
    if (unified && chatbot.informationSources !== undefined) {
      chatbot.informationSources.connaissances.enabled = false;
      chatbot.informationSources.dataSources = {
        models: {
          connaissances: {
            enabled: variant !== "unified-disabled",
            mode: "selected",
            ficheIds: variant === "unified-empty-selection" ? [] : ["k1", "k2"],
            publicFields: ["titre"],
          },
        },
      };
    }
    if (
      variant.includes("no-mission") ||
      variant === "unified-disabled" ||
      variant === "unified-empty-selection"
    )
      delete chatbot.mission;
    if (variant === "legacy-no-mission") delete chatbot.informationSources;
    if (variant === "unified-hybrid") chatbot.mission = "hybrid";
    const hasCandidates =
      unified &&
      variant !== "unified-failed" &&
      variant !== "unified-disabled" &&
      variant !== "unified-empty-selection";
    const present = hasCandidates && !variant.endsWith("no-presentation");
    const listForModelRuntime = vi.fn(async () => [
      {
        id: "k1",
        organizationId: "org-1",
        data: { titre: "Contact MandamPro", contenu: "contact@mandampro.mg" },
      },
      {
        id: "k2",
        organizationId: "org-1",
        data: { titre: "Autre contact", contenu: "autre@example.com" },
      },
    ]);
    if (variant === "unified-failed")
      listForModelRuntime.mockRejectedValueOnce(
        Object.assign(new Error("secret SQL"), { code: "42702" }),
      );
    const legacyList = vi.fn(async () => [
      {
        id: "k1",
        organizationId: "org-1",
        titre: "Contact MandamPro",
        contenu: "contact@mandampro.mg",
        chatLinkIds: [],
        actif: true,
        createdBy: null,
        createdAt: new Date(0).toISOString(),
        updatedAt: new Date(0).toISOString(),
      },
    ]);
    const appendMessage = vi.fn(
      async (
        _organizationId: string,
        _conversationId: string,
        role: "user" | "assistant",
        content: string,
        _attachmentIds?: string[],
        _authorUserId?: string | null,
        blocks: ChatMessage["blocks"] = [],
      ) => ({ ...message(role, content), blocks }),
    );
    const aiClient = {
      capabilities: { supportsToolCalling: false },
      complete: vi.fn(async ({ system }: { system: string }) => {
        if (system.includes("routeur d'intention")) {
          return JSON.stringify({
            intent: "inform",
            confidence: 1,
            needsSources: true,
            sources: [{ source: "data", query: "Contact MandamPro ?" }],
          });
        }
        if (system.startsWith("Tu sélectionnes des fiches"))
          return JSON.stringify({ ficheIds: unified ? ["k1", "k2"] : ["k1"] });
        if (chatbot.mission === "inform") expect(system).toContain("Mission : informer");
        expect(system).not.toContain("Informations à collecter");
        if (variant === "unified-failed") {
          expect(system).toContain("temporairement indisponibles");
          expect(system).not.toContain("secret SQL");
        } else if (variant !== "unified-disabled" && variant !== "unified-empty-selection")
          expect(system).toContain("contact@mandampro.mg");
        else expect(system).not.toContain("contact@mandampro.mg");
        if (hasCandidates) {
          expect(system).toContain("Référence locale : s1");
          expect(system).toContain("Référence locale : s2");
          expect(system).toContain("autre@example.com");
          return JSON.stringify({
            content: "Le contact est disponible dans la base.",
            usedSourceIds: ["s1"],
            sourceIds: present ? ["s1", "s1", "foreign-id"] : [],
          });
        }
        return "Le contact est disponible dans la base.";
      }),
    };
    const ai = {
      forTarget: async () => aiClient,
    } as unknown as AiClientFactory;

    const consumeMessage = vi.fn(async () => ({
      allowed: true,
      maxMessages: null,
      messagesUsed: 1,
    }));
    const setConfig = vi.fn(async () => undefined);
    const pending = sendMessage(
      {
        quotas: { consumeMessage } satisfies Pick<OrganizationAiQuotaRepository, "consumeMessage">,
        organizations: {
          findById: async () => ({ suspendedAt: null }),
        } as unknown as OrganizationRepository,
        links: {
          findById: async () => ({
            id: "link-1",
            organizationId: "org-1",
            actif: true,
            currentConfigId: "cfg-1",
            type: "standard",
            sources: {
              connaissances:
                !unified || variant === "unified-disabled" || variant === "unified-empty-selection",
              phototheque: false,
              lien: false,
            },
            aiProviderId: null,
            aiModel: null,
            quotas: { maxFiches: null, maxTokens: null, fichesGenerated: 0, tokensUsed: 0 },
          }),
          recordAiUsage: async () => undefined,
        } as unknown as ChatLinkRepository,
        conversations: {
          findByIdPublic: async () => ({
            id: "conv-1",
            organizationId: "org-1",
            linkId: "link-1",
            statut: "en_cours",
            interventionMode: "ai",
            prospectId: null,
          }),
          listMessages: async () => [message("user", "Contact MandamPro ?")],
          setConfig,
          appendMessage,
        } as unknown as ConversationRepository,
        prospects: {} as ProspectRepository,
        connaissances: { listActivesForChatLink: legacyList } as unknown as ConnaissanceRepository,
        ...(unified
          ? {
              fiches: { listForModelRuntime } as unknown as FicheRepository,
              ficheCollectes: {
                list: async () => [
                  {
                    key: "connaissances",
                    label: "Connaissances",
                    fields: [
                      { name: "titre", label: "Titre", type: "text", required: true },
                      { name: "contenu", label: "Contenu", type: "textarea", required: true },
                    ],
                    retrieval: { mode: "index", indexFields: [{ name: "titre" }] },
                  },
                ],
              } as unknown as FicheCollecteRepository,
            }
          : {}),
        medias: {} as MediaRepository,
        attachments: {
          listByConversation: async () => [],
          listByIds: async () => [],
          countForField: async () => 0,
        } as unknown as AttachmentRepository,
        ai,
        configs: {
          findById: async () => chatbot,
        } as unknown as ChatbotConfigRepository,
      },
      { conversationId: "conv-1", content: "Contact MandamPro ?" },
    );

    if (!unified) {
      await expect(pending).rejects.toMatchObject({
        status: 503,
        code: "LEGACY_CONFIGURATION_NOT_MIGRATED",
      });
      expect(consumeMessage).not.toHaveBeenCalled();
      expect(appendMessage).not.toHaveBeenCalled();
      expect(setConfig).not.toHaveBeenCalled();
      expect(aiClient.complete).not.toHaveBeenCalled();
      expect(legacyList).not.toHaveBeenCalled();
      expect(listForModelRuntime).not.toHaveBeenCalled();
      return;
    }
    const result = await pending;
    expect(result.message?.content).toContain("contact");
    expect(result.connaissances).toEqual(
      hasCandidates ? [{ ref: "k1", titre: "Contact MandamPro" }] : [],
    );
    expect(consumeMessage).toHaveBeenCalledTimes(1);
    expect(legacyList).not.toHaveBeenCalled();
    if (variant !== "unified-disabled" && variant !== "unified-empty-selection")
      expect(listForModelRuntime).toHaveBeenCalledWith("org-1", "link-1", "connaissances", [
        "k1",
        "k2",
      ]);
    if (present) {
      expect(result.message?.blocks).toContainEqual(
        expect.objectContaining({
          type: "conversation_sources",
          sources: [expect.objectContaining({ id: "k1" })],
        }),
      );
    } else {
      expect(result.message?.blocks.some((block) => block.type === "conversation_sources")).toBe(
        false,
      );
    }
    expect(result.message?.content).not.toContain("sourceIds");
    expect(listForModelRuntime).toHaveBeenCalledTimes(
      hasCandidates || variant === "unified-failed" ? 1 : 0,
    );
    expect(aiClient.complete).toHaveBeenCalledTimes(
      variant === "unified-hybrid" ? 3 : hasCandidates ? 2 : 1,
    );
    expect(result.mediaPending).toBe(false);
    expect(appendMessage).toHaveBeenCalledTimes(2);
    expect(aiClient.complete).toHaveBeenCalled();
  });
});
