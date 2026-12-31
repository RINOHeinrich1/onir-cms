import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  VisualTemplate,
  VisualTemplateAsset,
  VisualTemplateVersion,
} from "@/application/ports/visual-template-repository";
import { mimeByExtension } from "@/domain/entities/visual-template";
import { projectPackageEvidenceReader } from "@/infrastructure/project-bundle/package-evidence";
import { diskMediaStorage } from "@/infrastructure/storage/disk-media-storage";
import { packageFixture, sha } from "./helpers/project-operational-resolution";

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});
async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), "onir-b3-package-"));
  dirs.push(dir);
  const p = packageFixture("catalog-test");
  const row = p.row;
  const version: VisualTemplateVersion = {
    id: row.versionId,
    templateId: row.templateId,
    version: row.version,
    hostProtocol: row.hostProtocol,
    mode: "web-component",
    trustLevel: "official",
    manifest: p.row.manifest as VisualTemplateVersion["manifest"],
    entry: row.entry,
    integrity: row.integrity,
    healthStatus: "ok",
    lastCheckedAt: null,
    lastErrorCode: null,
    lastErrorMessage: null,
    lastErrorDetail: null,
    disabledAt: null,
    disabledBy: null,
    disabledReason: null,
    createdAt: "",
  };
  const template: VisualTemplate = {
    id: row.templateId,
    key: row.key,
    name: row.name,
    description: row.description,
    author: "fixture",
    ownerOrganizationId: null,
    uploadedBy: null,
    disabledAt: null,
    disabledBy: null,
    disabledReason: null,
    createdBy: null,
    createdAt: "",
    updatedAt: "",
  };
  const assets: VisualTemplateAsset[] = [];
  let entry = "";
  for (const [path, bytes] of p.files) {
    const storageKey = `${randomUUID()}.${path.endsWith(".json") ? "json" : "js"}`;
    const located = join(dir, storageKey);
    await writeFile(located, bytes);
    if (path === "index.js") entry = located;
    assets.push({
      id: randomUUID(),
      versionId: version.id,
      path,
      storageKey,
      sha256: sha(bytes),
      size: bytes.length,
      mime: mimeByExtension(path),
    });
  }
  const repo = {
    findAssignedById: vi.fn(async () => template),
    findByIdForOrganization: vi.fn(async () => template),
    findVersionForOrganization: vi.fn(async () => version),
    listAssets: vi.fn(async () => assets),
  };
  const storage = diskMediaStorage(dir);
  const spy = vi.spyOn(storage, "read");
  return {
    p,
    row,
    repo,
    spy,
    version,
    assets,
    entry,
    read: projectPackageEvidenceReader(repo, storage),
  };
}
describe("B3 native physical package verifier", () => {
  it("uses actual native disk bytes; corruption and missing objects are not metadata success", async () => {
    const f = await fixture();
    expect(await f.read("org-a", f.row)).toEqual(f.p.evidence);
    expect(f.spy).toHaveBeenCalledTimes(2);
    await writeFile(f.entry, Buffer.from("incorrect"));
    expect(await f.read("org-a", f.row)).toBeNull();
    await rm(f.entry);
    expect(await f.read("org-a", f.row)).toBeNull();
  });
  it("checks actual disk bytes for an untested version and rejects corruption", async () => {
    const f = await fixture();
    f.version.healthStatus = "unknown";
    const row = { ...f.row, healthStatus: "unknown" };
    expect(await f.read("org-a", row)).toEqual(f.p.evidence);
    await writeFile(f.entry, Buffer.from("incorrect"));
    expect(await f.read("org-a", row)).toBeNull();
  });
  it("only exact version metadata and tenant-scoped package: no other org read", async () => {
    const f = await fixture();
    expect(await f.read("org-b", { ...f.row, ownerOrganizationId: "org-a" })).toBeNull();
    expect(f.spy).not.toHaveBeenCalled();
    expect(await f.read("org-a", { ...f.row, versionId: "another" })).toBeNull();
    expect(f.spy).not.toHaveBeenCalled();
    f.version.healthStatus = "error";
    expect(await f.read("org-a", f.row)).toBeNull();
    expect(f.spy).not.toHaveBeenCalled();
  });
  it("authorized available version uses catalogue access, not assignment or storage key from client", async () => {
    const f = await fixture();
    expect(await f.read("org-a", { ...f.row, assigned: false })).toEqual(f.p.evidence);
    expect(f.repo.findAssignedById).not.toHaveBeenCalled();
    expect(f.repo.findByIdForOrganization).toHaveBeenCalledWith("org-a", f.row.templateId);
    const first = f.assets[0];
    if (!first) throw Error("missing asset");
    f.assets[0] = { ...first, storageKey: "orgs/PRIVATE/unsafe.js" };
    f.spy.mockClear();
    expect(await f.read("org-a", f.row)).toBeNull();
    expect(f.spy.mock.calls.some(([k]) => k.includes("PRIVATE"))).toBe(false);
  });
});
