import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/links/import/preview/route";
import type { Actor } from "@/application/actor";
import { UnauthorizedError } from "@/application/errors";

const mocks = vi.hoisted(() => ({ requireUser: vi.fn(), snapshot: vi.fn(), audit: vi.fn() }));
vi.mock("@/app/api/_lib/require-user", () => ({ requireUser: mocks.requireUser }));
vi.mock("@/infrastructure/chatbot-bundle/preview-snapshot", () => ({
  previewChatbotSnapshot: mocks.snapshot,
}));
vi.mock("@/infrastructure/db/chatbot-bundle-audit-repository", () => ({
  recordBundlePreviewAudit: mocks.audit,
}));
vi.mock("@/infrastructure/db/pool", () => ({ getPool: () => ({}) }));
vi.mock("@/infrastructure/chatbot-bundle/export-permit", () => ({
  withBundleExportPermit: async (
    _pool: unknown,
    _org: string,
    run: (held: () => void) => Promise<unknown>,
  ) => run(() => undefined),
}));
const actor: Actor = { id: "actor", organizationId: "tenant", role: "admin", isSuperAdmin: false };
const report = {
  ok: true,
  status: "ready",
  readyToImport: true,
  planHash: "a".repeat(64),
  decisions: [],
  secretSlots: [],
  aiCandidates: [],
  selections: [],
  counts: { recordsToCreate: 0, recordsToReuse: 0, plannedAssetBytes: 0 },
};
function request(body = JSON.stringify({ bundle: "{}" }), extra: Record<string, string> = {}) {
  return new Request("https://example.test/api/links/import/preview", {
    method: "POST",
    headers: { "content-type": "application/json", ...extra },
    body,
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireUser.mockResolvedValue({ actor, session: { id: "session" } });
  mocks.snapshot.mockResolvedValue(report);
  mocks.audit.mockResolvedValue(undefined);
});
describe("B03.D protected preview route", () => {
  it("returns a private diagnostic report only after fresh snapshots and audit", async () => {
    const res = await POST(request());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(report);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(mocks.snapshot).toHaveBeenCalledTimes(2);
    expect(mocks.audit).toHaveBeenCalledTimes(1);
  });
  it("requires a session and rejects cross-site requests before dependency reads", async () => {
    mocks.requireUser.mockRejectedValueOnce(new UnauthorizedError());
    expect((await POST(request())).status).toBe(401);
    expect((await POST(request(undefined, { "sec-fetch-site": "cross-site" }))).status).toBe(403);
    expect(mocks.snapshot).not.toHaveBeenCalled();
  });
  it("rejects a revoked actor or changed tenant before returning a report", async () => {
    mocks.requireUser.mockResolvedValueOnce({ actor, session: { id: "session" } });
    mocks.requireUser.mockResolvedValue({
      actor: { ...actor, organizationId: "other" },
      session: { id: "session" },
    });
    expect((await POST(request())).status).toBe(403);
    expect(mocks.snapshot).not.toHaveBeenCalled();
  });
  it("rejects changed plans and audit failures without disclosing internal errors", async () => {
    mocks.snapshot
      .mockResolvedValueOnce(report)
      .mockResolvedValueOnce({ ...report, planHash: "b".repeat(64) });
    expect((await POST(request())).status).toBe(409);
    mocks.audit.mockRejectedValue(new Error("secret database error"));
    const res = await POST(request());
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("secret database error");
  });
  it("rejects tenant override and oversized envelopes", async () => {
    expect(
      (await POST(request(JSON.stringify({ bundle: "{}", organizationId: "other" })))).status,
    ).toBe(400);
    expect(
      (await POST(request(JSON.stringify({ bundle: "x".repeat(9 * 1024 * 1024) })))).status,
    ).toBe(413);
    expect(mocks.snapshot).not.toHaveBeenCalled();
  });
});
