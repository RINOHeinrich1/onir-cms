import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/application/actor";
import { parsePreviewInput } from "@/application/use-cases/chatbot-bundle/preview-import";
import { previewChatbotSnapshot } from "@/infrastructure/chatbot-bundle/preview-snapshot";
import { withBundleStructuralRollback } from "@/infrastructure/chatbot-bundle/structural-import-transaction";
import { pgConfidentialiteRepository } from "@/infrastructure/db/confidentialite-repository";
import {
  insertBundleModelInTransaction,
  pgFicheCollecteRepository,
} from "@/infrastructure/db/fiche-collecte-repository";
import { makeOrganization, makeUser, setupDb } from "./helpers/db";

let pool: Pool;
let actor: Actor;
let org: string;
const childDefinition = {
  key: "bundle-child",
  label: "Child",
  description: "",
  intent: "",
  fields: [{ name: "name", label: "Name", type: "text" as const, required: false }],
  statuses: [],
  renderTemplate: "# Test",
  instructions: "",
};
const parentDefinition = {
  ...childDefinition,
  key: "bundle-parent",
  label: "Current parent",
  fields: [
    {
      name: "child",
      label: "Child",
      type: "fiche" as const,
      required: false,
      ficheKey: childDefinition.key,
    },
  ],
};
const child = {
  ref: "child",
  definition: { ...childDefinition, retrieval: { mode: "search", indexFields: [] } },
  scope: { mode: "global" },
  defaultScope: { mode: "none" },
};
const parent = {
  ref: "parent",
  definition: parentDefinition,
  scope: { mode: "global" },
  defaultScope: { mode: "global" },
};
const historical = {
  ref: "parent-old",
  modelRef: "parent",
  sourceVersion: 7,
  definition: { ...parentDefinition, label: "Old parent" },
};
const matchingCurrent = {
  ref: "parent-current",
  modelRef: "parent",
  sourceVersion: 9,
  definition: parentDefinition,
};
const privacy = {
  ref: "privacy",
  titre: "Bundle policy",
  texte: "Consentement de test",
  lien: "",
  actif: true,
};

