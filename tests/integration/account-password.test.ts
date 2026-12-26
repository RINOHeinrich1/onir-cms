import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  hashAppUserPassword,
  verifyAppUserPassword,
} from "@/infrastructure/auth/app-user-password";
import { changeAccountPassword } from "@/infrastructure/db/account-password-repository";
import { accessAccountProfile } from "@/infrastructure/db/account-profile-repository";
import { pgAppUserAuthRepository } from "@/infrastructure/db/app-user-auth-repository";
import { makeOrganization, setupDb, testDatabaseUrl } from "./helpers/db";

let owner: Pool;
let runtime: Pool;
const original = "Fixture-original-password";
const replacement = "Fixture-new-password";
const change = { currentPassword: original, newPassword: replacement };
beforeAll(async () => {
  owner = await setupDb();
  runtime = new Pool({ connectionString: testDatabaseUrl(), options: "-c role=onir_app", max: 8 });
});
afterAll(async () => {
  await runtime?.end();
  await owner?.end();
});

async function fixture(organizationId: string, name = "Alice") {
  const linkHash = randomUUID();
  const linkId = (
    await owner.query<{ id: string }>(
      "INSERT INTO chat_links(organization_id,label,token_hash,type,identification_mode,surface) VALUES($1,'M03',$2,'standard','registered','page') RETURNING id",
      [organizationId, linkHash],
    )
  ).rows[0]!.id;
  await owner.query(
    "INSERT INTO chat_link_channels(link_id,channel,enabled,identification_mode) VALUES($1,'page',true,'registered') ON CONFLICT(link_id,channel) DO UPDATE SET enabled=true,identification_mode='registered'",
    [linkId],
  );
  const email = name.toLowerCase() + "@m03.example.test";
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
    "INSERT INTO app_user_credentials(app_user_id,organization_id,link_id,email_normalized,password_hash,email_verified_at) VALUES($1,$2,$3,$4,$5,now())",
    [appUserId, organizationId, linkId, email, hashAppUserPassword(original)],
  );
  const auth = pgAppUserAuthRepository(runtime);
  const identity = { organizationId, linkId, appUserId };
  const sessionInput = () => ({
    ...identity,
    credentialVersion: 1,
    tokenHash: randomUUID(),
    expiresAt: new Date(Date.now() + 3600000).toISOString(),
    ip: "",
    userAgent: "",
  });
  const one = sessionInput(),
    two = sessionInput();
  await auth.createSession(one);
  await auth.createSession(two);
  const challengeInput = () => ({
    ...identity,
    credentialVersion: 1,
    purpose: "login_two_factor" as const,
    email,
    codeHash: randomUUID(),
    expiresAt: new Date(Date.now() + 600000).toISOString(),
    maxAttempts: 5,
    ip: "",
    userAgent: "",
  });
  const challenge = await auth.createChallenge(challengeInput());
  return {
    auth,
    identity,
    scope: { organizationId, linkId, linkHash, sessionHash: one.tokenHash },
    one,
    two,
    sessionInput,
    challenge,
    challengeInput,
    email,
  };
}

