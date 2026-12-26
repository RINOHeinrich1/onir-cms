import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { accessAccountProfile } from "@/infrastructure/db/account-profile-repository";
import { makeOrganization, setupDb, testDatabaseUrl } from "./helpers/db";

let owner: Pool;
let runtime: Pool;
beforeAll(async () => {
  owner = await setupDb();
  runtime = new Pool({ connectionString: testDatabaseUrl(), options: "-c role=onir_app", max: 4 });
});
afterAll(async () => {
  await runtime?.end();
  await owner?.end();
});

async function fixture(organizationId: string, model = true) {
  const linkHash = randomUUID();
  const linkId = (
    await owner.query<{ id: string }>(
      "INSERT INTO chat_links(organization_id,label,token_hash,type,identification_mode,surface) VALUES($1,'M02',$2,'standard','registered','page') RETURNING id",
      [organizationId, linkHash],
    )
  ).rows[0]!.id;
  await owner.query(
    "INSERT INTO chat_link_channels(link_id,channel,enabled,identification_mode) VALUES($1,'page',true,'registered') ON CONFLICT(link_id,channel) DO UPDATE SET enabled=true,identification_mode='registered'",
    [linkId],
  );
  const fields = [
    { name: "alias", label: "Alias", type: "text", required: true },
    { name: "n", label: "N", type: "integer", required: true },
  ];
  let modelId: string | null = null;
  if (model) {
    modelId = (
      await owner.query<{ id: string }>(
        "INSERT INTO fiche_collectes(organization_id,key,label,fields) VALUES($1,$2,'M02',$3::jsonb) RETURNING id",
        [organizationId, "m02-" + randomUUID(), JSON.stringify(fields)],
      )
    ).rows[0]!.id;
    await owner.query("UPDATE chat_links SET profile_model_id=$1 WHERE id=$2", [modelId, linkId]);
  }
  async function person(name: string) {
    const email = name.toLowerCase() + "@m02.example.test";
    const id = (
      await owner.query<{ id: string }>(
        "INSERT INTO app_users(nom,nature,email,organization_id,link_id,profile_model_id,profile_model_version,profile_data) VALUES($1,'physique',$2,$3,$4,$5,$6,$7::jsonb) RETURNING id",
        [
          name,
          email,
          organizationId,
          linkId,
          modelId,
          model ? 1 : null,
          JSON.stringify(model ? { alias: name, n: 0, history: false } : {}),
        ],
      )
    ).rows[0]!.id;
    await owner.query(
      "INSERT INTO app_user_registrations(organization_id,app_user_id,link_id,active) VALUES($1,$2,$3,true)",
      [organizationId, id, linkId],
    );
    await owner.query(
      "INSERT INTO app_user_credentials(app_user_id,organization_id,link_id,email_normalized,password_hash,email_verified_at) VALUES($1,$2,$3,$4,'fixture',now())",
      [id, organizationId, linkId, email],
    );
    const sessionHash = randomUUID();
    await owner.query(
      "INSERT INTO app_user_sessions(organization_id,link_id,app_user_id,token_hash,expires_at) VALUES($1,$2,$3,$4,now()+interval '1 hour')",
      [organizationId, linkId, id, sessionHash],
    );
    return { id, scope: { organizationId, linkId, linkHash, sessionHash } };
  }
  return { modelId, fields, alice: await person("Alice"), bob: await person("Bob") };
}

describe("M02 — profil PostgreSQL avec rôle applicatif", () => {
  it("scope strict, conflit concurrent, modèle modifié, révocation et aucune écriture sur Bob", async () => {
    const role = (
      await runtime.query(
        "SELECT current_user AS role,rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user",
      )
    ).rows[0];
    expect(role).toMatchObject({ role: "onir_app", rolsuper: false, rolbypassrls: false });
    const org = await makeOrganization(owner, "M02 A");
    const f = await fixture(org);
    const other = await fixture(org, false);
    const foreign = await fixture(await makeOrganization(owner, "M02 B"));
    const a = await accessAccountProfile(runtime, f.alice.scope);
    expect(a.nom).toBe("Alice");
    expect((await accessAccountProfile(runtime, f.bob.scope)).nom).toBe("Bob");
    for (const scope of [other.alice.scope, foreign.alice.scope]) {
      await expect(
        accessAccountProfile(runtime, { ...scope, sessionHash: f.alice.scope.sessionHash }),
      ).rejects.toMatchObject({ status: 401 });
    }
    const outcomes = await Promise.allSettled([
      accessAccountProfile(runtime, f.alice.scope, { revision: a.revision, prenom: "First" }),
      accessAccountProfile(runtime, f.alice.scope, { revision: a.revision, prenom: "Second" }),
    ]);
    expect(outcomes.filter((v) => v.status === "fulfilled")).toHaveLength(1);
    const rejected = outcomes.find((v) => v.status === "rejected");
    expect(rejected).toMatchObject({ status: "rejected", reason: { status: 409 } });
    const current = await accessAccountProfile(runtime, f.alice.scope);
    await owner.query("UPDATE fiche_collectes SET version=2,fields=$1::jsonb WHERE id=$2", [
      JSON.stringify([...f.fields, { name: "city", label: "Ville", type: "text", required: true }]),
      f.modelId,
    ]);
    await expect(
      accessAccountProfile(runtime, f.alice.scope, { revision: current.revision }),
    ).rejects.toMatchObject({ status: 409 });
    const fresh = await accessAccountProfile(runtime, f.alice.scope);
    await expect(
      accessAccountProfile(runtime, f.alice.scope, {
        revision: fresh.revision,
        profileData: { alias: "X" },
      }),
    ).rejects.toMatchObject({ status: 400 });
    await accessAccountProfile(runtime, f.alice.scope, {
      revision: fresh.revision,
      profileData: { city: "Antananarivo" },
    });
    const stored = (
      await owner.query("SELECT profile_data,profile_model_version FROM app_users WHERE id=$1", [
        f.alice.id,
      ])
    ).rows[0];
    expect(stored).toMatchObject({
      profile_model_version: 2,
      profile_data: { history: false, n: 0, city: "Antananarivo" },
    });
    expect((await accessAccountProfile(runtime, f.bob.scope)).prenom).toBe("");
    const legacy = await accessAccountProfile(runtime, other.alice.scope);
    expect(legacy.fields).toEqual([]);
    await accessAccountProfile(runtime, other.alice.scope, {
      revision: legacy.revision,
      prenom: "Legacy",
    });
    await owner.query("UPDATE app_user_sessions SET revoked_at=now() WHERE token_hash=$1", [
      f.alice.scope.sessionHash,
    ]);
    await expect(accessAccountProfile(runtime, f.alice.scope)).rejects.toMatchObject({
      status: 401,
    });
    await owner.query(
      "UPDATE app_user_registrations SET expires_at=now()-interval '1 minute' WHERE app_user_id=$1",
      [f.bob.id],
    );
    await expect(accessAccountProfile(runtime, f.bob.scope)).rejects.toMatchObject({ status: 401 });
  });
});
