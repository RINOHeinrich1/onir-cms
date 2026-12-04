import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ChatMessage } from "@/domain/entities/chat";
import { defaultChatbotDataSelection } from "@/domain/entities/chatbot-config";
import { defaultChatbotInformationSources } from "@/domain/entities/chatbot-information";
import type { PendingSourceEnrichment } from "@/domain/source-enrichment";
import type { MessageBlock } from "@/domain/tool-blocks";
import { pgChatbotConfigRepository } from "@/infrastructure/db/chatbot-config-repository";
import { pgConversationRepository } from "@/infrastructure/db/conversation-repository";
import { pgFicheRepository } from "@/infrastructure/db/fiche-repository";
import { makeOrganization, setupDb } from "./helpers/db";

const BLOCKS: MessageBlock[] = [
  { type: "text", text: "Voici une maison." },
  {
    type: "tool_search_result",
    contractVersion: 1,
    tool: "search_fiches",
    layout: "list",
    items: [
      {
        fields: [
          { key: "titre", label: "Titre", type: "text", value: "Maison A" },
          { key: "loyer", label: "Loyer", type: "number", value: 1200, unit: "€" },
        ],
      },
    ],
    meta: { total: 1, hasMore: false },
  },
];

let pool: Pool;
let organizationId: string;
let linkId: string;
let conversationId: string;

beforeAll(async () => {
  pool = await setupDb();
  organizationId = await makeOrganization(pool, "Org blocs");
  const link = await pool.query<{ id: string }>(
    `INSERT INTO chat_links (organization_id, token_hash, type, label)
     VALUES ($1, $2, 'standard', 'Lien blocs') RETURNING id`,
    [organizationId, `hash-blocks-${organizationId}`],
  );
  linkId = link.rows[0]?.id ?? "";
  const conversation = await pool.query<{ id: string }>(
    `INSERT INTO conversations (organization_id, link_id, visitor_nom)
     VALUES ($1, $2, 'Visiteur') RETURNING id`,
    [organizationId, linkId],
  );
  conversationId = conversation.rows[0]?.id ?? "";
}, 60_000);

afterAll(async () => {
  await pool.end();
});

describe("chat_messages.blocks (migration 0081)", () => {
  it("persiste et relit les blocs ordonnés d'un message assistant", async () => {
    const repository = pgConversationRepository(pool);
    const saved = await repository.appendMessage(
      organizationId,
      conversationId,
      "assistant",
      "Voici une maison.",
      [],
      null,
      BLOCKS,
    );
    expect(saved.content).toBe("Voici une maison.");
    expect(saved.blocks).toEqual(BLOCKS);

    const messages = await repository.listMessages(organizationId, conversationId);
    const reread = messages.find((message) => message.id === saved.id) as ChatMessage;
    expect(reread.blocks).toEqual(BLOCKS);
  });

  it("les messages existants sans blocs reçoivent un tableau vide", async () => {
    const inserted = await pool.query<{ id: string }>(
      `INSERT INTO chat_messages (conversation_id, role, content)
       VALUES ($1, 'user', 'Ancien message') RETURNING id`,
      [conversationId],
    );
    const repository = pgConversationRepository(pool);
    const message = await repository.findMessage(organizationId, inserted.rows[0]?.id ?? "");
    expect(message?.blocks).toEqual([]);
  });

  it("refuse un valeur non-tableau au niveau base", async () => {
    await expect(
      pool.query(
        `INSERT INTO chat_messages (conversation_id, role, content, blocks)
         VALUES ($1, 'assistant', 'Test', '{"type":"text"}'::jsonb)`,
        [conversationId],
      ),
    ).rejects.toThrow();
  });
});

