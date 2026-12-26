import { expect, test } from "@playwright/test";
import {
  createChatbotFixture,
  type E2EFixture,
  e2eBaseUrl,
  e2eDatabaseUrl,
} from "./helpers/adr0067-fixtures";

// Real local Next/PostgreSQL; the fixture creates its own tenant via HTTP.
test.skip(process.env.E2E_PROJECT_ENTRY !== "1", "E2E_PROJECT_ENTRY=1 requis");

let fixture: E2EFixture;
test.beforeAll(async () => {
  const databaseUrl = e2eDatabaseUrl();
  const url = new URL(databaseUrl);
  const base = new URL(e2eBaseUrl());
  const local = ["127.0.0.1", "localhost", "[::1]"];
  if (
    process.env.DATABASE_URL !== databaseUrl ||
    !local.includes(url.hostname) ||
    !local.includes(base.hostname)
  ) {
    throw new Error("Next et PostgreSQL locaux, base jetable identique requis");
  }
  fixture = await createChatbotFixture();
});

test.afterAll(async () => {
  await fixture?.cleanup();
});

test("UI01/UI02 — liste réelle, trois entrées et quatre variantes visuelles", async ({
  page,
}, testInfo) => {
  const login = await page.request.post("/api/auth/login", {
    data: { email: fixture.adminEmail, password: fixture.adminPassword },
  });
  expect(login.ok()).toBe(true);
  await page.goto("/liens");
  await expect(page.getByRole("heading", { name: "Mes projets", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: fixture.label, exact: true })).toBeVisible();
  const create = page.getByRole("button", { name: "Nouveau projet", exact: true });
  const modal = page.getByRole("dialog", { name: "Créer un projet", exact: true });

  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);
    for (const theme of ["light", "dark"] as const) {
      // The public theme toggle changes the same data-theme attribute.
      await page.evaluate((value) => {
        document.documentElement.dataset.theme = value;
      }, theme);
      const suffix = `${viewport.width}-${theme}`;
      await expect(create).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true);
      await page.screenshot({
        animations: "disabled",
        path: testInfo.outputPath(`projets-${suffix}.png`),
      });
      await create.click();
      await expect(modal).toBeVisible();
      for (const label of ["Créer avec l’IA", "Réutiliser un projet", "Créer manuellement"]) {
        await expect(modal.getByRole("button", { name: new RegExp(label) })).toBeVisible();
      }
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true);
      await page.screenshot({
        animations: "disabled",
        path: testInfo.outputPath(`choix-${suffix}.png`),
      });
      await page.keyboard.press("Escape");
      await expect(modal).toHaveCount(0);
      await expect(create).toBeFocused();
    }
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  const search = page.getByRole("searchbox", { name: "Rechercher un projet" });
  await search.fill("aucun-resultat-ui01");
  await expect(page.getByText("Aucun projet trouvé", { exact: true })).toBeVisible();
  await search.clear();
  await expect(page.getByRole("heading", { name: fixture.label, exact: true })).toBeVisible();
  await create.click();
  await modal.getByRole("button", { name: /Créer manuellement/ }).click();
  await expect(page).toHaveURL(/\/liens\/nouveau$/);
  await expect(page.getByRole("navigation", { name: "Étapes de création" })).toBeVisible();

  await page.goto("/liens");
  await create.click();
  await modal.getByRole("button", { name: /Réutiliser un projet/ }).click();
  await expect(page).toHaveURL(/\/liens\/importer$/);
  await expect(page.getByRole("heading", { name: "Importer un projet" })).toBeVisible();

  await page.goto("/liens");
  await create.click();
  await modal.getByRole("button", { name: /Créer avec l’IA/ }).click();
  await expect(page.getByRole("dialog", { name: "Créer un chatbot avec l’IA" })).toBeVisible();
  await expect(modal).toHaveCount(0);
  // No generation, no provider call, no publication.
});