const starterManifest = JSON.parse(
  readFileSync("template-kit/template/onirtech.template.json", "utf8"),
) as {
  id: string;
  version: string;
  ui: { mode: string; entry: string; integrity: string };
};
async function seedInstalledTemplate(): Promise<{ templateId: string; versionId: string }> {
  const template = await pool.query<{ id: string }>(
    "INSERT INTO visual_templates (key, name) VALUES ($1, $2) RETURNING id",
    [starterManifest.id, "B04A starter"],
  );
  const templateId = template.rows[0]?.id;
  if (!templateId) throw new Error("Template absent");
  const version = await pool.query<{ id: string }>(
    `INSERT INTO visual_template_versions
       (template_id, version, host_protocol, trust_level, mode, manifest, entry, integrity)
     VALUES ($1, $2, 'onirtech.template-host.v1', 'official', $3, $4::jsonb, $5, $6)
     RETURNING id`,
    [
      templateId,
      starterManifest.version,
      starterManifest.ui.mode,
      JSON.stringify(starterManifest),
      starterManifest.ui.entry,
      starterManifest.ui.integrity,
    ],
  );
  const versionId = version.rows[0]?.id;
  if (!versionId) throw new Error("Version de template absente");
  await pool.query(
    "INSERT INTO organization_visual_templates (organization_id, template_id) VALUES ($1, $2)",
    [org, templateId],
  );
  return { templateId, versionId };
}
async function cleanupTemplate(templateId: string): Promise<void> {
  await pool.query(
    "DELETE FROM organization_visual_templates WHERE organization_id = $1 AND template_id = $2",
    [org, templateId],
  );
  await pool.query("DELETE FROM visual_templates WHERE id = $1", [templateId]);
}
function templateManifest() {
  const document = manifest();
  return {
    ...document,
    dependencies: {
      ...document.dependencies,
      templates: [
        {
          ref: "ui",
          publisherId: "onirtech",
          key: starterManifest.id,
          version: starterManifest.version,
        },
      ],
    },
    chatbot: {
      ...document.chatbot,
      channels: {
        ...document.chatbot.channels,
        page: { ...document.chatbot.channels.page, templateRef: "ui" },
      },
    },
  };
}
function manifest() {
  return {
    format: "onir.chatbot-bundle",
    formatVersion: 1,
    metadata: { name: "Preview test" },
    chatbot: {
      label: "Preview test",
      type: "standard",
      expiresAt: null,
      activationRequested: false,
      userStateEnabled: false,
      quotas: { maxFiches: null, maxTokens: null, tokenResetMode: "manual", tokenResetDays: null },
      ai: { mode: "inherit" },
      channels: {
        page: {
          enabled: true,
          identificationMode: "anonymous",
          templateRef: null as string | null,
          privacyRef: null,
          theme: {},
          params: {},
          widgetConfig: {},
        },
        widget: {
          enabled: false,
          identificationMode: "anonymous",
          templateRef: null as string | null,
          privacyRef: null,
          theme: {},
          params: {},
          widgetConfig: {},
        },
      },
      config: {
        mission: "inform",
        behaviorMode: "expert",
        collectionMode: "ai",
        systemPrompt: "Répondre simplement.",
        simple: {
          role: "Assistant",
          objective: "Informer",
          language: { mode: "auto" },
          tone: "",
          guardrails: [],
          extraInstructions: "",
        },
        replyMaxTokens: 400,
        fallback: { enabled: false, intro: "", questions: [], showCollectionForm: false },
        fiches: [],
        informationSources: { dataSources: { models: {} } },
      },
    },
    dependencies: {
      templates: [] as { ref: string; publisherId: string; key: string; version: string }[],
      models: [parent, child],
      modelVersions: [historical, matchingCurrent],
      privacyPolicies: [privacy],
      assets: [],
      recordReferences: [],
      secrets: [],
    },
    records: [],
    bindings: [],
    webhooks: [],
  };
}
function input(
  document = manifest(),
  bindingOptions: Record<string, unknown> = {},
  dataOptions: Record<string, unknown> = {},
) {
  return parsePreviewInput({
    bundle: JSON.stringify(document),
    bindingOptions,
    dataOptions,
    webhookOptions: {},
  });
}
async function ready(request = input()) {
  const preview = await previewChatbotSnapshot(pool, actor, request);
  if (!preview.ok || preview.status !== "ready") throw new Error(JSON.stringify(preview));
  return preview.planHash;
}
async function snapshot() {
  const { rows } = await pool.query(
    `SELECT
    (SELECT coalesce(jsonb_agg(to_jsonb(m) ORDER BY m.id), '[]'::jsonb) FROM fiche_collectes m WHERE organization_id = $1) AS models,
    (SELECT coalesce(jsonb_agg(to_jsonb(v) ORDER BY v.id), '[]'::jsonb) FROM fiche_collecte_versions v JOIN fiche_collectes m ON m.id = v.fiche_collecte_id WHERE m.organization_id = $1) AS versions,
    (SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY p.id), '[]'::jsonb) FROM confidentialites p WHERE organization_id = $1) AS privacy,
    (SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.namespace, r.scope_id), '[]'::jsonb) FROM runtime_cache_revisions r WHERE organization_id = $1) AS revisions,
    (SELECT count(*)::int FROM chat_links WHERE organization_id = $1) AS links`,
    [org],
  );
  return rows[0];
}
beforeAll(async () => {
  pool = await setupDb();
  org = await makeOrganization(pool, "Structural import");
  actor = {
    id: await makeUser(pool, "structural@example.test"),
    organizationId: org,
    role: "admin",
    isSuperAdmin: false,
  };
});
afterAll(async () => {
  if (pool) await pool.end();
});

