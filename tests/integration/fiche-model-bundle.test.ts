import type { Pool } from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { FicheModelImportEntry } from "@/application/ports/fiche-collecte-repository";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { makeOrganization, makeUser, setupDb } from "./helpers/db";

let pool: Pool;
let org: string;
let user: string;
beforeAll(async () => {
  pool = await setupDb();
  org = await makeOrganization(pool, "Bundle atomique");
  user = await makeUser(pool, "bundle@example.test");
});
afterAll(async () => {
  if (pool) await pool.end();
});
function entry(key: string): FicheModelImportEntry {
  return {
    input: {
      key,
      label: key,
      description: "",
      intent: "",
      fields: [],
      statuses: [],
      renderTemplate: "",
      instructions: "",
    },
    retrieval: null,
    defaultScopeMode: "none",
  };
}
it("rollback des modèles et versions si la seconde insertion échoue", async () => {
  const repo = pgFicheCollecteRepository(pool);
  await repo.create(org, entry("conflict-bundle").input, user);
  await expect(
    repo.createBundle(org, [entry("rollback-bundle"), entry("conflict-bundle")], user),
  ).rejects.toThrow();
  expect(await repo.findByKey(org, "rollback-bundle")).toBeNull();
  const versions = await pool.query("SELECT id FROM fiche_collecte_versions WHERE key = $1", [
    "rollback-bundle",
  ]);
  expect(versions.rowCount).toBe(0);
  const created = await repo.createBundle(org, [entry("success-bundle")], user);
  expect(created[0]?.defaultScopeMode).toBe("none");
  expect((await repo.findByKey(org, "success-bundle"))?.defaultScopeMode).toBe("none");
});
