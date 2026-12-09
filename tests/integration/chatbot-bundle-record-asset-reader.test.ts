import { createHash, randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { recordAssetReader } from "@/infrastructure/chatbot-bundle/read-record-asset";
import { pgFicheResourceRepository } from "@/infrastructure/db/fiche-resource-repository";
import { makeOrganization, setupDb } from "./helpers/db";

let pool: Pool;
let orgA: string;
let orgB: string;
let key: string;
const data = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

function storage(
  file: { data: Buffer; contentType: string } | null = { data, contentType: "image/png" },
) {
  const reads: string[] = [];
  return {
    reads,
    port: {
      async save() {
        throw new Error("write forbidden");
      },
      async read(resource: string, namespace?: string) {
        reads.push(`${namespace ?? ""}:${resource}`);
        return file;
      },
      async remove() {
        throw new Error("write forbidden");
      },
    },
  };
}

beforeAll(async () => {
  pool = await setupDb();
  orgA = await makeOrganization(pool, "Record assets A");
  orgB = await makeOrganization(pool, "Record assets B");
  key = `orgs/${orgA}/fiche-resources/${randomUUID()}.png`;
  await pool.query(
    "INSERT INTO fiche_resources (organization_id, storage_key, mime, size_bytes) VALUES ($1, $2, 'image/png', $3)",
    [orgA, key, data.byteLength],
  );
});

afterAll(async () => {
  if (pool) await pool.end();
});

describe("B02.C2 recordAssetReader with PostgreSQL fiche_resources", () => {
  it("reads and hashes the real bytes through the native registry", async () => {
    const s = storage();
    const reader = recordAssetReader({
      storage: s.port,
      registry: pgFicheResourceRepository(pool),
    });
    expect(await reader.readVerified(orgA, key, 10_000)).toEqual({
      organizationId: orgA,
      key,
      mime: "image/png",
      sizeBytes: data.byteLength,
      sha256: createHash("sha256").update(data).digest("hex"),
    });
    expect(s.reads).toEqual([`fiche-resource:${key}`]);
  });

  it("rejects foreign tenant, legacy key, missing registration and oversized budget", async () => {
    const s = storage();
    const reader = recordAssetReader({
      storage: s.port,
      registry: pgFicheResourceRepository(pool),
    });
    expect(await reader.readVerified(orgB, key, 10_000)).toBeNull();
    expect(await reader.readVerified(orgA, `orgs/${orgA}/${randomUUID()}.png`, 10_000)).toBeNull();
    const missing = `orgs/${orgA}/fiche-resources/${randomUUID()}.png`;
    expect(await reader.readVerified(orgA, missing, 10_000)).toBeNull();
    expect(await reader.readVerified(orgA, key, 1)).toBeNull();
    expect(s.reads).toEqual([]);
  });

  it("rejects metadata or byte size mismatches before returning an asset", async () => {
    const s = storage();
    const reader = recordAssetReader({
      storage: s.port,
      registry: pgFicheResourceRepository(pool),
    });
    await pool.query(
      "UPDATE fiche_resources SET mime = 'image/jpeg' WHERE organization_id = $1 AND storage_key = $2",
      [orgA, key],
    );
    expect(await reader.readVerified(orgA, key, 10_000)).toBeNull();
    await pool.query(
      "UPDATE fiche_resources SET mime = 'image/png', size_bytes = size_bytes + 1 WHERE organization_id = $1 AND storage_key = $2",
      [orgA, key],
    );
    expect(await reader.readVerified(orgA, key, 10_000)).toBeNull();
    await pool.query(
      "UPDATE fiche_resources SET size_bytes = $2 WHERE organization_id = $1 AND storage_key = $3",
      [orgA, data.byteLength, key],
    );
    const wrongBytes = storage({ data: Buffer.alloc(data.byteLength), contentType: "image/png" });
    const wrongReader = recordAssetReader({
      storage: wrongBytes.port,
      registry: pgFicheResourceRepository(pool),
    });
    expect(await wrongReader.readVerified(orgA, key, 10_000)).toBeNull();
  });
});
