import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/application/actor";
import { writeProjectZip } from "@/infrastructure/archive/chatbot-bundle-zip";

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(),
  commit: vi.fn(),
}));
vi.mock("@/app/api/_lib/require-user", () => ({ requireUser: mocks.authorize }));
vi.mock("@/infrastructure/db/pool", () => ({ getPool: () => ({}) }));
vi.mock("@/infrastructure/chatbot-bundle/export-permit", () => ({
  withBundleExportPermit: async (
    _pool: unknown,
    _org: string,
    run: (held: () => void) => Promise<unknown>,
  ) => run(() => undefined),
}));
vi.mock("@/infrastructure/project-bundle/commit-final-plan", () => ({
  commitFinalProjectPlan: mocks.commit,
}));

import { POST } from "@/app/api/project-bundles/commit/route";

const actor: Actor = {
  id: "actor",
  organizationId: "11111111-1111-1111-1111-111111111111",
  role: "admin",
  isSuperAdmin: false,
};
const example = JSON.parse(
  readFileSync("docs/examples/project-bundle-assistant-v1.json", "utf8"),
) as unknown;
function binaryBody(metadata: Record<string, unknown>, zip: Buffer): Uint8Array {
  const meta = new TextEncoder().encode(JSON.stringify(metadata));
  const header = new Uint8Array(4);
  new DataView(header.buffer).setUint32(0, meta.length, false);
  const body = new Uint8Array(4 + meta.length + zip.length);
  body.set(header, 0);
  body.set(meta, 4);
  body.set(zip, 4 + meta.length);
  return body;
}
const metadata = {
  choices: [],
  basisHash: `sha256:${"a".repeat(64)}`,
  planHash: `sha256:${"b".repeat(64)}`,
  confirmation: { expiresAt: "2099-01-01T00:00:00.000Z", proof: "c".repeat(64) },
  idempotencyKey: randomUUID(),
  secretValues: [],
};

beforeEach(() => {
  vi.resetAllMocks();
  process.env.BUNDLE_ARCHIVE_IMPORT_ENABLED = "1";
  mocks.authorize.mockResolvedValue({ actor, session: { id: "session-1" } });
  mocks.commit.mockResolvedValue({
    resultVersion: 1,
    projectVersion: 1,
    projectId: randomUUID(),
    planHash: metadata.planHash,
    operationCount: 1,
    warnings: [],
    replayed: false,
  });
});

describe("R4 — route commit projet transport ZIP", () => {
  it("transmet le bundle lu depuis project.json et les octets fournis au commit natif", async () => {
    const zip = writeProjectZip(
      new Map([["project.json", Buffer.from(JSON.stringify(example), "utf8")]]),
    );
    const response = await POST(
      new Request("https://example.test/api/project-bundles/commit", {
        method: "POST",
        headers: {
          "content-type": "application/octet-stream",
          "x-onir-bundle-archive": "1",
        },
        body: Buffer.from(binaryBody(metadata, zip)),
      }),
    );
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ replayed: false });
    const [ic, actorArg, sessionArg, body, options] = mocks.commit.mock.calls[0] as unknown[];
    expect(ic).toEqual({});
    expect(actorArg).toEqual(actor);
    expect(sessionArg).toEqual({ id: "session-1" });
    expect(body).toMatchObject({
      bundle: example,
      choices: [],
      basisHash: metadata.basisHash,
      planHash: metadata.planHash,
      idempotencyKey: metadata.idempotencyKey,
    });
    expect(options).toMatchObject({ route: "bundle_import" });
    const opts = options as { supplied: Map<string, Buffer> };
    expect(opts.supplied.size).toBe(0);
  });

  it("refuse une archive désactivée ou des métadonnées hors contrat", async () => {
    process.env.BUNDLE_ARCHIVE_IMPORT_ENABLED = "0";
    const zip = writeProjectZip(
      new Map([["project.json", Buffer.from(JSON.stringify(example), "utf8")]]),
    );
    const disabled = await POST(
      new Request("https://example.test/api/project-bundles/commit", {
        method: "POST",
        headers: {
          "content-type": "application/octet-stream",
          "x-onir-bundle-archive": "1",
        },
        body: Buffer.from(binaryBody(metadata, zip)),
      }),
    );
    expect(disabled.status).toBe(404);
    expect(mocks.commit).not.toHaveBeenCalled();
    process.env.BUNDLE_ARCHIVE_IMPORT_ENABLED = "1";
    const invalid = await POST(
      new Request("https://example.test/api/project-bundles/commit", {
        method: "POST",
        headers: {
          "content-type": "application/octet-stream",
          "x-onir-bundle-archive": "1",
        },
        body: Buffer.from(binaryBody({ ...metadata, bundle: example }, zip)),
      }),
    );
    expect(invalid.status).toBe(400);
    expect(await invalid.text()).not.toContain("bundle");
    expect(mocks.commit).not.toHaveBeenCalled();
  });
});
