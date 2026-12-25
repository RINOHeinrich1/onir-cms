import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { hashAppUserPassword } from "@/infrastructure/auth/app-user-password";
import {
  changeAccountTwoFactor,
  confirmAccountTwoFactorDelivery,
  readAccountTwoFactor,
} from "@/infrastructure/db/account-two-factor-repository";
import { pgAppUserAuthRepository } from "@/infrastructure/db/app-user-auth-repository";
import { withTenantTransaction } from "@/infrastructure/db/tenant-transaction";
import { makeOrganization, setupDb, testDatabaseUrl } from "./helpers/db";

let owner: Pool, runtime: Pool;
const password = "fixture-only-current-password";
beforeAll(async () => {
  vi.stubEnv("CONFIG_MASTER_KEY", undefined);
  vi.stubEnv("SESSION_SECRET", "m04-test-only-secret-not-production");
  owner = await setupDb();
  runtime = new Pool({ connectionString: testDatabaseUrl(), options: "-c role=onir_app", max: 10 });
});
afterAll(async () => {
  await runtime?.end();
  await owner?.end();
  vi.unstubAllEnvs();
});
async function fixture(org: string, name = "Alice", existingLink?: { id: string; hash: string }) {
  let link = existingLink;
  if (!link) {
    const hash = randomUUID();
    const id = (
      await owner.query<{ id: string }>(
        "INSERT INTO chat_links(organization_id,label,token_hash,type,identification_mode,surface) VALUES($1,'M04',$2,'standard','registered','page') RETURNING id",
        [org, hash],
      )
    ).rows[0]!.id;
    link = { id, hash };
    await owner.query(
      "INSERT INTO chat_link_channels(link_id,channel,enabled,identification_mode) VALUES($1,'page',true,'registered') ON CONFLICT(link_id,channel) DO UPDATE SET enabled=true,identification_mode='registered'",
      [id],
    );
  }
  const linkId = link.id;
  const email = name.toLowerCase() + "@m04.example.test";
  const appUserId = (
    await owner.query<{ id: string }>(
      "INSERT INTO app_users(nom,nature,email,organization_id,link_id) VALUES($1,'physique',$2,$3,$4) RETURNING id",
      [name, email, org, link.id],
    )
  ).rows[0]!.id;
  await owner.query(
    "INSERT INTO app_user_registrations(organization_id,app_user_id,link_id,active) VALUES($1,$2,$3,true)",
    [org, appUserId, link.id],
  );
  await owner.query(
    "INSERT INTO app_user_credentials(app_user_id,organization_id,link_id,email_normalized,password_hash,email_verified_at) VALUES($1,$2,$3,$4,$5,now())",
    [appUserId, org, link.id, email, hashAppUserPassword(password)],
  );
  const auth = pgAppUserAuthRepository(runtime);
  const identity = { organizationId: org, linkId: link.id, appUserId };
  const session = (credentialVersion = 1, twoFactorVerified = false) => ({
    ...identity,
    credentialVersion,
    twoFactorVerified,
    tokenHash: randomUUID(),
    expiresAt: new Date(Date.now() + 3600000).toISOString(),
    ip: "",
    userAgent: "",
  });
  const one = session(),
    two = session();
  await auth.createSession(one);
  await auth.createSession(two);
  const scope = {
    organizationId: org,
    linkId: link.id,
    linkHash: link.hash,
    sessionHash: one.tokenHash,
  };
  const start = (enable: boolean, otherScope = scope) =>
    changeAccountTwoFactor(runtime, otherScope, {
      action: "start",
      enable,
      currentPassword: password,
    });
  const confirm = (challengeId: string, code: string, otherScope = scope) =>
    changeAccountTwoFactor(runtime, otherScope, { action: "confirm", challengeId, code });
  const resend = (challengeId: string, otherScope = scope) =>
    changeAccountTwoFactor(runtime, otherScope, { action: "resend", challengeId });
  const deliver = (id: string) => confirmAccountTwoFactorDelivery(runtime, scope, id);
  const load = () => auth.findCredentialsByEmail(org, linkId, email);
  return {
    link,
    identity,
    scope,
    scope2: { ...scope, sessionHash: two.tokenHash },
    one,
    two,
    auth,
    session,
    start,
    confirm,
    resend,
    deliver,
    load,
    email,
  };
}
async function age(appUserId: string) {
  await owner.query(
    "UPDATE app_user_auth_challenges SET created_at=clock_timestamp()-interval '31 seconds' WHERE app_user_id=$1",
    [appUserId],
  );
}
async function issued(result: Awaited<ReturnType<typeof changeAccountTwoFactor>>) {
  expect(result.status).toBe("issued");
  if (result.status !== "issued") throw new Error("Challenge non émis");
  return result;
}
async function mandatory(a: Awaited<ReturnType<typeof fixture>>, value: boolean) {
  await withTenantTransaction(runtime, a.identity.organizationId, (client) =>
    client.query(
      "UPDATE chat_links SET registration_two_factor_required=$3 WHERE id=$1 AND organization_id=$2",
      [a.link.id, a.identity.organizationId, value],
    ),
  );
}
async function loginChallenge(
  a: Awaited<ReturnType<typeof fixture>>,
  version: number,
  replacementChallengeId?: string,
) {
  return a.auth.createChallenge({
    ...a.identity,
    credentialVersion: version,
    purpose: "login_two_factor",
    email: a.email,
    codeHash: randomUUID(),
    expiresAt: new Date(Date.now() + 600000).toISOString(),
    maxAttempts: 5,
    ip: "",
    userAgent: "",
    limitIssuance: true,
    ...(replacementChallengeId === undefined ? {} : { replacementChallengeId }),
  });
}

