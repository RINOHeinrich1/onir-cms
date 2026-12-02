import { describe, expect, it } from "vitest";
import {
  conversationMessagesToSummarize,
  estimateConversationTokens,
  shouldSummarizeConversation,
} from "@/application/use-cases/visual-templates/agent-poc/conversation-summary";

const messages = Array.from({ length: 30 }, (_, index) => ({
  id: `m-${index}`,
  content: `message ${index} `.padEnd(30_000, "x"),
}));

describe("résumé conversationnel", () => {
  it("estime les tokens de façon conservatrice", () => {
    expect(estimateConversationTokens([{ content: "a".repeat(400) }])).toBe(100);
  });

  it("ne résume pas sous le seuil", () => {
    expect(shouldSummarizeConversation(messages.slice(0, 25), 200_000)).toBe(false);
  });

  it("résume au-dessus du seuil", () => {
    expect(shouldSummarizeConversation(messages, 200_000)).toBe(true);
  });

  it("conserve les derniers messages bruts", () => {
    const older = conversationMessagesToSummarize(messages);
    expect(older).toHaveLength(10);
    expect(older[0]?.id).toBe("m-0");
    expect(older.at(-1)?.id).toBe("m-9");
  });
});
