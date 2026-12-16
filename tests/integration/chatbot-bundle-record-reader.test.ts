import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { TemplateDefinition } from "@/domain/entities/chat-template";
import { bundleRecordTargetReader } from "@/infrastructure/db/chatbot-bundle-record-target-reader";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { bundleRecordReader } from "@/infrastructure/db/fiche-repository";
import { makeOrganization, makeUser, setupDb } from "./helpers/db";

let pool: Pool;
let orgA: string;
let orgB: string;
let user: string;
let linkA: string;
let linkB: string;
let globalModel: string;
let restrictedModel: string;
let noneModel: string;

const definition: TemplateDefinition = {
  key: "catalogue-test",
  label: "Catalogue",
  description: "",
  systemPrompt: "",
  fields: [{ name: "nom", label: "Nom", type: "text", required: true }],
  statuses: [],
  renderTemplate: "{{nom}}",
};

async function model(key: string): Promise<string> {
  const created = await pgFicheCollecteRepository(pool, { bypassCache: true }).create(
    orgA,
    {
      key,
      label: key,
      description: "",
      intent: "",
      fields: definition.fields,
      statuses: [],
      renderTemplate: definition.renderTemplate,
      instructions: "",
    },
    user,
  );
  return created.id;
}

async function insertFiche(input: {
  scope: string;
  modelId: string;
  id?: string;
  extra?: Record<string, unknown>;
  data?: unknown;
}): Promise<string> {
  const id = input.id ?? randomUUID();
  await pool.query(
    `INSERT INTO fiches
       (id, organization_id, fiche_collecte_id, fiche_key, definition, data, scope_mode,
        chat_link_ids, draft_temporary, archivee, conversation_id, app_user_id, legacy_id, legacy_kind)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, '{}', $8, $9, $10, $11, $12, $13)`,
    [
      id,
      orgA,
      input.modelId,
      definition.key,
      JSON.stringify(definition),
      JSON.stringify(input.data ?? { nom: "Fiche" }),
      input.scope,
      input.extra?.draftTemporary ?? false,
      input.extra?.archivee ?? false,
      input.extra?.conversationId ?? null,
      input.extra?.appUserId ?? null,
      input.extra?.legacyId ?? null,
      input.extra?.legacyKind ?? null,
    ],
  );
  return id;
}

beforeAll(async () => {
  pool = await setupDb();
  orgA = await makeOrganization(pool, "Bundle records A");
  orgB = await makeOrganization(pool, "Bundle records B");
  user = await makeUser(pool, "bundle-record@example.test");
  const link = await pool.query<{ id: string }>(
    `INSERT INTO chat_links (token_hash, type, label, organization_id)
     VALUES ($1, 'standard', 'Bundle records', $2) RETURNING id`,
    [randomUUID(), orgA],
  );
  linkA = link.rows[0]?.id ?? "";
  const linkOther = await pool.query<{ id: string }>(
    `INSERT INTO chat_links (token_hash, type, label, organization_id)
     VALUES ($1, 'standard', 'Bundle records B', $2) RETURNING id`,
    [randomUUID(), orgB],
  );
  linkB = linkOther.rows[0]?.id ?? "";
  globalModel = await model("global-model");
  restrictedModel = await model("restricted-model");
  noneModel = await model("none-model");
  await pool.query("UPDATE fiche_collectes SET scope_mode = 'global' WHERE id = $1", [globalModel]);
  await pool.query(
    "UPDATE fiche_collectes SET scope_mode = 'restricted', chat_link_ids = ARRAY[$1]::uuid[] WHERE id = $2",
    [linkA, restrictedModel],
  );
  await pool.query(
    "UPDATE fiche_collectes SET scope_mode = 'restricted', chat_link_ids = '{}'::uuid[] WHERE id = $1",
    [noneModel],
  );
});

afterAll(async () => {
  if (pool) await pool.end();
});

