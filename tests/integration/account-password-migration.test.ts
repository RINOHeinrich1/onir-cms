import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import { pgAppUserAuthRepository } from "@/infrastructure/db/app-user-auth-repository";
import { makeOrganization, setupDb, testDatabaseUrl } from "./helpers/db";

let owner: Pool;
let runtime: Pool;
beforeAll(async () => {
  owner = await setupDb("0176_bundle_import_session_lock.sql");
});
afterAll(async () => {
  await runtime?.end();
  await owner?.end();
});

it("0177 preserves active sessions and email verification, invalidates unversioned login challenges", async () => {
  const organizationId = await makeOrganization(owner, "M03 migration");
  const linkId = (
    await owner.query<{ id: string }>(
      "INSERT INTO chat_links(organization_id,label,token_hash,type,identification_mode,surface) VALUES($1,'M03',$2,'standard','registered','page') RETURNING id",
      [organizationId, randomUUID()],
    )
  ).rows[0]!.id;
  await owner.query(
    "INSERT INTO chat_link_channels(link_id,channel,enabled,identification_mode) VALUES($1,'page',true,'registered') ON CONFLICT(link_id,channel) DO UPDATE SET enabled=true,identification_mode='registered'",
    [linkId],
  );
  async function seed(name: string, verified: boolean) {
    const email = name + "@m03.example.test";
    const appUserId = (
      await owner.query<{ id: string }>(
        "INSERT INTO app_users(nom,nature,email,organization_id,link_id) VALUES($1,'physique',$2,$3,$4) RETURNING id",
        [name, email, organizationId, linkId],
      )
    ).rows[0]!.id;
    await owner.query(
      "INSERT INTO app_user_registrations(organization_id,app_user_id,link_id,active) VALUES($1,$2,$3,true)",
      [organizationId, appUserId, linkId],
    );
    await owner.query(
      "INSERT INTO app_user_credentials(app_user_id,organization_id,link_id,email_normalized,password_hash,email_verified_at) VALUES($1,$2,$3,$4,'old-hash',CASE WHEN $5::boolean THEN now() END)",
      [appUserId, organizationId, linkId, email, verified],
    );
    const code = randomUUID();
    const id = (
      await owner.query<{ id: string }>(
        "INSERT INTO app_user_auth_challenges(organization_id,link_id,app_user_id,purpose,email_normalized,code_hash,expires_at) VALUES($1,$2,$3,$4,$5,$6,now()+interval '20 minutes') RETURNING id",
        [
          organizationId,
          linkId,
          appUserId,
          verified ? "login_two_factor" : "email_verification",
          email,
          code,
        ],
      )
    ).rows[0]!.id;
    return { appUserId, email, id, code };
  }
  const verified = await seed("verified", true);
  const pending = await seed("pending", false);
  const oldToken = randomUUID();
  await owner.query(
    "INSERT INTO app_user_sessions(organization_id,app_user_id,link_id,token_hash,expires_at) VALUES($1,$2,$3,$4,now()+interval '1 hour')",
    [organizationId, verified.appUserId, linkId, oldToken],
  );
  await owner.query(
    await readFile(
      new URL(
        "../../src/infrastructure/db/migrations/0177_app_user_credential_version.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  // Verify exact 0177 state before touching the new migration; then exercise
  // the current repository on the current schema without weakening the assertions.
  expect(
    (
      await owner.query(
        "SELECT password_hash,credential_version FROM app_user_credentials WHERE app_user_id=$1",
        [verified.appUserId],
      )
    ).rows[0],
  ).toMatchObject({ password_hash: "old-hash", credential_version: 1 });
  expect(
    (
      await owner.query(
        "SELECT credential_version,revoked_at FROM app_user_sessions WHERE token_hash=$1",
        [oldToken],
      )
    ).rows[0],
  ).toMatchObject({ credential_version: 1, revoked_at: null });
  expect(
    (
      await owner.query("SELECT consumed_at FROM app_user_auth_challenges WHERE id=$1", [
        verified.id,
      ])
    ).rows[0].consumed_at,
  ).not.toBeNull();
  expect(
    (
      await owner.query(
        "SELECT credential_version,consumed_at FROM app_user_auth_challenges WHERE id=$1",
        [pending.id],
      )
    ).rows[0],
  ).toMatchObject({ credential_version: 1, consumed_at: null });
  await owner.query(
    await readFile(
      new URL(
        "../../src/infrastructure/db/migrations/0178_app_user_personal_two_factor.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  runtime = new Pool({ connectionString: testDatabaseUrl(), options: "-c role=onir_app", max: 2 });
  const auth = pgAppUserAuthRepository(runtime);
  expect(await auth.findCredentialsByEmail(organizationId, linkId, verified.email)).toMatchObject({
    passwordHash: "old-hash",
    credentialVersion: 1,
  });
  expect(await auth.findSessionByTokenHash(oldToken)).toMatchObject({
    credentialVersion: 1,
    revokedAt: null,
  });
  const stale = (await auth.findChallengeById(organizationId, verified.id))!;
  expect(stale.consumedAt).not.toBeNull();
  expect(await auth.consumeChallenge(stale, verified.code)).toBeNull();
  const email = (await auth.findChallengeById(organizationId, pending.id))!;
  expect(email).toMatchObject({ credentialVersion: 1, consumedAt: null });
  expect((await auth.consumeChallenge(email, pending.code))?.id).toBe(email.id);
}, 30000);
