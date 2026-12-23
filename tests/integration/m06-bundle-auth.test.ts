import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/application/actor";
import type { Session } from "@/application/ports/session-repository";
import { parseCommitImportInput } from "@/application/use-cases/chatbot-bundle/parse-import-input";
import {
  type ArchiveInspectionContext,
  parsePreviewInput,
} from "@/application/use-cases/chatbot-bundle/preview-import";
import {
  createArchiveCapture,
  readBundleArchive,
} from "@/infrastructure/chatbot-bundle/archive-transport";
import { commitBundleImport } from "@/infrastructure/chatbot-bundle/import-commit-transaction";
import { issuePreviewReceipt } from "@/infrastructure/chatbot-bundle/preview-receipt";
import { previewChatbotSnapshot } from "@/infrastructure/chatbot-bundle/preview-snapshot";
import { sessionSecret } from "@/infrastructure/config/app-secrets";
import { diskMediaStorage } from "@/infrastructure/storage/disk-media-storage";
import { addMembership, makeOrganization, makeUser, setupDb, testDatabaseUrl } from "./helpers/db";

let owner: Pool;
let runtime: Pool;
let mediaDir: string;
const envKeys = [
  "SESSION_SECRET",
  "LINK_TOKEN_KEY",
  "WEBHOOK_SECRET_KEY",
  "STORAGE_DRIVER",
  "MEDIA_DIR",
  "RUNTIME_CACHE_ENABLED",
] as const;
const previous = new Map(envKeys.map((key) => [key, process.env[key]]));

beforeAll(async () => {
  const url = new URL(testDatabaseUrl());
  if (
    process.env.M05_ALLOW_RESET !== "yes" ||
    url.pathname !== "/onir_m05_suite_test" ||
    !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
  )
    throw new Error("Use only disposable local onir_m05_suite_test with M05_ALLOW_RESET=yes");
  process.env.SESSION_SECRET = "c".repeat(64);
  process.env.LINK_TOKEN_KEY = "d".repeat(64);
  process.env.WEBHOOK_SECRET_KEY = "e".repeat(64);
  process.env.RUNTIME_CACHE_ENABLED = "false";
  process.env.STORAGE_DRIVER = "disk";
  mediaDir = await mkdtemp(join(tmpdir(), "onir-m06-media-"));
  process.env.MEDIA_DIR = mediaDir;
  owner = await setupDb();
  runtime = new Pool({ connectionString: url.toString(), options: "-c role=onir_app", max: 4 });
  expect(
    (
      await runtime.query(`SELECT current_user, rolsuper, rolbypassrls,
    pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid='public.sessions'::regclass))=current_user AS owns_sessions
    FROM pg_roles WHERE rolname=current_user`)
    ).rows[0],
  ).toEqual({
    current_user: "onir_app",
    rolsuper: false,
    rolbypassrls: false,
    owns_sessions: false,
  });
});
afterAll(async () => {
  await runtime?.end();
  await owner?.end();
  if (mediaDir) await rm(mediaDir, { recursive: true, force: true });
  for (const [key, value] of previous) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});