describe("publication différée : compare-and-swap", () => {
  it("consomme atomiquement un marqueur exact sans toucher aux autres blocs", async () => {
    const repo = pgConversationRepository(pool);
    if (repo.completeSourceEnrichment === undefined) throw new Error("Port manquant");
    const pending: PendingSourceEnrichment = {
      type: "source_enrichment",
      contractVersion: 1,
      status: "pending",
      configId: "cfg",
      refs: [{ id: "source", modelKey: "model", digest: "a".repeat(64) }],
    };
    const saved = await repo.appendMessage(
      organizationId,
      conversationId,
      "assistant",
      "Texte",
      [],
      null,
      [...BLOCKS, pending],
    );
    const blocks: MessageBlock[] = [
      { type: "source_enrichment", contractVersion: 1, status: "empty" },
    ];
    const guards = { sources: [], models: [] };
    expect(
      await repo.completeSourceEnrichment(
        organizationId,
        conversationId,
        saved.id,
        { ...pending, configId: "wrong" },
        blocks,
        guards,
      ),
    ).toBeNull();
    const results = await Promise.all([
      repo.completeSourceEnrichment(
        organizationId,
        conversationId,
        saved.id,
        pending,
        blocks,
        guards,
      ),
      repo.completeSourceEnrichment(
        organizationId,
        conversationId,
        saved.id,
        pending,
        blocks,
        guards,
      ),
    ]);
    expect(results.filter((result) => result !== null)).toHaveLength(1);
    expect((await repo.findMessage(organizationId, saved.id))?.blocks).toEqual([
      ...BLOCKS,
      ...blocks,
    ]);
    expect((await repo.findMessage(organizationId, saved.id))?.content).toBe("Texte");
  });
});

describe("publication différée : gardes SQL de restitution", () => {
  it("refuse une portée révoquée après projection puis autorise un instantané courant", async () => {
    const repo = pgConversationRepository(pool);
    if (repo.completeSourceEnrichment === undefined) throw new Error("Port manquant");
    const model = await pool.query<{ id: string }>(
      "INSERT INTO fiche_collectes (organization_id, key, label, fields) VALUES ($1, 'deferred-test', 'Test', $2) RETURNING id",
      [
        organizationId,
        JSON.stringify([{ name: "nom", label: "Nom", type: "text", required: false }]),
      ],
    );
    const modelId = model.rows[0]?.id;
    if (modelId === undefined) throw new Error("Modèle manquant");
    const data = { nom: "Produit A" };
    const fiche = await pgFicheRepository(pool).create(organizationId, {
      conversationId: null,
      prospectId: null,
      createdBy: null,
      ficheCollecteId: modelId,
      ficheKey: "deferred-test",
      scopeMode: "global",
      data,
    });
    const informationSources = defaultChatbotInformationSources();
    informationSources.dataSources = {
      models: {
        "deferred-test": {
          enabled: true,
          mode: "all",
          ficheIds: [],
          fieldUsage: { nom: "context_and_source" },
          restitutionTiming: "deferred",
        },
      },
    };
    const config = await pgChatbotConfigRepository(pool, { bypassCache: true }).createVersion(
      organizationId,
      linkId,
      {
        behaviorMode: "guided",
        mission: "inform",
        informationSources,
        systemPrompt: "Test",
        simple: {
          role: "",
          objective: "",
          language: { mode: "auto" },
          tone: "",
          guardrails: [],
          extraInstructions: "",
        },
        fiches: [],
        dataSelection: defaultChatbotDataSelection(),
      },
      null,
    );
    const pending: PendingSourceEnrichment = {
      type: "source_enrichment",
      contractVersion: 1,
      status: "pending",
      configId: config.id,
      refs: [{ id: fiche.id, modelKey: "deferred-test", digest: "a".repeat(64) }],
    };
    const saved = await repo.appendMessage(
      organizationId,
      conversationId,
      "assistant",
      "Texte",
      [],
      null,
      [...BLOCKS, pending],
    );
    const blocks: MessageBlock[] = [
      {
        type: "conversation_sources",
        contractVersion: 1,
        sources: [
          {
            id: fiche.id,
            modelKey: "deferred-test",
            label: "Test",
            fields: [{ key: "nom", label: "Nom", type: "text", value: "Produit A" }],
          },
        ],
      },
      { type: "source_enrichment", contractVersion: 1, status: "completed" },
    ];
    const guards = {
      sources: [{ id: fiche.id, modelId, data }],
      models: [{ id: modelId, version: 1 }],
    };
    await pool.query("UPDATE fiches SET scope_mode = 'none' WHERE id = $1", [fiche.id]);
    expect(
      await repo.completeSourceEnrichment(
        organizationId,
        conversationId,
        saved.id,
        pending,
        blocks,
        guards,
      ),
    ).toBeNull();
    await pool.query("UPDATE fiches SET scope_mode = 'global', data = $2::jsonb WHERE id = $1", [
      fiche.id,
      JSON.stringify({ nom: "Autre" }),
    ]);
    expect(
      await repo.completeSourceEnrichment(
        organizationId,
        conversationId,
        saved.id,
        pending,
        blocks,
        guards,
      ),
    ).toBeNull();
    await pool.query("UPDATE fiches SET data = $2::jsonb WHERE id = $1", [
      fiche.id,
      JSON.stringify(data),
    ]);
    await pool.query("UPDATE fiche_collectes SET version = 2 WHERE id = $1", [modelId]);
    expect(
      await repo.completeSourceEnrichment(
        organizationId,
        conversationId,
        saved.id,
        pending,
        blocks,
        guards,
      ),
    ).toBeNull();
    await pool.query("UPDATE fiche_collectes SET version = 1 WHERE id = $1", [modelId]);
    expect(
      (
        await repo.completeSourceEnrichment(
          organizationId,
          conversationId,
          saved.id,
          pending,
          blocks,
          guards,
        )
      )?.blocks,
    ).toEqual([...BLOCKS, ...blocks]);
  });
});

