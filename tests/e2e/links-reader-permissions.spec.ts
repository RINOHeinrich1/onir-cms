import { randomBytes, scryptSync } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { Pool } from "pg";
import {
  createChatbotFixture,
  type E2EFixture,
  e2eBaseUrl,
  e2eDatabaseUrl,
  linkPayload,
} from "./helpers/adr0067-fixtures";

// Real local Next/PostgreSQL; fixtures create isolated tenants via HTTP and SQL.
test.skip(process.env.E2E_LINKS_PERMISSIONS !== "1", "E2E_LINKS_PERMISSIONS=1 requis");

type Member = { id: string; email: string; password: string };
let fixtureA: E2EFixture;
let fixtureB: E2EFixture;
let pool: Pool;
let adminId: string;
let reader: Member;
let marketeur: Member;
let providerLabel: string;
let draftLabel: string;
let draftId: string;
let internalLabel: string;
let disabledInternalLabel: string;
let disabledInternalLinkId: string;
let memberCounter = 0;

function hashPassword(password: string): string {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString("hex")}$${scryptSync(password, salt, 64).toString("hex")}`;
}

async function addMember(
  organizationId: string,
  createdBy: string,
  role: "lecteur" | "marketeur",
  prefix: string,
): Promise<Member> {
  memberCounter += 1;
  const suffix = `${Date.now()}-${memberCounter}-${Math.floor(Math.random() * 10_000)}`;
  const email = `${prefix}-${suffix}@example.test`;
  const password = `Permissions-${prefix}-${suffix}!`;
  await pool.query("BEGIN");
  try {
    const user = await pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, role, must_change_password, actif, is_super_admin)
       VALUES ($1, $2, $3, false, true, false) RETURNING id`,
      [email, hashPassword(password), role],
    );
    const id = user.rows[0]?.id;
    if (id === undefined) throw new Error("Utilisateur E2E non créé");
    await pool.query(
      `INSERT INTO organization_members (organization_id, user_id, role, created_by)
       VALUES ($1, $2, $3, $4)`,
      [organizationId, id, role, createdBy],
    );
    await pool.query("COMMIT");
    return { id, email, password };
  } catch (error) {
    await pool.query("ROLLBACK");
    throw error;
  }
}

async function createProject(
  cookie: string,
  label: string,
  mutate: (payload: ReturnType<typeof linkPayload>) => void,
): Promise<{ id: string; url: string }> {
  const payload = linkPayload(label);
  mutate(payload);
  const response = await fetch(`${e2eBaseUrl()}/api/links`, {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (response.status !== 201) {
    throw new Error(
      `Création projet E2E impossible (${response.status}) : ${await response.text()}`,
    );
  }
  const json = (await response.json()) as { link: { id: string }; url: string };
  return { id: json.link.id, url: json.url };
}

async function createDraft(cookie: string, label: string): Promise<string> {
  const response = await fetch(`${e2eBaseUrl()}/api/chatbot-drafts`, {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ label, state: {} }),
  });
  if (response.status !== 201) {
    throw new Error(
      `Création brouillon E2E impossible (${response.status}) : ${await response.text()}`,
    );
  }
  const json = (await response.json()) as { draft: { id: string } };
  return json.draft.id;
}

async function loginPage(page: Page, email: string, password: string): Promise<void> {
  const response = await page.request.post("/api/auth/login", {
    data: { email, password },
    headers: {
      "x-forwarded-for": `10.${randomBytes(1)[0]}.${randomBytes(1)[0]}.${randomBytes(1)[0]}`,
    },
  });
  expect(response.status()).toBe(200);
}

