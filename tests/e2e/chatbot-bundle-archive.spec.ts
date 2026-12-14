import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { Pool } from "pg";
import example from "../../docs/examples/chatbot-bundle-inform-v1.json";
import { canonicalBundleJson } from "../../src/application/use-cases/chatbot-bundle/inspect-structural-dependencies";
import { validateTemplateManifest } from "../../src/domain/entities/visual-template";
import {
  writeBundleTemplateZip,
  writeChatbotZip,
} from "../../src/infrastructure/archive/chatbot-bundle-zip";
import { readBundleArchive } from "../../src/infrastructure/chatbot-bundle/archive-transport";
import {
  createChatbotFixture,
  type E2EFixture,
  e2eBaseUrl,
  e2eDatabaseUrl,
} from "./helpers/adr0067-fixtures";

test.skip(process.env.E2E_BUNDLE_ARCHIVE !== "1", "E2E_BUNDLE_ARCHIVE=1 requis");
let fixture: E2EFixture;
let pool: Pool;
test.beforeAll(async () => {
  if (process.env.DATABASE_URL !== e2eDatabaseUrl())
    throw new Error("Next local et base jetable identique requis");
  pool = new Pool({ connectionString: e2eDatabaseUrl() });
  fixture = await createChatbotFixture();
});
test.afterAll(async () => {
  await fixture?.cleanup();
  await pool?.end();
});
function archive(metadata: unknown) {
  const zip = writeChatbotZip(new Map([["chatbot.json", Buffer.from(JSON.stringify(example))]]));
  const meta = Buffer.from(JSON.stringify(metadata));
  const size = Buffer.alloc(4);
  size.writeUInt32BE(meta.length);
  return Buffer.concat([size, meta, zip]);
}
async function loginWith(
  request: import("@playwright/test").APIRequestContext,
  target: E2EFixture,
) {
  expect(
    (
      await request.post("/api/auth/login", {
        data: { email: target.adminEmail, password: target.adminPassword },
      })
    ).ok(),
  ).toBe(true);
}
async function login(request: import("@playwright/test").APIRequestContext) {
  await loginWith(request, fixture);
}

async function seedPlatformTemplate() {
  const manifest = JSON.parse(readFileSync("template-kit/template/onirtech.template.json", "utf8"));
  manifest.id = "b06-platform-template";
  manifest.version = "1.0.0";
  const template = await pool.query<{ id: string }>(
    "INSERT INTO visual_templates (key, name) VALUES ($1, $2) RETURNING id",
    [manifest.id, "B06 platform template"],
  );
  const templateId = template.rows[0]?.id;
  if (!templateId) throw new Error("Template fixture absent");
  const version = await pool.query<{ id: string }>(
    `INSERT INTO visual_template_versions
      (template_id, version, host_protocol, trust_level, mode, manifest, entry, integrity)
     VALUES ($1,$2,'onirtech.template-host.v1','official',$3,$4::jsonb,$5,$6)
     RETURNING id`,
    [
      templateId,
      manifest.version,
      manifest.ui.mode,
      JSON.stringify(manifest),
      manifest.ui.entry,
      manifest.ui.integrity,
    ],
  );
  const versionId = version.rows[0]?.id;
  if (!versionId) throw new Error("Version fixture absente");
  await pool.query(
    "INSERT INTO organization_visual_templates (organization_id, template_id) VALUES ($1,$2)",
    [fixture.organizationId, templateId],
  );
  return { templateId, versionId, manifest };
}
const headers = { "content-type": "application/octet-stream", "x-onir-bundle-archive": "1" };
test("HTTP archive réel : preview, 201, replay 200 sans duplication", async ({ request }) => {
  await login(request);
  const before = (
    await pool.query("SELECT count(*)::int AS n FROM chat_links WHERE organization_id=$1", [
      fixture.organizationId,
    ])
  ).rows[0].n;
  const preview = await request.post("/api/links/import/archive/preview", {
    headers,
    data: archive({
      dataOptions: { includeRecords: false },
      bindingOptions: {},
      webhookOptions: {},
    }),
  });
  expect(preview.status()).toBe(200);
  const plan = await preview.json();
  expect(plan.status).toBe("ready");
  expect(plan.confirmation.proof).toMatch(/^[a-f0-9]{64}$/);
  const key = randomUUID();
  const commit = await request.post("/api/links/import/archive", {
    headers,
    data: archive({
      planHash: plan.planHash,
      confirmation: plan.confirmation,
      idempotencyKey: key,
      secretValues: [],
      dataOptions: { includeRecords: false },
      bindingOptions: {},
      webhookOptions: {},
    }),
  });
  expect(commit.status()).toBe(201);
  const result = await commit.json();
  expect(result.replayed).toBe(false);
  const row = await pool.query("SELECT actif FROM chat_links WHERE id=$1", [result.linkId]);
  expect(row.rows).toEqual([{ actif: false }]);
  expect(
    (
      await pool.query("SELECT count(*)::int AS n FROM chat_links WHERE organization_id=$1", [
        fixture.organizationId,
      ])
    ).rows[0].n,
  ).toBe(before + 1);
  const replay = await request.post("/api/links/import/archive", {
    headers,
    data: archive({
      planHash: plan.planHash,
      confirmation: plan.confirmation,
      idempotencyKey: key,
      secretValues: [],
      dataOptions: { includeRecords: false },
      bindingOptions: {},
      webhookOptions: {},
    }),
  });
  expect(replay.status()).toBe(200);
  expect((await replay.json()).replayed).toBe(true);
  expect(
    (
      await pool.query("SELECT count(*)::int AS n FROM chat_links WHERE organization_id=$1", [
        fixture.organizationId,
      ])
    ).rows[0].n,
  ).toBe(before + 1);
});

