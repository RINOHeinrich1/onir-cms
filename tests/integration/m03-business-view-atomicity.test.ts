import { Pool as PgPool, type Pool, type QueryResultRow } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

let currentActor = {
  id: "00000000-0000-4000-8000-000000000001",
  role: "admin",
  organizationId: "",
  isSuperAdmin: false,
};

vi.mock("@/app/api/_lib/require-user", () => ({
  requireRole: async () => currentActor,
}));

import { POST as REVALIDATE } from "@/app/api/business-views/[id]/attachments/[attachmentId]/revalidate/route";
import { DELETE, PATCH } from "@/app/api/business-views/[id]/attachments/[attachmentId]/route";
import { POST as PROMOTE } from "@/app/api/business-views/[id]/parameter-defaults/promote/route";
import {
  type BusinessViewParameterDefinition,
  computeParameterContractHashes,
} from "@/domain/business-views/parameter-contract";
import { getPool } from "@/infrastructure/db/pool";
import { withTenantTransaction } from "@/infrastructure/db/tenant-transaction";
import { makeOrganization, setupDb } from "./helpers/db";

let owner: Pool;
let runtimeUrl: string;
const paramDef: BusinessViewParameterDefinition = {
  name: "seuil",
  type: "integer",
  allowedSources: ["runtime"],
  nullable: false,
  required: false,
  min: 1,
  max: 10,
};
const plan = {
  dslVersion: 1,
  kind: "plan",
  testVariables: { seuil: 4 },
  plan: {
    source: { modelId: "mdl" },
    select: [
      {
        alias: "total",
        expr: { kind: "metric", op: "count", modelId: "mdl", field: "id", alias: "total" },
      },
    ],
    metrics: [{ alias: "total", op: "count", modelId: "mdl", field: "id" }],
    parameters: [paramDef],
  },
};

beforeAll(async () => {
  owner = await setupDb();
  await owner.query("ALTER ROLE onir_app LOGIN PASSWORD 'runtime_test'");
  const parsed = new URL(process.env.TEST_DATABASE_URL ?? "");
  parsed.username = "onir_app";
  parsed.password = "runtime_test";
  runtimeUrl = parsed.toString();
  process.env.DATABASE_URL = runtimeUrl;
});

afterAll(async () => {
  await getPool().end();
  await owner.end();
});

beforeEach(() => {
  currentActor = {
    id: "00000000-0000-4000-8000-000000000001",
    role: "admin",
    organizationId: "",
    isSuperAdmin: false,
  };
});

async function one<T extends QueryResultRow = QueryResultRow>(
  sql: string,
  values: unknown[] = [],
): Promise<T> {
  const result = await owner.query<T>(sql, values);
  const row = result.rows[0];
  if (!row) throw new Error("Ligne de fixture absente");
  return row;
}

async function fixture() {
  const org = await makeOrganization(owner, `Org ${Math.random().toString(36).slice(2)}`);
  const link = await one<{ id: string }>(
    "INSERT INTO chat_links (organization_id, token_hash, type) VALUES ($1,$2,'standard') RETURNING id",
    [org, `hash-${Math.random().toString(36).slice(2)}`],
  );
  const hashes = computeParameterContractHashes([paramDef], { seuil: 4 });
  const view = await one<{ id: string }>(
    `INSERT INTO business_views
      (organization_id, title, question, plan, compiled_sql, plan_hash, sql_hash, compiler_version,
       parameter_contract_version, parameter_contract_hash, parameter_semantic_hash, runtime_defaults)
     VALUES ($1,'Vue','Question',$2::jsonb,'SELECT 1','ph','sh','v',2,$3,$4,'{"seuil":4}'::jsonb)
     RETURNING id`,
    [org, JSON.stringify(plan), hashes.contractHash, hashes.semanticHash],
  );
  for (const [version, hash, semantic] of [
    [1, "h1", "s1"],
    [2, hashes.contractHash, hashes.semanticHash],
  ] as const) {
    await owner.query(
      `INSERT INTO business_view_parameter_contracts
        (business_view_id, organization_id, version, contract, contract_hash, semantic_hash, compatibility_status)
       VALUES ($1,$2,$3,$4::jsonb,$5,$6,'compatible')`,
      [
        view.id,
        org,
        version,
        JSON.stringify({ definitions: [paramDef], runtimeDefaults: { seuil: 4 }, planHash: "ph" }),
        hash,
        semantic,
      ],
    );
  }
  const attachment = await one<{ id: string; updated_at: Date }>(
    `INSERT INTO business_view_attachments
      (organization_id, business_view_id, chat_link_id, enabled, surfaces, parameter_bindings,
       runtime_defaults, exposed_columns, cache_ttl_seconds, validated_contract_version,
       validated_contract_hash, validated_semantic_hash)
     VALUES ($1,$2,$3,true,'{page}','[{"parameter":"seuil","source":"runtime"}]'::jsonb,
             '{"seuil":4}'::jsonb,'["total"]'::jsonb,60,1,'h1','s1')
     RETURNING id, updated_at`,
    [org, view.id, link.id],
  );
  currentActor = { ...currentActor, organizationId: org };
  return {
    org,
    linkId: link.id,
    viewId: view.id,
    attachmentId: attachment.id,
    updatedAt: new Date(attachment.updated_at).toISOString(),
    h2: hashes.contractHash,
  };
}

