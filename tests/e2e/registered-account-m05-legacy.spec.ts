import { expect, test } from "@playwright/test";

// Real HTTP + local SMTP, no external AI call. The link intentionally
// contains a synthetic former registered history of the same email.
const enabled = process.env.ONIR_ACCOUNT_M05_LEGACY === "1";
const base = process.env.E2E_BASE_URL ?? "",
  token = process.env.ONIR_ACCOUNT_TOKEN ?? "";
const mode = process.env.ONIR_ACCOUNT_M05_LEGACY_MODE ?? "";
const email = process.env.ONIR_ACCOUNT_ALICE_EMAIL ?? "",
  marker = process.env.ONIR_ACCOUNT_ALICE_MARKER ?? "";
const smtp = process.env.ONIR_ACCOUNT_M04_SMTP_HTTP ?? "";
const oldConversation = process.env.ONIR_ACCOUNT_M05_OLD_CONVERSATION ?? "";
test.use({ trace: "off", screenshot: "off", video: "off" });

test("M05 — contact/OTP/anonyme ne deviennent jamais registered", async ({ page }) => {
  test.skip(!enabled, "Recette legacy M05 opt-in");
  expect(["contact", "otp", "anonymous"]).toContain(mode);
  expect(Boolean(base && token && email && marker && oldConversation)).toBe(true);
  await page.goto(`${base}/l/${encodeURIComponent(token)}`);
  await expect(page.locator("onirtech-template-starter")).toBeVisible();
  const ctx = page.locator("onirtech-template-starter");
  await expect
    .poll(() =>
      ctx.evaluate((el) =>
        Boolean((el as unknown as { onirtechContext?: unknown }).onirtechContext),
      ),
    )
    .toBe(true);
  expect(
    await ctx.evaluate(
      (el) =>
        (el as unknown as { onirtechContext: { state: { account?: unknown } } }).onirtechContext
          .state.account === undefined,
    ),
  ).toBe(true);
  const body = { token, nom: "Recette", email, consentement: true, loadedAt: Date.now() - 5000 };
  let started: Awaited<ReturnType<typeof page.request.post>>;
  if (mode === "otp") {
    expect(["127.0.0.1", "localhost", "[::1]"].includes(new URL(smtp).hostname)).toBe(true);
    expect((await page.request.post(`${base}/api/chat/session`, { data: body })).ok()).toBe(false);
    const sent = await page.request.post(`${base}/api/chat/otp/request`, {
      data: { token, email, consentement: true },
    });
    expect(sent.ok()).toBe(true);
    const { challengeId } = await sent.json();
    expect(typeof challengeId === "string").toBe(true);
    const r = await fetch(`${smtp}/latest?to=${encodeURIComponent(email)}`);
    expect(r.status).toBe(200);
    const { code } = await r.json();
    expect(typeof code === "string" && /^\d{6}$/.test(code)).toBe(true);
    started = await page.request.post(`${base}/api/chat/otp/verify`, {
      data: { token, challengeId, code, consentement: true },
    });
  } else started = await page.request.post(`${base}/api/chat/session`, { data: body });
  expect(started.ok(), "Démarrage réel du parcours").toBe(true);
  const result = (await started.json()) as { conversationId?: string; [key: string]: unknown };
  expect(typeof result.conversationId === "string").toBe(true);
  expect(JSON.stringify(result).includes(marker), "Aucun historique registered").toBe(false);
  expect(
    result.conversationId !== oldConversation,
    "Pas de reprise de la conversation registered",
  ).toBe(true);
  const history = await page.request.get(
    `${base}/api/chat/history?token=${encodeURIComponent(token)}`,
  );
  if (mode === "otp") {
    expect(history.status()).toBe(200);
    const listed = await history.json();
    expect(Array.isArray(listed.conversations)).toBe(true);
    expect(listed.conversations.some((c: { id: string }) => c.id === oldConversation)).toBe(false);
  } else expect([401, 403, 404]).toContain(history.status());
  const direct = await page.request.post(`${base}/api/chat/history/open`, {
    data: { token, conversationId: oldConversation },
  });
  expect([401, 403, 404]).toContain(direct.status());
  const session = await page.request.get(
    `${base}/api/app-auth/session?token=${encodeURIComponent(token)}`,
  );
  expect([200, 400, 401, 403, 404]).toContain(session.status());
  expect((await session.json()).authenticated === true).toBe(false);
  for (const route of ["profile", "two-factor/preference"]) {
    const denied = await page.request.get(
      `${base}/api/app-auth/${route}?token=${encodeURIComponent(token)}`,
    );
    expect([401, 403, 404]).toContain(denied.status());
  }
  await expect(page.getByRole("button", { name: "Sécurité du compte", exact: true })).toHaveCount(
    0,
  );
  await expect(page.getByRole("button", { name: "Mon profil", exact: true })).toHaveCount(0);
});