describe("M03 — PostgreSQL avec rôle runtime onir_app", () => {
  it("rotates only this application, revokes all sessions and challenges, denies stale proofs", async () => {
    expect(
      (
        await runtime.query(
          "SELECT current_user AS role,rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user",
        )
      ).rows[0],
    ).toMatchObject({ role: "onir_app", rolsuper: false, rolbypassrls: false });
    const org = await makeOrganization(owner, "M03 A");
    const a = await fixture(org);
    const sameEmail = await fixture(org);
    const foreign = await fixture(await makeOrganization(owner, "M03 B"));
    const bob = await fixture(org, "Bob");
    // Valid control: old challenge really can be consumed with the exact code hash.
    const consumed = await a.auth.createChallenge(a.challengeInput());
    expect((await a.auth.consumeChallenge(consumed, consumed.codeHash))?.id).toBe(consumed.id);
    expect(
      await changeAccountPassword(runtime, a.scope, { ...change, currentPassword: "wrong" }),
    ).toEqual({ status: "incorrect" });
    expect((await a.auth.findSessionByTokenHash(a.one.tokenHash))?.revokedAt).toBeNull();
    await expect(
      changeAccountPassword(
        runtime,
        { ...foreign.scope, sessionHash: a.scope.sessionHash },
        change,
      ),
    ).rejects.toMatchObject({ status: 401 });
    const old = (await a.auth.findCredentialsByEmail(org, a.identity.linkId, a.email))!;
    expect(verifyAppUserPassword(original, old.passwordHash)).toBe(true);
    expect(await changeAccountPassword(runtime, a.scope, change)).toEqual({ status: "changed" });
    const fresh = (await a.auth.findCredentialsByEmail(org, a.identity.linkId, a.email))!;
    expect(fresh.credentialVersion).toBe(old.credentialVersion + 1);
    expect(verifyAppUserPassword(original, fresh.passwordHash)).toBe(false);
    expect(verifyAppUserPassword(replacement, fresh.passwordHash)).toBe(true);
    for (const token of [a.one.tokenHash, a.two.tokenHash])
      expect((await a.auth.findSessionByTokenHash(token))?.revokedAt).not.toBeNull();
    expect((await a.auth.findChallengeById(org, a.challenge.id))?.consumedAt).not.toBeNull();
    // Two races: old password verified, then delayed insert; old code consumed,
    // then delayed insert. Neither can create a session once rotation committed.
    await expect(a.auth.createSession(a.sessionInput())).rejects.toMatchObject({ status: 403 });
    await expect(
      a.auth.createSession({ ...a.sessionInput(), credentialVersion: consumed.credentialVersion! }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(a.auth.createChallenge(a.challengeInput())).rejects.toMatchObject({ status: 403 });
    await expect(a.auth.consumeChallenge(a.challenge, a.challenge.codeHash)).rejects.toMatchObject({
      status: 403,
    });
    await expect(accessAccountProfile(runtime, a.scope)).rejects.toMatchObject({ status: 401 });
    await expect(changeAccountPassword(runtime, a.scope, change)).rejects.toMatchObject({
      status: 401,
    });
    const next = await a.auth.createSession({
      ...a.sessionInput(),
      credentialVersion: fresh.credentialVersion,
    });
    expect(next.revokedAt).toBeNull();
    expect(next.credentialVersion).toBe(fresh.credentialVersion);
    for (const other of [sameEmail, foreign, bob]) {
      const credential = (await other.auth.findCredentialsByEmail(
        other.identity.organizationId,
        other.identity.linkId,
        other.email,
      ))!;
      expect(credential.credentialVersion).toBe(1);
      expect(verifyAppUserPassword(original, credential.passwordHash)).toBe(true);
      expect((await other.auth.findSessionByTokenHash(other.one.tokenHash))?.revokedAt).toBeNull();
      expect(
        (await other.auth.findChallengeById(other.identity.organizationId, other.challenge.id))
          ?.consumedAt,
      ).toBeNull();
    }
  }, 30000);
  it("persists the five-failure limit across connections, expiration and invalid registration", async () => {
    const a = await fixture(await makeOrganization(owner, "M03 limit"));
    const wrong = { ...change, currentPassword: "wrong" };
    const outcomes = await Promise.all(
      Array.from({ length: 5 }, () => changeAccountPassword(runtime, a.scope, wrong)),
    );
    expect(outcomes.filter((x) => x.status === "incorrect")).toHaveLength(4);
    expect(outcomes.filter((x) => x.status === "limited")).toHaveLength(1);
    expect(await changeAccountPassword(runtime, a.scope, change)).toEqual({ status: "limited" });
    const row = (
      await owner.query(
        "SELECT password_change_failures FROM app_user_credentials WHERE app_user_id=$1",
        [a.identity.appUserId],
      )
    ).rows[0];
    expect(row.password_change_failures).toBe(5);
    await owner.query(
      "UPDATE app_user_credentials SET password_change_locked_until=now()-interval '1 second' WHERE app_user_id=$1",
      [a.identity.appUserId],
    );
    expect(await changeAccountPassword(runtime, a.scope, wrong)).toEqual({ status: "incorrect" });
    expect(
      (
        await owner.query(
          "SELECT password_change_failures FROM app_user_credentials WHERE app_user_id=$1",
          [a.identity.appUserId],
        )
      ).rows[0].password_change_failures,
    ).toBe(1);
    await owner.query("UPDATE app_user_registrations SET active=false WHERE app_user_id=$1", [
      a.identity.appUserId,
    ]);
    await expect(changeAccountPassword(runtime, a.scope, change)).rejects.toMatchObject({
      status: 401,
    });
    await owner.query("UPDATE app_user_registrations SET active=true WHERE app_user_id=$1", [
      a.identity.appUserId,
    ]);
    await owner.query(
      "UPDATE app_user_sessions SET expires_at=now()-interval '1 second' WHERE token_hash=$1",
      [a.scope.sessionHash],
    );
    await expect(changeAccountPassword(runtime, a.scope, change)).rejects.toMatchObject({
      status: 401,
    });
  }, 30000);
  it("actual concurrent issuance/rotation: no active old-version session or challenge, one rotation wins", async () => {
    const a = await fixture(await makeOrganization(owner, "M03 race"));
    const outcomes = await Promise.allSettled([
      changeAccountPassword(runtime, a.scope, change),
      changeAccountPassword(
        runtime,
        { ...a.scope, sessionHash: a.two.tokenHash },
        { ...change, newPassword: "Fixture-other-password" },
      ),
      a.auth.createSession(a.sessionInput()),
      a.auth.createChallenge(a.challengeInput()),
    ]);
    const rotations = outcomes.slice(0, 2);
    expect(
      rotations.filter(
        (v) => v.status === "fulfilled" && "status" in v.value && v.value.status === "changed",
      ),
    ).toHaveLength(1);
    expect(rotations.filter((v) => v.status === "rejected")).toHaveLength(1);
    for (const outcome of outcomes.slice(2))
      if (outcome.status === "rejected") expect(outcome.reason).toMatchObject({ status: 403 });
    const row = (
      await owner.query(
        "SELECT credential_version FROM app_user_credentials WHERE app_user_id=$1",
        [a.identity.appUserId],
      )
    ).rows[0];
    expect(row.credential_version).toBe(2);
    const counts = (
      await owner.query(
        `SELECT
      (SELECT count(*)::int FROM app_user_sessions WHERE app_user_id=$1 AND revoked_at IS NULL) AS sessions,
      (SELECT count(*)::int FROM app_user_auth_challenges WHERE app_user_id=$1 AND consumed_at IS NULL) AS challenges`,
        [a.identity.appUserId],
      )
    ).rows[0];
    expect(counts).toEqual({ sessions: 0, challenges: 0 });
  }, 30000);
  it("forced failure while revoking challenges rolls back hash, version and all revocations", async () => {
    const a = await fixture(await makeOrganization(owner, "M03 rollback"));
    // Isolated test schema; force failure after session update in 0177 trigger.
    await owner.query(`CREATE FUNCTION m03_fail_revoke() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'm03 rollback proof'; END $$;
      CREATE TRIGGER m03_fail_revoke BEFORE UPDATE OF consumed_at ON app_user_auth_challenges
      FOR EACH ROW EXECUTE FUNCTION m03_fail_revoke()`);
    try {
      await expect(changeAccountPassword(runtime, a.scope, change)).rejects.toThrow(
        "m03 rollback proof",
      );
    } finally {
      await owner.query(
        "DROP TRIGGER m03_fail_revoke ON app_user_auth_challenges; DROP FUNCTION m03_fail_revoke()",
      );
    }
    const credential = (await a.auth.findCredentialsByEmail(
      a.identity.organizationId,
      a.identity.linkId,
      a.email,
    ))!;
    expect(credential.credentialVersion).toBe(1);
    expect(verifyAppUserPassword(original, credential.passwordHash)).toBe(true);
    expect((await a.auth.findSessionByTokenHash(a.one.tokenHash))?.revokedAt).toBeNull();
    expect((await a.auth.findSessionByTokenHash(a.two.tokenHash))?.revokedAt).toBeNull();
    expect(
      (await a.auth.findChallengeById(a.identity.organizationId, a.challenge.id))?.consumedAt,
    ).toBeNull();
  }, 30000);
});