describe("B04.A structural import PostgreSQL (rollback only)", () => {
  it("creates children before parents, maps historical/current versions and confines scopes", async () => {
    const request = input();
    const hash = await ready(request);
    const before = await snapshot();
    await withBundleStructuralRollback(pool, actor, request, hash, async (client, { mapping }) => {
      expect([...mapping.models.keys()]).toEqual(["child", "parent"]);
      const p = mapping.models.get("parent");
      const c = mapping.models.get("child");
      if (!p || !c) throw new Error("Mapping absent");
      expect(p.version).toBe(2);
      expect(mapping.versions.get("parent-old")).toEqual({ modelId: p.id, version: 1 });
      expect(mapping.versions.get("parent-current")).toEqual({ modelId: p.id, version: 2 });
      const models = await client.query(
        "SELECT key, scope_mode, chat_link_ids, default_scope_mode, default_chat_link_ids, label, version FROM fiche_collectes WHERE id = ANY($1::uuid[]) ORDER BY key",
        [[c.id, p.id]],
      );
      const childRow = await client.query("SELECT retrieval FROM fiche_collectes WHERE id = $1", [
        c.id,
      ]);
      expect(childRow.rows[0]).toEqual({ retrieval: { mode: "search", indexFields: [] } });
      expect(models.rows).toEqual([
        {
          key: "bundle-child",
          scope_mode: "restricted",
          chat_link_ids: [mapping.futureLinkId],
          default_scope_mode: "none",
          default_chat_link_ids: [],
          label: "Child",
          version: 1,
        },
        {
          key: "bundle-parent",
          scope_mode: "restricted",
          chat_link_ids: [mapping.futureLinkId],
          default_scope_mode: "restricted",
          default_chat_link_ids: [mapping.futureLinkId],
          label: "Current parent",
          version: 2,
        },
      ]);
      const history = await client.query(
        "SELECT version, label FROM fiche_collecte_versions WHERE fiche_collecte_id = $1 ORDER BY version",
        [p.id],
      );
      expect(history.rows).toEqual([
        { version: 1, label: "Old parent" },
        { version: 2, label: "Current parent" },
      ]);
      expect(mapping.privacy.get("privacy")).toMatch(/^[a-f0-9-]{36}$/);
      expect(await snapshot()).toEqual(before); // independent connection cannot see partial graph
    });
    expect(await snapshot()).toEqual(before);
  });

  it("keeps a distinct current version when no exported historical definition matches it", async () => {
    const document = manifest();
    document.dependencies.modelVersions = [historical];
    const request = input(document);
    const hash = await ready(request);
    await withBundleStructuralRollback(pool, actor, request, hash, async (client, { mapping }) => {
      const model = mapping.models.get("parent");
      if (!model) throw new Error("Mapping absent");
      expect(model.version).toBe(2);
      expect(mapping.versions.get("parent-old")).toEqual({ modelId: model.id, version: 1 });
      expect(mapping.versions.has("parent-current")).toBe(false);
      const history = await client.query(
        "SELECT version, label FROM fiche_collecte_versions WHERE fiche_collecte_id = $1 ORDER BY version",
        [model.id],
      );
      expect(history.rows).toEqual([
        { version: 1, label: "Old parent" },
        { version: 2, label: "Current parent" },
      ]);
    });
  });

  it("rolls back models, versions, privacy and cache revisions after an injected failure", async () => {
    const request = input();
    const hash = await ready(request);
    const before = await snapshot();
    await expect(
      withBundleStructuralRollback(pool, actor, request, hash, async () => {
        throw new Error("injected failure");
      }),
    ).rejects.toThrow("injected failure");
    expect(await snapshot()).toEqual(before);
  });

  it("reuses compatible global models and privacy without mutation", async () => {
    const existing = await pgFicheCollecteRepository(pool, { bypassCache: true }).create(
      org,
      childDefinition,
      actor.id,
    );
    const policy = await pgConfidentialiteRepository(pool).create(org, {
      titre: privacy.titre,
      texte: privacy.texte,
      lien: privacy.lien,
      actif: true,
      createdBy: actor.id,
    });
    try {
      const request = input(
        manifest(),
        { reuseModelRefs: ["child"], reusePrivacyRefs: ["privacy"] },
        { approveExposureRefs: ["child"] },
      );
      const hash = await ready(request);
      const before = await snapshot();
      await withBundleStructuralRollback(
        pool,
        actor,
        request,
        hash,
        async (client, { mapping }) => {
          expect(mapping.models.get("child")).toMatchObject({ id: existing.id, action: "reuse" });
          expect(mapping.privacy.get("privacy")).toBe(policy.id);
          const row = await client.query(
            "SELECT scope_mode, chat_link_ids, version FROM fiche_collectes WHERE id = $1",
            [existing.id],
          );
          expect(row.rows[0]).toEqual({ scope_mode: "global", chat_link_ids: [], version: 1 });
        },
      );
      expect(await snapshot()).toEqual(before);
    } finally {
      await pgFicheCollecteRepository(pool, { bypassCache: true }).delete(org, existing.id);
      await pgConfidentialiteRepository(pool).delete(org, policy.id);
    }
  });

  it("rejects a stale plan after a native writer wins a model key", async () => {
    const request = input();
    const hash = await ready(request);
    const existing = await pgFicheCollecteRepository(pool, { bypassCache: true }).create(
      org,
      childDefinition,
      actor.id,
    );
    try {
      const before = await snapshot();
      await expect(
        withBundleStructuralRollback(pool, actor, request, hash, async () => {
          throw new Error("must not run");
        }),
      ).rejects.toThrow("Plan d'importation");
      expect(await snapshot()).toEqual(before);
    } finally {
      await pgFicheCollecteRepository(pool, { bypassCache: true }).delete(org, existing.id);
    }
  });

  it("rejects a plan from another tenant even if the portable document is identical", async () => {
    const request = input();
    const hash = await ready(request);
    const other = await makeOrganization(pool, "Structural import other");
    const otherActor = { ...actor, organizationId: other };
    const before = await snapshot();
    await expect(
      withBundleStructuralRollback(pool, otherActor, request, hash, async () => {
        throw new Error("must not run");
      }),
    ).rejects.toThrow("Plan d'importation");
    expect(await snapshot()).toEqual(before);
    const rows = await pool.query(
      "SELECT count(*)::int AS count FROM fiche_collectes WHERE organization_id = $1 AND key = ANY($2::text[])",
      [other, [childDefinition.key, parentDefinition.key]],
    );
    expect(rows.rows[0].count).toBe(0);
  });

  it("rejects quota reached after preview, and never creates any dependency", async () => {
    const request = input();
    const hash = await ready(request);
    await pool.query("UPDATE organizations SET max_chatbots = 0 WHERE id = $1", [org]);
    try {
      const before = await snapshot();
      await expect(
        withBundleStructuralRollback(pool, actor, request, hash, async () => {
          throw new Error("must not run");
        }),
      ).rejects.toThrow("Plan d'importation");
      expect(await snapshot()).toEqual(before);
    } finally {
      await pool.query("UPDATE organizations SET max_chatbots = NULL WHERE id = $1", [org]);
    }
  });
  it("rejects an actor without cumulative permissions and leaves no rows", async () => {
    const request = input();
    const hash = await ready(request);
    const before = await snapshot();
    await expect(
      withBundleStructuralRollback(pool, { ...actor, role: "lecteur" }, request, hash, async () => {
        throw new Error("must not run");
      }),
    ).rejects.toThrow();
    expect(await snapshot()).toEqual(before);
  });

  it("rejects a suspended organization before any structural write", async () => {
    const request = input();
    const hash = await ready(request);
    await pool.query("UPDATE organizations SET suspended_at = now() WHERE id = $1", [org]);
    try {
      const before = await snapshot();
      await expect(
        withBundleStructuralRollback(pool, actor, request, hash, async () => {
          throw new Error("must not run");
        }),
      ).rejects.toThrow("Organisation indisponible");
      expect(await snapshot()).toEqual(before);
    } finally {
      await pool.query("UPDATE organizations SET suspended_at = NULL WHERE id = $1", [org]);
    }
  });

  it("serializes two concurrent B04.A rehearsals without persisting either", async () => {
    const request = input();
    const hash = await ready(request);
    const before = await snapshot();
    const results = await Promise.allSettled([
      withBundleStructuralRollback(pool, actor, request, hash, async () => "first"),
      withBundleStructuralRollback(pool, actor, request, hash, async () => "second"),
    ]);
    expect(results).toHaveLength(2);
    expect(await snapshot()).toEqual(before);
  });

  it("does not commit partially when a native writer races an open rehearsal", async () => {
    const request = input();
    const hash = await ready(request);
    const external = await pool.connect();
    let collision: Promise<unknown> | undefined;
    try {
      await external.query("BEGIN");
      const before = await snapshot();
      await withBundleStructuralRollback(pool, actor, request, hash, async () => {
        collision = insertBundleModelInTransaction(
          external,
          org,
          {
            input: childDefinition,
            retrieval: { mode: "search", indexFields: [] },
            version: 1,
            futureLinkId: randomUUID(),
            defaultScopeMode: "none",
          },
          actor.id,
        );
      });
      await collision;
      await external.query("ROLLBACK");
      expect(await snapshot()).toEqual(before);
    } finally {
      if (external) {
        await external.query("ROLLBACK").catch(() => undefined);
        external.release();
      }
    }
  });
  it("reuses an installed and authorized template without mutation", async () => {
    const { templateId, versionId } = await seedInstalledTemplate();
    try {
      const request = input(templateManifest());
      const hash = await ready(request);
      const before = await snapshot();
      await withBundleStructuralRollback(
        pool,
        actor,
        request,
        hash,
        async (client, { mapping }) => {
          expect(mapping.templates.get("ui")).toEqual({
            templateId,
            versionId,
            version: starterManifest.version,
          });
          const row = await client.query(
            "SELECT disabled_at, (SELECT count(*)::int FROM organization_visual_templates WHERE organization_id = $1 AND template_id = $2) AS installed FROM visual_templates WHERE id = $2",
            [org, templateId],
          );
          expect(row.rows[0]).toEqual({ disabled_at: null, installed: 1 });
        },
      );
      expect(await snapshot()).toEqual(before);
    } finally {
      await cleanupTemplate(templateId);
    }
  });

  it("refuses a non-installed, disabled or invalid template before structural writes", async () => {
    const nonInstalled = input(templateManifest());
    await expect(ready(nonInstalled)).rejects.toThrow();
    const { templateId, versionId } = await seedInstalledTemplate();
    try {
      const disabled = input(templateManifest());
      await pool.query("UPDATE visual_template_versions SET disabled_at = now() WHERE id = $1", [
        versionId,
      ]);
      await expect(ready(disabled)).rejects.toThrow();
      await pool.query("UPDATE visual_template_versions SET disabled_at = NULL WHERE id = $1", [
        versionId,
      ]);
      const invalid = templateManifest();
      const template = invalid.dependencies.templates[0];
      if (!template) throw new Error("Template fixture absent");
      template.version = "9.9.9";
      await expect(ready(input(invalid))).rejects.toThrow();
    } finally {
      await cleanupTemplate(templateId);
    }
  });
  it("refuses transaction control from the internal observation callback", async () => {
    const request = input();
    const hash = await ready(request);
    const before = await snapshot();
    await expect(
      withBundleStructuralRollback(pool, actor, request, hash, async (client) => {
        await client.query("COMMIT");
      }),
    ).rejects.toThrow("Observation d'importation interdite");
    expect(await snapshot()).toEqual(before);
  });
});
