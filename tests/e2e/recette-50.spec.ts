import { expect, test } from "@playwright/test";

test("recette 50 : liste et vue filtrable", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill(process.env.RECETTE50_EMAIL ?? "");
  await page.locator('input[name="password"]').fill(process.env.RECETTE50_PASS ?? "");
  await page.getByRole("button", { name: /connexion|connecter|se connecter/i }).click();
  await page.waitForLoadState("networkidle");
  await page.goto("/donnees?onglet=vues");
  await expect(page.getByText("RECETTE-S01", { exact: false }).first()).toBeVisible();
  await page.goto("/donnees/vues-metier/083a8ab7-d542-4cfb-ac97-04f752645a16");
  await expect(page.getByText("Paramètres de l’analyse", { exact: false })).toBeVisible();
  await page.getByLabel("Recherche sur le nom").fill("chaise");
  await page.getByRole("button", { name: "Exécuter l’analyse" }).click();
  await page.waitForTimeout(1500);
  const body = await page.locator("body").innerText();
  console.log("RECETTE50_BODY", body.slice(0, 2000));
});
