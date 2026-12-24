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
  definitions: unknown[] = [],
  mission: string | null = null,
): Promise<string> {
  return id(
    "INSERT INTO chatbot_configs(organization_id,chat_link_id,version,information_sources,fiche_definitions,mission) VALUES($1,$2,$3,$4::jsonb,$5::jsonb,$6) RETURNING id",
    [org, project, version, JSON.stringify(sources), JSON.stringify(definitions), mission],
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

describe("Regroupement Données : modèles de collecte", () => {
  const options = { includeConversationSources: true, includeCollectionModels: true };
  async function activate(org: string, project: string, configId: string): Promise<void> {
    await owner.query(
      "UPDATE chat_links SET current_config_id=$3 WHERE organization_id=$1 AND id=$2",
      [org, project, configId],
    );
  }
  async function expectModels(org: string, project: string, expected: string[]): Promise<void> {
    expect((await loadChatLinkDataScope(runtime, org, project))?.modelIds).toEqual(
      new Set(expected),
    );
    const groups = await loadDataChatbotGroups(runtime, org, options);
    expect(groups.find((group) => group.id === project)?.modelIds).toEqual(new Set(expected));
  }
  it("affiche un modèle de collecte sans source ni fiche", async () => {
    const org = await makeOrganization(owner, "Collect only");
    const project = await link(org);
    const orders = await model(org, "collect-orders");
    await activate(
      org,
      project,
      await config(
        org,
        project,
        1,
        { dataSources: { models: {} } },
        [{ key: "collect-orders", sourceFicheId: orders }],
        "collect",
      ),
    );
    await expectModels(org, project, [orders]);
    expect(
      (await loadDataChatbotGroups(runtime, org)).find((group) => group.id === project)?.modelIds,
    ).toEqual(new Set());
  });
  it("combine collecte/alimentation sans doublon et ignore versions non courantes", async () => {
    const org = await makeOrganization(owner, "Collect hybrid");
    const project = await link(org);
    const collected = await model(org, "collect-hybrid");
    const shared = await model(org, "collect-shared");
    const historical = await model(org, "collect-historical");
    const source = { enabled: true, mode: "all", ficheIds: [] };
    await config(
      org,
      project,
      1,
      {},
      [{ key: "collect-historical", sourceFicheId: historical }],
      "collect",
    );
    const current = await config(
      org,
      project,
      2,
      { dataSources: { models: { "collect-shared": source } } },
      [
        { key: "collect-hybrid", sourceFicheId: collected },
        { key: "collect-shared", sourceFicheId: shared },
        { key: "collect-hybrid", sourceFicheId: collected },
      ],
      "hybrid",
    );
    await config(org, project, 3, {}, [{ key: "collect-historical" }], "collect");
    await activate(org, project, current);
    await expectModels(org, project, [collected, shared]);
    await activate(
      org,
      project,
      await config(
        org,
        project,
        4,
        { dataSources: { models: { "collect-shared": source } } },
        [{ key: "collect-hybrid", sourceFicheId: collected }],
        "inform",
      ),
    );
    await expectModels(org, project, [shared]);
  });
  it("privilégie l'ID source, résout les clés legacy et refuse les IDs invalides/étrangers", async () => {
    const org = await makeOrganization(owner, "Collect identity");
    const otherOrg = await makeOrganization(owner, "Collect other");
    const project = await link(org);
    const otherLink = await link(otherOrg);
    const explicit = await model(org, "collect-current-key");
    const homonym = await model(org, "collect-old-key");
    const legacy = await model(org, "collect-legacy");
    const forbiddenFallback = await model(org, "collect-forbidden");
    const other = await model(otherOrg, "collect-forbidden");
    const current = await config(
      org,
      project,
      1,
      {},
      [
        { key: "collect-old-key", sourceFicheId: explicit },
        { key: "collect-legacy" },
        { key: "collect-forbidden", sourceFicheId: other },
        { key: "collect-forbidden", sourceFicheId: randomUUID() },
        { key: "collect-forbidden", sourceFicheId: "invalid" },
        {},
      ],
      null,
    );
    await activate(org, project, current);
    await activate(
      otherOrg,
      otherLink,
      await config(
        otherOrg,
        otherLink,
        1,
        {},
        [{ key: "collect-forbidden", sourceFicheId: other }],
        "collect",
      ),
    );
    await expectModels(org, project, [explicit, legacy]);
    expect(await loadChatLinkDataScope(runtime, org, otherLink)).toBeNull();
    const groups = await loadDataChatbotGroups(runtime, org, options);
    expect(groups.some((g) => g.id === otherLink)).toBe(false);
    expect(groups.some((g) => g.modelIds.has(other))).toBe(false);
    expect(groups.some((g) => g.modelIds.has(homonym))).toBe(false);
    expect(groups.some((g) => g.modelIds.has(forbiddenFallback))).toBe(false);
  });
});
