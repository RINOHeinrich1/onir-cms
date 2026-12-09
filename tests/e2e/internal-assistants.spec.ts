import { expect, test } from "@playwright/test";
import { Pool } from "pg";
import { createChatbotFixture, e2eDatabaseUrl } from "./helpers/adr0067-fixtures";

const enabled = (process.env.E2E_DATABASE_URL ?? process.env.TEST_DATABASE_URL) !== undefined;

test.skip(!enabled, "Base E2E non configurée");

test("assistant interne — accès backoffice, reprise et vues admin", async ({ page, request }) => {
  const fixture = await createChatbotFixture();
  const pool = new Pool({ connectionString: e2eDatabaseUrl(), max: 2 });
  try {
    await pool.query("UPDATE chat_links SET identification_mode = 'internal' WHERE id = $1", [
      fixture.linkId,
    ]);
    await pool.query(
      `UPDATE chat_link_channels
          SET identification_mode = 'internal',
              enabled = (channel = 'page')
        WHERE link_id = $1`,
      [fixture.linkId],
    );

    const publicPage = await request.get(`/l/${fixture.linkToken}`);
    expect(publicPage.status()).toBe(404);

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
    await page.goto("/dashboard");

    await page.goto(`/assistants/${fixture.linkId}`);
    await expect(page.getByRole("button", { name: /Ouvrir les conversations/i })).toBeVisible();

    await page.goto("/mes-assistants");
    await expect(page.getByRole("link", { name: new RegExp(fixture.label) }).first()).toBeVisible();

    await page.goto("/mes-conversations");
    await expect(page.getByRole("link", { name: new RegExp(fixture.label) }).first()).toBeVisible();

    await page.goto("/conversations-internes");
    await expect(page.getByRole("link", { name: new RegExp(fixture.label) }).first()).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/assistants/${fixture.linkId}`);
    const conversationsButton = page.getByRole("button", { name: /Ouvrir les conversations/i });
    await expect(conversationsButton).toBeVisible();
    await conversationsButton.click();
    await expect(page.getByRole("dialog", { name: "Conversations" })).toBeVisible();
  } finally {
    await pool.end();
    await fixture.cleanup();
  }
});
