import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { Pool } from "pg";
import example from "../../docs/examples/chatbot-bundle-inform-v1.json";
import { archiveHeaders, buildArchiveRequest } from "../../src/components/links/bundle-client";
import { REGISTERED_BUNDLE_V1_MESSAGE } from "../../src/domain/chatbot-bundle/registered-v1";
import schema from "../../src/domain/chatbot-bundle/schema-v1.json";
import { writeChatbotZip } from "../../src/infrastructure/archive/chatbot-bundle-zip";
import {
  createChatbotFixture,
  type E2EFixture,
  e2eBaseUrl,
  e2eDatabaseUrl,
} from "./helpers/adr0067-fixtures";

// Opt-in; only the same local disposable database as Next.
test.skip(process.env.E2E_BUNDLE_UI !== "1", "E2E_BUNDLE_UI=1 requis");
let a: E2EFixture;
let b: E2EFixture;
let pool: Pool;

test.beforeAll(async () => {
  const url = e2eDatabaseUrl();
  if (
    process.env.DATABASE_URL !== url ||
    !["127.0.0.1", "localhost", "[::1]"].includes(new URL(e2eBaseUrl()).hostname)
  ) {
    throw new Error("Next local et base jetable identique requis");
  }
  pool = new Pool({ connectionString: url });
  a = await createChatbotFixture();
  b = await createChatbotFixture();
});
test.afterAll(async () => {
  await b?.cleanup();
  await a?.cleanup();
  await pool?.end();
});

async function linkCount(org: string): Promise<number> {
  const { rows } = await pool.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM chat_links WHERE organization_id=$1",
    [org],
  );
  return rows[0]?.n ?? 0;
}

function digest(body: string | null): string {
  if (body === null) throw new Error("Corps de commit absent");
  return createHash("sha256").update(body).digest("hex");
}

