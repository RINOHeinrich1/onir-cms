import { readFile } from "node:fs/promises";
import type { Pool, PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CatalogPublication } from "@/domain/project-template-catalog";
import {
  pgProjectTemplateCatalogReader,
  pgProjectTemplateCatalogWriter,
} from "@/infrastructure/db/project-template-catalog-repository";
import { importedRow } from "../helpers/project-template-catalog";
import { makeOrganization, makeUser, setupDb, testDatabaseUrl } from "./helpers/db";

let pool: Pool;
let a: string;
let b: string;
let user: string;
const descriptor: CatalogPublication = {
  publisherId: "onirtech",
  key: "known-test",
  version: "1.0.0",
  name: "Générique",
  description: "",
  expectedRevision: 0,
  active: true,
  recommendation: { scope: "generalist" },
};
async function withRole<T>(
  role: "onir_app" | "onir_platform_admin",
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query(`SET ROLE ${role}`);
    return await fn(client);
  } finally {
    await client.query("RESET ROLE");
    client.release();
  }
}
async function seed(key: string, owner: string | null, assigned: string, disabled = false) {
  const row = importedRow(key, { ownerOrganizationId: owner });
  const result = await pool.query<{ id: string }>(
    "INSERT INTO visual_templates (key,name,owner_organization_id) VALUES ($1,$2,$3) RETURNING id",
    [key, row.name, owner],
  );
  const id = result.rows[0]?.id;
  if (!id) throw new Error("template fixture absent");
  await pool.query(
    `INSERT INTO visual_template_versions (template_id,version,host_protocol,trust_level,mode,manifest,entry,integrity,health_status,disabled_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'ok',CASE WHEN $9::boolean THEN now() END)`,
    [
      id,
      row.version,
      row.hostProtocol,
      row.trustLevel,
      row.mode,
      JSON.stringify(row.manifest),
      row.entry,
      row.integrity,
      disabled,
    ],
  );
  await pool.query(
    "INSERT INTO organization_visual_templates (organization_id,template_id) VALUES ($1,$2)",
    [assigned, id],
  );
  return id;
}
async function counts() {
  const { rows } = await pool.query(`SELECT (SELECT count(*) FROM visual_templates) AS templates,
  (SELECT count(*) FROM visual_template_versions) AS versions,
  (SELECT count(*) FROM organization_visual_templates) AS assignments,
  (SELECT count(*) FROM visual_template_assets) AS assets`);
  return rows[0];
}
function guard() {
  const u = new URL(testDatabaseUrl());
  if (
    !["127.0.0.1", "localhost", "[::1]"].includes(u.hostname) ||
    u.pathname !== "/onir_ui05b2_test" ||
    process.env.ONIR_UI05B2_ALLOW_RESET !== "1"
  )
    throw new Error("Base locale jetable onir_ui05b2_test et ONIR_UI05B2_ALLOW_RESET=1 requis");
}
beforeAll(async () => {
  guard();
  pool = await setupDb("0178_app_user_personal_two_factor.sql");
  user = await makeUser(pool, "catalog-platform@example.test", { superAdmin: true });
  a = await makeOrganization(pool, "Catalogue A");
  b = await makeOrganization(pool, "Catalogue B");
  await seed("platform", null, a, true);
  await seed("private-a", a, a);
  // Malformed fixture intentionally assigned to A; ownership remains decisive.
  await seed("private-b", b, a);
  const before = await counts();
  await pool.query(
    await readFile("src/infrastructure/db/migrations/0179_project_template_catalog.sql", "utf8"),
  );
  await pool.query("INSERT INTO schema_migrations (name) VALUES ($1)", [
    "0179_project_template_catalog.sql",
  ]);
  expect(await counts()).toEqual(before);
});
afterAll(async () => {
  await pool?.end();
});

describe("Migration 0179 et repository PostgreSQL réel", () => {
  it("lecture runtime NOBYPASSRLS non owner et filtrage tenant strict", async () => {
    await withRole("onir_app", async (client) => {
      const { rows } = await client.query(`SELECT rolsuper,rolbypassrls,
        (SELECT tableowner=current_user FROM pg_tables WHERE tablename='project_template_catalog_revisions' AND schemaname='public') AS owner
        FROM pg_roles WHERE rolname=current_user`);
      expect(rows[0]).toEqual({ rolsuper: false, rolbypassrls: false, owner: false });
      const repo = pgProjectTemplateCatalogReader(client);
      const visible = await repo.listVisibleVersions(a);
      expect(visible.map((e) => e.key).sort()).toEqual(["platform", "private-a"]);
      expect(visible.find((e) => e.key === "platform")).toMatchObject({
        assigned: true,
        versionDisabled: true,
      });
      const other = await repo.listVisibleVersions(b);
      expect(other.map((e) => e.key).sort()).toEqual(["platform", "private-b"]);
      expect(other.find((e) => e.key === "platform")?.assigned).toBe(false);
      await expect(
        pgProjectTemplateCatalogWriter(client).appendRevision(descriptor, user),
      ).rejects.toMatchObject({ code: "42501" });
    });
  });
  it("publication append-only, CAS concurrent, retrait sans résurrection ni installation", async () => {
    const before = await counts();
    const publish = (p: CatalogPublication) =>
      withRole("onir_platform_admin", (client) =>
        pgProjectTemplateCatalogWriter(client).appendRevision(p, user),
      );
    const first = await Promise.all([
      publish(descriptor),
      publish({ ...descriptor, name: "Concurrence" }),
    ]);
    expect(first.filter(Boolean)).toHaveLength(1);
    expect(await publish(descriptor)).toBeNull();
    expect(await publish({ ...descriptor, expectedRevision: 1, active: false })).toMatchObject({
      revision: 2,
      active: false,
    });
    await withRole("onir_app", async (client) => {
      expect(await pgProjectTemplateCatalogReader(client).listKnownRevisions()).toEqual([
        expect.objectContaining({ key: descriptor.key, revision: 2, active: false }),
      ]);
    });
    await withRole("onir_platform_admin", async (client) => {
      await expect(
        client.query("UPDATE project_template_catalog_revisions SET active=true"),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(
        client.query("DELETE FROM project_template_catalog_revisions"),
      ).rejects.toMatchObject({ code: "42501" });
    });
    const { rows } = await pool.query(
      "SELECT revision,created_by FROM project_template_catalog_revisions ORDER BY revision",
    );
    expect(rows).toEqual([
      { revision: 1, created_by: user },
      { revision: 2, created_by: user },
    ]);
    expect(await counts()).toEqual(before);
  });
});
