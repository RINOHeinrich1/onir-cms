import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/fiches/resource/route";
import { POST as createRecord } from "@/app/api/fiches/route";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { pgFicheResourceRepository } from "@/infrastructure/db/fiche-resource-repository";
import { diskMediaStorage } from "@/infrastructure/storage/disk-media-storage";
import { makeOrganization, makeUser, setupDb } from "./helpers/db";

let pool: Pool;
let directory: string;
let org: string;
let other: string;
let actorOrg: string;
let actorId: string;
const pdf = "%PDF-1.7\nexample";
vi.mock("@/infrastructure/db/pool", () => ({ getPool: () => pool }));
vi.mock("@/infrastructure/storage", () => ({ mediaStorage: () => diskMediaStorage(directory) }));
vi.mock("@/app/api/_lib/require-user", () => ({
  requireRole: async () => ({
    organizationId: actorOrg,
    id: actorId,
    role: "admin",
    isSuperAdmin: false,
  }),
}));

beforeAll(async () => {
  pool = await setupDb();
  directory = await mkdtemp(join(tmpdir(), "fiche-resource-upload-"));
  org = await makeOrganization(pool, "Resource uploads");
  other = await makeOrganization(pool, "Other organization");
  actorOrg = org;
  actorId = await makeUser(pool, "resource-upload-test@example.test");
});
afterAll(async () => {
  await pool?.end();
  if (directory !== undefined) await rm(directory, { recursive: true, force: true });
});
function upload(
  content: string,
  mime: string,
  binding: Record<string, string> = {},
  filename = "example",
): Promise<Response> {
  const form = new FormData();
  form.set("fichier", new File([content], filename, { type: mime }));
  for (const [name, value] of Object.entries(binding)) form.set(name, value);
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
  it("applique le MIME et la taille du modèle à l’import et à la création", async () => {
    actorOrg = org;
    const model = await pgFicheCollecteRepository(pool).create(
      org,
      {
        key: "resource-audio-test",
        label: "Audio",
        description: "",
        intent: "",
        fields: [
          {
            name: "support",
            label: "Support",
            type: "file",
            required: true,
            file: { accept: ["audio/mpeg"], maxFiles: 2, maxBytes: 20 },
          },
        ],
        statuses: [],
        renderTemplate: "",
        instructions: "",
      },
      actorId,
    );
    const binding = { ficheCollecteId: model.id, fieldPath: "support" };
    expect((await upload(pdf, "application/pdf", binding)).status).toBe(400);
    expect((await upload("ID3" + "x".repeat(30), "audio/mpeg", binding)).status).toBe(400);
    actorOrg = other;
    expect((await upload("ID3demo", "audio/mpeg", binding)).status).toBe(404);
    actorOrg = org;
    const first = await upload("ID3demo", "audio/mpeg", binding);
    const second = await upload("ID3autre", "audio/mpeg", binding);
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    const a = (await first.json()) as { key: string };
    const b = (await second.json()) as { key: string };
    const unbound = await upload(pdf, "application/pdf");
    const wrong = (await unbound.json()) as { key: string };
    const create = (support: string[]) =>
      createRecord(
        new Request("http://localhost/api/fiches", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ficheCollecteId: model.id, data: { support } }),
        }),
      );
    expect((await create([wrong.key])).status).toBe(400);
    expect((await create([a.key, b.key, a.key])).status).toBe(400);
    const saved = await create([a.key, b.key]);
    expect(saved.status).toBe(201);
    expect((await saved.json()).fiche.data.support).toEqual([a.key, b.key]);
  });
  it("exige le double opt-in pour les imports opaques et conserve les octets et le nom de format", async () => {
    actorOrg = org;
    const model = await pgFicheCollecteRepository(pool).create(
      org,
      {
        key: "resource-opaque-test",
        label: "3D",
        description: "",
        intent: "",
        fields: [
          {
            name: "support",
            label: "Support",
            type: "file",
            required: true,
            file: { accept: [], customExtensions: ["glb"], maxFiles: 1, maxBytes: 100 },
          },
        ],
        statuses: [],
        renderTemplate: "",
        instructions: "",
      },
      actorId,
    );
    const binding = { ficheCollecteId: model.id, fieldPath: "support", customFormat: "true" };
    const previous = process.env.ONIR_CUSTOM_FILE_EXTENSIONS;
    try {
      process.env.ONIR_CUSTOM_FILE_EXTENSIONS = "";
      expect((await upload("opaque", "model/gltf-binary", binding, "model.glb")).status).toBe(400);
      process.env.ONIR_CUSTOM_FILE_EXTENSIONS = "glb,stl";
      expect(
        (await upload("opaque", "model/gltf-binary", { customFormat: "true" }, "model.glb")).status,
      ).toBe(400);
      expect(
        (await upload("opaque", "application/octet-stream", binding, "model.stl")).status,
      ).toBe(400);
      expect((await upload("opaque", "application/pdf", binding, "model.pdf")).status).toBe(400);
      const result = await upload("opaque", "model/gltf-binary", binding, "model.glb");
      expect(result.status).toBe(201);
      const body = (await result.json()) as {
        key: string;
        url: string;
        mime: string;
        customExtension: string;
      };
      expect(body.customExtension).toBe("glb");
      expect(body.mime).toBe("application/octet-stream");
      expect(body.key.endsWith(".opaque-glb")).toBe(true);
      const response = await GET(new Request(new URL(body.url, "http://localhost")));
      expect(response.headers.get("content-disposition")).toBe(
        'attachment; filename="document.glb"',
      );
      expect(await response.text()).toBe("opaque");
    } finally {
      if (previous === undefined) delete process.env.ONIR_CUSTOM_FILE_EXTENSIONS;
      else process.env.ONIR_CUSTOM_FILE_EXTENSIONS = previous;
    }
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
