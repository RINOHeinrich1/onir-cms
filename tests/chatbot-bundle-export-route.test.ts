import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/links/[id]/export/route";
import type { Actor } from "@/application/actor";
import { UnauthorizedError } from "@/application/errors";
import { RegisteredBundleV1Error } from "@/application/use-cases/chatbot-bundle/registered-v1-error";

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  snapshot: vi.fn(),
  audit: vi.fn(),
}));
vi.mock("@/app/api/_lib/require-user", () => ({ requireUser: mocks.requireUser }));
vi.mock("@/infrastructure/chatbot-bundle/export-snapshot", () => ({
  exportChatbotSnapshot: mocks.snapshot,
}));
vi.mock("@/infrastructure/db/chatbot-bundle-audit-repository", () => ({
  recordBundleExportAudit: mocks.audit,
}));
vi.mock("@/infrastructure/db/pool", () => ({ getPool: () => ({}) }));
vi.mock("@/infrastructure/storage", () => ({
  mediaStorage: () => {
    throw new Error("unexpected storage");
  },
}));
vi.mock("@/infrastructure/chatbot-bundle/export-permit", () => ({
  withBundleExportPermit: async (
    _pool: unknown,
    _org: string,
    run: (held: () => void) => Promise<unknown>,
  ) => run(() => undefined),
}));

const actor: Actor = {
  id: "00000000-0000-4000-8000-000000000001",
  organizationId: "00000000-0000-4000-8000-000000000002",
  role: "admin",
  isSuperAdmin: false,
};
const id = "00000000-0000-4000-8000-000000000003";
const ctx = { params: Promise.resolve({ id }) };
const body = JSON.stringify({ acknowledgeSensitiveContent: true, includeWebhooks: false });
function request(
  text: string,
  type = "application/json",
  extra: Record<string, string> = {},
): Request {
  return new Request(`https://example.test/api/links/${id}/export`, {
    method: "POST",
    headers: { "content-type": type, ...extra },
    body: text,
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireUser.mockResolvedValue({ actor, session: { id: "session" } });
  mocks.snapshot.mockResolvedValue({ text: '{"format":"demo"}', recordCount: 0, assetCount: 0 });
  mocks.audit.mockResolvedValue(undefined);
});

describe("Protected bundle download route", () => {
  it("serves exact bytes as a private attachment", async () => {
    const res = await POST(request(body), ctx);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('{"format":"demo"}');
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(res.headers.get("content-disposition")).toBe(
      'attachment; filename="chatbot.chatbot.json"',
    );
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(mocks.snapshot).toHaveBeenCalledTimes(2);
    expect(mocks.requireUser).toHaveBeenCalledTimes(5);
    expect(mocks.audit).toHaveBeenCalledTimes(1);
  });
  it("serves an authorized archive as a private .onir-chatbot attachment", async () => {
    mocks.snapshot.mockResolvedValue({
      text: '{"format":"demo"}',
      recordCount: 0,
      assetCount: 0,
      archive: new Uint8Array([0x50, 0x4b, 0x03, 0x04]),
      archiveDigest: "a".repeat(64),
    });
    const archiveBody = JSON.stringify({
      acknowledgeSensitiveContent: true,
      includeWebhooks: false,
      transport: "archive",
    });
    const res = await POST(request(archiveBody), ctx);
    expect(res.status).toBe(200);
    expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([0x50, 0x4b, 0x03, 0x04]);
    expect(res.headers.get("content-type")).toBe("application/zip");
    expect(res.headers.get("content-disposition")).toBe(
      'attachment; filename="chatbot.onir-chatbot"',
    );
    expect(res.headers.get("cache-control")).toContain("no-store");
  });

  it.each(["json", "archive"] as const)(
    "UI05-A1 returns a safe explicit %s refusal",
    async (transport) => {
      mocks.snapshot.mockRejectedValue(new RegisteredBundleV1Error());
      const res = await POST(
        request(
          JSON.stringify({
            acknowledgeSensitiveContent: true,
            includeWebhooks: false,
            transport,
          }),
        ),
        ctx,
      );
      expect(res.status).toBe(400);
      expect(res.headers.get("content-disposition")).toBeNull();
      expect(res.headers.get("cache-control")).toContain("no-store");
      expect(await res.json()).toMatchObject({ code: "registered_bundle_v1_unsupported" });
      expect(mocks.audit).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ outcome: "denied", status: 400 }),
      );
    },
  );
  it("requires a session", async () => {
    mocks.requireUser.mockRejectedValue(new UnauthorizedError());
    const res = await POST(request(body), ctx);
    expect(res.status).toBe(401);
    expect(mocks.snapshot).not.toHaveBeenCalled();
    expect(res.headers.get("content-disposition")).toBeNull();
  });
  it("rejects non-JSON, malformed and oversized bodies without exporting", async () => {
    expect((await POST(request(body, "text/plain"), ctx)).status).toBe(400);
    expect((await POST(request("{"), ctx)).status).toBe(400);
    expect(
      (await POST(request(JSON.stringify({ data: "x".repeat(129 * 1024) })), ctx)).status,
    ).toBe(413);
    expect(mocks.snapshot).not.toHaveBeenCalled();
  });
  it("rejects cross-site browser requests", async () => {
    expect(
      (await POST(request(body, "application/json", { "sec-fetch-site": "cross-site" }), ctx))
        .status,
    ).toBe(403);
    expect(mocks.snapshot).not.toHaveBeenCalled();
  });
  it("never returns the bundle when audit fails", async () => {
    mocks.audit.mockRejectedValue(new Error("secret database details"));
    const res = await POST(request(body), ctx);
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("secret database details");
    expect(res.headers.get("content-disposition")).toBeNull();
  });
  it("rejects session replacement during export", async () => {
    mocks.requireUser.mockResolvedValueOnce({ actor, session: { id: "session" } });
    mocks.requireUser.mockResolvedValue({ actor, session: { id: "changed" } });
    const res = await POST(request(body), ctx);
    expect(res.status).toBe(403);
    expect(mocks.snapshot).not.toHaveBeenCalled();
  });
});
