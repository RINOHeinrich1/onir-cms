import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { recordAssetProjection } from "@/application/use-cases/chatbot-bundle/export-record-assets";
import type { TemplateDefinition, TemplateField } from "@/domain/entities/chat-template";
import { recordAssetReader } from "@/infrastructure/chatbot-bundle/read-record-asset";

const org = "4c1d7ea7-6acc-42b8-9c1a-9cb0c6729d43";
const other = "4c1d7ea7-6acc-42b8-9c1a-9cb0c6729d44";
const id = "8c1d7ea7-6acc-42b8-9c1a-9cb0c6729d43";
const key = `orgs/${org}/fiche-resources/${id}.png`;
const data = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const field: TemplateField = { name: "photo", label: "Photo", type: "image", required: true };
const definition: TemplateDefinition = {
  key: "produits",
  label: "Produits",
  description: "",
  systemPrompt: "",
  fields: [field],
  renderTemplate: "{{photo}}",
};
function fixture(capture?: (sha256: string, bytes: Buffer) => void) {
  const reads: string[] = [];
  const queries: string[][] = [];
  let metadata: { mime: string; sizeBytes: number } | null = {
    mime: "image/png",
    sizeBytes: data.byteLength,
  };
  let file: { data: Buffer; contentType: string } | null = { data, contentType: "image/png" };
  const reader = recordAssetReader(
    {
      registry: {
        async find(tenant, resource) {
          queries.push([tenant, resource]);
          return metadata;
        },
      },
      storage: {
        async read(resource, namespace) {
          reads.push(`${namespace}:${resource}`);
          return file;
        },
      },
    },
    capture,
  );
  return {
    reader,
    reads,
    queries,
    setMetadata: (v: typeof metadata) => {
      metadata = v;
    },
    setFile: (v: typeof file) => {
      file = v;
    },
  };
}
describe("B02.C2 — portable fiche resources", () => {
  it("captures bytes only after native tenant and registry checks", async () => {
    const captured: Buffer[] = [];
    const f = fixture((_sha, value) => captured.push(value));
    expect(await f.reader.readVerified(other, key, 100)).toBeNull();
    expect(captured).toEqual([]);
    expect(await f.reader.readVerified(org, key, 100)).not.toBeNull();
    expect(captured).toEqual([data]);
  });
  it("uses the native registry, hashes bytes and deduplicates typed references", async () => {
    const f = fixture();
    const projection = recordAssetProjection(org, f.reader);
    expect((await projection.value(key, field, definition)).portable).toEqual({
      $asset: "asset-record-1",
    });
    expect(
      (
        await projection.value(
          `/api/fiches/resource?key=${encodeURIComponent(key)}`,
          field,
          definition,
        )
      ).portable,
    ).toEqual({ $asset: "asset-record-1" });
    expect(f.queries).toEqual([[org, key]]);
    expect(f.reads).toEqual([`fiche-resource:${key}`]);
    expect(projection.assets()).toEqual([
      {
        ref: "asset-record-1",
        kind: "fiche_resource",
        fileName: "asset-record-1.png",
        mime: "image/png",
        sizeBytes: data.byteLength,
        sha256: createHash("sha256").update(data).digest("hex"),
      },
    ]);
  });
  it("rejects missing opt-in, foreign keys, legacy keys and fabricated markers", async () => {
    const f = fixture();
    await expect(recordAssetProjection(org).value(key, field, definition)).rejects.toThrow();
    const p = recordAssetProjection(org, f.reader);
    for (const raw of [
      key.replace(org, other),
      `orgs/${org}/${id}.png`,
      { $asset: "asset-record-1" },
    ])
      await expect(p.value(raw, field, definition)).rejects.toThrow();
    expect(f.queries).toEqual([]);
    expect(f.reads).toEqual([]);
  });
  it("keeps external links without accessing storage and rejects signed URLs", async () => {
    const f = fixture();
    const p = recordAssetProjection(org, f.reader);
    const url = "https://example.org/photo.png";
    expect((await p.value(url, field, definition)).portable).toBe(url);
    await expect(p.value(`${url}?X-Amz-Signature=secret`, field, definition)).rejects.toThrow();
    await expect(
      p.value(
        `https://example.org/api/fiches/resource?key=${encodeURIComponent(key)}`,
        field,
        definition,
      ),
    ).rejects.toThrow();
    expect(f.queries).toEqual([]);
  });
  it("checks each field's constraints even after deduplication", async () => {
    const f = fixture();
    const p = recordAssetProjection(org, f.reader);
    await p.value(key, field, definition);
    await expect(
      p.value(
        key,
        { ...field, file: { accept: ["image/png"], maxFiles: 1, maxBytes: 1 } },
        definition,
      ),
    ).rejects.toThrow();
    expect(f.reads.length).toBe(1);
  });
  it("rejects foreign/legacy/unregistered keys and excessive metadata before storage", async () => {
    const f = fixture();
    expect(await f.reader.readVerified(other, key, 100)).toBe(null);
    expect(await f.reader.readVerified(org, `orgs/${org}/${id}.png`, 100)).toBe(null);
    expect(f.queries).toEqual([]);
    expect(await f.reader.readVerified(org, key, 1)).toBe(null);
    f.setMetadata(null);
    expect(await f.reader.readVerified(org, key, 100)).toBe(null);
    expect(f.reads).toEqual([]);
  });
  it("rejects corrupt or missing stored content", async () => {
    const f = fixture();
    f.setFile({ data: Buffer.alloc(data.byteLength), contentType: "image/png" });
    expect(await f.reader.readVerified(org, key, 100)).toBe(null);
    f.setFile({ data, contentType: "image/jpeg" });
    expect(await f.reader.readVerified(org, key, 100)).toBe(null);
    f.setFile({ data: Buffer.concat([data, data]), contentType: "image/png" });
    expect(await f.reader.readVerified(org, key, 100)).toBe(null);
    f.setFile(null);
    expect(await f.reader.readVerified(org, key, 100)).toBe(null);
  });
  it("preserves custom extension only for a field that accepts opaque files", async () => {
    const opaqueKey = `orgs/${org}/fiche-resources/${id}.opaque-cad`;
    const f = fixture();
    f.setMetadata({ mime: "application/octet-stream", sizeBytes: data.byteLength });
    f.setFile({ data, contentType: "application/octet-stream" });
    const p = recordAssetProjection(org, f.reader);
    await expect(p.value(opaqueKey, field, definition)).rejects.toThrow();
    await p.value(
      opaqueKey,
      {
        ...field,
        type: "file",
        file: { accept: [], customExtensions: ["cad"], maxFiles: 1, maxBytes: 100 },
      },
      definition,
    );
    expect(p.assets()[0]?.customExtension).toBe("cad");
    expect(p.assets()[0]?.fileName).toBe("asset-record-1.cad");
  });
});
