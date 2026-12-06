import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { TemplateDefinition } from "@/domain/entities/chat-template";
import { pgFicheRepository } from "@/infrastructure/db/fiche-repository";
import {
  pgTemplateFicheBindingRepository,
  pgTemplateFicheReader,
} from "@/infrastructure/db/template-fiche-data-repository";
import { makeOrganization, makeUser, setupDb } from "./helpers/db";

let pool: Pool;
let org: string;
let otherOrg: string;
let link: string;
let otherLink: string;
let foreignLink: string;
let model: string;
let foreignModel: string;
let version: string;
const definition: TemplateDefinition = {
  key: "ouvrages-test",
  label: "Ouvrages",
  fields: [{ name: "titre", label: "Titre", type: "text", required: true }],
  description: "",
  systemPrompt: "",
  renderTemplate: "",
};
async function createLink(organizationId: string, hash: string): Promise<string> {
  const { rows } = await pool.query<{
    id: string;
  }>(
    `INSERT INTO chat_links (organization_id, token_hash, type) VALUES ($1, $2, 'standard') RETURNING id`,
    [organizationId, hash],
  );
  if (!rows[0]) throw new Error("Lien absent");
  return rows[0].id;
}
async function createModel(organizationId: string): Promise<string> {
  const { rows } = await pool.query<{
    id: string;
  }>(
    `INSERT INTO fiche_collectes (organization_id, key, label, fields) VALUES ($1, $2, $3, $4::jsonb) RETURNING id`,
    [organizationId, definition.key, definition.label, JSON.stringify(definition.fields)],
  );
  if (!rows[0]) throw new Error("Modèle absent");
  return rows[0].id;
}
beforeAll(async () => {
  pool = await setupDb();
  org = await makeOrganization(pool, "Template fiches A");
  otherOrg = await makeOrganization(pool, "Template fiches B");
  link = await createLink(org, "tf-link-a");
  otherLink = await createLink(org, "tf-link-b");
  foreignLink = await createLink(otherOrg, "tf-link-c");
  model = await createModel(org);
  foreignModel = await createModel(otherOrg);
  const t = await pool.query<{
    id: string;
  }>(
    `INSERT INTO visual_templates (key, name) VALUES ('fiche-runtime-test', 'Fiches') RETURNING id`,
  );
  const template = t.rows[0]?.id;
  if (!template) throw new Error("Template absent");
  const v = await pool.query<{
    id: string;
  }>(
    `INSERT INTO visual_template_versions (template_id, version, host_protocol, trust_level, mode, manifest, entry, integrity) VALUES ($1, '1.0.0', 'onirtech.template-host.v1', 'official', 'web-component', '{}', 'index.js', 'sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=') RETURNING id`,
    [template],
  );
  version = v.rows[0]?.id ?? "";
  await pool.query(
    `INSERT INTO organization_visual_templates (organization_id, template_id) VALUES ($1, $2)`,
    [org, template],
  );
  await pool.query(
    `INSERT INTO chat_link_channels (link_id, channel, visual_template_id, visual_template_version, enabled, identification_mode) VALUES ($1, 'page', $2, '1.0.0', true, 'anonymous') ON CONFLICT (link_id, channel) DO UPDATE SET visual_template_id = excluded.visual_template_id, visual_template_version = excluded.visual_template_version, enabled = true`,
    [link, template],
  );
});
afterAll(async () => {
  if (pool) await pool.end();
});
describe("ADR 0161 : stockage et lecture bornée", () => {
  it("filtre avant limit+1 et partage exactement la portée historique", async () => {
    const repo = pgFicheRepository(pool);
    async function create(
      title: string,
      scopeMode: "inherit" | "global" | "restricted" | "none",
      chatLinkIds: string[] = [],
      organizationId = org,
      modelId = model,
    ) {
      return repo.create(organizationId, {
        conversationId: null,
        prospectId: null,
        createdBy: null,
        ficheCollecteId: modelId,
        definition,
        data: { titre: title },
        scopeMode,
        chatLinkIds,
      });
    }
    await create("masqué", "none");
    await create("autre lien", "restricted", [otherLink]);
    const archive = await create("archive", "global");
    await repo.setArchivee(org, archive.id, true);
    await create("global", "global");
    await create("hérité", "inherit");
    await create("restreint", "restricted", [link]);
    await create("autre organisation", "global", [], otherOrg, foreignModel);
    const input = { organizationId: org, linkId: link, modelId: model, modelVersion: 1, limit: 2 };
    const reader = pgTemplateFicheReader(pool);
    const historical = await repo.listForModelRuntime?.(org, link, definition.key, null);
    expect(historical?.length).toBe(3);
    expect((await reader.list(input)).map((r) => r.id)).toEqual(
      historical?.slice(0, 2).map((r) => r.id),
    );
    expect((await reader.list({ ...input, limit: 4 })).map((r) => r.id)).toEqual(
      historical?.map((r) => r.id),
    );
    expect(
      (
        await reader.list({
          ...input,
          limit: 1,
          conditions: [{ field: "titre", operator: "eq", value: "restreint" }],
        })
      ).map((r) => r.data.titre),
    ).toEqual(["restreint"]);
    await expect(reader.list({ ...input, linkId: foreignLink })).rejects.toMatchObject({
      code: "DATA_UNAUTHORIZED",
    });
    await expect(reader.list({ ...input, modelId: foreignModel })).rejects.toMatchObject({
      code: "DATA_UNAUTHORIZED",
    });
    await expect(reader.list({ ...input, modelVersion: 99 })).rejects.toMatchObject({
      code: "DATA_CONTRACT_INVALID",
    });
  });
  it("publie avec compare-and-swap sans recréer une configuration disparue", async () => {
    const repo = pgTemplateFicheBindingRepository(pool);
    const actorId = await makeUser(pool, "template-revision@example.test");
    const scope = {
      organizationId: org,
      templateVersionId: version,
      contractKey: "revision_test",
      linkId: null,
      surface: null,
    } as const;
    const input = {
      scope,
      mode: "disabled" as const,
      modelId: null,
      modelVersion: null,
      mapping: null,
      maxRows: null,
      actorId,
    };
    await expect(repo.upsert({ ...input, expectedRevision: 2 })).rejects.toThrow(
      "TEMPLATE_FICHE_REVISION_CONFLICT",
    );
    expect((await repo.upsert({ ...input, expectedRevision: 0 })).revision).toBe(1);
    await expect(repo.upsert({ ...input, expectedRevision: 0 })).rejects.toThrow(
      "TEMPLATE_FICHE_REVISION_CONFLICT",
    );
    expect((await repo.upsert({ ...input, expectedRevision: 1 })).revision).toBe(2);
    await expect(repo.upsert({ ...input, expectedRevision: 1 })).rejects.toThrow(
      "TEMPLATE_FICHE_REVISION_CONFLICT",
    );
  });
  it("interdit un binding inter-tenant et distingue défaut, surcharge et surface", async () => {
    const repo = pgTemplateFicheBindingRepository(pool);
    const scope = {
      organizationId: org,
      templateVersionId: version,
      contractKey: "library",
      linkId: null,
      surface: null,
    } as const;
    const sql = `INSERT INTO template_fiche_data_bindings (organization_id, template_version_id, contract_key, mode, model_id, model_version, mapping, max_rows) VALUES ($1, $2, 'library', 'fiche_model', $3, 1, '{}', 1)`;
    // Fixture purement persistence ; validation du mapping à la publication dans C.
    await expect(pool.query(sql, [org, version, foreignModel])).rejects.toThrow();
    await pool.query(sql, [org, version, model]);
    await expect(pool.query(sql, [org, version, model])).rejects.toThrow();
    expect(await repo.findPublished(scope)).toMatchObject({
      mode: "fiche_model",
      modelId: model,
      revision: 1,
    });
    await pool.query(
      `INSERT INTO template_fiche_data_bindings (organization_id, template_version_id, contract_key, chat_link_id, surface, mode) VALUES ($1, $2, 'library', $3, 'page', 'disabled')`,
      [org, version, link],
    );
    expect(await repo.findPublished({ ...scope, linkId: link, surface: "page" })).toMatchObject({
      mode: "disabled",
    });
    expect(await repo.findPublished({ ...scope, linkId: link, surface: "widget" })).toBeNull();
    await expect(
      pool.query(
        `INSERT INTO template_fiche_data_bindings (organization_id, template_version_id, contract_key, chat_link_id, surface, mode) VALUES ($1, $2, 'library', $3, 'page', 'disabled')`,
        [org, version, foreignLink],
      ),
    ).rejects.toThrow();
    await expect(
      pool.query(`DELETE FROM fiche_collectes WHERE id = $1`, [model]),
    ).rejects.toThrow();
    await pool.query(
      `DELETE FROM organization_visual_templates WHERE organization_id = $1 AND template_id = (SELECT template_id FROM visual_template_versions WHERE id = $2)`,
      [org, version],
    );
    await expect(repo.findPublished(scope)).rejects.toMatchObject({ code: "DATA_UNAUTHORIZED" });
  });
});
