import type { Pool } from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import { RuntimeCache } from "@/infrastructure/cache/runtime-cache";
import { pgChatbotConfigRepository } from "@/infrastructure/db/chatbot-config-repository";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import {
  cachedChatbotConfigRepository,
  cachedFicheCollecteRepository,
} from "@/infrastructure/db/runtime-cache-repositories";
import { pgRuntimeCacheRevisionReader } from "@/infrastructure/db/runtime-cache-revisions";
import { runtimeCacheConfig } from "@/lib/env";
import { makeOrganization, setupDb } from "./helpers/db";

let pool: Pool;
let org: string;
let otherOrg: string;
let link: string;

const newCache = () =>
  new RuntimeCache({ ...runtimeCacheConfig(), url: undefined, centralUrl: undefined });

beforeAll(async () => {
  pool = await setupDb();
  org = await makeOrganization(pool, "Cache revision A");
  otherOrg = await makeOrganization(pool, "Cache revision B");
  const { rows } = await pool.query<{ id: string }>(
    "INSERT INTO chat_links (organization_id, token_hash, type) VALUES ($1, 'cache-revision-link', 'standard') RETURNING id",
    [org],
  );
  if (!rows[0]) throw new Error("Lien absent");
  link = rows[0].id;
});

afterAll(async () => {
  if (pool) await pool.end();
});

it("les écritures SQL, scopes et rollbacks changent la révision modèle uniquement au COMMIT", async () => {
  const read = pgRuntimeCacheRevisionReader(pool, "model-meta");
  const base = pgFicheCollecteRepository(pool, { bypassCache: true });
  const a = cachedFicheCollecteRepository(base, newCache(), read);
  const b = cachedFicheCollecteRepository(base, newCache(), read);
  // Le trigger de provisioning des modèles par défaut doit être couvert.
  const initial = await read(org, org);
  expect(initial).not.toBeNull();
  const foreign = await read(otherOrg, otherOrg);
  await a.list(org);
  await b.list(org);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "INSERT INTO fiche_collectes (organization_id, key, label) VALUES ($1, 'revision-rollback', 'rollback')",
      [org],
    );
    expect(await read(org, org)).toBe(initial);
    await client.query("ROLLBACK");
  } finally {
    client.release();
  }
  expect(await read(org, org)).toBe(initial);
  const { rows } = await pool.query<{ id: string }>(
    "INSERT INTO fiche_collectes (organization_id, key, label) VALUES ($1, 'revision-model', 'initial') RETURNING id",
    [org],
  );
  if (!rows[0]) throw new Error("Modèle absent");
  const id = rows[0].id;
  const created = await read(org, org);
  expect(created).not.toBe(initial);
  expect(await a.findById(org, id)).toMatchObject({ label: "initial" });
  expect(await b.findByKey(org, "revision-model")).toMatchObject({ label: "initial" });
  // Mutation via bypassCache : aucune publication n'est nécessaire à la correction.
  await base.setDefaultScope(org, id, "none", []);
  expect(await read(org, org)).not.toBe(created);
  expect(await a.findById(org, id)).toMatchObject({ defaultScopeMode: "none" });
  await pool.query("UPDATE fiche_collectes SET label = 'updated' WHERE id = $1", [id]);
  expect(await b.findById(org, id)).toMatchObject({ label: "updated" });
  await base.delete(org, id);
  expect(await a.findById(org, id)).toBeNull();
  expect(await b.findById(org, id)).toBeNull();
  expect(await read(otherOrg, otherOrg)).toBe(foreign);
});

it("les insertions directes de configurations et les suppressions sont visibles sans Pub/Sub", async () => {
  const read = pgRuntimeCacheRevisionReader(pool, "link-config");
  const base = pgChatbotConfigRepository(pool, { bypassCache: true });
  const a = cachedChatbotConfigRepository(base, newCache(), read);
  const b = cachedChatbotConfigRepository(base, newCache(), read);
  // Même chemin SQL que le provisioning : pas de createVersion décoré.
  const insert = (version: number) =>
    pool.query(
      `INSERT INTO chatbot_configs (organization_id, chat_link_id, version, system_prompt, simple_settings)
       VALUES ($1, $2, $3, $4, $5::jsonb)`,
      [
        org,
        link,
        version,
        `version ${version}`,
        JSON.stringify({
          role: "",
          objective: "",
          language: { mode: "auto" },
          tone: "",
          guardrails: [],
          extraInstructions: "",
        }),
      ],
    );
  await insert(1);
  const initial = await read(org, link);
  expect(initial).not.toBeNull();
  expect(await a.currentForLink(org, link)).toMatchObject({ version: 1 });
  expect(await b.currentForLink(org, link)).toMatchObject({ version: 1 });
  await insert(2);
  expect(await read(org, link)).not.toBe(initial);
  expect(await a.currentForLink(org, link)).toMatchObject({ version: 2 });
  expect(await b.currentForLink(org, link)).toMatchObject({ version: 2 });
  await pool.query("DELETE FROM chatbot_configs WHERE chat_link_id = $1 AND version = 2", [link]);
  expect(await a.currentForLink(org, link)).toMatchObject({ version: 1 });
  expect(await b.currentForLink(org, link)).toMatchObject({ version: 1 });
  expect(await b.currentForLink(otherOrg, link)).toBeNull();
});
