import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { GET as GET_RESOURCE } from "@/app/api/chat/source-resource/route";
import { type FicheAccessContext, withFicheAccess } from "@/application/fiche-access-context";
import type { SearchTurnIdentity } from "@/application/ports/search-v2-reader";
import { validateSearchPlan } from "@/domain/search-v2/search-plan-validator";
import { pgFicheRepository } from "@/infrastructure/db/fiche-repository";
import { pgFicheResourceRepository } from "@/infrastructure/db/fiche-resource-repository";
import { pgSearchV2Reader } from "@/infrastructure/db/search-v2/reader";
import { diskMediaStorage } from "@/infrastructure/storage/disk-media-storage";
import { signedSourceResourceUrl } from "@/lib/conversation-source-token";
import { sourceResourceDigest } from "@/lib/source-resource-digest";
import { makeOrganization, setupDb, testDatabaseUrl } from "./helpers/db";

// Deliberate integration boundary: real SQL/RLS and route/session validation;
// no real Next transport, no AI provider. Object storage alone is stubbed.
let admin: Pool;
let runtime: Pool;
const storage = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("@/infrastructure/db/pool", () => ({ getPool: () => runtime }));
vi.mock("@/infrastructure/storage", () => ({ mediaStorage: () => storage }));
vi.mock("@/infrastructure/config/app-secrets", () => ({
  sessionSecret: () => "m05-local-test-secret",
}));
const modelKey = "m05-private-search";
const fields = [
  { name: "nom", label: "Nom", type: "text" as const, required: false },
  { name: "prix", label: "Prix", type: "number" as const, required: false },
  { name: "photo", label: "Photo", type: "image" as const, required: false },
];
let org: string, link: string, model: string, config: string;
type Person = {
  id: string;
  token: string;
  identity: SearchTurnIdentity;
  ficheId: string;
  photo: string;
  marker: string;
};
let alice: Person, bob: Person;
const oldFlag = process.env.ONIR_FICHE_OWNERSHIP;
const oldCache = process.env.RUNTIME_CACHE_ENABLED;
async function id(sql: string, params: unknown[]): Promise<string> {
  const row = (await admin.query<{ id: string }>(sql, params)).rows[0];
  if (!row) throw new Error("fixture: no id returned");
  return row.id;
}
const tokenHash = (s: string) => createHash("sha256").update(s).digest("hex");
function ctx(person: Person): FicheAccessContext {
  return { kind: "registered", organizationId: org, linkId: link, appUserId: person.id };
}
function value<T>(r: { ok: true; value: T } | { ok: false; code: string }): T {
  if (!r.ok) throw new Error(`Search V2: ${r.code}`);
  return r.value;
}
async function seedPerson(name: string): Promise<Person> {
  const email = `${name.toLowerCase()}-m05@example.test`;
  const user = await id(
    "INSERT INTO app_users(nom,nature,email,organization_id,link_id) VALUES ($1,'physique',$2,$3,$4) RETURNING id",
    [name, email, org, link],
  );
  await admin.query(
    "INSERT INTO app_user_registrations(organization_id,app_user_id,link_id,active) VALUES ($1,$2,$3,true)",
    [org, user, link],
  );
  await admin.query(
    "INSERT INTO app_user_credentials(app_user_id,organization_id,link_id,email_normalized,password_hash,email_verified_at) VALUES ($1,$2,$4,$3,'not-used-session-fixture',now())",
    [user, org, email, link],
  );
  const token = randomUUID() + randomUUID();
  await admin.query(
    "INSERT INTO app_user_sessions(organization_id,app_user_id,link_id,token_hash,expires_at) VALUES($1,$2,$3,$4,now()+interval '1 hour')",
    [org, user, link, tokenHash(token)],
  );
  const conversationId = await id(
    "INSERT INTO conversations(organization_id,link_id,channel,config_id,app_user_id) VALUES ($1,$2,'page',$3,$4) RETURNING id",
    [org, link, config, user],
  );
  const person: Person = {
    id: user,
    token,
    identity: {
      organizationId: org,
      linkId: link,
      modelId: model,
      configId: config,
      conversationId,
      channelId: "page",
    },
    ficheId: "",
    photo: `orgs/${org}/${randomUUID()}.png`,
    marker: `basket m05-${name.toLowerCase()}-private`,
  };
  const fiche = await withFicheAccess(ctx(person), () =>
    pgFicheRepository(runtime).create(org, {
      conversationId: null,
      appUserId: null,
      createdBy: null,
      ficheCollecteId: model,
      ficheKey: modelKey,
      scopeMode: "global",
      data: { nom: person.marker, prix: 100, photo: person.photo },
    }),
  );
  person.ficheId = fiche.id;
  return person;
}
beforeAll(async () => {
  // setupDb DROPS public. Exact DB name + explicit opt-in protects the live M04B environment.
  const url = new URL(testDatabaseUrl());
  if (
    (process.env.M05_ALLOW_RESET !== "yes" && process.env.ONIR_ACCOUNT_M05_ALLOW_RESET !== "yes") ||
    !["/onir_m05_suite_test", "/onir_account_m05_suite_test"].includes(url.pathname) ||
    !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
  ) {
    throw new Error(
      "Use only the disposable loopback DB onir_m05_suite_test or onir_account_m05_suite_test and M05_ALLOW_RESET=yes",
    );
  }
  process.env.ONIR_FICHE_OWNERSHIP = "true";
  process.env.RUNTIME_CACHE_ENABLED = "false";
  admin = await setupDb();
  // SET ROLE on each connection. Does not change the onir_app login/password on the cluster.
  runtime = new Pool({ connectionString: url.toString(), options: "-c role=onir_app", max: 3 });
  const role = (
    await runtime.query<{
      current_user: string;
      rolsuper: boolean;
      rolbypassrls: boolean;
      owns_fiches: boolean;
    }>(`SELECT current_user, rolsuper, rolbypassrls,
    pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid='public.fiches'::regclass))=current_user AS owns_fiches FROM pg_roles WHERE rolname=current_user`)
  ).rows[0];
  expect(role).toEqual({
    current_user: "onir_app",
    rolsuper: false,
    rolbypassrls: false,
    owns_fiches: false,
  });
  org = await makeOrganization(admin, "M05 owner consumers");
  link = await id(
    "INSERT INTO chat_links(organization_id,token_hash,type,label) VALUES($1,$2,'standard','M05 owner') RETURNING id",
    [org, randomUUID()],
  );
  await admin.query(
    "INSERT INTO chat_link_channels(link_id,channel,enabled,identification_mode) VALUES($1,'page',true,'registered'),($1,'widget',false,'anonymous') ON CONFLICT(link_id,channel) DO UPDATE SET enabled=EXCLUDED.enabled,identification_mode=EXCLUDED.identification_mode",
    [link],
  );
  model = await id(
    "INSERT INTO fiche_collectes(organization_id,key,label,fields,retrieval,ownership_policy) VALUES($1,$2,'M05 private',$3::jsonb,$4::jsonb,'owner') RETURNING id",
    [
      org,
      modelKey,
      JSON.stringify(fields),
      JSON.stringify({
        mode: "search_v2",
        indexFields: [{ name: "nom" }, { name: "prix" }],
        maxCandidates: 40,
        maxResults: 5,
      }),
    ],
  );
  config = await id(
    "INSERT INTO chatbot_configs(organization_id,chat_link_id,version,information_sources) VALUES($1,$2,1,$3::jsonb) RETURNING id",
    [
      org,
      link,
      JSON.stringify({
        dataSources: {
          models: {
            [modelKey]: {
              enabled: true,
              mode: "all",
              ficheIds: [],
              fieldUsage: { nom: "context", prix: "context", photo: "context_and_source" },
            },
          },
        },
      }),
    ],
  );
  await admin.query("UPDATE chat_links SET current_config_id=$1 WHERE id=$2", [config, link]);
  alice = await seedPerson("Alice");
  bob = await seedPerson("Bob");
});
afterAll(async () => {
  await runtime?.end();
  await admin?.end();
  if (oldFlag === undefined) delete process.env.ONIR_FICHE_OWNERSHIP;
  else process.env.ONIR_FICHE_OWNERSHIP = oldFlag;
  if (oldCache === undefined) delete process.env.RUNTIME_CACHE_ENABLED;
  else process.env.RUNTIME_CACHE_ENABLED = oldCache;
});
async function search(
  person: Person,
  access: FicheAccessContext | undefined,
  expected: Person | undefined,
  mode: "combined" | "separate",
) {
  return withFicheAccess(access, async () => {
    const reader = pgSearchV2Reader(runtime);
    const context = value(await reader.observe(person.identity));
    const other = person.id === alice.id ? bob : alice;
    const samples = JSON.stringify(context.observation.samples);
    expect(samples).not.toContain(other.marker);
    if (!expected) expect(samples).not.toContain(person.marker);
    const field = context.observation.fields.find((f) => f.label === "Nom");
    if (!field) throw new Error("Search fixture: Nom absent");
    // Same search query matches both private rows; only ownership may distinguish them.
    const parsed = validateSearchPlan(
      JSON.stringify({
        version: 1,
        filters: [],
        strategies: [
          {
            id: "q1",
            priority: 3,
            all: [{ field: field.alias, op: "match", mode: "whole_word", terms: ["basket"] }],
          },
        ],
      }),
      context.catalog,
    );
    if (!parsed.ok || parsed.errors.length)
      throw new Error(`Search fixture plan invalid: ${JSON.stringify(parsed.errors)}`);
    const batch = value(await reader.search(context, parsed.plan, mode));
    const expectedIds = expected ? [expected.ficheId] : [];
    expect(batch.candidates.map((c) => c.recordId)).toEqual(expectedIds);
    if (expectedIds.length) {
      const rows = value(await reader.hydrate(context, [batch], expectedIds));
      expect(rows.map((f) => f!.id)).toEqual(expectedIds);
      expect(rows[0]?.data.nom).toBe(expected?.marker);
      expect(JSON.stringify(rows)).not.toContain(other.marker);
    }
  });
}
const legacy = async (access: FicheAccessContext | undefined, ids: string[] | null = null) =>
  withFicheAccess(access, async () => {
    if (pgFicheRepository(runtime).listForModelRuntime === undefined) return [];
    return (await pgFicheRepository(runtime).listForModelRuntime?.(org, link, modelKey, ids)) ?? [];
  });
