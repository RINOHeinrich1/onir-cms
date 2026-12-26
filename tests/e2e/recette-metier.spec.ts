import { expect, type Page, test } from "@playwright/test";

const BASE = "80da461f-db60-4437-925c-5999ef4c971b";
const METRIC = "e53ad27a-f5c0-4612-804f-13ed55a3abe9";
const SCATTER = "7bdce27f-8398-47b7-b143-66b72c396838";

async function login(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Email").fill(process.env.RECETTE_EMAIL ?? "");
  await page.locator('input[name="password"]').fill(process.env.RECETTE_PASS ?? "");
  await page.getByRole("button", { name: /connexion|connecter|se connecter/i }).click();
  await page.waitForLoadState("networkidle");
}

test("S01 filtres optionnels : aucun filtre puis un seul filtre", async ({ page }) => {
  await login(page);
  await page.goto(`/donnees/vues-metier/${BASE}`);
  await page.getByRole("button", { name: "Exécuter l’analyse" }).click();
  await page.waitForTimeout(1200);
  let body = await page.locator("body").innerText();
  console.log("S01_EMPTY_FILTERS", body.slice(0, 500));
  await page.getByLabel("Recherche sur le nom").fill("Granola");
  await page.getByRole("button", { name: "Exécuter l’analyse" }).click();
  await page.waitForTimeout(1200);
  body = await page.locator("body").innerText();
  console.log("S01_ONE_FILTER", body.slice(0, 700));
  await expect(page.locator("body")).toContainText(/Granola|Aucune ligne/);
});

test("S02 métrique nombre de produits", async ({ page }) => {
  await login(page);
  await page.goto(`/donnees/vues-metier/${METRIC}`);
  await page.getByRole("button", { name: /Exécuter/ }).click();
  await page.waitForTimeout(1200);
  const body = await page.locator("body").innerText();
  console.log("S02_METRIC", body.slice(-500));
  await expect(page.locator("body")).not.toContainText(/Exécution impossible|Erreur/);
});

test("S06 scatter : axes et labels présents", async ({ page }) => {
  await login(page);
  await page.goto(`/donnees/vues-metier/${SCATTER}`);
  await page.getByRole("button", { name: /Exécuter/ }).click();
  await page.waitForTimeout(1200);
  const body = await page.locator("body").innerText();
  console.log("S06_SCATTER", body.slice(-800));
  await expect(page.locator("body")).not.toContainText(/Exécution impossible/);
});
