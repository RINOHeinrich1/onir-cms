import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { diskMediaStorage } from "@/infrastructure/storage/disk-media-storage";

const org = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";

describe("B06.B preallocated storage", () => {
  it("plans before writing, refuses a mutated descriptor/bytes and never overwrites", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "onir-prepared-"));
    try {
      const storage = diskMediaStorage(dir);
      const data = Buffer.from("physical object");
      const object = storage.prepare({ organizationId: org, contentType: "text/javascript", data });
      expect(object.key.startsWith(`orgs/${org}/`)).toBe(true);
      expect(await storage.existsPrepared(object)).toBe(false);
      await expect(
        storage.putPrepared({ ...object, organizationId: other }, data),
      ).rejects.toThrow();
      await expect(storage.putPrepared(object, Buffer.alloc(data.length))).rejects.toThrow();
      await storage.putPrepared(object, data);
      expect(await storage.existsPrepared(object)).toBe(true);
      await expect(storage.putPrepared(object, data)).rejects.toThrow();
      expect((await storage.read(object.key))?.data).toEqual(data);
      await storage.remove(object.key);
      expect(await storage.existsPrepared(object)).toBe(false);
      const resource = storage.prepare({
        organizationId: org,
        namespace: "fiche-resource",
        contentType: "image/png",
        data,
      });
      expect(resource.key.startsWith(`orgs/${org}/fiche-resources/`)).toBe(true);
      await storage.putPrepared(resource, data);
      expect((await storage.read(resource.key, resource.namespace))?.data).toEqual(data);
      await storage.remove(resource.key, resource.namespace);
      expect(await storage.existsPrepared(resource)).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
