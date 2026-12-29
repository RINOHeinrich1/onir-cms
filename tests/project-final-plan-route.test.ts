import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/project-bundles/plan/final/route";
import type { Actor } from "@/application/actor";
import { AppError, UnauthorizedError } from "@/application/errors";
import type { ProjectPlanReceipt } from "@/domain/project-bundle/final-plan";

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(),
  resolve: vi.fn(),
  held: vi.fn(),
  secret: vi.fn(),
}));
vi.mock("@/app/api/_lib/require-user", () => ({ requireUser: mocks.authorize }));
vi.mock("@/infrastructure/db/pool", () => ({ getPool: () => ({}) }));
vi.mock("@/infrastructure/chatbot-bundle/export-permit", () => ({
  withBundleExportPermit: async (
    _pool: unknown,
    _org: string,
    run: (held: () => void) => Promise<unknown>,
  ) => run(mocks.held),
}));
vi.mock("@/infrastructure/project-bundle/preview-dependencies", () => ({
  projectPreviewDependencies: () => ({}),
}));
vi.mock("@/application/use-cases/project-bundle/resolve-final-plan", () => ({
  resolveProjectFinalPlan: mocks.resolve,
}));
vi.mock("@/infrastructure/config/app-secrets", () => ({ sessionSecret: mocks.secret }));

const actor: Actor = { id: "actor", organizationId: "tenant", role: "admin", isSuperAdmin: false };
const initial = { actor, session: { id: "session" } };
const hash = `sha256:${"a".repeat(64)}`;
function request(site?: string) {
  return new Request("https://example.test/api/project-bundles/plan/final", {
    method: "POST",
    headers: { "content-type": "application/json", ...(site ? { "sec-fetch-site": site } : {}) },
    body: JSON.stringify({ bundle: {}, choices: [], basisHash: hash, confirmPlanHash: hash }),
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.authorize.mockResolvedValue(initial);
  mocks.secret.mockReturnValue("only-test-signing-key");
  // Orchestration test: the real completeness gate and proof verification
  // are separately exercised by project-final-plan.test.ts.
  mocks.resolve.mockImplementation(
    async (
      _deps,
      _actor,
      _sid,
      _text,
      _bytes,
      issue: (hash: string) => Promise<ProjectPlanReceipt>,
    ) => ({
      ok: true,
      plan: { status: "ready", confirmation: await issue(hash) },
    }),
  );
});

describe("C3-C HTTP route authority boundary", () => {
  it("uses the authenticated session and reauthorizes before issuing and before returning", async () => {
    const r = await POST(request());
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toContain("no-store");
    expect(mocks.resolve.mock.calls[0]?.[2]).toBe("session");
    expect(mocks.authorize).toHaveBeenCalledTimes(5);
    expect(mocks.secret).toHaveBeenCalledTimes(1);
    expect(mocks.held).toHaveBeenCalledTimes(4);
    expect((await r.json()).plan.confirmation.proof).toMatch(/^[a-f0-9]{64}$/);
  });
  it.each(["same-site", "cross-site"])("denies %s before the resolver", async (site) => {
    expect((await POST(request(site))).status).toBe(403);
    expect(mocks.resolve).not.toHaveBeenCalled();
    expect(mocks.secret).not.toHaveBeenCalled();
  });
  it("refuses a session changed between inspection and signature", async () => {
    for (let i = 0; i < 3; i++) mocks.authorize.mockResolvedValueOnce(initial);
    mocks.authorize.mockResolvedValue({ actor, session: { id: "other" } });
    const r = await POST(request());
    expect(r.status).toBe(403);
    expect(mocks.secret).not.toHaveBeenCalled();
    expect(await r.text()).not.toContain("proof");
  });
  it("does not deliver an already computed proof when the final authorization fails", async () => {
    for (let i = 0; i < 4; i++) mocks.authorize.mockResolvedValueOnce(initial);
    mocks.authorize.mockRejectedValue(new UnauthorizedError());
    const r = await POST(request());
    expect(r.status).toBe(401);
    expect(mocks.secret).toHaveBeenCalledTimes(1);
    expect(await r.text()).not.toContain("proof");
  });
  it("does not sign if the permit is lost or the secret is unavailable", async () => {
    mocks.held
      .mockImplementationOnce(() => {})
      .mockImplementationOnce(() => {})
      .mockImplementationOnce(() => {
        throw new AppError("private permit detail", 503);
      });
    const lost = await POST(request());
    expect(lost.status).toBe(503);
    expect(mocks.secret).not.toHaveBeenCalled();
    expect(await lost.text()).not.toContain("private permit detail");
    mocks.held.mockImplementation(() => {});
    mocks.secret.mockImplementation(() => {
      throw new Error("private secret detail");
    });
    const failed = await POST(request());
    expect(failed.status).toBe(500);
    expect(await failed.text()).not.toMatch(/private secret detail|proof/);
  });
});