function resourceFixture(modelKey = "asset-model") {
  const { createHash } = require("node:crypto") as typeof import("node:crypto");
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  );
  const sha = createHash("sha256").update(png).digest("hex");
  const doc = structuredClone(example) as any;
  doc.dependencies.models = [
    {
      ref: modelKey,
      definition: {
        key: modelKey,
        label: "Asset",
        description: "",
        intent: "",
        fields: [
          {
            name: "photo",
            label: "Photo",
            type: "file",
            required: true,
            file: { accept: ["image/png"], maxFiles: 1, maxBytes: 100 },
          },
        ],
        statuses: [],
        renderTemplate: "# {{photo}}",
        instructions: "",
      },
      scope: { mode: "global" },
      defaultScope: { mode: "none" },
    },
  ];
  doc.dependencies.assets = [
    {
      ref: "asset-record-1",
      kind: "fiche_resource",
      fileName: "photo.png",
      mime: "image/png",
      sizeBytes: png.length,
      sha256: sha,
      archivePath: "assets/photo.png",
    },
  ];
  doc.records = [
    {
      ref: "asset-record",
      modelRef: modelKey,
      data: { photo: { $asset: "asset-record-1" } },
      scope: { mode: "global" },
    },
  ];
  return { doc, png };
}
function resourceArchive(metadata: unknown, modelKey = "asset-model") {
  const { doc, png } = resourceFixture(modelKey);
  const zip = writeChatbotZip(
    new Map([
      ["chatbot.json", Buffer.from(JSON.stringify(doc))],
      ["assets/photo.png", png],
    ]),
  );
  const meta = Buffer.from(JSON.stringify(metadata));
  const size = Buffer.alloc(4);
  size.writeUInt32BE(meta.length);
  return Buffer.concat([size, meta, zip]);
}
test("HTTP archive réel : fiche_resource, stockage disque, 201 et replay", async ({ request }) => {
  await login(request);
  const key = randomUUID();
  const metadata = {
    dataOptions: { includeRecords: true },
    bindingOptions: {},
    webhookOptions: {},
  };
  const preview = await request.post("/api/links/import/archive/preview", {
    headers,
    data: resourceArchive(metadata),
  });
  expect(preview.status()).toBe(200);
  const plan = await preview.json();
  expect(plan.status).toBe("ready");
  const commit = await request.post("/api/links/import/archive", {
    headers,
    data: resourceArchive({
      ...metadata,
      planHash: plan.planHash,
      confirmation: plan.confirmation,
      idempotencyKey: key,
      secretValues: [],
    }),
  });
  expect(commit.status()).toBe(201);
  const result = await commit.json();
  const record = await pool.query(
    "SELECT f.data FROM fiches f JOIN fiche_chat_links fc ON fc.fiche_id=f.id WHERE f.organization_id=$1 AND fc.chat_link_id=$2",
    [fixture.organizationId, result.linkId],
  );
  expect(record.rows).toHaveLength(1);
  const photo = (record.rows[0].data as { photo?: string }).photo;
  expect(photo).toMatch(/^orgs\/[0-9a-f-]+\/fiche-resources\/[0-9a-f-]+\.png$/);
  const resource = await pool.query(
    "SELECT storage_key, mime, size_bytes FROM fiche_resources WHERE organization_id=$1 AND storage_key=$2",
    [fixture.organizationId, photo],
  );
  expect(resource.rows).toHaveLength(1);
  expect(resource.rows[0]).toMatchObject({
    storage_key: photo,
    mime: "image/png",
    size_bytes: expect.any(String),
  });
  const file = await require("node:fs/promises").readFile(
    require("node:path").join(process.env.MEDIA_DIR ?? "var/media", photo),
  );
  expect(file.subarray(0, 8)).toEqual(
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  );
  const journal = await pool.query(
    "SELECT state FROM chatbot_bundle_archive_operations WHERE organization_id=$1 AND idempotency_key=$2",
    [fixture.organizationId, key],
  );
  expect(journal.rows).toEqual([{ state: "committed" }]);
  const replay = await request.post("/api/links/import/archive", {
    headers,
    data: resourceArchive({
      ...metadata,
      planHash: plan.planHash,
      confirmation: plan.confirmation,
      idempotencyKey: key,
      secretValues: [],
    }),
  });
  expect(replay.status()).toBe(200);
  expect((await replay.json()).replayed).toBe(true);
});
test("HTTP archive réel : échec SQL avant COMMIT compense les objets", async ({ request }) => {
  const failure = await createChatbotFixture();
  try {
    await loginWith(request, failure);
    const before = (
      await pool.query("SELECT count(*)::int AS n FROM chat_links WHERE organization_id=$1", [
        failure.organizationId,
      ])
    ).rows[0].n;
    const key = randomUUID();
    const metadata = {
      dataOptions: { includeRecords: true },
      bindingOptions: {},
      webhookOptions: {},
    };
    const preview = await request.post("/api/links/import/archive/preview", {
      headers,
      data: resourceArchive(metadata, "asset-failure"),
    });
    expect(preview.status()).toBe(200);
    const plan = await preview.json();
    await pool.query(
      "CREATE OR REPLACE FUNCTION b06b_fail_config() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'b06b failure'; END; $$",
    );
    await pool.query(
      "CREATE TRIGGER b06b_fail_config BEFORE INSERT ON chatbot_configs FOR EACH ROW EXECUTE FUNCTION b06b_fail_config()",
    );
    try {
      const commit = await request.post("/api/links/import/archive", {
        headers,
        data: resourceArchive(
          {
            ...metadata,
            planHash: plan.planHash,
            confirmation: plan.confirmation,
            idempotencyKey: key,
            secretValues: [],
          },
          "asset-failure",
        ),
      });
      expect(commit.status()).toBe(500);
      expect(
        (
          await pool.query("SELECT count(*)::int AS n FROM chat_links WHERE organization_id=$1", [
            failure.organizationId,
          ])
        ).rows[0].n,
      ).toBe(before);
      const journal = await pool.query(
        "SELECT state FROM chatbot_bundle_archive_operations WHERE organization_id=$1 AND idempotency_key=$2",
        [failure.organizationId, key],
      );
      expect(journal.rows).toEqual([{ state: "cleaned" }]);
    } finally {
      await pool.query("DROP TRIGGER IF EXISTS b06b_fail_config ON chatbot_configs");
      await pool.query("DROP FUNCTION IF EXISTS b06b_fail_config()");
    }
  } finally {
    await failure.cleanup();
  }
});

