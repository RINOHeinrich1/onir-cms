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
test.skip(process.env.E2E_ASSISTANT_OPENING !== "1", "E2E_ASSISTANT_OPENING=1 requis");

type Member = { id: string; email: string; password: string };
type ProjectPayload = ReturnType<typeof linkPayload> & { appUserId?: string };
let fixture: E2EFixture;
let pool: Pool;
let adminId: string;
let reader: Member;
let marketeur: Member;
let appUserId: string;
let specifiqueLabel: string;
let specifiqueUrl: string;
let specifiqueLegacyLabel: string;
let specifiqueLegacyLinkId: string;
let internalActiveLabel: string;
let internalActiveId: string;
let internalDisabledLabel: string;
let internalDisabledId: string;
let internalDisabledLegacyLabel: string;
let internalDisabledLegacyId: string;
let memberCounter = 0;

function hashPassword(password: string): string {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString("hex")}$${scryptSync(password, salt, 64).toString("hex")}`;
}

async function addMember(role: "lecteur" | "marketeur", prefix: string): Promise<Member> {
  memberCounter += 1;
  const suffix = `${Date.now()}-${memberCounter}-${Math.floor(Math.random() * 10_000)}`;
  const email = `${prefix}-${suffix}@example.test`;
  const password = `Opening-${prefix}-${suffix}!`;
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
      [fixture.organizationId, id, role, adminId],
    );
    await pool.query("COMMIT");
    return { id, email, password };
  } catch (error) {
    await pool.query("ROLLBACK");
    throw error;
  }
}

async function createProject(
  label: string,
  mutate: (payload: ProjectPayload) => void,
): Promise<{ id: string; url: string }> {
  const payload: ProjectPayload = linkPayload(label);
  mutate(payload);
  const response = await fetch(`${e2eBaseUrl()}/api/links`, {
    method: "POST",
    headers: { cookie: fixture.adminCookie, "content-type": "application/json" },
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

function specifiquePayload(payload: ProjectPayload): void {
  payload.type = "specifique";
  payload.appUserId = appUserId;
  payload.identificationMode = "contact";
  payload.channels.page.enabled = true;
  payload.channels.page.identificationMode = "contact";
  payload.channels.widget.enabled = false;
}

function internalPayload(payload: ProjectPayload): void {
  payload.identificationMode = "internal";
  payload.channels.page.enabled = true;
  payload.channels.page.identificationMode = "internal";
  payload.channels.widget.enabled = false;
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

function cardByHeading(page: Page, label: string) {
  return page.locator("article.chatbot-card", {
    has: page.getByRole("heading", { name: label, exact: true }),
  });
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

async function closeProjectMenu(card: ReturnType<Page["locator"]>): Promise<void> {
  await card.locator("details.chatbot-card-menu").evaluate((element) => {
    (element as HTMLDetailsElement).open = false;
  });
}

async function assertPublicAssistantContent(page: Page): Promise<void> {
  await expect(page.getByRole("heading", { name: /Discussion avec Dupont/ })).toBeVisible();
  await expect(page.getByPlaceholder("Écrivez votre message…")).toBeVisible();
  await expect(page.getByRole("button", { name: "Envoyer" })).toBeVisible();
}

async function assertInternalAssistantContent(page: Page): Promise<void> {
  await expect(page.getByRole("button", { name: "Ouvrir les conversations" })).toBeVisible();
  const frame = page.locator("iframe.assistant-embed-frame");
  await expect(frame).toBeVisible();
  await expect(frame).toHaveAttribute(
    "src",
    new RegExp(`^/embed/assistant/${internalActiveId}\\?conversation=`),
  );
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

  fixture = await createChatbotFixture();
  pool = new Pool({ connectionString: databaseUrl, max: 2 });
  const admin = await pool.query<{ id: string }>("SELECT id FROM users WHERE email = $1", [
    fixture.adminEmail,
  ]);
  adminId = admin.rows[0]?.id ?? "";
  if (adminId === "") throw new Error("Admin fixture introuvable");

  reader = await addMember("lecteur", "reader-opening");
  marketeur = await addMember("marketeur", "marketeur-opening");

  const appUser = await pool.query<{ id: string }>(
    `INSERT INTO app_users (nom, nature, email, organization_id, link_id)
     VALUES ($1, 'physique', $2, $3, $4) RETURNING id`,
    [
      "Dupont",
      `specifique-opening-${Date.now()}@example.test`,
      fixture.organizationId,
      fixture.linkId,
    ],
  );
  appUserId = appUser.rows[0]?.id ?? "";
  if (appUserId === "") throw new Error("Utilisateur spécifique E2E non créé");

  specifiqueLabel = `Lien spécifique ${Date.now()}`;
  const specifique = await createProject(specifiqueLabel, specifiquePayload);
  specifiqueUrl = specifique.url;

  specifiqueLegacyLabel = `Lien spécifique legacy ${Date.now()}`;
  const specifiqueLegacy = await createProject(specifiqueLegacyLabel, specifiquePayload);
  specifiqueLegacyLinkId = specifiqueLegacy.id;
  await pool.query("UPDATE chat_links SET token_enc = NULL WHERE id = $1", [
    specifiqueLegacyLinkId,
  ]);

  internalActiveLabel = `Assistant interne actif ${Date.now()}`;
  const internalActive = await createProject(internalActiveLabel, internalPayload);
  internalActiveId = internalActive.id;

  internalDisabledLabel = `Assistant interne désactivé ${Date.now()}`;
  const internalDisabled = await createProject(internalDisabledLabel, internalPayload);
  internalDisabledId = internalDisabled.id;
  await pool.query(
    "UPDATE chat_link_channels SET enabled = false WHERE link_id = $1 AND channel = 'page'",
    [internalDisabledId],
  );

  internalDisabledLegacyLabel = `Assistant interne désactivé legacy ${Date.now()}`;
  const internalDisabledLegacy = await createProject(internalDisabledLegacyLabel, internalPayload);
  internalDisabledLegacyId = internalDisabledLegacy.id;
  await pool.query(
    "UPDATE chat_link_channels SET enabled = false WHERE link_id = $1 AND channel = 'page'",
    [internalDisabledLegacyId],
  );
  await pool.query("UPDATE chat_links SET token_enc = NULL WHERE id = $1", [
    internalDisabledLegacyId,
  ]);

  // Autorisation serveur explicite pour que marketeur (chat:use) ouvre
  // réellement l'assistant interne actif; admin est déjà autorisé.
  await pool.query(
    `INSERT INTO chat_link_internal_members (organization_id, link_id, user_id, created_by)
     VALUES ($1, $2, $3, $4)`,
    [fixture.organizationId, internalActiveId, marketeur.id, adminId],
  );
});

test.afterAll(async () => {
  await fixture?.cleanup();
  await pool?.end();
});

test("lecteur : destinations publiques, legacy et assistants internes sans ouverture interdite", async ({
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
  for (const label of [
    specifiqueLabel,
    specifiqueLegacyLabel,
    internalActiveLabel,
    internalDisabledLabel,
    internalDisabledLegacyLabel,
  ]) {
    await expect(page.getByRole("heading", { name: label, exact: true })).toBeVisible();
  }

  // Spécifique public : le menu pointe l'URL publique et la page est fonctionnelle.
  const specifiqueCard = cardByHeading(page, specifiqueLabel);
  const specifiqueMenu = await openProjectMenu(specifiqueCard);
  const specifiqueOpen = specifiqueMenu.getByRole("link", {
    name: "Ouvrir le projet",
    exact: true,
  });
  await expect(specifiqueOpen).toHaveAttribute("href", specifiqueUrl);
  await expect(specifiqueMenu.locator('a[href^="/assistants/"]')).toHaveCount(0);
  const publicHref = await specifiqueOpen.getAttribute("href");
  expect(publicHref).not.toBeNull();
  await closeProjectMenu(specifiqueCard);
  await page.goto(publicHref ?? "");
  await assertPublicAssistantContent(page);
  await page.screenshot({
    animations: "disabled",
    path: testInfo.outputPath("lecteur-specifique-public.png"),
  });

  // Modale : Aperçu ouvre réellement la page publique (nouvel onglet).
  await page.goto("/liens");
  await cardByHeading(page, specifiqueLabel)
    .getByRole("button", { name: "Consulter", exact: true })
    .click();
  const specifiqueDialog = page.getByRole("dialog");
  await expect(specifiqueDialog.getByRole("button", { name: "Aperçu", exact: true })).toBeVisible();
  const publicPopupPromise = context.waitForEvent("page");
  await specifiqueDialog.getByRole("button", { name: "Aperçu", exact: true }).click();
  const publicPopup = await publicPopupPromise;
  await publicPopup.waitForLoadState();
  expect(publicPopup.url()).toBe(specifiqueUrl);
  await assertPublicAssistantContent(publicPopup);
  await publicPopup.close();
  await page.keyboard.press("Escape");

  // Spécifique legacy sans URL : ni ouverture ni régénération pour le lecteur.
  const legacyCard = cardByHeading(page, specifiqueLegacyLabel);
  const legacyMenu = await openProjectMenu(legacyCard);
  await expect(legacyMenu.getByText("Générer le lien", { exact: true })).toHaveCount(0);
  await expect(legacyMenu.getByText("Ouvrir le projet", { exact: true })).toHaveCount(0);
  await closeProjectMenu(legacyCard);
  await legacyCard.getByRole("button", { name: "Consulter", exact: true }).click();
  await expect(
    page.getByRole("dialog").getByRole("button", { name: "Aperçu", exact: true }),
  ).toHaveCount(0);
  await expect(page.getByRole("dialog").getByText(/Régénérer/)).toHaveCount(0);
  await page.keyboard.press("Escape");

  // Assistant interne actif : interdiction chat:use côté lecteur.
  const activeCard = cardByHeading(page, internalActiveLabel);
  const activeMenu = await openProjectMenu(activeCard);
  await expect(activeMenu.getByText("Ouvrir le projet", { exact: true })).toHaveCount(0);
  await closeProjectMenu(activeCard);
  await activeCard.getByRole("button", { name: "Consulter", exact: true }).click();
  await expect(
    page.getByRole("dialog").getByRole("button", { name: "Aperçu", exact: true }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");

  // Assistant interne désactivé (avec URL ou legacy) : aucune ouverture ni régénération.
  for (const label of [internalDisabledLabel, internalDisabledLegacyLabel]) {
    const disabledCard = cardByHeading(page, label);
    const disabledMenu = await openProjectMenu(disabledCard);
    await expect(disabledMenu.getByText("Ouvrir le projet", { exact: true })).toHaveCount(0);
    await expect(disabledMenu.getByText("Générer le lien", { exact: true })).toHaveCount(0);
    await expect(disabledMenu.locator('a[href^="/assistants/"]')).toHaveCount(0);
    await closeProjectMenu(disabledCard);
    await disabledCard.getByRole("button", { name: "Consulter", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("button", { name: "Aperçu", exact: true })).toHaveCount(0);
    await expect(dialog.getByText(/Régénérer/)).toHaveCount(0);
    await page.keyboard.press("Escape");
  }

  // La consultation de la page d'affichage reste autorisée en lecture seule.
  for (const linkId of [internalDisabledId, internalDisabledLegacyId]) {
    const apercu = await page.goto(`/liens/${linkId}/apercu`);
    expect(apercu?.status()).toBe(200);
    await expect(page.getByText("Paramètres d’affichage", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Enregistrer", exact: true })).toBeDisabled();
  }
  await context.close();
});

test("admin et marketeur : spécifique public, legacy régénérable, interne actif réellement ouvrable", async ({
  browser,
}, testInfo) => {
  for (const [role, member] of [
    ["admin", { email: fixture.adminEmail, password: fixture.adminPassword }],
    ["marketeur", marketeur],
  ] as const) {
    if (role === "marketeur") {
      await pool.query("UPDATE chat_links SET token_enc = NULL WHERE id = $1", [
        specifiqueLegacyLinkId,
      ]);
    }
    const context = await browser.newContext({
      baseURL: e2eBaseUrl(),
      viewport: { width: 1440, height: 1000 },
      extraHTTPHeaders: {
        "x-forwarded-for": `10.${randomBytes(1)[0]}.${randomBytes(1)[0]}.${randomBytes(1)[0]}`,
      },
    });
    const page = await context.newPage();
    await loginPage(page, member.email, member.password);
    await page.goto("/liens");

    // Spécifique public : menu + modale vers l'URL publique et contenu réel.
    const specifiqueCard = cardByHeading(page, specifiqueLabel);
    const specifiqueMenu = await openProjectMenu(specifiqueCard);
    const specifiqueOpen = specifiqueMenu.getByRole("link", {
      name: "Ouvrir le projet",
      exact: true,
    });
    await expect(specifiqueOpen).toHaveAttribute("href", specifiqueUrl);
    await expect(specifiqueMenu.locator('a[href^="/assistants/"]')).toHaveCount(0);
    const publicHref = await specifiqueOpen.getAttribute("href");
    expect(publicHref).not.toBeNull();
    await closeProjectMenu(specifiqueCard);
    await page.goto(publicHref ?? "");
    await assertPublicAssistantContent(page);
    await page.goto("/liens");
    const specifiqueCardForModal = cardByHeading(page, specifiqueLabel);
    const specifiqueModalMenu = await openProjectMenu(specifiqueCardForModal);
    await specifiqueModalMenu.getByRole("button", { name: "Analytique", exact: true }).click();
    const specifiqueDialog = page.getByRole("dialog");
    const publicPopupPromise = context.waitForEvent("page");
    await specifiqueDialog.getByRole("button", { name: "Aperçu", exact: true }).click();
    const publicPopup = await publicPopupPromise;
    await publicPopup.waitForLoadState();
    expect(publicPopup.url()).toBe(specifiqueUrl);
    await assertPublicAssistantContent(publicPopup);
    await publicPopup.close();
    await page.keyboard.press("Escape");

    // Spécifique legacy : régénération autorisée (canCreate), URL publique restaurée.
    await page.goto("/liens");
    const legacyCard = cardByHeading(page, specifiqueLegacyLabel);
    const legacyMenu = await openProjectMenu(legacyCard);
    const generate = legacyMenu.getByRole("button", { name: "Générer le lien", exact: true });
    await expect(generate).toBeVisible();
    const regenerateResponse = page.waitForResponse(
      (res) =>
        res.url().endsWith(`/api/links/${specifiqueLegacyLinkId}/copy`) &&
        res.request().method() === "POST",
    );
    await generate.click();
    expect((await regenerateResponse).status()).toBe(200);
    await page.goto("/liens");
    const regeneratedMenu = await openProjectMenu(cardByHeading(page, specifiqueLegacyLabel));
    await expect(
      regeneratedMenu.getByRole("link", { name: "Ouvrir le projet", exact: true }),
    ).toHaveAttribute("href", /\/l\//);
    await expect(regeneratedMenu.getByText("Générer le lien", { exact: true })).toHaveCount(0);

    // Assistant interne actif : menu réel + contenu fonctionnel /assistants/[id].
    await page.goto("/liens");
    const activeCard = cardByHeading(page, internalActiveLabel);
    const activeMenu = await openProjectMenu(activeCard);
    const internalHref = `/assistants/${internalActiveId}`;
    const openInternal = activeMenu.getByRole("link", { name: "Ouvrir le projet", exact: true });
    await expect(openInternal).toHaveAttribute("href", internalHref);
    await page.goto(internalHref);
    await assertInternalAssistantContent(page);
    if (role === "admin") {
      await page.screenshot({
        animations: "disabled",
        path: testInfo.outputPath("admin-assistant-interne.png"),
      });
    }
    await page.goto("/liens");
    const activeCardForModal = cardByHeading(page, internalActiveLabel);
    const activeModalMenu = await openProjectMenu(activeCardForModal);
    await activeModalMenu.getByRole("button", { name: "Analytique", exact: true }).click();
    const activeDialog = page.getByRole("dialog");
    await activeDialog.getByRole("button", { name: "Aperçu", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${internalHref}$`));
    await assertInternalAssistantContent(page);
    await page.goto("/liens");

    // Assistant interne désactivé (URL existante ou legacy) : jamais d'ouverture, même autorisé.
    for (const label of [internalDisabledLabel, internalDisabledLegacyLabel]) {
      const disabledCard = cardByHeading(page, label);
      const disabledMenu = await openProjectMenu(disabledCard);
      await expect(disabledMenu.getByText("Ouvrir le projet", { exact: true })).toHaveCount(0);
      await expect(disabledMenu.getByText("Générer le lien", { exact: true })).toHaveCount(0);
      await expect(disabledMenu.locator('a[href^="/assistants/"]')).toHaveCount(0);
      await closeProjectMenu(disabledCard);
      const menuAgain = await openProjectMenu(disabledCard);
      await menuAgain.getByRole("button", { name: "Analytique", exact: true }).click();
      const disabledDialog = page.getByRole("dialog");
      await expect(disabledDialog).toBeVisible();
      await expect(disabledDialog.getByRole("button", { name: "Aperçu", exact: true })).toHaveCount(
        0,
      );
      await expect(disabledDialog.getByText(/Régénérer/)).toHaveCount(0);
      await page.keyboard.press("Escape");
      await page.goto("/liens");
    }
    const disabledInternalPage = await page.goto(`/assistants/${internalDisabledId}`);
    expect(disabledInternalPage?.status()).toBe(404);

    const apercu = await page.goto(`/liens/${internalDisabledId}/apercu`);
    expect(apercu?.status()).toBe(200);
    await expect(page.getByText("Paramètres d’affichage", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Enregistrer", exact: true })).toBeEnabled();
    await context.close();
  }
});
