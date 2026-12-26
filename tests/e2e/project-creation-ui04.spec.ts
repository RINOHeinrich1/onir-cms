import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { Pool } from "pg";
import {
  createChatbotFixture,
  type E2EFixture,
  e2eBaseUrl,
  e2eDatabaseUrl,
} from "./helpers/adr0067-fixtures";

// No model/provider mock, no API interception. An actual platform template must be imported
// locally by the test operator before launch; only the fixture tenant gets its assignment.
test.skip(process.env.E2E_PROJECT_CREATION_UI04 !== "1", "E2E_PROJECT_CREATION_UI04=1 requis");
let fixture: E2EFixture;
let template: { id: string; version: string; name: string };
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
  const id = process.env.E2E_UI04_TEMPLATE_ID;
  const version = process.env.E2E_UI04_TEMPLATE_VERSION;
  if (!id || !version)
    throw new Error("E2E_UI04_TEMPLATE_ID/VERSION d'un modèle importé réellement requis.");
  const pool = new Pool({ connectionString: dsn });
  try {
    const found = await pool.query<{ id: string; version: string; name: string }>(
      `SELECT t.id, t.name, v.version FROM visual_templates t
         JOIN visual_template_versions v ON v.template_id = t.id
        WHERE t.id = $1 AND v.version = $2 AND t.owner_organization_id IS NULL
          AND t.disabled_at IS NULL AND v.disabled_at IS NULL AND v.health_status <> 'error'
          AND EXISTS (SELECT 1 FROM visual_template_assets a WHERE a.version_id = v.id)`,
      [id, version],
    );
    const row = found.rows[0];
    if (row === undefined) throw new Error("Modèle plateforme/version/assets réels indisponibles.");
    template = row;
    fixture = await createChatbotFixture();
    await pool.query(
      `INSERT INTO organization_visual_templates (organization_id, template_id, installed_by, installed_at, source)
       VALUES ($1, $2, NULL, now(), 'platform_default') ON CONFLICT DO NOTHING`,
      [fixture.organizationId, template.id],
    );
  } finally {
    await pool.end();
  }
});
test.afterAll(async () => {
  await fixture?.cleanup();
});

async function entry(page: Page, orientation: string, label: string, name: string) {
  const login = await page.request.post("/api/auth/login", {
    data: { email: fixture.adminEmail, password: fixture.adminPassword },
  });
  expect(login.status()).toBe(200);
  await page.goto("/liens");
  await page.getByRole("button", { name: "Nouveau projet", exact: true }).click();
  await page.getByRole("button", { name: /Créer manuellement/ }).click();
  await page
    .getByRole("dialog", { name: "Quel est votre besoin ?" })
    .getByRole("button", { name: new RegExp(label) })
    .click();
  await expect(page).toHaveURL(new RegExp(`orientation=${orientation}$`));
  await page.getByRole("textbox", { name: /Nom du projet/ }).fill(name);
}
async function next(page: Page, heading: string) {
  await page.getByRole("button", { name: "Suivant", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: heading, exact: true })).toBeVisible();
}
async function choose(page: Page, label: string, option: string) {
  const field = page.locator("label.field").filter({ hasText: new RegExp(`^${label}`) });
  await field.locator(".sel-btn").click();
  await page.getByRole("option", { name: option, exact: true }).click();
}
async function sources(page: Page) {
  const source = page.getByRole("checkbox", { name: /Fournisseur \(fournisseur\)/ });
  await expect(source).toBeVisible();
  await source.check();
  await expect(source).toBeChecked();
}
async function screenshots(page: Page, testInfo: TestInfo, name: string) {
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);
    for (const theme of ["light", "dark"] as const) {
      await page.evaluate((value) => {
        document.documentElement.dataset.theme = value;
      }, theme);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true);
      await page.screenshot({
        animations: "disabled",
        path: testInfo.outputPath(`${name}-${viewport.width}-${theme}.png`),
      });
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}
type StoredLink = {
  id: string;
  label: string;
  channels: {
    page: {
      identificationMode: string;
      visualTemplateId: string | null;
      visualTemplateVersion: string | null;
    };
    widget: { enabled: boolean };
  };
  registrationTwoFactorRequired: boolean;
  registrationRequiresApproval: boolean;
  profileModelId: string | null;
};
async function createProject(page: Page, name: string, target: "studio" | "list") {
  const result = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/links" && response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Créer le projet", exact: true }).click();
  const response = await result;
  expect(response.status()).toBe(201);
  const sent = response.request().postDataJSON() as Record<string, unknown>;
  expect(sent).not.toHaveProperty("projectOrientation");
  // Avoid reading the response body after navigation. Check the actual stored link by name.
  await expect(page).toHaveURL(target === "studio" ? /\/liens\/[^/]+\/apercu$/ : /\/liens$/);
  if (target === "studio") {
    await expect(page.getByText("Paramètres d’affichage", { exact: true })).toBeVisible();
  }
  const listed = await page.request.get("/api/links");
  expect(listed.status()).toBe(200);
  const matches = ((await listed.json()) as { links: StoredLink[] }).links.filter(
    (item) => item.label === name,
  );
  expect(matches).toHaveLength(1);
  const stored = matches[0];
  if (!stored) throw new Error("Projet absent de la liste persistée.");
  if (target === "studio") await expect(page).toHaveURL(new RegExp(`/liens/${stored.id}/apercu$`));
  return stored;
}

