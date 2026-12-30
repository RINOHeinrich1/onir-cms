import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/application/actor";

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(),
  read: vi.fn(),
}));
vi.mock("@/app/api/_lib/require-user", () => ({ requireUser: mocks.authorize }));
vi.mock("@/infrastructure/db/pool", () => ({ getPool: () => ({}) }));
vi.mock("@/infrastructure/project-bundle/export-project-bundle", () => ({
  readProjectBundleExport: mocks.read,
}));

import { POST } from "@/app/api/links/[id]/export/project/route";

const actor: Actor = {
  id: "actor",
  organizationId: "11111111-1111-1111-1111-111111111111",
  role: "admin",
  isSuperAdmin: false,
};
const linkId = "22222222-2222-2222-2222-222222222222";
const base = {
  format: "onir.project-bundle" as const,
  formatVersion: 1 as const,
  diagnostics: [],
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.authorize.mockResolvedValue({ actor, session: { id: "session-1" } });
});

function request(body: unknown) {
  return new Request(`https://example.test/api/links/${linkId}/export/project`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("R4 — route export projet", () => {
  it("retourne le JSON projet avec options par défaut sans données privées", async () => {
    mocks.read.mockResolvedValue({ ...base, text: '{"format":"onir.project-bundle"}' });
    const response = await POST(request({ acknowledgeSensitiveContent: true }), {
      params: Promise.resolve({ id: linkId }),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("cache-control")).toContain("no-store");
    const call = mocks.read.mock.calls[0] as [unknown, Actor, string, Record<string, unknown>];
    expect(call[1]).toEqual(actor);
    expect(call[2]).toBe(linkId);
    expect(call[3]).toMatchObject({
      includeRecords: false,
      includeAssets: false,
      includeTemplatePackages: false,
      transport: "json",
    });
  });

  it("retourne l’archive ZIP projet quand demandée", async () => {
    mocks.read.mockResolvedValue({
      ...base,
      text: "{}",
      archive: new Uint8Array([80, 75, 3, 4]),
      archiveDigest: "a".repeat(64),
    });
    const response = await POST(
      request({
        acknowledgeSensitiveContent: true,
        includeRecords: true,
        includeRecordAssets: true,
        transport: "archive",
      }),
      { params: Promise.resolve({ id: linkId }) },
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/zip");
    expect(response.headers.get("content-disposition")).toContain("project.onir-project");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([80, 75, 3, 4]));
  });
});