test("HTTP archive réel : template plateforme local réutilisé sans package", async ({
  request,
}) => {
  await login(request);
  const seeded = await seedPlatformTemplate();
  try {
    const doc = structuredClone(example) as any;
    doc.dependencies.templates = [
      {
        ref: "ui",
        publisherId: seeded.manifest.publisher.id,
        key: seeded.manifest.id,
        version: seeded.manifest.version,
        manifestSha256: createHash("sha256")
          .update(canonicalBundleJson(seeded.manifest), "utf8")
          .digest("hex"),
      },
    ];
    doc.dependencies.models = [
      {
        ref: "binding-model",
        definition: {
          key: "binding-model",
          label: "Binding model",
          description: "",
          intent: "",
          fields: [{ name: "name", label: "Nom", type: "text", required: true }],
          statuses: [],
          renderTemplate: "# {{name}}",
          instructions: "",
        },
        scope: { mode: "global" },
        defaultScope: { mode: "none" },
      },
    ];
    doc.dependencies.modelVersions = [];
    doc.bindings = [
      {
        surface: "page",
        templateRef: "ui",
        contractKey: "catalogue",
        mode: "fiche_model",
        modelRef: "binding-model",
        mapping: { collection: "items", item: { name: { kind: "field", field: "name" } } },
      },
    ];
    doc.chatbot.channels.page.templateRef = "ui";
    const zip = writeChatbotZip(new Map([["chatbot.json", Buffer.from(JSON.stringify(doc))]]));
    const frame = (metadata: unknown) => {
      const meta = Buffer.from(JSON.stringify(metadata));
      const size = Buffer.alloc(4);
      size.writeUInt32BE(meta.length);
      return Buffer.concat([size, meta, zip]);
    };
    const key = randomUUID();
    const metadata = { bindingOptions: {}, dataOptions: {}, webhookOptions: {} };
    const preview = await request.post("/api/links/import/archive/preview", {
      headers,
      data: frame(metadata),
    });
    expect(preview.status()).toBe(200);
    const plan = await preview.json();
    expect(plan.status).toBe("ready");
    expect(plan.decisions).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: "template_digest_verified" })]),
    );
    const commit = await request.post("/api/links/import/archive", {
      headers,
      data: frame({
        ...metadata,
        planHash: plan.planHash,
        confirmation: plan.confirmation,
        idempotencyKey: key,
        secretValues: [],
      }),
    });
    expect(commit.status()).toBe(201);
    const result = await commit.json();
    const link = await pool.query(
      "SELECT visual_template_id, visual_template_version FROM chat_links WHERE id=$1 AND organization_id=$2",
      [result.linkId, fixture.organizationId],
    );
    expect(link.rows[0]).toEqual({
      visual_template_id: seeded.templateId,
      visual_template_version: seeded.manifest.version,
    });
    const replay = await request.post("/api/links/import/archive", {
      headers,
      data: frame({
        ...metadata,
        planHash: plan.planHash,
        confirmation: plan.confirmation,
        idempotencyKey: key,
        secretValues: [],
      }),
    });
    expect(replay.status()).toBe(200);
    expect((await replay.json()).replayed).toBe(true);
  } finally {
    await pool.query("DELETE FROM organization_visual_templates WHERE template_id=$1", [
      seeded.templateId,
    ]);
    await pool.query("DELETE FROM visual_templates WHERE id=$1", [seeded.templateId]);
  }
});

