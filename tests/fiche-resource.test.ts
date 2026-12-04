import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { ficheResourceResponse } from "@/app/api/_lib/fiche-resource-response";
import { readFicheResource } from "@/application/use-cases/fiches/resources/read-fiche-resource";
import type { SourceSchema } from "@/domain/conversation-source-fields";
import { ficheResourceForField, hasFicheResourceSignature } from "@/domain/fiche-resource";
import { resolveResourceLocation, resourcePolicyPath } from "@/domain/source-resource-locator";
import { diskMediaStorage } from "@/infrastructure/storage/disk-media-storage";
import {
  signedSourceResourceUrl,
  verifySourceResourceAccess,
} from "@/lib/conversation-source-token";
import { ficheImageSource } from "@/lib/fiche-image";

vi.mock("@/infrastructure/config/app-secrets", () => ({ sessionSecret: () => "resource-test" }));
const org = "11111111-1111-1111-1111-111111111111";
const id = "22222222-2222-2222-2222-222222222222";
const key = `orgs/${org}/fiche-resources/${id}.pdf`;
const root: SourceSchema = {
  key: "products",
  label: "Products",
  fields: [
    { name: "rows", label: "Rows", type: "tableau_de_fiches", ficheKey: "child", required: false },
  ],
};
const child: SourceSchema = {
  key: "child",
  label: "Child",
  fields: [{ name: "manual", label: "Manual", type: "file", required: false }],
};
const pdf = Buffer.from("%PDF-1.7\nexample");

describe("ressources de fiches", () => {
  it("sépare les espaces de clés et refuse les autres tenants, formats et types de champs", () => {
    expect(ficheResourceForField(key, org, "file")?.mime).toBe("application/pdf");
    expect(ficheResourceForField(key, org, "image")).toBeNull();
    expect(ficheResourceForField(key, id, "file")).toBeNull();
    expect(ficheResourceForField(key, org, "url")).toBeNull();
    expect(ficheResourceForField(`orgs/${org}/${id}.pdf`, org, "file")).toBeNull();
    expect(ficheResourceForField(key.replace(".pdf", ".html"), org, "file")).toBeNull();
    expect(
      ficheResourceForField(`/api/fiches/resource?key=${encodeURIComponent(key)}`, org, "file")
        ?.key,
    ).toBe(key);
    expect(
      ficheResourceForField(`orgs/${org}/fiche-resources/../${id}.pdf`, org, "file"),
    ).toBeNull();
  });
  it("vérifie la signature de format et n'accepte pas le HTML annoncé comme PDF", () => {
    expect(hasFicheResourceSignature(pdf, "application/pdf")).toBe(true);
    expect(hasFicheResourceSignature(Buffer.from("<html>"), "application/pdf")).toBe(false);
    expect(hasFicheResourceSignature(Buffer.from("<svg>"), "image/svg+xml")).toBe(false);
    expect(hasFicheResourceSignature(Buffer.from("ID3abc"), "audio/mpeg")).toBe(true);
    expect(hasFicheResourceSignature(Buffer.from("0000ftypmp42"), "video/mp4")).toBe(true);
  });
  it("résout la ligne originale et refuse les chemins qui ne respectent pas le schéma", () => {
    const data = { rows: [{ manual: "first" }, { manual: key }] };
    expect(resourcePolicyPath("rows[1].manual")).toBe("rows.manual");
    expect(resolveResourceLocation(root, data, [root, child], "rows[1].manual")?.raw).toBe(key);
    expect(resolveResourceLocation(root, data, [root, child], "rows[0].manual")?.raw).toBe("first");
    for (const invalid of [
      "rows.manual",
      "rows[20].manual",
      "rows[01].manual",
      "rows[1].manual[0]",
      "rows[1].secret",
    ])
      expect(resolveResourceLocation(root, data, [root, child], invalid)).toBeNull();
    expect(resolveResourceLocation(root, data, [root], "rows[1].manual")).toBeNull();
  });
  it("lie le jeton v2 à la position et ne permet pas un downgrade en v1", () => {
    const access = {
      organizationId: org,
      linkId: id,
      sourceId: id,
      modelKey: "products",
      fieldKey: "rows.manual",
      digest: "a".repeat(64),
      locator: "rows[1].manual",
    };
    const token =
      new URL(signedSourceResourceUrl(access), "https://test.invalid").searchParams.get("t") ?? "";
    expect(verifySourceResourceAccess(access, token)).toBe(true);
    expect(verifySourceResourceAccess({ ...access, locator: "rows[0].manual" }, token)).toBe(false);
    const { locator: _locator, ...v1 } = access;
    expect(verifySourceResourceAccess(v1, token)).toBe(false);
  });
  it("télécharge les PDF, gère les plages simples et refuse les plages invalides", async () => {
    const file = { data: pdf, contentType: "application/pdf" };
    const full = ficheResourceResponse(file, null);
    expect(full.status).toBe(200);
    expect(full.headers.get("content-disposition")).toContain("attachment");
    expect(full.headers.get("cache-control")).toBe("private, no-store");
    const partial = ficheResourceResponse(file, "bytes=0-3");
    expect(partial.status).toBe(206);
    expect(partial.headers.get("content-range")).toBe(`bytes 0-3/${pdf.length}`);
    expect(await partial.text()).toBe("%PDF");
    expect(ficheResourceResponse(file, "bytes=-0").status).toBe(416);
    expect(ficheResourceResponse(file, "bytes=1-2,4-5").status).toBe(416);
    expect(ficheResourceResponse(file, "bytes=999-").status).toBe(416);
  });
  it("stocke réellement un PDF sur disque sans le rendre accessible au port legacy", async () => {
    const directory = await mkdtemp(join(tmpdir(), "fiche-resource-"));
    try {
      const storage = diskMediaStorage(directory);
      const saved = await storage.save({
        data: pdf,
        contentType: "application/pdf",
        organizationId: org,
        namespace: "fiche-resource",
      });
      expect(saved).toContain(`/fiche-resources/`);
      expect(await storage.read(saved)).toBeNull();
      expect(await storage.read(saved, "fiche-resource")).toEqual({
        data: pdf,
        contentType: "application/pdf",
      });
      const registry = { find: async () => ({ mime: "application/pdf", sizeBytes: pdf.length }) };
      expect(await readFicheResource({ storage, registry }, org, saved)).toEqual({
        data: pdf,
        contentType: "application/pdf",
      });
      expect(await readFicheResource({ storage, registry }, id, saved)).toBeNull();
      expect(
        await readFicheResource({ storage, registry: { find: async () => null } }, org, saved),
      ).toBeNull();
      expect(
        await readFicheResource(
          { storage, registry: { find: async () => ({ mime: "application/pdf", sizeBytes: 1 }) } },
          org,
          saved,
        ),
      ).toBeNull();
      await storage.remove(saved);
      expect(await storage.read(saved, "fiche-resource")).not.toBeNull();
      await storage.remove(saved, "fiche-resource");
      expect(await storage.read(saved, "fiche-resource")).toBeNull();
      expect(
        ficheImageSource([{ name: "manual", label: "Manual", type: "file", required: false }], {
          manual: saved,
        }),
      ).toBeNull();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
