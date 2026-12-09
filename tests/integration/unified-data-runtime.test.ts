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

// Remplace les anciens tests sur base_connaissances et medias : les garanties
// d'isolation et de sélection appartiennent maintenant au lecteur générique.
describe("PostgreSQL — modèles par défaut et portée générique", () => {
  it.each(["connaissances", "photos", "liens"] as const)(
    "préserve l'unicité locale et refuse les accès croisés pour %s",
    async (key) => {
      const repo = pgFicheRepository(pool);
      const data =
        key === "connaissances" ? { titre: "Partagé", contenu: "A" } : { libelle: "Partagé" };
      const input = {
        conversationId: null,
        prospectId: null,
        createdBy: null,
        ficheKey: key,
        scopeMode: "global" as const,
        data,
      };
      const a = await repo.create(org, input);
      const b = await repo.create(other, input);
      await expect(repo.create(org, input)).rejects.toThrow();
      expect(await repo.findById(org, b.id)).toBeNull();
      expect(await repo.update(org, b.id, { data: {} })).toBeNull();
      expect(await repo.setArchivee(org, b.id, true)).toBeNull();
      expect((await repo.findById(other, b.id))?.data).toEqual(data);
      const runtime = repo.listForModelRuntime;
      if (runtime === undefined) throw new Error("Méthode runtime absente");
      expect((await runtime(org, link, key, [a.id, b.id])).map((f) => f.id)).toEqual([a.id]);
      expect(await runtime(org, link, key, [])).toEqual([]);
      await repo.update(org, a.id, { scopeMode: "restricted", chatLinkIds: [link, second] });
      expect((await runtime(org, link, key, null)).map((f) => f.id)).toContain(a.id);
      expect((await runtime(org, second, key, null)).map((f) => f.id)).toContain(a.id);
      await repo.update(org, a.id, { chatLinkIds: [second] });
      expect(await runtime(org, link, key, [a.id])).toEqual([]);
      expect((await runtime(org, second, key, [a.id])).map((f) => f.id)).toEqual([a.id]);
      await repo.update(org, a.id, { scopeMode: "global", chatLinkIds: [] });
      expect((await runtime(org, link, key, [a.id])).map((f) => f.id)).toEqual([a.id]);
    },
  );
});
