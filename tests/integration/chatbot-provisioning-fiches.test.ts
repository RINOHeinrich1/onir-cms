import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { ProvisionChatbotInput } from "@/application/ports/chatbot-provisioning-repository";
import { DEFAULT_LINK_SOURCES, emptyChatLinkChannel } from "@/domain/entities/chat";
import { defaultChatbotDataSelection } from "@/domain/entities/chatbot-config";
import { defaultChatbotInformationSources } from "@/domain/entities/chatbot-information";
import { pgChatbotProvisioningRepository } from "@/infrastructure/db/chatbot-provisioning-repository";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { makeOrganization, setupDb } from "./helpers/db";

let pool: Pool;
let org: string;
beforeAll(async () => {
  pool = await setupDb();
  org = await makeOrganization(pool, "Provisioning générique");
  await pgFicheCollecteRepository(pool, { bypassCache: true }).create(
    org,
    {
      key: "catalogue-test",
      label: "Catalogue",
      description: "",
      intent: "",
      fields: [{ name: "nom", label: "Nom", type: "text", required: true }],
      statuses: [],
      renderTemplate: "# {{nom}}",
      instructions: "",
    },
    null,
  );
});
afterAll(async () => {
  if (pool) await pool.end();
});
function input(): ProvisionChatbotInput {
  return {
    organizationId: org,
    createdBy: null,
    link: {
      tokenHash: randomUUID(),
      tokenEnc: "test",
      label: "Test",
      type: "standard",
      surface: "page",
      identificationMode: "contact",
      prospectId: null,
      createdBy: null,
      expiresAt: null,
      sources: DEFAULT_LINK_SOURCES,
      confidentialiteId: null,
      userStateEnabled: false,
      visualTemplateId: null,
      visualTemplateVersion: null,
      visualTemplateConfig: {},
      visualTemplateParams: {},
      widgetConfig: {},
      channels: {
        page: { ...emptyChatLinkChannel("page", "standard"), enabled: true },
        widget: emptyChatLinkChannel("widget", "standard"),
      },
    },
    config: {
      behaviorMode: "expert",
      systemPrompt: "Test",
      simple: {
        role: "assistant",
        objective: "test",
        language: { mode: "auto" },
        tone: "",
        guardrails: [],
        extraInstructions: "",
      },
      fiches: [],
      dataSelection: defaultChatbotDataSelection(),
      informationSources: {
        ...defaultChatbotInformationSources(),
        dataSources: {
          models: {
            "catalogue-test": {
              enabled: true,
              mode: "selected",
              ficheIds: [],
              fieldUsage: { nom: "context_and_source" },
            },
          },
        },
      },
      collectionMode: "semi_heuristic",
      replyMaxTokens: 850,
    },
    records: [{ modelKey: "catalogue-test", data: { nom: "Produit" } }],
  };
}
it("crée une fiche de modèle arbitraire avec sa portée et préserve la configuration", async () => {
  const result = await pgChatbotProvisioningRepository(pool).create(input());
  expect(result.records.created).toBe(1);
  const link = await pool.query(
    "SELECT id, actif FROM chat_links WHERE id = $1 AND organization_id = $2",
    [result.linkId, org],
  );
  expect(link.rows).toEqual([{ id: result.linkId, actif: true }]);
  const rows = await pool.query(
    "SELECT f.data, f.scope_mode FROM fiches f JOIN fiche_chat_links l ON l.fiche_id = f.id WHERE l.chat_link_id = $1",
    [result.linkId],
  );
  expect(rows.rows).toEqual([{ data: { nom: "Produit" }, scope_mode: "restricted" }]);
  const config = await pool.query(
    "SELECT collection_mode, reply_max_tokens FROM chatbot_configs WHERE chat_link_id = $1",
    [result.linkId],
  );
  expect(config.rows).toEqual([{ collection_mode: "semi_heuristic", reply_max_tokens: 850 }]);
  const selected = await pool.query<{ id: string; source: unknown }>(
    `SELECT f.id, c.information_sources->'dataSources'->'models'->'catalogue-test' AS source
     FROM fiches f JOIN fiche_chat_links l ON l.fiche_id = f.id
     JOIN chatbot_configs c ON c.chat_link_id = l.chat_link_id
     WHERE l.chat_link_id = $1`,
    [result.linkId],
  );
  expect(selected.rows[0]?.source).toMatchObject({
    enabled: true,
    mode: "selected",
    ficheIds: [selected.rows[0]?.id],
    fieldUsage: { nom: "context_and_source" },
  });
});
it("annule le lien et les fiches lorsque le modèle suivant est introuvable", async () => {
  const request = input();
  request.records.push({ modelKey: "absent", data: {} });
  const before = await pool.query("SELECT count(*) FROM fiches WHERE organization_id = $1", [org]);
  await expect(pgChatbotProvisioningRepository(pool).create(request)).rejects.toThrow(
    /introuvable/,
  );
  const after = await pool.query("SELECT count(*) FROM fiches WHERE organization_id = $1", [org]);
  expect(after.rows).toEqual(before.rows);
  const links = await pool.query("SELECT id FROM chat_links WHERE token_hash = $1", [
    request.link.tokenHash,
  ]);
  expect(links.rowCount).toBe(0);
});

it("refuse encore une configuration historique avant toute écriture", async () => {
  const request = input();
  delete request.config.informationSources;
  await expect(pgChatbotProvisioningRepository(pool).create(request)).rejects.toThrow(
    /conversion 08.A requise/,
  );
  const links = await pool.query("SELECT id FROM chat_links WHERE token_hash = $1", [
    request.link.tokenHash,
  ]);
  expect(links.rowCount).toBe(0);
});
