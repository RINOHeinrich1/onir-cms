import { expect, test } from "@playwright/test";
import { Pool } from "pg";
import { createChatbotFixture, type E2EFixture, e2eDatabaseUrl } from "./helpers/adr0067-fixtures";

/**
 * E008 — édition de la configuration unifiée des sources (ADR-0067 §2.5 / §4.9).
 * Prérequis : `E2E_DATABASE_URL` (base jetable migrée) + `E2E_BASE_URL`.
 */
const enabled = process.env.E2E_DATABASE_URL !== undefined;

test.skip(!enabled, "E2E_DATABASE_URL non fourni (base jetable requise)");
test.describe.configure({ mode: "serial" });

let fixture: E2EFixture;
let pool: Pool;

test.beforeAll(async () => {
  fixture = await createChatbotFixture();
  pool = new Pool({ connectionString: e2eDatabaseUrl(), max: 2 });
});

test.afterAll(async () => {
  await pool?.end();
  await fixture?.cleanup();
});

async function openDataStep(page: import("@playwright/test").Page): Promise<void> {
  const [cookieName, cookieValue] = fixture.adminCookie.split("=");
  await page.context().addCookies([
    {
      name: cookieName ?? "",
      value: cookieValue ?? "",
      domain: new URL(process.env.E2E_BASE_URL ?? "http://127.0.0.1:3019").hostname,
      path: "/",
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  const configLoaded = page.waitForResponse(
    (response) => response.url().includes(`/api/links/${fixture.linkId}/config`) && response.ok(),
  );
  await page.goto(`/liens/${fixture.linkId}/modifier`);
  await configLoaded;
  await expect(page.getByRole("navigation", { name: "Étapes de modification" })).toBeVisible();
  await expect(page.getByRole("radio", { name: "Informer avec des sources" })).toBeChecked();
  await page.getByRole("button", { name: /Alimentation/ }).click();
  await expect(page.getByLabel("Données utilisables")).toBeVisible();
}

test("expose la mission et la politique unifiée fournisseur", async ({ page }) => {
  await openDataStep(page);
  const model = page.locator("article.chatbot-unified-model", { hasText: "Fournisseur" });
  const toggle = model.getByRole("checkbox");
  await expect(toggle).toBeChecked();
  await model.getByRole("button", { name: "Configurer" }).click();
  await expect(page.getByLabel("Exploitation : Nom")).toHaveValue("context_and_source");
  await expect(page.getByLabel("Exploitation : Ville")).toHaveValue("context");
  await expect(page.getByLabel("Exploitation : Document")).toHaveValue("excluded");
  await expect(page.getByText("Outil de recherche")).toHaveCount(0);
  await expect(page.getByText(/publication différée/i)).toHaveCount(0);
});

test("enregistre les champs restituables et les recharge sans perte", async ({ page }) => {
  await openDataStep(page);
  const model = page.locator("article.chatbot-unified-model", { hasText: "Fournisseur" });
  await model.getByRole("button", { name: "Configurer" }).click();
  await page.getByLabel("Exploitation : Ville").selectOption("context_and_source");
  await page.getByLabel("Exploitation : Document").selectOption("context");
  await page.getByRole("button", { name: "Terminer" }).click();
  await expect(page.getByRole("navigation", { name: "Étapes de modification" })).toHaveCount(0);

  const stored = await pool.query<{ information_sources: Record<string, unknown> }>(
    `SELECT information_sources FROM chatbot_configs
      WHERE chat_link_id = $1 ORDER BY version DESC LIMIT 1`,
    [fixture.linkId],
  );
  const models = stored.rows[0]?.information_sources as {
    dataSources?: { models?: Record<string, { fieldUsage?: Record<string, string> }> };
  };
  expect(models.dataSources?.models?.fournisseur?.fieldUsage).toMatchObject({
    nom: "context_and_source",
    ville: "context_and_source",
    document: "context",
  });

  await openDataStep(page);
  const reloadedModel = page.locator("article.chatbot-unified-model", { hasText: "Fournisseur" });
  await reloadedModel.getByRole("button", { name: "Configurer" }).click();
  await expect(page.getByLabel("Exploitation : Ville")).toHaveValue("context_and_source");
  await expect(page.getByLabel("Exploitation : Document")).toHaveValue("context");
  await expect(reloadedModel.getByRole("checkbox")).toBeChecked();
});