describe("recherche différée 05.B : réservation durable", () => {
  it("un seul concurrent réserve une recherche et une tâche expirée ne peut pas être reprise", async () => {
    const repo = pgConversationRepository(pool);
    if (repo.claimSourceEnrichment === undefined || repo.completeSourceEnrichment === undefined)
      throw new Error("Port manquant");
    const config = await pgChatbotConfigRepository(pool, { bypassCache: true }).createVersion(
      organizationId,
      linkId,
      {
        behaviorMode: "guided",
        mission: "inform",
        informationSources: defaultChatbotInformationSources(),
        systemPrompt: "Test",
        simple: {
          role: "",
          objective: "",
          language: { mode: "auto" },
          tone: "",
          guardrails: [],
          extraInstructions: "",
        },
        fiches: [],
        dataSelection: defaultChatbotDataSelection(),
      },
      null,
    );
    const search = { modelKeys: ["catalogue"], query: "Test", expiresAt: Date.now() + 60_000 };
    const pending: PendingSourceEnrichment = {
      type: "source_enrichment",
      contractVersion: 1,
      status: "pending",
      configId: config.id,
      refs: [],
      search,
    };
    const saved = await repo.appendMessage(
      organizationId,
      conversationId,
      "assistant",
      "Texte",
      [],
      null,
      [...BLOCKS, pending],
    );
    const claimedA: PendingSourceEnrichment = {
      ...pending,
      search: { ...search, claim: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa" },
    };
    const claimedB: PendingSourceEnrichment = {
      ...pending,
      search: { ...search, claim: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb" },
    };
    const [a, b] = await Promise.all([
      repo.claimSourceEnrichment(organizationId, conversationId, saved.id, pending, claimedA),
      repo.claimSourceEnrichment(organizationId, conversationId, saved.id, pending, claimedB),
    ]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
    const winner = a ? claimedA : claimedB;
    expect((await repo.findMessage(organizationId, saved.id))?.blocks).toEqual([...BLOCKS, winner]);
    expect(
      await repo.claimSourceEnrichment(organizationId, conversationId, saved.id, winner, claimedB),
    ).toBe(false);
    const terminal: MessageBlock[] = [
      { type: "source_enrichment", contractVersion: 1, status: "empty" },
    ];
    expect(
      await repo.completeSourceEnrichment(
        organizationId,
        conversationId,
        saved.id,
        pending,
        terminal,
        { sources: [], models: [] },
      ),
    ).toBeNull();
    const result = await repo.completeSourceEnrichment(
      organizationId,
      conversationId,
      saved.id,
      winner,
      terminal,
      { sources: [], models: [] },
    );
    expect(result?.blocks).toEqual([...BLOCKS, ...terminal]);
    expect(result?.content).toBe("Texte");
    const expired: PendingSourceEnrichment = {
      ...pending,
      search: { ...search, expiresAt: Date.now() - 1000 },
    };
    const expiredMessage = await repo.appendMessage(
      organizationId,
      conversationId,
      "assistant",
      "Texte",
      [],
      null,
      [expired],
    );
    expect(
      await repo.claimSourceEnrichment(organizationId, conversationId, expiredMessage.id, expired, {
        ...expired,
        search: {
          ...search,
          expiresAt: Date.now() - 1000,
          claim: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
        },
      }),
    ).toBe(false);
  });
});
