import { describe, expect, it } from "vitest";
import { fixedAiClientFactory } from "@/application/ports/ai-client-factory";
import { classifyConversationTurn } from "@/application/use-cases/visual-templates/agent-poc/conversation-turn";

const ADMIN = {
  id: "admin",
  role: "admin",
  organizationId: "org",
  isSuperAdmin: false,
} as const;

function classifier(mode: string) {
  return fixedAiClientFactory({
    complete: async () =>
      JSON.stringify({
        mode,
        reason: "test",
        ...(mode === "execute" ? { execute: { kind: "new_mission" } } : {}),
      }),
  });
}

describe("routeur conversationnel IA", () => {
  it("classe un message social en answer", async () => {
    const result = await classifyConversationTurn({ aiFactory: classifier("answer") }, ADMIN, {
      request: "bonjour",
    });
    expect(result.mode).toBe("answer");
  });

  it("classe un diagnostic en analyze", async () => {
    const result = await classifyConversationTurn({ aiFactory: classifier("analyze") }, ADMIN, {
      request: "pourquoi le bouton n'a pas bougé ?",
    });
    expect(result.mode).toBe("analyze");
  });

  it("classe une action en execute", async () => {
    const result = await classifyConversationTurn({ aiFactory: classifier("execute") }, ADMIN, {
      request: "change le titre du hero",
    });
    expect(result.mode).toBe("execute");
    expect(result.execute?.kind).toBe("new_mission");
  });

  it("retombe sur answer sans mutation si le mode est invalide", async () => {
    const result = await classifyConversationTurn({ aiFactory: classifier("delete") }, ADMIN, {
      request: "...",
    });
    expect(result.mode).toBe("answer");
    expect(result.clarification).toBeDefined();
  });
});
