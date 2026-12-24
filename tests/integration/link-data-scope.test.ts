import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadChatLinkDataScope, loadDataChatbotGroups } from "@/infrastructure/db/link-data-scope";
import { makeOrganization, setupDb, testDatabaseUrl } from "./helpers/db";

let owner: Pool;
let runtime: Pool;
beforeAll(async () => {
  owner = await setupDb();
  runtime = new Pool({ connectionString: testDatabaseUrl(), options: "-c role=onir_app", max: 3 });
});
afterAll(async () => {
  await runtime?.end();
  await owner?.end();
});
async function id(sql: string, values: unknown[]): Promise<string> {
  const r = await owner.query<{ id: string }>(sql, values);
  if (!r.rows[0]) throw new Error("Missing fixture id");
  return r.rows[0].id;
}
async function link(org: string): Promise<string> {
  return id(
    "INSERT INTO chat_links(organization_id, token_hash, type, label) VALUES($1,$2,'standard','Data group') RETURNING id",
    [org, randomUUID()],
  );
}
async function model(org: string, key: string): Promise<string> {
  return id(
    `INSERT INTO fiche_collectes(organization_id,key,label,fields,scope_mode) VALUES($1,$2,$2,'[{"name":"note","label":"Note","type":"text","required":false}]'::jsonb,'global') RETURNING id`,
    [org, key],
  );
}
async function config(
  org: string,
  project: string,
  version: number,
  sources: unknown,
): Promise<string> {
  return id(
    "INSERT INTO chatbot_configs(organization_id,chat_link_id,version,information_sources) VALUES($1,$2,$3,$4::jsonb) RETURNING id",
    [org, project, version, JSON.stringify(sources)],
  );
}

describe("Regroupement Données : sources conversationnelles", () => {
  it("regroupe les modèles de la configuration courante et respecte le périmètre", async () => {
    const org = await makeOrganization(owner, "Data groups A");
    const foreign = await makeOrganization(owner, "Data groups B");
    const project = await link(org);
    const noConfig = await link(org);
    const foreignLink = await link(foreign);
    const orders = await model(org, "group-orders");
    const hours = await model(org, "group-hours");
    const disabled = await model(org, "group-disabled");
    const historical = await model(org, "group-historical");
    const stringEnabled = await model(org, "group-string-enabled");
    const foreignOrders = await model(foreign, "group-orders");
    const source = { enabled: true, mode: "all", ficheIds: [] };
    await config(org, project, 1, { dataSources: { models: { "group-historical": source } } });
    const current = await config(org, project, 2, {
      dataSources: {
        models: {
          "group-orders": source,
          "group-hours": source,
          "group-disabled": { ...source, enabled: false },
          "group-string-enabled": { ...source, enabled: "true" },
          "group-foreign-only": source,
        },
      },
    });
    await owner.query(
      "UPDATE chat_links SET current_config_id=$3 WHERE organization_id=$1 AND id=$2",
      [org, project, current],
    );
    await config(org, project, 3, { dataSources: { models: { "group-historical": source } } });
    await owner.query(
      "UPDATE chat_links SET current_config_id=$3 WHERE organization_id=$1 AND id=$2",
      [
        foreign,
        foreignLink,
        await config(foreign, foreignLink, 1, {
          dataSources: { models: { "group-orders": source } },
        }),
      ],
    );
    const groups = await loadDataChatbotGroups(runtime, org, { includeConversationSources: true });
    expect(groups.find((g) => g.id === project)?.modelIds).toEqual(new Set([orders, hours]));
    expect(groups.find((g) => g.id === noConfig)?.modelIds).toEqual(new Set());
    expect(groups.some((g) => g.id === foreignLink)).toBe(false);
    expect(groups.some((g) => g.modelIds.has(foreignOrders))).toBe(false);
    expect((await loadChatLinkDataScope(runtime, org, project))?.modelIds).toEqual(
      new Set([orders, hours]),
    );
    expect(await loadChatLinkDataScope(runtime, org, foreignLink)).toBeNull();
    const unchanged = await loadDataChatbotGroups(runtime, org);
    expect(unchanged.find((g) => g.id === project)?.modelIds).toEqual(new Set());
    await owner.query(
      "UPDATE chat_links SET current_config_id=$3 WHERE organization_id=$1 AND id=$2",
      [
        org,
        project,
        await config(org, project, 4, {
          dataSources: { models: { "group-orders": { ...source, enabled: false } } },
        }),
      ],
    );
    expect((await loadChatLinkDataScope(runtime, org, project))?.modelIds).toEqual(new Set());
    expect(disabled).toBeTruthy();
    expect(historical).toBeTruthy();
    expect(stringEnabled).toBeTruthy();
  });
  it("ignore les anciennes configurations sans models objet", async () => {
    const org = await makeOrganization(owner, "Data groups invalid");
    await model(org, "group-invalid");
    for (const sources of [
      { dataSources: { "group-invalid": { enabled: true } } },
      { dataSources: { models: [] } },
      { dataSources: { models: null } },
      { dataSources: { models: "invalid" } },
    ]) {
      const project = await link(org);
      const cfg = await config(org, project, 1, sources);
      await owner.query(
        "UPDATE chat_links SET current_config_id=$3 WHERE organization_id=$1 AND id=$2",
        [org, project, cfg],
      );
      expect((await loadChatLinkDataScope(runtime, org, project))?.modelIds).toEqual(new Set());
    }
    const groups = await loadDataChatbotGroups(runtime, org, { includeConversationSources: true });
    expect(groups).toHaveLength(4);
    expect(groups.every((g) => g.modelIds.size === 0)).toBe(true);
  });
});
