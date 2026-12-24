import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pgConversationRepository } from "@/infrastructure/db/conversation-repository";
import { makeOrganization, setupDb } from "./helpers/db";

let owner: Pool;
beforeAll(async () => {
  owner = await setupDb();
});
afterAll(async () => {
  await owner.end();
});

describe("conversation registered — repository PostgreSQL", () => {
  it("relit identification_mode=registered depuis la base", async () => {
    const org = await makeOrganization(owner, `M08 modes ${Date.now()}`);
    const link = await owner.query<{ id: string }>(
      "INSERT INTO chat_links(organization_id,label,token_hash,type,identification_mode,surface) VALUES($1,'M08',$2,'standard','registered','page') RETURNING id",
      [org, `m08-${Date.now()}`],
    );
    const linkId = link.rows[0]!.id;
    const conv = await owner.query<{ id: string }>(
      "INSERT INTO conversations(organization_id,link_id,channel,statut,identification_mode,access_mode) VALUES($1,$2,'page','en_cours','registered','public') RETURNING id",
      [org, linkId],
    );
    const found = await pgConversationRepository(owner).findByIdPublic(conv.rows[0]!.id);
    expect(found?.identificationMode).toBe("registered");
    expect(found?.accessMode).toBe("public");
  });
});