function resourceUrl(p: Person) {
  return signedSourceResourceUrl({
    organizationId: org,
    linkId: link,
    sourceId: p.ficheId,
    modelKey,
    fieldKey: "photo",
    digest: sourceResourceDigest(p.photo),
  });
}
async function resource(path: string, token?: string) {
  storage.read.mockReset();
  storage.read.mockResolvedValue({ data: Buffer.from([1, 2, 3]), contentType: "image/png" });
  return GET_RESOURCE(
    new Request(new URL(path, "http://localhost"), {
      headers: token ? { cookie: `app_user_session=${token}` } : {},
    }),
  );
}
async function denied(path: string, token?: string) {
  const response = await resource(path, token);
  expect([401, 403, 404]).toContain(response.status);
  expect(storage.read).not.toHaveBeenCalled();
}
describe("M05 — private consumers, real repositories and non-owner RLS", () => {
  it("Search V2 combined: Alice, Bob, no context, Alice again", async () => {
    await search(alice, ctx(alice), alice, "combined");
    await search(bob, ctx(bob), bob, "combined");
    await search(alice, undefined, undefined, "combined");
    await search(alice, ctx(alice), alice, "combined");
  });
  it("Search V2 separate: Alice and Bob", async () => {
    await search(alice, ctx(alice), alice, "separate");
    await search(bob, ctx(bob), bob, "separate");
  });
  it("legacy repository: all + explicit foreign ID + no context", async () => {
    expect((await legacy(ctx(alice))).map((f) => f!.id)).toEqual([alice.ficheId!]);
    expect((await legacy(ctx(bob))).map((f) => f!.id)).toEqual([bob.ficheId!]);
    expect(await legacy(ctx(alice), [bob.ficheId])).toEqual([]);
    expect(await legacy(undefined)).toEqual([]);
    expect((await legacy(ctx(alice))).map((f) => f!.id)).toEqual([alice.ficheId!]);
  });
  it("flag OFF remains fail closed even with a registered context", async () => {
    process.env.ONIR_FICHE_OWNERSHIP = "false";
    try {
      expect(await legacy(ctx(alice))).toEqual([]);
      await search(alice, ctx(alice), undefined, "combined");
    } finally {
      process.env.ONIR_FICHE_OWNERSHIP = "true";
    }
  });
  it("signed image: owner succeeds, wrong owner and anonymous never read storage", async () => {
    const a = await resource(resourceUrl(alice), alice.token);
    expect(a.status).toBe(200);
    expect(a.headers.get("cache-control")).toBe("private, no-store");
    expect(storage.read).toHaveBeenCalledWith(alice.photo);
    const b = await resource(resourceUrl(bob), bob.token);
    expect(b.status).toBe(200);
    expect(storage.read).toHaveBeenCalledWith(bob.photo);
    await denied(resourceUrl(alice), bob.token);
    await denied(resourceUrl(bob), alice.token);
    await denied(resourceUrl(alice));
  });
  it("reads actual registered private resource bytes from disk, with signed v2 locator", async () => {
    const directory = await mkdtemp(join(tmpdir(), "m06-private-resource-"));
    const disk = diskMediaStorage(directory);
    const bytes = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZsAAAAASUVORK5CYII=",
      "base64",
    );
    const prepared = disk.prepare({
      organizationId: org,
      namespace: "fiche-resource",
      contentType: "image/png",
      data: bytes,
    });
    await disk.putPrepared(prepared, bytes);
    let ficheId: string | undefined;
    try {
      await pgFicheResourceRepository(runtime).register(
        org,
        prepared.key,
        prepared.contentType,
        prepared.sizeBytes,
      );
      const fiche = await withFicheAccess(ctx(alice), () =>
        pgFicheRepository(runtime).create(org, {
          conversationId: null,
          appUserId: null,
          createdBy: null,
          ficheCollecteId: model,
          ficheKey: modelKey,
          scopeMode: "global",
          data: { nom: "m06 disk fixture", prix: 1, photo: prepared.key },
        }),
      );
      ficheId = fiche.id;
      const path = signedSourceResourceUrl({
        organizationId: org,
        linkId: link,
        sourceId: fiche.id,
        modelKey,
        fieldKey: "photo",
        locator: "photo",
        digest: sourceResourceDigest(prepared.key),
      });
      const read = async (token?: string) => {
        storage.read.mockReset();
        storage.read.mockImplementation(disk.read);
        return GET_RESOURCE(
          new Request(new URL(path, "http://localhost"), {
            headers: token ? { cookie: `app_user_session=${token}` } : {},
          }),
        );
      };
      const a = await read(alice.token);
      expect(a.status).toBe(200);
      expect(Buffer.from(await a.arrayBuffer())).toEqual(bytes);
      expect(storage.read).toHaveBeenCalledWith(prepared.key, "fiche-resource");
      for (const token of [bob.token, undefined]) {
        expect([401, 403, 404]).toContain((await read(token)).status);
        expect(storage.read).not.toHaveBeenCalled();
      }
      await admin.query("UPDATE app_user_sessions SET revoked_at=now() WHERE token_hash=$1", [
        tokenHash(alice.token),
      ]);
      try {
        expect([401, 403, 404]).toContain((await read(alice.token)).status);
        expect(storage.read).not.toHaveBeenCalled();
      } finally {
        await admin.query("UPDATE app_user_sessions SET revoked_at=NULL WHERE token_hash=$1", [
          tokenHash(alice.token),
        ]);
      }
    } finally {
      storage.read.mockReset();
      if (ficheId)
        await admin.query("DELETE FROM fiches WHERE id=$1 AND organization_id=$2", [ficheId, org]);
      await admin.query("DELETE FROM fiche_resources WHERE organization_id=$1 AND storage_key=$2", [
        org,
        prepared.key,
      ]);
      await rm(directory, { recursive: true, force: true });
    }
  });
  it("signed image: tampered/expired token rejected, no storage read", async () => {
    const u = new URL(resourceUrl(alice), "http://localhost");
    const t = u.searchParams.get("t")!;
    u.searchParams.set("t", t.slice(0, -1) + (t.endsWith("A") ? "B" : "A"));
    await denied(u.toString(), alice.token);
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() - 2 * 60 * 60 * 1000);
    let expired: string;
    try {
      expired = resourceUrl(alice);
    } finally {
      clock.mockRestore();
    }
    await denied(expired, alice.token);
  });
  it("signed image: session revocation and registration expiry invalidate old URL", async () => {
    const url = resourceUrl(alice);
    await admin.query("UPDATE app_user_sessions SET revoked_at=now() WHERE token_hash=$1", [
      tokenHash(alice.token),
    ]);
    try {
      await denied(url, alice.token);
    } finally {
      await admin.query("UPDATE app_user_sessions SET revoked_at=NULL WHERE token_hash=$1", [
        tokenHash(alice.token),
      ]);
    }
    await admin.query(
      "UPDATE app_user_registrations SET expires_at=now()-interval '1 second' WHERE app_user_id=$1",
      [alice.id],
    );
    try {
      await denied(url, alice.token);
    } finally {
      await admin.query("UPDATE app_user_registrations SET expires_at=NULL WHERE app_user_id=$1", [
        alice.id,
      ]);
    }
    expect((await resource(url, alice.token)).status).toBe(200);
  });
});