test("site — présentation avant les données, modèle réel, accès anonyme et studio", async ({
  page,
}, testInfo) => {
  const name = "Site UI04";
  await entry(page, "website", "Site web dynamique", name);
  await expect(page.getByRole("heading", { level: 1, name: "Votre site" })).toBeVisible();
  await expect(page.locator("details.project-advanced").first()).not.toHaveAttribute("open", "");
  await next(page, "Présentation et accès");
  await choose(page, "Modèle visuel", "Affichage par défaut");
  await choose(page, "Modèle visuel", `${template.name} (${template.version})`);
  await choose(page, "Identification", "Anonyme");
  await screenshots(page, testInfo, "site-presentation");
  await next(page, "Contenus et données");
  await page.getByRole("button", { name: "Suivant", exact: true }).click();
  await expect(
    page
      .getByText("Activez au moins une source d’information pour cette opération.", { exact: true })
      .first(),
  ).toBeVisible();
  await sources(page);
  await next(page, "Options avancées");
  await next(page, "Vérifier le projet");
  await expect(
    page
      .locator(".chatbot-summary dd")
      .filter({ hasText: template.name })
      .filter({ hasText: "Anonyme" }),
  ).toBeVisible();
  const stored = await createProject(page, name, "studio");
  expect(stored.channels.page).toMatchObject({
    identificationMode: "anonymous",
    visualTemplateId: template.id,
    visualTemplateVersion: template.version,
  });
});

test("suivi — données avant l’affichage, accès interne explicite et studio", async ({
  page,
}, testInfo) => {
  const name = "Suivi UI04";
  await entry(page, "business-monitoring", "Suivi de l’activité", name);
  await next(page, "Données métier");
  await sources(page);
  await screenshots(page, testInfo, "suivi-donnees");
  await next(page, "Affichage et accès");
  await choose(page, "Identification", "Interne ONIR-CMS");
  await expect(page.getByRole("checkbox", { name: /Widget intégrable/ })).toBeDisabled();
  await next(page, "Options avancées");
  await next(page, "Vérifier le projet");
  const stored = await createProject(page, name, "studio");
  expect(stored.channels.page.identificationMode).toBe("internal");
  expect(stored.channels.widget.enabled).toBe(false);
});

test("assistant — rôle et mission, compte inscrit et 2FA conservés après reprise puis création", async ({
  page,
}, testInfo) => {
  const name = "Assistant UI04";
  await entry(page, "assistant", "Assistant IA", name);
  await expect(page.getByRole("heading", { level: 1, name: "Votre assistant" })).toBeVisible();
  await screenshots(page, testInfo, "assistant-mission");
  await next(page, "Connaissances");
  await sources(page);
  await next(page, "IA & secours");
  await next(page, "Diffusion et accès");
  await choose(page, "Identification", "Utilisateur inscrit");
  await page.getByRole("button", { name: "Suivant", exact: true }).click();
  await expect(
    page
      .getByText("Choisissez un modèle de fiches de profil pour le mode Utilisateur inscrit.", {
        exact: true,
      })
      .first(),
  ).toBeVisible();
  await page.getByRole("button", { name: "Modèle de fiches de profil", exact: true }).click();
  await page.getByRole("option", { name: "Fournisseur (v1)", exact: true }).click();
  await page.getByRole("checkbox", { name: /Validation par un administrateur requise/ }).check();
  await page.getByRole("checkbox", { name: /2FA obligatoire par email/ }).check();
  let draftId = "";
  let profileId = "";
  await expect
    .poll(async () => {
      const response = await page.request.get("/api/chatbot-drafts");
      expect(response.status()).toBe(200);
      const { drafts } = (await response.json()) as {
        drafts: { id: string; label: string; state: Record<string, unknown> }[];
      };
      const draft = drafts.find((item) => item.label === name);
      if (
        draft?.state.registrationTwoFactorRequired === true &&
        draft.state.registrationRequiresApproval === true &&
        typeof draft.state.profileModelId === "string" &&
        draft.state.profileModelId !== "" &&
        draft.state.step === 4
      ) {
        draftId = draft.id;
        profileId = draft.state.profileModelId;
        return true;
      }
      return false;
    })
    .toBe(true);
  await expect(page.getByText("Brouillon enregistré", { exact: true })).toBeVisible();
  await page.goto(`/liens/brouillons/${draftId}`);
  await expect(page.getByRole("heading", { level: 1, name: "Diffusion et accès" })).toBeVisible();
  await expect(
    page.getByRole("checkbox", { name: /Validation par un administrateur requise/ }),
  ).toBeChecked();
  await expect(page.getByRole("checkbox", { name: /2FA obligatoire par email/ })).toBeChecked();
  await expect(
    page.getByRole("button", { name: "Modèle de fiches de profil", exact: true }),
  ).toContainText("Fournisseur (v1)");
  await next(page, "Vérifier le projet");
  const stored = await createProject(page, name, "list");
  expect(stored.channels.page.identificationMode).toBe("registered");
  expect(stored.registrationTwoFactorRequired).toBe(true);
  expect(stored.registrationRequiresApproval).toBe(true);
  expect(stored.profileModelId).toBe(profileId);
  const drafts = await page.request.get("/api/chatbot-drafts");
  expect(
    ((await drafts.json()) as { drafts: { id: string }[] }).drafts.some(
      (entry) => entry.id === draftId,
    ),
  ).toBe(false);
});
