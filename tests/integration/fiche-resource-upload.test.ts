import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/fiches/resource/route";
import { pgFicheResourceRepository } from "@/infrastructure/db/fiche-resource-repository";
import { diskMediaStorage } from "@/infrastructure/storage/disk-media-storage";
import { makeOrganization, setupDb } from "./helpers/db";

let pool: Pool;
let directory: string;
let org: string;
let other: string;
let actorOrg: string;
const pdf = "%PDF-1.7\nexample";
vi.mock("@/infrastructure/db/pool", () => ({ getPool: () => pool }));
vi.mock("@/infrastructure/storage", () => ({ mediaStorage: () => diskMediaStorage(directory) }));
vi.mock("@/app/api/_lib/require-user", () => ({
  requireRole: async () => ({ organizationId: actorOrg }),
}));

beforeAll(async () => {
  pool = await setupDb();
  directory = await mkdtemp(join(tmpdir(), "fiche-resource-upload-"));
  org = await makeOrganization(pool, "Resource uploads");
  other = await makeOrganization(pool, "Other organization");
  actorOrg = org;
});
afterAll(async () => {
  await pool?.end();
  if (directory !== undefined) await rm(directory, { recursive: true, force: true });
});
function upload(content: string, mime: string): Promise<Response> {
  const form = new FormData();
  form.set("fichier", new File([content], "example", { type: mime }));
  return POST(new Request("http://localhost/api/fiches/resource", { method: "POST", body: form }));
}
describe("import et lecture des ressources de fiches — vrais PostgreSQL et disque", () => {
  it("importe un PDF, enregistre sa taille et interdit sa lecture par un autre tenant", async () => {
    actorOrg = org;
    const result = await upload(pdf, "application/pdf");
    expect(result.status).toBe(201);
    const body = (await result.json()) as { key: string; url: string; sizeBytes: number };
    expect(body.key).toContain(`/fiche-resources/`);
    expect(await pgFicheResourceRepository(pool).find(org, body.key)).toEqual({
      mime: "application/pdf",
      sizeBytes: body.sizeBytes,
    });
    const response = await GET(new Request(new URL(body.url, "http://localhost")));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(pdf);
    actorOrg = other;
    expect((await GET(new Request(new URL(body.url, "http://localhost")))).status).toBe(404);
    actorOrg = org;
  });
  it("rejette les formats actifs, la signature incohérente et le dépassement du quota", async () => {
    actorOrg = org;
    expect((await upload("<svg/>", "image/svg+xml")).status).toBe(400);
    expect((await upload("<html/>", "application/pdf")).status).toBe(400);
    await pool.query("UPDATE organizations SET max_storage_bytes = 0 WHERE id = $1", [org]);
    try {
      expect((await upload(pdf, "application/pdf")).status).toBe(413);
    } finally {
      await pool.query("UPDATE organizations SET max_storage_bytes = NULL WHERE id = $1", [org]);
    }
  });
});
