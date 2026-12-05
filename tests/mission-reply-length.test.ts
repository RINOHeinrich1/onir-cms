import { describe, expect, it, vi } from "vitest";
import type { AiCompletionInput } from "@/application/ports/ai-client";
import {
  type MissionReplyInput,
  runMissionReply,
} from "@/application/use-cases/chat/mission-reply";
import { INCOMPLETE_REPLY_FALLBACK } from "@/application/use-cases/chat/reply-length";
import type { ChatbotConfig } from "@/domain/entities/chatbot-config";
import { defaultChatbotInformationSources } from "@/domain/entities/chatbot-information";

function fixture(complete: (input: AiCompletionInput) => Promise<string>) {
  const attachments = vi.fn(async () => []);
  const config: ChatbotConfig = {
    id: "cfg",
    organizationId: "org",
    chatLinkId: "link",
    version: 1,
    mission: "collect",
    informationSources: defaultChatbotInformationSources(),
    behaviorMode: "expert",
    collectionMode: "ai",
    systemPrompt: "Ne confirme jamais les prix ni les stocks.",
    simple: {
      role: "Assistant",
      objective: "Collecter une commande",
      language: { mode: "auto" },
      tone: "",
      guardrails: [],
      extraInstructions: "",
    },
    replyMaxTokens: 100,
    fiches: [
      {
        key: "commande",
        label: "Commande",
        description: "",
        intent: "Collecter une commande",
        instructions: "Ne transmets rien avant la confirmation du visiteur.",
        fields: [{ name: "produit", label: "Produit", type: "text", required: true }],
        renderTemplate: "",
      },
    ],
    dataSelection: { mode: "all", connaissanceIds: [], mediaIds: [] },
    createdBy: null,
    createdAt: new Date(0).toISOString(),
  };
  const input: MissionReplyInput = {
    deps: {
      attachments: { listByConversation: attachments },
    } as unknown as MissionReplyInput["deps"],
    organizationId: "org",
    link: { id: "link", type: "standard" } as MissionReplyInput["link"],
    config,
    conversation: { id: "conv" } as MissionReplyInput["conversation"],
    content: "Que pouvez-vous faire ?",
    history: [{ role: "user", content: "Que pouvez-vous faire ?" }] as MissionReplyInput["history"],
    ai: { complete },
    recordUsage: vi.fn(),
    activeInstance: null,
    runtimeContext: "La commande n'est pas encore transmise.",
  };
  return { input, attachments };
}

describe("mission collect — stabilisation de la longueur", () => {
  it("reformule sans recharger les pièces jointes ni relancer la collecte", async () => {
    const complete = vi
      .fn(
        async (_input: AiCompletionInput) =>
          "Je collecte votre commande. Quel produit souhaitez-vous ?",
      )
      .mockImplementationOnce(async (input) => {
        input.onFinishReason?.("length");
        return "Je collecte votre commande et c'est l'";
      });
    const { input, attachments } = fixture(complete);
    const result = await runMissionReply(input);
    expect(result?.intent).toBe("collect");
    expect(result?.answer).toBe("Je collecte votre commande. Quel produit souhaitez-vous ?");
    expect(result?.blocks).toEqual([{ type: "text", text: result?.answer }]);
    expect(attachments).toHaveBeenCalledTimes(1);
    expect(complete).toHaveBeenCalledTimes(2);
    expect(complete.mock.calls[1]?.[0].maxTokens).toBe(100);
    expect(complete.mock.calls[1]?.[0].system).toContain(
      "Ne confirme jamais les prix ni les stocks.",
    );
    expect(complete.mock.calls[1]?.[0].system).toContain("La commande n'est pas encore transmise.");
    expect(complete.mock.calls[1]?.[0].system).toContain("20 mots maximum");
  });

  it("publie uniquement le message de secours après deux coupures", async () => {
    const complete = vi.fn(async (input: AiCompletionInput) => {
      input.onFinishReason?.("length");
      return "Votre commande sera transmise, sauf";
    });
    const { input } = fixture(complete);
    const result = await runMissionReply(input);
    expect(result?.answer).toBe(INCOMPLETE_REPLY_FALLBACK);
    expect(result?.blocks).toEqual([{ type: "text", text: INCOMPLETE_REPLY_FALLBACK }]);
    expect(complete).toHaveBeenCalledTimes(2);
  });
});