test("B05 UI réelle : fichier, réponse perdue après commit, rejeu, export HTTP, collage tenant B", async ({
  page,
  browser,
}) => {
  const beforeA = await linkCount(a.organizationId);
  const beforeB = await linkCount(b.organizationId);
  // Public schema is exactly the canonical contract; catalog is not public.
  const publicSchema = await page.request.get("/api/chatbot-bundles/schema");
  expect(publicSchema.ok()).toBe(true);
  expect(await publicSchema.json()).toEqual(schema);
  expect((await page.request.get("/api/chatbot-bundles/templates")).status()).toBe(401);
  const login = await page.request.post("/api/auth/login", {
    data: { email: a.adminEmail, password: a.adminPassword },
  });
  expect(login.ok()).toBe(true);
  await page.goto("/liens/importer");
  await expect(page.getByRole("heading", { name: "Importer un projet" })).toBeVisible();
  await page.locator('input[type="file"]').setInputFiles({
    name: "inform.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(example)),
  });
  await expect(
    page.getByRole("checkbox", { name: /Importer les fiches livrées/ }),
  ).not.toBeChecked();
  await page.getByRole("button", { name: "Prévisualiser", exact: true }).click();
  await expect(page.getByText("Prêt à confirmer", { exact: true })).toBeVisible();
  expect(await linkCount(a.organizationId)).toBe(beforeA);
  await page.getByRole("checkbox", { name: /Je confirme le plan/ }).check();

  // Send the real request to Next/PG; withhold only its response from the UI.
  // This is a deterministic lost-response simulation, not a second Next node.
  let firstStatus = 0;
  let firstDigest = "";
  let replayDigest = "";
  await page.route("**/api/links/import", async (route) => {
    if (firstDigest === "") {
      firstDigest = digest(route.request().postData());
      const actual = await route.fetch({ maxRetries: 0 });
      firstStatus = actual.status();
      await actual.dispose();
      await route.abort("failed");
    } else {
      replayDigest = digest(route.request().postData());
      await route.continue();
    }
  });
  await page.getByRole("button", { name: "Importer", exact: true }).click();
  await expect(page.getByText(/Résultat inconnu/)).toBeVisible();
  expect(firstStatus).toBe(201);
  expect(await linkCount(a.organizationId)).toBe(beforeA + 1);
  await page.getByRole("button", { name: "Réessayer la même demande" }).click();
  await expect(
    page.getByRole("heading", { name: /Importation réussie.*résultat récupéré/ }),
  ).toBeVisible();
  expect(replayDigest).toBe(firstDigest);
  expect(await linkCount(a.organizationId)).toBe(beforeA + 1);
  await page.unroute("**/api/links/import");
  const href = await page
    .getByRole("link", { name: "Ouvrir le projet désactivé" })
    .getAttribute("href");
  const linkId = href?.match(/^\/liens\/([0-9a-f-]+)\/modifier$/i)?.[1];
  if (!linkId) throw new Error("Lien importé absent");
  const row = await pool.query("SELECT actif FROM chat_links WHERE id=$1 AND organization_id=$2", [
    linkId,
    a.organizationId,
  ]);
  expect(row.rows).toEqual([{ actif: false }]);
  await page.getByRole("link", { name: "Ouvrir le projet désactivé" }).click();
  await expect(page).toHaveURL(new RegExp(`/liens/${linkId}/modifier`));

  await page.goto(`/liens/${linkId}/exporter`);
  await expect(page.getByRole("heading", { name: /^Exporter / })).toBeVisible();
  const exportConfirmation = page.getByRole("checkbox", { name: /J’ai vérifié le contenu/ });
  await page.locator("label.inbox-group-toggle", { hasText: "J’ai vérifié le contenu" }).click();
  await expect(exportConfirmation).toBeChecked();
  const responsePromise = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/api/links/${linkId}/export`) &&
      response.request().method() === "POST",
  );
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Télécharger le JSON" }).click();
  const response = await responsePromise;
  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toContain("no-store");
  const download = await downloadPromise;
  const path = await download.path();
  if (!path) throw new Error("Téléchargement absent");
  const exported = await readFile(path, "utf8");
  expect(exported.length).toBeGreaterThan(0);
  expect(JSON.parse(exported)).toMatchObject({ format: "onir.chatbot-bundle", formatVersion: 1 });
  const audit = await pool.query(
    "SELECT operation, outcome FROM chatbot_bundle_audit WHERE correlation_id=$1 AND organization_id=$2 AND chat_link_id=$3",
    [response.headers()["x-request-id"], a.organizationId, linkId],
  );
  expect(audit.rows).toEqual([{ operation: "export", outcome: "prepared" }]);

  const contextB = await browser.newContext({ baseURL: e2eBaseUrl() });
  try {
    const other = await contextB.newPage();
    expect(
      (
        await other.request.post("/api/auth/login", {
          data: { email: b.adminEmail, password: b.adminPassword },
        })
      ).ok(),
    ).toBe(true);
    const forbidden = await other.request.post(`/api/links/${linkId}/export`, {
      data: { acknowledgeSensitiveContent: true },
    });
    expect([403, 404]).toContain(forbidden.status());
    await other.goto("/liens/importer");
    await other.getByRole("textbox", { name: /Ou coller le JSON/ }).fill(exported);
    await other.getByRole("button", { name: "Prévisualiser", exact: true }).click();
    await expect(other.getByText("Prêt à confirmer", { exact: true })).toBeVisible();
    const renewed = other.waitForResponse(
      (response) =>
        response.url().endsWith("/api/links/import/preview") &&
        response.request().method() === "POST",
    );
    await other.getByRole("button", { name: "Actualiser la prévisualisation" }).click();
    expect((await renewed).ok()).toBe(true);
    await expect(other.getByText("Prêt à confirmer", { exact: true })).toBeVisible();
    await other.getByRole("checkbox", { name: /Je confirme le plan/ }).check();
    await other.getByRole("button", { name: "Importer", exact: true }).click();
    await expect(
      other.getByRole("heading", { name: "Importation réussie", exact: true }),
    ).toBeVisible();
    expect(await linkCount(b.organizationId)).toBe(beforeB + 1);
    expect(await linkCount(a.organizationId)).toBe(beforeA + 1);
  } finally {
    await contextB.close();
  }
});

test("UI05-A1: refus V1 registered HTTP JSON et archive, message UI, aucune création", async ({
  page,
}) => {
  const beforeA = await linkCount(a.organizationId);
  const beforeB = await linkCount(b.organizationId);
  expect(
    (
      await page.request.post("/api/auth/login", {
        data: { email: a.adminEmail, password: a.adminPassword },
      })
    ).ok(),
  ).toBe(true);
  const model = await pool.query<{ id: string }>(
    "SELECT id FROM fiche_collectes WHERE organization_id=$1 ORDER BY id LIMIT 1",
    [a.organizationId],
  );
  const profileId = model.rows[0]?.id;
  if (!profileId) throw new Error("Modèle de profil fixture absent");
  // Only modify the disposable source fixture, never an existing project.
  await pool.query(
    "UPDATE chat_links SET identification_mode='registered', registration_requires_approval=true, registration_two_factor_required=true, profile_model_id=$2 WHERE id=$1 AND organization_id=$3",
    [a.linkId, profileId, a.organizationId],
  );
  await pool.query(
    "UPDATE chat_link_channels SET identification_mode='registered' WHERE link_id=$1 AND channel='page'",
    [a.linkId],
  );
  for (const transport of ["json", "archive"] as const) {
    const response = await page.request.post(`/api/links/${a.linkId}/export`, {
      data: { acknowledgeSensitiveContent: true, includeWebhooks: false, transport },
    });
    expect(response.status()).toBe(400);
    expect(response.headers()["content-disposition"]).toBeUndefined();
    expect(await response.json()).toMatchObject({ code: "registered_bundle_v1_unsupported" });
  }
  await page.goto(`/liens/${a.linkId}/exporter`);
  await page.locator("label.inbox-group-toggle", { hasText: "J’ai vérifié le contenu" }).click();
  await expect(page.getByRole("checkbox", { name: /J’ai vérifié le contenu/ })).toBeChecked();
  const rejected = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/api/links/${a.linkId}/export`) &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Télécharger le JSON" }).click();
  expect((await rejected).status()).toBe(400);
  await expect(page.getByText(REGISTERED_BUNDLE_V1_MESSAGE, { exact: true })).toBeVisible();

  const legacy = structuredClone(example);
  legacy.chatbot.channels.page.identificationMode = "registered";
  const text = JSON.stringify(legacy);
  const options = { bindingOptions: {}, dataOptions: {}, webhookOptions: {} };
  const expected = {
    ok: false,
    readyToImport: false,
    status: "invalid",
    issues: [
      {
        code: "registered_bundle_v1_unsupported",
        path: "/chatbot/channels/page/identificationMode",
      },
    ],
  };
  const json = await page.request.post("/api/links/import/preview", {
    data: { ...options, bundle: text },
  });
  expect(json.status()).toBe(400);
  expect(await json.json()).toEqual(expected);
  const zip = writeChatbotZip(new Map([["chatbot.json", Buffer.from(text)]]));
  const archive = await page.request.post("/api/links/import/archive/preview", {
    headers: archiveHeaders(),
    data: Buffer.from(buildArchiveRequest(options, zip)),
  });
  expect(archive.status()).toBe(400);
  expect(await archive.json()).toEqual(expected);
  await page.goto("/liens/importer");
  await page.getByRole("textbox", { name: /Ou coller le JSON/ }).fill(text);
  await page.getByRole("button", { name: "Prévisualiser", exact: true }).click();
  await expect(page.getByText(REGISTERED_BUNDLE_V1_MESSAGE, { exact: true })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: /Je confirme le plan/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Importer", exact: true })).toHaveCount(0);

  expect(await linkCount(a.organizationId)).toBe(beforeA);
  expect(await linkCount(b.organizationId)).toBe(beforeB);
  const policies = await pool.query(
    "SELECT registration_requires_approval, registration_two_factor_required, profile_model_id FROM chat_links WHERE id=$1 AND organization_id=$2",
    [a.linkId, a.organizationId],
  );
  expect(policies.rows).toEqual([
    {
      registration_requires_approval: true,
      registration_two_factor_required: true,
      profile_model_id: profileId,
    },
  ]);
});