function ctx(id: string, attachmentId: string) {
  return { params: Promise.resolve({ id, attachmentId }) };
}
function req(method: string, body?: unknown) {
  return new Request("http://localhost/test", {
    method,
    headers: { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

describe("M03 — atomicité et concurrence des vues métier", () => {
  it("revalidation réussie : empreintes et audit cohérents", async () => {
    const f = await fixture();
    const response = await REVALIDATE(req("POST"), ctx(f.viewId, f.attachmentId));
    expect(response.status).toBe(200);
    const row = await one<{ validated_contract_version: number; validated_contract_hash: string }>(
      "SELECT validated_contract_version, validated_contract_hash FROM business_view_attachments WHERE id=$1",
      [f.attachmentId],
    );
    expect(row).toMatchObject({ validated_contract_version: 2, validated_contract_hash: f.h2 });
    expect(
      (
        await one<{ count: string }>(
          "SELECT count(*) FROM runtime_business_view_audits WHERE attachment_id=$1 AND event_type='revalidated'",
          [f.attachmentId],
        )
      ).count,
    ).toBe("1");
  });

  it("échec de l'audit de revalidation : état initial préservé", async () => {
    const f = await fixture();
    await owner.query(`
      CREATE OR REPLACE FUNCTION fail_m03_audit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.event_type = 'revalidated' THEN RAISE EXCEPTION 'audit failure'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER m03_fail_audit BEFORE INSERT ON runtime_business_view_audits
      FOR EACH ROW EXECUTE FUNCTION fail_m03_audit();
    `);
    try {
      const response = await REVALIDATE(req("POST"), ctx(f.viewId, f.attachmentId));
      expect(response.status).toBe(500);
      const row = await one<{ validated_contract_version: number }>(
        "SELECT validated_contract_version FROM business_view_attachments WHERE id=$1",
        [f.attachmentId],
      );
      expect(row.validated_contract_version).toBe(1);
      expect(
        (
          await one<{ count: string }>(
            "SELECT count(*) FROM runtime_business_view_audits WHERE attachment_id=$1 AND event_type='revalidated'",
            [f.attachmentId],
          )
        ).count,
      ).toBe("0");
    } finally {
      await owner.query(
        "DROP TRIGGER IF EXISTS m03_fail_audit ON runtime_business_view_audits; DROP FUNCTION IF EXISTS fail_m03_audit();",
      );
    }
  });

  it("échec de mise à jour : aucun audit de réussite", async () => {
    const f = await fixture();
    await owner.query(`
      CREATE OR REPLACE FUNCTION fail_m03_update() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'update failure'; END $$;
      CREATE TRIGGER m03_fail_update BEFORE UPDATE ON business_view_attachments
      FOR EACH ROW EXECUTE FUNCTION fail_m03_update();
    `);
    try {
      const response = await REVALIDATE(req("POST"), ctx(f.viewId, f.attachmentId));
      expect(response.status).toBe(500);
      expect(
        (
          await one<{ count: string }>(
            "SELECT count(*) FROM runtime_business_view_audits WHERE attachment_id=$1 AND event_type='revalidated'",
            [f.attachmentId],
          )
        ).count,
      ).toBe("0");
    } finally {
      await owner.query(
        "DROP TRIGGER IF EXISTS m03_fail_update ON business_view_attachments; DROP FUNCTION IF EXISTS fail_m03_update();",
      );
    }
  });

  it("PATCH et revalidation concurrents : aucune modification perdue", async () => {
    const f = await fixture();
    const [patch, revalidate] = await Promise.all([
      PATCH(
        req("PATCH", { cacheTtlSeconds: 30, expectedUpdatedAt: f.updatedAt }),
        ctx(f.viewId, f.attachmentId),
      ),
      REVALIDATE(req("POST"), ctx(f.viewId, f.attachmentId)),
    ]);
    expect(revalidate.status).toBe(200);
    expect([200, 409]).toContain(patch.status);
    const row = await one<{ cache_ttl_seconds: number; validated_contract_version: number }>(
      "SELECT cache_ttl_seconds, validated_contract_version FROM business_view_attachments WHERE id=$1",
      [f.attachmentId],
    );
    expect(row.validated_contract_version).toBe(2);
    expect(row.cache_ttl_seconds).toBe(patch.status === 200 ? 30 : 60);
  });

  it("suppression concurrente : aucune recréation ni réactivation involontaire", async () => {
    const f = await fixture();
    const del = await DELETE(req("DELETE"), ctx(f.viewId, f.attachmentId));
    expect(del.status).toBe(200);
    const patch = await PATCH(
      req("PATCH", { cacheTtlSeconds: 30, expectedUpdatedAt: f.updatedAt }),
      ctx(f.viewId, f.attachmentId),
    );
    expect(patch.status).toBe(409);
    const rev = await REVALIDATE(req("POST"), ctx(f.viewId, f.attachmentId));
    expect(rev.status).toBe(200);
    const row = await one<{ enabled: boolean; validated_contract_version: number }>(
      "SELECT enabled, validated_contract_version FROM business_view_attachments WHERE id=$1",
      [f.attachmentId],
    );
    expect(row).toMatchObject({ enabled: false, validated_contract_version: 2 });
  });

  it("promotions concurrentes et sans changement : pas de version dupliquée ni audit abusif", async () => {
    const f = await fixture();
    const unchanged = await PROMOTE(req("POST", { defaults: { seuil: 4 } }), {
      params: Promise.resolve({ id: f.viewId }),
    });
    expect(unchanged.status).toBe(200);
    const unchangedBody = (await unchanged.json()) as {
      published?: { changed?: boolean; version?: number };
    };
    expect(unchangedBody.published?.changed).toBe(false);
    expect(unchangedBody.published?.version).toBe(2);
    const [a, b] = await Promise.all([
      PROMOTE(req("POST", { defaults: { seuil: 5 } }), {
        params: Promise.resolve({ id: f.viewId }),
      }),
      PROMOTE(req("POST", { defaults: { seuil: 6 } }), {
        params: Promise.resolve({ id: f.viewId }),
      }),
    ]);
    const statuses = [a.status, b.status].sort();
    expect(statuses[0]).toBe(200);
    expect(statuses[1]).not.toBe(200);
    expect(
      (
        await one<{ count: string }>(
          "SELECT count(*) FROM business_view_parameter_contracts WHERE business_view_id=$1 AND version=3",
          [f.viewId],
        )
      ).count,
    ).toBe("1");
    const audits = await owner.query<{ parameters_masked: unknown }>(
      "SELECT parameters_masked FROM runtime_business_view_audits WHERE business_view_id=$1 AND event_type='parameter.default.promoted'",
      [f.viewId],
    );
    expect(audits.rows).toHaveLength(1);
    expect(JSON.stringify(audits.rows[0]?.parameters_masked)).toContain("[REDACTED]");
    expect(JSON.stringify(audits.rows[0]?.parameters_masked)).not.toMatch(/"seuil":\s*[56]/);
  });

  it("publication et revalidation concurrentes : aucun état faussement validé", async () => {
    const f = await fixture();
    const [promote, revalidate] = await Promise.all([
      PROMOTE(req("POST", { defaults: { seuil: 5 } }), {
        params: Promise.resolve({ id: f.viewId }),
      }),
      REVALIDATE(req("POST"), ctx(f.viewId, f.attachmentId)),
    ]);
    expect(promote.status).toBe(200);
    expect(revalidate.status).toBe(200);
    const view = await one<{ parameter_contract_version: number }>(
      "SELECT parameter_contract_version FROM business_views WHERE id=$1",
      [f.viewId],
    );
    const attachment = await one<{
      validated_contract_version: number;
      validated_contract_hash: string;
      validated_semantic_hash: string;
    }>(
      "SELECT validated_contract_version, validated_contract_hash, validated_semantic_hash FROM business_view_attachments WHERE id=$1",
      [f.attachmentId],
    );
    expect(attachment.validated_contract_version).toBeLessThanOrEqual(
      view.parameter_contract_version,
    );
    const snapshot = await one<{ count: string }>(
      `SELECT count(*) FROM business_view_parameter_contracts
       WHERE business_view_id=$1 AND version=$2 AND contract_hash=$3 AND semantic_hash=$4`,
      [
        f.viewId,
        attachment.validated_contract_version,
        attachment.validated_contract_hash,
        attachment.validated_semantic_hash,
      ],
    );
    expect(snapshot.count).toBe("1");
    const audit = await one<{ parameters_masked: unknown }>(
      "SELECT parameters_masked FROM runtime_business_view_audits WHERE attachment_id=$1 AND event_type='revalidated'",
      [f.attachmentId],
    );
    expect(audit.parameters_masked).toEqual({});
  });

  it("échec forcé de publication ou d'audit de promotion : rollback complet", async () => {
    const f = await fixture();
    await owner.query(`
      CREATE OR REPLACE FUNCTION fail_m03_contract() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'contract failure'; END $$;
      CREATE TRIGGER m03_fail_contract BEFORE INSERT ON business_view_parameter_contracts
      FOR EACH ROW EXECUTE FUNCTION fail_m03_contract();
    `);
    try {
      const failed = await PROMOTE(req("POST", { defaults: { seuil: 5 } }), {
        params: Promise.resolve({ id: f.viewId }),
      });
      expect(failed.status).toBe(500);
      const view = await one<{ parameter_contract_version: number; runtime_defaults: unknown }>(
        "SELECT parameter_contract_version, runtime_defaults FROM business_views WHERE id=$1",
        [f.viewId],
      );
      expect(view.parameter_contract_version).toBe(2);
      expect(view.runtime_defaults).toEqual({ seuil: 4 });
      expect(
        (
          await one<{ count: string }>(
            "SELECT count(*) FROM runtime_business_view_audits WHERE business_view_id=$1 AND event_type='parameter.default.promoted'",
            [f.viewId],
          )
        ).count,
      ).toBe("0");
    } finally {
      await owner.query(
        "DROP TRIGGER IF EXISTS m03_fail_contract ON business_view_parameter_contracts; DROP FUNCTION IF EXISTS fail_m03_contract();",
      );
    }
    await owner.query(`
      CREATE OR REPLACE FUNCTION fail_m03_promotion_audit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.event_type = 'parameter.default.promoted' THEN RAISE EXCEPTION 'promotion audit failure'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER m03_fail_promotion_audit BEFORE INSERT ON runtime_business_view_audits
      FOR EACH ROW EXECUTE FUNCTION fail_m03_promotion_audit();
    `);
    try {
      const failed = await PROMOTE(req("POST", { defaults: { seuil: 5 } }), {
        params: Promise.resolve({ id: f.viewId }),
      });
      expect(failed.status).toBe(500);
      const view = await one<{ parameter_contract_version: number; runtime_defaults: unknown }>(
        "SELECT parameter_contract_version, runtime_defaults FROM business_views WHERE id=$1",
        [f.viewId],
      );
      expect(view.parameter_contract_version).toBe(2);
      expect(view.runtime_defaults).toEqual({ seuil: 4 });
      expect(
        (
          await one<{ count: string }>(
            "SELECT count(*) FROM business_view_parameter_contracts WHERE business_view_id=$1 AND version=3",
            [f.viewId],
          )
        ).count,
      ).toBe("0");
    } finally {
      await owner.query(
        "DROP TRIGGER IF EXISTS m03_fail_promotion_audit ON runtime_business_view_audits; DROP FUNCTION IF EXISTS fail_m03_promotion_audit();",
      );
    }
  });

  it("0175 : les trois autres contraintes composites refusent chacune leur incohérence", async () => {
    const f = await fixture();
    const orgB = await makeOrganization(owner, `Org B ${Math.random().toString(36).slice(2)}`);
    const linkB = await one<{ id: string }>(
      "INSERT INTO chat_links (organization_id, token_hash, type) VALUES ($1,$2,'standard') RETURNING id",
      [orgB, `hash-b-${Math.random().toString(36).slice(2)}`],
    );
    const viewB = await one<{ id: string }>(
      `INSERT INTO business_views (organization_id,title,question,plan,compiled_sql,plan_hash,sql_hash,compiler_version,parameter_contract_version,parameter_contract_hash,parameter_semantic_hash)
       VALUES ($1,'Vue B','Question','{}','SELECT 1','ph','sh','v',1,'h1','s1') RETURNING id`,
      [orgB],
    );
    const attB = await one<{ id: string }>(
      `INSERT INTO business_view_attachments (organization_id,business_view_id,chat_link_id,validated_contract_version,validated_contract_hash,validated_semantic_hash)
       VALUES ($1,$2,$3,1,'h1','s1') RETURNING id`,
      [orgB, viewB.id, linkB.id],
    );
    const client = await owner.connect();
    const validateRejects = async (sql: string) => {
      await expect(owner.query(sql)).rejects.toThrow();
    };
    try {
      // link_org_fk : attachement org A vers lien org B
      await client.query("SET session_replication_role = replica");
      const badLink = await client.query<{ id: string }>(
        `INSERT INTO business_view_attachments (organization_id,business_view_id,chat_link_id,validated_contract_version,validated_contract_hash,validated_semantic_hash)
         VALUES ($1,$2,$3,1,'h','s') RETURNING id`,
        [f.org, f.viewId, linkB.id],
      );
      await client.query("SET session_replication_role = origin");
      await validateRejects(
        "ALTER TABLE business_view_attachments VALIDATE CONSTRAINT business_view_attachments_link_org_fk",
      );
      await owner.query("DELETE FROM business_view_attachments WHERE id=$1", [badLink.rows[0]?.id]);
      await owner.query(
        "ALTER TABLE business_view_attachments VALIDATE CONSTRAINT business_view_attachments_link_org_fk",
      );
      // binding_attachment_org_fk : binding org A vers attachement org B
      await client.query("SET session_replication_role = replica");
      const badAtt = await client.query<{ id: string }>(
        `INSERT INTO template_business_view_bindings (organization_id,template_version_id,contract_key,surface,attachment_id,validated_contract_version,validated_contract_hash,validated_semantic_hash)
         VALUES ($1,gen_random_uuid(),'ventes','page',$2,1,'h1','s1') RETURNING id`,
        [f.org, attB.id],
      );
      await client.query("SET session_replication_role = origin");
      await validateRejects(
        "ALTER TABLE template_business_view_bindings VALIDATE CONSTRAINT template_bv_bindings_attachment_org_fk",
      );
      await owner.query("DELETE FROM template_business_view_bindings WHERE id=$1", [
        badAtt.rows[0]?.id,
      ]);
      await owner.query(
        "ALTER TABLE template_business_view_bindings VALIDATE CONSTRAINT template_bv_bindings_attachment_org_fk",
      );
      // binding_link_org_fk : binding org A vers lien org B
      await client.query("SET session_replication_role = replica");
      const badBindingLink = await client.query<{ id: string }>(
        `INSERT INTO template_business_view_bindings (organization_id,template_version_id,contract_key,link_id,surface,attachment_id,validated_contract_version,validated_contract_hash,validated_semantic_hash)
         VALUES ($1,gen_random_uuid(),'ventes',$2,'page',$3,1,'h1','s1') RETURNING id`,
        [f.org, linkB.id, f.attachmentId],
      );
      await client.query("SET session_replication_role = origin");
      await validateRejects(
        "ALTER TABLE template_business_view_bindings VALIDATE CONSTRAINT template_bv_bindings_link_org_fk",
      );
      await owner.query("DELETE FROM template_business_view_bindings WHERE id=$1", [
        badBindingLink.rows[0]?.id,
      ]);
      await owner.query(
        "ALTER TABLE template_business_view_bindings VALIDATE CONSTRAINT template_bv_bindings_link_org_fk",
      );
    } finally {
      await client.release();
    }
    expect(attB.id).toBeTruthy();
  });

  it("contexte RLS transaction-local : aucun résidu après COMMIT ou ROLLBACK", async () => {
    const f = await fixture();
    const single = new PgPool({ connectionString: runtimeUrl, max: 1 });
    try {
      const committed = await withTenantTransaction(single, f.org, async (client) => {
        const row = await client.query<{ org: string }>(
          "SELECT current_setting('app.organization_id', true) AS org",
        );
        const visible = await client.query<{ count: string }>(
          "SELECT count(*) FROM business_views WHERE id=$1",
          [f.viewId],
        );
        return { org: row.rows[0]?.org, count: visible.rows[0]?.count };
      });
      expect(committed).toEqual({ org: f.org, count: "1" });
      const afterCommit = await single.query<{ org: string }>(
        "SELECT current_setting('app.organization_id', true) AS org",
      );
      expect(afterCommit.rows[0]?.org ?? "").toBe("");
      await expect(
        withTenantTransaction(single, f.org, async (client) => {
          await client.query("SELECT 1");
          throw new Error("rollback");
        }),
      ).rejects.toThrow("rollback");
      const afterRollback = await single.query<{ org: string }>(
        "SELECT current_setting('app.organization_id', true) AS org",
      );
      expect(afterRollback.rows[0]?.org ?? "").toBe("");
      const noContext = await single.query<{ count: string }>(
        "SELECT count(*) FROM business_views WHERE id=$1",
        [f.viewId],
      );
      expect(noContext.rows[0]?.count).toBe("0");
    } finally {
      await single.end();
    }
  });

  it("0175 : audit historique, refus des écritures incohérentes et validation", async () => {
    const f = await fixture();
    const otherOrg = await makeOrganization(owner, `Org B ${Math.random().toString(36).slice(2)}`);
    await expect(
      owner.query(
        "INSERT INTO business_view_attachments (organization_id, business_view_id, chat_link_id, validated_contract_version, validated_contract_hash, validated_semantic_hash) VALUES ($1,$2,$3,1,'h','s')",
        [otherOrg, f.viewId, f.linkId],
      ),
    ).rejects.toThrow();
    const client = await owner.connect();
    let badId = "";
    try {
      await client.query("SET session_replication_role = replica");
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO business_view_attachments
          (organization_id, business_view_id, chat_link_id, validated_contract_version, validated_contract_hash, validated_semantic_hash)
         VALUES ($1,$2,$3,1,'h','s') RETURNING id`,
        [otherOrg, f.viewId, f.linkId],
      );
      badId = inserted.rows[0]?.id ?? "";
      await client.query("SET session_replication_role = origin");
    } finally {
      await client.release();
    }
    expect(badId).not.toBe("");
    await expect(
      owner.query(
        "ALTER TABLE business_view_attachments VALIDATE CONSTRAINT business_view_attachments_view_org_fk",
      ),
    ).rejects.toThrow();
    await owner.query("DELETE FROM business_view_attachments WHERE id=$1", [badId]);
    await owner.query(
      "ALTER TABLE business_view_attachments VALIDATE CONSTRAINT business_view_attachments_view_org_fk",
    );
  });
});