async function openProjectMenu(card: ReturnType<Page["locator"]>) {
  await card.locator("summary.chatbot-card-menu-trigger").click();
  const groups = card.locator(".action-menu-group");
  for (let index = 0; index < (await groups.count()); index += 1) {
    const group = groups.nth(index);
    if ((await group.getAttribute("open")) === null) await group.locator("summary").click();
  }
  return card.locator(".action-menu-panel");
}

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

  fixtureA = await createChatbotFixture();
  fixtureB = await createChatbotFixture();
  pool = new Pool({ connectionString: databaseUrl, max: 2 });
  const admin = await pool.query<{ id: string }>("SELECT id FROM users WHERE email = $1", [
    fixtureA.adminEmail,
  ]);
  adminId = admin.rows[0]?.id ?? "";
  if (adminId === "") throw new Error("Admin fixture introuvable");

  reader = await addMember(fixtureA.organizationId, adminId, "lecteur", "reader");
  marketeur = await addMember(fixtureA.organizationId, adminId, "marketeur", "marketeur");

  providerLabel = `Fournisseur secret UI ${Date.now()}`;
  const provider = await pool.query<{ id: string }>(
    `INSERT INTO ai_providers
       (organization_id, label, preset, dialect, base_url, api_key_ciphertext, api_key_iv,
        api_key_tag, api_key_hint, default_model, created_by)
     VALUES ($1, $2, 'openai', 'openai', 'https://api.example.test/v1', 'x', 'x', 'x', '', 'gpt-test', $3)
     RETURNING id`,
    [fixtureA.organizationId, providerLabel, adminId],
  );
  const providerId = provider.rows[0]?.id;
  if (providerId === undefined) throw new Error("Fournisseur E2E non créé");
  await pool.query(
    "UPDATE chat_links SET ai_provider_id = $2, ai_model = 'gpt-test' WHERE id = $1",
    [fixtureA.linkId, providerId],
  );

  draftLabel = `Brouillon lecture ${Date.now()}`;
  draftId = await createDraft(fixtureA.adminCookie, draftLabel);

  internalLabel = `Assistant interne lecture ${Date.now()}`;
  await createProject(fixtureA.adminCookie, internalLabel, (payload) => {
    payload.identificationMode = "internal";
    payload.channels.page.enabled = true;
    payload.channels.page.identificationMode = "internal";
    payload.channels.widget.enabled = false;
  });

  disabledInternalLabel = `Assistant interne désactivé ${Date.now()}`;
  const disabledInternal = await createProject(
    fixtureA.adminCookie,
    disabledInternalLabel,
    (payload) => {
      payload.identificationMode = "internal";
      payload.channels.page.enabled = true;
      payload.channels.page.identificationMode = "internal";
      payload.channels.widget.enabled = false;
    },
  );
  disabledInternalLinkId = disabledInternal.id;
  await pool.query(
    "UPDATE chat_link_channels SET enabled = false WHERE link_id = $1 AND channel = 'page'",
    [disabledInternalLinkId],
  );
});

test.afterAll(async () => {
  await fixtureA?.cleanup();
  await fixtureB?.cleanup();
  await pool?.end();
});

