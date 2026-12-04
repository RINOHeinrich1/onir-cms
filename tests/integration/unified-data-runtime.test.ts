import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pgFicheRepository } from "@/infrastructure/db/fiche-repository";
import { makeOrganization, setupDb } from "./helpers/db";

let pool: Pool;
let org: string;
let other: string;
let link: string;
let second: string;
let model: string;
let otherModel: string;

async function insertLink(organizationId: string, label: string): Promise<string> {
  const result = await pool.query<{ id: string }>(
    `INSERT INTO chat_links (organization_id, token_hash, type, label)
     VALUES ($1, $2, 'standard', $3) RETURNING id`,
    [organizationId, `runtime-test-${label}-${organizationId}`, label],
  );
  const row = result.rows[0];
  if (row === undefined) throw new Error("Lien de test non créé");
  return row.id;
}

async function insertModel(organizationId: string): Promise<string> {
  const result = await pool.query<{ id: string }>(
    `INSERT INTO fiche_collectes (organization_id, key, label, scope_mode, chat_link_ids)
     VALUES ($1, 'runtime-test', 'Runtime test', 'restricted', $2::uuid[]) RETURNING id`,
    [organizationId, organizationId === org ? [link] : []],
  );
  const row = result.rows[0];
  if (row === undefined) throw new Error("Lien de test non créé");
  return row.id;
}

beforeAll(async () => {
  pool = await setupDb();
  org = await makeOrganization(pool, "Runtime A");
  other = await makeOrganization(pool, "Runtime B");
  link = await insertLink(org, "a");
  second = await insertLink(org, "b");
  model = await insertModel(org);
  otherModel = await insertModel(other);
});
afterAll(async () => {
  await pool?.end();
});

describe("PostgreSQL — projection runtime et portée", () => {
  it("filtre tenant, modèle, sélection, archivage et les quatre portées", async () => {
    const repo = pgFicheRepository(pool);
    const create = (
      organizationId: string,
      ficheCollecteId: string,
      scopeMode: "global" | "inherit" | "restricted" | "none",
      chatLinkIds: string[] = [],
    ) =>
      repo.create(organizationId, {
        conversationId: null,
        prospectId: null,
        createdBy: null,
        ficheCollecteId,
        ficheKey: "runtime-test",
        scopeMode,
        chatLinkIds,
        data: { titre: scopeMode },
      });
    const global = await create(org, model, "global");
    const inherited = await create(org, model, "inherit");
    const restricted = await create(org, model, "restricted", [link]);
    const none = await create(org, model, "none");
    const archived = await create(org, model, "global");
    await repo.setArchivee(org, archived.id, true);
    const foreign = await create(other, otherModel, "global");
    // Reproduit une ancienne colonne dénormalisée devenue obsolète après révocation.
    await pool.query("UPDATE fiches SET chat_link_ids = ARRAY[$2]::uuid[] WHERE id = $1", [
      restricted.id,
      second,
    ]);
    const allIds = [global.id, inherited.id, restricted.id, none.id, archived.id, foreign.id];
    const runtime = repo.listForModelRuntime;
    if (runtime === undefined) throw new Error("Méthode runtime absente");
    expect((await runtime(org, link, "runtime-test", allIds)).map((f) => f.id).sort()).toEqual(
      [global.id, inherited.id, restricted.id].sort(),
    );
    expect((await runtime(org, second, "runtime-test", allIds)).map((f) => f.id)).toEqual([
      global.id,
    ]);
    expect(await runtime(org, link, "runtime-test", [])).toEqual([]);
    expect(await runtime(org, link, "wrong-model", null)).toEqual([]);
    await repo.update(org, restricted.id, { chatLinkIds: [] });
    expect(await runtime(org, link, "runtime-test", [restricted.id])).toEqual([]);
  });
});
