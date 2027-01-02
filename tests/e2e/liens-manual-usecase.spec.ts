import { expect, type Page, test } from "@playwright/test";
import { Pool } from "pg";
import {
  createChatbotFixture,
  type E2EFixture,
  e2eBaseUrl,
  e2eDatabaseUrl,
} from "./helpers/adr0067-fixtures";

// Scénario réel local : nécessite des templates plateforme importés avec assets.
test.skip(process.env.E2E_MANUAL_USECASE !== "1", "E2E_MANUAL_USECASE=1 requis");

type TemplateRow = { id: string; key: string; name: string; version: string; usecases: string[] };
let fixture: E2EFixture;
let websiteTemplates: TemplateRow[] = [];
let assistantTemplates: TemplateRow[] = [];
let websiteOnlyTemplate: TemplateRow | null = null;

test.beforeAll(async () => {
  const dsn = e2eDatabaseUrl();
  const local = ["localhost", "127.0.0.1", "[::1]"];
  if (
    process.env.DATABASE_URL !== dsn ||
    !local.includes(new URL(dsn).hostname) ||
    !local.includes(new URL(e2eBaseUrl()).hostname)
  ) {
    throw new Error("Serveur et base jetable locaux requis.");
  }
  fixture = await createChatbotFixture();
  const pool = new Pool({ connectionString: dsn });
  try {
    const found = await pool.query<TemplateRow>(
      `SELECT t.id, t.key, t.name, v.version,
              ARRAY(SELECT jsonb_array_elements_text(COALESCE(v.manifest->'supportedUsecase', '["ai_assistant"]'::jsonb))) AS usecases
         FROM visual_templates t
         JOIN visual_template_versions v ON v.template_id = t.id
        WHERE t.owner_organization_id IS NULL AND t.disabled_at IS NULL AND v.disabled_at IS NULL
          AND v.health_status <> 'error'
          AND EXISTS (SELECT 1 FROM visual_template_assets a WHERE a.version_id = v.id)`,
    );
    websiteTemplates = found.rows.filter((row) => row.usecases.includes("website"));
    assistantTemplates = found.rows.filter((row) => row.usecases.includes("ai_assistant"));
    websiteOnlyTemplate =
      found.rows.find((row) => row.usecases.length === 1 && row.usecases[0] === "website") ?? null;
    if (websiteTemplates.length === 0 || assistantTemplates.length === 0) {
      throw new Error("Templates website et assistant réels requis en base locale.");
    }
    const templateIds = [...new Set(found.rows.map((row) => row.id))];
    for (const id of templateIds) {
      await pool.query(
        `INSERT INTO organization_visual_templates (organization_id, template_id, installed_by, installed_at, source)
         VALUES ($1, $2, NULL, now(), 'platform_default') ON CONFLICT DO NOTHING`,
        [fixture.organizationId, id],
      );
    }
  } finally {
    await pool.end();
  }
});

test.afterAll(async () => {
  await fixture?.cleanup();
});

async function login(page: Page): Promise<void> {
  const response = await page.request.post("/api/auth/login", {
    data: { email: fixture.adminEmail, password: fixture.adminPassword },
  });
  expect(response.status()).toBe(200);
}

async function openTemplateOptions(page: Page, orientation: "website" | "assistant") {
  await login(page);
  await page.goto(`/liens/nouveau?orientation=${orientation}`);
  await page.getByRole("textbox", { name: /Nom du projet/ }).fill(`Test ${orientation}`);
  for (let index = 0; index < 6; index += 1) {
    const field = page.locator("label.field").filter({ hasText: /^Modèle visuel/ });
    if ((await field.count()) > 0) break;
    await page.getByRole("button", { name: "Suivant", exact: true }).click();
  }
  const field = page.locator("label.field").filter({ hasText: /^Modèle visuel/ });
  await expect(field).toBeVisible();
  const selectedText = await field.locator(".sel-btn").textContent();
  await field.locator(".sel-btn").click();
  const options = await page.getByRole("option").allTextContents();
  await page.keyboard.press("Escape");
  return { options, selectedText };
}

test("site — seuls les templates supportedUsecase website sont proposés", async ({ page }) => {
  const { options, selectedText } = await openTemplateOptions(page, "website");
  expect(options.some((label) => label.includes("Affichage par défaut"))).toBe(true);
  for (const template of websiteTemplates) {
    expect(options.some((label) => label.includes(`${template.name} (${template.version})`))).toBe(
      true,
    );
  }
  for (const template of assistantTemplates.filter((row) => !row.usecases.includes("website"))) {
    expect(options.some((label) => label.includes(`${template.name} (${template.version})`))).toBe(
      false,
    );
  }
  expect(selectedText ?? "").not.toContain("Starter");
  if (websiteOnlyTemplate !== null) {
    expect(options.join(" ")).toContain(websiteOnlyTemplate.name);
  }
});

test("assistant — les templates ai_assistant restent proposés, pas les templates site seuls", async ({
  page,
}) => {
  const { options } = await openTemplateOptions(page, "assistant");
  expect(options.some((label) => label.includes("Affichage par défaut"))).toBe(true);
  for (const template of assistantTemplates) {
    expect(options.some((label) => label.includes(`${template.name} (${template.version})`))).toBe(
      true,
    );
  }
  if (websiteOnlyTemplate !== null) {
    expect(
      options.some((label) =>
        label.includes(`${websiteOnlyTemplate?.name} (${websiteOnlyTemplate?.version})`),
      ),
    ).toBe(false);
  }
});