test("lecteur : consultation seule, permissions réelles, isolement organisation", async ({
  browser,
}, testInfo) => {
  const context = await browser.newContext({
    baseURL: e2eBaseUrl(),
    viewport: { width: 1440, height: 1000 },
    extraHTTPHeaders: {
      "x-forwarded-for": `10.${randomBytes(1)[0]}.${randomBytes(1)[0]}.${randomBytes(1)[0]}`,
    },
  });
  const page = await context.newPage();
  await loginPage(page, reader.email, reader.password);

  const response = await page.goto("/liens");
  expect(response?.status()).toBe(200);
  await expect(page.getByRole("heading", { name: "Mes projets", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: fixtureA.label, exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: draftLabel, exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: internalLabel, exact: true })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: disabledInternalLabel, exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: fixtureB.label, exact: true })).toHaveCount(0);
  expect(await page.content()).not.toContain(providerLabel);

  await expect(page.getByRole("button", { name: "Nouveau projet", exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Importer un projet", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Sélectionner", exact: true })).toHaveCount(0);
  await expect(page.locator(".chatbot-card-select")).toHaveCount(0);
  await expect(page.locator(".links-selection-toolbar")).toHaveCount(0);

  const projectCard = page.locator("article.chatbot-card", {
    has: page.getByRole("heading", { name: fixtureA.label, exact: true }),
  });
  await expect(projectCard.getByRole("button", { name: "Consulter", exact: true })).toBeVisible();
  await expect(projectCard.getByRole("button", { name: "Gérer", exact: true })).toHaveCount(0);

  const draftCard = page.locator("article.chatbot-card", {
    has: page.getByRole("heading", { name: draftLabel, exact: true }),
  });
  await expect(draftCard.getByText("Brouillon", { exact: true })).toBeVisible();
  await expect(draftCard.getByText(/Création en cours · Étape \d+ \/ \d+/)).toBeVisible();
  await expect(draftCard.getByText(/Sauvegardé le/)).toBeVisible();
  await expect(draftCard.getByRole("button", { name: /Reprendre/ })).toHaveCount(0);
  await expect(draftCard.getByRole("button", { name: /Supprimer/ })).toHaveCount(0);
  await expect(draftCard.locator(".chatbot-card-menu")).toHaveCount(0);

  const search = page.getByRole("searchbox", { name: "Rechercher un projet" });
  await search.fill(draftLabel);
  await expect(page.getByRole("heading", { name: draftLabel, exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: fixtureA.label, exact: true })).toHaveCount(0);
  await search.fill("aucun-resultat-lecteur");
  await expect(page.getByText("Aucun projet trouvé", { exact: true })).toBeVisible();
  await search.clear();
  await expect(page.getByRole("heading", { name: fixtureA.label, exact: true })).toBeVisible();

  // Project actions: allowed read/copy items only, no forbidden groups or entries.
  const projectMenu = await openProjectMenu(projectCard);
  for (const allowed of [
    "Données associées",
    "Paramètres d’affichage",
    "Gérer les utilisateurs",
    "Conversations",
    "Analytique",
    "Ouvrir le projet",
    "Copier le lien",
  ]) {
    await expect(projectMenu.getByText(allowed, { exact: true }).first()).toBeVisible();
  }
  for (const forbidden of [
    "Intelligence artificielle",
    "Méthode d’identification",
    "Confidentialité",
    "Déploiement standalone",
    "Exporter le JSON",
    "Désactiver",
    "Activer",
    "Supprimer",
    "Générer le lien",
  ]) {
    await expect(projectMenu.getByText(forbidden, { exact: true })).toHaveCount(0);
  }
  await page.keyboard.press("Escape");

  // Read-only analysis modal: no edit/regenerate, no forbidden provider list leak.
  await projectCard.getByRole("button", { name: "Consulter", exact: true }).click();
  const analysis = page.getByRole("dialog");
  await expect(analysis.getByRole("heading", { name: "Analyse du chatbot" })).toBeVisible();
  await expect(analysis.getByText(/Non consultable/)).toBeVisible();
  await expect(analysis.getByText(/Fournisseur indisponible/)).toHaveCount(0);
  await expect(analysis.getByText(providerLabel)).toHaveCount(0);
  await expect(analysis.getByRole("button", { name: "Modifier", exact: true })).toHaveCount(0);
  await expect(analysis.getByRole("button", { name: /Régénérer/ })).toHaveCount(0);
  await expect(
    analysis.getByRole("button", { name: "Voir les conversations", exact: true }),
  ).toBeVisible();
  await expect(
    analysis.getByRole("button", { name: "Voir les données associées", exact: true }),
  ).toBeVisible();
  await page.screenshot({
    animations: "disabled",
    path: testInfo.outputPath("lecteur-analyse.png"),
  });
  await page.keyboard.press("Escape");

  // Internal assistant: opening requires chat:use.
  const internalCard = page.locator("article.chatbot-card", {
    has: page.getByRole("heading", { name: internalLabel, exact: true }),
  });
  const internalMenu = await openProjectMenu(internalCard);
  await expect(internalMenu.getByText("Ouvrir le projet", { exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await internalCard.getByRole("button", { name: "Consulter", exact: true }).click();
  const internalAnalysis = page.getByRole("dialog");
  await expect(internalAnalysis.getByRole("heading", { name: "Analyse du chatbot" })).toBeVisible();
  await expect(internalAnalysis.getByRole("button", { name: "Aperçu", exact: true })).toHaveCount(
    0,
  );
  await page.keyboard.press("Escape");

  const disabledInternalCard = page.locator("article.chatbot-card", {
    has: page.getByRole("heading", { name: disabledInternalLabel, exact: true }),
  });
  const disabledInternalMenu = await openProjectMenu(disabledInternalCard);
  await expect(disabledInternalMenu.getByText("Ouvrir le projet", { exact: true })).toHaveCount(0);
  await expect(disabledInternalMenu.getByText("Copier le lien", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await disabledInternalCard.getByRole("button", { name: "Consulter", exact: true }).click();
  const disabledInternalAnalysis = page.getByRole("dialog");
  await expect(
    disabledInternalAnalysis.getByRole("heading", { name: "Analyse du chatbot" }),
  ).toBeVisible();
  await expect(
    disabledInternalAnalysis.getByRole("button", { name: "Aperçu", exact: true }),
  ).toHaveCount(0);
  expect(new URL(page.url()).pathname).toBe("/liens");
  await page.keyboard.press("Escape");

  await page.screenshot({
    animations: "disabled",
    path: testInfo.outputPath("lecteur-liens.png"),
    fullPage: true,
  });

  // Forbidden direct routes redirect; allowed read/display routes remain accessible.
  for (const forbiddenPath of [
    "/liens/nouveau",
    "/liens/nouveau?orientation=website",
    "/liens/importer",
    `/liens/${fixtureA.linkId}/modifier`,
    `/liens/${fixtureA.linkId}/identification`,
    `/liens/${fixtureA.linkId}/confidentialite`,
    `/liens/${fixtureA.linkId}/deploiement-standalone`,
    `/liens/${fixtureA.linkId}/exporter`,
    `/liens/brouillons/${draftId}`,
  ]) {
    await page.goto(forbiddenPath);
    expect(new URL(page.url()).pathname).toBe("/liens");
  }
  await page.goto(`/assistants/${fixtureA.linkId}`);
  expect(new URL(page.url()).pathname).toBe("/dashboard");

  const apercu = await page.goto(`/liens/${fixtureA.linkId}/apercu`);
  expect(apercu?.status()).toBe(200);
  await expect(page.getByText("Paramètres d’affichage", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Enregistrer", exact: true })).toBeDisabled();
  await expect(
    page.getByText(/La modification est réservée aux personnes autorisées/),
  ).toBeVisible();
  const disabledInternalApercu = await page.goto(`/liens/${disabledInternalLinkId}/apercu`);
  expect(disabledInternalApercu?.status()).toBe(200);
  await expect(page.getByText("Paramètres d’affichage", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Enregistrer", exact: true })).toBeDisabled();
  expect((await page.goto(`/donnees?lien=${fixtureA.linkId}`))?.status()).toBe(200);
  expect((await page.goto("/utilisateurs"))?.status()).toBe(200);
  expect(
    (
      await page.goto(`/conversations?lien=${encodeURIComponent(fixtureA.label)}&grouper=0`)
    )?.status(),
  ).toBe(200);

  // Another tenant is not readable.
  const otherTenant = await page.goto(`/liens/${fixtureB.linkId}/apercu`);
  expect(otherTenant?.status()).toBe(404);

  // Server-side permissions remain authoritative.
  const denied: Array<[string, string, number]> = [
    ["POST", "/api/links", 403],
    ["PATCH", `/api/links/${fixtureA.linkId}`, 403],
    ["DELETE", `/api/links/${fixtureA.linkId}`, 403],
    ["DELETE", "/api/links", 403],
    ["POST", `/api/links/${fixtureA.linkId}/copy`, 403],
    ["POST", "/api/chatbot-drafts", 403],
    ["PATCH", `/api/chatbot-drafts/${draftId}`, 403],
    ["DELETE", `/api/chatbot-drafts/${draftId}`, 403],
    ["POST", `/api/links/${fixtureA.linkId}/export`, 403],
    ["GET", "/api/ai/providers", 403],
    ["GET", `/api/links/${fixtureB.linkId}/widget-code`, 404],
  ];
  for (const [method, path, status] of denied) {
    const res = await page.request.fetch(path, {
      method,
      data:
        method === "GET"
          ? undefined
          : path === "/api/links" && method === "DELETE"
            ? { ids: [fixtureA.linkId] }
            : path.endsWith("/export")
              ? { acknowledgeSensitiveContent: true, includeWebhooks: false }
              : {},
    });
    expect(res.status(), `${method} ${path}`).toBe(status);
  }
  const listLinks = await page.request.get("/api/links");
  expect(listLinks.status()).toBe(200);
  const listJson = (await listLinks.json()) as { links: Array<{ id: string }> };
  expect(listJson.links.some((link) => link.id === fixtureB.linkId)).toBe(false);
  expect((await page.request.get("/api/chatbot-drafts")).status()).toBe(200);

  await context.close();
});

test("admin et marketeur : toutes leurs fonctionnalités restent disponibles", async ({
  browser,
}, testInfo) => {
  for (const [role, member] of [
    ["admin", { email: fixtureA.adminEmail, password: fixtureA.adminPassword }],
    ["marketeur", marketeur],
  ] as const) {
    const context = await browser.newContext({
      baseURL: e2eBaseUrl(),
      viewport: { width: 1440, height: 1000 },
      extraHTTPHeaders: {
        "x-forwarded-for": `10.${randomBytes(1)[0]}.${randomBytes(1)[0]}.${randomBytes(1)[0]}`,
      },
    });
    const page = await context.newPage();
    await loginPage(page, member.email, member.password);
    const response = await page.goto("/liens");
    expect(response?.status()).toBe(200);
    await expect(page.getByRole("heading", { name: "Mes projets", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: fixtureA.label, exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: draftLabel, exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Nouveau projet", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Importer un projet", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Sélectionner", exact: true })).toBeVisible();

    const projectCard = page.locator("article.chatbot-card", {
      has: page.getByRole("heading", { name: fixtureA.label, exact: true }),
    });
    await expect(projectCard.getByRole("button", { name: "Gérer", exact: true })).toBeVisible();
    await expect(projectCard.getByRole("button", { name: "Consulter", exact: true })).toHaveCount(
      0,
    );

    const draftCard = page.locator("article.chatbot-card", {
      has: page.getByRole("heading", { name: draftLabel, exact: true }),
    });
    await expect(draftCard.getByRole("button", { name: /Reprendre/ }).first()).toBeVisible();
    await draftCard.locator("summary.chatbot-card-menu-trigger").click();
    await expect(
      draftCard
        .locator(".action-menu-panel")
        .getByRole("button", { name: "Supprimer", exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Escape");

    const projectMenu = await openProjectMenu(projectCard);
    for (const entry of [
      "Intelligence artificielle",
      "Données associées",
      "Paramètres d’affichage",
      "Gérer les utilisateurs",
      "Méthode d’identification",
      "Confidentialité",
      "Conversations",
      "Analytique",
      "Ouvrir le projet",
      "Copier le lien",
      "Déploiement standalone",
      "Exporter le JSON",
      "Désactiver",
      "Supprimer",
    ]) {
      await expect(projectMenu.getByText(entry, { exact: true }).first()).toBeVisible();
    }
    await projectMenu.getByRole("button", { name: "Analytique", exact: true }).click();
    const analysis = page.getByRole("dialog");
    await expect(analysis.getByRole("heading", { name: "Analyse du chatbot" })).toBeVisible();
    await expect(analysis.getByRole("button", { name: "Modifier", exact: true })).toBeVisible();
    await expect(analysis.getByText(providerLabel)).toBeVisible();
    await expect(analysis.getByText(/Non consultable/)).toHaveCount(0);
    if (role === "admin") {
      await page.screenshot({
        animations: "disabled",
        path: testInfo.outputPath("admin-analyse.png"),
      });
    }
    await page.keyboard.press("Escape");

    const disabledInternalCard = page.locator("article.chatbot-card", {
      has: page.getByRole("heading", { name: disabledInternalLabel, exact: true }),
    });
    const disabledInternalMenu = await openProjectMenu(disabledInternalCard);
    await expect(disabledInternalMenu.getByText("Ouvrir le projet", { exact: true })).toHaveCount(
      0,
    );
    await expect(disabledInternalMenu.getByText("Générer le lien", { exact: true })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await disabledInternalCard.locator("summary.chatbot-card-menu-trigger").click();
    const disabledInternalPanel = disabledInternalCard.locator(".action-menu-panel");
    await disabledInternalPanel.getByRole("button", { name: "Analytique", exact: true }).click();
    const disabledInternalAnalysis = page.getByRole("dialog");
    await expect(disabledInternalAnalysis).toBeVisible();
    await expect(
      disabledInternalAnalysis.getByRole("button", { name: "Aperçu", exact: true }),
    ).toHaveCount(0);
    await expect(disabledInternalAnalysis.getByText(/Régénérer/)).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.goto("/liens");

    // Selection mode stays available for authorized roles.
    await page.getByRole("button", { name: "Sélectionner", exact: true }).click();
    await expect(page.locator(".chatbot-card-select").first()).toBeVisible();
    await page.getByRole("button", { name: "Terminer", exact: true }).click();
    await expect(page.locator(".chatbot-card-select")).toHaveCount(0);

    // Authorized direct pages remain accessible.
    for (const allowedPath of [
      "/liens/nouveau",
      "/liens/importer",
      `/liens/${fixtureA.linkId}/modifier`,
      `/liens/${fixtureA.linkId}/identification`,
      `/liens/${fixtureA.linkId}/confidentialite`,
      `/liens/${fixtureA.linkId}/deploiement-standalone`,
      `/liens/${fixtureA.linkId}/exporter`,
    ]) {
      const res = await page.goto(allowedPath);
      expect(res?.status(), `${role} ${allowedPath}`).toBe(200);
    }
    await page.goto("/liens");
    if (role === "admin") {
      await page.screenshot({
        animations: "disabled",
        path: testInfo.outputPath("admin-liens.png"),
        fullPage: true,
      });
    }
    await context.close();
  }
});