test("HTTP archive réel : package privé inconnu installé en iframe", async ({ request }) => {
  // Isolated tenant and unique key; no existing template can satisfy the test.
  const target = await createChatbotFixture();
  let platformTemplateId: string | undefined;
  try {
    await loginWith(request, target);
    const raw = JSON.parse(readFileSync("template-kit/template/onirtech.template.json", "utf8"));
    raw.id = `b06-private-${randomUUID().slice(0, 8)}`;
    raw.version = "1.0.0";
    raw.ui.entry = "index.js";
    delete raw.ui.widget;
    delete raw.aiSkills;
    delete raw.editor;
    raw.params = [
      {
        key: "hero_image",
        label: "Hero image",
        description: "",
        type: "image",
        default: "",
      },
    ];
    const dataContract = {
      key: "catalogue",
      label: "Catalogue",
      description: "",
      version: 1,
      loading: "lazy",
      inputs: [],
      schema: {
        type: "object",
        required: ["items"],
        properties: {
          items: {
            type: "array",
            items: {
              type: "object",
              required: ["name"],
              properties: { name: { type: "string" } },
            },
          },
        },
      },
    };
    raw.data = { contracts: [dataContract] };
    delete raw.dataContracts;
    raw.capabilities = ["messages", "data"];
    const entry = Buffer.from("export {};");
    raw.ui.integrity = `sha256-${createHash("sha256").update(entry).digest("base64")}`;
    const source = validateTemplateManifest(raw);
    if (!source.ok) throw new Error(JSON.stringify(source.errors));
    const manifestDigest = createHash("sha256")
      .update(canonicalBundleJson(source.value))
      .digest("hex");
    const platformRaw = { ...raw, name: `${raw.name} — plateforme collision` };
    const platformTemplate = await pool.query<{ id: string }>(
      "INSERT INTO visual_templates (key, name) VALUES ($1,$2) RETURNING id",
      [raw.id, "Platform collision"],
    );
    platformTemplateId = platformTemplate.rows[0]?.id;
    if (!platformTemplateId) throw new Error("Platform fixture absent");
    const platformVersion = await pool.query<{ id: string }>(
      `INSERT INTO visual_template_versions
        (template_id, version, host_protocol, trust_level, mode, manifest, entry, integrity)
       VALUES ($1,$2,'onirtech.template-host.v1','official','web-component',$3::jsonb,$4,$5) RETURNING id`,
      [
        platformTemplateId,
        raw.version,
        JSON.stringify(platformRaw),
        platformRaw.ui.entry,
        platformRaw.ui.integrity,
      ],
    );
    await pool.query(
      "INSERT INTO organization_visual_templates (organization_id, template_id) VALUES ($1,$2)",
      [target.organizationId, platformTemplateId],
    );
    const packageBytes = writeBundleTemplateZip(
      new Map([
        ["onirtech.template.json", Buffer.from(JSON.stringify(raw))],
        ["index.js", entry],
      ]),
    );
    const doc = structuredClone(example) as any;
    doc.dependencies.templates = [
      {
        ref: "ui",
        publisherId: source.value.publisher.id,
        key: raw.id,
        version: raw.version,
        manifestSha256: manifestDigest,
        packageAssetRef: "package-ui",
      },
    ];
    const hero = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    );
    doc.dependencies.assets = [
      {
        ref: "package-ui",
        kind: "template_package",
        fileName: "private.onirtech-template",
        mime: "application/zip",
        sizeBytes: packageBytes.length,
        sha256: createHash("sha256").update(packageBytes).digest("hex"),
        archivePath: "templates/private.onirtech-template",
      },
      {
        ref: "hero-image",
        kind: "template_param",
        fileName: "hero.png",
        mime: "image/png",
        sizeBytes: hero.length,
        sha256: createHash("sha256").update(hero).digest("hex"),
        archivePath: "assets/hero.png",
      },
    ];
    doc.chatbot.channels.page.templateRef = "ui";
    doc.chatbot.channels.page.params = { hero_image: { $asset: "hero-image" } };
    const zip = writeChatbotZip(
      new Map([
        ["chatbot.json", Buffer.from(JSON.stringify(doc))],
        ["templates/private.onirtech-template", packageBytes],
        ["assets/hero.png", hero],
      ]),
    );
    const frame = (metadata: unknown) => {
      const meta = Buffer.from(JSON.stringify(metadata));
      const size = Buffer.alloc(4);
      size.writeUInt32BE(meta.length);
      return Buffer.concat([size, meta, zip]);
    };
    const options = { bindingOptions: {}, dataOptions: {}, webhookOptions: {} };
    const key = randomUUID();
    const preview = await request.post("/api/links/import/archive/preview", {
      headers,
      data: frame(options),
    });
    expect(preview.status()).toBe(200);
    const plan = await preview.json();
    expect(plan.status, JSON.stringify(plan.decisions)).toBe("ready");
    expect(plan.decisions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "template_private_install_planned" }),
      ]),
    );
    expect(
      (
        await pool.query(
          "SELECT id FROM visual_templates WHERE owner_organization_id=$1 AND key=$2",
          [target.organizationId, raw.id],
        )
      ).rowCount,
    ).toBe(0);
    const confirmation = {
      ...options,
      planHash: plan.planHash,
      confirmation: plan.confirmation,
      idempotencyKey: key,
      secretValues: [],
    };
    const commit = await request.post("/api/links/import/archive", {
      headers,
      data: frame(confirmation),
    });
    expect(commit.status(), await commit.text()).toBe(201);
    const result = await commit.json();
    const rows = await pool.query(
      `SELECT t.id, v.id AS version_id, v.mode, v.trust_level, l.actif
      FROM chat_links l JOIN visual_templates t ON t.id=l.visual_template_id
      JOIN visual_template_versions v ON v.template_id=t.id AND v.version=l.visual_template_version
      JOIN organization_visual_templates i ON i.template_id=t.id AND i.organization_id=l.organization_id
      WHERE l.id=$1 AND l.organization_id=$2 AND t.owner_organization_id=$2`,
      [result.linkId, target.organizationId],
    );
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0]).toMatchObject({ mode: "iframe", trust_level: "community", actif: false });
    const privateTemplate = await pool.query(
      "SELECT id, key FROM visual_templates WHERE id=$1 AND owner_organization_id=$2",
      [rows.rows[0].id, target.organizationId],
    );
    expect(privateTemplate.rows[0].key).toBe(`${raw.id}-${manifestDigest.slice(0, 8)}`);
    expect(
      (
        await pool.query(
          "SELECT id FROM visual_templates WHERE id=$1 AND owner_organization_id IS NULL",
          [platformTemplateId],
        )
      ).rowCount,
    ).toBe(1);
    const { id, version_id } = rows.rows[0];
    const files = await pool.query(
      "SELECT path, storage_key FROM visual_template_assets WHERE version_id=$1 ORDER BY path",
      [version_id],
    );
    expect(files.rows.map((f) => f.path)).toEqual(["index.js", "onirtech.template.json"]);
    const paramAsset = await pool.query(
      "SELECT id, storage_key, mime FROM template_param_assets WHERE organization_id=$1 ORDER BY created_at DESC LIMIT 1",
      [target.organizationId],
    );
    expect(paramAsset.rows).toHaveLength(1);
    expect(paramAsset.rows[0].mime).toBe("image/png");
    const linkConfig = await pool.query(
      "SELECT visual_template_params FROM chat_links WHERE id=$1",
      [result.linkId],
    );
    expect(linkConfig.rows[0].visual_template_params.hero_image).toBe(
      `/api/template-param-assets/${paramAsset.rows[0].id}`,
    );
    const servedParam = await request.get(`/api/template-param-assets/${paramAsset.rows[0].id}`);
    expect(servedParam.status()).toBe(200);
    expect(Buffer.from(await servedParam.body()).equals(hero)).toBe(true);
    const served = await request.get(`/api/template-assets/${id}/${raw.version}/index.js`);
    expect(served.status()).toBe(200);
    expect(await served.body()).toEqual(entry);
    expect(
      (
        await pool.query(
          "SELECT state FROM chatbot_bundle_archive_operations WHERE organization_id=$1 AND idempotency_key=$2",
          [target.organizationId, key],
        )
      ).rows,
    ).toEqual([{ state: "committed" }]);
    const exported = await request.post(`/api/links/${result.linkId}/export`, {
      data: {
        acknowledgeSensitiveContent: true,
        transport: "archive",
        includeAssets: true,
        includeTemplatePackages: true,
        includeWebhooks: false,
      },
    });
    expect(exported.status(), await exported.text()).toBe(200);
    expect(exported.headers()["content-type"]).toBe("application/zip");
    const exportedBytes = new Uint8Array(await exported.body());
    expect(exportedBytes.length).toBeGreaterThan(22);
    await loginWith(request, target);
    const replay = await request.post("/api/links/import/archive", {
      headers,
      data: frame(confirmation),
    });
    expect(replay.status()).toBe(200);
    expect((await replay.json()).linkId).toBe(result.linkId);
    expect(
      (
        await pool.query(
          "SELECT id FROM visual_templates WHERE owner_organization_id=$1 AND key LIKE $2",
          [target.organizationId, `${raw.id}-%`],
        )
      ).rowCount,
    ).toBe(1);

    const other = await createChatbotFixture();
    try {
      await loginWith(request, other);
      const frameOther = (metadata: unknown) => {
        const meta = Buffer.from(JSON.stringify(metadata));
        const size = Buffer.alloc(4);
        size.writeUInt32BE(meta.length);
        return Buffer.concat([size, meta, exportedBytes]);
      };
      const otherOptions = { bindingOptions: {}, dataOptions: {}, webhookOptions: {} };
      const otherPreview = await request.post("/api/links/import/archive/preview", {
        headers,
        data: frameOther(otherOptions),
      });
      expect(otherPreview.status()).toBe(200);
      const otherPlan = await otherPreview.json();
      expect(otherPlan.status, JSON.stringify(otherPlan.decisions)).toBe("ready");
      const otherCommit = await request.post("/api/links/import/archive", {
        headers,
        data: frameOther({
          ...otherOptions,
          planHash: otherPlan.planHash,
          confirmation: otherPlan.confirmation,
          idempotencyKey: randomUUID(),
          secretValues: [],
        }),
      });
      expect(otherCommit.status(), await otherCommit.text()).toBe(201);
    } finally {
      await other.cleanup();
    }
  } finally {
    await pool
      .query("DELETE FROM organization_visual_templates WHERE template_id=$1", [platformTemplateId])
      .catch(() => undefined);
    await pool
      .query("DELETE FROM visual_templates WHERE id=$1", [platformTemplateId])
      .catch(() => undefined);
    await target.cleanup();
  }
});
