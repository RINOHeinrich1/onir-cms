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
  await page
    .getByRole("dialog", { name: "Quel est votre besoin ?" })
    .getByRole("button", { name: "Partir librement" })
    .click();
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
  await expect(page).toHaveURL(/\/projets\/nouveau$/);
  await expect(
    page.getByRole("heading", { name: "Créer mon projet avec l’IA", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "Étapes de création du projet" }),
  ).toBeVisible();
  await expect(modal).toHaveCount(0);
  // No generation, no provider call, no publication.
});

test("UI03 — orientations réelles, absence de brouillon vide et reprise de l’orientation", async ({
  page,
}, testInfo) => {
  const login = await page.request.post("/api/auth/login", {
    data: { email: fixture.adminEmail, password: fixture.adminPassword },
  });
  expect(login.ok()).toBe(true);
  await page.goto("/liens");
  const create = page.getByRole("button", { name: "Nouveau projet", exact: true });
  const modal = page.getByRole("dialog", { name: "Créer un projet", exact: true });
  const orientations = page.getByRole("dialog", { name: "Quel est votre besoin ?", exact: true });
  async function draftIds() {
    const response = await page.request.get("/api/chatbot-drafts");
    expect(response.status()).toBe(200);
    const body = (await response.json()) as { drafts: { id: string }[] };
    return body.drafts.map((draft) => draft.id).sort();
  }
  const initialIds = await draftIds();
  const choices = [
    { id: "assistant", label: "Assistant IA", example: "Ex. Assistant commercial" },
    { id: "website", label: "Site web dynamique", example: "Ex. Site de mon entreprise" },
    { id: "business-monitoring", label: "Suivi de l’activité", example: "Ex. Suivi des ventes" },
  ] as const;
  async function openOrientations() {
    await create.click();
    await modal.getByRole("button", { name: /Créer manuellement/ }).click();
    await expect(orientations).toBeVisible();
    await expect(orientations.getByRole("button", { name: /^Assistant IA/ })).toBeFocused();
  }

  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);
    for (const theme of ["light", "dark"] as const) {
      await page.evaluate((value) => {
        document.documentElement.dataset.theme = value;
      }, theme);
      await openOrientations();
      for (const choice of choices) {
        await expect(
          orientations.getByRole("button", { name: new RegExp(choice.label) }),
        ).toBeVisible();
      }
      await expect(orientations.getByRole("button", { name: "Partir librement" })).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true);
      await page.screenshot({
        animations: "disabled",
        path: testInfo.outputPath(`orientation-${viewport.width}-${theme}.png`),
      });
      await orientations.getByRole("button", { name: "Retour", exact: true }).click();
      await expect(modal.getByRole("button", { name: /Créer manuellement/ })).toBeFocused();
      await modal.getByRole("button", { name: /Créer manuellement/ }).click();
      await page.keyboard.press("Escape");
      await expect(orientations).toHaveCount(0);
      await expect(create).toBeFocused();
    }
  }
  expect(await draftIds()).toEqual(initialIds);
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const choice of choices) {
    await openOrientations();
    await orientations.getByRole("button", { name: new RegExp(choice.label) }).click();
    await expect(page).toHaveURL(new RegExp(`/liens/nouveau\\?orientation=${choice.id}$`));
    await expect(page.locator(".chatbot-page-eyebrow")).toContainText(choice.label);
    await expect(page.getByRole("textbox", { name: /Nom du projet/ })).toHaveAttribute(
      "placeholder",
      choice.example,
    );
    await page.getByRole("button", { name: "Annuler", exact: true }).click();
    await expect(page).toHaveURL(/\/liens$/);
    expect(await draftIds()).toEqual(initialIds);
  }
  for (const query of ["", "?orientation=unknown", "?orientation=assistant&orientation=website"]) {
    await page.goto(`/liens/nouveau${query}`);
    await expect(page.locator(".chatbot-page-eyebrow")).toHaveText(/^Étape /);
    await expect(page.getByRole("textbox", { name: /Nom du projet/ })).toHaveAttribute(
      "placeholder",
      "Ex. Salon IT, Stand, Campagne",
    );
    await page.getByRole("button", { name: "Annuler", exact: true }).click();
    await expect(page).toHaveURL(/\/liens$/);
  }
  expect(await draftIds()).toEqual(initialIds);

  await openOrientations();
  await orientations.getByRole("button", { name: /^Site web dynamique/ }).click();
  await expect(page).toHaveURL(/orientation=website$/);
  const name = page.getByRole("textbox", { name: /Nom du projet/ });
  const createdResponse = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/chatbot-drafts" &&
      response.request().method() === "POST",
  );
  await name.fill("Site UI03");
  const created = await createdResponse;
  expect(created.status()).toBe(201);
  const { draft } = (await created.json()) as {
    draft: { id: string; state: Record<string, unknown> };
  };
  expect(draft.state.projectOrientation).toBe("website");
  expect(draft.state.wizardVersion).toBe(3);
  await expect(page.getByText("Brouillon enregistré", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Annuler", exact: true }).click();
  await expect(page).toHaveURL(/\/liens$/);
  expect(await draftIds()).toEqual([...initialIds, draft.id].sort());

  await page.goto(`/liens/brouillons/${draft.id}`);
  await expect(page.locator(".chatbot-page-eyebrow")).toContainText("Site web dynamique");
  await expect(name).toHaveValue("Site UI03");
  await expect(name).toHaveAttribute("placeholder", "Ex. Site de mon entreprise");
  const updatedResponse = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === `/api/chatbot-drafts/${draft.id}` &&
      response.request().method() === "PATCH",
  );
  await name.fill("Site UI03 repris");
  const updated = await updatedResponse;
  expect(updated.status()).toBe(200);
  expect((await updated.json()).draft.state.projectOrientation).toBe("website");
  await expect(page.getByText("Brouillon enregistré", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Annuler", exact: true }).click();
  await expect(page).toHaveURL(/\/liens$/);
  expect(await draftIds()).toEqual([...initialIds, draft.id].sort());
  const deleted = await page.request.delete(`/api/chatbot-drafts/${draft.id}`);
  expect(deleted.status()).toBe(200);
  expect(await draftIds()).toEqual(initialIds);
});