describe("B02.C1 bundleRecordReader", () => {
  it("reads only the model/tenant/scope eligible record", async () => {
    const reader = bundleRecordReader(pool);
    const global = await insertFiche({ scope: "global", modelId: globalModel });
    expect((await reader.findEligible(orgA, linkA, globalModel, global))?.id).toBe(global);

    const restricted = await insertFiche({ scope: "restricted", modelId: restrictedModel });
    await pool.query(
      "INSERT INTO fiche_chat_links (fiche_id, chat_link_id, organization_id) VALUES ($1, $2, $3)",
      [restricted, linkA, orgA],
    );
    expect((await reader.findEligible(orgA, linkA, restrictedModel, restricted))?.id).toBe(
      restricted,
    );

    const inherited = await insertFiche({ scope: "inherit", modelId: restrictedModel });
    expect((await reader.findEligible(orgA, linkA, restrictedModel, inherited))?.id).toBe(
      inherited,
    );

    const none = await insertFiche({ scope: "none", modelId: globalModel });
    expect(await reader.findEligible(orgA, linkA, globalModel, none)).toBeNull();

    const otherTenant = await insertFiche({ scope: "global", modelId: globalModel });
    expect(await reader.findEligible(orgB, linkB, globalModel, otherTenant)).toBeNull();
    expect(await reader.findEligible(orgA, linkA, restrictedModel, global)).toBeNull();
  });

  it("rejects archived, temporary, conversation, appUser, legacy and malformed rows", async () => {
    const reader = bundleRecordReader(pool);
    const conversation = await pool.query<{ id: string }>(
      "INSERT INTO conversations (link_id, organization_id, channel) VALUES ($1, $2, 'page') RETURNING id",
      [linkA, orgA],
    );
    const appUser = await pool.query<{ id: string }>(
      "INSERT INTO app_users (nom, nature, email, organization_id, link_id) VALUES ('Test', 'physique', 'test@example.test', $1, $2) RETURNING id",
      [orgA, linkA],
    );
    const cases = [
      await insertFiche({ scope: "global", modelId: globalModel, extra: { archivee: true } }),
      await insertFiche({ scope: "global", modelId: globalModel, extra: { draftTemporary: true } }),
      await insertFiche({
        scope: "global",
        modelId: globalModel,
        extra: { conversationId: conversation.rows[0]?.id },
      }),
      await insertFiche({
        scope: "global",
        modelId: globalModel,
        extra: { appUserId: appUser.rows[0]?.id },
      }),
      await insertFiche({
        scope: "global",
        modelId: globalModel,
        extra: { legacyId: randomUUID(), legacyKind: "media_photo" },
      }),
      await insertFiche({ scope: "global", modelId: globalModel, data: [] }),
    ];
    for (const id of cases)
      expect(await reader.findEligible(orgA, linkA, globalModel, id)).toBeNull();
  });

  it("rejects an invalid id before SQL", async () => {
    const reader = bundleRecordReader(pool);
    expect(await reader.findEligible(orgA, linkA, globalModel, "not-a-uuid")).toBeNull();
  });
});

describe("B03.C1 bundleRecordTargetReader", () => {
  it("only resolves metadata for records already visible to a future link", async () => {
    const reader = bundleRecordTargetReader(pool);
    const global = await insertFiche({ scope: "global", modelId: globalModel });
    expect(await reader.findReusable(orgA, globalModel, global)).toEqual({
      id: global,
      organizationId: orgA,
      modelId: globalModel,
    });
    const inherited = await insertFiche({ scope: "inherit", modelId: globalModel });
    expect((await reader.findReusable(orgA, globalModel, inherited))?.id).toBe(inherited);
    expect(await reader.findReusable(orgB, globalModel, global)).toBeNull();
    expect(await reader.findReusable(orgA, restrictedModel, global)).toBeNull();
    const restricted = await insertFiche({ scope: "restricted", modelId: globalModel });
    await pool.query(
      "INSERT INTO fiche_chat_links (fiche_id, chat_link_id, organization_id) VALUES ($1, $2, $3)",
      [restricted, linkA, orgA],
    );
    expect(await reader.findReusable(orgA, globalModel, restricted)).toBeNull();
    const inheritedRestricted = await insertFiche({ scope: "inherit", modelId: restrictedModel });
    expect(await reader.findReusable(orgA, restrictedModel, inheritedRestricted)).toBeNull();
    const none = await insertFiche({ scope: "none", modelId: globalModel });
    expect(await reader.findReusable(orgA, globalModel, none)).toBeNull();
  });
  it("rejects archived, temporary, conversation, appUser, legacy, malformed and invalid IDs", async () => {
    const reader = bundleRecordTargetReader(pool);
    const conversation = await pool.query<{ id: string }>(
      "INSERT INTO conversations (link_id, organization_id, channel) VALUES ($1, $2, 'page') RETURNING id",
      [linkA, orgA],
    );
    const appUser = await pool.query<{ id: string }>(
      "INSERT INTO app_users (nom, nature, email, organization_id, link_id) VALUES ('Target', 'physique', 'target@example.test', $1, $2) RETURNING id",
      [orgA, linkA],
    );
    const cases = [
      await insertFiche({ scope: "global", modelId: globalModel, extra: { archivee: true } }),
      await insertFiche({ scope: "global", modelId: globalModel, extra: { draftTemporary: true } }),
      await insertFiche({ scope: "global", modelId: globalModel, data: [] }),
      await insertFiche({
        scope: "global",
        modelId: globalModel,
        extra: { legacyId: randomUUID(), legacyKind: "media_photo" },
      }),
      await insertFiche({
        scope: "global",
        modelId: globalModel,
        extra: { conversationId: conversation.rows[0]?.id },
      }),
      await insertFiche({
        scope: "global",
        modelId: globalModel,
        extra: { appUserId: appUser.rows[0]?.id },
      }),
    ];
    for (const id of cases) expect(await reader.findReusable(orgA, globalModel, id)).toBeNull();
    expect(await reader.findReusable(orgA, globalModel, "invalid")).toBeNull();
  });
});