describe("M04 PostgreSQL réel, transactions et frontières", () => {
  it("confirm/resend isolation, undelivered and wrong code, atomic personal rotation + other application intact", async () => {
    expect(
      (
        await runtime.query(`SELECT current_user AS role,rolsuper,rolbypassrls,
      (SELECT relowner=(SELECT oid FROM pg_roles WHERE rolname=current_user) FROM pg_class WHERE oid='app_user_credentials'::regclass) AS owner
      FROM pg_roles WHERE rolname=current_user`)
      ).rows[0],
    ).toMatchObject({ role: "onir_app", rolsuper: false, rolbypassrls: false, owner: false });
    const org = await makeOrganization(owner, "M04 personal");
    const a = await fixture(org),
      same = await fixture(org),
      foreign = await fixture(await makeOrganization(owner, "M04 foreign"));
    expect(await readAccountTwoFactor(runtime, a.scope)).toEqual({
      personal: false,
      mandatory: false,
      effective: false,
    });
    const original = await issued(await a.start(true));
    expect(await a.auth.findChallengeById(org, original.challengeId)).toBeNull(); // no login endpoint can see it
    await expect(a.confirm(original.challengeId, original.code)).rejects.toMatchObject({
      status: 400,
    }); // SMTP not committed
    await a.deliver(original.challengeId);
    await expect(a.confirm(original.challengeId, original.code, a.scope2)).rejects.toMatchObject({
      status: 400,
    });
    await expect(foreign.confirm(original.challengeId, original.code)).rejects.toMatchObject({
      status: 400,
    });
    await expect(same.confirm(original.challengeId, original.code)).rejects.toMatchObject({
      status: 400,
    });
    await expect(a.resend(original.challengeId)).rejects.toMatchObject({ status: 429 });
    await age(a.identity.appUserId);
    const fresh = await issued(await a.resend(original.challengeId));
    expect(fresh.code === original.code).toBe(false); // not print either code
    await a.deliver(fresh.challengeId);
    await expect(a.confirm(original.challengeId, original.code)).rejects.toMatchObject({
      status: 400,
    });
    expect(await a.confirm(fresh.challengeId, original.code)).toEqual({ status: "invalid" });
    expect(await a.confirm(fresh.challengeId, fresh.code)).toEqual({ status: "changed" });
    expect(await a.load()).toMatchObject({ personalTwoFactor: true, credentialVersion: 2 });
    for (const sess of [a.one, a.two])
      expect((await a.auth.findSessionByTokenHash(sess.tokenHash))?.revokedAt).not.toBeNull();
    await expect(a.confirm(fresh.challengeId, fresh.code)).rejects.toMatchObject({ status: 401 });
    await expect(a.auth.createSession(a.session())).rejects.toMatchObject({ status: 403 });
    await expect(a.auth.createSession(a.session(2))).rejects.toMatchObject({ status: 403 });
    const login = await a.auth.createSession(a.session(2, true));
    expect(login.revokedAt).toBeNull();
    for (const other of [same, foreign]) {
      expect(await other.load()).toMatchObject({ personalTwoFactor: false, credentialVersion: 1 });
      expect((await other.auth.findSessionByTokenHash(other.one.tokenHash))?.revokedAt).toBeNull();
    }
  });
  it("activation of mandatory policy immediately revokes every account on the link, invalidates pending disable, preserves preference and other link", async () => {
    const org = await makeOrganization(owner, "M04 required");
    const a = await fixture(org),
      bob = await fixture(org, "Bob", a.link),
      other = await fixture(org);
    const start = await issued(await a.start(true));
    await a.deliver(start.challengeId);
    expect(await a.confirm(start.challengeId, start.code)).toEqual({ status: "changed" });
    const logged = a.session(2, true);
    await a.auth.createSession(logged);
    const scope = { ...a.scope, sessionHash: logged.tokenHash };
    await age(a.identity.appUserId);
    const disabling = await issued(await a.start(false, scope));
    await confirmAccountTwoFactorDelivery(runtime, scope, disabling.challengeId);
    // Competing password-only session issuance is either refused or revoked by the policy transaction.
    const delayed = bob.session();
    await Promise.allSettled([bob.auth.createSession(delayed), mandatory(a, true)]);
    expect((await a.load())?.personalTwoFactor).toBe(true);
    expect((await bob.load())?.credentialVersion).toBe(2);
    expect((await a.auth.findSessionByTokenHash(logged.tokenHash))?.revokedAt).not.toBeNull();
    for (const sess of [bob.one, bob.two, delayed]) {
      const row = await bob.auth.findSessionByTokenHash(sess.tokenHash);
      expect(row === null || row.revokedAt !== null).toBe(true);
    }
    await expect(a.confirm(disabling.challengeId, disabling.code, scope)).rejects.toMatchObject({
      status: 401,
    });
    await expect(bob.auth.createSession(bob.session(2))).rejects.toMatchObject({ status: 403 });
    const login = bob.session(2, true);
    await bob.auth.createSession(login);
    const bscope = { ...bob.scope, sessionHash: login.tokenHash };
    expect(await readAccountTwoFactor(runtime, bscope)).toEqual({
      personal: false,
      mandatory: true,
      effective: true,
    });
    await expect(bob.start(true, bscope)).rejects.toMatchObject({ status: 403 });
    expect((await other.auth.findSessionByTokenHash(other.one.tokenHash))?.revokedAt).toBeNull();
    await mandatory(a, false);
    expect(await bob.auth.createSession(bob.session(2))).toMatchObject({ revokedAt: null });
    expect((await a.load())?.personalTwoFactor).toBe(true);
    await expect(a.auth.createSession(a.session(3))).rejects.toMatchObject({ status: 403 });
  });
  it("login resend supersedes old code and consumed challenge cannot be replayed", async () => {
    const a = await fixture(await makeOrganization(owner, "M04 login resend"));
    await mandatory(a, true);
    const first = await loginChallenge(a, 2);
    expect(await a.auth.consumeChallenge(first, first.codeHash)).toBeNull();
    await a.auth.confirmChallengeDelivery(first);
    await expect(loginChallenge(a, 2, first.id)).rejects.toMatchObject({ status: 429 });
    await age(a.identity.appUserId);
    const next = await loginChallenge(a, 2, first.id);
    await a.auth.confirmChallengeDelivery(next);
    expect(
      (await a.auth.findChallengeById(a.identity.organizationId, first.id))?.consumedAt,
    ).not.toBeNull();
    expect(await a.auth.consumeChallenge(first, first.codeHash)).toBeNull();
    expect((await a.auth.consumeChallenge(next, next.codeHash))?.id).toBe(next.id);
    expect(await a.auth.consumeChallenge(next, next.codeHash)).toBeNull();
    await expect(loginChallenge(a, 2, next.id)).rejects.toMatchObject({ status: 400 });
    await mandatory(a, false);
    await expect(loginChallenge(a, 2)).rejects.toMatchObject({ status: 403 });
  });
  it("limits survive concurrent nodes, expired/disabled/pending state, forced rollback preserves policy and session", async () => {
    const a = await fixture(await makeOrganization(owner, "M04 rollback"));
    const starts = await Promise.all(
      Array.from({ length: 5 }, () =>
        changeAccountTwoFactor(runtime, a.scope, {
          action: "start",
          enable: true,
          currentPassword: "wrong",
        }),
      ),
    );
    expect(starts.filter((s) => s.status === "incorrect")).toHaveLength(4);
    expect(starts.filter((s) => s.status === "limited")).toHaveLength(1);
    expect(await a.start(true)).toEqual({ status: "limited" });
    await owner.query(
      "UPDATE app_user_credentials SET password_change_locked_until=now()-interval '1 second' WHERE app_user_id=$1",
      [a.identity.appUserId],
    );
    const old = await issued(await a.start(true));
    await a.deliver(old.challengeId);
    await owner.query(
      "UPDATE app_user_auth_challenges SET expires_at=now()-interval '1 second' WHERE id=$1",
      [old.challengeId],
    );
    await expect(a.confirm(old.challengeId, old.code)).rejects.toMatchObject({ status: 400 });
    await age(a.identity.appUserId);
    const next = await issued(await a.start(true));
    await a.deliver(next.challengeId);
    await owner.query("UPDATE app_user_registrations SET active=false WHERE app_user_id=$1", [
      a.identity.appUserId,
    ]);
    await expect(a.confirm(next.challengeId, next.code)).rejects.toMatchObject({ status: 401 });
    await owner.query(
      "UPDATE app_user_registrations SET active=true,expires_at=now()-interval '1 second' WHERE app_user_id=$1",
      [a.identity.appUserId],
    );
    await expect(a.confirm(next.challengeId, next.code)).rejects.toMatchObject({ status: 401 });
    await owner.query("UPDATE app_user_registrations SET expires_at=NULL WHERE app_user_id=$1", [
      a.identity.appUserId,
    ]);
    await owner.query(`CREATE FUNCTION m04_fail_session_revoke() RETURNS trigger LANGUAGE plpgsql AS $$
       BEGIN RAISE EXCEPTION 'm04 rollback'; END $$;
       CREATE TRIGGER m04_fail_session_revoke BEFORE UPDATE OF revoked_at ON app_user_sessions
       FOR EACH ROW EXECUTE FUNCTION m04_fail_session_revoke()`);
    try {
      await expect(a.confirm(next.challengeId, next.code)).rejects.toThrow("m04 rollback");
      await expect(mandatory(a, true)).rejects.toThrow("m04 rollback");
    } finally {
      await owner.query(
        "DROP TRIGGER m04_fail_session_revoke ON app_user_sessions; DROP FUNCTION m04_fail_session_revoke()",
      );
    }
    expect(await a.load()).toMatchObject({ personalTwoFactor: false, credentialVersion: 1 });
    expect((await a.auth.findSessionByTokenHash(a.one.tokenHash))?.revokedAt).toBeNull();
    expect(await readAccountTwoFactor(runtime, a.scope)).toEqual({
      personal: false,
      mandatory: false,
      effective: false,
    });
    expect(await a.confirm(next.challengeId, next.code)).toEqual({ status: "changed" });
  });
  it("only one confirmation succeeds under concurrent attempts; five failed codes and rate-limited issues", async () => {
    const a = await fixture(await makeOrganization(owner, "M04 confirms"));
    let c = await issued(await a.start(true));
    await a.deliver(c.challengeId);
    const wrong = c.code === "000000" ? "111111" : "000000";
    const attempts = await Promise.all(
      Array.from({ length: 5 }, () => a.confirm(c.challengeId, wrong)),
    );
    expect(attempts.every((x) => x.status === "invalid")).toBe(true);
    await expect(a.confirm(c.challengeId, c.code)).rejects.toMatchObject({ status: 400 });
    for (let i = 0; i < 4; i++) {
      await age(a.identity.appUserId);
      c = await issued(await a.start(true));
      await a.deliver(c.challengeId);
    }
    await age(a.identity.appUserId);
    await expect(a.start(true)).rejects.toMatchObject({ status: 429 });
    const outcomes = await Promise.allSettled([
      a.confirm(c.challengeId, c.code),
      a.confirm(c.challengeId, c.code),
    ]);
    expect(
      outcomes.filter((x) => x.status === "fulfilled" && x.value.status === "changed"),
    ).toHaveLength(1);
    expect(outcomes.filter((x) => x.status === "rejected")).toHaveLength(1);
  });
});
