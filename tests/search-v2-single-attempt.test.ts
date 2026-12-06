import { describe, expect, it } from "vitest";
import { chatCompletionForProvider } from "@/infrastructure/ai/openai-client";

const input = {
  baseUrl: "https://example.invalid/v1",
  apiKey: "test",
  model: "test",
  dialect: "openai" as const,
  messages: [{ role: "user" as const, content: "JSON" }],
};

describe("Search V2 — transport sans reprise cachée", () => {
  it("n'effectue qu'un envoi même si max_tokens est refusé", async () => {
    const original = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = async () => {
      calls++;
      return new Response('{"error":"Unsupported parameter: max_tokens"}', { status: 400 });
    };
    try {
      await expect(chatCompletionForProvider({ ...input, singleAttempt: true })).rejects.toThrow();
      expect(calls).toBe(1);
    } finally {
      globalThis.fetch = original;
    }
  });

  it("préserve le retry de compatibilité historique sans singleAttempt", async () => {
    const original = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = async () => {
      calls++;
      if (calls === 1) {
        return new Response('{"error":"Unsupported parameter: max_tokens"}', { status: 400 });
      }
      return new Response('{"choices":[{"message":{"content":"ok"}}],"usage":{}}');
    };
    try {
      expect(await chatCompletionForProvider(input)).toBe("ok");
      expect(calls).toBe(2);
    } finally {
      globalThis.fetch = original;
    }
  });
});
