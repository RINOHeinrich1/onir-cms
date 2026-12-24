import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import { withFicheAccess } from "@/application/fiche-access-context";
import { updateFiche } from "@/application/use-cases/fiche/manage-fiches";
import { pgFicheCollecteRepository } from "@/infrastructure/db/fiche-collecte-repository";
import { pgFicheRepository } from "@/infrastructure/db/fiche-repository";
import { makeOrganization, setupDb, testDatabaseUrl } from "./helpers/db";

let owner: Pool;
let runtime: Pool;
const previousFlag = process.env.ONIR_FICHE_OWNERSHIP;
beforeAll(async () => {
  process.env.ONIR_FICHE_OWNERSHIP = "true";
  owner = await setupDb();
  runtime = new Pool({ connectionString: testDatabaseUrl(), options: "-c role=onir_app" });
});
afterAll(async () => {
  await runtime?.end();
  await owner?.end();
  if (previousFlag === undefined) delete process.env.ONIR_FICHE_OWNERSHIP;
  else process.env.ONIR_FICHE_OWNERSHIP = previousFlag;
});
async function id(sql: string, values: unknown[]): Promise<string> {
  const row = (await owner.query<{ id: string }>(sql, values)).rows[0];
  if (!row) throw new Error("Missing fixture id");
  return row.id;
}
it("répare la définition d'une commande privée dans la transaction d'édition sans changer son propriétaire", async () => {
  const org = await makeOrganization(owner, "Snapshot repair");
  const link = await id(
    "INSERT INTO chat_links(organization_id,token_hash,type,label,identification_mode) VALUES($1,$2,'standard','Snapshot','registered') RETURNING id",
    [org, randomUUID()],
  );
  const model = await id(
    `INSERT INTO fiche_collectes(organization_id,key,label,fields,ownership_policy) VALUES($1,'snapshot-orders','Commandes',$2::jsonb,'owner') RETURNING id`,
    [
      org,
      JSON.stringify([
        { name: "article", label: "Article", type: "text", required: true },
        { name: "montant", label: "Montant", type: "number", required: true },
      ]),
    ],
  );
  const alice = await id(
    "INSERT INTO app_users(nom,nature,email,organization_id,link_id) VALUES('Alice','physique',$1,$2,$3) RETURNING id",
    [`alice-${randomUUID()}@example.test`, org, link],
  );
  await owner.query(
    "INSERT INTO app_user_registrations(organization_id,app_user_id,link_id,active) VALUES($1,$2,$3,true)",
    [org, alice, link],
  );
  const fiches = pgFicheRepository(runtime);
  const original = { article: "chaussures", montant: 100 };
  const fiche = await withFicheAccess(
    { kind: "registered", organizationId: org, linkId: link, appUserId: alice },
    () =>
      fiches.create(org, {
        conversationId: null,
        appUserId: null,
        createdBy: null,
        ficheCollecteId: model,
        ficheKey: "snapshot-orders",
        scopeMode: "global",
        data: original,
      }),
  );
  const deps = {
    fiches,
    ficheCollectes: pgFicheCollecteRepository(runtime, { bypassCache: true }),
  };
  const actor = {
    id: randomUUID(),
    role: "admin" as const,
    organizationId: org,
    isSuperAdmin: false,
  };
  const read = async () =>
    (
      await owner.query(
        "SELECT definition,data,app_user_id,owner_link_id,fiche_collecte_id,scope_mode FROM fiches WHERE id=$1",
        [fiche.id],
      )
    ).rows[0];
  const before = await read();
  expect(before.definition).toBeNull();
  expect(before.app_user_id).toBe(alice);
  expect(before.owner_link_id).toBe(link);
  await expect(updateFiche(deps, actor, fiche.id, { data: { article: "" } })).rejects.toThrow(
    "Article",
  );
  expect(await read()).toEqual(before);
  const changed = await updateFiche(deps, actor, fiche.id, {
    data: { article: "sac", montant: 120 },
  });
  const after = await read();
  expect(after).toMatchObject({
    definition: { key: "snapshot-orders", sourceFicheId: model, sourceVersion: 1 },
    data: { article: "sac", montant: 120 },
    app_user_id: alice,
    owner_link_id: link,
    fiche_collecte_id: model,
    scope_mode: "global",
  });
  expect(changed.definition).toEqual(after.definition);
  const repaired = changed.definition;
  if (!repaired) throw new Error("Snapshot not repaired");
  await expect(
    withFicheAccess({ kind: "backoffice", organizationId: org }, () =>
      fiches.update(org, fiche.id, {
        data: original,
        recoverDefinition: { definition: repaired, expectedData: original, expectedModelId: model },
      }),
    ),
  ).rejects.toMatchObject({ status: 409 });
  expect(await read()).toEqual(after);
});
