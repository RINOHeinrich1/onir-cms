import { describe, expect, it } from "vitest";
import type { AiClientFactory } from "@/application/ports/ai-client-factory";
import type { WebsiteCrawlOptions } from "@/application/ports/website-context-reader";
import {
  buildChatbotAiPrompt,
  prepareChatbotAiSourceContext,
} from "@/application/use-cases/chatbots/chatbot-ai-prompt";
import { generateChatbotAiDraft } from "@/application/use-cases/chatbots/generate-chatbot-ai-draft";
import { extractKnowledgeFromSources } from "@/application/use-cases/connaissances/extract-knowledge-from-sources";
import { EMPTY_SITE_PALETTE } from "@/domain/site-palette";

const actor = {
  id: "admin-1",
  role: "admin",
  organizationId: "org-1",
  isSuperAdmin: false,
} as const;
const settings = {
  maxChars: 100_000,
  maxPages: 20,
  maxDepth: 3,
  maxPageBytes: 2 * 1024 * 1024,
  timeoutMs: 15_000,
};
const response = JSON.stringify({
  label: "Support",
  description: "Assistant de support",
  role: "Assistant",
  objective: "Informer",
  tone: "clair",
  guardrails: [],
  fields: [{ label: "Nom", type: "text", required: true }],
  knowledge: [{ titre: "Horaires", contenu: "De 9h à 18h." }],
});

function fixture(content: string, crawlerTruncated = false) {
  const options: WebsiteCrawlOptions[] = [];
  const orgs: string[] = [];
  const prompts: string[] = [];
  const client = {
    complete: async (input: { messages: { content: string }[] }) => {
      prompts.push(input.messages[0]?.content ?? "");
      return response;
    },
  };
  const aiFactory: AiClientFactory = {
    resolve: async () => ({
      organizationId: actor.organizationId,
      providerId: "provider-1",
      providerLabel: "Test",
      model: "test",
      source: "organization",
      preset: "deepseek",
      reasoningMode: "auto",
    }),
    forTarget: async () => client,
    optionalTarget: async () => client,
  };
  const deps = {
    aiFactory,
    documents: {
      extract: async () => {
        throw new Error("Aucun document attendu");
      },
    },
    websites: {
      read: async (url: string, crawl: WebsiteCrawlOptions) => {
        options.push(crawl);
        return {
          startUrl: url,
          pages: [{ url, title: "Support", text: content }],
          chars: content.length,
          truncated: crawlerTruncated,
          warnings: [],
          palette: EMPTY_SITE_PALETTE,
        };
      },
    },
    webImportSettings: {
      get: async (org: string) => {
        orgs.push(org);
        return settings;
      },
    },
  };
  return { deps, options, orgs, prompts };
}

describe("budget de récupération et d'analyse web", () => {
  it("utilise le budget disponible pour un site seul et borne le total des sources", () => {
    expect(prepareChatbotAiSourceContext("w".repeat(40_000), "").chars).toBe(40_000);
    expect(prepareChatbotAiSourceContext("", "d".repeat(50_000)).chars).toBe(45_000);
    const mixed = prepareChatbotAiSourceContext("w".repeat(100_000), "d".repeat(100_000));
    expect(mixed.chars).toBe(45_000);
    expect(mixed.website.length).toBe(20_000);
    expect(mixed.documents.length).toBe(25_000);
    expect(mixed.websiteTruncated && mixed.documentsTruncated).toBe(true);
  });

  it("signale la troncature effective du prompt, indépendamment du budget de crawl", () => {
    const prompt = buildChatbotAiPrompt({
      description: "Support",
      website: "w".repeat(50_000),
      documents: [],
      existing: null,
    });
    expect(prompt.sourceAnalysis.chars).toBe(45_000);
    expect(prompt.sourceAnalysis.websiteTruncated).toBe(true);
    expect(prompt.user).toContain("[Contenu tronqué]");
  });

  it("applique les réglages de l'organisation à la génération sans surcharge explicite", async () => {
    const { deps, options, orgs, prompts } = fixture("w".repeat(30_000));
    const result = await generateChatbotAiDraft(deps, actor, {
      description: "Assistant support",
      websiteUrl: "https://example.test",
      files: [],
    });
    expect(options[0]).toEqual(settings);
    expect(orgs).toEqual([actor.organizationId]);
    expect(prompts[0]).toContain("w".repeat(30_000));
    expect(result.sources.truncated).toBe(false);
    expect(result.sources.analysisTruncated).toBe(false);
  });

  it("conserve les surcharges explicites, dont une profondeur nulle", async () => {
    const { deps, options } = fixture("Contact : support@example.test");
    await generateChatbotAiDraft(deps, actor, {
      description: "Support",
      websiteUrl: "https://example.test",
      files: [],
      crawl: { maxPages: 2, maxDepth: 0 },
    });
    expect(options[0]).toEqual({ ...settings, maxPages: 2, maxDepth: 0 });
  });

  it("distingue le contexte tronqué lors de la génération du crawl complet", async () => {
    const { deps } = fixture("w".repeat(60_000));
    const result = await generateChatbotAiDraft(deps, actor, {
      description: "Support",
      websiteUrl: "https://example.test",
      files: [],
    });
    expect(result.sources.analysisChars).toBe(45_000);
    expect(result.sources.analysisTruncated).toBe(true);
    expect(result.sources.retrievalTruncated).toBe(false);
    expect(result.sources.truncated).toBe(true);
  });

  it("détecte la limite par source de l'import de connaissances même sous 45 000 caractères", async () => {
    const { deps, options } = fixture("w".repeat(9_000));
    const result = await extractKnowledgeFromSources(deps, actor, {
      files: [],
      websiteUrls: ["https://example.test"],
    });
    expect(options[0]).toEqual(settings);
    expect(result.sources.analysisTruncated).toBe(true);
    expect(result.sources.retrievalTruncated).toBe(false);
    expect(result.sources.truncated).toBe(true);
    expect(result.warnings.some((warning) => warning.includes("8 000"))).toBe(true);
  });

  it("remonte une troncature du crawler même si tout le texte récupéré est analysé", async () => {
    const { deps } = fixture("Contact : support@example.test", true);
    const result = await extractKnowledgeFromSources(deps, actor, {
      files: [],
      websiteUrls: ["https://example.test"],
    });
    expect(result.sources.retrievalTruncated).toBe(true);
    expect(result.sources.analysisTruncated).toBe(false);
    expect(result.sources.truncated).toBe(true);
  });
});
