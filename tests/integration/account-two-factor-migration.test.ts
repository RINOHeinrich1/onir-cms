import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { Pool } from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import { makeOrganization, setupDb } from "./helpers/db";

let owner: Pool;
beforeAll(async () => {
  owner = await setupDb("0177_app_user_credential_version.sql");
});
afterAll(async () => {
  await owner?.end();
});
it("0178 defaults preferences off, revokes only already mandatory links with uncertain MFA proofs, retains hashes and pending email verification", async () => {
  const org = await makeOrganization(owner, "M04 migration");
  async function seed(mandatory: boolean, verified: boolean) {
    const link = (
      await owner.query<{ id: string }>(
        "INSERT INTO chat_links(organization_id,label,token_hash,type,identification_mode,surface,registration_two_factor_required) VALUES($1,'M04',$2,'standard','registered','page',$3) RETURNING id",
        [org, randomUUID(), mandatory],
      )
    ).rows[0]!.id;
    const email = "fixture@m04.example.test";
    const app = (
      await owner.query<{ id: string }>(
        "INSERT INTO app_users(nom,nature,email,organization_id,link_id) VALUES('Alice','physique',$1,$2,$3) RETURNING id",
        [email, org, link],
      )
    ).rows[0]!.id;
    await owner.query(
      "INSERT INTO app_user_credentials(app_user_id,organization_id,link_id,email_normalized,password_hash,email_verified_at) VALUES($1,$2,$3,$4,'fixture-hash',CASE WHEN $5::boolean THEN now() END)",
      [app, org, link, email, verified],
    );
    const session = verified
      ? (
          await owner.query<{ id: string }>(
            "INSERT INTO app_user_sessions(organization_id,app_user_id,link_id,token_hash,expires_at) VALUES($1,$2,$3,$4,now()+interval '1 hour') RETURNING id",
            [org, app, link, randomUUID()],
          )
        ).rows[0]!.id
      : null;
    const challenge = (
      await owner.query<{ id: string }>(
        "INSERT INTO app_user_auth_challenges(organization_id,app_user_id,link_id,purpose,email_normalized,code_hash,expires_at,credential_version) VALUES($1,$2,$3,$4,$5,$6,now()+interval '10 minutes',1) RETURNING id",
        [org, app, link, verified ? "login_two_factor" : "email_verification", email, randomUUID()],
      )
    ).rows[0]!.id;
    return { app, session, challenge };
  }
  const optional = await seed(false, true),
    mandatory = await seed(true, true),
    pending = await seed(true, false);
  await owner.query(
    await readFile(
      new URL(
        "../../src/infrastructure/db/migrations/0178_app_user_personal_two_factor.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  for (const [a, version] of [
    [optional, 1],
    [mandatory, 2],
    [pending, 1],
  ] as const) {
    expect(
      (
        await owner.query(
          "SELECT password_hash,credential_version,personal_two_factor FROM app_user_credentials WHERE app_user_id=$1",
          [a.app],
        )
      ).rows[0],
    ).toMatchObject({
      password_hash: "fixture-hash",
      credential_version: version,
      personal_two_factor: false,
    });
    const row = (
      await owner.query("SELECT consumed_at FROM app_user_auth_challenges WHERE id=$1", [
        a.challenge,
      ])
    ).rows[0];
    expect(row.consumed_at !== null).toBe(a === mandatory);
    if (a.session)
      expect(
        (await owner.query("SELECT revoked_at FROM app_user_sessions WHERE id=$1", [a.session]))
          .rows[0].revoked_at !== null,
      ).toBe(a === mandatory);
  }
});