async function fixture(superAdmin = false) {
  const org = await makeOrganization(owner, "M06 " + randomUUID());
  const user = await makeUser(owner, randomUUID() + "@m06.example.test", { superAdmin });
  await addMembership(owner, org, user);
  const tokenHash = createHash("sha256").update(randomUUID()).digest("hex");
  const row = (
    await owner.query<{ id: string }>(
      "INSERT INTO sessions(token_hash,user_id,active_organization_id,expires_at) VALUES($1,$2,$3,now()+interval '1 hour') RETURNING id",
      [tokenHash, user, org],
    )
  ).rows[0]!;
  const actor: Actor = { id: user, organizationId: org, role: "admin", isSuperAdmin: superAdmin };
  const session: Session = {
    id: row.id,
    tokenHash,
    userId: user,
    activeOrganizationId: org,
    expiresAt: new Date(Date.now() + 3600000).toISOString(),
    createdAt: new Date().toISOString(),
  };
  return { org, user, actor, session };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
function document() {
  return JSON.parse(readFileSync("public/chatbot-bundles/chatbot-bundle-inform-v1.json", "utf8"));
}
async function prepare(f: Fixture, bundle: string, archive?: ArchiveInspectionContext) {
  const input = parsePreviewInput({
    bundle,
    bindingOptions: {},
    dataOptions: archive ? { includeRecords: true } : {},
    webhookOptions: {},
  });
  const result = await previewChatbotSnapshot(runtime, f.actor, input, archive);
  if (!result.ok || result.status !== "ready") throw new Error(JSON.stringify(result));
  return parseCommitImportInput({
    ...input,
    idempotencyKey: randomUUID(),
    planHash: result.planHash,
    secretValues: [],
    confirmation: issuePreviewReceipt(sessionSecret(), {
      actor: f.actor,
      sessionId: f.session.id,
      planHash: result.planHash,
    }),
  });
}
const lockSql = "SELECT * FROM auth_lock_bundle_import_session($1,$2,$3,$4)";
const lockValues = (f: Fixture) => [f.session.tokenHash, f.session.id, f.user, f.org];

describe("M06 bundle authorization on real runtime role", () => {
  it("uses a narrow tenant-bound session lock; no session table access is granted", async () => {
    const f = await fixture();
    const c = await runtime.connect();
    try {
      await c.query("BEGIN");
      expect((await c.query(lockSql, lockValues(f))).rowCount).toBe(0);
      await c.query("SELECT set_config('app.organization_id',$1,true)", [randomUUID()]);
      expect((await c.query(lockSql, lockValues(f))).rowCount).toBe(0);
      await c.query("SELECT set_config('app.organization_id',$1,true)", [f.org]);
      expect((await c.query("SELECT id FROM sessions WHERE id=$1", [f.session.id])).rowCount).toBe(
        0,
      );
      expect(
        (await c.query(lockSql, [f.session.tokenHash, randomUUID(), f.user, f.org])).rowCount,
      ).toBe(0);
      expect((await c.query(lockSql, lockValues(f))).rowCount).toBe(1);
      await c.query("COMMIT");
      expect((await c.query(lockSql, lockValues(f))).rowCount).toBe(0);
    } finally {
      await c.query("ROLLBACK");
      c.release();
    }
  });

  it("holds real session and user row locks until commit (revocation serializes)", async () => {
    const f = await fixture();
    const c = await runtime.connect(),
      rival = await owner.connect();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.organization_id',$1,true)", [f.org]);
      expect((await c.query(lockSql, lockValues(f))).rowCount).toBe(1);
      for (const [sql, value] of [
        ["DELETE FROM sessions WHERE id=$1", f.session.id],
        ["UPDATE users SET is_super_admin=true WHERE id=$1", f.user],
      ] as const) {
        await rival.query("BEGIN");
        await rival.query("SET LOCAL lock_timeout='250ms'");
        await expect(rival.query(sql, [value])).rejects.toMatchObject({ code: "55P03" });
        await rival.query("ROLLBACK");
      }
      await c.query("COMMIT");
      expect((await rival.query("DELETE FROM sessions WHERE id=$1", [f.session.id])).rowCount).toBe(
        1,
      );
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.organization_id',$1,true)", [f.org]);
      expect((await c.query(lockSql, lockValues(f))).rowCount).toBe(0);
      await c.query("COMMIT");
    } finally {
      await c.query("ROLLBACK").catch(() => undefined);
      await rival.query("ROLLBACK").catch(() => undefined);
      c.release();
      rival.release();
    }
  });

  it("rejects stale session, changed membership and changed super-admin before commit", async () => {
    for (const kind of ["session", "membership", "role", "super_down", "super_up"] as const) {
      const f = await fixture(kind === "super_down");
      const input = await prepare(f, JSON.stringify(document()));
      if (kind === "session") await owner.query("DELETE FROM sessions WHERE id=$1", [f.session.id]);
      if (kind === "membership")
        await owner.query(
          "DELETE FROM organization_members WHERE organization_id=$1 AND user_id=$2",
          [f.org, f.user],
        );
      if (kind === "role")
        await owner.query(
          "UPDATE organization_members SET role='lecteur' WHERE organization_id=$1 AND user_id=$2",
          [f.org, f.user],
        );
      if (kind === "super_down" || kind === "super_up")
        await owner.query("UPDATE users SET is_super_admin=$2 WHERE id=$1", [
          f.user,
          kind === "super_up",
        ]);
      await expect(
        commitBundleImport(runtime, f.actor, f.session, input, randomUUID()),
      ).rejects.toMatchObject({ status: 403 });
      expect(
        (await owner.query("SELECT id FROM chat_links WHERE organization_id=$1", [f.org])).rowCount,
      ).toBe(0);
      expect(
        (
          await owner.query(
            "SELECT 1 FROM chatbot_bundle_import_results WHERE organization_id=$1",
            [f.org],
          )
        ).rowCount,
      ).toBe(0);
    }
  });

  it("imports a real archive with bytes exactly once and denies replay after access revoked", async () => {
    const f = await fixture();
    const doc = document();
    const bytes = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZsAAAAASUVORK5CYII=",
      "base64",
    );
    const sha = createHash("sha256").update(bytes).digest("hex");
    doc.dependencies.models.push({
      ref: "m06-photo",
      definition: {
        key: "m06-photo",
        label: "Photo",
        description: "",
        intent: "",
        fields: [{ name: "photo", label: "Photo", type: "image", required: false }],
        statuses: [],
        renderTemplate: "# Photo",
        instructions: "",
      },
      scope: { mode: "global" },
      defaultScope: { mode: "none" },
    });
    doc.dependencies.assets.push({
      ref: "m06-image",
      kind: "fiche_resource",
      fileName: "m06.png",
      mime: "image/png",
      sizeBytes: bytes.length,
      sha256: sha,
    });
    doc.records.push({
      ref: "m06-record",
      modelRef: "m06-photo",
      data: { photo: { $asset: "m06-image" } },
      scope: { mode: "restricted", links: ["self"] },
      archivee: false,
    });
    const capture = createArchiveCapture();
    capture.capture(sha, bytes);
    const zipped = capture.assemble(JSON.stringify(doc));
    const verified = readBundleArchive(zipped.archive);
    const archive = { digest: verified.archiveDigest, supplied: verified.supplied };
    const input = await prepare(f, verified.text, archive);
    // Inject a late DB failure after the physical PUT. A nontransactional
    // sequence proves the expected insertion was reached, not just a preflight denial.
    await owner.query(`CREATE SEQUENCE m06_archive_fail_seq;
      GRANT USAGE ON SEQUENCE m06_archive_fail_seq TO onir_app;
      CREATE FUNCTION m06_archive_fail() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.organization_id='${f.org}'::uuid THEN
        PERFORM nextval('m06_archive_fail_seq');
        RAISE EXCEPTION 'M06 forced record failure';
      END IF; RETURN NEW; END $$;
      CREATE TRIGGER m06_archive_fail BEFORE INSERT ON fiches
      FOR EACH ROW EXECUTE FUNCTION m06_archive_fail();`);
    try {
      await expect(
        commitBundleImport(runtime, f.actor, f.session, input, randomUUID(), undefined, archive),
      ).rejects.toThrow();
      expect(
        (await owner.query("SELECT is_called FROM m06_archive_fail_seq")).rows[0]?.is_called,
      ).toBe(true);
      for (const table of [
        "chat_links",
        "fiche_collectes",
        "fiches",
        "fiche_resources",
        "chatbot_bundle_import_results",
      ]) {
        const query =
          table === "fiche_collectes"
            ? "SELECT 1 FROM fiche_collectes WHERE organization_id=$1 AND key LIKE 'm06-%'"
            : `SELECT 1 FROM ${table} WHERE organization_id=$1`;
        expect((await owner.query(query, [f.org])).rowCount).toBe(0);
      }
      expect(
        (
          await owner.query(
            "SELECT state FROM chatbot_bundle_archive_operations WHERE organization_id=$1",
            [f.org],
          )
        ).rows,
      ).toEqual([{ state: "cleaned" }]);
      const failedObjects = (
        await owner.query<{ storage_key: string }>(
          "SELECT storage_key FROM chatbot_bundle_archive_objects WHERE organization_id=$1",
          [f.org],
        )
      ).rows;
      expect(failedObjects.length).toBeGreaterThan(0);
      for (const object of failedObjects)
        expect(
          await diskMediaStorage(mediaDir).read(object.storage_key, "fiche-resource"),
        ).toBeNull();
    } finally {
      await owner.query(
        "DROP TRIGGER m06_archive_fail ON fiches; DROP FUNCTION m06_archive_fail(); DROP SEQUENCE m06_archive_fail_seq;",
      );
    }
    const first = await commitBundleImport(
      runtime,
      f.actor,
      f.session,
      input,
      randomUUID(),
      undefined,
      archive,
    );
    expect(first.counts.recordsCreated).toBe(1);
    const rows = await owner.query<{ storage_key: string; mime: string }>(
      "SELECT storage_key,mime FROM fiche_resources WHERE organization_id=$1",
      [f.org],
    );
    expect(rows.rows).toHaveLength(1);
    const stored = await diskMediaStorage(mediaDir).read(
      rows.rows[0]!.storage_key,
      "fiche-resource",
    );
    expect(stored?.data).toEqual(bytes);
    expect(
      (
        await owner.query(
          "SELECT state FROM chatbot_bundle_archive_operations WHERE organization_id=$1",
          [f.org],
        )
      ).rows,
    ).toEqual([{ state: "committed" }]);
    // Expired receipt is irrelevant for legitimate idempotent replay.
    const replayInput = {
      ...input,
      confirmation: { ...input.confirmation, expiresAt: new Date(0).toISOString() },
    };
    expect(
      await commitBundleImport(
        runtime,
        f.actor,
        f.session,
        replayInput,
        randomUUID(),
        undefined,
        archive,
      ),
    ).toEqual({ ...first, replayed: true });
    await owner.query("DELETE FROM sessions WHERE id=$1", [f.session.id]);
    await expect(
      commitBundleImport(runtime, f.actor, f.session, input, randomUUID(), undefined, archive),
    ).rejects.toMatchObject({ status: 403 });
    expect(
      (await owner.query("SELECT id FROM chat_links WHERE organization_id=$1", [f.org])).rowCount,
    ).toBe(1);
    expect(
      (await owner.query("SELECT 1 FROM fiche_resources WHERE organization_id=$1", [f.org]))
        .rowCount,
    ).toBe(1);
  });
});
