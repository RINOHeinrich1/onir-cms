import { describe, expect, it } from "vitest";
import type { Actor } from "@/application/actor";
import { AppError } from "@/application/errors";
import {
  deliverChatbotExport,
  type ExportAudit,
} from "@/application/use-cases/chatbot-bundle/deliver-export";

const actor: Actor = {
  id: "00000000-0000-4000-8000-000000000001",
  organizationId: "00000000-0000-4000-8000-000000000002",
  role: "admin",
  isSuperAdmin: false,
};
const link = "00000000-0000-4000-8000-000000000003";
const correlation = "00000000-0000-4000-8000-000000000004";
const options = { acknowledgeSensitiveContent: true, includeWebhooks: false };
const result = { text: '{"demo":"private content"}', recordCount: 0, assetCount: 0 };
function setup() {
  const events: ExportAudit[] = [];
  let reads = 0;
  let refreshes = 0;
  let permits = 0;
  const deps = {
    async refreshActor() {
      refreshes++;
      return actor;
    },
    async snapshot() {
      reads++;
      return result;
    },
    async withPermit<T>(_org: string, run: (assertHeld: () => void) => Promise<T>) {
      permits++;
      return run(() => undefined);
    },
    async audit(event: ExportAudit) {
      events.push(event);
    },
    now: () => 0,
  };
  return { deps, events, reads: () => reads, refreshes: () => refreshes, permits: () => permits };
}

describe("Bundle delivery boundary", () => {
  it("delivers exact bytes only after two reads, four fresh checks and audit", async () => {
    const s = setup();
    expect(await deliverChatbotExport(s.deps, actor, link, options, correlation)).toEqual(result);
    expect(s.reads()).toBe(2);
    expect(s.refreshes()).toBe(4);
    expect(s.events.map((e) => e.outcome)).toEqual(["prepared"]);
    expect(s.events[0]?.linkId).toBe(link);
    expect(JSON.stringify(s.events).includes("private content")).toBe(false);
  });
  it("denies unauthorized options before acquiring a permit or reading", async () => {
    const s = setup();
    await expect(
      deliverChatbotExport(
        s.deps,
        { ...actor, role: "marketeur" },
        link,
        { ...options, includeRecords: true },
        correlation,
      ),
    ).rejects.toMatchObject({ status: 403 });
    expect(s.reads()).toBe(0);
    expect(s.permits()).toBe(0);
    expect(s.events[0]?.outcome).toBe("denied");
    expect(s.events[0]?.linkId).toBe(null);
  });
  it("refuses changed dependencies rather than returning the old snapshot", async () => {
    const s = setup();
    let count = 0;
    s.deps.snapshot = async () => ({ ...result, text: String(++count) });
    await expect(
      deliverChatbotExport(s.deps, actor, link, options, correlation),
    ).rejects.toMatchObject({ status: 409 });
    expect(s.events[0]?.outcome).toBe("denied");
  });
  it("refuses changed physical archive content across snapshots", async () => {
    const s = setup();
    let reads = 0;
    s.deps.snapshot = async () => ({
      ...result,
      archive: new Uint8Array([++reads]),
      archiveDigest: String(reads),
    });
    await expect(
      deliverChatbotExport(s.deps, actor, link, options, correlation),
    ).rejects.toMatchObject({ status: 409 });
  });
  it("refuses changed role even if some base permissions remain", async () => {
    const s = setup();
    let count = 0;
    s.deps.refreshActor = async () => (++count === 1 ? actor : { ...actor, role: "marketeur" });
    await expect(
      deliverChatbotExport(s.deps, actor, link, options, correlation),
    ).rejects.toMatchObject({ status: 403 });
    expect(s.reads()).toBe(1);
  });
  it("refuses changed tenant", async () => {
    const s = setup();
    s.deps.refreshActor = async () => ({ ...actor, organizationId: link });
    await expect(
      deliverChatbotExport(s.deps, actor, link, options, correlation),
    ).rejects.toMatchObject({ status: 403 });
    expect(s.reads()).toBe(0);
  });
  it("does not deliver after session revoke during audit", async () => {
    const s = setup();
    s.deps.refreshActor = async () => {
      if (s.events.length > 0) throw new AppError("revoked", 401);
      return actor;
    };
    await expect(
      deliverChatbotExport(s.deps, actor, link, options, correlation),
    ).rejects.toMatchObject({ status: 401 });
    expect(s.events.map((e) => e.outcome)).toEqual(["prepared", "denied"]);
  });
  it("fails closed if audit cannot be persisted", async () => {
    const s = setup();
    s.deps.audit = async () => {
      throw new Error("audit unavailable");
    };
    await expect(deliverChatbotExport(s.deps, actor, link, options, correlation)).rejects.toThrow(
      "audit unavailable",
    );
  });
  it("does not read when concurrency is saturated", async () => {
    const s = setup();
    s.deps.withPermit = async () => {
      throw new AppError("busy", 503);
    };
    await expect(
      deliverChatbotExport(s.deps, actor, link, options, correlation),
    ).rejects.toMatchObject({ status: 503 });
    expect(s.reads()).toBe(0);
  });
  it("checks the cooperative deadline before a subsequent read", async () => {
    const s = setup();
    s.deps.now = () => (s.reads() > 0 ? 60_001 : 0);
    await expect(
      deliverChatbotExport(s.deps, actor, link, options, correlation),
    ).rejects.toMatchObject({ status: 503 });
    expect(s.reads()).toBe(1);
  });
  it("rejects a failed second dependency read", async () => {
    const s = setup();
    let count = 0;
    s.deps.snapshot = async () => {
      if (++count === 2) throw new AppError("revoked dependency", 404);
      return result;
    };
    await expect(
      deliverChatbotExport(s.deps, actor, link, options, correlation),
    ).rejects.toMatchObject({ status: 404 });
    expect(s.events[0]?.recordCount).toBe(0);
  });
});
