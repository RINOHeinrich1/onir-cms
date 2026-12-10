import { createHash } from "node:crypto";
import type { Pool } from "pg";
import { describe, expect, it } from "vitest";
import { presentationAssetReader } from "@/infrastructure/chatbot-bundle/read-presentation-asset";

const tenant = "4c1d7ea7-6acc-42b8-9c1a-9cb0c6729d43";
const id = "8c1d7ea7-6acc-42b8-9c1a-9cb0c6729d43";
const data = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
function fixture() {
  const row = {
    id,
    organization_id: tenant,
    storage_key: `orgs/${tenant}/image.png`,
    mime: "image/png",
    size_bytes: data.byteLength,
  };
  const reads: string[] = [];
  const db = {
    async query(sql: string, params: string[]) {
      expect(sql.includes("WHERE organization_id = $1 AND id = $2")).toBe(true);
      expect(params).toEqual([tenant, id]);
      return { rows: [row] };
    },
  } as unknown as Pick<Pool, "query">;
  const storage = {
    async read(key: string) {
      reads.push(key);
      return { data, contentType: "image/png" };
    },
  };
  return { row, reads, db, storage };
}
describe("B02.B2 — verified presentation asset reader", () => {
  it("uses tenant-scoped SQL and hashes actual stored bytes", async () => {
    const f = fixture();
    expect(await presentationAssetReader(f.db, f.storage).readVerified(tenant, id)).toEqual({
      id,
      organizationId: tenant,
      mime: "image/png",
      sizeBytes: data.byteLength,
      sha256: createHash("sha256").update(data).digest("hex"),
    });
    expect(f.reads).toEqual([f.row.storage_key]);
  });
  it("does not read foreign metadata or a foreign storage key", async () => {
    const f = fixture();
    f.row.organization_id = "foreign";
    expect(await presentationAssetReader(f.db, f.storage).readVerified(tenant, id)).toBe(null);
    f.row.organization_id = tenant;
    f.row.storage_key = "orgs/foreign/image.png";
    expect(await presentationAssetReader(f.db, f.storage).readVerified(tenant, id)).toBe(null);
    expect(f.reads).toEqual([]);
  });
  it("captures bytes only after the native tenant, size and MIME checks", async () => {
    const f = fixture();
    const captured: Buffer[] = [];
    const reader = presentationAssetReader(f.db, f.storage, (_sha, bytes) => captured.push(bytes));
    f.row.organization_id = "foreign";
    expect(await reader.readVerified(tenant, id)).toBeNull();
    expect(captured).toEqual([]);
    f.row.organization_id = tenant;
    expect(await reader.readVerified(tenant, id)).not.toBeNull();
    expect(captured).toEqual([data]);
  });
  it("rejects inconsistent size, MIME and absent bytes", async () => {
    const f = fixture();
    f.row.size_bytes++;
    expect(await presentationAssetReader(f.db, f.storage).readVerified(tenant, id)).toBe(null);
    f.row.size_bytes--;
    f.row.mime = "image/jpeg";
    expect(await presentationAssetReader(f.db, f.storage).readVerified(tenant, id)).toBe(null);
    f.row.mime = "image/png";
    expect(
      await presentationAssetReader(f.db, {
        async read() {
          return null;
        },
      }).readVerified(tenant, id),
    ).toBe(null);
  });
});
